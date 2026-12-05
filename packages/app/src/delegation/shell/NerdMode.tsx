import "./nerd.css"
import { For, Show, createMemo } from "solid-js"
import { ChromeButton, ChromeIconButton, ChromePanel, ChromeTab } from "../fx/chrome"
import { useDelegation, modelFamily, formatMl, formatTokens, formatUsd } from "./store"
import { openSettings } from "./ui"

const COLS = 40

const ROWS = 10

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
        fill: r < count ? (c === peak ? "#2b7bd8" : "#2b3440") : "#cfd5de",
      }
    })

    return { circles, max, span }
  })

  const row = (label: string, value: () => string | number) => (
    <div class="cr-row">
      <span>{label}</span>
      <span>{value()}</span>
    </div>
  )

  return (
    <>
      <ChromeTab side="right" top="50vh" label="Nerd mode" icon="chart" active={props.open} onClick={props.onToggle} />
      <aside class="nerd-wrap" data-open={props.open ? "true" : "false"}>
        <ChromePanel lift flush class="nerd-panel">
          <header class="nerd-head">
            <div class="cr-grow">
              <h2 class="cr-title">Nerd mode</h2>
              <div class="cr-caption">Run telemetry. Estimates, deliberately high.</div>
            </div>
            <ChromeIconButton icon="close" label="Close" plain onClick={props.onToggle} />
          </header>
          <div class="cr-scroll nerd-body" data-scrollable>
            <section class="cr-card">
              <div class="cr-caption nerd-card-h">Totals</div>
              {row("Tokens in", () => formatTokens(totals().tokensIn))}
              {row("Tokens out", () => formatTokens(totals().tokensOut))}
              {row("Cache", () => `${formatTokens(totals().cacheRead)} read · ${formatTokens(totals().cacheWrite)} written`)}
              {row("Cost", () => formatUsd(totals().costUsd))}
              {row("Water", () => formatMl(totals().waterMl))}
              {row("Saved vs one big model", () =>
                state.water ? `${formatMl(state.water.savedMl)} · ${formatUsd(state.water.counterfactualCostUsd - state.water.costUsd)}` : "—",
              )}
              {row("Weekly budget", () => `${totals().pct.toFixed(1)}% of ${formatMl(totals().budget)}`)}
              <div class="nerd-bar">
                <div
                  class="nerd-bar-fill"
                  data-over={totals().pct > 75 ? "true" : "false"}
                  style={{ width: `${Math.min(100, totals().pct)}%` }}
                />
              </div>
            </section>

            <section class="cr-card">
              <div class="cr-caption nerd-card-h">Activity: tokens over time</div>
              <svg viewBox="0 0 400 120" width="100%">
                <For each={dots().circles}>{(d) => <circle cx={d.cx} cy={d.cy} r={3.2} fill={d.fill} />}</For>
              </svg>
              <div class="cr-row">
                <span>Peak {formatTokens(dots().max)} tokens</span>
                <span>Span {Math.round(dots().span / 1000)} s</span>
              </div>
            </section>

            <section class="cr-card">
              <div class="cr-caption nerd-card-h">By model</div>
              <Show when={byModel().length > 0} fallback={<div class="cr-body cr-muted">No agents yet. Start a run to see which models did the work.</div>}>
                <table class="nerd-table">
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Agents</th>
                      <th>Tokens</th>
                      <th>Cost</th>
                      <th>Water</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={byModel()}>
                      {(item) => (
                        <tr>
                          <td>{item.family.charAt(0).toUpperCase() + item.family.slice(1)}</td>
                          <td>{item.agents}</td>
                          <td>{formatTokens(item.tokens)}</td>
                          <td>{formatUsd(item.cost)}</td>
                          <td>{formatMl(item.water)}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </Show>
            </section>

            <section class="cr-card">
              <div class="cr-spread nerd-card-h">
                <span class="cr-caption">Water model</span>
                <ChromeButton size="sm" icon="gear" onClick={openSettings}>
                  Edit
                </ChromeButton>
              </div>
              {row("mL per written token", () => state.constants.BASE_ML_PER_OUTPUT_TOKEN)}
              {row("mL per read token", () => state.constants.BASE_ML_PER_INPUT_TOKEN)}
              {row("mL per cached token", () => state.constants.BASE_ML_PER_CACHED_TOKEN)}
              {row("Exaggeration", () => `× ${state.constants.EXAGGERATION}`)}
              {row("Single-agent bloat", () => `× ${state.constants.COUNTERFACTUAL_BLOAT}`)}
              {row("Weekly budget", () => formatMl(state.constants.WEEKLY_BUDGET_ML))}
              <For each={Object.entries(state.constants.MODEL_WATER_WEIGHT)}>
                {([model, weight]) => row(`${model.charAt(0).toUpperCase() + model.slice(1)} weight`, () => `× ${weight}`)}
              </For>
              <div class="cr-caption nerd-card-h nerd-sources">Sources</div>
              <For each={state.constants.sources}>
                {(source) => (
                  <div class="nerd-source">
                    <div class="cr-body">
                      <strong>{source.label}</strong> <span class="cr-muted">{source.value}</span>
                    </div>
                    <Show when={source.url}>
                      {(url) => (
                        <a class="nerd-link" href={url()} target="_blank" rel="noreferrer">
                          Read the source
                        </a>
                      )}
                    </Show>
                  </div>
                )}
              </For>
            </section>
          </div>
        </ChromePanel>
      </aside>
    </>
  )
}
