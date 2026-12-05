// The in-house chat window: a draggable frosted-chrome window over the scene. Conversations on the left (the run on
// screen, one thread per agent, and earlier runs), the selected conversation on the right, and a composer that
// messages the selected agent through the engine. Nothing here opens opencode's own UI.
import { createEffect, createMemo, For, on, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { usePlatform } from "@/runtime/platform/platform"
import { ENGINE_URL } from "../contracts"
import type { NodeStatus, RunAgent, RunStatus, RunSummary } from "../contracts"
import { ChromeButton, ChromeChip, ChromeEmpty, ChromeIcon, ChromeIconButton, ChromeModal } from "../fx/chrome"
import type { ChromeTone } from "../fx/chrome"
import { formatMl, modelFamily, runActive, sendMessage, useDelegation } from "./store"
import { closeChat, selectChat, ui } from "./ui"

type Log = { id: string; text: string; t: number }

type Thread = { id: string; title: string; depth: number; status: NodeStatus | null; count: number }

const STATUS_TONE: Record<NodeStatus, ChromeTone> = { queued: "neutral", thinking: "warn", coding: "info", done: "ok", error: "danger" }

const RUN_TONE: Record<RunStatus, ChromeTone> = {
  planning: "info",
  awaiting_approval: "warn",
  running: "info",
  done: "ok",
  stopped: "neutral",
  error: "danger",
}

const RUN_LABEL: Record<RunStatus, string> = {
  planning: "Planning",
  awaiting_approval: "Waiting for you",
  running: "Running",
  done: "Finished",
  stopped: "Stopped",
  error: "Failed",
}

const ACTIVE: RunStatus[] = ["planning", "awaiting_approval", "running"]

function capital(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function depthOf(id: string, parentOf: (id: string) => string | null | undefined) {
  const walk = (current: string, depth: number): number => {
    const parent = parentOf(current)

    if (!parent || depth > 8) return depth

    return walk(parent, depth + 1)
  }

  return walk(id, 0)
}

export function ChatWindow(props: { onNewRun: () => void }) {
  const state = useDelegation()
  const platform = usePlatform()
  const canReveal = () => platform.platform === "desktop" && platform.revealPath !== undefined

  const [local, setLocal] = createStore({
    draft: "",
    runs: [] as RunSummary[],
    other: null as { runId: string; logs: Log[]; agents: RunAgent[] } | null,
    error: null as string | null,
  })

  let scroller: HTMLDivElement | undefined

  const currentId = () => state.run?.runId || null
  // a run picked from "Earlier runs"; null means the run on screen
  const otherId = () => (ui.chat.runId && ui.chat.runId !== currentId() ? ui.chat.runId : null)
  const otherRun = () => local.runs.find((r) => r.id === otherId())

  const loadRuns = () =>
    fetch(`${ENGINE_URL}/runs`)
      .then((r) => (r.ok ? (r.json() as Promise<{ runs: RunSummary[] }>) : null))
      .then((json) => {
        if (json) setLocal("runs", json.runs)
      })
      .catch(() => undefined)

  const loadOther = (runId: string) =>
    Promise.all([
      fetch(`${ENGINE_URL}/runs/${runId}/logs`).then((r) => (r.ok ? (r.json() as Promise<{ logs: Log[] }>) : null)),
      fetch(`${ENGINE_URL}/runs/${runId}/agents`).then((r) => (r.ok ? (r.json() as Promise<{ agents: RunAgent[] }>) : null)),
    ])
      .then(([logs, agents]) => {
        if (otherId() !== runId) return
        setLocal({ other: { runId, logs: logs?.logs ?? [], agents: agents?.agents ?? [] }, error: null })
      })
      .catch(() => setLocal("error", "That conversation could not be loaded. Is the engine running?"))

  createEffect(
    on(
      () => [ui.chat.open, state.run?.done] as const,
      ([open]) => {
        if (open) void loadRuns()
      },
    ),
  )

  createEffect(
    on(otherId, (id) => {
      setLocal("other", null)

      if (id) void loadOther(id)
    }),
  )

  const threads = createMemo<Thread[]>(() => {
    const other = local.other

    if (otherId()) {
      if (!other) return []
      const parents = new Map(other.agents.map((a) => [a.id, a.parentId]))

      return other.agents.map((a) => ({
        id: a.id,
        title: a.title,
        depth: depthOf(a.id, (id) => parents.get(id)),
        status: a.status,
        count: other.logs.filter((l) => l.id === a.id).length,
      }))
    }

    return state.order.flatMap((id) => {
      const node = state.nodes[id]

      if (!node) return []

      return [
        {
          id,
          title: node.title,
          depth: depthOf(id, (x) => state.nodes[x]?.parentId),
          status: node.status,
          count: state.logs.filter((l) => l.id === id).length,
        },
      ]
    })
  })

  const allLogs = (): Log[] => (otherId() ? (local.other?.logs ?? []) : state.logs)
  const thread = () => (ui.chat.thread !== "all" && threads().some((t) => t.id === ui.chat.thread) ? ui.chat.thread : "all")
  const messages = createMemo(() => (thread() === "all" ? allLogs() : allLogs().filter((l) => l.id === thread())))
  const titleOf = (id: string) => threads().find((t) => t.id === id)?.title ?? (id === "delegator" ? "Delegator" : id)
  const prompt = () => (otherId() ? otherRun()?.prompt : state.run?.prompt) ?? ""
  const hasRun = () => (otherId() ? true : state.run !== null)
  const canSend = () => (otherId() ? ACTIVE.includes(otherRun()?.status ?? "done") : runActive())
  const target = () => (thread() === "all" ? "delegator" : thread())
  const earlier = () => local.runs.filter((r) => r.id !== currentId())

  const headline = () => {
    if (thread() === "all") return otherId() ? "Whole run" : "Everyone in this run"

    return titleOf(thread())
  }

  const subline = () => {
    if (thread() === "all") return prompt()

    if (otherId()) {
      const agent = local.other?.agents.find((a) => a.id === thread())

      return agent ? `${capital(agent.role)} · ${capital(modelFamily(agent.model))}` : ""
    }

    const node = state.nodes[thread()]

    return node ? `${capital(node.role)} · ${capital(modelFamily(node.model))} · ${node.summary}` : ""
  }

  createEffect(
    on(
      () => [messages().length, thread(), ui.chat.open, otherId()] as const,
      () => queueMicrotask(() => scroller?.scrollTo({ top: scroller.scrollHeight })),
    ),
  )

  const send = () => {
    const text = local.draft.trim()

    if (!text || !canSend()) return
    setLocal("draft", "")
    const other = otherId()

    if (!other) return void sendMessage(text, target())
    void fetch(`${ENGINE_URL}/runs/${other}/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, targetId: target() }),
    })
      .then(() => loadOther(other))
      .catch(() => setLocal("error", "The message was not delivered. Is the engine running?"))
  }

  // while another run's conversation is open and still going, pick up its new messages
  createEffect(() => {
    const id = otherId()

    if (!ui.chat.open || !id || !ACTIVE.includes(otherRun()?.status ?? "done")) return
    const timer = setInterval(() => void Promise.all([loadOther(id), loadRuns()]), 3000)
    onCleanup(() => clearInterval(timer))
  })

  return (
    <ChromeModal
      open={ui.chat.open}
      onClose={closeChat}
      title="Chat"
      subtitle="Talk to the delegator or any agent"
      floating
      glass
      width={820}
      height={560}
      class="chat-window"
      headerExtra={
        <Show when={state.run && !runActive() && !otherId()}>
          <ChromeButton size="sm" icon="plus" onClick={() => props.onNewRun()}>
            New run
          </ChromeButton>
        </Show>
      }
    >
      <div class="chat-grid">
        <nav class="chat-list cr-scroll" data-scrollable aria-label="Conversations">
          <Show when={state.run}>
            <div class="cr-caption chat-group">This run</div>
            <button type="button" class="chat-item" data-on={!otherId() && thread() === "all"} onClick={() => selectChat("all", null)}>
              <ChromeIcon name="agents" size={14} />
              <span class="cr-truncate cr-grow">Everyone</span>
              <span class="cr-caption cr-num">{state.logs.length}</span>
            </button>
            <Show when={!otherId()}>
              <For each={threads()}>
                {(t) => (
                  <button
                    type="button"
                    class="chat-item"
                    data-on={thread() === t.id}
                    style={{ "padding-left": `${10 + t.depth * 12}px` }}
                    onClick={() => selectChat(t.id, null)}
                  >
                    <span class="cr-dot" data-tone={t.status ? STATUS_TONE[t.status] : "neutral"} />
                    <span class="cr-truncate cr-grow">{t.title}</span>
                    <Show when={t.count > 0}>
                      <span class="cr-caption cr-num">{t.count}</span>
                    </Show>
                  </button>
                )}
              </For>
            </Show>
          </Show>
          <Show when={earlier().length > 0}>
            <div class="cr-caption chat-group">{state.run ? "Other runs" : "Runs"}</div>
            <For each={earlier()}>
              {(run) => (
                <>
                  <button
                    type="button"
                    class="chat-item chat-item--run"
                    data-on={otherId() === run.id && thread() === "all"}
                    title={run.prompt}
                    onClick={() => selectChat("all", run.id)}
                  >
                    <span class="cr-dot" data-tone={RUN_TONE[run.status]} data-pulse={ACTIVE.includes(run.status) ? "true" : "false"} />
                    <span class="chat-item-text">
                      <span class="cr-truncate">{run.prompt}</span>
                      <span class="cr-caption cr-truncate">
                        {RUN_LABEL[run.status]} · {run.mode === "live" ? "Live" : "Demo"} · {formatMl(run.totalMl)}
                      </span>
                    </span>
                  </button>
                  <Show when={otherId() === run.id}>
                    <For each={threads()}>
                      {(t) => (
                        <button
                          type="button"
                          class="chat-item"
                          data-on={thread() === t.id}
                          style={{ "padding-left": `${22 + t.depth * 12}px` }}
                          onClick={() => selectChat(t.id, run.id)}
                        >
                          <span class="cr-dot" data-tone={t.status ? STATUS_TONE[t.status] : "neutral"} />
                          <span class="cr-truncate cr-grow">{t.title}</span>
                          <Show when={t.count > 0}>
                            <span class="cr-caption cr-num">{t.count}</span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </Show>
                </>
              )}
            </For>
          </Show>
          <Show when={!state.run && earlier().length === 0}>
            <div class="cr-caption chat-group">No conversations yet</div>
          </Show>
        </nav>

        <section class="chat-main">
          <Show
            when={hasRun()}
            fallback={
              <ChromeEmpty icon="chat" title="Nothing to talk about yet">
                Start a run and its agents appear here. You can message the delegator, a team lead or a single worker while they work.
              </ChromeEmpty>
            }
          >
            <header class="chat-head">
              <div class="cr-grow">
                <div class="cr-title cr-truncate">{headline()}</div>
                <div class="cr-caption cr-truncate" title={subline()}>
                  {subline()}
                </div>
              </div>
              <Show when={otherId() ? otherRun() : null}>
                {(run) => (
                  <ChromeChip tone={RUN_TONE[run().status]} pulse={ACTIVE.includes(run().status)}>
                    {RUN_LABEL[run().status]}
                  </ChromeChip>
                )}
              </Show>
            </header>
            <div class="chat-scroll cr-scroll" data-scrollable ref={scroller}>
              <Show when={thread() === "all" && prompt()}>
                <div class="chat-msg chat-msg--you">
                  <div class="chat-meta">You asked</div>
                  <div class="chat-text">{prompt()}</div>
                </div>
              </Show>
              <For each={messages()}>
                {(log) => {
                  const mine = log.text.startsWith("You: ")

                  return (
                    <div class="chat-msg" classList={{ "chat-msg--you": mine }}>
                      <div class="chat-meta">
                        {mine ? `You to ${titleOf(log.id)}` : titleOf(log.id)}
                        <span class="cr-num"> · {new Date(log.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                      </div>
                      <div class="chat-text">{mine ? log.text.slice(5) : log.text}</div>
                    </div>
                  )
                }}
              </For>
              <Show when={messages().length === 0 && !(thread() === "all" && prompt())}>
                <div class="cr-caption chat-quiet">
                  {otherId() && !local.other ? "Loading…" : "This agent has not said anything yet."}
                </div>
              </Show>
              <Show when={!otherId() && thread() === "all" && state.files.length > 0}>
                <div class="cr-card chat-files">
                  <div class="cr-spread">
                    <span class="cr-caption">Files changed ({state.files.length})</span>
                    <Show when={canReveal()}>
                      <ChromeButton size="sm" icon="folder" onClick={() => void platform.revealPath?.(state.filesRoot)}>
                        Open folder
                      </ChromeButton>
                    </Show>
                  </div>
                  <For each={state.files}>
                    {(f) => (
                      <div class="cr-spread chat-file">
                        <span class="cr-code cr-truncate" title={f.absPath}>
                          {f.path}
                        </span>
                        <Show when={canReveal()}>
                          <ChromeIconButton icon="eye" label="Show in Finder" plain onClick={() => void platform.revealPath?.(f.absPath)} />
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={local.error ?? (otherId() ? null : state.error)}>
                {(message) => <div class="cr-well chat-error">{message()}</div>}
              </Show>
            </div>
            <form
              class="chat-compose"
              onSubmit={(event) => {
                event.preventDefault()
                send()
              }}
            >
              <input
                class="cr-input"
                placeholder={canSend() ? `Message ${thread() === "all" ? "the delegator" : titleOf(thread())}…` : "This run has ended. Start a new run to talk to agents."}
                disabled={!canSend()}
                value={local.draft}
                onInput={(e) => setLocal("draft", e.currentTarget.value)}
              />
              <ChromeButton type="submit" variant="primary" disabled={!canSend() || !local.draft.trim()} aria-label="Send message">
                Send
                <ChromeIcon name="send" size={14} />
              </ChromeButton>
            </form>
          </Show>
        </section>
      </div>
    </ChromeModal>
  )
}
