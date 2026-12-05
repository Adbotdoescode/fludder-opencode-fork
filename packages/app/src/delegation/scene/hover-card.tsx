import type { JSX } from "solid-js"
import { For, Show } from "solid-js"
import type { NodeState } from "../contracts"

const STATUS_COLORS: Record<NodeState["status"], string> = {
  queued: "#9aa4b2",
  thinking: "#6aa9ff",
  coding: "#f2b84b",
  done: "#5cc28a",
  error: "#e5604f",
}

const PILL = {
  display: "inline-block",
  padding: "2px 8px",
  "border-radius": "999px",
  "font-size": "10px",
  "font-weight": "700",
  "letter-spacing": "0.06em",
  "text-transform": "uppercase",
}

export function HoverCard(props: {
  node: NodeState | undefined
  x: number
  y: number
  waterMl: number
  pinned: boolean
  onClose: () => void
}): JSX.Element {
  return (
    <Show when={props.node}>
      {(node) => (
        <div
          style={{
            position: "absolute",
            left: `${props.x}px`,
            top: `${props.y}px`,
            transform: "translate(-50%, calc(-100% - 18px))",
            width: "260px",
            "box-sizing": "border-box",
            background: "rgba(250,252,255,0.92)",
            "backdrop-filter": "blur(10px)",
            "-webkit-backdrop-filter": "blur(10px)",
            border: "1px solid rgba(255,255,255,0.7)",
            "border-radius": "14px",
            "box-shadow": "0 10px 30px rgba(20,30,50,0.25)",
            padding: "12px 14px",
            color: "#1d2430",
            "font-family": "system-ui, sans-serif",
            "pointer-events": props.pinned ? "auto" : "none",
            "z-index": "10",
            opacity: "1",
            transition: "opacity 160ms ease",
          }}
        >
          <Show when={props.pinned}>
            <button
              type="button"
              onClick={() => props.onClose()}
              style={{
                position: "absolute",
                top: "6px",
                right: "8px",
                border: "0",
                background: "transparent",
                cursor: "pointer",
                color: "#5b6675",
                "font-size": "16px",
                "line-height": "1",
                padding: "2px 4px",
              }}
            >
              ×
            </button>
          </Show>

          <div style={{ display: "flex", "align-items": "center", gap: "6px", "padding-right": "16px" }}>
            <span style={{ ...PILL, background: "rgba(29,36,48,0.08)", color: "#1d2430" }}>{node().role}</span>
            <span style={{ ...PILL, background: STATUS_COLORS[node().status], color: "#ffffff" }}>
              {node().status}
            </span>
          </div>

          <div style={{ "font-size": "14px", "font-weight": "700", "margin-top": "8px", "line-height": "1.25" }}>
            {node().title}
          </div>
          <div style={{ "font-size": "12px", color: "#5b6675", "margin-top": "4px", "line-height": "1.35" }}>
            {node().summary}
          </div>

          <div
            style={{
              display: "grid",
              "grid-template-columns": "1fr 1fr",
              gap: "8px 12px",
              "margin-top": "10px",
              "padding-top": "10px",
              "border-top": "1px solid rgba(29,36,48,0.1)",
            }}
          >
            <For
              each={[
                { label: "Model", value: node().model },
                { label: "Effort", value: node().effort },
                {
                  label: "Tokens",
                  value: (
                    node().usage.inputTokens +
                    node().usage.outputTokens +
                    node().usage.cacheReadTokens +
                    node().usage.cacheWriteTokens
                  ).toLocaleString(),
                },
                { label: "Rate", value: `${node().usage.tokensPerSec.toFixed(0)} tok/s` },
                {
                  label: "Water",
                  value:
                    props.waterMl < 1000
                      ? `${Math.round(props.waterMl)} mL`
                      : `${(props.waterMl / 1000).toFixed(2)} L`,
                },
              ]}
            >
              {(stat) => (
                <div>
                  <div
                    style={{
                      "font-size": "10px",
                      "text-transform": "uppercase",
                      "letter-spacing": "0.06em",
                      color: "#5b6675",
                    }}
                  >
                    {stat.label}
                  </div>
                  <div style={{ "font-size": "12px", "font-weight": "600", "margin-top": "2px" }}>{stat.value}</div>
                </div>
              )}
            </For>
          </div>
        </div>
      )}
    </Show>
  )
}
