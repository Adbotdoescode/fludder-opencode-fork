// "Any location": the saved 3D backgrounds, which one is showing, and the build job that makes a new one.
// The engine geocodes the place, fetches its OpenStreetMap features and asks the connected agent for the creative
// part (hero building, heights, palette); the scene builds the geometry from the result (scene/osm-city.ts).
// Iroquois Ridge is bundled with the app, so it is always available, engine or not.
import { createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { ENGINE_URL } from "../contracts"
import type { LocationScene } from "../scene/location-scene"

export const EXAMPLE_ID = "iroquois-ridge"

export const EXAMPLE_NAME = "Iroquois Ridge High School (example)"

export type LocationMeta = {
  id: string
  /** short display name, e.g. "CN Tower" */
  name: string
  /** what the user typed */
  query: string
  /** the geocoder's full address line */
  address: string
  lat: number
  lon: number
  createdAt: number
  buildings: number
  /** name of the hero building the map is centred on */
  hero: string
  /** "agent" when the connected agent styled it, "heuristic" when it failed and defaults were used */
  source: "agent" | "heuristic"
  /** one sentence from the agent about the place */
  note: string
  costUsd: number
  waterMl: number
  tokens: number
}

export type LocationStage = "geocoding" | "fetching" | "agent" | "building" | "done" | "error"

export type LocationJob = {
  id: string
  query: string
  stage: LocationStage
  /** plain-language progress line, e.g. "Asking your agent to style 412 buildings" */
  label: string
  /** set when stage is "error" */
  error: string | null
}

export type LocationEstimate = { costUsd: number; waterMl: number; tokens: number }

export type LocationsState = {
  saved: LocationMeta[]
  /** id of the location on screen: EXAMPLE_ID or a saved location's id */
  active: string
  /** true while the active location's map is being fetched */
  loading: boolean
  /** the build in progress, or the last one that failed; null otherwise */
  job: LocationJob | null
  /** what one build is expected to cost on the connected agent */
  estimate: LocationEstimate | null
  /** false when the engine could not be reached; building needs it */
  online: boolean
}

type ProgressEvent = { stage: LocationStage; label?: string; message?: string; location?: LocationMeta }

const HINT_KEY = "ff.location.active"

const [state, setState] = createStore<LocationsState>({
  saved: [],
  active: EXAMPLE_ID,
  // a remembered custom location is fetched before the first city is built, so the example does not flash first
  loading: (localStorage.getItem(HINT_KEY) ?? EXAMPLE_ID) !== EXAMPLE_ID,
  job: null,
  estimate: null,
  online: true,
})

// The map itself stays out of the store: it is a few hundred kB of plain arrays that must not be proxied.
const [scene, setScene] = createSignal<LocationScene | null>(null)

let source: EventSource | undefined

export const locations: LocationsState = state

/** The custom map on screen, or null while Iroquois Ridge is showing. */
export const locationScene = scene

export function activeLocationName() {
  if (state.active === EXAMPLE_ID) return EXAMPLE_NAME

  return state.saved.find((l) => l.id === state.active)?.name ?? EXAMPLE_NAME
}

export function locationBuilding() {
  return state.job !== null && state.job.stage !== "error" && state.job.stage !== "done"
}

function showExample() {
  localStorage.setItem(HINT_KEY, EXAMPLE_ID)
  setScene(null)
  setState({ active: EXAMPLE_ID, loading: false })
}

async function show(id: string) {
  if (id === EXAMPLE_ID) return showExample()
  setState("loading", true)
  const data = await fetch(`${ENGINE_URL}/locations/${id}/scene`)
    .then((r) => (r.ok ? (r.json() as Promise<LocationScene>) : null))
    .catch(() => null)

  if (!data) return showExample()
  localStorage.setItem(HINT_KEY, id)
  setScene(data)
  setState({ active: id, loading: false })
}

/** Load the saved list and the engine's active location. Safe to call again; falls back to the example offline. */
export async function refreshLocations() {
  const json = await fetch(`${ENGINE_URL}/locations`)
    .then((r) => (r.ok ? (r.json() as Promise<{ locations: LocationMeta[]; active: string; estimate: LocationEstimate }>) : null))
    .catch(() => null)

  if (!json) {
    setState("online", false)

    if (state.loading) showExample()

    return
  }

  setState({ saved: json.locations, estimate: json.estimate, online: true })

  if (json.active !== state.active || state.loading) await show(json.active)
}

/** Show a saved location (or EXAMPLE_ID) and remember the choice on the engine. Resolves to an error message or null. */
export async function switchLocation(id: string): Promise<string | null> {
  const saved = await fetch(`${ENGINE_URL}/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ activeLocation: id }),
  })
    .then((r) => r.ok)
    .catch(() => false)

  // the example is bundled, so switching back to it works without the engine
  if (!saved && id !== EXAMPLE_ID) return `The engine is not reachable at ${ENGINE_URL}`
  await show(id)

  return state.active === id ? null : "That location could not be loaded"
}

export async function deleteLocation(id: string): Promise<string | null> {
  const ok = await fetch(`${ENGINE_URL}/locations/${id}`, { method: "DELETE" })
    .then((r) => r.ok)
    .catch(() => false)

  if (!ok) return "That location could not be deleted"

  if (state.active === id) showExample()
  setState("saved", (list) => list.filter((l) => l.id !== id))

  return null
}

/** Start building a background for a place. Progress lands in `locations.job`; the new map is shown when it is done. */
export async function buildLocation(query: string): Promise<void> {
  const text = query.trim()

  if (!text || locationBuilding()) return
  setState("job", { id: "", query: text, stage: "geocoding", label: "Finding the place", error: null })
  const created = await fetch(`${ENGINE_URL}/locations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: text }),
  })
    .then((r) => (r.ok ? (r.json() as Promise<{ id: string }>) : null))
    .catch(() => null)

  if (!created) return fail(`The engine is not reachable at ${ENGINE_URL}`)
  setState("job", "id", created.id)
  const es = new EventSource(`${ENGINE_URL}/locations/${created.id}/events`)
  source = es
  es.onmessage = (m) => {
    const event = JSON.parse(m.data) as ProgressEvent

    if (event.stage === "error") {
      closeSource()

      return fail(event.message ?? "The build failed")
    }

    if (event.stage !== "done") return setState("job", { stage: event.stage, label: event.label ?? event.stage })
    closeSource()
    const built = event.location

    if (!built) return fail("The build finished without a location")
    setState("saved", (list) => [built, ...list.filter((l) => l.id !== built.id)])
    setState("job", null)
    // then refresh: the cost estimate is an average of real builds, and this one just changed it
    void switchLocation(built.id).then(refreshLocations)
  }

  // closing on error stops the browser's auto-reconnect, which would replay the whole job
  es.onerror = () => {
    closeSource()
    fail("Lost connection to the engine")
  }
}

/** Stop the build in progress (or clear a failed one). */
export async function cancelLocationBuild(): Promise<void> {
  const job = state.job

  if (!job) return
  closeSource()
  setState("job", null)

  if (job.id && job.stage !== "error") await fetch(`${ENGINE_URL}/locations/${job.id}/cancel`, { method: "POST" }).catch(() => undefined)
}

function fail(message: string) {
  if (state.job) setState("job", { stage: "error", error: message })
}

function closeSource() {
  source?.close()
  source = undefined
}

void refreshLocations()
