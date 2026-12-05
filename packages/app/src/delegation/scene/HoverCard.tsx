import { Show } from "solid-js"
import type { NodeStatus } from "../contracts"
import { ChromeButton, ChromeIconButton } from "../fx/chrome"
import type { ChromeTone } from "../fx/chrome"
import { openChat } from "../shell/ui"
import type { SceneNode } from "./types"

const STATUS_TONE: Record<NodeStatus, ChromeTone> = { queued: "neutral", thinking: "warn", coding: "info", done: "ok", error: "danger" }

const STATUS_TEXT: Record<NodeStatus, string> = { queued: "Waiting", thinking: "Thinking", coding: "Writing code", done: "Done", error: "Stopped" }

const ROLE_TEXT: Record<SceneNode["role"], string> = {
  delegator: "Delegator",
  domain: "Team lead",
  subdomain: "Sub-team lead",
  worker: "Worker",
  escalation: "Escalation",
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })

function modelName(model: string) {
  const family = /haiku|sonnet|opus|fable/i.exec(model)

  return family ? family[0].charAt(0).toUpperCase() + family[0].slice(1).toLowerCase() : model
}

export function HoverCard(props: { node: SceneNode; x: number; y: number; pinned: boolean; onClose: () => void }) {
  return (
    <div
      class="cr cr-panel cr--lift ds-hovercard"
      style={{
        left: `${props.x}px`,
        top: `${props.y}px`,
        "pointer-events": props.pinned ? "auto" : "none",
      }}
    >
      <div class="cr-spread">
        <span class="cr-inline cr-caption">
          <span class="cr-dot" data-tone={STATUS_TONE[props.node.status]} />
          {ROLE_TEXT[props.node.role]} · {STATUS_TEXT[props.node.status]}
        </span>
        <Show when={props.pinned}>
          <ChromeIconButton icon="close" label="Close" plain onClick={() => props.onClose()} />
        </Show>
      </div>
      <div class="cr-title ds-hovercard-title">{props.node.title}</div>
      <Show when={props.node.summary}>
        <div class="cr-body cr-muted ds-hovercard-summary">{props.node.summary}</div>
      </Show>
      <div class="cr-row">
        <span>Model</span>
        <span>
          {modelName(props.node.model)} · {props.node.effort} effort
        </span>
      </div>
      <div class="cr-row">
        <span>Tokens</span>
        <span>
          {compact.format(props.node.inputTokens + props.node.outputTokens + props.node.cacheReadTokens + props.node.cacheWriteTokens)}
          {props.node.tokensPerSec > 0 ? ` · ${Math.round(props.node.tokensPerSec)}/s` : ""}
        </span>
      </div>
      <div class="cr-row">
        <span>Water</span>
        <span>{props.node.waterMl < 1000 ? `${props.node.waterMl.toFixed(1)} mL` : `${(props.node.waterMl / 1000).toFixed(2)} L`}</span>
      </div>
      <Show when={props.pinned}>
        <ChromeButton
          variant="primary"
          size="sm"
          icon="chat"
          block
          class="ds-hovercard-chat"
          onClick={() => {
            openChat(props.node.id)
            props.onClose()
          }}
        >
          Chat with this agent
        </ChromeButton>
      </Show>
    </div>
  )
}
