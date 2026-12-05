# Delegation Station engine

Python (FastAPI) orchestrator. It drives `opencode serve` over HTTP: each tree node is one opencode session. It streams TreeEvents on :8787. The shared contract is in `engine/contracts.py`.

## Setup

```
python3 -m venv engine/.venv && engine/.venv/bin/pip install -r engine/requirements.txt
```

## Run

From the repo root:

```
engine/.venv/bin/python -m engine
```

Environment variables:

- `OPENCODE_URL`: opencode server URL (default `http://127.0.0.1:4096`)
- `OPENCODE_PASSWORD`: password for Basic auth (user `opencode`)
- `ENGINE_PORT`: engine port (default `8787`)
- `ENGINE_HOST`: engine bind host (default `127.0.0.1`)

To start the opencode harness:

```
OPENCODE_PASSWORD=secret bun run dev serve --port 4096
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/runs` | Start a run. Body: `{prompt, projectPath, mode}`. Returns `{runId}` |
| GET | `/runs/{runId}/events` | SSE stream of TreeEvents (`data:` lines) |
| GET | `/runs/demo/events` | Replays the demo fixture at 3x speed |
| GET | `/water/constants` | Water and price constants with sources |

## Replay vs live

- `replay` (default) plays `engine/fixtures/demo-run.jsonl` back at 3x speed. It needs no opencode server.
- `live` drives opencode and records each run to `engine/fixtures/run_<id>.jsonl`. Those recordings are git-ignored.

## Regenerating the demo fixture

```
engine/.venv/bin/python -m engine.scripts.make_demo
```

## Quick checks

```
curl -N http://localhost:8787/runs/demo/events
curl http://localhost:8787/water/constants
curl http://localhost:8787/health
```
