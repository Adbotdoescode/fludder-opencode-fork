import { Show } from "solid-js"
import type { NodeStatus, Role } from "../contracts"
import type { SceneNode } from "./types"

const ROLE_COLORS: Record<Role, string> = {
  delegator: "#3b5bdb",
  domain: "#2f9e44",
  subdomain: "#0c8599",
  worker: "#868e96",
  escalation: "#c92a2a",
}

const STATUS_COLORS: Record<NodeStatus, string> = {
  queued: "#adb5bd",
  thinking: "#f59f00",
  coding: "#1c7ed6",
  done: "#2f9e44",
  error: "#e03131",
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })

export function HoverCard(props: { node: SceneNode; x: number; y: number; pinned: boolean; onClose: () => void }) {
  return (
    <div
      style={{
        position: "absolute",
        left: `${props.x}px`,
        top: `${props.y}px`,
        transform: "translate(-50%, calc(-100% - 18px))",
        "pointer-events": props.pinned ? "auto" : "none",
        "z-index": 10,
        width: "260px",
        padding: "12px 14px",
        "border-radius": "14px",
        background: "rgba(255,255,255,0.82)",
        "backdrop-filter": "blur(10px)",
        "box-shadow": "0 8px 30px rgba(20,30,40,0.18)",
        color: "#1d2731",
        "font-size": "12px",
        "line-height": 1.4,
      }}
    >
      <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center" }}>
        <span
          style={{
            "text-transform": "uppercase",
            "font-size": "10px",
            "letter-spacing": "0.08em",
            padding: "2px 8px",
            "border-radius": "999px",
            color: "#fff",
            background: ROLE_COLORS[props.node.role],
          }}
        >
          {props.node.role}
        </span>
        <div style={{ display: "flex", "align-items": "center", gap: "8px" }}>
          <span style={{ display: "flex", "align-items": "center", gap: "5px" }}>
            <span
              style={{
                display: "inline-block",
                width: "8px",
                height: "8px",
                "border-radius": "50%",
                background: STATUS_COLORS[props.node.status],
              }}
            />
            {props.node.status}
          </span>
          <Show when={props.pinned}>
            <button
              type="button"
              onClick={() => props.onClose()}
              style={{ border: "none", background: "transparent", cursor: "pointer", "font-size": "16px", padding: "0", color: "inherit" }}
            >
              ×
            </button>
          </Show>
        </div>
      </div>
      <div style={{ "font-size": "14px", "font-weight": 600, "margin-top": "8px" }}>{props.node.title}</div>
      <div style={{ opacity: 0.8, margin: "2px 0 8px" }}>{props.node.summary}</div>
      <div style={{ display: "grid", "grid-template-columns": "auto 1fr", gap: "2px 10px" }}>
        <span style={{ opacity: 0.6 }}>Model</span>
        <span>{props.node.model}</span>
        <span style={{ opacity: 0.6 }}>Effort</span>
        <span>{props.node.effort}</span>
        <span style={{ opacity: 0.6 }}>Tokens</span>
        <span>
          {compact.format(
            props.node.inputTokens + props.node.outputTokens + props.node.cacheReadTokens + props.node.cacheWriteTokens,
          )}
        </span>
        <span style={{ opacity: 0.6 }}>Rate</span>
        <span>{Math.round(props.node.tokensPerSec)} tok/s</span>
        <span style={{ opacity: 0.6 }}>Water</span>
        <span>
          {props.node.waterMl < 1000
            ? `${props.node.waterMl.toFixed(1)} mL`
            : `${(props.node.waterMl / 1000).toFixed(2)} L`}
        </span>
      </div>
    </div>
  )
}
