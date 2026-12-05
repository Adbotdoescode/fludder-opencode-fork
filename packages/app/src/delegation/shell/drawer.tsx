import { For, Show, createEffect, createSignal } from "solid-js"
import { resetRun, useDelegationStore } from "./store"
import "./station.css"

export function ChatTab() {
  const store = useDelegationStore()
  const [open, setOpen] = createSignal(false)
  let list: HTMLDivElement | undefined

  createEffect(() => {
    if (store.state.logs.length === 0 || !list) return
    list.scrollTop = list.scrollHeight
  })

  return (
    <Show when={store.state.phase !== "idle"}>
      <Show when={!open()}>
        <button type="button" class="ds-edge-tab" onClick={() => setOpen(!open())}>
          <span class="ds-dot" classList={{ "ds-dot--live": store.state.phase === "running" }} />
          CHAT
        </button>
      </Show>
      <aside class="ds-drawer" classList={{ "ds-drawer--open": open() }}>
        <div class="ds-drawer-head">
          <h2 class="ds-drawer-title">Run</h2>
          <Show when={store.state.phase === "done"}>
            <button
              type="button"
              class="ds-new-run"
              onClick={() => {
                setOpen(false)
                resetRun()
              }}
            >
              New run
            </button>
          </Show>
          <button type="button" class="ds-close" aria-label="Close" onClick={() => setOpen(false)}>
            ×
          </button>
        </div>
        <div class="ds-label">PROMPT</div>
        <div class="ds-prompt">{store.state.prompt}</div>
        <div class="ds-label">LOG</div>
        <div class="ds-logs" ref={list}>
          <Show when={store.state.logs.length > 0} fallback={<div class="ds-empty">Waiting for agents…</div>}>
            <For each={store.state.logs}>
              {(log) => (
                <div class="ds-log">
                  <div class="ds-log-node">{store.state.nodes[log.id]?.title ?? log.id}</div>
                  <div class="ds-log-text">{log.text}</div>
                </div>
              )}
            </For>
          </Show>
        </div>
      </aside>
    </Show>
  )
}
