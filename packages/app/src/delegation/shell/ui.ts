// Which chrome is showing over the scene. One store so any component (a cloud's hover card, Home, a tab) can open another.
import { createStore } from "solid-js/store"

export type SidePanel = "none" | "nerd" | "stats"

export type ActiveProject = { id: string; name: string; path: string }

const [store, setStore] = createStore({
  view: "station" as "station" | "home",
  panel: "none" as SidePanel,
  settings: false,
  /** thread: "all" = the whole run, otherwise an agent (node) id. runId null = the run on screen. */
  chat: { open: false, runId: null as string | null, thread: "all" },
  project: null as ActiveProject | null,
})

export const ui = store

export function showHome() {
  setStore({ view: "home", panel: "none" })
}

export function showStation() {
  setStore("view", "station")
}

export function togglePanel(panel: Exclude<SidePanel, "none">) {
  setStore("panel", store.panel === panel ? "none" : panel)
}

export function closePanel() {
  setStore("panel", "none")
}

export function openSettings() {
  setStore("settings", true)
}

export function closeSettings() {
  setStore("settings", false)
}

/** Open the chat window on a thread of the run on screen, or on another run when runId is given. */
export function openChat(thread = "all", runId: string | null = null) {
  setStore("chat", { open: true, runId, thread })
}

export function selectChat(thread: string, runId: string | null) {
  setStore("chat", { thread, runId })
}

export function closeChat() {
  setStore("chat", "open", false)
}

export function toggleChat() {
  if (store.chat.open) return closeChat()
  openChat(store.chat.thread, store.chat.runId)
}

export function setProject(project: ActiveProject | null) {
  setStore("project", project)
}
