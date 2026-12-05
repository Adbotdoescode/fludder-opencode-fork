import { createStore, produce, unwrap } from "solid-js/store"
import {
  ENGINE_URL,
  type CreateRunResponse,
  type NodeStatus,
  type RunAgent,
  type RunEstimate,
  type RunMode,
  type RunSummary,
  type TreeEvent,
  type WaterConstants,
  type WaterConstantsPatch,
} from "../contracts"
import { prefs } from "./prefs"

export type NodeAddedEvent = Extract<TreeEvent, { type: "node_added" }>

export type WaterEvent = Extract<TreeEvent, { type: "water" }>

export type EscalationEvent = Extract<TreeEvent, { type: "escalation" }>

export type TokenCounts = { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }

export type NodeState = Omit<NodeAddedEvent, "type"> & {
  status: NodeStatus
  note?: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  tokensPerSec: number
  waterMl: number
  costUsd: number
}

export type RunPhase = "idle" | "connecting" | "running" | "done" | "error"

export type DelegationState = {
  nodes: Record<string, NodeState>
  order: string[]
  water: WaterEvent | null
  escalations: EscalationEvent[]
  logs: { id: string; text: string; t: number }[]
  run: { runId: string; prompt: string; startedAt: number; done: boolean } | null
  history: { t: number; totalTokens: number }[]
  constants: WaterConstants
  phase: RunPhase
  error: string | null
  projectPath: string
  harness: string
  files: { path: string; absPath: string; mtime: number }[]
  filesRoot: string
  stopped: boolean
  /** the plan's predicted footprint; "pending" means the engine is paused, waiting for Continue or Cancel */
  estimate: { data: RunEstimate; status: "pending" | "approved" | "cancelled" } | null
  projectId: string | null
  /** the engine's shipped water constants, for "Reset to defaults" and for showing what was changed */
  constantDefaults: WaterConstantsPatch | null
  /** water the run had already used when it was opened from Home; toasts only speak about what came after. 0 for runs started here. */
  seenFromMl: number
}

export const DEFAULT_CONSTANTS: WaterConstants = {
  BASE_ML_PER_OUTPUT_TOKEN: 0.12,
  BASE_ML_PER_INPUT_TOKEN: 0.02,
  BASE_ML_PER_CACHED_TOKEN: 0.002,
  MODEL_WATER_WEIGHT: { haiku: 0.3, opus: 1.0, fable: 2.0 },
  EXAGGERATION: 1.5,
  WEEKLY_BUDGET_ML: 250000,
  COUNTERFACTUAL_BLOAT: 1.35,
  PRICES_PER_MTOK: {
    "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  },
  sources: [
    {
      label: "Google, Gemini median text prompt (May 2025)",
      value: "≈0.26 mL per prompt, data-centre cooling only",
      url: "https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference",
    },
    {
      label: "Li et al., Making AI Less Thirsty",
      value: "≈17 mL per GPT-3 medium response, cooling + power-station water",
      url: "https://arxiv.org/abs/2304.03271",
    },
    {
      label: "Mistral & Carbone 4, Le Chat life-cycle analysis (2025)",
      value: "≈45 mL per 400-token reply (~0.11 mL / output token)",
      url: "https://mistral.ai/news/our-contribution-to-a-global-environmental-standard-for-ai",
    },
  ],
}

function initial(): DelegationState {
  return {
    nodes: {},
    order: [],
    water: null,
    escalations: [],
    logs: [],
    run: null,
    history: [],
    constants: DEFAULT_CONSTANTS,
    phase: "idle",
    error: null,
    projectPath: "",
    harness: "claude-code",
    files: [],
    filesRoot: "",
    stopped: false,
    estimate: null,
    projectId: null,
    constantDefaults: null,
    seenFromMl: 0,
  }
}

const [state, setState] = createStore<DelegationState>(initial())

let source: EventSource | undefined

let currentMode: RunMode = "replay"

let pendingOptions: { harness: string; projectPath: string } = { harness: "claude-code", projectPath: "" }

// False while re-opening a finished run from Home: its recorded estimate must not ask for approval again.
let askOnEstimate = true

export function setRunOptions(o: { harness: string; projectPath: string }) {
  pendingOptions = o
}

// The engine serves camelCase keys (baseMlPerOutputToken, prices, ...); the frozen contract uses UPPER_CASE.
// Accept either so Nerd Mode shows the engine's live constants.
type EngineConstants = Partial<WaterConstants> & {
  baseMlPerOutputToken?: number
  baseMlPerInputToken?: number
  baseMlPerCachedToken?: number
  modelWaterWeight?: Record<string, number>
  exaggeration?: number
  weeklyBudgetMl?: number
  counterfactualBloat?: number
  prices?: WaterConstants["PRICES_PER_MTOK"]
  defaults?: WaterConstantsPatch
}

function normalizeConstants(j: EngineConstants): WaterConstants {
  const d = DEFAULT_CONSTANTS

  return {
    BASE_ML_PER_OUTPUT_TOKEN: j.BASE_ML_PER_OUTPUT_TOKEN ?? j.baseMlPerOutputToken ?? d.BASE_ML_PER_OUTPUT_TOKEN,
    BASE_ML_PER_INPUT_TOKEN: j.BASE_ML_PER_INPUT_TOKEN ?? j.baseMlPerInputToken ?? d.BASE_ML_PER_INPUT_TOKEN,
    BASE_ML_PER_CACHED_TOKEN: j.BASE_ML_PER_CACHED_TOKEN ?? j.baseMlPerCachedToken ?? d.BASE_ML_PER_CACHED_TOKEN,
    MODEL_WATER_WEIGHT: j.MODEL_WATER_WEIGHT ?? j.modelWaterWeight ?? d.MODEL_WATER_WEIGHT,
    EXAGGERATION: j.EXAGGERATION ?? j.exaggeration ?? d.EXAGGERATION,
    WEEKLY_BUDGET_ML: j.WEEKLY_BUDGET_ML ?? j.weeklyBudgetMl ?? d.WEEKLY_BUDGET_ML,
    COUNTERFACTUAL_BLOAT: j.COUNTERFACTUAL_BLOAT ?? j.counterfactualBloat ?? d.COUNTERFACTUAL_BLOAT,
    PRICES_PER_MTOK: j.PRICES_PER_MTOK ?? j.prices ?? d.PRICES_PER_MTOK,
    sources: j.sources ?? d.sources,
  }
}

function acceptConstants(json: EngineConstants | null) {
  if (!json) return false
  setState({ constants: normalizeConstants(json), constantDefaults: json.defaults ?? state.constantDefaults })

  return true
}

export function refreshConstants() {
  return fetch(`${ENGINE_URL}/water/constants`)
    .then((r) => (r.ok ? (r.json() as Promise<EngineConstants>) : null))
    .then(acceptConstants)
    .catch(() => false)
}

void refreshConstants()

/** Save edited water constants on the engine. Resolves to an error message, or null when saved. */
export function saveConstants(patch: WaterConstantsPatch): Promise<string | null> {
  return fetch(`${ENGINE_URL}/water/constants`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  })
    .then(async (r) => {
      if (!r.ok) return ((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? `The engine refused the change (${r.status})`
      acceptConstants((await r.json()) as EngineConstants)

      return null
    })
    .catch(() => `The engine is not reachable at ${ENGINE_URL}`)
}

export function resetConstants(): Promise<string | null> {
  return fetch(`${ENGINE_URL}/water/constants`, { method: "DELETE" })
    .then(async (r) => {
      if (!r.ok) return `The engine refused the reset (${r.status})`
      acceptConstants((await r.json()) as EngineConstants)

      return null
    })
    .catch(() => `The engine is not reachable at ${ENGINE_URL}`)
}

export function useDelegation(): DelegationState {
  return state
}

function closeSource() {
  source?.close()
  source = undefined
}

export function resetRun() {
  closeSource()
  setState({ ...initial(), constants: unwrap(state).constants, constantDefaults: unwrap(state).constantDefaults })
}

export function runActive() {
  return state.phase === "connecting" || state.phase === "running"
}

// The engine echoes the message into the event stream as a log, so no local log is added on success.
export function sendMessage(text: string, targetId: string): Promise<void> {
  if (!state.run?.runId) return Promise.resolve()

  return fetch(`${ENGINE_URL}/runs/${state.run.runId}/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, targetId }),
  })
    .then(async (r) => {
      if (r.ok) return
      const body = await r.text()
      setState(produce((s) => pushLog(s.logs, "delegator", "Message not delivered: " + body)))
    })
    .catch(() => undefined)
}

export function stopAll(): Promise<void> {
  setState("stopped", true)

  return fetch(`${ENGINE_URL}/stop-all`, { method: "POST" })
    .then((r) => {
      if (r.ok) return
      finishStopped()
    })
    .catch(() => finishStopped())
}

function finishStopped() {
  closeSource()
  setState(
    produce((s) => {
      if (s.run) s.run.done = true
      s.phase = "done"
    }),
  )
}

/** Continue past the estimate: the engine starts delegating. */
export function approveRun(): Promise<void> {
  const runId = state.run?.runId

  if (!runId || state.estimate?.status !== "pending") return Promise.resolve()
  setState("estimate", "status", "approved")

  return fetch(`${ENGINE_URL}/runs/${runId}/approve`, { method: "POST" })
    .then(() => undefined)
    .catch(() => undefined)
}

/** Cancel at the estimate: the engine stops the run before any agent is spawned. */
export function cancelRun(): Promise<void> {
  const runId = state.run?.runId

  if (!runId) return Promise.resolve()

  if (state.estimate) setState("estimate", "status", "cancelled")
  setState("stopped", true)

  return fetch(`${ENGINE_URL}/runs/${runId}/cancel`, { method: "POST" })
    .then((r) => {
      if (!r.ok) finishStopped()
    })
    .catch(() => finishStopped())
}

/** Show a run picked on Home. Runs still in the engine's memory replay their full event log; older ones load a saved snapshot. */
export function openRun(run: RunSummary): void {
  resetRun()
  currentMode = run.mode
  askOnEstimate = run.status === "planning" || run.status === "awaiting_approval"
  setState({
    phase: "connecting",
    projectPath: run.projectPath,
    projectId: run.projectId,
    stopped: run.status === "stopped",
    run: { runId: run.id, prompt: run.prompt, startedAt: run.startedAt, done: false },
    seenFromMl: run.totalMl,
  })
  subscribe(`${ENGINE_URL}/runs/${run.id}/events`, () => void loadSnapshot(run))
}

function loadSnapshot(run: RunSummary) {
  return Promise.all([
    fetch(`${ENGINE_URL}/runs/${run.id}/agents`).then((r) => (r.ok ? (r.json() as Promise<{ agents: RunAgent[] }>) : null)),
    fetch(`${ENGINE_URL}/runs/${run.id}/logs`).then((r) => (r.ok ? (r.json() as Promise<{ logs: DelegationState["logs"] }>) : null)),
  ])
    .then(([agents, logs]) => {
      if (state.run?.runId !== run.id) return

      if (!agents) return setState({ phase: "error", error: "That run is no longer available" })
      setState(
        produce((s) => {
          agents.agents.forEach((a) => {
            // the snapshot keeps one token total per agent, not the input/output split
            s.nodes[a.id] = { ...a, summary: "", inputTokens: a.tokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, tokensPerSec: 0, costUsd: 0 }
            s.order.push(a.id)
          })
          s.logs = logs?.logs ?? []
          s.water = {
            type: "water",
            totalMl: run.totalMl,
            counterfactualMl: run.totalMl + run.savedMl,
            savedMl: run.savedMl,
            costUsd: run.costUsd,
            counterfactualCostUsd: run.costUsd,
            weeklyBudgetMl: s.constants.WEEKLY_BUDGET_ML,
          }

          if (s.run) s.run.done = true
          s.phase = "done"
          s.error = null
        }),
      )
    })
    .catch(() => setState({ phase: "error", error: `Engine unreachable at ${ENGINE_URL}` }))
}

export function startRun(
  prompt: string,
  mode: RunMode,
  opts: { harness?: string; projectPath?: string; projectId?: string | null } = {},
): Promise<void> {
  resetRun()
  const harness = opts.harness ?? pendingOptions.harness
  const projectPath = opts.projectPath ?? pendingOptions.projectPath
  const projectId = opts.projectId ?? null
  currentMode = mode
  askOnEstimate = true
  setState({ phase: "connecting", projectPath, projectId, harness, run: { runId: "", prompt, startedAt: Date.now(), done: false } })

  return fetch(`${ENGINE_URL}/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, projectPath, mode, harness, projectId: projectId ?? undefined, autoApprove: !prefs.askBeforeRun }),
  })
    .then((r) => {
      if (!r.ok) throw new Error(`POST /runs failed with ${r.status}`)

      return r.json() as Promise<CreateRunResponse>
    })
    .then((json) => subscribe(`${ENGINE_URL}/runs/${json.runId}/events`))
    .catch(() => {
      if (mode === "replay") return subscribe(`${ENGINE_URL}/runs/demo/events`)
      setState({ phase: "error", error: `Engine unreachable at ${ENGINE_URL}` })
    })
}

function subscribe(url: string, onUnavailable?: () => void) {
  const es = new EventSource(url)
  const seen = { any: false }
  source = es
  es.onopen = () => setState("phase", "running")
  es.onmessage = (m) => {
    seen.any = true
    apply(JSON.parse(m.data) as TreeEvent)
  }

  // Closing on error stops the browser's auto-reconnect, which would replay the demo.
  es.onerror = () => {
    if (state.run?.done) return
    closeSource()

    if (!seen.any && onUnavailable) return onUnavailable()
    setState({ phase: "error", error: "Lost connection to engine" })
  }
}

function pushLog(logs: DelegationState["logs"], id: string, text: string) {
  logs.push({ id, text, t: Date.now() })

  if (logs.length > 500) logs.splice(0, logs.length - 500)
}

function apply(e: TreeEvent) {
  switch (e.type) {
    case "run_started":
      setState({
        run: { runId: e.runId, prompt: e.prompt || state.run?.prompt || "", startedAt: e.startedAt, done: false },
        phase: "running",
      })

      return
    case "node_added":
      if (state.nodes[e.id]) return
      setState(
        produce((s) => {
          s.nodes[e.id] = {
            id: e.id,
            parentId: e.parentId,
            role: e.role,
            model: e.model,
            effort: e.effort,
            title: e.title,
            summary: e.summary,
            status: "queued",
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            tokensPerSec: 0,
            waterMl: 0,
            costUsd: 0,
          }
          s.order.push(e.id)

          // an agent below the delegator can only appear once the estimate was accepted
          if (e.role !== "delegator" && s.estimate?.status === "pending") s.estimate.status = "approved"
        }),
      )

      return
    case "estimate":
      setState("estimate", {
        data: e,
        status: e.autoApproved || !askOnEstimate ? "approved" : "pending",
      })

      return
    case "node_status":
      if (!state.nodes[e.id]) return
      setState("nodes", e.id, { status: e.status, note: e.note })

      return
    case "usage":
      setState(
        produce((s) => {
          const n = s.nodes[e.id]

          if (n) {
            n.inputTokens = e.inputTokens
            n.outputTokens = e.outputTokens
            n.cacheReadTokens = e.cacheReadTokens
            n.cacheWriteTokens = e.cacheWriteTokens
            n.tokensPerSec = e.tokensPerSec
            n.waterMl = nodeWaterMl(n, s.constants)
            n.costUsd = nodeCostUsd(n, s.constants)
          }

          const totalTokens = s.order.reduce((sum, id) => {
            const node = s.nodes[id]

            return sum + node.inputTokens + node.outputTokens + node.cacheReadTokens + node.cacheWriteTokens
          }, 0)

          s.history.push({ t: Date.now(), totalTokens })

          if (s.history.length > 400) s.history.splice(0, s.history.length - 400)
        }),
      )

      return
    case "water":
      setState("water", e)

      return
    case "escalation":
      setState(
        produce((s) => {
          s.escalations.push(e)
          pushLog(s.logs, e.toId, "Escalated: " + e.reason)
        }),
      )

      return
    case "log":
      setState(produce((s) => pushLog(s.logs, e.id, e.text)))

      return
    case "run_done":
      closeSource()
      setState(
        produce((s) => {
          if (s.run) s.run.done = true
          s.phase = "done"

          if (s.estimate?.status === "pending") s.estimate.status = "cancelled"
        }),
      )

      if (currentMode === "live" && e.runId) void loadFiles(e.runId)

      return
  }
}

export function loadFiles(runId: string) {
  return fetch(`${ENGINE_URL}/runs/${runId}/files`)
    .then((r) => (r.ok ? (r.json() as Promise<{ projectPath: string; files: DelegationState["files"] }>) : null))
    .then((json) => {
      if (json) setState({ files: json.files, filesRoot: json.projectPath })
    })
    .catch(() => undefined)
}

export function folderName(p: string) {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

export function modelFamily(model: string): "haiku" | "opus" | "fable" | "other" {
  const m = model.toLowerCase()

  if (m.includes("haiku")) return "haiku"

  if (m.includes("opus")) return "opus"

  if (m.includes("fable")) return "fable"

  return "other"
}

export function nodeWaterMl(n: TokenCounts, c: WaterConstants): number {
  const weight = c.MODEL_WATER_WEIGHT[modelFamily(n.model)] ?? 1

  const base =
    n.outputTokens * c.BASE_ML_PER_OUTPUT_TOKEN +
    n.inputTokens * c.BASE_ML_PER_INPUT_TOKEN +
    (n.cacheReadTokens + n.cacheWriteTokens) * c.BASE_ML_PER_CACHED_TOKEN

  return base * weight * c.EXAGGERATION
}

export function nodeCostUsd(n: TokenCounts, c: WaterConstants): number {
  const family = modelFamily(n.model)
  const prices = Object.entries(c.PRICES_PER_MTOK)
  const price = (prices.find(([key]) => key.toLowerCase().includes(family)) ?? prices.find(([key]) => key.toLowerCase().includes("opus")))?.[1]

  if (!price) return 0

  return (
    (n.inputTokens * price.input +
      n.outputTokens * price.output +
      n.cacheReadTokens * price.cacheRead +
      n.cacheWriteTokens * price.cacheWrite) /
    1e6
  )
}

export function formatMl(ml: number): string {
  if (ml < 1000) return `${Math.round(ml)} mL`

  if (ml < 100000) return `${(ml / 1000).toFixed(1)} L`

  return `${Math.round(ml / 1000).toLocaleString("en-US")} L`
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))

  if (n < 1e6) return `${(n / 1000).toFixed(1)}k`

  return `${(n / 1e6).toFixed(2)}M`
}

export function formatUsd(usd: number): string {
  if (usd < 1) return `$${usd.toFixed(3)}`

  return `$${usd.toFixed(2)}`
}

/** "≈ 4 bottles", "≈ 2 showers": a quantity people can picture. */
export function relatable(ml: number): string {
  if (ml < 250) return "less than half a bottle"

  if (ml < 30000) {
    const bottles = Math.max(1, Math.round(ml / 500))

    return `≈ ${bottles} ${bottles === 1 ? "bottle" : "bottles"}`
  }

  if (ml < 120000) {
    const showers = Math.max(1, Math.round((ml / 65000) * 10) / 10)

    return `≈ ${showers} ${showers === 1 ? "shower" : "showers"}`
  }

  const tubs = Math.round((ml / 150000) * 10) / 10

  return `≈ ${tubs} ${tubs === 1 ? "bathtub" : "bathtubs"}`
}
