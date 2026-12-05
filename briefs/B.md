YOUR DOMAIN: B, APP SHELL AND OPENCODE INTEGRATION (SolidJS)
Lead: Opus 5.5, high effort. Workers: Haiku. Directories: packages/app/src/delegation/shell/, plus the minimal route and nav edits needed in packages/app to make this view the home screen. Rebranding strings go in packages/app only. Also allowed: packages/desktop only for the minimal change needed so the Mac desktop app opens on the Delegation Station screen (see item 9).

1. Add a "Delegation Station" route and make it the default landing screen. Leave opencode's existing session UI reachable from its normal navigation. Follow the existing patterns in packages/app/src (home/, session/, composer/).

2. Chat start state: a centered chat composer wrapped in LiquidMetalFrame, with a placeholder until Domain D delivers. Reuse opencode's composer pieces where that's quick. Submitting a prompt POSTs to /runs. A "Demo" toggle sends mode "replay". The 3D scene (Domain C) sits behind the composer as the full-screen background from the start, showing calm clear sky over the school.
   Import DelegationScene from ../scene/DelegationScene; if that file doesn't exist yet when you check, create a stub only at shell/scene-fallback.tsx and import that instead, noting it in your report (do NOT write into scene/). Same for fx: placeholder at shell/frame-fallback.tsx; if packages/app/src/delegation/fx/index.ts exists at check time, import LiquidMetalFrame from there instead. Demo toggle defaults ON (replay) so a demo works with no credentials.

3. After the prompt is sent, animate the chat panel sliding off to a slim tab on the right edge. Clicking the tab reopens it as a side drawer showing the prompt and the log events.

4. Write an event store: one SSE subscription, kept as a Solid store of nodes, per-node usage, water totals and escalations. Export a hook or accessor that Domain C reads. (Exact shape in SHARED CONTRACTS: shell/store.ts, useDelegation(), startRun(). Per-node waterMl: compute client-side with the same constants fetched from GET /water/constants. Use EventSource; engine URL from contracts.ts ENGINE_URL.)

5. Nerd Mode: a tab on the right edge labelled NERD MODE. It opens a partial-height side panel (not full screen) styled after the micrographics reference. That means pale grey rounded cards, a large grotesk title, small monospaced uppercase label/value rows (TOKENS IN, TOKENS OUT, CACHE, COST, WATER, SAVED VS SINGLE AGENT, WEEKLY BUDGET), one dotted activity chart of tokens over time with a single red highlight, and a morse-like row of dots and bars as decoration. Show per-model totals and the water constants with their sources from GET /water/constants.

6. Waste notifications, Dime Defender style: small toasts at water thresholds. Examples: "That run just used 4 water bottles (2.0 L)" and "Equivalent to a 5-minute shower". At most one toast every 20 seconds.

7. Small view hint at the bottom center: "TOP VIEW · click the sky to tilt" or "STREET VIEW · click the sky to look down". It reflects the camera mode exported by Domain C, and clicking it toggles that mode too.

8. Your single check: typecheck packages/app, start the web dev server against the engine in replay mode, confirm the screens show up and the transitions run, and stop.
   (The engine may not be ready when you check; then just confirm the start screen renders with the dev server via curl of the page and a vite compile without errors, and report.)

9. OWNER REQUIREMENT, Mac app: the owner wants this to run as an application on their Mac. Find how packages/desktop (Electron) loads packages/app (dev script and which route it opens). Make sure the desktop app lands on the Delegation Station route too (normally automatic once it's the default route; only edit packages/desktop if it hard-codes another start route). In your report give the exact command to launch the desktop app in dev, and note any CSP in the desktop/app that would block http://localhost:8787 (fetch + EventSource) and fix it minimally if so.
