import { createSignal, Index, For, onCleanup, onMount, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { usePlatform } from "@/runtime/platform/platform"
import { ChromeButton, ChromeChip, ChromeEmpty, ChromeIconButton, ChromeInput, ChromeModal, ChromePanel } from "../fx/chrome"
import type { ChromeTone } from "../fx/chrome"
import type { NodeStatus, Project, RunAgent, RunStatus, RunSummary } from "../contracts"
import { createProject, deleteProject, listAgents, listProjects, listRuns, stopRun } from "./home-data"
import { folderName, formatMl, formatTokens, formatUsd, modelFamily, openRun } from "./store"
import { openChat, setProject, showStation, ui } from "./ui"
import "./home.css"

const EMPTY_DRAFT = { name: "", path: "", busy: false, error: null as string | null }

export function Home() {
  const platform = usePlatform()
  const [now, setNow] = createSignal(Date.now())

  const [state, setState] = createStore({
    projects: [] as Project[],
    runs: [] as RunSummary[],
    agents: {} as Record<string, RunAgent[]>,
    expanded: {} as Record<string, boolean>,
    error: null as string | null,
    loaded: false,
    creating: false as false | typeof EMPTY_DRAFT,
    deleting: null as null | Project,
  })

  const form = () => state.creating || EMPTY_DRAFT

  function refresh() {
    return Promise.all([listProjects(), listRuns()])
      .then(([projects, runs]) => {
        setNow(Date.now())
        setState("projects", reconcile(projects, { key: "id" }))
        setState("runs", reconcile(runs, { key: "id" }))
        setState({ error: null, loaded: true })
      })
      .catch((error: Error) => setState({ error: error.message, loaded: true }))
  }

  function loadAgents(runId: string) {
    return listAgents(runId)
      .then((agents) => setState("agents", runId, reconcile(agents, { key: "id" })))
      .catch((error: Error) => setState("error", error.message))
  }

  function toggleAgents(runId: string) {
    const open = !state.expanded[runId]
    setState("expanded", runId, open)

    if (open) void loadAgents(runId)
  }

  function tick() {
    void refresh()
    state.runs
      .filter((run) => state.expanded[run.id] && isActive(run.status))
      .forEach((run) => void loadAgents(run.id))
  }

  function stop(runId: string) {
    stopRun(runId)
      .then(refresh)
      .catch((error: Error) => setState("error", error.message))
  }

  function patchCreating(patch: Partial<typeof EMPTY_DRAFT>) {
    setState("creating", (draft) => (draft ? { ...draft, ...patch } : draft))
  }

  function openCreate() {
    setState("creating", { ...EMPTY_DRAFT })
  }

  function submitProject() {
    const draft = state.creating

    if (!draft || draft.busy || !draft.name.trim()) return
    patchCreating({ busy: true, error: null })
    createProject(draft.name.trim(), draft.path.trim())
      .then(() => {
        setState("creating", false)

        return refresh()
      })
      .catch((error: Error) => patchCreating({ busy: false, error: error.message }))
  }

  async function chooseFolder() {
    if (platform.platform !== "desktop") return
    const result = await platform.openDirectoryPickerDialog({ title: "Choose project folder" })
    const picked = Array.isArray(result) ? result[0] : result

    if (!picked) return

    if (state.creating && !state.creating.name.trim()) patchCreating({ name: folderName(picked) })
    patchCreating({ path: picked })
  }

  function removeProject() {
    const project = state.deleting

    if (!project) return
    deleteProject(project.id)
      .then(() => {
        if (ui.project?.id === project.id) setProject(null)
        setState("deleting", null)

        return refresh()
      })
      .catch((error: Error) => {
        setState("deleting", null)
        setState("error", error.message)
      })
  }

  onMount(() => {
    void refresh()
    const timer = setInterval(tick, 2500)

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || state.creating !== false || state.deleting) return
      showStation()
    }

    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      clearInterval(timer)
      window.removeEventListener("keydown", onKey)
    })
  })

  return (
    <div
      class="home-layer"
      onClick={(event) => {
        if (event.target === event.currentTarget) showStation()
      }}
    >
      <ChromePanel glass lift flush class="home-panel">
        <header class="home-head">
          <div>
            <h1 class="cr-title home-title">Home</h1>
            <div class="cr-caption">Your projects and runs</div>
          </div>
          <div class="home-head-actions">
            <ChromeButton variant="primary" icon="plus" onClick={openCreate}>
              New project
            </ChromeButton>
            <ChromeIconButton icon="close" label="Back to the school" plain onClick={() => showStation()} />
          </div>
        </header>
        <div class="cr-divider" />
        <div class="home-body">
          <Show when={state.error}>{(message) => <div class="cr-well home-error">{message()}</div>}</Show>

          <section class="home-col home-col-projects">
            <div class="cr-caption home-col-head">Projects</div>
            <div class="cr-scroll home-list">
              <Show when={state.loaded && state.projects.length === 0}>
                <ChromeEmpty
                  icon="folder"
                  title="No projects yet"
                  action={
                    <ChromeButton variant="primary" icon="plus" onClick={openCreate}>
                      New project
                    </ChromeButton>
                  }
                >
                  A project is a folder on this computer that the agents work in. Create one to keep its runs and water use together.
                </ChromeEmpty>
              </Show>
              <For each={state.projects}>
                {(project) => (
                  <div class="cr-card home-project">
                    <div class="home-main">
                      <div class="home-line">
                        <div class="cr-title cr-truncate">{project.name}</div>
                        <Show when={ui.project?.id === project.id}>
                          <ChromeChip tone="info">Open now</ChromeChip>
                        </Show>
                      </div>
                      <Show when={project.path} fallback={<div class="cr-caption">No folder chosen</div>}>
                        <div class="cr-code cr-muted cr-truncate" title={project.path}>
                          {project.path}
                        </div>
                      </Show>
                      <div class="cr-caption">{projectActivity(project, now())}</div>
                      <Show when={project.runs > 0}>
                        <div class="cr-caption">
                          {formatMl(project.totalWaterMl)} of water · {formatUsd(project.totalCostUsd)}
                        </div>
                      </Show>
                    </div>
                    <div class="home-side">
                      <ChromeButton
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setProject({ id: project.id, name: project.name, path: project.path })
                          showStation()
                        }}
                      >
                        Open
                      </ChromeButton>
                      <ChromeIconButton icon="trash" label="Delete project" plain onClick={() => setState("deleting", project)} />
                    </div>
                  </div>
                )}
              </For>
            </div>
            <Show when={ui.project}>
              <ChromeButton size="sm" class="home-leave" onClick={() => setProject(null)}>
                Leave project
              </ChromeButton>
            </Show>
          </section>

          <section class="home-col home-col-runs">
            <div class="cr-caption home-col-head">Runs</div>
            <div class="cr-scroll home-list">
              <Show when={state.loaded && state.runs.length === 0}>
                <ChromeEmpty icon="agents" title="No runs yet">
                  Go back to the school, describe what you want built and press Start run. Every run shows up here with its agents and water use.
                </ChromeEmpty>
              </Show>
              <For each={state.runs}>
                {(run) => (
                  <div class="cr-card home-run">
                    <div class="home-run-head">
                      <div class="home-main">
                        <div class="home-line">
                          <ChromeChip tone={RUN_STATUS[run.status].tone} pulse={RUN_STATUS[run.status].pulse}>
                            {RUN_STATUS[run.status].label}
                          </ChromeChip>
                          <div class="cr-body cr-truncate" title={run.prompt}>
                            {run.prompt}
                          </div>
                        </div>
                        <div class="cr-caption">{runFacts(run, now())}</div>
                      </div>
                      <div class="home-side">
                        <Show when={isActive(run.status)}>
                          <ChromeButton size="sm" variant="danger" icon="stop" onClick={() => stop(run.id)}>
                            Stop
                          </ChromeButton>
                        </Show>
                        <ChromeButton
                          size="sm"
                          onClick={() => {
                            openRun(run)
                            showStation()
                          }}
                        >
                          Open
                        </ChromeButton>
                        <ChromeIconButton
                          icon="chat"
                          label="Open chat"
                          plain
                          onClick={() => {
                            openRun(run)
                            showStation()
                            openChat("all")
                          }}
                        />
                        <ChromeIconButton
                          icon="agents"
                          label="Show agents"
                          plain
                          aria-expanded={Boolean(state.expanded[run.id])}
                          onClick={() => toggleAgents(run.id)}
                        />
                      </div>
                    </div>
                    <Show when={state.expanded[run.id]}>
                      <div class="cr-well cr-scroll home-agents">
                        <Show when={state.agents[run.id]} fallback={<div class="cr-caption">Loading agents…</div>}>
                          {(agents) => (
                            <Show when={agents().length > 0} fallback={<div class="cr-caption">No agents were started.</div>}>
                              <Index each={agentRows(agents())}>
                                {(row) => (
                                  <div class="home-agent" style={{ "padding-left": `${row().depth * 16}px` }}>
                                    <span class="cr-dot" data-tone={AGENT_TONE[row().agent.status]} />
                                    <span class="cr-body cr-truncate" title={row().agent.title}>
                                      {row().agent.title}
                                    </span>
                                    <span class="cr-caption">
                                      {row().agent.role} · {modelLabel(row().agent.model)} · {formatTokens(row().agent.tokens)} tokens
                                    </span>
                                  </div>
                                )}
                              </Index>
                            </Show>
                          )}
                        </Show>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </section>
        </div>
      </ChromePanel>

      <ChromeModal
        open={state.creating !== false}
        onClose={() => setState("creating", false)}
        title="New project"
        subtitle="A name and the folder the agents should work in"
        width={440}
        footer={
          <>
            <ChromeButton onClick={() => setState("creating", false)}>Cancel</ChromeButton>
            <ChromeButton variant="primary" disabled={!form().name.trim() || form().busy} onClick={submitProject}>
              Create project
            </ChromeButton>
          </>
        }
      >
        <div class="cr-stack">
          <ChromeInput
            label="Name"
            placeholder="Carpool app"
            autofocus
            value={form().name}
            onInput={(event) => patchCreating({ name: event.currentTarget.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitProject()
            }}
          />
          <Show
            when={platform.platform === "desktop"}
            fallback={
              <ChromeInput
                label="Folder"
                mono
                placeholder="/Users/you/projects/carpool"
                hint="Full path to a folder on this computer. Leave empty to decide later."
                value={form().path}
                onInput={(event) => patchCreating({ path: event.currentTarget.value })}
              />
            }
          >
            <div class="home-folder">
              <ChromeButton icon="folder" onClick={() => void chooseFolder()}>
                Choose folder…
              </ChromeButton>
              <Show when={form().path}>
                <div class="cr-code cr-truncate" title={form().path}>
                  {form().path}
                </div>
              </Show>
            </div>
          </Show>
          <Show when={form().error}>{(message) => <div class="home-dialog-error">{message()}</div>}</Show>
        </div>
      </ChromeModal>

      <ChromeModal
        open={state.deleting !== null}
        onClose={() => setState("deleting", null)}
        title="Delete this project?"
        width={400}
        footer={
          <>
            <ChromeButton onClick={() => setState("deleting", null)}>Keep it</ChromeButton>
            <ChromeButton variant="danger" icon="trash" onClick={removeProject}>
              Delete project
            </ChromeButton>
          </>
        }
      >
        <div class="cr-body">
          "{state.deleting?.name}" will be removed from Flood Fill. The folder and its files stay where they are.
        </div>
      </ChromeModal>
    </div>
  )
}

const RUN_STATUS: Record<RunStatus, { tone: ChromeTone; label: string; pulse: boolean }> = {
  planning: { tone: "info", label: "Planning", pulse: true },
  awaiting_approval: { tone: "warn", label: "Waiting for you", pulse: true },
  running: { tone: "info", label: "Running", pulse: true },
  done: { tone: "ok", label: "Finished", pulse: false },
  stopped: { tone: "neutral", label: "Stopped", pulse: false },
  error: { tone: "danger", label: "Failed", pulse: false },
}

const AGENT_TONE: Record<NodeStatus, ChromeTone> = {
  queued: "neutral",
  thinking: "warn",
  coding: "info",
  done: "ok",
  error: "danger",
}

function isActive(status: RunStatus) {
  return status === "planning" || status === "awaiting_approval" || status === "running"
}

function ago(then: number, now: number) {
  const seconds = (now - then) / 1000

  if (seconds < 45) return "just now"
  const minutes = Math.max(1, Math.floor(seconds / 60))

  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)

  if (hours === 1) return "1 hour ago"

  if (hours < 24) return `${hours} hours ago`
  const days = Math.floor(hours / 24)

  if (days === 1) return "yesterday"

  return `${days} days ago`
}

function projectActivity(project: Project, now: number) {
  if (project.runs === 0 || project.lastRunAt === null) return "No runs yet"
  const runs = project.runs === 1 ? "1 run" : `${project.runs} runs`

  return `Last run ${ago(project.lastRunAt, now)} · ${runs}`
}

function runFacts(run: RunSummary, now: number) {
  const size = run.size && `${run.size.charAt(0).toUpperCase()}${run.size.slice(1)}`

  return [
    run.mode === "replay" ? "Demo replay" : "Live",
    size,
    run.agents === 1 ? "1 agent" : `${run.agents} agents`,
    `${formatMl(run.totalMl)} of water`,
    ago(run.startedAt, now),
  ]
    .filter(Boolean)
    .join(" · ")
}

function modelLabel(model: string) {
  const family = modelFamily(model)

  if (family === "other") return model

  return `${family.charAt(0).toUpperCase()}${family.slice(1)}`
}

/** Depth-first rows of the agent tree. Agents whose parent is missing from the list appear at the root. */
function agentRows(agents: RunAgent[]) {
  const known = new Set(agents.map((agent) => agent.id))

  const children = (parentId: string | null, depth: number): { agent: RunAgent; depth: number }[] =>
    agents
      .filter((agent) => (parentId === null ? agent.parentId === null || !known.has(agent.parentId) : agent.parentId === parentId))
      .flatMap((agent) => [{ agent, depth }, ...children(agent.id, depth + 1)])

  return children(null, 0)
}
