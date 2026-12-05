import { createSignal, type Accessor } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { ENGINE_URL, type CreateRunResponse, type DelegationState, type DelegationStore, type RunMode, type TreeEvent } from "../contracts"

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

const [state, setState] = createStore<DelegationState>(initialDelegationState())
export const delegationStore: DelegationStore = { state }
export function useDelegationStore(): DelegationStore {
  return delegationStore
}

const [runErrorSignal, setRunError] = createSignal<string | null>(null)
export const runError: Accessor<string | null> = runErrorSignal

let source: EventSource | undefined
let startMs = 0
let lastSampleAt = 0

export async function startRun(prompt: string, mode: RunMode, projectPath = "."): Promise<boolean> {
  closeSource()
  startMs = Date.now()
  setState(reconcile(initialDelegationState()))
  setState({ prompt, phase: "running" })
  setRunError(null)

  const body = JSON.stringify({ prompt, projectPath, mode })
  const res = await fetch(`${ENGINE_URL}/runs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  }).catch(() => undefined)
  if (!res?.ok) {
    setRunError("Engine unreachable at " + ENGINE_URL + " — start it with `python -m engine`")
    setState("phase", "idle")
    return false
  }

  const { runId } = (await res.json()) as CreateRunResponse
  setState("runId", runId)
  openEvents(`${ENGINE_URL}/runs/${runId}/events`)
  return true
}

export function resetRun() {
  closeSource()
  setState(reconcile(initialDelegationState()))
  setRunError(null)
}

function closeSource() {
  source?.close()
  source = undefined
}

function openEvents(url: string) {
  const es = new EventSource(url)
  source = es
  es.onmessage = (e) => apply(JSON.parse(e.data) as TreeEvent)
  es.onerror = () => {
    if (state.phase === "done") return es.close()
    if (es.readyState !== EventSource.CLOSED) return
    setRunError("Lost connection to the engine")
    setState("phase", "done")
  }
}

function pushTokenSample() {
  const total = Object.values(state.nodes).reduce(
    (sum, node) =>
      sum + node.usage.inputTokens + node.usage.outputTokens + node.usage.cacheReadTokens + node.usage.cacheWriteTokens,
    0,
  )
  lastSampleAt = Date.now()
  setState("tokenSeries", (series) => [...series, [Date.now() - startMs, total]])
}

function apply(ev: TreeEvent) {
  switch (ev.type) {
    case "run_started": {
      if (ev.prompt) setState("prompt", ev.prompt)
      setState({ runId: ev.runId, phase: "running" })
      return
    }
    case "node_added": {
      if (state.nodes[ev.id]) return
      setState(
        produce((s) => {
          s.nodes[ev.id] = {
            ...ev,
            status: "queued",
            usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, tokensPerSec: 0 },
            order: s.nodeOrder.length,
            addedAt: Date.now(),
          }
          s.nodeOrder.push(ev.id)
        }),
      )
      return
    }
    case "node_status": {
      if (!state.nodes[ev.id]) return
      setState("nodes", ev.id, "status", ev.status)
      return
    }
    case "usage": {
      if (!state.nodes[ev.id]) return
      setState("nodes", ev.id, "usage", {
        inputTokens: ev.inputTokens,
        outputTokens: ev.outputTokens,
        cacheReadTokens: ev.cacheReadTokens,
        cacheWriteTokens: ev.cacheWriteTokens,
        tokensPerSec: ev.tokensPerSec,
      })
      if (Date.now() - lastSampleAt >= 500) pushTokenSample()
      return
    }
    case "water": {
      const { type, ...water } = ev
      setState("water", water)
      return
    }
    case "escalation": {
      setState("escalations", (list) => [...list, { fromId: ev.fromId, toId: ev.toId, reason: ev.reason }])
      return
    }
    case "log": {
      setState("logs", (list) => [...list, { id: ev.id, text: ev.text, at: Date.now() }])
      return
    }
    case "run_done": {
      setState("phase", "done")
      pushTokenSample()
      closeSource()
      return
    }
  }
}
