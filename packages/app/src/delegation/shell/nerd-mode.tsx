import { createMemo, createSignal, For, Show } from "solid-js"
import { useDelegationStore } from "./store"
import { ENGINE_URL, type WaterConstants } from "../contracts"
import "./nerd-mode.css"

type Agg = { count: number; input: number; output: number; cacheRead: number; cacheWrite: number }

const MORSE = ".-..-.---.-.-..--.-"
const MORSE_MARKS = [...MORSE].reduce<{ dot: boolean; hot: boolean; x: number }[]>((acc, c, i) => {
  const prev = acc.at(-1)
  const x = prev ? prev.x + (prev.dot ? 5 : 14) + 6 : 0
  return [...acc, { dot: c === ".", hot: i === 6, x }]
}, [])
const MORSE_WIDTH = MORSE_MARKS.reduce((w, m) => Math.max(w, m.x + (m.dot ? 5 : 14)), 0)

const CHART_W = 360
const CHART_H = 120
const BASE_Y = 104
const DOT_STEP = 6
const SAMPLES = 60

function familyOf(model: string) {
  if (model.includes("haiku")) return "haiku"
  if (model.includes("opus")) return "opus"
  if (model.includes("fable")) return "fable"
  return model
}

function compact(n: number) {
  if (n < 1000) return String(n)
  return `${(n / 1000).toFixed(1)}k`
}

function formatWater(ml: number) {
  if (ml < 1000) return `${Math.round(ml).toLocaleString()} mL`
  return `${(ml / 1000).toFixed(2)} L`
}

function formatUsd(usd: number) {
  return `$${usd.toFixed(4)}`
}

function waterFor(agg: Agg, family: string, c: WaterConstants) {
  const base =
    agg.input * c.BASE_ML_PER_INPUT_TOKEN +
    agg.output * c.BASE_ML_PER_OUTPUT_TOKEN +
    (agg.cacheRead + agg.cacheWrite) * c.BASE_ML_PER_CACHED_TOKEN
  return base * (c.MODEL_WATER_WEIGHT[family] ?? 1) * c.EXAGGERATION
}

function costFor(agg: Agg, family: string, c: WaterConstants) {
  const p = c.PRICES[family]
  if (!p) return null
  const usd =
    agg.input * p.input + agg.output * p.output + agg.cacheRead * p.cacheRead + agg.cacheWrite * p.cacheWrite
  return usd / 1_000_000
}

export function NerdMode() {
  const store = useDelegationStore()
  const [open, setOpen] = createSignal(false)
  const [constants, setConstants] = createSignal<WaterConstants | null>(null)
  const [failed, setFailed] = createSignal(false)
  let requested = false

  const nodes = createMemo(() => Object.values(store.state.nodes))

  const totals = createMemo(() =>
    nodes().reduce(
      (t, n) => ({
        input: t.input + n.usage.inputTokens,
        output: t.output + n.usage.outputTokens,
        cacheRead: t.cacheRead + n.usage.cacheReadTokens,
        cacheWrite: t.cacheWrite + n.usage.cacheWriteTokens,
      }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ),
  )

  const families = createMemo(() =>
    nodes().reduce<Record<string, Agg>>((acc, n) => {
      const family = familyOf(n.model)
      const prev = acc[family] ?? { count: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      return {
        ...acc,
        [family]: {
          count: prev.count + 1,
          input: prev.input + n.usage.inputTokens,
          output: prev.output + n.usage.outputTokens,
          cacheRead: prev.cacheRead + n.usage.cacheReadTokens,
          cacheWrite: prev.cacheWrite + n.usage.cacheWriteTokens,
        },
      }
    }, {}),
  )

  const budgetPct = () => (store.state.water.totalMl / store.state.water.weeklyBudgetMl) * 100

  function waterCell(agg: Agg, family: string) {
    const c = constants()
    if (!c) return "—"
    return formatWater(waterFor(agg, family, c))
  }

  function costCell(agg: Agg, family: string) {
    const c = constants()
    if (!c) return "—"
    const usd = costFor(agg, family, c)
    if (usd === null) return "—"
    return formatUsd(usd)
  }

  function toggle() {
    const next = !open()
    setOpen(next)
    if (!next || requested) return
    requested = true
    fetch(`${ENGINE_URL}/water/constants`)
      .then((r) => (r.ok ? (r.json() as Promise<WaterConstants>) : null))
      .then((c) => (c ? setConstants(c) : setFailed(true)))
      .catch(() => setFailed(true))
  }

  return (
    <>
      <Show when={!open()}>
        <button type="button" class="ds-nerd-tab" onClick={toggle}>
          NERD MODE
        </button>
      </Show>

      <section class="ds-nerd-panel" classList={{ "ds-nerd-open": open() }} aria-hidden={!open()}>
        <header class="ds-nerd-head">
          <div>
            <h2 class="ds-nerd-title">Nerd Mode</h2>
            <div class="ds-nerd-sub">Delegation telemetry · estimates</div>
          </div>
          <button type="button" class="ds-nerd-close" aria-label="Close" onClick={() => setOpen(false)}>
            ×
          </button>
        </header>

        <svg class="ds-nerd-morse" viewBox={`0 0 ${MORSE_WIDTH} 10`} height="10" width="100%" aria-hidden="true">
          <For each={MORSE_MARKS}>
            {(m) =>
              m.dot ? (
                <circle cx={m.x + 2.5} cy={5} r={2.5} class={m.hot ? "ds-nerd-hot" : "ds-nerd-ink"} />
              ) : (
                <rect x={m.x} y={2.5} width={14} height={5} rx={2.5} class={m.hot ? "ds-nerd-hot" : "ds-nerd-ink"} />
              )
            }
          </For>
        </svg>

        <div class="ds-nerd-card">
          <div class="ds-nerd-card-title">TOTALS</div>
          <Row label="TOKENS IN" value={totals().input.toLocaleString()} />
          <Row label="TOKENS OUT" value={totals().output.toLocaleString()} />
          <Row
            label="CACHE"
            value={`R ${totals().cacheRead.toLocaleString()} / W ${totals().cacheWrite.toLocaleString()}`}
          />
          <Row label="COST" value={formatUsd(store.state.water.costUsd)} />
          <Row label="WATER" value={formatWater(store.state.water.totalMl)} />
          <Row
            label="SAVED VS SINGLE AGENT"
            value={`${formatWater(store.state.water.savedMl)} · ${formatUsd(
              store.state.water.counterfactualCostUsd - store.state.water.costUsd,
            )}`}
          />
          <Row label="WEEKLY BUDGET" value={`${budgetPct().toFixed(3)}%`} />
          <div class="ds-nerd-bar">
            <div class="ds-nerd-bar-fill" style={{ width: `${Math.min(100, budgetPct())}%` }} />
          </div>
        </div>

        <div class="ds-nerd-card">
          <div class="ds-nerd-card-title">ACTIVITY</div>
          <ActivityChart series={store.state.tokenSeries} />
        </div>

        <div class="ds-nerd-card">
          <div class="ds-nerd-card-title">BY MODEL</div>
          <Show when={Object.keys(families()).length > 0} fallback={<div class="ds-nerd-mono">no agents yet</div>}>
            <For each={Object.entries(families())}>
              {([family, agg]) => (
                <div class="ds-nerd-model">
                  <div class="ds-nerd-model-name">{family.toUpperCase()}</div>
                  <div class="ds-nerd-mono">
                    {agg.count} agents · {compact(agg.input)} in · {compact(agg.output)} out
                  </div>
                  <div class="ds-nerd-mono">
                    {waterCell(agg, family)} · {costCell(agg, family)}
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>

        <div class="ds-nerd-card">
          <div class="ds-nerd-card-title">WATER CONSTANTS</div>
          <Show
            when={constants()}
            fallback={
              <div class="ds-nerd-mono">{failed() ? "engine offline — constants unavailable" : "loading…"}</div>
            }
          >
            {(c) => (
              <>
                <Row label="ML / OUTPUT TOKEN" value={String(c().BASE_ML_PER_OUTPUT_TOKEN)} />
                <Row label="ML / INPUT TOKEN" value={String(c().BASE_ML_PER_INPUT_TOKEN)} />
                <Row label="ML / CACHED TOKEN" value={String(c().BASE_ML_PER_CACHED_TOKEN)} />
                <Row label="EXAGGERATION" value={`${c().EXAGGERATION}×`} />
                <Row label="COUNTERFACTUAL BLOAT" value={`${c().COUNTERFACTUAL_BLOAT}×`} />
                <Row label="WEEKLY BUDGET (L)" value={(c().WEEKLY_BUDGET_ML / 1000).toLocaleString()} />
                <For each={Object.entries(c().MODEL_WATER_WEIGHT)}>
                  {([key, weight]) => <Row label={`MODEL WEIGHT · ${key.toUpperCase()}`} value={`${weight}×`} />}
                </For>
                <div class="ds-nerd-card-title">SOURCES</div>
                <For each={c().sources}>
                  {(s) => (
                    <div class="ds-nerd-source">
                      <div class="ds-nerd-source-label">{s.label}</div>
                      <div class="ds-nerd-source-detail">{s.detail}</div>
                      <Show when={s.url}>
                        {(url) => (
                          <a class="ds-nerd-link" href={url()} target="_blank" rel="noreferrer">
                            source ↗
                          </a>
                        )}
                      </Show>
                    </div>
                  )}
                </For>
              </>
            )}
          </Show>
        </div>

        <div class="ds-nerd-footer">Published estimates, pushed to the high end on purpose.</div>
      </section>
    </>
  )
}

function Row(props: { label: string; value: string }) {
  return (
    <div class="ds-nerd-row">
      <span class="ds-nerd-label">{props.label}</span>
      <span class="ds-nerd-value">{props.value}</span>
    </div>
  )
}

function ActivityChart(props: { series: [number, number][] }) {
  const recent = createMemo(() => props.series.slice(-(SAMPLES + 1)))
  const rates = createMemo(() => {
    const s = recent()
    return s.slice(1).map((p, i) => Math.max(0, p[1] - s[i][1]))
  })
  const peak = createMemo(() => {
    const r = rates()
    const value = Math.max(0, ...r)
    return { index: r.indexOf(value), value }
  })
  const columns = createMemo(() => {
    const n = rates().length
    const maxRate = Math.max(1, peak().value)
    return rates().map((rate, i) => ({
      x: n <= 1 ? CHART_W / 2 : 4 + (i / (n - 1)) * (CHART_W - 8),
      steps: Math.floor((rate / maxRate) * 100 / DOT_STEP),
    }))
  })
  const topColumn = createMemo(() => columns()[peak().index])
  const lastSeconds = () => Math.round((props.series.at(-1)?.[0] ?? 0) / 1000)

  return (
    <svg class="ds-nerd-chart" viewBox={`0 0 ${CHART_W} ${CHART_H}`} width="100%" role="img" aria-label="Token rate">
      <Show
        when={rates().length > 0}
        fallback={
          <>
            <For each={Array.from({ length: CHART_W / DOT_STEP + 1 }, (_, k) => k * DOT_STEP)}>
              {(x) => <circle cx={x} cy={BASE_Y} r={1.6} class="ds-nerd-dot ds-nerd-faint" />}
            </For>
            <text x={CHART_W / 2} y={60} text-anchor="middle" class="ds-nerd-svg-label">
              waiting for tokens
            </text>
          </>
        }
      >
        <For each={columns()}>
          {(col) => (
            <For each={Array.from({ length: col.steps + 1 }, (_, k) => BASE_Y - k * DOT_STEP)}>
              {(y) => <circle cx={col.x} cy={y} r={1.6} class="ds-nerd-dot" />}
            </For>
          )}
        </For>
        <Show when={topColumn()}>
          {(col) => (
            <>
              <circle cx={col().x} cy={BASE_Y - col().steps * DOT_STEP} r={3.2} class="ds-nerd-hot" />
              <text
                x={col().x}
                y={BASE_Y - col().steps * DOT_STEP - 7}
                text-anchor={col().x < 24 ? "start" : col().x > CHART_W - 24 ? "end" : "middle"}
                class="ds-nerd-svg-label ds-nerd-hot-text"
              >
                {compact(peak().value)}
              </text>
            </>
          )}
        </Show>
      </Show>
      <text x={0} y={CHART_H - 2} class="ds-nerd-svg-label">
        0s
      </text>
      <text x={CHART_W} y={CHART_H - 2} text-anchor="end" class="ds-nerd-svg-label">
        {lastSeconds()}s
      </text>
    </svg>
  )
}
