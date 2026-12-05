import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

from engine import config, store
from engine.water import WaterMeter, cost_usd, water_ml

RUNS: dict[str, "Run"] = {}

CANNED_REPLY = "Got it — I'll pass that to the domain leads."
USAGE_KEYS = ("inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens")


def new_run_id() -> str:
    return "run_" + uuid.uuid4().hex[:10]


class Run:
    def __init__(
        self,
        run_id: str,
        prompt: str,
        mode: str,
        record: bool,
        project_id: str | None = None,
        project_path: str = "",
        auto_approve: bool = False,
    ):
        self.id = run_id
        self.project_id = project_id
        self.project_path = project_path
        self.auto_approve = auto_approve
        self.approval = asyncio.Event()             # set by POST /runs/{id}/approve
        self.awaiting = False                       # True while paused on the estimate
        self.estimate: dict | None = None           # the estimate payload once the plan exists
        self.size: str | None = None                # trivial | small | medium | large
        self.file_locks: dict[str, asyncio.Lock] = {}  # relative path -> lock; serializes workers sharing a file
        self.prompt = prompt
        self.mode = mode
        self.started = time.time()
        self.events: list[dict] = []
        self.nodes: dict[str, dict] = {}            # node id -> its node_added event, in insertion order
        self.logs: list[dict] = []                  # {"id","text","t": ms} for every log event
        self.last_water: dict | None = None         # last water event pushed
        self.duration_ms: int | None = None         # from run_done
        self.done = False
        self.stopped = False
        self.subscribers: set[asyncio.Queue] = set()
        self.meter = WaterMeter(today_ml() if mode == "live" else 0.0)
        self.record_path = config.FIXTURES_DIR / f"{run_id}.jsonl" if record else None
        self.tasks: set[asyncio.Task] = set()      # every asyncio task belonging to this run
        self.sessions: dict[str, str] = {}         # node id -> opencode session id
        self.node_status: dict[str, str] = {}      # node id -> last emitted status
        self.client = None                         # OpencodeClient for live runs, set by run_live
        self.stopping = False

    def emit(self, event: dict) -> None:
        if self.done:
            return
        # Water is always recomputed by the meter, never passed through.
        if event["type"] == "water":
            return
        if event["type"] == "node_added":
            self.meter.set_model(event["id"], event["model"])
            self.node_status[event["id"]] = "queued"
            self.nodes[event["id"]] = event
        if event["type"] == "node_status":
            self.node_status[event["id"]] = event["status"]
        self._push(event)
        if event["type"] == "usage":
            self._push(self.meter.apply_usage(event))
        if event["type"] == "run_done":
            self.done = True
            self.duration_ms = event.get("durationMs")
            self._persist()

    async def gate(self, estimate: dict) -> None:
        """Emit the pre-run estimate, then pause until the user approves. Cancelling stops the run (stop_run)."""
        self.estimate = estimate
        self.size = estimate.get("size")
        self.emit({"type": "estimate", "runId": self.id, **estimate, "autoApproved": self.auto_approve})
        if self.auto_approve:
            return
        self.awaiting = True
        try:
            await self.approval.wait()
        finally:
            self.awaiting = False

    def add_task(self, task: asyncio.Task) -> None:
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def status(self) -> str:
        if not self.done:
            if self.awaiting:
                return "awaiting_approval"
            if self.estimate is None:
                return "planning"
            return "running"
        if self.stopped:
            return "stopped"
        if self.node_status.get("delegator") == "error":
            return "error"
        return "done"

    def agents(self) -> list[dict]:
        return [
            {
                "id": node_id,
                "parentId": node.get("parentId"),
                "role": node["role"],
                "model": node["model"],
                "effort": node.get("effort"),
                "title": node.get("title"),
                "status": self.node_status.get(node_id, "queued"),
                "tokens": self._tokens(node_id),
                "waterMl": round(self.meter.node_water_ml(node_id), 1),
            }
            for node_id, node in self.nodes.items()
        ]

    def summary(self) -> dict:
        water = self.last_water or {}
        agents = self.agents()
        return {
            "id": self.id,
            "prompt": self.prompt,
            "mode": self.mode,
            "projectId": self.project_id,
            "projectPath": self.project_path,
            "status": self.status(),
            "startedAt": round(self.started * 1000),
            "durationMs": self.duration_ms,
            "size": self.size,
            "totalMl": water.get("totalMl", 0),
            "savedMl": water.get("savedMl", 0),
            "costUsd": water.get("costUsd", 0),
            "tokens": sum(a["tokens"] for a in agents),
            "agents": len(agents),
            "counterfactualMl": water.get("counterfactualMl", 0),
            "counterfactualCostUsd": water.get("counterfactualCostUsd", 0),
        }

    def _tokens(self, node_id: str) -> int:
        usage = self.meter.usage.get(node_id)
        return sum(usage[k] for k in USAGE_KEYS) if usage else 0

    def _persist(self) -> None:
        if self.prompt == "demo" and not self.nodes:
            return
        try:
            store.record_run({**self.summary(), "agentList": self.agents(), "logs": self.logs[-200:]})
        except Exception:
            pass

    def _push(self, event: dict) -> None:
        self.events.append(event)
        if event["type"] == "water":
            self.last_water = event
        if event["type"] == "log":
            self.logs.append({"id": event["id"], "text": event["text"], "t": round(time.time() * 1000)})
        if self.record_path:
            with open(self.record_path, "a") as f:
                f.write(json.dumps({"t": round(time.time() - self.started, 3), "event": event}) + "\n")
        for q in self.subscribers:
            q.put_nowait(event)

    async def stream(self) -> AsyncIterator[dict | None]:
        q: asyncio.Queue = asyncio.Queue()
        # No await between the snapshot and the subscription: no event is lost or duplicated.
        snapshot = list(self.events)
        self.subscribers.add(q)
        try:
            for ev in snapshot:
                yield ev
                if ev["type"] == "run_done":
                    return
            while True:
                try:
                    ev = await asyncio.wait_for(q.get(), config.HEARTBEAT_SECONDS)
                except asyncio.TimeoutError:
                    yield None
                    continue
                yield ev
                if ev["type"] == "run_done":
                    return
        finally:
            self.subscribers.discard(q)


def create_run(
    prompt: str,
    mode: str,
    record: bool,
    project_id: str | None = None,
    project_path: str = "",
    auto_approve: bool = False,
) -> Run:
    run = Run(new_run_id(), prompt, mode, record, project_id, project_path, auto_approve)
    RUNS[run.id] = run
    return run


async def stop_run(run: Run) -> list[str]:
    """Stop a run: cancel its tasks, interrupt its opencode sessions, mark unfinished nodes stopped. Returns session ids."""
    if run.done or run.stopping:
        return list(run.sessions.values())
    run.stopping = True
    run.stopped = True
    current = asyncio.current_task()
    tasks = [t for t in run.tasks if t is not current and not t.done()]
    for t in tasks:
        t.cancel()
    if tasks:
        await asyncio.wait(tasks, timeout=5)
    sids = list(run.sessions.values())
    client = run.client
    if client is not None:
        await asyncio.gather(*(client.interrupt(s) for s in sids), return_exceptions=True)
        # One re-check: a prompt that was in flight when we cancelled may have started execution after the first interrupt.
        try:
            active = set(await client.active_sessions())
            late = [s for s in sids if s in active]
            if late:
                await asyncio.gather(*(client.interrupt(s) for s in late), return_exceptions=True)
        except Exception:
            pass
        await client.aclose()
        run.client = None
    for node_id, status in list(run.node_status.items()):
        if status not in ("done", "error"):
            run.emit({"type": "node_status", "id": node_id, "status": "error", "note": "stopped"})
    run.emit({"type": "log", "id": "delegator", "text": "Stopped by user"})
    run.emit({"type": "run_done", "runId": run.id, "durationMs": round((time.time() - run.started) * 1000)})
    return sids


async def stop_all() -> dict[str, list[str]]:
    active = [r for r in RUNS.values() if not r.done]
    results = await asyncio.gather(*(stop_run(r) for r in active), return_exceptions=True)
    return {r.id: (res if isinstance(res, list) else []) for r, res in zip(active, results)}


async def approve_run(run: Run) -> bool:
    if not run.awaiting:
        return False
    run.emit({"type": "log", "id": "delegator", "text": "Approved — delegating"})
    run.awaiting = False
    run.approval.set()
    return True


async def cancel_run(run: Run) -> list[str]:
    run.emit({"type": "log", "id": "delegator", "text": "Cancelled before delegating — no more tokens will be used"})
    return await stop_run(run)


async def send_message(run: Run, text: str, target_id: str | None) -> str:
    """Deliver a user message to a node. Returns the target node id. Raises ValueError with a reason if it cannot."""
    target = target_id or "delegator"
    if run.mode == "live" and (run.sessions.get(target) is None or run.client is None):
        raise ValueError(f"agent {target} has no session yet")
    run.emit({"type": "log", "id": target, "text": "You: " + text})
    if run.mode != "live":
        async def canned() -> None:
            await asyncio.sleep(1.5)
            run.emit({"type": "log", "id": "delegator", "text": CANNED_REPLY})
        run.add_task(asyncio.create_task(canned()))
        return target
    sid = run.sessions[target]
    # A prompt steers a busy session and resumes an idle (finished) one, so the agent always answers.
    await run.client.prompt(sid, "Message from the user (project owner), answer briefly in plain text: " + text)
    return target


def today_ml() -> float:
    """Water used by live runs that started today (local time); the daily flood level builds on it."""
    start = time.mktime(time.localtime()[:3] + (0, 0, 0, 0, 0, -1))
    return sum(float(h.get("totalMl") or 0) for h in store.history() if h.get("mode") == "live" and (h.get("startedAt") or 0) / 1000 >= start)


async def replay(run: Run, path: Path = config.DEMO_FIXTURE, speedup: float = config.REPLAY_SPEEDUP) -> None:
    lines = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    estimate = fixture_estimate(lines)
    offset = 0.0  # seconds spent paused at the estimate; later events are not caught up
    for line in lines:
        await asyncio.sleep(max(0.0, run.started + offset + line["t"] / speedup - time.time()))
        event = line["event"]
        if event["type"] == "run_started":
            event = {**event, "runId": run.id, "startedAt": run.started * 1000}
        if event["type"] == "run_done":
            event = {**event, "runId": run.id, "durationMs": round((time.time() - run.started) * 1000)}
        if event["type"] == "node_added" and event["role"] != "delegator" and run.estimate is None:
            run.emit({
                "type": "log",
                "id": "delegator",
                "text": f"Sized as {estimate['size'].upper()}: {estimate['domains']} domains, {estimate['workers']} workers",
            })
            paused_at = time.time()
            await run.gate(estimate)
            offset += time.time() - paused_at
        run.emit(event)


def fixture_estimate(lines: list[dict]) -> dict:
    events = [line["event"] for line in lines]
    nodes = {e["id"]: e for e in events if e["type"] == "node_added"}
    last_usage = {e["id"]: e for e in events if e["type"] == "usage"}
    per_node = [
        (nodes.get(node_id, {}).get("model", ""), tuple(u[k] for k in USAGE_KEYS))
        for node_id, u in last_usage.items()
    ]
    domains = sum(1 for n in nodes.values() if n["role"] == "domain")
    workers = sum(1 for n in nodes.values() if n["role"] == "worker")
    size = "trivial"
    if domains >= 4:
        size = "large"
    elif domains >= 2:
        size = "medium"
    elif domains == 1:
        size = "small"
    counterfactual_water = sum(water_ml(config.COUNTERFACTUAL_MODEL, *c) for _, c in per_node) * config.COUNTERFACTUAL_BLOAT
    counterfactual_cost = sum(cost_usd(config.COUNTERFACTUAL_MODEL, *c) for _, c in per_node) * config.COUNTERFACTUAL_BLOAT
    return {
        "size": size,
        "domains": domains,
        "workers": workers,
        "expectedTokens": int(sum(sum(c) for _, c in per_node)),
        "expectedWaterMl": round(sum(water_ml(m, *c) for m, c in per_node), 1),
        "expectedCostUsd": round(sum(cost_usd(m, *c) for m, c in per_node), 4),
        "singleAgentWaterMl": round(counterfactual_water, 1),
        "singleAgentCostUsd": round(counterfactual_cost, 4),
        "reason": "Recorded demo run: a new multi-part project, so a full tree.",
    }
