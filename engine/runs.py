from __future__ import annotations

import asyncio
import json
import secrets
import time
from pathlib import Path

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"
DEMO_FIXTURE = FIXTURES_DIR / "demo-run.jsonl"

RUNS: dict[str, Run] = {}


def new_run_id() -> str:
    return "run_" + secrets.token_hex(5)


class Run:
    def __init__(self, run_id: str, prompt: str, record_path: Path | None = None):
        self.id = run_id
        self.prompt = prompt
        self.history: list[dict] = []
        self.done = False
        self.started = time.monotonic()
        self.record_path = record_path
        # asyncio.Condition needs a running loop, so emit() (sync) wakes Events held here instead.
        self._waiters: set[asyncio.Event] = set()
        if record_path:
            record_path.parent.mkdir(parents=True, exist_ok=True)

    def emit(self, event: dict) -> None:
        t = int((time.monotonic() - self.started) * 1000)
        self.history.append(event)
        if self.record_path:
            with self.record_path.open("a") as f:
                f.write(json.dumps({"t": t, "event": event}) + "\n")
        if event["type"] == "run_done":
            self.done = True
        for waiter in self._waiters:
            waiter.set()
        self._waiters.clear()

    async def events(self):
        i = 0
        while True:
            while i < len(self.history):
                yield self.history[i]
                i += 1
            if self.done:
                return
            waiter = asyncio.Event()
            self._waiters.add(waiter)
            await waiter.wait()


async def replay_into(run: Run, path: Path, speed: float = 3.0) -> None:
    if not path.exists():
        run.emit({"type": "log", "id": "engine", "text": "demo fixture missing"})
        run.emit({"type": "run_done", "runId": run.id, "durationMs": 0})
        return

    records = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    prev_t = 0
    for rec in records:
        await asyncio.sleep(max(0, (rec["t"] - prev_t) / 1000 / speed))
        prev_t = rec["t"]
        ev = dict(rec["event"])
        if ev["type"] == "run_started":
            ev["runId"] = run.id
            ev["startedAt"] = time.time() * 1000
        elif ev["type"] == "run_done":
            ev["runId"] = run.id
            ev["durationMs"] = int(ev["durationMs"] / speed)
        run.emit(ev)

    if not records or records[-1]["event"]["type"] != "run_done":
        run.emit({"type": "run_done", "runId": run.id, "durationMs": int(prev_t / speed)})
