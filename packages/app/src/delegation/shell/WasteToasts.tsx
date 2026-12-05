import { createEffect, createSignal, For, onCleanup } from "solid-js"
import { formatMl, useDelegation } from "./store"
import "./toasts.css"

const THRESHOLDS = [500, 1000, 2000, 4000, 8000, 15000, 30000, 65000, 100000, 150000, 250000, 400000]
const WASTE_INTERVAL_MS = 20000
const TOAST_LIFETIME_MS = 6500
const BOTTLE_ML = 500
const SHOWER_ML_PER_MINUTE = 8125

function wasteToast(ml: number): { icon: string; text: string; tone: "waste" } {
  if (ml < 65000) {
    const bottles = Math.round(ml / BOTTLE_ML)
    const noun = bottles === 1 ? "water bottle" : "water bottles"
    return { icon: "💧", text: `That run just used ${bottles} ${noun} (${formatMl(ml)})`, tone: "waste" }
  }
  if (ml === 150000) return { icon: "🛁", text: `That's a full bathtub (${formatMl(ml)}) of cooling water`, tone: "waste" }
  if (ml === 400000) return { icon: "🌊", text: `Weekly water budget gone: ${formatMl(ml)}`, tone: "waste" }
  return {
    icon: "🚿",
    text: `Equivalent to ${[8, 11, 18].includes(Math.round(ml / SHOWER_ML_PER_MINUTE)) ? "an" : "a"} ${Math.round(ml / SHOWER_ML_PER_MINUTE)}-minute shower (${formatMl(ml)})`,
    tone: "waste",
  }
}

export function WasteToasts() {
  const state = useDelegation()
  const [toasts, setToasts] = createSignal<{ id: number; icon: string; text: string; tone: "waste" | "saved" }[]>([])

  let nextID = 0
  let passed = -1
  let lastShown = 0
  let pending: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let savedRunID: string | undefined

  function show(toast: { icon: string; text: string; tone: "waste" | "saved" }) {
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
    pending = THRESHOLDS[top]
    flush()
  })

  createEffect(() => {
    const run = state.run
    const water = state.water
    if (!run?.done || !water || water.savedMl <= 0) return
    if (savedRunID === run.runId) return
    savedRunID = run.runId
    show({
      icon: "🌱",
      text: `Delegating saved ${formatMl(water.savedMl)} vs one big model doing it all`,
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
          <div class="dst-toast" classList={{ "dst-toast--saved": t.tone === "saved" }}>
            <span class="dst-icon">{t.icon}</span>
            <span>{t.text}</span>
          </div>
        )}
      </For>
    </div>
  )
}
