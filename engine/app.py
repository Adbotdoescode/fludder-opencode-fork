import asyncio
import json
import os
from typing import Literal

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from . import water
from .runs import DEMO_FIXTURE, FIXTURES_DIR, RUNS, Run, new_run_id, replay_into

app = FastAPI(title="Delegation Station engine")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

# Strong references so background tasks are not garbage-collected mid-run.
TASKS: set[asyncio.Task] = set()


def spawn(coro) -> None:
    task = asyncio.create_task(coro)
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)


class CreateRunBody(BaseModel):
    prompt: str = ""
    projectPath: str = ""
    mode: Literal["live", "replay"] = "replay"


@app.post("/runs")
async def create_run(body: CreateRunBody):
    run_id = new_run_id()
    if body.mode == "replay":
        run = Run(run_id, body.prompt)
        spawn(replay_into(run, DEMO_FIXTURE))
    else:
        from .orchestrator import run_live

        run = Run(run_id, body.prompt, record_path=FIXTURES_DIR / f"{run_id}.jsonl")
        # Blank or "." gets a fresh sandbox folder per run, so live agents never write into this repo.
        raw = (body.projectPath or "").strip()
        if raw in ("", "."):
            project_path = os.path.join(os.path.expanduser("~/DelegationStationRuns"), run_id)
        else:
            project_path = os.path.abspath(os.path.expanduser(raw))
        os.makedirs(project_path, exist_ok=True)
        spawn(run_live(run, body.prompt, project_path))
    RUNS[run_id] = run
    return {"runId": run_id}


async def stream_events(run: Run):
    # Comment line first so the client receives headers and the stream opens immediately.
    yield ": connected\n\n"
    async for ev in run.events():
        yield f"data: {json.dumps(ev)}\n\n"


def sse(run: Run) -> StreamingResponse:
    return StreamingResponse(
        stream_events(run),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# Declared before /runs/{run_id}/events so "demo" is not captured as a run id.
@app.get("/runs/demo/events")
async def demo_events():
    run = Run("demo", "Build a campus lost-and-found web app")
    spawn(replay_into(run, DEMO_FIXTURE))
    return sse(run)


@app.get("/runs/{run_id}/events")
async def run_events(run_id: str):
    run = RUNS.get(run_id)
    if run is None:
        return JSONResponse({"error": "unknown run"}, status_code=404)
    return sse(run)


@app.get("/water/constants")
def water_constants():
    return water.constants()


@app.get("/health")
def health():
    return {"ok": True}
