// Always-visible name tags for the clouds: chrome-kit chips (classes from fx/chrome/chrome.css) with a still rim,
// since a dozen tags moving every frame should not each run a rim animation.
// Plain DOM in its own overlay layer, moved with transforms; the layer has no framework-managed
// children, so nothing else ever adds to or clears it.
// Every write is cached: a tag's style only changes when it moved more than half a pixel or its opacity or
// stacking changed, so a still scene writes nothing to the DOM at all. Nothing here reads layout.
import type { NodeStatus, Role } from "../contracts"

export type Labels = {
  set(id: string, node: { title: string; role: Role; model: string; status: NodeStatus }): void
  place(id: string, x: number, y: number, opacity: number, depth: number): void
  hide(id: string): void
  remove(id: string): void
  dispose(): void
}

const TONE: Record<NodeStatus, string> = { queued: "neutral", thinking: "warn", coding: "info", done: "ok", error: "danger" }

const ROLE_TAG: Partial<Record<Role, string>> = { domain: "Team lead", subdomain: "Sub-team" }

// "DELEGATOR · OPUS", "BACKEND · DOMAIN", "PARSE FRAMES · HAIKU": coordinators show their role, the rest their model.
function tagOf(role: Role, model: string) {
  const fixed = ROLE_TAG[role]

  if (fixed) return fixed
  const family = /haiku|sonnet|opus|fable/i.exec(model)

  return family ? family[0].charAt(0).toUpperCase() + family[0].slice(1).toLowerCase() : model
}

function styled(el: HTMLElement, style: Partial<CSSStyleDeclaration>) {
  Object.assign(el.style, style)

  return el
}

export function createLabels(layer: HTMLElement): Labels {
  type Item = {
    el: HTMLElement
    dot: HTMLElement
    title: HTMLElement
    tag: HTMLElement
    shown: boolean
    name: string
    role: Role | ""
    model: string
    status: NodeStatus | ""
    x: number
    y: number
    opacity: number
    z: number
  }
  const items = new Map<string, Item>()

  function create() {
    const el = styled(document.createElement("div"), {
      position: "absolute",
      left: "0",
      top: "0",
      display: "none",
      pointerEvents: "none",
      willChange: "transform, opacity",
    })

    el.className = "cr cr--still cr-chip ds-cloudtag"
    const dot = document.createElement("span")
    dot.className = "cr-dot"
    const title = styled(document.createElement("span"), { maxWidth: "170px", overflow: "hidden", textOverflow: "ellipsis", color: "var(--cr-ink)" })
    const tag = styled(document.createElement("span"), { color: "var(--cr-ink-3)", fontWeight: "500" })
    el.append(dot, title, tag)
    layer.append(el)

    const item: Item = { el, dot, title, tag, shown: false, name: "", role: "", model: "", status: "", x: -1e6, y: -1e6, opacity: -1, z: -1 }

    return item
  }

  return {
    set(id, node) {
      const item = items.get(id) ?? create()
      items.set(id, item)

      if (item.name !== node.title) {
        item.name = node.title
        item.title.textContent = node.title
      }

      if (item.role !== node.role || item.model !== node.model) {
        item.role = node.role
        item.model = node.model
        item.tag.textContent = `· ${tagOf(node.role, node.model)}`
      }

      if (item.status === node.status) return
      item.status = node.status
      item.dot.dataset.tone = TONE[node.status]
    },
    place(id, x, y, opacity, depth) {
      const item = items.get(id)

      if (!item) return

      if (!item.shown) {
        item.shown = true
        item.el.style.display = "inline-flex"
      }

      if (Math.abs(x - item.x) > 0.5 || Math.abs(y - item.y) > 0.5) {
        item.x = x
        item.y = y
        item.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, 0)`
      }

      const alpha = Math.round(opacity * 50) / 50

      if (alpha !== item.opacity) {
        item.opacity = alpha
        item.el.style.opacity = String(alpha)
      }

      // nearer clouds stack on top
      const z = Math.max(1, Math.round(100000 / Math.max(1, depth)))

      if (z === item.z) return
      item.z = z
      item.el.style.zIndex = String(z)
    },
    hide(id) {
      const item = items.get(id)

      if (!item?.shown) return
      item.shown = false
      item.el.style.display = "none"
    },
    remove(id) {
      items.get(id)?.el.remove()
      items.delete(id)
    },
    dispose() {
      items.forEach((item) => item.el.remove())
      items.clear()
    },
  }
}
