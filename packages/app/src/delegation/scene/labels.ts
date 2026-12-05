// Always-visible name tags for the clouds: a pale pill with ink mono caps, matching the Nerd Mode panel.
// Plain DOM in its own overlay layer, moved with transforms each frame; the layer has no framework-managed
// children, so nothing else ever adds to or clears it.
import type { NodeStatus, Role } from "../contracts"

export type Labels = {
  set(id: string, node: { title: string; role: Role; model: string; status: NodeStatus }): void
  place(id: string, x: number, y: number, opacity: number, depth: number): void
  hide(id: string): void
  remove(id: string): void
  dispose(): void
}

const STATUS: Record<NodeStatus, string> = {
  queued: "#a3a8ad",
  thinking: "#f59f00",
  coding: "#1c7ed6",
  done: "#2f9e44",
  error: "#e03131",
}

const ROLE_TAG: Partial<Record<Role, string>> = { domain: "Domain", subdomain: "Subdomain" }

// "DELEGATOR · OPUS", "BACKEND · DOMAIN", "PARSE FRAMES · HAIKU": coordinators show their role, the rest their model.
function tagOf(role: Role, model: string) {
  const fixed = ROLE_TAG[role]
  if (fixed) return fixed
  const family = /haiku|sonnet|opus|fable/i.exec(model)
  return family ? family[0] : model
}

function styled(el: HTMLElement, style: Partial<CSSStyleDeclaration>) {
  Object.assign(el.style, style)
  return el
}

export function createLabels(layer: HTMLElement): Labels {
  const items = new Map<string, { el: HTMLElement; dot: HTMLElement; title: HTMLElement; tag: HTMLElement; key: string; shown: boolean }>()

  function create() {
    const el = styled(document.createElement("div"), {
      position: "absolute",
      left: "0",
      top: "0",
      display: "none",
      alignItems: "center",
      gap: "6px",
      padding: "3px 9px 3px 7px",
      borderRadius: "999px",
      background: "rgba(243, 243, 241, 0.94)",
      boxShadow: "0 1px 0 rgba(255,255,255,0.7) inset, 0 0 0 0.5px rgba(22,24,27,0.25), 0 4px 14px rgba(10,16,26,0.28)",
      color: "#1a1c1f",
      font: '600 10px/1.3 ui-monospace, "SF Mono", Menlo, monospace',
      letterSpacing: "0.08em",
      textTransform: "uppercase",
      whiteSpace: "nowrap",
      pointerEvents: "none",
      willChange: "transform, opacity",
    })
    const dot = styled(document.createElement("span"), { width: "6px", height: "6px", borderRadius: "50%", flex: "none" })
    const title = styled(document.createElement("span"), { maxWidth: "170px", overflow: "hidden", textOverflow: "ellipsis" })
    const tag = styled(document.createElement("span"), { color: "#6f7378", fontWeight: "500" })
    el.append(dot, title, tag)
    layer.append(el)
    return { el, dot, title, tag, key: "", shown: false }
  }

  return {
    set(id, node) {
      const item = items.get(id) ?? create()
      items.set(id, item)
      const key = `${node.title}|${node.role}|${node.model}|${node.status}`
      if (item.key === key) return
      item.key = key
      item.title.textContent = node.title
      item.tag.textContent = `· ${tagOf(node.role, node.model)}`
      item.dot.style.background = STATUS[node.status]
    },
    place(id, x, y, opacity, depth) {
      const item = items.get(id)
      if (!item) return
      if (!item.shown) {
        item.shown = true
        item.el.style.display = "flex"
      }
      item.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, 0)`
      item.el.style.opacity = opacity.toFixed(2)
      // nearer clouds stack on top
      item.el.style.zIndex = String(Math.max(1, Math.round(100000 / Math.max(1, depth))))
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
