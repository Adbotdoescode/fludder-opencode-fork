import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

from engine import config
from engine.water import WaterMeter

RUNS: dict[str, "Run"] = {}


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

    def emit(self, event: dict) -> None:
        # Water is always recomputed by the meter, never passed through.
        if event["type"] == "water":
            return
        if event["type"] == "node_added":
            self.meter.set_model(event["id"], event["model"])
        self._push(event)
        if event["type"] == "usage":
            self._push(self.meter.apply_usage(event))
        if event["type"] == "run_done":
            self.done = True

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
            while True:
                try:
                    ev = await asyncio.wait_for(q.get(), config.HEARTBEAT_SECONDS)
                except asyncio.TimeoutError:
                    yield None
                    continue
                yield ev
        finally:
            self.subscribers.discard(q)


def create_run(prompt: str, mode: str, record: bool) -> Run:
    run = Run(new_run_id(), prompt, mode, record)
    RUNS[run.id] = run
    return run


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
