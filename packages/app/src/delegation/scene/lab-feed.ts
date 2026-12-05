import { createStore, produce } from "solid-js/store"
import { ENGINE_URL, type DelegationState, type Effort, type NodeRole, type TreeEvent } from "../contracts"
import { initialDelegationState } from "../shell/store"

// Scaled so the demo's water total lands near 300 kL by t=24 s (about 75% of the weekly budget).
const WATER_SCALE = 9.5
const WEEKLY_BUDGET_ML = 400000
const TICK_MS = 250
const TICK_END_MS = 24000
const FALLBACK_AFTER_MS = 2500

type FakeSpec = {
  at: number
  id: string
  parentId: string | null
  role: NodeRole
  model: string
  effort: Effort
  title: string
  summary: string
}

const OPUS = "claude-opus-5-5"
const HAIKU = "claude-haiku-5-5"

const FAKE_NODES: FakeSpec[] = [
  { at: 500, id: "d0", parentId: null, role: "delegator", model: OPUS, effort: "high", title: "Delegator", summary: "Plans the work and splits it into domains" },
  { at: 1500, id: "dA", parentId: "d0", role: "domain", model: OPUS, effort: "high", title: "Domain 1: Backend", summary: "Domain 1: Backend, Rust core and Python bindings" },
  { at: 1900, id: "dB", parentId: "d0", role: "domain", model: OPUS, effort: "high", title: "Domain 2: Frontend", summary: "Domain 2: Frontend, Solid UI and timeline" },
  { at: 2300, id: "dC", parentId: "d0", role: "domain", model: OPUS, effort: "high", title: "Domain 3: Scene", summary: "Domain 3: Scene, three.js clouds and rain" },
  { at: 2700, id: "dD", parentId: "d0", role: "domain", model: OPUS, effort: "high", title: "Domain 4: FX", summary: "Domain 4: FX, water flood and liquid frame" },
  { at: 3500, id: "sA1", parentId: "dA", role: "subdomain", model: OPUS, effort: "medium", title: "Subdomain 1.1: Rust core", summary: "Rust core and the event stream" },
  { at: 3750, id: "sA2", parentId: "dA", role: "subdomain", model: OPUS, effort: "medium", title: "Subdomain 1.2: Python bindings", summary: "Bindings and water accounting" },
  { at: 4000, id: "wB1", parentId: "dB", role: "worker", model: HAIKU, effort: "low", title: "Worker B1", summary: "Implements a slice of Domain 2" },
  { at: 4250, id: "wB2", parentId: "dB", role: "worker", model: HAIKU, effort: "low", title: "Worker B2", summary: "Implements a slice of Domain 2" },
  { at: 4500, id: "wC1", parentId: "dC", role: "worker", model: HAIKU, effort: "low", title: "Worker C1", summary: "Implements a slice of Domain 3" },
  { at: 4750, id: "wC2", parentId: "dC", role: "worker", model: HAIKU, effort: "low", title: "Worker C2", summary: "Implements a slice of Domain 3" },
  { at: 5000, id: "wD1", parentId: "dD", role: "worker", model: HAIKU, effort: "low", title: "Worker D1", summary: "Implements a slice of Domain 4" },
  { at: 5250, id: "wD2", parentId: "dD", role: "worker", model: HAIKU, effort: "low", title: "Worker D2", summary: "Implements a slice of Domain 4" },
  { at: 5500, id: "wA1", parentId: "sA1", role: "worker", model: HAIKU, effort: "low", title: "Worker A1", summary: "Writes the Rust core modules" },
  { at: 5750, id: "wA2", parentId: "sA2", role: "worker", model: HAIKU, effort: "low", title: "Worker A2", summary: "Writes the Python bindings" },
]

// Deterministic per-id number, so every replay of the fake timeline looks the same.
function seed(id: string): number {
  return [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 100003, 7)
}

export function createLabFeed(): { state: DelegationState; start(): void; stop(): void } {
  const [state, setState] = createStore<DelegationState>(initialDelegationState())
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let source: EventSource | undefined
  let received = 0
  let fellBack = false

  function applyEvent(ev: TreeEvent) {
    switch (ev.type) {
      case "run_started": {
        setState(
          produce((s) => {
            s.runId = ev.runId
            s.prompt = ev.prompt
            s.phase = "running"
            s.nodes = {}
            s.nodeOrder = []
          }),
        )
        return
      }
      case "node_added": {
        setState(
          produce((s) => {
            s.nodes[ev.id] = {
              ...ev,
              status: "queued",
              usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, tokensPerSec: 0 },
              order: s.nodeOrder.length,
              addedAt: performance.now(),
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
        setState("logs", (list) => [...list, { id: ev.id, text: ev.text, at: performance.now() }])
        return
      }
      case "run_done": {
        setState("phase", "done")
        return
      }
    }
  }

  function later(ms: number, fn: () => void) {
    const id: ReturnType<typeof setTimeout> = setTimeout(() => {
      timers.delete(id)
      fn()
    }, ms)
    timers.add(id)
  }

  function emitWater() {
    const all = Object.values(state.nodes).map((n) => n.usage)
    const totalTokens = all.reduce(
      (sum, u) => sum + u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens,
      0,
    )
    const raw = all.reduce((sum, u) => sum + u.outputTokens * 0.02 + u.inputTokens * 0.004, 0)
    const totalMl = raw * WATER_SCALE
    const counterfactualMl = totalMl * 1.8
    const costUsd = totalTokens * 0.000006
    applyEvent({
      type: "water",
      totalMl,
      counterfactualMl,
      savedMl: counterfactualMl - totalMl,
      costUsd,
      counterfactualCostUsd: costUsd * 2.2,
      weeklyBudgetMl: WEEKLY_BUDGET_ML,
    })
  }

  function usageTick() {
    const active = state.nodeOrder.filter((id) => {
      const status = state.nodes[id]?.status
      return status === "thinking" || status === "coding"
    })
    active.forEach((id) => {
      const u = state.nodes[id].usage
      const step = 400 + (seed(id) % 1201)
      applyEvent({
        type: "usage",
        id,
        outputTokens: u.outputTokens + step,
        inputTokens: u.inputTokens + 2 * step,
        cacheReadTokens: u.cacheReadTokens + 3 * step,
        cacheWriteTokens: u.cacheWriteTokens,
        tokensPerSec: 60 + (seed(id) % 81),
      })
    })
    emitWater()
  }

  function runFakeTimeline() {
    applyEvent({ type: "run_started", runId: "lab-fake", prompt: "Build a Rust + Python data pipeline", startedAt: Date.now() })

    FAKE_NODES.forEach((spec) => {
      later(spec.at, () =>
        applyEvent({
          type: "node_added",
          id: spec.id,
          parentId: spec.parentId,
          role: spec.role,
          model: spec.model,
          effort: spec.effort,
          title: spec.title,
          summary: spec.summary,
        }),
      )
      later(spec.at + 300, () => applyEvent({ type: "node_status", id: spec.id, status: "thinking" }))
      later(spec.at + 2300, () => applyEvent({ type: "node_status", id: spec.id, status: "coding" }))
      later(spec.at + 12000 + (seed(spec.id) % 7) * 1000, () =>
        applyEvent({ type: "node_status", id: spec.id, status: "done" }),
      )
    })

    later(4000, () => applyEvent({ type: "node_added", id: "esc", parentId: null, role: "escalation", model: "claude-fable-5-2", effort: "high", title: "Fable escalation", summary: "Steps in when a domain is stuck" }))
    later(9000, () => {
      applyEvent({ type: "escalation", fromId: "dB", toId: "esc", reason: "Domain 2 stuck on build errors" })
      applyEvent({ type: "node_status", id: "esc", status: "thinking" })
    })

    Array.from({ length: (TICK_END_MS - 1000) / TICK_MS + 1 }, (_, i) => 1000 + i * TICK_MS).forEach((t) =>
      later(t, usageTick),
    )
    later(25000, () => applyEvent({ type: "run_done", runId: "lab-fake", durationMs: 25000 }))
  }

  function fallBack() {
    if (fellBack || received > 0) return
    fellBack = true
    source?.close()
    source = undefined
    runFakeTimeline()
  }

  function start() {
    const es = new EventSource(ENGINE_URL + "/runs/demo/events")
    source = es
    es.onmessage = (e) => {
      received += 1
      applyEvent(JSON.parse(e.data) as TreeEvent)
    }
    es.onerror = () => fallBack()
    later(FALLBACK_AFTER_MS, fallBack)
  }

  function stop() {
    source?.close()
    source = undefined
    timers.forEach((id) => clearTimeout(id))
    timers.clear()
  }

  return { state, start, stop }
}
