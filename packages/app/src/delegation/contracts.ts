// FROZEN shared contracts for Flood Fill. Do not change without the delegator.
import type { JSX } from "solid-js"
import type * as THREE from "three"

export const ENGINE_URL = "http://localhost:8787"

export type Role = "delegator" | "domain" | "subdomain" | "worker" | "escalation"

export type Effort = "low" | "medium" | "high"

export type NodeStatus = "queued" | "thinking" | "coding" | "done" | "error"

export type RunMode = "live" | "replay"

export type TreeEvent =
  | { type: "run_started"; runId: string; prompt: string; startedAt: number }
  | {
      type: "node_added"
      id: string
      parentId: string | null
      role: Role
      model: string
      effort: Effort
      title: string
      summary: string
    }
  | { type: "node_status"; id: string; status: NodeStatus; note?: string }
  | {
      type: "usage"
      id: string
      inputTokens: number
      outputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      tokensPerSec: number
    }
  | {
      type: "water"
      totalMl: number
      counterfactualMl: number
      savedMl: number
      costUsd: number
      counterfactualCostUsd: number
      weeklyBudgetMl: number
      /** water used today across all runs (the flood measures the daily budget); optional */
      todayMl?: number
      budgetPeriod?: "day"
    }
  | { type: "escalation"; fromId: string; toId: string; reason: string }
  | { type: "log"; id: string; text: string }
  | { type: "run_done"; runId: string; durationMs: number }
  // Round 3 (additive): the plan's predicted footprint. The engine pauses after this until approve or cancel.
  | ({ type: "estimate"; runId: string } & RunEstimate)

export type RunSize = "trivial" | "small" | "medium" | "large"

export type RunEstimate = {
  size: RunSize
  domains: number
  workers: number
  expectedTokens: number
  expectedWaterMl: number
  expectedCostUsd: number
  singleAgentWaterMl: number
  singleAgentCostUsd?: number
  /** one plain-English line: why this size was picked */
  reason?: string
  /** true when the engine did not pause for approval */
  autoApproved?: boolean
}

export type CreateRunBody = {
  prompt: string
  projectPath: string
  mode: RunMode
  harness?: string
  projectId?: string
  /** skip the pause after the estimate ("ask before running" switched off) */
  autoApprove?: boolean
}

export type CreateRunResponse = { runId: string }

export type WaterConstants = {
  BASE_ML_PER_OUTPUT_TOKEN: number
  BASE_ML_PER_INPUT_TOKEN: number
  BASE_ML_PER_CACHED_TOKEN: number
  MODEL_WATER_WEIGHT: Record<string, number>
  EXAGGERATION: number
  WEEKLY_BUDGET_ML: number
  COUNTERFACTUAL_BLOAT: number
  PRICES_PER_MTOK: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>
  sources: { label: string; value: string; url?: string }[]
}

// Domain D (fx/) builds this; Domain B mounts it around the composer.
export type LiquidMetalFrameProps = {
  children: JSX.Element
  intensity?: number
  /** Round 3 (additive): controls fused into the bottom-left of the frame. When set, the built-in "+" is not drawn. */
  dock?: JSX.Element
  /** Round 3 (additive): the main action, bottom-right, on the dock's row. */
  action?: JSX.Element
}

export type CloudOptions = { role: Role; seed: number }

export type CloudHandle = {
  object3D: THREE.Object3D
  /** 0 = small white puff, 1 = big heavy grey storm cloud */
  setLoad(ratio: number): void
  setRain(intensity: number): void
  setActive(active: boolean): void
  /** mouse moving through the cloud */
  disturb(worldPoint: THREE.Vector3, velocity: THREE.Vector3): void
  update(dt: number, camera: THREE.Camera): void
  dispose(): void
  /** world-space height of the cloud base (local y offset from object3D) and horizontal radius, for rain placement */
  baseHeight: number
  radius: number
}

export type CreateCloud = (opts: CloudOptions) => CloudHandle

export type FloodOptions = { bounds: THREE.Box3 }

export type FloodHandle = {
  object3D: THREE.Object3D
  setLevel(meters: number): void
  addRipple(worldPoint: THREE.Vector3): void
  setGloom(ratio: number): void
  update(dt: number): void
  dispose(): void
}

export type CreateFloodWater = (opts: FloodOptions) => FloodHandle

export type CameraMode = "top" | "street"

// Round 3: Home, stats and settings payloads served by the engine.
export type Project = {
  id: string
  name: string
  path: string
  createdAt: number
  lastRunAt: number | null
  runs: number
  totalWaterMl: number
  totalCostUsd: number
  totalTokens: number
}

export type RunStatus = "planning" | "awaiting_approval" | "running" | "done" | "stopped" | "error"

export type RunSummary = {
  id: string
  prompt: string
  mode: RunMode
  projectId: string | null
  projectPath: string
  status: RunStatus
  startedAt: number
  durationMs: number | null
  size: RunSize | null
  totalMl: number
  savedMl: number
  costUsd: number
  tokens: number
  agents: number
}

export type RunAgent = {
  id: string
  parentId: string | null
  role: Role
  model: string
  effort: Effort
  title: string
  status: NodeStatus
  tokens: number
  waterMl: number
}

export type StatsTotals = {
  runs: number
  liveRuns: number
  replayRuns: number
  totalMl: number
  counterfactualMl: number
  savedMl: number
  costUsd: number
  counterfactualCostUsd: number
  tokens: number
}

export type Stats = { allTime: StatsTotals; weekMl: number; weeklyBudgetMl: number }

/** Body of PUT /water/constants: any subset; the engine persists it and answers with the full constants payload. */
export type WaterConstantsPatch = {
  baseMlPerOutputToken?: number
  baseMlPerInputToken?: number
  baseMlPerCachedToken?: number
  modelWaterWeight?: Record<string, number>
  exaggeration?: number
  weeklyBudgetMl?: number
  counterfactualBloat?: number
}
