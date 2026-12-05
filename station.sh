#!/usr/bin/env bash
# Delegation Station: start opencode serve + Python engine + app on this Mac.
#   ./station.sh          -> web app in your browser (starts opencode :4096, engine :8787, web :3000)
#   ./station.sh desktop  -> Electron dev app (the app starts opencode :4096 and engine :8787 itself)
#   ./station.sh app      -> builds an unsigned arm64 .app into ~/Applications (the app starts its servers)
set -euo pipefail
cd "$(dirname "$0")"
export OPENCODE_PASSWORD="${OPENCODE_PASSWORD:-station}"
export OPENCODE_URL="${OPENCODE_URL:-http://127.0.0.1:4096}"
export OPENCODE_PROVIDER="${OPENCODE_PROVIDER:-claude-agent}"

[ -d node_modules ] || bun install
if [ ! -x engine/.venv/bin/python ]; then
  python3 -m venv engine/.venv
  engine/.venv/bin/pip install -q -r engine/requirements.txt
fi

if [ "${1:-}" = "app" ]; then
  export DELEGATION_STATION_REPO="$PWD"
  (cd packages/desktop && OPENCODE_CHANNEL=dev bun run build && OPENCODE_CHANNEL=dev bun run pack)
  src=$(ls -d packages/desktop/dist/mac-arm64/*.app 2>/dev/null | head -1)
  [ -n "$src" ] || { echo "No .app produced under packages/desktop/dist/mac-arm64"; exit 1; }
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/Delegation Station.app"
  cp -R "$src" "$HOME/Applications/Delegation Station.app"
  xattr -cr "$HOME/Applications/Delegation Station.app" 2>/dev/null || true
  echo "Installed: $HOME/Applications/Delegation Station.app"
  [ -n "${NO_OPEN:-}" ] || open "$HOME/Applications/Delegation Station.app"
  exit 0
fi

if [ "${1:-}" = "desktop" ]; then
  export DELEGATION_STATION_REPO="$PWD"
  exec bun run --cwd packages/desktop dev
fi

mkdir -p logs
pids=()
cleanup() { kill "${pids[@]}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

bun run dev serve --hostname 127.0.0.1 --port 4096 > logs/opencode.log 2>&1 & pids+=($!)
engine/.venv/bin/python -m engine > logs/engine.log 2>&1 & pids+=($!)

bun run dev:web > logs/web.log 2>&1 & pids+=($!)
until curl -s -o /dev/null http://localhost:3000 2>/dev/null || grep -qE 'Local:.*http' logs/web.log; do sleep 1; done
url=$(grep -oE 'http://localhost:[0-9]+' logs/web.log | head -1)
echo "Delegation Station running at ${url:-http://localhost:3000}  (Ctrl+C to stop)"
[ -n "${NO_OPEN:-}" ] || open "${url:-http://localhost:3000}"
wait
