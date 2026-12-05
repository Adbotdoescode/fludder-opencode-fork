import "./stats.css"
import { For, Show, createEffect, createMemo, on } from "solid-js"
import { createStore } from "solid-js/store"
import { ChromeIconButton, ChromePanel, ChromeTab, ChromeTooltip } from "../fx/chrome"
import { ENGINE_URL, type Stats } from "../contracts"
import { closePanel, togglePanel, ui } from "./ui"
import { formatMl, formatTokens, formatUsd, relatable, useDelegation } from "./store"

const UNREACHABLE = "All-time numbers are not available: the engine is not reachable."

/** Share of `max` that `value` fills, never below a visible sliver when there is anything to show. */
function barWidth(value: number, max: number) {
  if (value <= 0 || max <= 0) return 0

  return Math.min(100, Math.max(2, (100 * value) / max))
}

export function StatsTab() {
  const state = useDelegation()
  const [all, setAll] = createStore<{ stats: Stats | null; error: string | null }>({ stats: null, error: null })

  const totalMl = () => state.water?.totalMl ?? 0
  const bigMl = () => state.water?.counterfactualMl ?? 0
  const savedMl = () => state.water?.savedMl ?? 0
  const costUsd = () => state.water?.costUsd ?? 0
  const bigCostUsd = () => state.water?.counterfactualCostUsd ?? 0
  const peakMl = () => Math.max(totalMl(), bigMl())
  // Sustainable quota: the most water (in token terms) a day of agent use should cost before it stops being sustainable.
  const quotaMl = () => state.water?.weeklyBudgetMl ?? all.stats?.weeklyBudgetMl ?? 250000
  const todayMl = () => (state.water ? (state.water.todayMl ?? state.water.totalMl) : (all.stats?.weekMl ?? 0))
  const quotaPct = () => (100 * todayMl()) / Math.max(1, quotaMl())

  const runTokens = createMemo(() =>
    Object.values(state.nodes).reduce((sum, n) => sum + n.inputTokens + n.outputTokens + n.cacheReadTokens + n.cacheWriteTokens, 0),
  )

  function loadStats() {
    return fetch(`${ENGINE_URL}/stats`)
      .then((r) => (r.ok ? (r.json() as Promise<Stats>) : null))
      .then((stats) => setAll({ stats, error: stats ? null : UNREACHABLE }))
      .catch(() => setAll({ stats: null, error: UNREACHABLE }))
  }

  createEffect(() => {
    if (ui.panel === "stats") void loadStats()
  })
  createEffect(
    on(
      () => state.run?.done,
      (done) => {
        if (done) void loadStats()
      },
      { defer: true },
    ),
  )

  return (
    <>
      <ChromeTab side="left" top="38vh" label="Stats" icon="drop" active={ui.panel === "stats"} onClick={() => togglePanel("stats")} />
      <aside class="stats-wrap" data-open={ui.panel === "stats" ? "true" : "false"}>
        <ChromePanel lift flush class="stats-panel">
          <div class="cr-spread stats-head">
            <h2 class="cr-title">Water and cost</h2>
            <ChromeIconButton icon="close" label="Close" plain onClick={() => closePanel()} />
          </div>
          <div class="cr-scroll stats-body">
            <section class="cr-stack">
              <div class="cr-spread cr-caption">
                <span>Sustainable quota · today</span>
                <span>{`${Math.round(quotaPct())}%`}</span>
              </div>
              <div class="quota-tank" classList={{ "quota-tank--warn": quotaPct() >= 80, "quota-tank--over": quotaPct() >= 100 }}>
                <div class="quota-water" style={{ height: `${Math.min(100, quotaPct())}%` }}>
                  <div class="quota-wave" />
                </div>
                <div class="quota-mark" title="80%: time to reconsider" />
                <div class="quota-readout">
                  <div class="cr-display">{formatMl(todayMl())}</div>
                  <div class="cr-caption">{`of ${formatMl(quotaMl())} today`}</div>
                </div>
              </div>
              <div class="cr-caption cr-muted">
                The most water a day of agent work should use before it becomes unsustainable. It resets at midnight.
              </div>
            </section>
            <section class="cr-stack">
              <div class="cr-caption">This run</div>
              <Show
                when={state.run}
                fallback={
                  <div class="cr-well">
                    <div class="cr-body cr-muted">Start a run and its water, cost and tokens show up here as it works.</div>
                  </div>
                }
              >
                <div>
                  <div class="cr-display">{formatMl(totalMl())}</div>
                  <div class="cr-caption">of water used · {relatable(totalMl())}</div>
                </div>
                <div class="stats-bars">
                  <div class="stats-bar">
                    <div class="cr-spread cr-caption">
                      <span>This run</span>
                      <span>{formatMl(totalMl())}</span>
                    </div>
                    <div class="stats-track">
                      <div class="stats-fill stats-fill--run" style={{ width: `${barWidth(totalMl(), peakMl())}%` }} />
                    </div>
                  </div>
                  <div class="stats-bar">
                    <div class="cr-spread cr-caption">
                      <span>One big model</span>
                      <span>{formatMl(bigMl())}</span>
                    </div>
                    <div class="stats-track">
                      <div class="stats-fill stats-fill--big" style={{ width: `${barWidth(bigMl(), peakMl())}%` }} />
                    </div>
                  </div>
                </div>
                <div>
                  <div class="cr-row">
                    <span class="stats-label">
                      Water saved
                      <ChromeTooltip label="How water saved is worked out" width={380}>
                        <div class="stats-tip">
                          <div class="cr-title">How we work out water saved</div>
                          <p>
                            Every time an AI model reads or writes text, a data centre uses water to keep its computers cool. Text is counted in tokens: one token is
                            about three quarters of a word.
                          </p>
                          <p>Water used = tokens × millilitres per token × a weight for the size of the model.</p>
                          <div>
                            <div class="cr-row">
                              <span>Each token written</span>
                              <span>{`${state.constants.BASE_ML_PER_OUTPUT_TOKEN} mL`}</span>
                            </div>
                            <div class="cr-row">
                              <span>Each token read</span>
                              <span>{`${state.constants.BASE_ML_PER_INPUT_TOKEN} mL`}</span>
                            </div>
                            <div class="cr-row">
                              <span>Each token re-read from memory</span>
                              <span>{`${state.constants.BASE_ML_PER_CACHED_TOKEN} mL`}</span>
                            </div>
                          </div>
                          <p>Bigger models use more water per token. Weights:</p>
                          <div>
                            <For each={Object.entries(state.constants.MODEL_WATER_WEIGHT)}>
                              {([name, weight]) => (
                                <div class="cr-row">
                                  <span>{name.charAt(0).toUpperCase() + name.slice(1)}</span>
                                  <span>{`× ${weight}`}</span>
                                </div>
                              )}
                            </For>
                          </div>
                          <p>{`We then multiply everything by ${state.constants.EXAGGERATION} so the number errs on the high side.`}</p>
                          <p>Agentic Fractaling splits the job: a big model plans, small models write the code. Water saved = what one big model would have used, minus what this run really used.</p>
                          <p>
                            {`To estimate the one-big-model figure we take exactly the same tokens, count them all as if Opus (the big model) on high effort had produced them, and add ${Math.round((state.constants.COUNTERFACTUAL_BLOAT - 1) * 100)}% (×${state.constants.COUNTERFACTUAL_BLOAT}), because a single model doing everything has to keep the whole project in mind and re-reads far more.`}
                          </p>
                          <p>These are estimates and deliberately high. Sources:</p>
                          <For each={state.constants.sources}>
                            {(source) => (
                              <p>
                                <span class="stats-source-label">{source.label}</span>{" "}
                                <span class="cr-muted">{source.value}</span>
                                <Show when={source.url}>
                                  {(url) => (
                                    <>
                                      {" "}
                                      <a class="stats-link" href={url()} target="_blank" rel="noreferrer">
                                        Read the source
                                      </a>
                                    </>
                                  )}
                                </Show>
                              </p>
                            )}
                          </For>
                          <div class="cr-caption">You can change these numbers in Settings.</div>
                        </div>
                      </ChromeTooltip>
                    </span>
                    <span>{`${formatMl(savedMl())}${bigMl() > 0 ? ` (${Math.round((100 * savedMl()) / bigMl())}% less)` : ""}`}</span>
                  </div>
                  <div class="cr-row">
                    <span>Cost</span>
                    <span>{formatUsd(costUsd())}</span>
                  </div>
                  <div class="cr-row">
                    <span>One big model would cost</span>
                    <span>{formatUsd(bigCostUsd())}</span>
                  </div>
                  <div class="cr-row">
                    <span>Tokens</span>
                    <span>{formatTokens(runTokens())}</span>
                  </div>
                  <div class="cr-row">
                    <span>Agents</span>
                    <span>{state.order.length}</span>
                  </div>
                  <Show when={state.estimate}>
                    {(estimate) => (
                      <div class="cr-row">
                        <span>Predicted before the run</span>
                        <span>{formatMl(estimate().data.expectedWaterMl)}</span>
                      </div>
                    )}
                  </Show>
                </div>
              </Show>
            </section>

            <section class="cr-stack">
              <div class="cr-caption">All time</div>
              <Show
                when={all.stats}
                fallback={
                  <Show when={all.error} fallback={<div class="cr-caption">Loading…</div>}>
                    <div class="cr-well">
                      <div class="cr-body cr-muted">{all.error}</div>
                    </div>
                  </Show>
                }
              >
                {(stats) => (
                  <>
                    <div class="cr-caption">
                      {stats().allTime.runs === 0
                        ? "No finished runs yet"
                        : `${stats().allTime.runs} ${stats().allTime.runs === 1 ? "run" : "runs"} · ${stats().allTime.liveRuns} live, ${stats().allTime.replayRuns} demo`}
                    </div>
                    <div>
                      <div class="cr-row">
                        <span>Water used</span>
                        <span>{formatMl(stats().allTime.totalMl)}</span>
                      </div>
                      <div class="cr-row">
                        <span>Water saved</span>
                        <span>{formatMl(stats().allTime.savedMl)}</span>
                      </div>
                      <div class="cr-row">
                        <span>Cost</span>
                        <span>{formatUsd(stats().allTime.costUsd)}</span>
                      </div>
                      <div class="cr-row">
                        <span>Tokens</span>
                        <span>{formatTokens(stats().allTime.tokens)}</span>
                      </div>
                    </div>
                    <div class="stats-bar">
                      <div class="cr-spread cr-caption">
                        <span>Today</span>
                        <span>{`${formatMl(stats().weekMl)} of ${formatMl(stats().weeklyBudgetMl)}`}</span>
                      </div>
                      <div class="stats-track">
                        <div
                          class="stats-fill stats-fill--week"
                          classList={{ "stats-fill--over": stats().weeklyBudgetMl > 0 && (100 * stats().weekMl) / stats().weeklyBudgetMl > 75 }}
                          style={{ width: `${barWidth(stats().weekMl, stats().weeklyBudgetMl)}%` }}
                        />
                      </div>
                    </div>
                  </>
                )}
              </Show>
            </section>
          </div>
        </ChromePanel>
      </aside>
    </>
  )
}
