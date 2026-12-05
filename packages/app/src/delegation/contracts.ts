// Delegation Station — SHARED CONTRACTS (frozen). Every domain codes against this file.
// Do not edit without the delegator's approval.
import type { JSX } from "solid-js"
import type * as THREE from "three"

// ── Engine endpoints (Python, Domain A) ───────────────────────────────────────
export const ENGINE_URL: string =
  (import.meta.env.VITE_DELEGATION_ENGINE_URL as string | undefined) ?? "http://localhost:8787"

export type RunMode = "live" | "replay"
export type CreateRunBody = { prompt: string; projectPath: string; mode: RunMode }
export type CreateRunResponse = { runId: string }
// POST   ${ENGINE_URL}/runs                 body CreateRunBody → CreateRunResponse
// GET    ${ENGINE_URL}/runs/{runId}/events  SSE, each `data:` is one JSON TreeEvent
// GET    ${ENGINE_URL}/runs/demo/events     SSE replay of fixtures/demo-run.jsonl at 3x speed
// GET    ${ENGINE_URL}/water/constants      → WaterConstants

// ── Tree events ───────────────────────────────────────────────────────────────
export type NodeRole = "delegator" | "domain" | "subdomain" | "worker" | "escalation"
export type Effort = "low" | "medium" | "high"
export type NodeStatus = "queued" | "thinking" | "coding" | "done" | "error"

export type RunStartedEvent = { type: "run_started"; runId: string; prompt: string; startedAt: number }
export type NodeAddedEvent = {
  type: "node_added"
  id: string
  parentId: string | null
  role: NodeRole
  model: string
  effort: Effort
  title: string
  /** Hover-card text, e.g. "Domain 1: Backend, Rust core and Python bindings" */
  summary: string
}
export type NodeStatusEvent = { type: "node_status"; id: string; status: NodeStatus; note?: string }
export type UsageEvent = {
  type: "usage"
  id: string
  /** Cumulative for this node */
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** Recent rate; drives that cloud's rain intensity */
  tokensPerSec: number
}
export type WaterEvent = {
  type: "water"
  totalMl: number
  counterfactualMl: number
  savedMl: number
  costUsd: number
  counterfactualCostUsd: number
  weeklyBudgetMl: number
}
export type EscalationEvent = { type: "escalation"; fromId: string; toId: string; reason: string }
export type LogEvent = { type: "log"; id: string; text: string }
export type RunDoneEvent = { type: "run_done"; runId: string; durationMs: number }

export type TreeEvent =
  | RunStartedEvent
  | NodeAddedEvent
  | NodeStatusEvent
  | UsageEvent
  | WaterEvent
  | EscalationEvent
  | LogEvent
  | RunDoneEvent

export type WaterSource = { label: string; detail: string; url?: string }
export type WaterConstants = {
  BASE_ML_PER_OUTPUT_TOKEN: number
  BASE_ML_PER_INPUT_TOKEN: number
  BASE_ML_PER_CACHED_TOKEN: number
  MODEL_WATER_WEIGHT: Record<string, number>
  EXAGGERATION: number
  WEEKLY_BUDGET_ML: number
  COUNTERFACTUAL_BLOAT: number
  /** USD per 1M tokens, keyed by model family ("opus" | "haiku" | "fable") */
  PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>
  UNITS: { bottleMl: number; showerMl: number; bathtubMl: number }
  sources: WaterSource[]
}

// ── Front-end interfaces ──────────────────────────────────────────────────────
/** Chrome rim around the chat composer. Built by Domain D (fx/), mounted by Domain B (shell/). */
export type LiquidMetalFrameProps = { children?: JSX.Element; intensity?: number }
export type LiquidMetalFrameComponent = (props: LiquidMetalFrameProps) => JSX.Element

export type CloudOptions = { role: NodeRole; seed: number }
export type CloudHandle = {
  object3D: THREE.Object3D
  /** 0 = small white puff, 1 = big heavy grey storm cloud */
  setLoad(ratio: number): void
  setRain(intensity: number): void
  setActive(active: boolean): void
  /** Mouse moving through the cloud (world space) */
  disturb(worldPoint: THREE.Vector3, velocity: THREE.Vector3): void
  update(dt: number, camera: THREE.Camera): void
  dispose(): void
  /** World-space height of the cloud's underside (Domain C emits rain from here) */
  readonly baseHeight: number
  /** Current horizontal radius in world units (grows with load) */
  readonly radius: number
}
export type CreateCloud = (opts: CloudOptions) => CloudHandle

export type FloodOptions = { bounds: THREE.Box3 }
export type FloodHandle = {
  object3D: THREE.Object3D
  /** Water surface height in meters above ground; animate smoothly */
  setLevel(meters: number): void
  /** A raindrop hit */
  addRipple(worldPoint: THREE.Vector3): void
  setGloom(ratio: number): void
  update(dt: number): void
  dispose(): void
}
export type CreateFloodWater = (opts: FloodOptions) => FloodHandle

/** Camera mode exported by Domain C (scene/), read by Domain B's view hint. */
export type CameraMode = "top" | "street"

// ── Module locations (who exports what) ──────────────────────────────────────
// fx/index.ts       (Domain D): export const createCloud: CreateCloud; export const createFloodWater: CreateFloodWater;
//                               export const LiquidMetalFrame: LiquidMetalFrameComponent
// shell/store.ts    (Domain B): export function useDelegationStore(): DelegationStore; export const delegationStore
// scene/index.tsx   (Domain C): export const DelegationScene: () => JSX.Element;
//                               export const cameraMode: () => CameraMode; export function toggleCameraMode(): void

/** Read-only state Domain B's store exposes and Domain C reads. */
export type NodeState = NodeAddedEvent & {
  status: NodeStatus
  usage: Omit<UsageEvent, "type" | "id">
  /** order index of node_added arrival, for build-out animation */
  order: number
  addedAt: number
}
export type DelegationState = {
  runId: string | null
  prompt: string
  phase: "idle" | "running" | "done"
  nodes: Record<string, NodeState>
  nodeOrder: string[]
  water: Omit<WaterEvent, "type">
  escalations: Omit<EscalationEvent, "type">[]
  logs: { id: string; text: string; at: number }[]
  /** token-total samples for the Nerd Mode chart: [msSinceStart, totalTokens] */
  tokenSeries: [number, number][]
}
export type DelegationStore = { state: DelegationState }
