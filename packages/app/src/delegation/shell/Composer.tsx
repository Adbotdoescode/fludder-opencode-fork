import { createSignal } from "solid-js"
import { LiquidMetalFrame } from "./frame-fallback"

const DEFAULT_PROMPT =
  "Build a carpool-matching web app for Iroquois Ridge High School: Rust backend, React front end, Python data pipeline."

export function Composer(props: { onSubmit: (prompt: string, mode: "live" | "replay") => void }) {
  const [text, setText] = createSignal("")
  const [demo, setDemo] = createSignal(true)

  const submit = () => {
    const p = text().trim() || (demo() ? DEFAULT_PROMPT : "")
    if (!p) return
    props.onSubmit(p, demo() ? "replay" : "live")
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return
    if (e.shiftKey && !e.metaKey && !e.ctrlKey) return
    e.preventDefault()
    submit()
  }

  return (
    <LiquidMetalFrame intensity={text().length > 0 ? 1 : 0.6}>
      <div class="ds-composer">
        <textarea
          class="ds-composer-input"
          rows={4}
          autofocus
          placeholder="Paste a project rundown. A big model plans the tree, small models do the typing."
          value={text()}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={onKeyDown}
        />
        <div class="ds-composer-footer">
          <button
            type="button"
            class="ds-demo-toggle"
            classList={{ "ds-demo-toggle--on": demo() }}
            aria-pressed={demo()}
            onClick={() => setDemo(!demo())}
          >
            <span class="ds-demo-dot" />
            {demo() ? "DEMO REPLAY" : "LIVE · CLAUDE CODE"}
          </button>
          <button class="ds-send" disabled={!demo() && !text().trim()} onClick={submit}>
            Delegate →
          </button>
        </div>
      </div>
    </LiquidMetalFrame>
  )
}
