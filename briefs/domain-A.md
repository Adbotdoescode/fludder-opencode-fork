BASELINE RULES (every agent at every level gets these verbatim)

1. Do not write unit tests, test suites, test files or test fixtures. Do not run the repo's existing test suites.
2. Batch your work. Write all of your code first, then check it once at the end: one typecheck plus one run of your piece. Fix what broke, then stop.
3. Make few, large commits: one commit per domain when its work is done. Do not commit after every file.
4. There is no CI during the hackathon. Disable the GitHub Actions workflows inherited by the fork. Do not trigger CI.
5. Do not build retry loops, polling loops, self-review loops or agent-to-agent back-and-forth. Each level makes one pass down the tree and one report back up.
6. Run everything headless. Use claude -p with --dangerously-skip-permissions. Do not use interactive prompts, browser previews or long-lived watchers, except the one dev server you start at the end to verify the app.
7. Stay inside your assigned directories. Do not refactor, rename or reformat anything you were not asked to touch.
8. These rules override the AGENTS.md that ships inside the opencode repo wherever they conflict, especially any rule that requires tests or lint passes.

(Delegator notes on the rules: rule 4 is already done — Actions are disabled on the fork; never push, the delegator pushes. "Fixture" in rule 1 means test fixtures; Domain A's demo replay file is a product asset, not a test fixture. The app's packages/app/AGENTS.md state-machine/test/benchmark rules do NOT apply to this hackathon code — keep it simple, use plain Solid signals/stores.)
SHARED CONTRACTS (frozen; every domain codes against these)

Runtime stack:
  opencode serve (the harness, on its default port) <-> Python engine on :8787 <-> packages/app

Python engine (Domain A) serves on http://localhost:8787 with CORS open to the web dev origin.

  POST /runs   body {prompt: string, projectPath: string, mode: "live" | "replay"}   returns {runId}
  GET  /runs/{runId}/events   Server-Sent Events. Each event's data is one JSON TreeEvent.
  GET  /runs/demo/events      Replays fixtures/demo-run.jsonl with its original timing (sped up 3x).
  GET  /water/constants       Returns the water and price constants plus their source list, for Nerd Mode.

TreeEvent, a union keyed on "type":
  {type:"run_started", runId, prompt, startedAt}
  {type:"node_added", id, parentId: string|null, role:"delegator"|"domain"|"subdomain"|"worker"|"escalation", model, effort:"low"|"medium"|"high", title, summary}
      "summary" is the hover-card text. Example: "Domain 1: Backend, Rust core and Python bindings".
  {type:"node_status", id, status:"queued"|"thinking"|"coding"|"done"|"error", note?}
  {type:"usage", id, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, tokensPerSec}
      Token counts are cumulative for that node. tokensPerSec is the recent rate and drives that cloud's rain intensity.
  {type:"water", totalMl, counterfactualMl, savedMl, costUsd, counterfactualCostUsd, weeklyBudgetMl}
      Sent after every usage change, covering the whole run.
  {type:"escalation", fromId, toId, reason}
  {type:"log", id, text}
      Agent messages that appear in the collapsed chat tab.
  {type:"run_done", runId, durationMs}

Front-end interfaces, in packages/app/src/delegation/contracts.ts. The app is SolidJS, so the UI pieces are Solid components. The 3D pieces are plain three.js factories that work with any framework.

  LiquidMetalFrame (Solid component). Props {children, intensity?: number}. The chrome rim around the chat composer. Domain D builds it and Domain B mounts it.

  createCloud(opts: {role, seed: number}): returns CloudHandle. Domain D builds it and Domain C places and drives it.
    CloudHandle = {
      object3D: THREE.Object3D,
      setLoad(ratio: number 0..1),
          Size, density and darkness grow with this. 0 is a small white puff and 1 is a big heavy grey storm cloud.
      setRain(intensity: number 0..1),
      setActive(active: boolean),
      disturb(worldPoint: THREE.Vector3, velocity: THREE.Vector3),
          Mouse moving through the cloud.
      update(dt: number, camera: THREE.Camera),
      dispose()
    }

  createFloodWater(opts: {bounds: THREE.Box3}): returns FloodHandle. Domain D builds it and Domain C places it.
    FloodHandle = {
      object3D,
      setLevel(meters: number),
      addRipple(worldPoint: THREE.Vector3),
          A raindrop hit.
      setGloom(ratio: number 0..1),
      update(dt),
      dispose()
    }

  Until Domain D delivers, Domain C uses placeholder factories with the same signatures (a few grey spheres for a cloud, a flat blue plane for the water), so nothing waits on D.

CONCRETE CONTRACT FILES (already created by the delegator; read them first; do not edit them):
  • packages/app/src/delegation/contracts.ts — TypeScript types for everything above, plus:
      - CloudHandle also exposes read-only `baseHeight` and `radius` (Domain D's Fable section asks for this so C can place rain).
      - Module locations: fx/index.ts (Domain D) exports createCloud, createFloodWater, LiquidMetalFrame.
        shell/store.ts (Domain B) exports useDelegationStore(), delegationStore, initialDelegationState().
        scene/index.tsx (Domain C) exports DelegationScene, cameraMode (accessor), toggleCameraMode().
      - DelegationState (the store shape B writes and C reads): runId, prompt, phase, nodes (NodeState = node_added fields + status + usage + order + addedAt), nodeOrder, water, escalations, logs, tokenSeries.
      - ENGINE_URL (default http://localhost:8787, overridable via VITE_DELEGATION_ENGINE_URL).
  • engine/contracts.py — the same TreeEvent shapes as TypedDicts. Replay fixture line format: {"t": <ms since run start>, "event": <TreeEvent>}.
  • Placeholder implementations already exist at fx/index.ts (+ fx/liquid-metal-frame-placeholder.tsx), scene/index.tsx and shell/store.ts so every domain compiles from minute one. Each owning domain REPLACES its placeholder file(s) with the real thing, keeping the same exports.
  • `three` and `@types/three` are already added to packages/app.

Model ids (opencode provider "anthropic"): claude-opus-5-5, claude-haiku-5-5, claude-fable-5-2.
WATER AND COST MODEL (Domain A implements it; Nerd Mode displays it with sources)

These are published estimates, deliberately pushed toward the high end because the user asked for exaggeration, and labeled as estimates in the UI:
  Google, Gemini median text prompt (May 2025): about 0.26 mL, data-centre cooling only.
  Li et al., GPT-3 medium-length response: about 17 mL, cooling plus power-station water.
  Mistral and Carbone 4, Le Chat full life-cycle analysis (2025): about 45 mL per 400-token reply, roughly 0.11 mL per output token.

Constants to use (all in one config file so they're easy to tune):
  BASE_ML_PER_OUTPUT_TOKEN = 0.12
  BASE_ML_PER_INPUT_TOKEN = 0.02
  BASE_ML_PER_CACHED_TOKEN = 0.002
  MODEL_WATER_WEIGHT = { haiku: 0.3, opus: 1.0, fable: 2.0 }
      Bigger models burn more energy per token, which is why delegating to Haiku saves water.
  EXAGGERATION = 1.5
  WEEKLY_BUDGET_ML = 400000   (400 L; this drives flood height and gloom)

Counterfactual for "if one AI did it all": re-price every token from the run as if Opus on high produced it, multiplied by 1.35 for the context bloat a single agent carries. The difference between that and the actual run is the saved water and saved money.

Prices: take the current per-token prices for Opus 5.5, Haiku 5.5 and Fable 5.2 from the claude-api skill reference. Do not use remembered prices. Put them in the same config file.
  (Delegator: already looked up from the claude-api skill reference, USD per 1M tokens —
     Opus 5.5:  input 4.00, output 20.00, cache read 0.20, cache write 5.00 (1.25× input)
     Haiku 5.5: input 0.10, output 0.50, cache read 0.01, cache write 0.125
     Fable 5.2: input 8.00, output 40.00, cache read 0.20, cache write 10.00
   Use exactly these.)

Relatable units for notifications: a water bottle is 500 mL, a shower is 65 L, a bathtub is 150 L.
DOMAIN A: DELEGATION ENGINE (Python, driving the opencode harness)
Lead: Opus 5.5, high effort. Workers: Haiku. Directory: engine/ only.

This is the required Python portion of the project (it earns the workshop points), so it must stay real Python, not a shim. It does not reimplement an agent harness. It orchestrates opencode's harness over HTTP.

1. Build a FastAPI and uvicorn app that implements every endpoint and event in SHARED CONTRACTS. Use httpx for calls to opencode serve. Dependencies go in a pyproject.toml or requirements.txt. Add a one-line run script: python -m engine. Read the opencode server URL and password from environment variables.

2. Orchestrator. Every node in the tree is one opencode session, created and prompted through the opencode server API (see briefs/opencode-api.md):

   • Delegator session: anthropic/claude-opus-5-5, high effort. It returns a JSON plan with at least 3 domains, each with a title, summary, size and tasks.
   • One session per domain lead: Opus, high effort for large domains and medium for small ones. Run these concurrently with asyncio.
   • Each lead returns a list of concrete coding tasks. Each task becomes a worker session on anthropic/claude-haiku-5-5 with reasoning off and the lead's exact instructions as its prompt.
   • If a lead reports a blocker, one anthropic/claude-fable-5-2 session handles only that problem, and its result goes back through the delegator to the owning domain.
   Subscribe once to opencode's SSE event stream and map session id to node id. Emit node_status, usage (including a rolling tokensPerSec) and log events from it.

3. Write water.py with the WATER AND COST MODEL above, producing a water event after each usage update.

4. Replay mode: write every event of a live run to fixtures/<runId>.jsonl with timestamps. Also check in a hand-written fixtures/demo-run.jsonl (about 1 delegator, 4 domains, 2 to 4 workers each, one escalation, about 3 minutes long) so the demo works offline and costs no tokens. The replay endpoint plays it back.

5. Your single check: start the server, curl POST /runs in replay mode, read the SSE stream for a few seconds, confirm it parses, and stop. If opencode serve and Anthropic credentials are available, also make one tiny live run with a 1-line prompt.
YOUR ROLE: DOMAIN A LEAD (Opus 5.5, high effort). Allowed directory: engine/ only (plus fixtures under engine/). Read briefs/opencode-api.md first — it documents the opencode HTTP API (sessions, model/variant, prompt, wait, SSE event names and token fields).

Placement notes from the delegator:
• Package layout: engine/ is the Python package (engine/__init__.py, engine/__main__.py so `python -m engine` works from the repo root), engine/requirements.txt (fastapi, uvicorn, httpx, sse-starlette or a plain StreamingResponse). Fixtures go in engine/fixtures/. Python 3.13 is available as python3; create a venv at engine/.venv (gitignore it) and pip install there.
• Env vars: OPENCODE_URL (default http://127.0.0.1:4096), OPENCODE_PASSWORD (Basic auth, user "opencode"), ENGINE_PORT (default 8787). CORS: allow all origins.
• water.py holds every constant from WATER AND COST MODEL plus the prices and a `sources` list; GET /water/constants returns it in the WaterConstants shape from packages/app/src/delegation/contracts.ts (keys BASE_ML_PER_OUTPUT_TOKEN, BASE_ML_PER_INPUT_TOKEN, BASE_ML_PER_CACHED_TOKEN, MODEL_WATER_WEIGHT, EXAGGERATION, WEEKLY_BUDGET_ML, COUNTERFACTUAL_BLOAT, PRICES{opus,haiku,fable:{input,output,cacheRead,cacheWrite}} in USD per 1M, UNITS{bottleMl,showerMl,bathtubMl}, sources[{label,detail,url?}]). Model family = substring match on "haiku"/"opus"/"fable" in the model id.
• mL formula per node: (input*BASE_IN + output*BASE_OUT + (cacheRead+cacheWrite)*BASE_CACHED) * weight(family) * EXAGGERATION. Counterfactual: same token totals priced as opus (weight 1.0) × 1.35 (water and cost).
• Replay: POST /runs with mode "replay" returns a runId whose /runs/{runId}/events stream plays engine/fixtures/demo-run.jsonl at 3x; GET /runs/demo/events does the same directly. Every SSE `data:` is one JSON TreeEvent. Live runs also record to engine/fixtures/<runId>.jsonl ({"t": ms, "event": ...} per line).
• Demo fixture: GENERATE it with a small Python script (engine/scripts/make_demo.py, committed) that builds the event timeline and computes the water events with water.py so the numbers are consistent. Requirements: ~3 minutes of original timing (≈60 s at 3x); 1 delegator (opus, high) → 4 domains (opus; 2 high, 2 medium) with realistic titles/summaries for a plausible project (e.g. "Build a campus lost-and-found web app": Backend API, Frontend UI, Data & search, Auth & deployment) → 2–4 Haiku workers each (low effort); one escalation to a Fable node (role "escalation", model claude-fable-5-2, high) from one struggling domain about 55% through, which then resolves. node_added events arrive staggered (delegator first, then domains ~1–2 s apart, then workers) so the clouds condense one by one. Statuses progress queued→thinking→coding→done. usage events roughly every 0.5–1 s per active node with cumulative tokens and tokensPerSec (workers 40–120 tok/s, leads 20–60). Token totals must be LARGE enough to visibly darken clouds (front end treats ~2M tokens/node as full load): delegator ends ~1.5M, domains 0.8–1.8M, workers 0.3–1.2M, mostly input/cache tokens as agents really are. Scale so the final water totalMl lands at ≈85% of WEEKLY_BUDGET_ML (the demo must visibly flood), and savedMl vs counterfactual is clearly positive. Include ~25 log events with believable agent messages. Ends with run_done.
• Live orchestrator: delegator session (opus, variant "high") gets a system-ish prompt asking for JSON {domains:[{title, summary, size:"large"|"small", tasks:[...]}]} (≥3 domains); parse JSON from the reply text (strip code fences). Domain lead sessions concurrently (asyncio.gather): opus variant high for large, medium for small; each returns JSON {tasks:[{title, instructions}], blocker?: string}. Workers: haiku variant "low" with the lead's exact instructions; run in projectPath (location.directory). If a lead returns a blocker: one fable session (variant "high") on that problem, emit an escalation event, feed its answer back to the owning lead once. Map opencode session id → node id; one SSE subscription to /api/event; on session.step.ended accumulate tokens per node → usage event (+ rolling tokensPerSec over the last ~5 s) → water event; session.text.ended → log event (truncate to ~300 chars); tool events → status "coding"; execution.started → "thinking"; succeeded → "done"; failed → "error". Create sessions with permissions allow-all; also auto-reply "always" to any permission.asked event. Keep it one pass, no retries. Guard live runs with a hard cap (e.g. ≤4 domains, ≤3 workers each).
• Your single check: start the server, curl POST /runs in replay mode, read the SSE stream for a few seconds, confirm it parses, and stop. Then, ONLY if `bun run dev serve --port 4096` starts and GET /api/model lists anthropic models (needs ANTHROPIC_API_KEY or stored credentials — check `env | grep -c ANTHROPIC` and the /api/provider output), do one tiny live run with a 1-line prompt ("Create hello.txt containing hi") against a throwaway projectPath in /tmp, then stop both servers. If no credentials, say so in your report — don't hunt for keys.
• Write engine/README.md with run instructions (keep the existing stub's intent).
HOW YOU WORK (all domain leads)

• Repo root: /Users/adam/Developer/HackTheRidge2026/delegation-station-oc (a fork of anomalyco/opencode named delegation-station-oc; branch dev). Dependencies are installed (bun 1.4.4). Do NOT run `bun install`/`bun add` again unless your domain truly needs a new package — if so, add it with `bun add` inside packages/app only, once.
• Four domain leads run concurrently in this same checkout: A (engine/), B (packages/app/src/delegation/shell/ + routing), C (packages/app/src/delegation/scene/), D (packages/app/src/delegation/fx/). Never touch another domain's files.
• Workers: spawn Haiku workers with the Agent tool — model "haiku", effort "low" — for all code writing (Domain D: see its own section). Launch independent workers in parallel (several Agent calls in ONE message, run_in_background false). Each worker prompt must be self-contained: the BASELINE RULES block verbatim, exact file paths to create/edit, exact exports/props/types (paste the relevant contract types), the behavior, and a path to an existing file whose conventions to copy. Tell workers: write the code, do not run typechecks/tests/dev servers, do not commit, report back the list of files written in ≤5 lines.
• After workers finish: you do the glue edits, then ONE typecheck and ONE run of your piece, fix what broke, stop.
• Typecheck for app domains: `cd packages/app && bun run typecheck` (whole app; only fix errors in YOUR files — ignore pre-existing errors elsewhere and errors in other domains' in-progress files). If that command is too slow or unusable, use `bunx tsc --noEmit -p packages/app/tsconfig.json` and filter output to src/delegation/<your dir>.
• Visual verification (C, D, B) must be headless: you may write ONE throwaway Playwright script in /tmp that opens the page with headless chromium (`bunx playwright` / @playwright/test is in packages/app devDeps; if chromium is missing, run `bunx playwright install chromium` once), takes 1–3 screenshots into /tmp, and then Read the PNGs to judge them. Kill any dev server you started before you finish.
• Standalone lab pages: Vite serves any .html under packages/app in dev, so C and D verify with an html entry inside their own directory (e.g. packages/app/src/delegation/fx/lab.html → http://localhost:<port>/src/delegation/fx/lab.html) — no router edits needed. Start vite once: `cd packages/app && bunx vite --port <your port> --strictPort` in the background (B: 4444, C: 4445, D: 4446) and stop it after the screenshots.
• Commit ONCE at the end, only your own paths: `git add <your dirs> && git commit -m "<domain>: ..."` (never `git add -A`). If git reports index.lock, wait a few seconds and run the same commit once more. Do not push.
• Final report (your last message, ≤25 lines): what works, what was cut, exact run command for your piece, and any BLOCKER that needs escalation (state the precise problem). The delegator reads only this.
• Time budget: you have about 85 minutes wall-clock total. Plan in ≤10 minutes, workers ≤45 minutes, glue + check + commit ≤25 minutes. If behind, cut scope rather than overrun.


Begin now. You are running headless with no human available; make reasonable decisions yourself and finish with the final report.
