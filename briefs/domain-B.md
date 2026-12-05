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
DOMAIN B: APP SHELL AND OPENCODE INTEGRATION (SolidJS)
Lead: Opus 5.5, high effort. Workers: Haiku. Directories: packages/app/src/delegation/shell/, plus the minimal route and nav edits needed in packages/app to make this view the home screen. Rebranding strings go in packages/app only.

1. Add a "Delegation Station" route and make it the default landing screen. Leave opencode's existing session UI reachable from its normal navigation. Follow the existing patterns in packages/app/src (home/, session/, composer/).

2. Chat start state: a centered chat composer wrapped in LiquidMetalFrame, with a placeholder until Domain D delivers. Reuse opencode's composer pieces where that's quick. Submitting a prompt POSTs to /runs. A "Demo" toggle sends mode "replay". The 3D scene (Domain C) sits behind the composer as the full-screen background from the start, showing calm clear sky over the school.

3. After the prompt is sent, animate the chat panel sliding off to a slim tab on the right edge. Clicking the tab reopens it as a side drawer showing the prompt and the log events.

4. Write an event store: one SSE subscription, kept as a Solid store of nodes, per-node usage, water totals and escalations. Export a hook or accessor that Domain C reads.

5. Nerd Mode: a tab on the right edge labelled NERD MODE. It opens a partial-height side panel (not full screen) styled after the micrographics reference. That means pale grey rounded cards, a large grotesk title, small monospaced uppercase label/value rows (TOKENS IN, TOKENS OUT, CACHE, COST, WATER, SAVED VS SINGLE AGENT, WEEKLY BUDGET), one dotted activity chart of tokens over time with a single red highlight, and a morse-like row of dots and bars as decoration. Show per-model totals and the water constants with their sources from GET /water/constants.

6. Waste notifications, Dime Defender style: small toasts at water thresholds. Examples: "That run just used 4 water bottles (2.0 L)" and "Equivalent to a 5-minute shower". At most one toast every 20 seconds.

7. Small view hint at the bottom center: "TOP VIEW · click the sky to tilt" or "STREET VIEW · click the sky to look down". It reflects the camera mode exported by Domain C, and clicking it toggles that mode too.

8. Your single check: typecheck packages/app, start the web dev server against the engine in replay mode, confirm the screens show up and the transitions run, and stop.
YOUR ROLE: DOMAIN B LEAD (Opus 5.5, high effort). Allowed: packages/app/src/delegation/shell/ (you own and replace shell/store.ts), plus minimal edits to packages/app routing/nav files (packages/app/src/shell/routes/routes.tsx or wherever the default route is defined; read packages/app/src/app.tsx and src/shell/routes first) and the app <Title> / branding strings in packages/app.

Delegator notes:
• Import the frame from "../fx" (LiquidMetalFrame) and the scene from "../scene" (DelegationScene, cameraMode, toggleCameraMode). Both exist now as placeholders and will be replaced by Domains D and C with the same exports — code only against the exports listed in contracts.ts.
• Entry: export a DelegationStation page component from shell/index.tsx that renders <DelegationScene/> full-screen behind everything plus your overlays (composer, right-edge tabs, drawer, Nerd Mode, toasts, view hint). Make it the default landing route ("/"); move opencode's original home to a reachable path (e.g. "/home") and add one small link/button in your UI ("Open opencode") that goes there. Decide the minimal edit after reading the route table; if the existing app requires a server connection before rendering routes, make the Delegation route render without waiting for it (it talks only to the Python engine at ENGINE_URL).
• Store (shell/store.ts): keep exports useDelegationStore(), delegationStore, initialDelegationState() and the DelegationState shape from contracts.ts. Add startRun(prompt, mode) → POST ENGINE_URL/runs {prompt, projectPath, mode} then one EventSource on /runs/{runId}/events; reduce each TreeEvent into the store (node_added → nodes/nodeOrder with order index + addedAt; usage → node.usage; water → water; tokenSeries append [msSinceStart, totalTokens] at most ~2/s; logs append). projectPath: a text field in an "advanced" disclosure defaulting to "." is fine. If the engine is down, show a toast and fall back to opening ENGINE_URL/runs/demo/events directly is NOT possible without the engine — just show the error state.
• Composer: a simple textarea + send button inside LiquidMetalFrame is acceptable if reusing opencode's composer is not quick (it is heavily coupled to sessions — prefer the simple version). Demo toggle = a small pill switch; Enter submits.
• Visual style: light, airy, editorial. Composer centered over the sky. Right-edge tabs are slim vertical pills (vertical text). Nerd Mode panel: right side, ~420px wide, ~70vh tall, pale grey (#eceef1) rounded 20px cards, big grotesk title (use the app's existing sans font; letter-spacing tight), monospaced uppercase 10–11px label/value rows, a dotted SVG chart (dots per sample, one red dot highlighting the max/latest), morse row of dots and bars. Toasts: small bottom-left cards, pixel-ish/mono "Dime Defender" game style, one at a time, ≥20 s apart, thresholds on totalMl using bottles(500 mL)/showers(65 L)/bathtubs(150 L).
• Nerd mode fetches GET ENGINE_URL/water/constants once on open (WaterConstants type in contracts.ts) and shows per-model totals (aggregate nodes by model family) and sources.
• Keep all overlays pointer-events:none except their interactive parts, so clicks on the sky reach Domain C's canvas.
• Your single check: typecheck; start `python -m engine` (Domain A — if not ready yet, skip and note it) and vite on port 4444; headless Playwright screenshot of start state, after clicking Demo+send (collapsed tab), and with Nerd Mode open; Read the screenshots; stop servers.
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
