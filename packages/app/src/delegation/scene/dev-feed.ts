import { createStore, produce } from "solid-js/store"
import type { NodeStatus, Role } from "../contracts"
import type { SceneNode, SceneState } from "./types"

export type DevState = SceneState & {
  water: (NonNullable<SceneState["water"]> & {
    counterfactualMl?: number
    savedMl?: number
    costUsd?: number
    counterfactualCostUsd?: number
  }) | null
  run: { runId: string; prompt: string; startedAt: number; done: boolean } | null
  logs: { id: string; text: string; t: number }[]
  history: { t: number; totalTokens: number }[]
}

type NodeSpec = Pick<SceneNode, "id" | "parentId" | "role" | "model" | "effort" | "title" | "summary">

const OPUS = "claude-opus-5-5"
const HAIKU = "claude-haiku-5-5"
const FABLE = "claude-fable-5-2"
const DEFAULT_PROMPT = "Delegation Station dev run"

const RATE: Record<Role, number> = { delegator: 900, domain: 700, subdomain: 500, worker: 350, escalation: 1200 }
// Workers are timed from when they start coding (see addNode), so their entry is unused.
const LIFETIME_MS: Record<Role, number> = { delegator: 55000, domain: 40000, subdomain: 40000, worker: 0, escalation: 15000 }
const THINKING_MS = 1000
const CODING_MS = 3000

const NODES: NodeSpec[] = [
  { id: "d0", parentId: null, role: "delegator", model: OPUS, effort: "high", title: "Delegator", summary: "Plans the run and splits it into domains" },
  { id: "dA", parentId: "d0", role: "domain", model: OPUS, effort: "medium", title: "Domain A: Engine", summary: "Domain A: Python engine, SSE stream and water model" },
  { id: "dB", parentId: "d0", role: "domain", model: OPUS, effort: "medium", title: "Domain B: Shell", summary: "Domain B: Chat shell, event store and Nerd Mode" },
  { id: "dC", parentId: "d0", role: "domain", model: OPUS, effort: "medium", title: "Domain C: Scene", summary: "Domain C: Sky and city scene over Iroquois Ridge" },
  { id: "dD", parentId: "d0", role: "domain", model: OPUS, effort: "medium", title: "Domain D: FX", summary: "Domain D: Clouds, flood water and liquid metal" },
  { id: "sC1", parentId: "dC", role: "subdomain", model: OPUS, effort: "medium", title: "City builder", summary: "Subdomain: OSM city extrusion" },
  { id: "wA1", parentId: "dA", role: "worker", model: HAIKU, effort: "low", title: "Worker A1", summary: "Writes the SSE endpoint" },
  { id: "wA2", parentId: "dA", role: "worker", model: HAIKU, effort: "low", title: "Worker A2", summary: "Wires the water model to the event stream" },
  { id: "wB1", parentId: "dB", role: "worker", model: HAIKU, effort: "low", title: "Worker B1", summary: "Builds the chat composer" },
  { id: "wB2", parentId: "dB", role: "worker", model: HAIKU, effort: "low", title: "Worker B2", summary: "Implements the event store reducer" },
  { id: "wB3", parentId: "dB", role: "worker", model: HAIKU, effort: "low", title: "Worker B3", summary: "Adds the Nerd Mode panel" },
  { id: "wC1", parentId: "sC1", role: "worker", model: HAIKU, effort: "low", title: "Worker C1", summary: "Generates the sky gradient" },
  { id: "wC2", parentId: "sC1", role: "worker", model: HAIKU, effort: "low", title: "Worker C2", summary: "Extrudes city blocks from OSM" },
  { id: "wD1", parentId: "dD", role: "worker", model: HAIKU, effort: "low", title: "Worker D1", summary: "Shapes the cloud volumes" },
  { id: "wD2", parentId: "dD", role: "worker", model: HAIKU, effort: "low", title: "Worker D2", summary: "Renders the flood water surface" },
]

const ESCALATION: NodeSpec = {
  id: "eF",
  parentId: null,
  role: "escalation",
  model: FABLE,
  effort: "high",
  title: "Escalation",
  summary: "Fable steps in when a domain is stuck",
}

const [state, setState] = createStore<DevState>({
  nodes: {},
  order: [],
  water: null,
  escalations: [],
  run: null,
  logs: [],
  history: [],
})

let started = false
// Every timer (timeouts and the tick interval) lives here so a reset can clear them all.
const timers: ReturnType<typeof setTimeout>[] = []

export function useDelegation(): DevState {
  if (!started) {
    started = true
    start(DEFAULT_PROMPT)
  }
  return state
}

export async function startRun(prompt: string, mode: "live" | "replay") {
  started = true
  start(prompt)
  log(`Started ${mode} run`)
}

function start(prompt: string) {
  timers.splice(0).forEach((timer) => clearTimeout(timer))
  setState({
    nodes: {},
    order: [],
    water: null,
    escalations: [],
    run: { runId: "dev", prompt, startedAt: Date.now(), done: false },
    logs: [],
    history: [],
  })

  NODES.forEach((spec, index) => schedule(index * 700, () => addNode(spec)))
  schedule(22000, () => {
    addNode(ESCALATION)
    setState(
      produce((s) => {
        s.escalations.push({ fromId: "dB", toId: "eF", reason: "Domain B tests keep failing" })
      }),
    )
    log("Escalation raised: Domain B tests keep failing")
  })
  timers.push(setInterval(tick, 400))
  schedule(60000, finishRun)
}

function schedule(ms: number, fn: () => void) {
  timers.push(setTimeout(fn, ms))
}

function addNode(spec: NodeSpec) {
  setState(
    produce((s) => {
      s.nodes[spec.id] = {
        ...spec,
        status: "queued",
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        tokensPerSec: 0,
        waterMl: 0,
      }
      s.order.push(spec.id)
    }),
  )

  schedule(THINKING_MS, () => {
    setStatus(spec.id, "thinking")
    log(`${spec.title} started`)
  })
  if (spec.role === "worker") schedule(CODING_MS, () => setStatus(spec.id, "coding"))

  const finishAt = spec.role === "worker" ? CODING_MS + 14000 + Math.random() * 6000 : LIFETIME_MS[spec.role]
  schedule(finishAt, () => {
    setStatus(spec.id, "done")
    log(`${spec.title} finished`)
  })
}

function setStatus(id: string, status: NodeStatus) {
  setState(
    produce((s) => {
      s.nodes[id].status = status
    }),
  )
}

function tick() {
  setState(
    produce((s) => {
      s.order.forEach((id) => {
        const node = s.nodes[id]
        if (node.status !== "thinking" && node.status !== "coding") {
          node.tokensPerSec = 0
          return
        }
        node.tokensPerSec = RATE[node.role] * (0.6 + Math.random() * 0.8)
        const added = node.tokensPerSec * 0.4 * 6
        const input = Math.round(0.7 * added)
        const output = Math.round(0.2 * added)
        node.inputTokens += input
        node.outputTokens += output
        node.cacheReadTokens += Math.round(0.1 * added)
        const weight = node.model.includes("haiku") ? 0.3 : node.model.includes("fable") ? 2 : 1
        node.waterMl += (output * 0.12 + input * 0.02) * weight * 1.5
      })

      const nodes = Object.values(s.nodes)
      const totalMl = nodes.reduce((sum, node) => sum + node.waterMl, 0)
      const totalTokens = nodes.reduce(
        (sum, node) => sum + node.inputTokens + node.outputTokens + node.cacheReadTokens + node.cacheWriteTokens,
        0,
      )
      s.water = {
        totalMl,
        weeklyBudgetMl: 6000,
        counterfactualMl: totalMl * 3,
        savedMl: totalMl * 2,
        costUsd: totalTokens * 0.000004,
        counterfactualCostUsd: totalTokens * 0.000012,
      }
      s.history.push({ t: Date.now(), totalTokens })
    }),
  )
}

function finishRun() {
  timers.splice(0).forEach((timer) => clearTimeout(timer))
  setState(
    produce((s) => {
      if (s.run) s.run.done = true
      Object.values(s.nodes).forEach((node) => {
        node.status = "done"
        node.tokensPerSec = 0
      })
    }),
  )
}

function log(text: string) {
  setState(
    produce((s) => {
      s.logs.push({ id: crypto.randomUUID(), text, t: Date.now() })
    }),
  )
}
