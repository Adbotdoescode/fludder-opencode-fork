// PLACEHOLDER — Domain B replaces this file with the real SSE-backed store.
// Shape frozen in ../contracts.ts (DelegationState / DelegationStore).
import { createStore } from "solid-js/store"
import type { DelegationState, DelegationStore } from "../contracts"

export const initialDelegationState = (): DelegationState => ({
  runId: null,
  prompt: "",
  phase: "idle",
  nodes: {},
  nodeOrder: [],
  water: { totalMl: 0, counterfactualMl: 0, savedMl: 0, costUsd: 0, counterfactualCostUsd: 0, weeklyBudgetMl: 400000 },
  escalations: [],
  logs: [],
  tokenSeries: [],
})

const [state] = createStore<DelegationState>(initialDelegationState())
export const delegationStore: DelegationStore = { state }
export function useDelegationStore(): DelegationStore {
  return delegationStore
}
