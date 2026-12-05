import { createEffect, createSignal, on, Show } from "solid-js"
import { LiquidMetalFrame } from "../fx"
import { ChromeButton, ChromeIcon, ChromeSegmented } from "../fx/chrome"
import { usePlatform } from "@/runtime/platform/platform"
import { HarnessSwitcher, HARNESSES } from "./HarnessSwitcher"
import { prefs, setPref } from "./prefs"
import { folderName, setRunOptions } from "./store"
import { setProject, ui } from "./ui"

const DEFAULT_PROMPT =
  "Build a carpool-matching web app for Iroquois Ridge High School: Rust backend, React front end, Python data pipeline."

export function Composer(props: {
  onSubmit: (prompt: string, mode: "live" | "replay", opts: { harness: string; projectPath: string }) => void
}) {
  const platform = usePlatform()
  const [text, setText] = createSignal("")
  const [demo, setDemo] = createSignal(prefs.defaultDemo)
  const [projectPath, setProjectPathState] = createSignal(localStorage.getItem("ds.projectPath") ?? "")
  const [switcherOpen, setSwitcherOpen] = createSignal(false)
  const [pathEditing, setPathEditing] = createSignal(false)

  const harness = () => prefs.defaultHarness
  const selectHarness = (id: string) => setPref("defaultHarness", id)

  const selectProject = (path: string) => {
    localStorage.setItem("ds.projectPath", path)
    setProjectPathState(path)
  }

  // a project opened on Home brings its folder with it
  createEffect(
    on(
      () => ui.project?.id,
      () => {
        if (ui.project) selectProject(ui.project.path)
      },
    ),
  )

  const clearFolder = () => {
    setProject(null)
    selectProject("")
  }

  const toggleSwitcher = () => setSwitcherOpen(!switcherOpen())

  const submit = () => {
    const p = text().trim() || (demo() ? DEFAULT_PROMPT : "")

    if (!p) return
    const opts = { harness: harness(), projectPath: projectPath() }
    setRunOptions(opts)
    props.onSubmit(p, demo() ? "replay" : "live", opts)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return

    if (e.shiftKey && !e.metaKey && !e.ctrlKey) return
    e.preventDefault()
    submit()
  }

  const pickFolder = async () => {
    if (platform.platform === "desktop") {
      const result = await platform.openDirectoryPickerDialog({ title: "Choose project folder" })
      const picked = Array.isArray(result) ? result[0] : result

      if (picked) selectProject(picked)

      return
    }

    setPathEditing(true)
  }

  const folderLabel = () => ui.project?.name ?? (projectPath() ? folderName(projectPath()) : "Folder")

  const dock = (
    <>
      <button type="button" class="dsc-plus" aria-label="Choose coding tool" title="Choose coding tool" onClick={toggleSwitcher} />
      <span class="dsc-groove" />
      <ChromeSegmented
        class="dsc-mode"
        label="Run mode"
        value={demo() ? "demo" : "live"}
        onChange={(id) => setDemo(id === "demo")}
        options={[
          { id: "demo", label: "Demo", icon: "replay", title: "Replay a recorded run. Costs nothing." },
          { id: "live", label: "Live", icon: "bolt", title: "Run real agents with your Claude Code login." },
        ]}
      />
      <span class="dsc-groove" />
      <button type="button" class="dsc-cell dsc-cell--harness" title="Coding tool the agents run in" onClick={toggleSwitcher}>
        <ChromeIcon name="terminal" size={14} />
        <span class="dsc-cell-text">{HARNESSES.find((h) => h.id === harness())?.label ?? harness()}</span>
        <ChromeIcon name="chevron" size={12} />
      </button>
      <span class="dsc-groove" />
      <Show
        when={!pathEditing()}
        fallback={
          <input
            class="cr-input cr-input--mono dsc-path"
            placeholder="/full/path/to/project"
            value={projectPath()}
            ref={(el) => requestAnimationFrame(() => el.focus())}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.currentTarget.value = projectPath()
                setPathEditing(false)

                return
              }

              if (e.key !== "Enter") return
              selectProject(e.currentTarget.value.trim())
              setPathEditing(false)
            }}
            onBlur={(e) => {
              selectProject(e.currentTarget.value.trim())
              setPathEditing(false)
            }}
          />
        }
      >
        <button
          type="button"
          class="dsc-cell dsc-cell--folder"
          classList={{ "dsc-cell--set": projectPath() !== "" }}
          title={projectPath() || "Choose the folder the agents work in"}
          onClick={() => void pickFolder()}
        >
          <ChromeIcon name="folder" size={14} />
          <span class="dsc-cell-text">{folderLabel()}</span>
        </button>
        <Show when={projectPath()}>
          <button type="button" class="dsc-clear" aria-label="Clear folder" title="Clear folder" onClick={clearFolder}>
            <ChromeIcon name="close" size={11} />
          </button>
        </Show>
      </Show>
    </>
  )

  return (
    <div class="ds-composer-wrap">
      <LiquidMetalFrame
        intensity={text().length > 0 ? 1 : 0.6}
        dock={dock}
        action={
          <ChromeButton variant="primary" class="ds-send" disabled={!demo() && !text().trim()} onClick={submit}>
            Start run
            <ChromeIcon name="send" size={14} />
          </ChromeButton>
        }
      >
        <textarea
          class="ds-composer-input"
          rows={3}
          autofocus
          placeholder={
            demo()
              ? "Describe what you want built, or just press Start run to watch a recorded demo."
              : "Describe what you want built. A big model plans it, small models do the typing."
          }
          value={text()}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={onKeyDown}
        />
      </LiquidMetalFrame>
      <HarnessSwitcher open={switcherOpen()} selected={harness()} onSelect={selectHarness} onClose={() => setSwitcherOpen(false)} />
    </div>
  )
}
