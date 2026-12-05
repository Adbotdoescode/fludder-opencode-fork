import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { LiquidMetalFrame } from "../fx"
import { usePlatform } from "@/runtime/platform/platform"
import { HarnessSwitcher, HARNESSES } from "./HarnessSwitcher"
import { folderName, setRunOptions } from "./store"

const DEFAULT_PROMPT =
  "Build a carpool-matching web app for Iroquois Ridge High School: Rust backend, React front end, Python data pipeline."

export function Composer(props: {
  onSubmit: (prompt: string, mode: "live" | "replay", opts: { harness: string; projectPath: string }) => void
}) {
  const platform = usePlatform()
  const [text, setText] = createSignal("")
  const [demo, setDemo] = createSignal(false)
  const [harness, setHarnessState] = createSignal(localStorage.getItem("ds.harness") ?? "claude-code")
  const [projectPath, setProjectPathState] = createSignal(localStorage.getItem("ds.projectPath") ?? "")
  const [switcherOpen, setSwitcherOpen] = createSignal(false)
  const [pathEditing, setPathEditing] = createSignal(false)
  let wrap!: HTMLDivElement

  const selectHarness = (id: string) => {
    localStorage.setItem("ds.harness", id)
    setHarnessState(id)
  }

  const selectProject = (path: string) => {
    localStorage.setItem("ds.projectPath", path)
    setProjectPathState(path)
  }

  const toggleSwitcher = () => setSwitcherOpen(!switcherOpen())

  onMount(() => {
    wrap.addEventListener("lm-plus", toggleSwitcher)
    onCleanup(() => wrap.removeEventListener("lm-plus", toggleSwitcher))
  })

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

  return (
    <div class="ds-composer-wrap" ref={wrap}>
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
            <div class="ds-composer-chips">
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
              <button type="button" class="ds-chip ds-chip--harness" onClick={toggleSwitcher}>
                <span class="ds-chip-dot" />
                {HARNESSES.find((h) => h.id === harness())?.label ?? harness()}
              </button>
              <Show
                when={!pathEditing()}
                fallback={
                  <input
                    class="ds-path-input"
                    placeholder="/absolute/path/to/project"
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
                  class="ds-chip ds-chip--folder"
                  title={projectPath() || "Choose project folder"}
                  onClick={() => void pickFolder()}
                >
                  {projectPath() ? `📁 ${folderName(projectPath())}` : "FOLDER"}
                  <Show when={projectPath()}>
                    <span
                      class="ds-chip-x"
                      aria-label="Clear folder"
                      onClick={(e) => {
                        e.stopPropagation()
                        selectProject("")
                      }}
                    >
                      ×
                    </span>
                  </Show>
                </button>
              </Show>
            </div>
            <button class="ds-send" disabled={!demo() && !text().trim()} onClick={submit}>
              Delegate →
            </button>
          </div>
        </div>
      </LiquidMetalFrame>
      <HarnessSwitcher
        open={switcherOpen()}
        selected={harness()}
        onSelect={selectHarness}
        onClose={() => setSwitcherOpen(false)}
      />
    </div>
  )
}
