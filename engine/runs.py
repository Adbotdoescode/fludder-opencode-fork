import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

from engine import config
from engine.water import WaterMeter

RUNS: dict[str, "Run"] = {}

CANNED_REPLY = "Got it — I'll pass that to the domain leads."


def new_run_id() -> str:
    return "run_" + uuid.uuid4().hex[:10]


class Run:
    def __init__(self, run_id: str, prompt: str, mode: str, record: bool):
        self.id = run_id
        self.prompt = prompt
        self.mode = mode
        self.started = time.time()
        self.events: list[dict] = []
        self.done = False
        self.subscribers: set[asyncio.Queue] = set()
        self.meter = WaterMeter()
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
        if event["type"] == "node_status":
            self.node_status[event["id"]] = event["status"]
        self._push(event)
        if event["type"] == "usage":
            self._push(self.meter.apply_usage(event))
        if event["type"] == "run_done":
            self.done = True

    def add_task(self, task: asyncio.Task) -> None:
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def _push(self, event: dict) -> None:
        self.events.append(event)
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


def create_run(prompt: str, mode: str, record: bool) -> Run:
    run = Run(new_run_id(), prompt, mode, record)
    RUNS[run.id] = run
    return run


async def stop_run(run: Run) -> list[str]:
    """Stop a run: cancel its tasks, interrupt its opencode sessions, mark unfinished nodes stopped. Returns session ids."""
    if run.done or run.stopping:
        return list(run.sessions.values())
    run.stopping = True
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


async def replay(run: Run, path: Path = config.DEMO_FIXTURE, speedup: float = config.REPLAY_SPEEDUP) -> None:
    lines = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    for line in lines:
        await asyncio.sleep(max(0.0, run.started + line["t"] / speedup - time.time()))
        event = line["event"]
        if event["type"] == "run_started":
            event = {**event, "runId": run.id, "startedAt": run.started * 1000}
        if event["type"] == "run_done":
            event = {**event, "runId": run.id, "durationMs": round((time.time() - run.started) * 1000)}
        run.emit(event)
