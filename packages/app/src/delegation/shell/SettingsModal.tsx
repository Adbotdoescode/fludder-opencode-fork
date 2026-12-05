import { createEffect, For, on, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { ChromeButton, ChromeInput, ChromeModal, ChromeSegmented, ChromeToggle, createFlash } from "../fx/chrome"
import type { WaterConstants } from "../contracts"
import { HARNESSES } from "./HarnessSwitcher"
import { LocationSection } from "./LocationSection"
import { prefs, setPref } from "./prefs"
import { resetConstants, saveConstants, useDelegation } from "./store"
import { closeSettings, ui } from "./ui"
import "./modals.css"

export function SettingsModal() {
  const state = useDelegation()
  const [draft, setDraft] = createStore<Record<string, string>>({})
  const [view, setView] = createStore({ busy: false, error: null as string | null })
  const [saved, flash] = createFlash()

  fillDraft()
  createEffect(
    on(
      () => ui.settings,
      (open) => {
        if (!open) return
        fillDraft()
        setView("error", null)
      },
    ),
  )

  function fillDraft() {
    setDraft(Object.fromEntries(waterFields(state.constants).map((f) => [f.key, String(f.value)])))
  }

  const dirty = () => waterFields(state.constants).some((f) => Number(draft[f.key]) !== f.value)

  async function commit(request: Promise<string | null>) {
    setView({ busy: true, error: null })
    const error = await request
    setView("busy", false)

    if (error) {
      setView("error", error)

      return
    }

    fillDraft()
    flash()
  }

  async function save() {
    const invalid = Object.entries(draft).some(([key, text]) => {
      const n = Number(text)

      return text.trim() === "" || !Number.isFinite(n) || n < 0 || (n === 0 && (key === "exaggeration" || key === "budget"))
    })

    if (invalid) {
      setView("error", "Every value must be a number, zero or above.")

      return
    }

    await commit(
      saveConstants({
        baseMlPerOutputToken: Number(draft.out),
        baseMlPerInputToken: Number(draft.in),
        baseMlPerCachedToken: Number(draft.cached),
        exaggeration: Number(draft.exaggeration),
        weeklyBudgetMl: Number(draft.budget) * 1000,
        counterfactualBloat: Number(draft.bloat),
        modelWaterWeight: Object.fromEntries(Object.keys(state.constants.MODEL_WATER_WEIGHT).map((model) => [model, Number(draft[`weight:${model}`])])),
      }),
    )
  }

  return (
    <ChromeModal
      open={ui.settings}
      onClose={closeSettings}
      title="Settings"
      subtitle="Your map, how runs start and how water is counted"
      width={560}
      footer={
        <>
          <ChromeButton icon="reset" class="set-reset" disabled={view.busy} onClick={() => commit(resetConstants())}>
            Reset to defaults
          </ChromeButton>
          <ChromeButton onClick={closeSettings}>Close</ChromeButton>
          <ChromeButton variant="primary" disabled={view.busy || !dirty()} onClick={save}>
            Save water model
          </ChromeButton>
        </>
      }
    >
      <div class="cr-stack">
        <LocationSection />

        <section class="cr-stack">
          <div class="cr-caption">Before a run</div>
          <div class="cr-card">
            <div class="cr-stack">
              <ChromeToggle
                label="Ask before running"
                hint="Show the predicted water and cost, and wait for you to press Continue."
                checked={prefs.askBeforeRun}
                onChange={(v) => setPref("askBeforeRun", v)}
              />
            </div>
          </div>
        </section>

        <section class="cr-stack">
          <div class="cr-caption">Defaults</div>
          <div class="cr-card">
            <div class="cr-stack">
              <div class="cr-spread">
                <div class="cr-field">
                  <span class="cr-field-label">Start in</span>
                  <span class="cr-field-hint">Demo replay plays a recorded run and costs nothing. Live uses your Claude Code login.</span>
                </div>
                <ChromeSegmented
                  label="Default mode"
                  options={[
                    { id: "demo", label: "Demo replay", icon: "replay" },
                    { id: "live", label: "Live", icon: "bolt" },
                  ]}
                  value={prefs.defaultDemo ? "demo" : "live"}
                  onChange={(id) => setPref("defaultDemo", id === "demo")}
                />
              </div>
              <div class="cr-spread">
                <div class="cr-field">
                  <span class="cr-field-label">Coding tool</span>
                  <span class="cr-field-hint">The command-line tool the agents run in.</span>
                </div>
                <select
                  class="cr-input set-select"
                  aria-label="Coding tool"
                  value={prefs.defaultHarness}
                  onChange={(e) => setPref("defaultHarness", e.currentTarget.value)}
                >
                  <For each={HARNESSES}>
                    {(harness) => (
                      <option value={harness.id} disabled={!harness.enabled}>
                        {harness.enabled ? harness.label : `${harness.label} (coming soon)`}
                      </option>
                    )}
                  </For>
                </select>
              </div>
              <div class="cr-spread">
                <div class="cr-field">
                  <span class="cr-field-label">Storm threshold</span>
                  <span class="cr-field-hint">Clouds turn into thunderclouds when more than this many agents are working at once.</span>
                </div>
                <input
                  class="cr-input set-select"
                  type="number"
                  min="1"
                  max="64"
                  step="1"
                  aria-label="Storm threshold"
                  style={{ width: "88px" }}
                  value={prefs.stormThreshold}
                  onChange={(e) => {
                    const n = Number(e.currentTarget.value)
                    if (Number.isFinite(n)) setPref("stormThreshold", Math.min(64, Math.max(1, Math.round(n))))
                  }}
                />
              </div>
            </div>
          </div>
        </section>

        <section class="cr-stack">
          <div class="cr-caption">Water model</div>
          <div class="cr-caption">For people who want to check or change the maths. Saved changes apply to every new water reading.</div>
          <div class="cr-card">
            <div class="cr-stack">
              <div class="set-grid">
                <For each={waterFields(state.constants)}>
                  {(f) => (
                    <ChromeInput
                      label={f.label}
                      hint={f.hint}
                      type="number"
                      step="any"
                      min="0"
                      value={draft[f.key]}
                      onInput={(e) => setDraft(f.key, e.currentTarget.value)}
                    />
                  )}
                </For>
              </div>
              <Show when={view.error}>{(message) => <div class="cr-caption" style={{ color: "var(--cr-danger)" }}>{message()}</div>}</Show>
              <Show when={!view.error && saved()}>
                <div class="cr-caption" style={{ color: "var(--cr-ok)" }}>
                  Saved
                </div>
              </Show>
            </div>
          </div>
        </section>
      </div>
    </ChromeModal>
  )
}

/** The water-model fields, as the engine names them. Budget is shown in litres and saved in mL. */
function waterFields(c: WaterConstants) {
  return [
    { key: "out", label: "Water per written token (mL)", hint: "BASE_ML_PER_OUTPUT_TOKEN", value: c.BASE_ML_PER_OUTPUT_TOKEN },
    { key: "in", label: "Water per read token (mL)", hint: "BASE_ML_PER_INPUT_TOKEN", value: c.BASE_ML_PER_INPUT_TOKEN },
    { key: "cached", label: "Water per cached token (mL)", hint: "BASE_ML_PER_CACHED_TOKEN", value: c.BASE_ML_PER_CACHED_TOKEN },
    { key: "exaggeration", label: "Exaggeration (×)", hint: "EXAGGERATION: keeps estimates on the high side", value: c.EXAGGERATION },
    {
      key: "budget",
      label: "Daily budget (litres)",
      hint: "The school is fully flooded when today's total water use reaches this",
      value: c.WEEKLY_BUDGET_ML / 1000,
    },
    { key: "bloat", label: "Single-agent bloat (×)", hint: "COUNTERFACTUAL_BLOAT: extra re-reading by one big model", value: c.COUNTERFACTUAL_BLOAT },
    ...Object.entries(c.MODEL_WATER_WEIGHT).map(([model, value]) => ({
      key: `weight:${model}`,
      label: `${model.charAt(0).toUpperCase()}${model.slice(1)} weight (×)`,
      hint: "MODEL_WATER_WEIGHT",
      value,
    })),
  ]
}
