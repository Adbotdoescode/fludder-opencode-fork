import asyncio
import json
import os
import shutil
import subprocess
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from engine import config, locations, store
from engine.runs import RUNS, Run, approve_run, cancel_run, create_run, replay, send_message, stop_all, stop_run
from engine.water import constants_payload


@asynccontextmanager
async def lifespan(app: FastAPI):
    store.load_settings()
    yield
    await stop_all()


app = FastAPI(lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.include_router(locations.router)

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
    projectId: str | None = None
    autoApprove: bool = False


@app.post("/runs")
async def post_run(body: CreateRunBody) -> dict:
    project = store.get_project(body.projectId) if body.projectId else None
    raw_path = body.projectPath if body.projectPath.strip() or project is None else project["path"]
    directory = str(Path(raw_path).expanduser().resolve()) if raw_path.strip() else ""
    run = create_run(
        body.prompt,
        body.mode,
        record=body.mode == "live",
        project_id=project["id"] if project else None,
        project_path=directory,
        auto_approve=body.autoApprove,
    )
    if body.mode == "live":
        from engine.orchestrator import run_live

        if not directory:
            directory = str(config.SANDBOX_DIR / run.id)
            run.project_path = directory
        RUN_DIRS[run.id] = (directory, run.started)
        coro = run_live(run, raw_path)
    else:
        coro = replay(run, demo_fixture_for(body.prompt))
    task = asyncio.create_task(coro)
    TASKS.add(task)
    task.add_done_callback(TASKS.discard)
    run.add_task(task)
    return {"runId": run.id}


def demo_fixture_for(prompt: str):
    """Demo mode is the premade showcase run (no tokens). Typed prompts run live; the demo never pretends to be one."""
    return config.DEMO_FIXTURE


# Must be declared before /runs/{run_id}/events so "demo" is not treated as a run id.
@app.get("/runs/demo/events")
async def demo_events() -> StreamingResponse:
    run = create_run("demo", "replay", record=False, auto_approve=True)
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


@app.post("/runs/{run_id}/approve")
async def run_approve(run_id: str) -> dict:
    run = RUNS.get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="run not found")
    if not await approve_run(run):
        raise HTTPException(status_code=409, detail="run is not waiting for approval")
    return {"ok": True}


@app.post("/runs/{run_id}/cancel")
async def run_cancel(run_id: str) -> dict:
    run = RUNS.get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="run not found")
    sessions = await cancel_run(run)
    return {"ok": True, "runId": run_id, "sessions": sessions}


@app.get("/runs")
async def list_runs() -> dict:
    live = sorted((r for r in RUNS.values() if not is_placeholder(r)), key=lambda r: r.started, reverse=True)
    listed = [r.summary() for r in [*(r for r in live if not r.done), *(r for r in live if r.done)]]
    live_ids = {r.id for r in live}
    past = [without_detail(h) for h in store.history() if h["id"] not in live_ids]
    return {"runs": [*listed, *past][:50]}


@app.get("/runs/{run_id}/agents")
async def run_agents(run_id: str) -> dict:
    run = RUNS.get(run_id)
    if run is not None:
        return {"agents": run.agents()}
    return {"agents": history_agents(history_entry(run_id))}


@app.get("/runs/{run_id}/logs")
async def run_logs(run_id: str) -> dict:
    run = RUNS.get(run_id)
    if run is not None:
        return {"logs": run.logs}
    return {"logs": history_entry(run_id).get("logs", [])}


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


@app.put("/water/constants")
async def put_water_constants(body: dict) -> dict:
    try:
        store.apply_water(body)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return constants_payload()


@app.delete("/water/constants")
async def delete_water_constants() -> dict:
    store.reset_water()
    return constants_payload()


class ProjectBody(BaseModel):
    name: str
    path: str = ""


@app.get("/projects")
async def list_projects() -> dict:
    runs = all_runs()
    return {"projects": [{**p, **project_totals(p["id"], runs)} for p in store.list_projects()]}


@app.post("/projects")
async def post_project(body: ProjectBody) -> dict:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name is required")
    project = store.create_project(name, body.path)
    return {**project, **project_totals(project["id"], all_runs())}


@app.delete("/projects/{project_id}")
async def delete_project(project_id: str) -> dict:
    if not store.delete_project(project_id):
        raise HTTPException(status_code=404, detail="project not found")
    return {"ok": True}


@app.get("/stats")
async def stats() -> dict:
    runs = all_runs()
    # field name kept as weekMl for the API; it now holds TODAY's usage (local day), matching the daily flood budget
    week_ago_ms = time.mktime(time.localtime()[:3] + (0, 0, 0, 0, 0, -1)) * 1000
    return {
        "allTime": run_totals([r for r in runs if r.get("mode") == "live"]),
        "weekMl": round(sum(r["totalMl"] for r in runs if r.get("mode") == "live" and r["startedAt"] >= week_ago_ms), 1),
        "weeklyBudgetMl": config.WEEKLY_BUDGET_ML,
    }


@app.get("/health")
async def health() -> dict:
    return {"ok": True}


def is_placeholder(run: Run) -> bool:
    return run.prompt == "demo" and not run.nodes


def without_detail(entry: dict) -> dict:
    summary = {k: v for k, v in entry.items() if k not in ("agentList", "logs")}
    # entries written before "agentList" existed kept the list itself under "agents"
    if isinstance(summary.get("agents"), list):
        summary["agents"] = len(summary["agents"])
    return summary


def history_agents(entry: dict) -> list:
    if "agentList" in entry:
        return entry["agentList"]
    return entry["agents"] if isinstance(entry.get("agents"), list) else []


def history_entry(run_id: str) -> dict:
    entry = store.get_history(run_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="run not found")
    return entry


def all_runs() -> list[dict]:
    """Every known run once as a summary: in-memory runs (live state), then history entries they do not shadow."""
    live = [r.summary() for r in RUNS.values() if not is_placeholder(r)]
    live_ids = {r["id"] for r in live}
    return [*live, *(without_detail(h) for h in store.history() if h["id"] not in live_ids)]


def project_totals(project_id: str, runs: list[dict]) -> dict:
    mine = [r for r in runs if r["projectId"] == project_id]
    return {
        "lastRunAt": max((r["startedAt"] for r in mine), default=None),
        "runs": len(mine),
        "totalWaterMl": round(sum(r["totalMl"] for r in mine), 1),
        "totalCostUsd": round(sum(r["costUsd"] for r in mine), 4),
        "totalTokens": sum(r["tokens"] for r in mine),
    }


def run_totals(runs: list[dict]) -> dict:
    return {
        "runs": len(runs),
        "liveRuns": sum(1 for r in runs if r["mode"] == "live"),
        "replayRuns": sum(1 for r in runs if r["mode"] == "replay"),
        "totalMl": round(sum(r["totalMl"] for r in runs), 1),
        "counterfactualMl": round(sum(r["counterfactualMl"] for r in runs), 1),
        "savedMl": round(sum(r["savedMl"] for r in runs), 1),
        "costUsd": round(sum(r["costUsd"] for r in runs), 4),
        "counterfactualCostUsd": round(sum(r["counterfactualCostUsd"] for r in runs), 4),
        "tokens": sum(r["tokens"] for r in runs),
    }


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
