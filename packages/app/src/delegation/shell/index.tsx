import { A } from "@solidjs/router"
import { DelegationScene } from "../scene"
import { Composer } from "./composer"
import { ChatTab } from "./drawer"
import { NerdMode } from "./nerd-mode"
import { Toasts } from "./toasts"
import { ViewHint } from "./view-hint"
import "./station.css"

export function DelegationStation() {
  return (
    <div class="ds-root">
      <div class="ds-scene">
        <DelegationScene />
      </div>
      <div class="ds-overlay">
        <div class="ds-brand">
          <div class="ds-title">Delegation Station</div>
          <A href="/home" class="ds-link">
            Open opencode ↗
          </A>
        </div>
        <Composer />
        <ChatTab />
        <NerdMode />
        <Toasts />
        <ViewHint />
      </div>
    </div>
  )
}

export default DelegationStation
