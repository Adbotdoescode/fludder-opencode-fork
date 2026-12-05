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
DOMAIN D: PREMIUM VISUALS (Fable)
Lead: Fable 5.2 (claude-fable-5-2), high effort. Directory: packages/app/src/delegation/fx/ only.

This is the one domain where the lead writes its own code. These visuals are the showpiece and must not be handed to Haiku. Fable may still hand plain boilerplate (exports, types, prop plumbing) to Haiku workers.
Implement the three pieces in contracts.ts:

1. createCloud: very misty, fluffy, soft clouds. Not cartoon puffballs, not hard-edged spheres.

   • Build each cloud from a few hundred to ~1500 soft billboarded particles, instanced with a single shared material. Use a noise-based soft sprite with depth-faded edges, layered over a few seeded lobes so every cloud has its own shape. Light it with a cheap fake from the sun direction (brighter tops, darker bellies) and a soft rim when backlit.
   • Optionally add a light raymarched noise volume for the core if the frame budget allows.
   • setLoad grows the particle spread, raises the density and darkens the base toward a heavy rain-cloud grey. setActive adds slow internal churn.
   • MOUSE DISPERSAL, the key interaction: disturb() pushes particles near the pointer's path outward along the path normal plus the pointer velocity, with falloff, like a plane cutting through a cloud. This leaves a visible tunnel or trail of thinned mist. Each particle then springs back to its rest position over about 1.5 to 3 seconds, with curl-noise drift so the cloud re-forms organically instead of snapping back.
   • Do this on the GPU: keep rest positions and offsets in an instance attribute or a small ping-pong texture, so hundreds of particles per cloud stay cheap.
   • Rain is emitted by Domain C. Expose the cloud's base height and radius on the handle so C can place the rain.

2. createFloodWater, based on the "pond water effects" reference:

   • A water surface with shaded depth (darker over deeper spots), bright foam where it meets building walls and the ground, gentle ripples, and ring ripples from addRipple (raindrop hits). Give it a slightly dithered, pixel-crisp stylization so it matches the reference's look in 3D.
   • setLevel animates the height smoothly.
   • setGloom shifts the water toward murky dark green-grey and kills the specular highlights.

3. LiquidMetalFrame (Solid component), based on the "liquid metal" reference: a pale rounded composer with thin chrome rims that catch small iridescent highlights, a raised circular "+" button with a chrome ring, soft shadows, and a faint construction grid behind it. The highlights on the chrome edge must move: they slide around the rim slowly over time and react to the pointer, so the chrome seems to reflect moving water.

Your single check: a scratch route that renders one cloud, the flood water and the frame with sliders for load, rain, level and gloom. Sweep the mouse through the cloud once to confirm the trail forms and heals. Typecheck, commit, and report.
YOUR ROLE: DOMAIN D LEAD (Fable 5.2, high effort). Allowed: packages/app/src/delegation/fx/ only. You own and replace fx/index.ts and may delete fx/liquid-metal-frame-placeholder.tsx once your real LiquidMetalFrame exists. Keep exports exactly: createCloud, createFloodWater, LiquidMetalFrame (types in ../contracts — CreateCloud, CreateFloodWater, LiquidMetalFrameComponent; CloudHandle includes read-only baseHeight and radius).

Delegator notes:
• You write the shader/visual code yourself. Haiku workers (Agent tool, model "haiku", effort "low") only for boilerplate if it saves you time — optional.
• Scale conventions Domain C will use: world units are meters; clouds float ~120–180 m up; a role "delegator" cloud at load 0 is ~45 m radius, growing to ~80 m at load 1; domain ~30→55 m; worker ~15→30 m; escalation ~30→50 m and darker by default. object3D's origin is the cloud's center; baseHeight is the world-space y of the underside (account for object3D's world position); radius is the current horizontal radius. The camera may look straight down (TOP view) or from the side (STREET view) — clouds must look good from both. Up to ~20 clouds on screen: share materials/geometry/textures across instances (module-level caches), keep total particles ≲ 20k.
• disturb() receives a world-space point + world-space velocity (m/s); convert to local space yourself. Raycasting is Domain C's job: C raycasts against THREE.Sphere(object3D world position, handle.radius) per cloud — no proxy mesh needed. disturb may be called every pointermove (~60/s) on several clouds; keep it cheap (e.g. write into a small ring buffer of recent disturbance segments passed as uniforms, displacement computed in the vertex shader, healing via time decay + curl-noise drift).
• Flood: bounds is the city Box3 (≈1000 m × 1000 m, min.y = 0 = ground). setLevel(m) eases the surface height; level ≈ 0 ⇒ hidden. There is no depth texture or obstacle map available through the contract, so fake "foam where it meets walls/ground" stylistically (e.g. noise-driven foam bands, foam near the bounds edges, foam rings around ripples, optionally an exported helper setFoamObstacles?(boxes) that C MAY call — must stay optional). Ripples: a ring buffer (e.g. 32) of ripple centers+start times as uniforms. A convincing stylized look matters more than physical accuracy.
• LiquidMetalFrame: pure CSS/SVG/Canvas is fine (no three needed). Pale rounded composer (~640px wide, radius ~28px), thin chrome rim with conic/linear gradients whose angle animates over time and shifts with pointer position, small iridescent highlights, raised circular "+" button with chrome ring (purely decorative or an optional onPlus — contract props are {children, intensity?}; do not add required props), soft shadows, faint construction grid behind it. children render inside (Domain B puts the textarea + send button there).
• Your check: fx/lab.html + fx/lab.tsx standalone page (Vite serves it at /src/delegation/fx/lab.html) with one cloud, the flood plane over a few dummy boxes, the frame, and range sliders for load/rain/level/gloom. Headless Playwright: screenshot at load 0 and load 1, then dispatch a pointer sweep across the cloud (your lab wires pointermove → raycast-sphere → disturb), screenshot immediately and again 3 s later to confirm the trail forms and heals. Read the screenshots, fix what's clearly wrong (one fix pass), commit fx/ only.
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
