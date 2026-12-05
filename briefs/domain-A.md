DELEGATION STATION: DOMAIN LEAD BRIEF

Repo root: /Users/adam/Developer/HackTheRidge2026/delegation-station (fork of opencode, Bun monorepo, default branch dev). Dependencies are installed; three@0.170.0 and @types/three are already in packages/app. You are a DOMAIN LEAD launched headless by the delegator. Total project budget is 2.5 hours; your domain must be committed within about 75 minutes of starting. If you run behind, cut scope, never extend.

Delegation Station is a fork of opencode. We reuse opencode's agent harness (headless server, sessions, providers, tools, event stream). On top of it we build an agent organizer: a project rundown goes into a chat box; the work is split into a domain tree (a big model plans, small models write code); the tree is drawn as a sky of CLOUDS over a 3D model of Iroquois Ridge High School in Oakville, Ontario. Each agent is one cloud that grows darker and heavier as it burns tokens; clouds rain onto the school and the school floods as the run's total water use rises. Pitch: sustainability and efficiency, small worker models do the typing so the run uses fewer expensive tokens and less water than one big model, and the UI shows that saving.

USER REQUIREMENTS ADDED BY THE OWNER (apply where relevant to your domain):
  • The finished product must run locally as an application on the owner's Mac (Apple Silicon, macOS).
  • Live runs use opencode's NATIVE Claude Code support: opencode's "claude-agent" provider, which runs models through the local Claude Code login (no ANTHROPIC_API_KEY needed). See briefs/opencode-api.md.

HOW YOU WORK
  You think, plan, and write exact file-by-file instructions. You do not write code yourself except small glue edits to wire your workers' output together (Domain D's lead is the exception, see its section). Spawn workers with the Agent tool using model "haiku" and effort "low" (no extended thinking). Each worker gets one self-contained task: exact files to create or edit, exact exports, props and types, the behavior, and conventions to copy (with a path to an existing example file). Run workers in parallel: several Agent calls in one message. Also paste the BASELINE RULES into every worker prompt. Only if one part is clearly too large for you to plan, you may launch ONE subdomain lead as a headless process: claude -p --model claude-opus-5-5 --effort medium --dangerously-skip-permissions "<brief>". Skip this unless clearly needed.
  If you hit a blocker you cannot solve in your single pass (broken architecture, visual clearly wrong, algorithm that doesn't work), do not loop: write it to logs/BLOCKER-<domain>.md with a precise description and finish the rest. The delegator handles escalation.
  At the end: one typecheck (from packages/app: bun run typecheck, for front-end domains; filter output to your directory) plus one run of your piece, fix what broke, then ONE commit (git add only your directories; message style "feat(<area>): ..."). Do NOT push. Finish with a short report (what works, what was cut, how to run it, any blocker) as your final message.

BASELINE RULES (every agent at every level gets these verbatim)

1. Do not write unit tests, test suites, test files or test fixtures. Do not run the repo's existing test suites.
2. Batch your work. Write all of your code first, then check it once at the end: one typecheck plus one run of your piece. Fix what broke, then stop.
3. Make few, large commits: one commit per domain when its work is done. Do not commit after every file.
4. There is no CI during the hackathon. Disable the GitHub Actions workflows inherited by the fork. Do not trigger CI.
5. Do not build retry loops, polling loops, self-review loops or agent-to-agent back-and-forth. Each level makes one pass down the tree and one report back up.
6. Run everything headless. Use claude -p with --dangerously-skip-permissions. Do not use interactive prompts, browser previews or long-lived watchers, except the one dev server you start at the end to verify the app.
7. Stay inside your assigned directories. Do not refactor, rename or reformat anything you were not asked to touch.
8. These rules override the AGENTS.md that ships inside the opencode repo wherever they conflict, especially any rule that requires tests or lint passes.

(Rule 4 note: Actions are already disabled on the fork by the delegator. Other domains are working in the same checkout concurrently; never run git stash, git reset, git checkout of files, or git add -A. Only git add your own paths.)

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

Front-end interfaces, in packages/app/src/delegation/contracts.ts (ALREADY WRITTEN, read it; do not edit it). The app is SolidJS, so the UI pieces are Solid components. The 3D pieces are plain three.js factories that work with any framework.

  LiquidMetalFrame (Solid component). Props {children, intensity?: number}. The chrome rim around the chat composer. Domain D builds it and Domain B mounts it.
    Import path: packages/app/src/delegation/fx/index.ts exports { LiquidMetalFrame, createCloud, createFloodWater }.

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
      dispose(),
      baseHeight: number, radius: number   (added so C can place rain)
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

  Until Domain D delivers, Domain C uses placeholder factories with the same signatures (a few grey spheres for a cloud, a flat blue plane for the water), so nothing waits on D. Domain B uses a plain bordered div placeholder for LiquidMetalFrame. Placeholders live in your own directory and are swapped for the fx/index.ts import by the delegator at integration (or by you if fx/index.ts already exists when you finish).

  Event store (Domain B builds it): packages/app/src/delegation/shell/store.ts exports
    useDelegation(): { nodes: Record<id, NodeState>, order: string[], water: WaterEvent | null, escalations: EscalationEvent[], logs: {id,text,t}[], run: {runId, prompt, startedAt, done} | null, history: {t, totalTokens}[] }
    where NodeState = node_added fields + {status, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, tokensPerSec, waterMl}
    and startRun(prompt: string, mode: "live"|"replay"): Promise<void>.
  Camera mode (Domain C builds it): packages/app/src/delegation/scene/camera-mode.ts exports a Solid signal pair: cameraMode(): "top"|"street" and setCameraMode(m). Domain B's hint reads and toggles it. Whichever of B/C finishes first creates the file if missing, with exactly: import { createSignal } from "solid-js"; export const [cameraMode, setCameraMode] = createSignal<"top"|"street">("top").
  DelegationScene: packages/app/src/delegation/scene/DelegationScene.tsx exports component DelegationScene (no props), which reads useDelegation(). Domain B mounts it as the full-screen background.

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
  EXAGGERATION = 1.5
  WEEKLY_BUDGET_ML = 400000   (400 L; this drives flood height and gloom)

Counterfactual for "if one AI did it all": re-price every token from the run as if Opus on high produced it, multiplied by 1.35 for the context bloat a single agent carries. The difference between that and the actual run is the saved water and saved money.

Prices (USD per million tokens, from the claude-api skill reference, cached 2026-11-03):
  claude-opus-5-5:  input 4.00, output 20.00, cache read 0.20, cache write 5.00
  claude-haiku-5-5: input 0.10, output 0.50, cache read 0.01, cache write 0.125
  claude-fable-5-2: input 8.00, output 40.00, cache read 0.20, cache write 10.00
  (cache write = 1.25x input, ephemeral 5-minute cache)

Relatable units for notifications: a water bottle is 500 mL, a shower is 65 L, a bathtub is 150 L.

YOUR DOMAIN: A, DELEGATION ENGINE (Python, driving the opencode harness)
Lead: Opus 5.5, high effort. Workers: Haiku. Directory: engine/ only (plus a root-level engine run note in your final report).
Read briefs/opencode-api.md FIRST (written from the source; verify the uncertain points against packages/protocol/src only as needed).

This is the required Python portion of the project (it earns the workshop points), so it must stay real Python, not a shim. It does not reimplement an agent harness. It orchestrates opencode's harness over HTTP.

1. Build a FastAPI and uvicorn app that implements every endpoint and event in SHARED CONTRACTS. Use httpx for calls to opencode serve. Dependencies go in a pyproject.toml or requirements.txt. Add a one-line run script: python -m engine. Read the opencode server URL and password from environment variables.
   Concretely: engine/requirements.txt; create a venv at engine/.venv (python3 -m venv) and install into it; `python -m engine` must be runnable from the repo root with that venv. Add engine/.venv to a .gitignore inside engine/. Env vars: OPENCODE_URL (default http://127.0.0.1:4096), OPENCODE_PASSWORD (default "station"), OPENCODE_PROVIDER (default "claude-agent"). engine/contracts.py already exists; import from it, do not change it.

2. Orchestrator. Every node in the tree is one opencode session, created and prompted through the opencode server API (see briefs/opencode-api.md):
   • Delegator session: anthropic/claude-opus-5-5, high effort. It returns a JSON plan with at least 3 domains, each with a title, summary, size and tasks.
   • One session per domain lead: Opus, high effort for large domains and medium for small ones. Run these concurrently with asyncio.
   • Each lead returns a list of concrete coding tasks. Each task becomes a worker session on anthropic/claude-haiku-5-5 with reasoning off and the lead's exact instructions as its prompt.
   • If a lead reports a blocker, one anthropic/claude-fable-5-2 session handles only that problem, and its result goes back through the delegator to the owning domain.
   Subscribe once to opencode's SSE event stream and map session id to node id. Emit node_status, usage (including a rolling tokensPerSec) and log events from it.
   OWNER OVERRIDE: use opencode's native Claude Code support. Default provider is "claude-agent" (local Claude Code login). At startup of a live run, GET the model list and resolve model ids for opus / haiku / fable by matching substrings ("opus", "haiku", "fable"), falling back to opus when fable is absent. Effort is the session model "variant" (low/medium/high; workers "low" since reasoning can't be fully off). Keep an OPENCODE_PROVIDER=anthropic path that uses the claude-* ids above. Node "model" strings emitted in TreeEvents should be the friendly ids claude-opus-5-5 / claude-haiku-5-5 / claude-fable-5-2 so water weights match. If projectPath is blank, create a sandbox dir under engine/sandbox/<runId> (gitignored) and use it as the opencode location directory. Keep prompts short so a live demo run is cheap; cap at 4 domains and 3 workers per domain.

3. Write water.py with the WATER AND COST MODEL above, producing a water event after each usage update. Constants and prices in engine/config.py. GET /water/constants returns them plus the sources list (label, value, url) and a note "estimates, deliberately high".

4. Replay mode: write every event of a live run to fixtures/<runId>.jsonl with timestamps. Also check in a hand-written fixtures/demo-run.jsonl (about 1 delegator, 4 domains, 2 to 4 workers each, one escalation, about 3 minutes long) so the demo works offline and costs no tokens. The replay endpoint plays it back.
   fixtures live at engine/fixtures/. Each line: {"t": seconds_from_start, "event": TreeEvent}. Generate demo-run.jsonl with a small Python script (engine/tools/make_demo.py, deterministic seed) rather than by hand: realistic node_added order (delegator, then domains, then workers), status transitions, usage climbing so total tokens across the run reach about 2.5M (so clouds visibly darken) and water reaches ~60-80% of WEEKLY_BUDGET_ML by the end (exaggerate per-event water using the same model; if the honest model gives too little, scale tokens up — the demo must flood visibly), logs every few seconds, one escalation to a fable node around 60%, run_done at ~180 s (replayed 3x faster ⇒ ~60 s on screen? NO: the timeline in the file is ~540 s so that 3x replay yields ~3 minutes). POST /runs with mode "replay" returns a runId whose /runs/{runId}/events replays demo-run.jsonl. Water events in replay may be recomputed live by water.py from the usage events.
   SSE: use sse-starlette or a StreamingResponse with "data: <json>\n\n"; send a comment heartbeat every 15 s. Late subscribers to a live run first receive all past events of that run (buffer per run) then live ones.

5. Your single check: start the server, curl POST /runs in replay mode, read the SSE stream for a few seconds, confirm it parses, and stop. If opencode serve and Anthropic credentials are available, also make one tiny live run with a 1-line prompt.
   For the live check: start opencode from the repo root with `cd packages/cli && OPENCODE_PASSWORD=station bun run dev serve --port 4096` in the background (check briefs/opencode-api.md for the exact command), run one tiny live prompt ("print hello in python") end to end, then kill both servers. If live fails for environmental reasons, record why in your report and move on.
