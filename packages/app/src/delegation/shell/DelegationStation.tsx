import "./delegation.css"
import { createSignal, Show } from "solid-js"
import { A } from "@solidjs/router"
import { DelegationScene } from "../scene/DelegationScene"
import { Composer } from "./Composer"
import { ChatDrawer } from "./ChatDrawer"
import { NerdMode } from "./NerdMode"
import { WasteToasts } from "./WasteToasts"
import { ViewHint } from "./ViewHint"
import { resetRun, startRun } from "./store"

export function DelegationStation() {
  const [sent, setSent] = createSignal(false)
  const [panel, setPanel] = createSignal<"none" | "chat" | "nerd">("none")

  const onSubmit = (prompt: string, mode: "live" | "replay") => {
    setSent(true)
    void startRun(prompt, mode)
  }

  const onNewPrompt = () => {
    resetRun()
    setPanel("none")
    setSent(false)
  }

  const toggle = (p: "chat" | "nerd") => setPanel(panel() === p ? "none" : p)

  return (
    <div class="ds-root">
      <div class="ds-scene">
        <DelegationScene />
      </div>
      <header class="ds-brand">
        <span class="ds-brand-mark">DELEGATION STATION</span>
        <A class="ds-brand-link" href="/home">
          OpenCode sessions →
        </A>
      </header>
      <div class="ds-stage" classList={{ "ds-stage--docked": sent() }}>
        <h1 class="ds-title">Delegation Station</h1>
        <p class="ds-subtitle">Big model plans. Small models type. Less water, same code.</p>
        <Composer onSubmit={onSubmit} />
      </div>
      <Show when={sent()}>
        <ChatDrawer open={panel() === "chat"} onToggle={() => toggle("chat")} onNewPrompt={onNewPrompt} />
      </Show>
      <NerdMode open={panel() === "nerd"} onToggle={() => toggle("nerd")} />
      <ViewHint />
      <WasteToasts />
    </div>
  )
}
