import { createEffect, createSignal, Show } from "solid-js"
import { ChromeIconButton } from "../fx/chrome"
import { LocationBuildForm, LocationProgress } from "./LocationSection"
import { locations } from "./locations"
import { prefs, setPref } from "./prefs"
import { useDelegation } from "./store"
import "./location.css"

export function LocationHint() {
  const state = useDelegation()
  const [fromHint, setFromHint] = createSignal(false)
  const firstRun = () => !prefs.locationHintSeen && locations.saved.length === 0 && locations.online && state.phase === "idle"

  // the build this hint started has finished: the first custom map is in, so the hint is done
  createEffect(() => {
    if (!fromHint() || locations.job !== null || locations.saved.length === 0) return
    setFromHint(false)
    setPref("locationHintSeen", true)
  })

  return (
    <Show when={firstRun() || (fromHint() && locations.job !== null)}>
      <div class="cr cr-panel cr--lift loc-hint">
        <div class="cr-spread">
          <span class="cr-field-label">Put your own place under the clouds</span>
          <ChromeIconButton
            icon="close"
            label="Dismiss"
            plain
            onClick={() => {
              setFromHint(false)
              setPref("locationHintSeen", true)
            }}
          />
        </div>
        <div class="cr-field-hint">Type your school, street or a landmark. Your agent builds the 3D map.</div>
        <LocationBuildForm onBuild={() => setFromHint(true)} />
        <LocationProgress />
      </div>
    </Show>
  )
}
