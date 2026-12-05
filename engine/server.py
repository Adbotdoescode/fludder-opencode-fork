import asyncio
import json
import os
import shutil
import subprocess
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from engine import config
from engine.runs import RUNS, Run, create_run, replay, send_message, stop_all, stop_run
from engine.water import constants_payload


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    await stop_all()


app = FastAPI(lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

# Strong references to background run tasks so they are not garbage collected.
TASKS: set[asyncio.Task] = set()

# Working directory and start time per live run, used by the run files endpoint.
RUN_DIRS: dict[str, tuple[str, float]] = {}

SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "target", ".turbo", ".cache"}
MAX_FILES = 200


class CreateRunBody(BaseModel):
    prompt: str
    projectPath: str = ""
    mode: Literal["live", "replay"] = "replay"
    harness: str = "claude-code"


@app.post("/runs")
async def post_run(body: CreateRunBody) -> dict:
    run = create_run(body.prompt, body.mode, record=body.mode == "live")
    if body.mode == "live":
        from engine.orchestrator import run_live

        directory = str(Path(body.projectPath).expanduser().resolve()) if body.projectPath.strip() else str(config.SANDBOX_DIR / run.id)
        RUN_DIRS[run.id] = (directory, run.started)
        coro = run_live(run, body.projectPath)
    else:
        coro = replay(run)
    task = asyncio.create_task(coro)
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    run.add_task(task)
    return {"runId": run.id}


# Must be declared before /runs/{run_id}/events so "demo" is not treated as a run id.
@app.get("/runs/demo/events")
async def demo_events() -> StreamingResponse:
    run = create_run("demo", "replay", record=False)
    task = asyncio.create_task(replay(run))
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    run.add_task(task)
    return sse(run)


class MessageBody(BaseModel):
    text: str
    targetId: str | None = None


@app.post("/runs/{run_id}/message")
async def run_message(run_id: str, body: MessageBody) -> dict:
    run = RUNS.get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="run not found")
    if run.done or run.stopping:
        raise HTTPException(status_code=409, detail="run is not active")
    if not body.text.strip():
        raise HTTPException(status_code=400, detail="empty message")
    try:
        target = await send_message(run, body.text.strip(), body.targetId)
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))
    return {"ok": True, "targetId": target}


@app.post("/runs/{run_id}/stop")
async def run_stop(run_id: str) -> dict:
    run = RUNS.get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="run not found")
    sessions = await stop_run(run)
    return {"stopped": True, "runId": run_id, "sessions": sessions}


@app.post("/stop-all")
async def post_stop_all() -> dict:
    return {"stopped": await stop_all()}


@app.get("/runs/{run_id}/events")
async def run_events(run_id: str) -> StreamingResponse:
    if run_id not in RUNS:
        raise HTTPException(status_code=404, detail="run not found")
    return sse(RUNS[run_id])


@app.get("/runs/{run_id}/files")
async def run_files(run_id: str) -> dict:
    if run_id not in RUN_DIRS:
        raise HTTPException(status_code=404, detail="run not found")
    directory, started = RUN_DIRS[run_id]
    files = await asyncio.to_thread(scan, directory, started)
    return {"projectPath": directory, "files": files}


@app.get("/harness/claude")
async def harness_claude() -> dict:
    disconnected = {"connected": False, "account": None, "authMethod": None}
    try:
        exe = shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
        if not os.path.exists(exe):
            return disconnected
        proc = await asyncio.to_thread(subprocess.run, [exe, "auth", "status"], capture_output=True, text=True, timeout=8)
        if proc.returncode != 0:
            return disconnected
        data = json.loads(proc.stdout)
        return {"connected": bool(data.get("loggedIn")), "account": data.get("email"), "authMethod": data.get("authMethod")}
    except Exception:
        return disconnected


def scan(directory: str, started: float) -> list[dict]:
    found: list[dict] = []
    if not os.path.isdir(directory):
        return found
    for root, dirnames, filenames in os.walk(directory):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            abs_path = os.path.join(root, name)
            try:
                mtime = os.stat(abs_path).st_mtime
            except OSError:
                continue
            if mtime >= started - 1.0:
                found.append({"path": Path(abs_path).relative_to(directory).as_posix(), "absPath": abs_path, "mtime": mtime})
                if len(found) >= MAX_FILES:
                    break
        if len(found) >= MAX_FILES:
            break
    return sorted(found, key=lambda f: f["mtime"], reverse=True)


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
