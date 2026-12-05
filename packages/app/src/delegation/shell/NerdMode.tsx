import "./nerd.css"
import { For, Show, createMemo } from "solid-js"
import { useDelegation, modelFamily, formatMl, formatTokens, formatUsd } from "./store"

const COLS = 40
const ROWS = 10
const MORSE_KIND_CLASS = ["nerd-dot", "nerd-bar-mark", "nerd-gap"]

export function NerdMode(props: { open: boolean; onToggle: () => void }) {
  const state = useDelegation()

  const totals = createMemo(() => {
    const list = Object.values(state.nodes)
    const tokensIn = list.reduce((acc, n) => acc + n.inputTokens, 0)
    const tokensOut = list.reduce((acc, n) => acc + n.outputTokens, 0)
    const cacheRead = list.reduce((acc, n) => acc + n.cacheReadTokens, 0)
    const cacheWrite = list.reduce((acc, n) => acc + n.cacheWriteTokens, 0)
    const costUsd = state.water?.costUsd ?? list.reduce((acc, n) => acc + n.costUsd, 0)
    const waterMl = state.water?.totalMl ?? list.reduce((acc, n) => acc + n.waterMl, 0)
    const budget = state.water?.weeklyBudgetMl ?? state.constants.WEEKLY_BUDGET_ML
    const pct = budget > 0 ? (100 * waterMl) / budget : 0
    return { tokensIn, tokensOut, cacheRead, cacheWrite, costUsd, waterMl, budget, pct }
  })

  const byModel = createMemo(() => {
    const groups = Object.values(state.nodes).reduce<
      Record<string, { family: string; agents: number; tokens: number; cost: number; water: number }>
    >((acc, n) => {
      const family = modelFamily(n.model)
      const prev = acc[family] ?? { family, agents: 0, tokens: 0, cost: 0, water: 0 }
      return {
        ...acc,
        [family]: {
          family,
          agents: prev.agents + 1,
          tokens: prev.tokens + n.inputTokens + n.outputTokens + n.cacheReadTokens + n.cacheWriteTokens,
          cost: prev.cost + n.costUsd,
          water: prev.water + n.waterMl,
        },
      }
    }, {})
    return Object.values(groups)
  })

  const dots = createMemo(() => {
    const h = state.history
    const buckets = new Array<number>(COLS).fill(0)
    const span = h.length >= 2 ? Math.max(1, h[h.length - 1].t - h[0].t) : 0
    if (h.length >= 2) {
      h.forEach((entry, i) => {
        if (i === 0) return
        const delta = entry.totalTokens - h[i - 1].totalTokens
        if (delta <= 0) return
        const idx = Math.min(COLS - 1, Math.floor(((entry.t - h[0].t) / span) * (COLS - 1)))
        buckets[idx] += delta
      })
    }
    const max = Math.max(0, ...buckets)
    const peak = buckets.indexOf(max)
    const circles = Array.from({ length: COLS * ROWS }, (_, k) => {
      const c = Math.floor(k / ROWS)
      const r = k % ROWS
      const count = max > 0 ? Math.round((buckets[c] / max) * ROWS) : 0
      return {
        key: k,
        cx: 6 + c * (388 / (COLS - 1)),
        cy: 114 - r * 11.5,
        fill: r < count ? (c === peak ? "#e5412d" : "#1a1c1f") : "#cfd0cc",
      }
    })
    return { circles, max, span }
  })

  return (
    <>
      <button
        class="ds-tab nerd-tab"
        classList={{ "nerd-tab--open": props.open }}
        onClick={props.onToggle}
      >
        NERD MODE
      </button>
      <aside class="nerd-panel" classList={{ "nerd-panel--open": props.open }}>
        <Morse seed={state.run?.runId || "delegation-station"} />
        <header style={{ display: "flex", "justify-content": "space-between", "align-items": "flex-start" }}>
          <div>
            <h2 class="nerd-title">Nerd Mode</h2>
            <div class="nerd-caption">RUN TELEMETRY · ESTIMATES, DELIBERATELY HIGH</div>
          </div>
          <button class="nerd-close" onClick={props.onToggle}>
            ×
          </button>
        </header>

        <section class="nerd-card">
          <div class="nerd-card-h">TOTALS</div>
          <div class="nerd-row">
            <span class="nerd-k">TOKENS IN</span>
            <span class="nerd-v">{formatTokens(totals().tokensIn)}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">TOKENS OUT</span>
            <span class="nerd-v">{formatTokens(totals().tokensOut)}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">CACHE</span>
            <span class="nerd-v">
              R {formatTokens(totals().cacheRead)} · W {formatTokens(totals().cacheWrite)}
            </span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">COST</span>
            <span class="nerd-v">{formatUsd(totals().costUsd)}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">WATER</span>
            <span class="nerd-v">{formatMl(totals().waterMl)}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">SAVED VS SINGLE AGENT</span>
            <span class="nerd-v">
              {state.water
                ? `${formatMl(state.water.savedMl)} · ${formatUsd(state.water.counterfactualCostUsd - state.water.costUsd)}`
                : "—"}
            </span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">WEEKLY BUDGET</span>
            <span class="nerd-v">
              {`${totals().pct.toFixed(1)}% of ${formatMl(totals().budget)}`}
            </span>
          </div>
          <div class="nerd-bar">
            <div
              class="nerd-bar-fill"
              style={{
                width: `${Math.min(100, totals().pct)}%`,
                background: totals().pct > 75 ? "#e5412d" : "#1a1c1f",
              }}
            />
          </div>
        </section>

        <section class="nerd-card">
          <div class="nerd-card-h">ACTIVITY · TOKENS / TIME</div>
          <svg viewBox="0 0 400 120" width="100%">
            <For each={dots().circles}>
              {(d) => <circle cx={d.cx} cy={d.cy} r={3.2} fill={d.fill} />}
            </For>
          </svg>
          <div class="nerd-row">
            <span class="nerd-k">PEAK {formatTokens(dots().max)} TOK</span>
            <span class="nerd-v">SPAN {Math.round(dots().span / 1000)}s</span>
          </div>
        </section>

        <section class="nerd-card">
          <div class="nerd-card-h">BY MODEL</div>
          <Show when={byModel().length > 0} fallback={<div class="nerd-caption">No agents yet</div>}>
            <table>
              <thead>
                <tr>
                  <th>MODEL</th>
                  <th style={{ "text-align": "right" }}>AGENTS</th>
                  <th style={{ "text-align": "right" }}>TOKENS</th>
                  <th style={{ "text-align": "right" }}>COST</th>
                  <th style={{ "text-align": "right" }}>WATER</th>
                </tr>
              </thead>
              <tbody>
                <For each={byModel()}>
                  {(row) => (
                    <tr>
                      <td>{row.family}</td>
                      <td style={{ "text-align": "right" }}>{row.agents}</td>
                      <td style={{ "text-align": "right" }}>{formatTokens(row.tokens)}</td>
                      <td style={{ "text-align": "right" }}>{formatUsd(row.cost)}</td>
                      <td style={{ "text-align": "right" }}>{formatMl(row.water)}</td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </Show>
        </section>

        <section class="nerd-card">
          <div class="nerd-card-h">WATER MODEL</div>
          <div class="nerd-row">
            <span class="nerd-k">ML / OUTPUT TOKEN</span>
            <span class="nerd-v">{state.constants.BASE_ML_PER_OUTPUT_TOKEN}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">ML / INPUT TOKEN</span>
            <span class="nerd-v">{state.constants.BASE_ML_PER_INPUT_TOKEN}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">ML / CACHED TOKEN</span>
            <span class="nerd-v">{state.constants.BASE_ML_PER_CACHED_TOKEN}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">EXAGGERATION ×</span>
            <span class="nerd-v">{state.constants.EXAGGERATION}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">COUNTERFACTUAL BLOAT ×</span>
            <span class="nerd-v">{state.constants.COUNTERFACTUAL_BLOAT}</span>
          </div>
          <div class="nerd-row">
            <span class="nerd-k">WEEKLY BUDGET</span>
            <span class="nerd-v">{formatMl(state.constants.WEEKLY_BUDGET_ML)}</span>
          </div>
          <For each={Object.entries(state.constants.MODEL_WATER_WEIGHT)}>
            {([model, weight]) => (
              <div class="nerd-row">
                <span class="nerd-k">WEIGHT · {model.toUpperCase()}</span>
                <span class="nerd-v">{weight}</span>
              </div>
            )}
          </For>
          <div class="nerd-card-h" style={{ "margin-top": "10px" }}>
            SOURCES
          </div>
          <For each={state.constants.sources}>
            {(source) => (
              <div style={{ "margin-bottom": "6px" }}>
                <div style={{ "font-size": "12px" }}>
                  <strong>{source.label}</strong> {source.value}
                </div>
                <Show when={source.url}>
                  {(url) => (
                    <a class="nerd-link" href={url()} target="_blank" rel="noreferrer">
                      source ↗
                    </a>
                  )}
                </Show>
              </div>
            )}
          </For>
        </section>

        <Morse seed={state.run?.runId || "delegation-station"} />
      </aside>
    </>
  )
}

function Morse(props: { seed: string }) {
  const marks = createMemo(() => {
    const seed = Array.from(props.seed).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0)
    return Array.from({ length: 36 })
      .reduce<number[]>((acc) => [...acc, (Math.imul(acc[acc.length - 1] ?? seed, 1103515245) + 12345) >>> 0], [])
      .map((h) => (h >> 16) % 3)
  })
  return (
    <div class="nerd-morse">
      <For each={marks()}>
        {(kind, i) => <span class={MORSE_KIND_CLASS[kind]} style={{ background: i() === 7 ? "#e5412d" : undefined }} />}
      </For>
    </div>
  )
}
