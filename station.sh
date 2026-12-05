#!/usr/bin/env bash
# Delegation Station: start opencode serve + Python engine + app on this Mac.
#   ./station.sh          -> web app in your browser
#   ./station.sh desktop  -> Electron desktop app
set -euo pipefail
cd "$(dirname "$0")"
export OPENCODE_PASSWORD="${OPENCODE_PASSWORD:-station}"
export OPENCODE_URL="${OPENCODE_URL:-http://127.0.0.1:4096}"
export OPENCODE_PROVIDER="${OPENCODE_PROVIDER:-claude-agent}"
mkdir -p logs
pids=()
cleanup() { kill "${pids[@]}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

[ -d node_modules ] || bun install
if [ ! -x engine/.venv/bin/python ]; then
  python3 -m venv engine/.venv
  engine/.venv/bin/pip install -q -r engine/requirements.txt
fi

bun run dev serve --hostname 127.0.0.1 --port 4096 > logs/opencode.log 2>&1 & pids+=($!)
engine/.venv/bin/python -m engine > logs/engine.log 2>&1 & pids+=($!)

if [ "${1:-}" = "desktop" ]; then
  bun run --cwd packages/desktop dev
else
  bun run dev:web > logs/web.log 2>&1 & pids+=($!)
  until curl -s -o /dev/null http://localhost:3000 2>/dev/null || grep -qE 'Local:.*http' logs/web.log; do sleep 1; done
  url=$(grep -oE 'http://localhost:[0-9]+' logs/web.log | head -1)
  echo "Delegation Station running at ${url:-http://localhost:3000}  (Ctrl+C to stop)"
  [ -n "${NO_OPEN:-}" ] || open "${url:-http://localhost:3000}"
  wait
fi
