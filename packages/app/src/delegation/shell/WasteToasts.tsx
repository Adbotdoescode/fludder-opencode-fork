import { createEffect, createSignal, For, onCleanup } from "solid-js"
import { formatMl, useDelegation } from "./store"
import { ChromeIcon } from "../fx/chrome"

const THRESHOLDS = [500, 1000, 2000, 4000, 8000, 15000, 30000, 65000, 100000, 150000, 250000]

const WASTE_INTERVAL_MS = 20000

const TOAST_LIFETIME_MS = 6500

const BOTTLE_ML = 500

const SHOWER_ML_PER_MINUTE = 8125

function wasteToast(ml: number): { text: string; tone: "waste" } {
  if (ml < 65000) {
    const bottles = Math.round(ml / BOTTLE_ML)
    const noun = bottles === 1 ? "water bottle" : "water bottles"

    return { text: `That run just used ${bottles} ${noun} (${formatMl(ml)})`, tone: "waste" }
  }

  if (ml === 150000) return { text: `That's a full bathtub (${formatMl(ml)}) of cooling water`, tone: "waste" }

  if (ml === 250000) return { text: `Today's water budget gone: ${formatMl(ml)}`, tone: "waste" }

  return {
    text: `Equivalent to ${[8, 11, 18].includes(Math.round(ml / SHOWER_ML_PER_MINUTE)) ? "an" : "a"} ${Math.round(ml / SHOWER_ML_PER_MINUTE)}-minute shower (${formatMl(ml)})`,
    tone: "waste",
  }
}

export function WasteToasts() {
  const state = useDelegation()
  const [toasts, setToasts] = createSignal<{ id: number; text: string; tone: "waste" | "saved" }[]>([])

  let nextID = 0
  let passed = -1
  let lastShown = 0
  let pending: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let savedRunID: string | undefined

  function show(toast: { text: string; tone: "waste" | "saved" }) {
    const id = nextID++
    setToasts((prev) => [...prev, { id, ...toast }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), TOAST_LIFETIME_MS)
  }

  function flush() {
    if (pending === undefined) return
    const wait = WASTE_INTERVAL_MS - (Date.now() - lastShown)

    if (wait > 0) {
      if (timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined
          flush()
        }, wait)
      }

      return
    }

    show(wasteToast(pending))
    pending = undefined
    lastShown = Date.now()
  }

  createEffect(() => {
    const total = state.water?.totalMl

    if (total === undefined) return
    const crossed = THRESHOLDS.flatMap((t, i) => (t <= total && i > passed ? [i] : []))
    const top = crossed.at(-1)

    if (top === undefined) return
    passed = top

    // water a run used before the app was showing it (a finished run opened from Home, or the replayed start
    // of one still going) is old news: remember the mark as passed, but only announce what is used while watching
    if (THRESHOLDS[top] <= state.seenFromMl) return
    pending = THRESHOLDS[top]
    flush()
  })

  createEffect(() => {
    const run = state.run
    const water = state.water

    if (!run?.done || !water || water.savedMl <= 0) return

    // a run that used nothing while it was on screen was already finished when it was opened
    if (state.seenFromMl > 0 && water.totalMl <= state.seenFromMl) return

    if (savedRunID === run.runId) return
    savedRunID = run.runId
    show({
      text: `Agentic Fractaling saved ${formatMl(water.savedMl)} vs one big model doing it all`,
      tone: "saved",
    })
  })

  createEffect(() => {
    if (state.phase !== "idle") return
    setToasts([])
    passed = -1
    pending = undefined

    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  })

  onCleanup(() => {
    if (timer !== undefined) clearTimeout(timer)
  })

  return (
    <div class="dst-stack">
      <For each={toasts()}>
        {(t) => (
          <div class="cr cr--lift dst-toast" data-tone={t.tone}>
            <span class="dst-icon">
              <ChromeIcon name={t.tone === "saved" ? "check" : "drop"} size={14} />
            </span>
            <span>{t.text}</span>
          </div>
        )}
      </For>
    </div>
  )
}
