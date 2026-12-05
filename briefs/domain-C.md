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

YOUR DOMAIN: C, SKY AND CITY SCENE (three.js inside SolidJS)
Lead: Opus 5.5, high effort. Workers: Haiku. Directory: packages/app/src/delegation/scene/ only.

This one scene combines the delegation tree and the flooding city. There are no glass cups, pipes or separate flood screen anymore.

1. Scene and renderer: one full-screen WebGL canvas in a Solid component, <DelegationScene />, that reads Domain B's store. Use soft daylight lighting with fog. Cap the pixel ratio at 2.
   (Domain B's store is at ../shell/store.ts with useDelegation(). If it doesn't exist yet when you start, code against the contract shape, and for your check create scene/dev-feed.ts that drives the scene from a fake in-memory sequence; it is only used if the store import is missing at check time.)

2. The city, Iroquois Ridge High School, 1123 Glenashton Dr, Oakville, ON:
   • Once, at build time, fetch the OpenStreetMap building footprints, roads, sports fields and parking around the school (about a 500 m radius) from the Overpass API. Save the result as a static GeoJSON file in the repo, so the app never fetches at runtime.
   • Project it to local meters. Extrude the buildings as clean low-poly blocks in a soft, slightly stylized palette: the school as the hero building with a clear roof color, neighbouring houses smaller and paler. Roads and fields are flat colored shapes and trees are simple instanced cones or blobs.
   • If Overpass fails, hand-build a stylized school campus: an L-shaped main building, a gym block, a track and field, a parking lot and a ring of houses.
   (Do the Overpass fetch yourself with curl, once, from your shell; school is at about lat 43.4835, lon -79.6870 — verify by finding the OSM way with name~"Iroquois Ridge". Save to scene/data/iroquois-ridge.geojson (convert with a small throwaway python script, keep it under ~2 MB, drop unneeded tags). Import it via Vite JSON import.)

3. Clouds as the delegation tree, top-down layout:
   • Lay the tree out in the horizontal plane at cloud altitude above the city. The delegator is the large central cloud. Domains sit in a ring or fan around it, then subdomains, then the worker clouds spread farther out over the neighbourhood.
   • Each node gets one createCloud handle. setLoad comes from that node's cumulative tokens, normalised so roughly 2M tokens counts as full; tune it so the demo replay visibly darkens the clouds. setRain comes from tokensPerSec. setActive comes from the node's status.
   • Branches between parent and child are thin wisps of mist, a stream of faint soft particles drifting from the parent toward the child, so the tree structure reads from above.
   • Build-out animation, driven by the order of node_added events: the delegator cloud condenses out of clear sky first (scale and opacity up), then wisps reach out and each domain cloud condenses at the wisp's end, then the next level.
   • The escalation node (Fable) is a separate darker cloud at the edge of the scene. It only appears and moves toward the struggling domain when an escalation event arrives.
   (Use placeholder factories in scene/placeholders.ts with the exact contract signatures. At the end, if packages/app/src/delegation/fx/index.ts exists, switch to importing createCloud/createFloodWater from "../fx" and run your check with the real ones. Demo replay totals about 2.5M tokens across ~15 nodes; per-node normalisation must still make big domain clouds go dark — e.g. normalise per role: delegator/domain full at ~300k, workers full at ~120k; tune against the fixture engine/fixtures/demo-run.jsonl if it exists.)

4. Rain: each cloud emits rain streaks (one instanced line or particle system for the whole scene, max about 4000 drops) at a density given by its rain value. Drops fall onto the city below. Where drops hit the flood water, call flood.addRipple at a throttled rate.

5. Flood: one createFloodWater handle covering the city bounds. Water level in meters = (totalMl / weeklyBudgetMl), mapped so 100% budget is about 2 storeys deep, then multiplied by 1.3 so the flooding is visible early in a demo. setGloom gets the same ratio: as it nears 1, lower the light intensity, lower the sky saturation, and thicken the fog toward a dark storm grey. Cracks on the school are a stretch goal. Do them only if everything else is done.

6. Camera rig, with two modes and a smooth ~1.2 s eased transition between them:
   • TOP (initial, after the clouds are built): looking straight down at the clouds with the city visible beneath them, like a map.
   • STREET: the camera rotates 90° to a near side view, pitched a few degrees above horizontal and yawed slightly, like tilting into Google Maps 3D mode. From here you watch the clouds raining onto the school and the water rising.
   Clicking empty sky or ground (a click that doesn't hit a cloud and isn't a drag) toggles the mode. Allow a gentle orbit drag in both modes, clamped so the scene stays readable. Export the current mode for Domain B's hint. (scene/camera-mode.ts, exact content in SHARED CONTRACTS; the rig must also react when B calls setCameraMode.)

7. Mouse through the clouds: on every pointer move, raycast against the cloud volumes. Pass the hit point and the pointer's world-space velocity to cloud.disturb. Domain D's cloud does the actual dispersal. (Raycast against an invisible bounding sphere per cloud using handle.radius.)

8. Hover card per cloud, a DOM overlay positioned at the projected cloud center: role, model, effort, the summary ("Domain 1: Backend, Rust core and Python bindings"), live tokens, water in mL and status. A hover that lasts more than 250 ms shows it, and clicking a cloud pins it. Pinning doesn't toggle the camera.

9. Performance: target 60 fps on a laptop with about 20 clouds. Instance everything. Pause the scene when the tab is hidden.

10. Your single check: typecheck, view the scene once in replay mode in both camera modes, and stop.
   (Headless: no browser previews. Confirm typecheck is clean for scene/, the dev server compiles the module (curl the vite module URL for scene/DelegationScene.tsx and check for a 200 without an error overlay), and reason through the camera transitions. Do not open a browser.)
