import { createEffect, on, Show, For } from "solid-js"
import { useDelegation } from "./store"

export function ChatDrawer(props: { open: boolean; onToggle: () => void; onNewPrompt: () => void }) {
  const state = useDelegation()
  let list: HTMLDivElement | undefined

  createEffect(
    on(
      () => state.logs.length,
      () => {
        if (!list) return
        list.scrollTop = list.scrollHeight
      },
    ),
  )

  return (
    <>
      <button class="ds-tab ds-tab--chat" onClick={props.onToggle}>
        CHAT
        <Show when={state.logs.length > 0}>
          <span class="ds-tab-badge">{state.logs.length}</span>
        </Show>
      </button>
      <aside class="ds-drawer" classList={{ "ds-drawer--open": props.open }}>
        <header>
          <span class="ds-label">Run</span>
          <button type="button" onClick={props.onToggle} aria-label="Close">
            ×
          </button>
        </header>
        <div class="ds-label">PROMPT</div>
        <div class="ds-prompt">{state.run?.prompt}</div>
        <div class="ds-status">{state.phase}</div>
        <Show when={state.error}>
          <div class="ds-error">{state.error}</div>
        </Show>
        <div class="ds-label">AGENT LOG</div>
        <div class="ds-log" ref={list}>
          <For each={state.logs}>
            {(log) => (
              <div class="ds-log-row">
                <div class="ds-log-title">{state.nodes[log.id]?.title ?? log.id}</div>
                <div>{log.text}</div>
                <div class="ds-log-time">{new Date(log.t).toLocaleTimeString()}</div>
              </div>
            )}
          </For>
        </div>
        <button class="ds-new" onClick={() => props.onNewPrompt()}>
          New prompt
        </button>
      </aside>
    </>
  )
}
