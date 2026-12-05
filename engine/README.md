# engine
Python delegation engine (FastAPI + httpx). Drives opencode's headless server; serves TreeEvents over SSE on :8787.

Setup (once): python3 -m venv engine/.venv && engine/.venv/bin/pip install -r engine/requirements.txt

Run (from repo root):
  1. opencode harness (live mode only): cd packages/cli && OPENCODE_PASSWORD=station bun run dev serve --hostname 127.0.0.1 --port 4096
  2. engine: engine/.venv/bin/python -m engine

Env: OPENCODE_URL (http://127.0.0.1:4096), OPENCODE_PASSWORD (station), OPENCODE_PROVIDER (claude-agent; or anthropic),
ENGINE_HOST (127.0.0.1), ENGINE_PORT (8787).

Endpoints: POST /runs {prompt, projectPath, mode: live|replay} -> {runId}; GET /runs/{runId}/events (SSE);
GET /runs/demo/events (replays fixtures/demo-run.jsonl at 3x); GET /water/constants; GET /health.

Live runs record to fixtures/<runId>.jsonl; blank projectPath uses sandbox/<runId>.
Regenerate the demo: engine/.venv/bin/python -m engine.tools.make_demo
Water constants and prices: config.py. Model: water.py.
