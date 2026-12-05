import { createEffect, on, Show, For } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import { HARNESSES } from "./HarnessSwitcher"
import { folderName, useDelegation } from "./store"

export function ChatDrawer(props: { open: boolean; onToggle: () => void; onNewPrompt: () => void }) {
  const state = useDelegation()
  const platform = usePlatform()
  const canReveal = () => platform.platform === "desktop" && platform.revealPath !== undefined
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
        <Show when={state.projectPath}>
          <div class="ds-label">FOLDER</div>
          <div class="ds-folder" title={state.projectPath}>📁 {folderName(state.projectPath)}</div>
        </Show>
        <div class="ds-harness-line">HARNESS · {HARNESSES.find((h) => h.id === state.harness)?.label ?? state.harness}</div>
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
        <Show when={state.files.length > 0}>
          <div class="ds-label">FILES CHANGED ({state.files.length})</div>
          <Show when={canReveal()}>
            <button type="button" class="ds-files-open" onClick={() => void platform.revealPath?.(state.filesRoot)}>
              Open folder
            </button>
          </Show>
          <div class="ds-files">
            <For each={state.files}>
              {(f) => (
                <div class="ds-file-row">
                  <span class="ds-file-path" title={f.absPath}>
                    {f.path}
                  </span>
                  <Show when={canReveal()}>
                    <button type="button" onClick={() => void platform.revealPath?.(f.absPath)}>
                      Reveal in Finder
                    </button>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Show>
        <button class="ds-new" onClick={() => props.onNewPrompt()}>
          New prompt
        </button>
      </aside>
    </>
  )
}
