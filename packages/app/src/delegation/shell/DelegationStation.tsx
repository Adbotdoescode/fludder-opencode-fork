import "./delegation.css"
import { Show } from "solid-js"
import { DelegationScene } from "../scene/DelegationScene"
import { ChromeButton, ChromeChip, ChromeIconButton, ChromeTab } from "../fx/chrome"
import { Composer } from "./Composer"
import { ChatWindow } from "./ChatWindow"
import { EstimateModal } from "./EstimateModal"
import { Home } from "./Home"
import { NerdMode } from "./NerdMode"
import { SettingsModal } from "./SettingsModal"
import { StatsTab } from "./StatsTab"
import { WasteToasts } from "./WasteToasts"
import { BudgetWarning } from "./BudgetWarning"
import { ViewHint } from "./ViewHint"
import { LocationHint } from "./LocationHint"
import { cancelRun, resetRun, runActive, startRun, stopAll, useDelegation } from "./store"
import { closeChat, closePanel, openSettings, showHome, toggleChat, togglePanel, ui } from "./ui"

// In the macOS desktop app the window's traffic-light buttons sit in the top-left corner.
const MAC_APP = /Electron/.test(navigator.userAgent) && /Mac/.test(navigator.platform)

export function DelegationStation() {
  const state = useDelegation()
  // the composer steps aside as soon as a run exists, whether it was started here or opened from Home
  const docked = () => state.phase !== "idle"

  const onSubmit = (prompt: string, mode: "live" | "replay") => {
    void startRun(prompt, mode, { projectId: ui.project?.id ?? null })
  }

  // Demo mode: the premade showcase run (no tokens). Typed prompts always run live.
  const onDemo = () => {
    closePanel()
    closeChat()
    void startRun(
      "Build a solar-powered school energy dashboard: Rust sensor ingest, Python forecasting API, SolidJS web UI, and a deploy pipeline for the board's servers.",
      "replay",
      { projectId: null },
    )
  }

  const onNewRun = () => {
    resetRun()
    closePanel()
    closeChat()
  }

  const status = () => {
    if (state.estimate?.status === "pending") return { tone: "warn" as const, text: "Waiting for you", pulse: true }

    if (runActive()) return { tone: "info" as const, text: state.order.length > 1 ? "Agents working" : "Planning", pulse: true }

    if (state.phase === "error") return { tone: "danger" as const, text: state.error ?? "Something went wrong", pulse: false }

    if (state.stopped) return { tone: "danger" as const, text: "Stopped", pulse: false }

    if (state.phase === "done") return { tone: "ok" as const, text: "Finished", pulse: false }

    return null
  }

  return (
    <div class="ds-root" classList={{ "ds-root--mac-app": MAC_APP }}>
      <div class="ds-scene">
        <DelegationScene />
      </div>
      <header class="ds-bar ds-bar--left">
        <div class="cr ds-brand">
          <span class="ds-brand-drop" />
          Fludder
        </div>
        <ChromeButton icon="home" onClick={showHome}>
          Home
        </ChromeButton>
        <Show when={ui.project}>
          {(project) => (
            <ChromeChip tone="info" title={project().path || "No folder chosen"}>
              {project().name}
            </ChromeChip>
          )}
        </Show>
      </header>
      <div class="ds-bar ds-bar--right">
        <Show when={status()}>
          {(s) => (
            <ChromeChip tone={s().tone} pulse={s().pulse} class="ds-status-chip">
              {s().text}
            </ChromeChip>
          )}
        </Show>
        <Show when={runActive()}>
          <ChromeButton variant="danger" icon="stop" onClick={() => void stopAll()}>
            Stop all
          </ChromeButton>
        </Show>
        <Show when={docked() && !runActive()}>
          <ChromeButton variant="primary" icon="plus" onClick={onNewRun}>
            New run
          </ChromeButton>
        </Show>
        <Show when={!runActive()}>
          <ChromeButton icon="replay" onClick={onDemo} title="Play a premade run. Uses no tokens.">
            Demo mode
          </ChromeButton>
        </Show>
        <ChromeIconButton icon="gear" label="Settings" onClick={openSettings} />
      </div>
      <div class="ds-stage" classList={{ "ds-stage--docked": docked() }}>
        <h1 class="ds-title">Fludder</h1>
        <p class="ds-subtitle">Big model plans. Small models type. Less water, same code.</p>
        <Composer onSubmit={onSubmit} />
      </div>
      <StatsTab />
      <ChromeTab
        side="right"
        top="26vh"
        label="Chat"
        icon="chat"
        badge={state.logs.length}
        active={ui.chat.open}
        onClick={toggleChat}
      />
      <NerdMode open={ui.panel === "nerd"} onToggle={() => togglePanel("nerd")} />
      <ViewHint />
      <LocationHint />
      <WasteToasts />
      <BudgetWarning />
      <ChatWindow onNewRun={onNewRun} />
      <EstimateModal onCancel={() => void cancelRun().then(onNewRun)} />
      <SettingsModal />
      <Show when={ui.view === "home"}>
        <Home />
      </Show>
    </div>
  )
}
