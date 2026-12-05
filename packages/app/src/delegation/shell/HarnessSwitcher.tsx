import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { ENGINE_URL } from "../contracts"
import { ChromeIcon } from "../fx/chrome"

export const HARNESSES = [
  { id: "claude-code", label: "Claude Code", enabled: true },
  { id: "codex", label: "Codex", enabled: false },
  { id: "antigravity", label: "Antigravity", enabled: false },
  { id: "gemini-cli", label: "Gemini CLI", enabled: false },
  { id: "opencode-zen", label: "opencode Zen", enabled: false },
] as const

type ClaudeInfo = { connected: boolean; account: string | null; authMethod: string | null }

// Fetched once per page load: the first open of the switcher starts the request, later opens reuse the result.
const [claude, setClaude] = createSignal<ClaudeInfo | "failed" | null>(null)

let claudeLoad: Promise<void> | undefined

function loadClaude() {
  if (claudeLoad) return
  claudeLoad = fetch(`${ENGINE_URL}/harness/claude`)
    .then((r) => {
      if (!r.ok) throw new Error(`GET /harness/claude failed with ${r.status}`)

      return r.json() as Promise<ClaudeInfo>
    })
    .then((json) => {
      setClaude(json)
    })
    .catch(() => {
      setClaude("failed")
    })
}

export function HarnessSwitcher(props: { open: boolean; selected: string; onSelect: (id: string) => void; onClose: () => void }) {
  const claudeInfo = () => {
    const c = claude()

    return c && c !== "failed" ? c : null
  }

  const claudeAccountText = () => {
    const info = claudeInfo()

    return info?.connected && info.account ? info.account : "Uses your Claude Code login"
  }

  createEffect(() => {
    if (!props.open) return
    loadClaude()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose()
    }

    // A document listener instead of a fixed backdrop: .ds-stage is transformed and stacked at z-index 10,
    // so a backdrop either covers only the stage or sits above the popover. The toggles handle their own clicks.
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element)) return

      if (e.target.closest(".ds-harness-pop, .dsc-plus, .dsc-cell--harness")) return
      props.onClose()
    }

    window.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onDown)
    onCleanup(() => {
      window.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onDown)
    })
  })

  return (
    <Show when={props.open}>
      <div class="cr cr-panel cr--lift ds-harness-pop" role="dialog" aria-label="Coding tool">
        <div class="cr-caption ds-harness-head">Coding tool the agents run in</div>
        <For each={HARNESSES}>
          {(h) => {
            const isClaude = h.id === "claude-code"
            const on = () => props.selected === h.id
            const signedOut = () => isClaude && claudeInfo()?.connected === false
            const connected = () => isClaude && !signedOut()

            return (
              <button
                type="button"
                class="ds-harness-row"
                classList={{ "ds-harness-row--on": on() }}
                disabled={!h.enabled}
                onClick={() => {
                  props.onSelect(h.id)
                  props.onClose()
                }}
              >
                <span class="cr-dot" data-tone={connected() ? "ok" : "neutral"} />
                <span class="ds-harness-text">
                  <span>{h.label}</span>
                  <Show when={isClaude}>
                    <span class="cr-caption cr-truncate">{claudeAccountText()}</span>
                  </Show>
                </span>
                <span class="cr-caption">{isClaude ? (signedOut() ? "Not signed in" : "Connected") : "Coming soon"}</span>
                <Show when={on()}>
                  <ChromeIcon name="check" size={14} />
                </Show>
              </button>
            )
          }}
        </For>
      </div>
    </Show>
  )
}
