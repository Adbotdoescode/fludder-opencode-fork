// Minimal structural view of Domain B's store that the scene reads. Kept loose so the real store is assignable.
import type { Effort, NodeStatus, Role } from "../contracts"

export type SceneNode = {
  id: string
  parentId: string | null
  role: Role
  model: string
  effort: Effort
  title: string
  summary: string
  status: NodeStatus
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  tokensPerSec: number
  waterMl: number
}

export type SceneWater = { totalMl: number; weeklyBudgetMl: number; todayMl?: number }

export type SceneEscalation = { fromId: string; toId: string; reason: string }

export type SceneState = {
  nodes: Record<string, SceneNode>
  order: string[]
  water: SceneWater | null
  escalations: SceneEscalation[]
  /** "idle" until a run is requested. Optional so the dev feed, which has no phase, stays assignable. */
  phase?: string
}
