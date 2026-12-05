import asyncio
import json
import time
from collections import deque
from pathlib import Path

from engine import config, planner
from engine.opencode_client import OpencodeClient
from engine.runs import Run


class Tracker:
    def __init__(self, run: Run):
        self.run = run
        self.node_of: dict[str, str] = {}
        self.futures: dict[str, asyncio.Future] = {}
        self.status: dict[str, str] = {}
        self.samples: dict[str, deque] = {}
        self.last_usage: dict[str, dict] = {}
        self.connected = asyncio.Event()

    def register(self, session_id: str, node_id: str) -> asyncio.Future:
        self.node_of[session_id] = node_id
        fut = asyncio.get_running_loop().create_future()
        self.futures[session_id] = fut
        return fut

    def set_status(self, node_id: str, status: str, note: str | None = None) -> None:
        if self.status.get(node_id) == status and note is None:
            return
        self.status[node_id] = status
        ev = {"type": "node_status", "id": node_id, "status": status}
        if note is not None:
            ev["note"] = note
        self.run.emit(ev)

    async def listen(self, client: OpencodeClient) -> None:
        try:
            async for env in client.events():
                if env.get("type") == "server.connected":
                    self.connected.set()
                    continue
                self.handle(env)
        except Exception as e:
            self.run.emit({"type": "log", "id": "delegator", "text": f"opencode event stream lost: {e}"})
            for fut in self.futures.values():
                if not fut.done():
                    fut.set_result("error")

    def handle(self, env: dict) -> None:
        data = env.get("data") or {}
        node = self.node_of.get(data.get("sessionID"))
        if node is None:
            return
        kind = env.get("type")
        if kind == "session.status":
            if (data.get("status") or {}).get("type") == "busy" and self.status.get(node) != "coding":
                self.set_status(node, "thinking")
        elif kind == "session.tool.called":
            self.set_status(node, "coding")
        elif kind == "session.text.ended":
            text = (data.get("text") or "").strip()
            # plans come back as raw JSON; the orchestrator logs a readable line for them instead
            if text and not text.startswith(("{", "```")):
                self.run.emit({"type": "log", "id": node, "text": text[:400]})
        elif kind == "session.usage.updated":
            t = data["tokens"]
            cache = t.get("cache") or {}
            out = t.get("output", 0) + t.get("reasoning", 0)
            ev = {
                "type": "usage",
                "id": node,
                "inputTokens": t.get("input", 0),
                "outputTokens": out,
                "cacheReadTokens": cache.get("read", 0),
                "cacheWriteTokens": cache.get("write", 0),
                "tokensPerSec": self.rate(node, out),
            }
            self.last_usage[node] = ev
            self.run.emit(ev)
        elif kind == "session.execution.succeeded":
            fut = self.futures.get(data.get("sessionID"))
            if fut is not None and fut.done():
                self.finish_usage(node)
                self.set_status(node, "done")
            self.resolve(data.get("sessionID"), "ok")
        elif kind in ("session.execution.failed", "session.execution.interrupted"):
            self.resolve(data.get("sessionID"), "error")

    def resolve(self, session_id: str, outcome: str) -> None:
        fut = self.futures.get(session_id)
        if fut is not None and not fut.done():
            fut.set_result(outcome)

    def rate(self, node: str, out: int) -> float:
        q = self.samples.setdefault(node, deque())
        now = time.time()
        q.append((now, out))
        while len(q) > 2 and q[0][0] < now - 8:
            q.popleft()
        first, last = q[0], q[-1]
        span = last[0] - first[0]
        if span > 0.5:
            return round((last[1] - first[1]) / span, 1)
        return 0.0

    def finish_usage(self, node: str) -> None:
        if node in self.last_usage:
            self.run.emit({**self.last_usage[node], "tokensPerSec": 0.0})


async def run_node(
    run: Run,
    client: OpencodeClient,
    tracker: Tracker,
    refs: dict,
    directory: str,
    *,
    node_id: str,
    parent_id: str | None,
    role: str,
    key: str,
    effort: str,
    title: str,
    summary: str,
    text: str,
    on_added=None,
    before_start=None,
) -> str:
    run.emit(
        {
            "type": "node_added",
            "id": node_id,
            "parentId": parent_id,
            "role": role,
            "model": config.FRIENDLY_MODEL[key],
            "effort": effort,
            "title": title,
            "summary": summary,
        }
    )
    if on_added:
        on_added()
    tracker.set_status(node_id, "queued")
    if before_start:
        await before_start()
    sid = await client.create_session(directory, title, refs[key], effort)
    run.sessions[node_id] = sid
    fut = tracker.register(sid, node_id)
    tracker.set_status(node_id, "thinking")
    await client.prompt(sid, text)
    try:
        outcome = await asyncio.wait_for(fut, timeout=900)
    except asyncio.TimeoutError:
        outcome = "error"
    reply = await client.final_text(sid)
    tracker.finish_usage(node_id)
    tracker.set_status(
        node_id,
        "done" if outcome == "ok" else "error",
        note=None if outcome == "ok" else "agent failed or timed out",
    )
    return reply


def parse_json(text: str) -> dict | None:
    start = text.find("{")
    end = text.rfind("}")
    try:
        value = json.loads(text[start : end + 1])
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


async def run_live(run: Run, project_path: str) -> None:
    directory = str(Path(project_path).expanduser().resolve()) if project_path.strip() else str(config.SANDBOX_DIR / run.id)
    Path(directory).mkdir(parents=True, exist_ok=True)
    run.emit({"type": "run_started", "runId": run.id, "prompt": run.prompt, "startedAt": run.started * 1000})

    client = OpencodeClient()
    run.client = client
    tracker = Tracker(run)
    listener = asyncio.create_task(tracker.listen(client))
    try:
        await asyncio.wait_for(tracker.connected.wait(), 15)
        refs = await client.resolve_models(directory, config.OPENCODE_PROVIDER)
        run.emit(
            {
                "type": "log",
                "id": "delegator",
                "text": f"Models: opus={refs['opus']['id']} haiku={refs['haiku']['id']} fable={refs['fable']['id']}",
            }
        )
        scan = await asyncio.to_thread(planner.scan_project, directory)
        scan_text = planner.format_scan(scan)
        run.emit(
            {
                "type": "log",
                "id": "delegator",
                "text": "Scanned project: empty folder, starting fresh"
                if scan["empty"]
                else f"Scanned project: {scan['fileCount']} files",
            }
        )
        plan_text = await run_node(
            run,
            client,
            tracker,
            refs,
            directory,
            node_id="delegator",
            parent_id=None,
            role="delegator",
            key="opus",
            effort=config.DELEGATOR_EFFORT,
            title="Delegator",
            summary="Sizes the task and plans the smallest tree that fits",
            text=planner.plan_prompt(run.prompt, scan_text),
        )
        plan = planner.normalize_plan(parse_json(plan_text), run.prompt)
        spent = tracker.last_usage.get("delegator")
        est = planner.estimate(plan, spent)
        saving = planner.big_tree_saving_ml(plan, spent)
        run.emit({"type": "log", "id": "delegator", "text": planner.decision_line(plan, est, saving)})

        if plan["answer"] and plan["direct"] is None:
            run.emit({"type": "log", "id": "delegator", "text": plan["answer"][:1500]})
            tracker.set_status("delegator", "done", note="answered directly")
            return

        tracker.set_status("delegator", "thinking", note="waiting for your go-ahead")
        await run.gate(est)

        if plan["size"] == "trivial":
            run.emit({"type": "log", "id": "delegator", "text": "Delegating to one worker"})
            await run_worker(
                run,
                client,
                tracker,
                refs,
                directory,
                node_id="w1",
                parent_id="delegator",
                domain_title="the request",
                task=plan["direct"],
                context_line=" ".join(run.prompt.split())[:200],
                note="",
            )
            tracker.set_status("delegator", "done", note="run complete")
            return

        titles = [d["title"] for d in plan["domains"]]
        run.emit({"type": "log", "id": "delegator", "text": "Delegating: " + ", ".join(titles)})
        results = await asyncio.gather(
            *(
                run_domain(run, client, tracker, refs, directory, i + 1, d, plan["size"], scan_text)
                for i, d in enumerate(plan["domains"])
            ),
            return_exceptions=True,
        )
        for r in results:
            if isinstance(r, Exception):
                run.emit({"type": "log", "id": "delegator", "text": f"Domain failed: {r}"})
        tracker.set_status("delegator", "done", note="run complete")
    except Exception as e:
        run.emit({"type": "log", "id": "delegator", "text": f"Run failed: {e}"})
        tracker.set_status("delegator", "error", note=str(e)[:200])
    finally:
        listener.cancel()
        # When stop_run cancelled us it emits run_done itself and closes the client after interrupting sessions.
        if not run.stopping:
            run.emit({"type": "run_done", "runId": run.id, "durationMs": round((time.time() - run.started) * 1000)})
            run.client = None
            await client.aclose()


async def run_domain(
    run: Run,
    client: OpencodeClient,
    tracker: Tracker,
    refs: dict,
    directory: str,
    index: int,
    d: dict,
    size: str,
    scan_text: str,
) -> None:
    did = f"d{index}"
    title = d["title"]
    summary = f"Domain {index}: {title}, " + d["summary"]
    max_tasks = config.SIZE_SHAPE[size][1]
    reply = await run_node(
        run,
        client,
        tracker,
        refs,
        directory,
        node_id=did,
        parent_id="delegator",
        role="domain",
        key="opus",
        effort=config.LEAD_EFFORT[size],
        title=title,
        summary=summary,
        text=planner.lead_prompt(d, run.prompt, scan_text, max_tasks),
    )
    parsed = parse_json(reply) or {}
    tasks = planner.normalize_tasks(parsed.get("tasks"), max_tasks) or d["tasks"]

    blocker = parsed.get("blocker")
    note = ""
    if blocker:
        eid = f"{did}esc"
        resolution = await run_node(
            run,
            client,
            tracker,
            refs,
            directory,
            node_id=eid,
            parent_id=did,
            role="escalation",
            key="fable",
            effort="high",
            title=f"Escalation: {title}",
            summary=f"Fable resolves a blocker for {title}: {str(blocker)[:120]}",
            text=(
                "A domain lead is blocked.\n"
                f"Domain: {title}\n"
                f"Blocker: {blocker}\n"
                "Give a short concrete resolution in at most 5 lines. Do not use tools."
            ),
            on_added=lambda: run.emit(
                {"type": "escalation", "fromId": did, "toId": eid, "reason": str(blocker)[:200]}
            ),
        )
        run.emit({"type": "escalation", "fromId": eid, "toId": "delegator", "reason": "resolution ready"})
        run.emit({"type": "log", "id": "delegator", "text": f"Relaying fix to {title}: {resolution[:200]}"})
        run.emit({"type": "escalation", "fromId": "delegator", "toId": did, "reason": "fix relayed"})
        note = f"Note from the delegator (resolved blocker): {resolution[:600]}"

    context_line = " ".join(run.prompt.split())[:200]
    await asyncio.gather(
        *(
            run_worker(
                run,
                client,
                tracker,
                refs,
                directory,
                node_id=f"{did}w{j + 1}",
                parent_id=did,
                domain_title=title,
                task=t,
                context_line=context_line,
                note=note,
            )
            for j, t in enumerate(tasks)
        ),
        return_exceptions=True,
    )


async def run_worker(
    run: Run,
    client: OpencodeClient,
    tracker: Tracker,
    refs: dict,
    directory: str,
    *,
    node_id: str,
    parent_id: str | None,
    domain_title: str,
    task: dict,
    context_line: str,
    note: str,
) -> str:
    held: list[asyncio.Lock] = []

    async def acquire() -> None:
        # Sorted order keeps concurrent workers deadlock-free.
        for path in sorted(set(task["files"])):
            lock = run.file_locks.setdefault(path, asyncio.Lock())
            if lock.locked():
                tracker.set_status(node_id, "queued", note=f"waiting for {path}")
            await lock.acquire()
            held.append(lock)

    try:
        return await run_node(
            run,
            client,
            tracker,
            refs,
            directory,
            node_id=node_id,
            parent_id=parent_id,
            role="worker",
            key="haiku",
            effort="low",
            title=task["title"],
            summary=f"Worker on {domain_title}: {task['title']}",
            text=planner.worker_prompt(task, context_line, note),
            before_start=acquire,
        )
    finally:
        for lock in held:
            lock.release()
