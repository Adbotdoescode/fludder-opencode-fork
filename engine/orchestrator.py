"""Live orchestrator: drives one opencode session per tree node and streams TreeEvents to a Run."""

from __future__ import annotations

import asyncio
import collections
import json
import os
import time

import httpx

from .runs import Run
from .water import WaterMeter

OPENCODE_URL = os.environ.get("OPENCODE_URL", "http://127.0.0.1:4096")
OPENCODE_PASSWORD = os.environ.get("OPENCODE_PASSWORD")
# PROVIDER "claude-agent" runs every node through the local Claude Code login (opencode's Claude Agent provider);
# there the model ids are Claude Code aliases ("opus", "haiku"). "anthropic" uses ANTHROPIC_API_KEY instead.
PROVIDER = os.environ.get("OPENCODE_PROVIDER", "claude-agent")
_AGENT = PROVIDER == "claude-agent"
OPUS = os.environ.get("DS_OPUS_MODEL", "opus" if _AGENT else "claude-opus-5-5")
HAIKU = os.environ.get("DS_HAIKU_MODEL", "haiku" if _AGENT else "claude-haiku-5-5")
FABLE = os.environ.get("DS_FABLE_MODEL", "claude-fable-5-2")
MAX_DOMAINS = 4
MAX_WORKERS = 3
SESSION_TIMEOUT = 900
RATE_WINDOW_S = 5

DELEGATOR_PROMPT = (
    "You are the delegator of a multi-agent coding team. Do NOT write code or use tools. "
    "Read the task and reply with ONLY JSON: "
    '{"domains":[{"title":str,"summary":str,"size":"large"|"small","tasks":[str,...]}]} '
    "with 3 or 4 domains, each with 1-3 tasks. Keep it minimal for small tasks.\n\n"
)

LEAD_PROMPT = (
    "You are the lead for this domain of the overall task: {prompt}\n"
    "Project directory: {project_path}\n"
    "Domain: {title}. {summary}\n"
    "Planned tasks: {tasks}\n"
    "Do not write code yourself. Break your tasks into at most 3 concrete coding tasks, each with "
    "self-contained exact instructions a junior agent can follow in the project directory. "
    'Reply ONLY JSON {{"tasks":[{{"title":str,"instructions":str}}],"blocker":str|null}} where blocker '
    "is set only if something truly blocks you."
)

ESCALATION_PROMPT = (
    "You are the escalation specialist for the domain '{title}' of this task: {prompt}\n"
    "The domain lead is blocked: {blocker}\n"
    "Solve only that problem and reply concisely."
)


class LiveRun:
    def __init__(self, client: httpx.AsyncClient, run: Run):
        self.client = client
        self.run = run
        self.meter = WaterMeter()
        self.session_to_node: dict[str, str] = {}
        self.node_model: dict[str, str] = {}
        self.node_status: dict[str, str] = {}
        self.totals: dict[str, dict[str, int]] = {}
        self.rate_window: dict[str, collections.deque[tuple[float, int]]] = {}
        self.done_futures: dict[str, asyncio.Future] = {}
        self.esc_count = 0
        self.background: set[asyncio.Task] = set()

    def emit(self, event: dict) -> None:
        self.run.emit(event)

    def add_node(self, node_id, parent_id, role, model, effort, title, summary):
        self.node_model[node_id] = model
        self.totals[node_id] = {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0}
        self.rate_window[node_id] = collections.deque()
        self.emit(
            {
                "type": "node_added",
                "id": node_id,
                "parentId": parent_id,
                "role": role,
                "model": model,
                "effort": effort,
                "title": title,
                "summary": summary,
            }
        )
        self.status(node_id, "queued")

    def status(self, node_id, status, note=None):
        self.node_status[node_id] = status
        event = {"type": "node_status", "id": node_id, "status": status}
        if note is not None:
            event["note"] = note
        self.emit(event)

    def log(self, node_id, text):
        self.emit({"type": "log", "id": node_id, "text": text[:300]})

    async def create_session(self, node_id, title, model, variant, directory):
        resp = await self.client.post(
            "/api/session",
            json={
                "title": title,
                "agent": "build",
                "model": {"providerID": PROVIDER, "id": model, "variant": variant},
                "location": {"directory": directory},
                "permissions": [{"action": "*", "resource": "*", "effect": "allow"}],
            },
        )
        resp.raise_for_status()
        sid = resp.json()["data"]["id"]
        self.session_to_node[sid] = node_id
        self.done_futures[sid] = asyncio.get_running_loop().create_future()
        return sid

    async def ask(self, node_id, sid, text) -> str:
        fut = self.done_futures.get(sid)
        if fut is None or fut.done():
            fut = asyncio.get_running_loop().create_future()
            self.done_futures[sid] = fut
        resp = await self.client.post(f"/api/session/{sid}/prompt", json={"text": text})
        resp.raise_for_status()
        try:
            result = await asyncio.wait_for(asyncio.shield(fut), SESSION_TIMEOUT)
        except TimeoutError:
            self.log(node_id, "timed out")
        else:
            if result:
                raise RuntimeError(result)
        resp = await self.client.get(
            f"/api/session/{sid}/message",
            params={"type": "assistant", "order": "desc", "limit": 20},
        )
        resp.raise_for_status()
        for msg in resp.json()["data"]:
            reply = "\n".join(c["text"] for c in msg.get("content", []) if c.get("type") == "text")
            if reply:
                return reply
        return ""

    def parse_json(self, text: str) -> dict:
        cleaned = text.strip().replace("```json", "").replace("```", "")
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start == -1 or end <= start:
            return {}
        try:
            return json.loads(cleaned[start : end + 1])
        except json.JSONDecodeError:
            return {}

    async def reply_permission(self, sid, rid):
        try:
            await self.client.post(
                f"/api/session/{sid}/permission/{rid}/reply", json={"decision": "always"}
            )
        except Exception:
            pass

    async def listen(self):
        try:
            async with self.client.stream("GET", "/api/event") as r:
                async for line in r.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    self.on_event(json.loads(line[5:].strip()))
        except Exception as exc:
            self.log("engine", f"event stream stopped: {exc}")

    def on_event(self, ev: dict):
        t = ev.get("type", "")
        d = ev.get("data") or {}
        if t == "permission.asked":
            task = asyncio.create_task(self.reply_permission(d.get("sessionID"), d.get("id")))
            self.background.add(task)
            task.add_done_callback(self.background.discard)
            return
        sid = d.get("sessionID")
        node = self.session_to_node.get(sid)
        if node is None:
            return
        if t == "session.execution.started":
            self.status(node, "thinking")
        elif t.startswith("session.tool."):
            if self.node_status.get(node) != "coding":
                self.status(node, "coding")
        elif t == "session.step.ended":
            self.on_step(node, d)
        elif t == "session.text.ended":
            text = d.get("text", "")
            if text:
                self.log(node, text)
        elif t in ("session.execution.succeeded", "session.execution.interrupted"):
            self.resolve(sid, None)
        elif t == "session.execution.failed":
            self.resolve(sid, str(d.get("error", "failed")))

    def resolve(self, sid, value):
        fut = self.done_futures.get(sid)
        if fut is not None and not fut.done():
            fut.set_result(value)

    def on_step(self, node, d):
        tokens = d.get("tokens") or {}
        cache = tokens.get("cache") or {}
        totals = self.totals[node]
        totals["input"] += tokens.get("input", 0) or 0
        out_delta = (tokens.get("output", 0) or 0) + (tokens.get("reasoning", 0) or 0)
        totals["output"] += out_delta
        totals["cache_read"] += cache.get("read", 0) or 0
        totals["cache_write"] += cache.get("write", 0) or 0

        now = time.monotonic()
        window = self.rate_window[node]
        window.append((now, out_delta))
        while window and now - window[0][0] > RATE_WINDOW_S:
            window.popleft()
        tokens_per_sec = round(sum(delta for _, delta in window) / RATE_WINDOW_S, 1)

        self.emit(
            {
                "type": "usage",
                "id": node,
                "inputTokens": totals["input"],
                "outputTokens": totals["output"],
                "cacheReadTokens": totals["cache_read"],
                "cacheWriteTokens": totals["cache_write"],
                "tokensPerSec": tokens_per_sec,
            }
        )
        self.emit(
            self.meter.update(
                node,
                self.node_model[node],
                totals["input"],
                totals["output"],
                totals["cache_read"],
                totals["cache_write"],
            )
        )

    async def delegate(self, prompt, project_path) -> list[dict]:
        self.add_node(
            "delegator", None, "delegator", OPUS, "high", "Delegator",
            "Plans the work and splits it into domains",
        )
        sid = await self.create_session("delegator", "Delegator", OPUS, "high", project_path)
        reply = await self.ask(
            "delegator",
            sid,
            DELEGATOR_PROMPT + f"Task: {prompt}\nProject path: {project_path}",
        )
        domains = self.parse_json(reply).get("domains", [])[:MAX_DOMAINS]
        if not domains:
            self.log("delegator", "Plan was empty, falling back to a single domain")
            domains = [
                {"title": "Implementation", "summary": prompt, "size": "small", "tasks": [prompt]}
            ]
        self.status("delegator", "done", f"{len(domains)} domains")
        return domains

    async def run_domain(self, index, domain, prompt, project_path):
        domain_node = f"d{index + 1}"
        title = domain.get("title", f"Domain {index + 1}")
        summary = domain.get("summary", "")
        effort = "high" if domain.get("size") == "large" else "medium"
        try:
            self.add_node(
                domain_node, "delegator", "domain", OPUS, effort, title,
                f"Domain {index + 1}: {title}, {summary}",
            )
            lead_sid = await self.create_session(domain_node, title, OPUS, effort, project_path)
            lead_prompt = LEAD_PROMPT.format(
                prompt=prompt,
                project_path=project_path,
                title=title,
                summary=summary,
                tasks=json.dumps(domain.get("tasks", [])),
            )
            plan = self.parse_json(await self.ask(domain_node, lead_sid, lead_prompt))
            tasks = plan.get("tasks") or []
            blocker = plan.get("blocker")
            if blocker:
                tasks = await self.escalate(
                    domain_node, lead_sid, title, blocker, prompt, project_path, tasks
                )
            self.status(domain_node, "coding")
            await asyncio.gather(
                *(
                    self.run_worker(domain_node, j, task, project_path)
                    for j, task in enumerate(tasks[:MAX_WORKERS])
                ),
                return_exceptions=True,
            )
            self.status(domain_node, "done")
        except Exception as exc:
            self.status(domain_node, "error", str(exc)[:200])

    async def escalate(self, domain_node, lead_sid, title, blocker, prompt, project_path, tasks):
        self.esc_count += 1
        esc_node = f"esc{self.esc_count}"
        self.add_node(
            esc_node, domain_node, "escalation", FABLE, "high",
            f"Escalation: {title}", blocker[:200],
        )
        self.emit(
            {"type": "escalation", "fromId": domain_node, "toId": esc_node, "reason": blocker[:300]}
        )
        esc_sid = await self.create_session(
            esc_node, f"Escalation: {title}", FABLE, "high", project_path
        )
        answer = await self.ask(
            esc_node,
            esc_sid,
            ESCALATION_PROMPT.format(title=title, prompt=prompt, blocker=blocker),
        )
        self.status(esc_node, "done")
        self.log("delegator", "Routing escalation answer to " + title)
        reply = await self.ask(
            domain_node,
            lead_sid,
            "The delegator forwards this resolution from the escalation specialist: "
            f"{answer}\nReply with the final JSON in the same format.",
        )
        return self.parse_json(reply).get("tasks") or tasks

    async def run_worker(self, domain_node, index, task, project_path):
        worker_node = f"{domain_node}w{index + 1}"
        # Leads sometimes return bare strings instead of {title, instructions} objects.
        if not isinstance(task, dict):
            task = {"title": str(task)[:60], "instructions": str(task)}
        instructions = task.get("instructions", "")
        self.add_node(
            worker_node, domain_node, "worker", HAIKU, "low",
            task.get("title", f"Task {index + 1}"), instructions[:200],
        )
        try:
            sid = await self.create_session(
                worker_node, task.get("title", ""), HAIKU, "low", project_path
            )
            await self.ask(worker_node, sid, instructions)
            self.status(worker_node, "done")
        except Exception as exc:
            self.status(worker_node, "error", str(exc)[:200])


async def run_live(run: Run, prompt: str, project_path: str) -> None:
    client = httpx.AsyncClient(
        base_url=OPENCODE_URL,
        auth=("opencode", OPENCODE_PASSWORD) if OPENCODE_PASSWORD else None,
        timeout=httpx.Timeout(60, read=None),
    )
    live = LiveRun(client, run)
    t0 = time.monotonic()
    live.emit(
        {
            "type": "run_started",
            "runId": run.id,
            "prompt": prompt,
            "startedAt": time.time() * 1000,
        }
    )
    listener = asyncio.create_task(live.listen())
    await asyncio.sleep(0.3)
    try:
        domains = await live.delegate(prompt, project_path)
        await asyncio.gather(
            *(
                live.run_domain(i, domain, prompt, project_path)
                for i, domain in enumerate(domains)
            ),
            return_exceptions=True,
        )
    except Exception as exc:
        live.log("delegator", f"Run failed: {exc}")
        if "delegator" in live.node_model:
            live.status("delegator", "error", str(exc)[:200])
    finally:
        listener.cancel()
        await client.aclose()
        run.emit(
            {
                "type": "run_done",
                "runId": run.id,
                "durationMs": int((time.monotonic() - t0) * 1000),
            }
        )
