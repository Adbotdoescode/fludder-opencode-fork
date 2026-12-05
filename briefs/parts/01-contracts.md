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
