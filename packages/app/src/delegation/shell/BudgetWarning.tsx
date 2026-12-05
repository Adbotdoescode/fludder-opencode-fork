import { createEffect, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { ChromeButton, ChromePanel } from "../fx/chrome"
import { formatMl, runActive, stopAll, useDelegation } from "./store"
import "./budget-warning.css"

export const BUDGET_WARN_RATIO = 0.8
export const BUDGET_DISMISS_MS = 10 * 60 * 1000

export function BudgetWarning() {
  const state = useDelegation()
  const [dismissed, setDismissed] = createStore<{ until: number; level: "near" | "over" | null }>({ until: 0, level: null })
  let timer: ReturnType<typeof setTimeout> | undefined

  const used = () => state.water?.todayMl ?? state.water?.totalMl ?? 0
  const budget = () => state.water?.weeklyBudgetMl ?? 0
  const ratio = () => used() / Math.max(1, budget())
  const level = (): "none" | "near" | "over" => (ratio() >= 1 ? "over" : ratio() >= BUDGET_WARN_RATIO ? "near" : "none")
  const strength = () => Math.min(1, Math.max(0, (ratio() - BUDGET_WARN_RATIO) / 0.2))
  // a dismissal made at "over" covers "near" too; one made at "near" does not cover "over"
  const hidden = () => Date.now() < dismissed.until && (dismissed.level === "over" || dismissed.level === level())

  const dismiss = () => {
    clearTimeout(timer)
    setDismissed({ until: Date.now() + BUDGET_DISMISS_MS, level: level() === "over" ? "over" : "near" })
    timer = setTimeout(() => setDismissed({ until: 0, level: null }), BUDGET_DISMISS_MS)
  }

  // Date.now() is not reactive, so the timer above is what brings the banner back on its own
  createEffect(() => {
    if (level() !== "none") return
    clearTimeout(timer)
    setDismissed({ until: 0, level: null })
  })

  onCleanup(() => clearTimeout(timer))

  return (
    <>
      <Show when={level() !== "none"}>
        <div class="bw-vignette" aria-hidden="true" data-level={level()} style={{ "--bw-strength": String(strength()) }} />
      </Show>
      <Show when={level() !== "none" && !hidden()}>
        <ChromePanel lift glass class="bw-banner" role="alert" data-level={level()}>
          <div class="cr-stack">
            <div class="cr-inline">
              <Show when={level() === "near"}>
                <span class="cr-dot" data-tone="danger" data-pulse="true" />
              </Show>
              <div class="cr-title">{level() === "over" ? "Over today's budget" : "Close to today's water budget"}</div>
            </div>
            <div class="cr-body">
              You're {level() === "over" ? "over" : "close to"} today's sustainable water budget ({formatMl(used())} of {formatMl(budget())}). Consider
              stopping or narrowing this run.
            </div>
            <div class="bw-actions">
              <Show when={runActive()}>
                <ChromeButton variant="danger" size="sm" icon="stop" onClick={() => void stopAll()}>
                  Stop all
                </ChromeButton>
              </Show>
              <ChromeButton size="sm" onClick={dismiss}>
                Dismiss for now
              </ChromeButton>
            </div>
          </div>
        </ChromePanel>
      </Show>
    </>
  )
}
