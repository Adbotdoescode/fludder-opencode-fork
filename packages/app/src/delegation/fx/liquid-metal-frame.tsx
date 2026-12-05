// Domain D — chrome-rimmed composer frame. Pure CSS + SVG, no three.js.
import { onCleanup, onMount } from "solid-js"
import type { LiquidMetalFrameProps } from "../contracts"
import "./liquid-metal-frame.css"

// A highlight is a dash on the rim outline. Positions and lengths are percentages of the perimeter. Each group
// is a white core with colour fringes trailing either side, which is what makes the chrome read as iridescent.
type Part = { group: number; offset: number; length: number; color: string; opacity: number }
const GROUPS = [
  { speed: 3.2, phase: 8, parallax: 7 },
  { speed: -2.1, phase: 47, parallax: -5 },
  { speed: 1.3, phase: 74, parallax: 9 },
  // Group 3 does not drift: it sits on the part of the rim nearest the pointer.
  { speed: 0, phase: 0, parallax: 0 },
]
const POINTER_GROUP = 3
const PARTS: Part[] = [
  { group: 0, offset: 0, length: 16, color: "#9fe8ff", opacity: 0.55 },
  { group: 0, offset: 5, length: 7, color: "#b8a4ff", opacity: 0.7 },
  { group: 0, offset: 9, length: 5, color: "#ffb3de", opacity: 0.55 },
  { group: 0, offset: 0, length: 5, color: "#ffffff", opacity: 1 },
  { group: 1, offset: 0, length: 12, color: "#fff0b8", opacity: 0.55 },
  { group: 1, offset: -4.5, length: 6, color: "#a8ffd9", opacity: 0.6 },
  { group: 1, offset: -8, length: 5, color: "#8fd0ff", opacity: 0.5 },
  { group: 1, offset: 0, length: 3.5, color: "#ffffff", opacity: 0.95 },
  { group: 2, offset: 1.6, length: 4, color: "#c9b8ff", opacity: 0.5 },
  { group: 2, offset: 0, length: 2, color: "#ffffff", opacity: 1 },
  { group: 3, offset: 3.5, length: 6, color: "#9fe8ff", opacity: 0.7 },
  { group: 3, offset: -3.5, length: 6, color: "#ffc4e6", opacity: 0.7 },
  { group: 3, offset: 0, length: 8, color: "#ffffff", opacity: 1 },
]

const wrap = (value: number) => ((value % 100) + 100) % 100

export function LiquidMetalFrame(props: LiquidMetalFrameProps & { onPlus?: () => void }) {
  let root: HTMLDivElement | undefined
  const marks: { el: SVGRectElement; part: Part }[] = []

  const strokes = () =>
    PARTS.map((part) => (
      <rect
        ref={(el) => marks.push({ el, part })}
        x="1.5"
        y="1.5"
        rx="26.5"
        pathLength="100"
        stroke={part.color}
        stroke-width="3"
        stroke-dasharray={`${part.length} ${100 - part.length}`}
      />
    ))

  onMount(() => {
    const el = root
    if (!el) return
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const pointer = { x: 0, y: 0, seen: false }
    const eased = { along: 50, near: 0, shift: 0, x: 50, y: 0 }
    const clock = { t: 0, last: performance.now(), frame: 0 }
    const onMove = (event: PointerEvent) => {
      pointer.x = event.clientX
      pointer.y = event.clientY
      pointer.seen = true
    }
    window.addEventListener("pointermove", onMove, { passive: true })

    const tick = (now: number) => {
      clock.frame = requestAnimationFrame(tick)
      const dt = Math.min(0.05, (now - clock.last) / 1000)
      clock.last = now
      const intensity = Math.max(0, props.intensity ?? 0.7)
      clock.t += dt * (reduced ? 0.1 : 0.55 + intensity * 0.65)
      const t = clock.t

      const rect = el.getBoundingClientRect()
      const w = Math.max(1, rect.width)
      const h = Math.max(1, rect.height)
      const lx = pointer.x - rect.left
      const ly = pointer.y - rect.top
      // Nearest point on the frame's outline to the pointer, and where that sits along the perimeter.
      const cx = Math.min(w, Math.max(0, lx))
      const cy = Math.min(h, Math.max(0, ly))
      const inside = lx > 0 && lx < w && ly > 0 && ly < h
      const edges = [cy, w - cx, h - cy, cx]
      const edge = inside ? edges.indexOf(Math.min(...edges)) : -1
      const bx = edge === 1 ? w : edge === 3 ? 0 : cx
      const by = edge === 0 ? 0 : edge === 2 ? h : cy
      const along =
        by <= 0 ? bx : bx >= w ? w + by : by >= h ? w + h + (w - bx) : 2 * w + h + (h - by)
      const target = wrap(((along - 28) / (2 * w + 2 * h)) * 100)
      const distance = Math.hypot(lx - bx, ly - by)
      const near = pointer.seen ? 1 / (1 + (distance / 240) ** 2) : 0

      const k = 1 - Math.exp(-dt * 7)
      eased.along = wrap(eased.along + (((target - eased.along + 150) % 100) - 50) * k)
      eased.near += (near - eased.near) * k
      eased.shift += ((pointer.seen ? Math.max(-1.5, Math.min(1.5, lx / w - 0.5)) : 0) - eased.shift) * k
      eased.x += ((bx / w) * 100 - eased.x) * k
      eased.y += ((by / h) * 100 - eased.y) * k

      el.style.setProperty("--lmf-a", (t * 22 + eased.shift * 40).toFixed(2))
      el.style.setProperty("--lmf-b", (104 + Math.sin(t * 0.45) * 13 + eased.shift * 16).toFixed(2))
      el.style.setProperty("--lmf-x", `${eased.x.toFixed(2)}%`)
      el.style.setProperty("--lmf-y", `${eased.y.toFixed(2)}%`)
      el.style.setProperty("--lmf-p", (eased.near * Math.min(1, 0.3 + intensity)).toFixed(3))

      for (const mark of marks) {
        const group = GROUPS[mark.part.group]
        const follows = mark.part.group === POINTER_GROUP
        // The uneven sine terms make the highlights surge and stall like light off moving water.
        const centre = follows
          ? eased.along
          : group.phase +
            group.speed * t +
            Math.sin(t * 0.5 + group.phase) * 2.6 +
            Math.sin(t * 1.3 + group.phase * 0.7) * 0.9 +
            eased.shift * group.parallax
        const shimmer = follows ? eased.near : 0.72 + 0.28 * Math.sin(t * 1.4 + group.phase + mark.part.offset)
        mark.el.style.strokeDashoffset = (-wrap(centre + mark.part.offset - mark.part.length / 2)).toFixed(3)
        mark.el.style.strokeOpacity = (mark.part.opacity * shimmer).toFixed(3)
      }
    }
    clock.frame = requestAnimationFrame(tick)

    onCleanup(() => {
      cancelAnimationFrame(clock.frame)
      window.removeEventListener("pointermove", onMove)
    })
  })

  return (
    <div ref={root} class="lmf" style={{ "--lmf-i": String(Math.max(0, Math.min(1.5, props.intensity ?? 0.7))) }}>
      <div class="lmf-grid" aria-hidden="true" />
      <svg class="lmf-shine lmf-shine-glow" aria-hidden="true">
        {strokes()}
      </svg>
      <div class="lmf-rim">
        <div class="lmf-body">
          <button type="button" class="lmf-plus" aria-label="Add" onClick={() => props.onPlus?.()}>
            <span class="lmf-plus-face">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 2.5v11M2.5 8h11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
              </svg>
            </span>
          </button>
          <div class="lmf-content">{props.children}</div>
        </div>
      </div>
      <svg class="lmf-shine" aria-hidden="true">
        {strokes()}
      </svg>
    </div>
  )
}
