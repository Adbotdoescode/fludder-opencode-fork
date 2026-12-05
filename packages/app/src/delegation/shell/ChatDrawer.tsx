import { createEffect, createSignal, on, Show, For } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import { HARNESSES } from "./HarnessSwitcher"
import { folderName, runActive, sendMessage, stopAll, useDelegation } from "./store"

export function ChatDrawer(props: { open: boolean; onToggle: () => void; onNewPrompt: () => void }) {
  const state = useDelegation()
  const platform = usePlatform()
  const canReveal = () => platform.platform === "desktop" && platform.revealPath !== undefined
  const [target, setTarget] = createSignal("delegator")
  const [msg, setMsg] = createSignal("")
  let list: HTMLDivElement | undefined

  const targets = () => [
    { id: "delegator", title: "Delegator" },
    ...state.order.filter((id) => state.nodes[id]?.role === "domain").map((id) => ({ id, title: state.nodes[id].title })),
  ]
  const targetTitle = () => targets().find((t) => t.id === target())?.title ?? "Delegator"
  const send = () => {
    const t = msg().trim()
    if (!t || !runActive()) return
    setMsg("")
    void sendMessage(t, targets().some((x) => x.id === target()) ? target() : "delegator")
  }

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
          <div class="ds-drawer-actions">
            <Show when={runActive()}>
              <button type="button" class="ds-stopall ds-stopall--drawer" onClick={() => void stopAll()}>
                ■ STOP ALL
              </button>
            </Show>
            <button type="button" onClick={props.onToggle} aria-label="Close">
              ×
            </button>
          </div>
        </header>
        <div class="ds-label">PROMPT</div>
        <div class="ds-prompt">{state.run?.prompt}</div>
        <Show when={state.projectPath}>
          <div class="ds-label">FOLDER</div>
          <div class="ds-folder" title={state.projectPath}>📁 {folderName(state.projectPath)}</div>
        </Show>
        <div class="ds-harness-line">HARNESS · {HARNESSES.find((h) => h.id === state.harness)?.label ?? state.harness}</div>
        <div class="ds-status">{state.stopped ? "stopped" : state.phase}</div>
        <Show when={state.error}>
          <div class="ds-error">{state.error}</div>
        </Show>
        <div class="ds-label">AGENT LOG</div>
        <div class="ds-log" ref={list}>
          <For each={state.logs}>
            {(log) => {
              const isUser = log.text.startsWith("You: ")
              return (
                <div class="ds-log-row" classList={{ "ds-log-row--user": isUser }}>
                  <div class="ds-log-title">
                    {isUser ? `YOU → ${(state.nodes[log.id]?.title ?? log.id).toUpperCase()}` : (state.nodes[log.id]?.title ?? log.id)}
                  </div>
                  <div>{isUser ? log.text.slice(5) : log.text}</div>
                  <div class="ds-log-time">{new Date(log.t).toLocaleTimeString()}</div>
                </div>
              )
            }}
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
        <div class="ds-msg">
          <select class="ds-target-chip" value={target()} onChange={(e) => setTarget(e.currentTarget.value)} aria-label="Message target">
            <For each={targets()}>{(t) => <option value={t.id}>{t.title.toUpperCase()}</option>}</For>
          </select>
          <input
            class="ds-msg-input"
            placeholder={runActive() ? `Talk to the ${targetTitle().toLowerCase() === "delegator" ? "delegator" : targetTitle()}…` : "Run not active"}
            disabled={!runActive()}
            value={msg()}
            onInput={(e) => setMsg(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey) return
              e.preventDefault()
              send()
            }}
          />
          <button type="button" class="ds-msg-send" disabled={!runActive() || !msg().trim()} onClick={send} aria-label="Send">
            ↑
          </button>
        </div>
        <button class="ds-new" onClick={() => props.onNewPrompt()}>
          New prompt
        </button>
      </aside>
    </>
  )
}
