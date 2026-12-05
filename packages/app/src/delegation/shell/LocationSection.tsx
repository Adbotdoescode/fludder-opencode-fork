import { createEffect, createSignal, For, on, Show } from "solid-js"
import { ChromeButton, ChromeChip, ChromeIconButton } from "../fx/chrome"
import {
  EXAMPLE_ID,
  EXAMPLE_NAME,
  activeLocationName,
  buildLocation,
  cancelLocationBuild,
  deleteLocation,
  locationBuilding,
  locations,
  refreshLocations,
  switchLocation,
} from "./locations"
import type { LocationJob } from "./locations"
import { formatMl, formatUsd } from "./store"
import { ui } from "./ui"
import "./location.css"

const STAGE_NAMES = {
  geocoding: "Finding the place",
  fetching: "Fetching the map",
  agent: "Asking your agent",
  building: "Building",
  done: "Done",
  error: "Failed",
}

export function LocationSection() {
  const [error, setError] = createSignal<string | null>(null)

  createEffect(
    on(
      () => ui.settings,
      (open) => {
        if (open) void refreshLocations()
      },
    ),
  )

  const current = () => locations.saved.find((l) => l.id === locations.active)
  const rows = () => [
    { id: EXAMPLE_ID, name: EXAMPLE_NAME, hint: "Built in. Works offline." },
    ...locations.saved.map((l) => ({
      id: l.id,
      name: l.name,
      hint: `${l.buildings} buildings · centred on ${l.hero}${l.source === "agent" ? " · styled by your agent" : " · default styling"}`,
    })),
  ]

  return (
    <section class="cr-stack">
      <div class="cr-caption">Location</div>
      <div class="cr-caption">The 3D map under the clouds. Type any place and your connected agent builds it from OpenStreetMap.</div>
      <div class="cr-card">
        <div class="cr-stack">
          <div class="loc-row">
            <div class="cr-field loc-text">
              <span class="cr-field-label">Showing now</span>
              <Show when={current()}>
                {(l) => (
                  <span class="cr-field-hint cr-truncate" title={l().address}>
                    {l().address}
                  </span>
                )}
              </Show>
            </div>
            <ChromeChip tone="info" pulse={locations.loading}>
              {activeLocationName()}
            </ChromeChip>
          </div>
          <div class="loc-list">
            <For each={rows()}>
              {(row) => (
                <div class="loc-row">
                  <div class="loc-text">
                    <span class="cr-field-label cr-truncate" title={row.name}>
                      {row.name}
                    </span>
                    <span class="cr-field-hint cr-truncate" title={row.hint}>
                      {row.hint}
                    </span>
                  </div>
                  <div class="loc-actions">
                    <Show
                      when={locations.active === row.id}
                      fallback={
                        <ChromeButton
                          size="sm"
                          disabled={locationBuilding() || locations.loading}
                          onClick={() => void switchLocation(row.id).then((message) => setError(message))}
                        >
                          Use
                        </ChromeButton>
                      }
                    >
                      <ChromeChip tone="ok">In use</ChromeChip>
                    </Show>
                    <Show when={row.id !== EXAMPLE_ID}>
                      <ChromeIconButton
                        icon="trash"
                        label={`Delete ${row.name}`}
                        plain
                        disabled={locationBuilding() || locations.loading}
                        onClick={() => void deleteLocation(row.id).then((message) => setError(message))}
                      />
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>
          <LocationBuildForm />
          <div class="cr-field-hint">An address, a school, a landmark, or latitude,longitude. For example: CN Tower, Toronto</div>
          <Show
            when={locations.online}
            fallback={
              <div class="cr-field-hint" style={{ color: "var(--cr-danger)" }}>
                The engine is not running, so new places cannot be built. Saved choice: Iroquois Ridge still works.
              </div>
            }
          >
            <Show when={locations.estimate}>
              {(estimate) => (
                <div class="cr-field-hint">
                  {`One build costs about ${formatUsd(estimate().costUsd)} and ${formatMl(estimate().waterMl)} of water on your agent (${Math.round(estimate().tokens / 1000)}k tokens). Map data is free, © OpenStreetMap contributors.`}
                </div>
              )}
            </Show>
          </Show>
          <LocationProgress />
          <Show when={error()}>{(message) => <div class="cr-caption" style={{ color: "var(--cr-danger)" }}>{message()}</div>}</Show>
        </div>
      </div>
    </section>
  )
}

/** The place field and Build button. Shared by the Settings section and the first-run hint. */
export function LocationBuildForm(props: { onBuild?: () => void }) {
  const [text, setText] = createSignal("")
  const ready = () => text().trim() !== "" && !locationBuilding() && locations.online

  return (
    <form
      class="loc-build"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready()) return
        const query = text().trim()
        setText("")
        // buildLocation sets the job synchronously, so the caller sees a build in progress when onBuild runs
        void buildLocation(query)
        props.onBuild?.()
      }}
    >
      <input
        class="cr-input"
        type="text"
        placeholder="Type a place…"
        aria-label="Place to build"
        maxLength={120}
        value={text()}
        onInput={(event) => setText(event.currentTarget.value)}
      />
      <ChromeButton type="submit" variant="primary" icon="plus" disabled={!ready()}>
        Build
      </ChromeButton>
    </form>
  )
}

/** One line for the build in progress, or the last one that failed. Renders nothing when there is no job. */
export function LocationProgress() {
  return (
    <Show when={locations.job}>
      {(job) => (
        <div class="cr-spread loc-progress">
          <div class="loc-progress-text">
            <ChromeChip tone={job().stage === "error" ? "danger" : "info"} pulse={locationBuilding()}>
              {STAGE_NAMES[job().stage]}
            </ChromeChip>
            <span class="cr-field-hint cr-truncate" title={jobDetail(job())}>
              {jobDetail(job())}
            </span>
          </div>
          <ChromeButton size="sm" icon={job().stage === "error" ? undefined : "stop"} onClick={() => void cancelLocationBuild()}>
            {job().stage === "error" ? "Dismiss" : "Cancel"}
          </ChromeButton>
        </div>
      )}
    </Show>
  )
}

function jobDetail(job: LocationJob) {
  return job.stage === "error" ? (job.error ?? job.label) : job.label
}
