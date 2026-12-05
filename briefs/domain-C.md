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
DOMAIN C: SKY AND CITY SCENE (three.js inside SolidJS)
Lead: Opus 5.5, high effort. Workers: Haiku. Directory: packages/app/src/delegation/scene/ only.

This one scene combines the delegation tree and the flooding city. There are no glass cups, pipes or separate flood screen anymore.

1. Scene and renderer: one full-screen WebGL canvas in a Solid component, <DelegationScene />, that reads Domain B's store. Use soft daylight lighting with fog. Cap the pixel ratio at 2.

2. The city, Iroquois Ridge High School, 1123 Glenashton Dr, Oakville, ON:

   • Once, at build time, fetch the OpenStreetMap building footprints, roads, sports fields and parking around the school (about a 500 m radius) from the Overpass API. Save the result as a static GeoJSON file in the repo, so the app never fetches at runtime.
   • Project it to local meters. Extrude the buildings as clean low-poly blocks in a soft, slightly stylized palette: the school as the hero building with a clear roof color, neighbouring houses smaller and paler. Roads and fields are flat colored shapes and trees are simple instanced cones or blobs.
   • If Overpass fails, hand-build a stylized school campus: an L-shaped main building, a gym block, a track and field, a parking lot and a ring of houses.

3. Clouds as the delegation tree, top-down layout:

   • Lay the tree out in the horizontal plane at cloud altitude above the city. The delegator is the large central cloud. Domains sit in a ring or fan around it, then subdomains, then the worker clouds spread farther out over the neighbourhood.
   • Each node gets one createCloud handle. setLoad comes from that node's cumulative tokens, normalised so roughly 2M tokens counts as full; tune it so the demo replay visibly darkens the clouds. setRain comes from tokensPerSec. setActive comes from the node's status.
   • Branches between parent and child are thin wisps of mist, a stream of faint soft particles drifting from the parent toward the child, so the tree structure reads from above.
   • Build-out animation, driven by the order of node_added events: the delegator cloud condenses out of clear sky first (scale and opacity up), then wisps reach out and each domain cloud condenses at the wisp's end, then the next level.
   • The escalation node (Fable) is a separate darker cloud at the edge of the scene. It only appears and moves toward the struggling domain when an escalation event arrives.

4. Rain: each cloud emits rain streaks (one instanced line or particle system for the whole scene, max about 4000 drops) at a density given by its rain value. Drops fall onto the city below. Where drops hit the flood water, call flood.addRipple at a throttled rate.

5. Flood: one createFloodWater handle covering the city bounds. Water level in meters = (totalMl / weeklyBudgetMl), mapped so 100% budget is about 2 storeys deep, then multiplied by 1.3 so the flooding is visible early in a demo. setGloom gets the same ratio: as it nears 1, lower the light intensity, lower the sky saturation, and thicken the fog toward a dark storm grey. Cracks on the school are a stretch goal. Do them only if everything else is done.

6. Camera rig, with two modes and a smooth ~1.2 s eased transition between them:

   • TOP (initial, after the clouds are built): looking straight down at the clouds with the city visible beneath them, like a map.
   • STREET: the camera rotates 90° to a near side view, pitched a few degrees above horizontal and yawed slightly, like tilting into Google Maps 3D mode. From here you watch the clouds raining onto the school and the water rising.
   Clicking empty sky or ground (a click that doesn't hit a cloud and isn't a drag) toggles the mode. Allow a gentle orbit drag in both modes, clamped so the scene stays readable. Export the current mode for Domain B's hint.

7. Mouse through the clouds: on every pointer move, raycast against the cloud volumes. Pass the hit point and the pointer's world-space velocity to cloud.disturb. Domain D's cloud does the actual dispersal.

8. Hover card per cloud, a DOM overlay positioned at the projected cloud center: role, model, effort, the summary ("Domain 1: Backend, Rust core and Python bindings"), live tokens, water in mL and status. A hover that lasts more than 250 ms shows it, and clicking a cloud pins it. Pinning doesn't toggle the camera.

9. Performance: target 60 fps on a laptop with about 20 clouds. Instance everything. Pause the scene when the tab is hidden.

10. Your single check: typecheck, view the scene once in replay mode in both camera modes, and stop.
YOUR ROLE: DOMAIN C LEAD (Opus 5.5, high effort). Allowed: packages/app/src/delegation/scene/ only (you own and replace scene/index.tsx; keep its exports DelegationScene, cameraMode, toggleCameraMode).

Delegator notes:
• Read the store via `import { useDelegationStore } from "../shell/store"` (state shape = DelegationState in contracts.ts; Domain B is replacing that file with the SSE-backed version — same exports). Import createCloud/createFloodWater from "../fx" (currently placeholders; Domain D replaces with the real ones, same signatures + baseHeight/radius getters).
• Since the store is owned by B, your scene must cope with nodes appearing at any time and with an empty store (idle: calm clear sky over the school, slowly drifting camera in TOP view, no clouds).
• Data file: do the Overpass fetch yourself once (curl, 500 m around the school; geocode via Nominatim "1123 Glenashton Dr, Oakville" or use ≈43.4855,-79.6920 and verify the school polygon is in the result). Convert to a compact GeoJSON at scene/data/iroquois-ridge.geojson (strip unneeded tags; keep building, highway, leisure/landuse/amenity=parking, natural=wood/tree_row; keep name tags). Commit it. Keep it under ~1.5 MB.
• Layer/zIndex: the canvas is position:fixed inset:0 z-index:0; Domain B's overlays sit above it. Expose the hover card as DOM within your component (absolute positioned, pointer-events none except when pinned).
• Choose world units = meters. Clouds at ~120–180 m altitude; delegator cloud radius ~60 m. Expose `export const cameraMode: Accessor<CameraMode>` and `toggleCameraMode()` from scene/index.tsx.
• Lab page for your check: scene/lab.html + scene/lab.tsx that mounts <DelegationScene/> and feeds the store by opening EventSource ENGINE_URL/runs/demo/events itself (or, if Domain A's engine isn't up yet, a tiny inline fake timeline in lab.tsx — a few node_added/usage/water events on timers). Headless Playwright: screenshot TOP view after ~15 s, then click empty sky, wait 1.5 s, screenshot STREET view. Read them and fix anything clearly broken.
• Split suggestion for workers: (1) OSM → meshes city builder (pure function geojson → THREE.Group, with fallback campus), (2) tree layout + cloud manager + wisps, (3) rain system + flood/gloom wiring, (4) camera rig + pointer input (click/drag/raycast/disturb), (5) hover card component + lab page. You write the DelegationScene glue.
• Raycast for hover/click/disturb against THREE.Sphere(cloud.object3D world position, handle.radius) per cloud (Ray.intersectSphere) — Domain D adds no proxy meshes. If Domain D's FloodHandle exposes an optional setFoamObstacles(boxes: THREE.Box3[]), call it once with building boxes (feature-detect it; it is not in the contract).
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
