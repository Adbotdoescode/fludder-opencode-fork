import { createMemo, createSignal, Show } from "solid-js"
import { ChromeButton, ChromeModal, ChromeToggle } from "../fx/chrome"
import type { RunEstimate } from "../contracts"
import { setPref } from "./prefs"
import { approveRun, formatMl, formatTokens, formatUsd, relatable, useDelegation } from "./store"
import "./modals.css"

/** Shown while the engine is paused before agents are spawned. Continue approves the run; closing it cancels the run. */
export function EstimateModal(props: { onCancel: () => void }) {
  const state = useDelegation()
  const [dontAsk, setDontAsk] = createSignal(false)
  // keep the last estimate so the body does not go empty while the dialog closes
  const last = createMemo<RunEstimate | null>((prev) => state.estimate?.data ?? prev, null)

  function cancel() {
    props.onCancel()
  }

  function go() {
    if (dontAsk()) setPref("askBeforeRun", false)
    void approveRun()
  }

  return (
    <ChromeModal
      open={state.estimate?.status === "pending"}
      onClose={cancel}
      title="Ready to start?"
      subtitle="Agentic Fractaling sized this run. Here is what it should use"
      width={460}
      footer={
        <>
          <ChromeButton onClick={cancel}>Cancel</ChromeButton>
          <ChromeButton variant="primary" autofocus onClick={go}>
            Continue
          </ChromeButton>
        </>
      }
    >
      <Show when={last()}>
        {(d) => (
          <div class="cr-stack est-body">
            <p class="cr-body" style={{ "font-size": "15px", "line-height": "22px" }}>
              This run should use about <strong>{formatMl(d().expectedWaterMl)}</strong> of water ({relatable(d().expectedWaterMl)}) and cost about{" "}
              <strong>{formatUsd(d().expectedCostUsd)}</strong>
              <Show
                when={d().singleAgentWaterMl > d().expectedWaterMl}
                fallback={" — about the same as one big model doing it all."}
              >
                {" — "}
                <strong>{Math.round((1 - d().expectedWaterMl / d().singleAgentWaterMl) * 100)}% less</strong> than one big model doing it all.
              </Show>
            </p>
            <div class="cr-well cr-stack">
              <div class="cr-row">
                <span>Plan</span>
                <span>{planLine(d())}</span>
              </div>
              <div class="cr-row">
                <span>Expected tokens</span>
                <span class="cr-num">{formatTokens(d().expectedTokens)}</span>
              </div>
              <div class="cr-row">
                <span>One big model would use</span>
                <span class="cr-num">{formatMl(d().singleAgentWaterMl)}</span>
              </div>
            </div>
            <Show when={d().reason}>{(reason) => <div class="cr-caption">Why this size: {reason()}</div>}</Show>
            <ChromeToggle
              label="Don't ask again"
              hint="Start runs straight away. You can turn this back on in Settings."
              checked={dontAsk()}
              onChange={(next) => setDontAsk(next)}
            />
          </div>
        )}
      </Show>
    </ChromeModal>
  )
}

function planLine(d: RunEstimate) {
  if (d.size === "trivial") return d.workers === 0 ? "Trivial · answered directly" : "Trivial · one worker does it directly"
  const size = d.size.charAt(0).toUpperCase() + d.size.slice(1)

  return `${size} · ${d.domains} ${d.domains === 1 ? "team lead" : "team leads"}, ${d.workers} ${d.workers === 1 ? "worker" : "workers"}`
}
