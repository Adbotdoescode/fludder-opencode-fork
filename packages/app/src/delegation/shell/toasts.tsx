import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { useDelegationStore, runError } from "./store"
import "./toasts.css"

const STEP_ML = 150000
const THRESHOLDS = [500, 1000, 2000, 5000, 10000, 20000, 32500, 65000, 150000, 300000]
const RATE_LIMIT_MS = 20000
const WATER_TOAST_MS = 6000
const ERROR_TOAST_MS = 8000

type ToastData = { kind: "water" | "error"; icon?: string; title: string; body: string }

export function Toasts() {
  const { state } = useDelegationStore()
  const [toast, setToast] = createSignal<ToastData | null>(null)
  let highestCrossed = 0
  let pending = false
  let lastShownAt = 0
  let hideTimer: ReturnType<typeof setTimeout> | undefined

  const show = (next: ToastData, ms: number) => {
    clearTimeout(hideTimer)
    setToast(next)
    hideTimer = setTimeout(() => setToast(null), ms)
  }

  createEffect(
    on(
      () => state.runId,
      () => {
        highestCrossed = 0
        pending = false
      },
      { defer: true },
    ),
  )

  createEffect(() => {
    const t = thresholdAt(state.water.totalMl)
    if (t <= highestCrossed) return
    highestCrossed = t
    pending = true
  })

  createEffect(
    on(
      runError,
      (err) => {
        if (!err) return
        show({ kind: "error", title: "ENGINE OFFLINE", body: err }, ERROR_TOAST_MS)
      },
      { defer: true },
    ),
  )

  const timer = setInterval(() => {
    if (!pending) return
    if (Date.now() - lastShownAt < RATE_LIMIT_MS) return
    pending = false
    lastShownAt = Date.now()
    const v = state.water.totalMl
    const tier = tierFor(highestCrossed)
    show({ kind: "water", icon: tier.icon, title: tier.title, body: message(v) }, WATER_TOAST_MS)
  }, 1000)

  onCleanup(() => {
    clearInterval(timer)
    clearTimeout(hideTimer)
  })

  return (
    <Show when={toast()} keyed>
      {(t) => (
        <div
          class="ds-toast"
          classList={{ "ds-toast--error": t.kind === "error" }}
          role="status"
          onClick={() => setToast(null)}
        >
          <div class="ds-toast-title">
            {t.icon ? `${t.icon} ` : ""}
            {t.title}
            <span class="ds-toast-cursor">▮</span>
          </div>
          <div class="ds-toast-body">{t.body}</div>
        </div>
      )}
    </Show>
  )
}

function thresholdAt(v: number) {
  if (v >= THRESHOLDS[THRESHOLDS.length - 1]) return Math.floor(v / STEP_ML) * STEP_ML
  return THRESHOLDS.filter((t) => t <= v).at(-1) ?? 0
}

function tierFor(t: number) {
  if (t < 32500) return { title: "WATER ALERT", icon: "💧" }
  if (t < 150000) return { title: "SPLASH ZONE", icon: "🚿" }
  return { title: "FLOOD WARNING", icon: "🛁" }
}

function message(v: number) {
  if (v < 32500) return `That run just used ${(v / 500).toFixed(1)} water bottles (${(v / 1000).toFixed(1)} L)`
  if (v < 150000) return `Equivalent to a ${Math.max(1, Math.round((v / 65000) * 10))}-minute shower`
  return `That's ${(v / 150000).toFixed(1)} bathtubs of water`
}
