import asyncio
import json
from collections.abc import AsyncIterator
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from engine.runs import RUNS, Run, create_run, replay
from engine.water import constants_payload

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

# Strong references to background run tasks so they are not garbage collected.
TASKS: set[asyncio.Task] = set()


class CreateRunBody(BaseModel):
    prompt: str
    projectPath: str = ""
    mode: Literal["live", "replay"] = "replay"


@app.post("/runs")
async def post_run(body: CreateRunBody) -> dict:
    run = create_run(body.prompt, body.mode, record=body.mode == "live")
    if body.mode == "live":
        from engine.orchestrator import run_live

        coro = run_live(run, body.projectPath)
    else:
        coro = replay(run)
    task = asyncio.create_task(coro)
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    return {"runId": run.id}


# Must be declared before /runs/{run_id}/events so "demo" is not treated as a run id.
@app.get("/runs/demo/events")
async def demo_events() -> StreamingResponse:
    run = create_run("demo", "replay", record=False)
    task = asyncio.create_task(replay(run))
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    return sse(run)


@app.get("/runs/{run_id}/events")
async def run_events(run_id: str) -> StreamingResponse:
    if run_id not in RUNS:
        raise HTTPException(status_code=404, detail="run not found")
    return sse(RUNS[run_id])


@app.get("/water/constants")
async def water_constants() -> dict:
    return constants_payload()


@app.get("/health")
async def health() -> dict:
    return {"ok": True}


def sse(run: Run) -> StreamingResponse:
    async def gen() -> AsyncIterator[str]:
        yield ": connected\n\n"
        async for ev in run.stream():
            if ev is None:
                yield ": heartbeat\n\n"
            else:
                yield "data: " + json.dumps(ev) + "\n\n"

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
