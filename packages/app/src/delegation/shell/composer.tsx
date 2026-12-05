import { Show, createSignal } from "solid-js"
import { LiquidMetalFrame } from "../fx"
import { useDelegationStore, startRun, runError } from "./store"

export function Composer() {
  const store = useDelegationStore()
  const [text, setText] = createSignal("")
  const [demo, setDemo] = createSignal(true)
  const [projectPath, setProjectPath] = createSignal(".")
  const [showAdvanced, setShowAdvanced] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  const collapsed = () => store.state.phase !== "idle"

  async function submit() {
    const value = text().trim()
    if (!value) return
    setSending(true)
    await startRun(value, demo() ? "replay" : "live", projectPath())
    setSending(false)
  }

  return (
    <div class="ds-composer-wrap" classList={{ "ds-composer-wrap--gone": collapsed() }}>
      <h1 class="ds-heading">Where should the work rain down?</h1>
      <div class="ds-sub">Delegator → domains → Haiku workers. Every token costs water.</div>
      <LiquidMetalFrame intensity={sending() ? 1 : 0.5}>
        <form
          class="ds-composer"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <textarea
            class="ds-input"
            rows={3}
            placeholder="Describe a project to build…"
            value={text()}
            onInput={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey) return
              e.preventDefault()
              void submit()
            }}
          />
          <Show when={showAdvanced()}>
            <input
              class="ds-path-input"
              aria-label="Project path"
              value={projectPath()}
              onInput={(e) => setProjectPath(e.currentTarget.value)}
            />
          </Show>
          <div class="ds-bottom">
            <div class="ds-left">
              <button
                type="button"
                class="ds-pill"
                aria-pressed={demo()}
                onClick={() => setDemo(!demo())}
              >
                <span class="ds-knob" />
                DEMO
              </button>
              <button type="button" class="ds-advanced" onClick={() => setShowAdvanced(!showAdvanced())}>
                PROJECT PATH
              </button>
            </div>
            <button type="submit" class="ds-send" disabled={!text().trim() || sending()}>
              ↑
            </button>
          </div>
        </form>
      </LiquidMetalFrame>
      <Show when={runError()}>
        <div class="ds-error">{runError()}</div>
      </Show>
    </div>
  )
}
