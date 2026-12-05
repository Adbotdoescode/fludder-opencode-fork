// Choices that belong to this browser, not to a run: kept in localStorage.
import { createStore } from "solid-js/store"

export type Prefs = {
  /** pause at the estimate and ask before agents are spawned */
  askBeforeRun: boolean
  defaultHarness: string
  /** start the composer in demo replay (true) or live (false) */
  defaultDemo: boolean
  /** storm mode starts when more than this many agents work at once */
  stormThreshold: number
  /** the first-run "Put your own place under the clouds" hint was dismissed or its build finished */
  locationHintSeen: boolean
}

const KEY = "ff.prefs.v2"

function read(): Prefs {
  const fallback: Prefs = { askBeforeRun: true, defaultHarness: localStorage.getItem("ds.harness") ?? "claude-code", defaultDemo: false, stormThreshold: 6, locationHintSeen: false }
  const raw = localStorage.getItem(KEY)

  if (!raw) return fallback

  try {
    return { ...fallback, ...(JSON.parse(raw) as Partial<Prefs>) }
  } catch {
    return fallback
  }
}

const [store, setStore] = createStore<Prefs>(read())

export const prefs: Prefs = store

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  setStore(key, value)
  localStorage.setItem(KEY, JSON.stringify(store))
}
