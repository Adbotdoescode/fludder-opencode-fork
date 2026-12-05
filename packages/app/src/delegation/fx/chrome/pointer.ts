// One pointer listener for every chrome rim on the page. On each pointer move (at most once a frame) it finds the
// .cr elements near the pointer and writes four CSS variables on them; chrome.css turns those into a glint that
// follows the pointer and a small turn of the reflections. Elements far from the pointer are left untouched.

const RANGE = 240

const KEY = "__floodFillChromePointer"

type Lit = { el: HTMLElement; x: number; y: number; near: number; shift: number }

export function startChromePointer() {
  if (typeof window === "undefined") return
  const flags = window as unknown as Record<string, boolean>

  if (flags[KEY]) return
  flags[KEY] = true

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)")
  const lit = new Set<HTMLElement>()
  const pointer = { x: -9999, y: -9999, queued: false }

  const flush = () => {
    pointer.queued = false

    if (reduced.matches) return
    // read every rect first, then write, so the browser recalculates style once
    const next: Lit[] = []
    document.querySelectorAll<HTMLElement>(".cr").forEach((el) => {
      const rect = el.getBoundingClientRect()

      if (rect.width === 0) return
      const dx = Math.max(rect.left - pointer.x, 0, pointer.x - rect.right)
      const dy = Math.max(rect.top - pointer.y, 0, pointer.y - rect.bottom)
      const near = Math.max(0, 1 - Math.hypot(dx, dy) / RANGE)

      if (near <= 0) return
      next.push({
        el,
        x: pointer.x - rect.left,
        y: pointer.y - rect.top,
        near,
        shift: ((pointer.x - rect.left) / rect.width - 0.5) * 70 + ((pointer.y - rect.top) / rect.height - 0.5) * 24,
      })
    })
    const keep = new Set(next.map((item) => item.el))
    lit.forEach((el) => {
      if (keep.has(el)) return
      lit.delete(el)
      el.style.setProperty("--cr-near", "0")
    })
    next.forEach((item) => {
      lit.add(item.el)
      item.el.style.setProperty("--cr-px", `${item.x.toFixed(1)}px`)
      item.el.style.setProperty("--cr-py", `${item.y.toFixed(1)}px`)
      item.el.style.setProperty("--cr-near", item.near.toFixed(3))
      item.el.style.setProperty("--cr-shift", `${item.shift.toFixed(1)}deg`)
    })
  }

  window.addEventListener(
    "pointermove",
    (event) => {
      pointer.x = event.clientX
      pointer.y = event.clientY

      if (pointer.queued) return
      pointer.queued = true
      requestAnimationFrame(flush)
    },
    { passive: true },
  )
}
