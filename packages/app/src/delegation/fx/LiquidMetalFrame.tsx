// Domain D: liquid-metal chrome frame around the chat composer.
//
// The rim is a 2.5px ring of layered conic gradients. A rAF loop advances two counter-rotating gradient angles at
// a wandering speed and moves a specular glint to the pointer, so the chrome appears to reflect moving water.
import { onCleanup, onMount, Show } from "solid-js"
import type { LiquidMetalFrameProps } from "../contracts"

const css = `
.dsfx-lm {
  --lm-a: 0; --lm-b: 0; --lm-cx: 50%; --lm-cy: 50%; --lm-px: 0; --lm-py: 0; --lm-near: 0; --lm-i: 0.5;
  position: relative;
  width: min(720px, 92vw);
  font-family: ui-sans-serif, system-ui, -apple-system, "Inter", sans-serif;
  color: #1b2330;
}
.dsfx-lm-grid {
  position: absolute; inset: -46px -68px; pointer-events: none;
  background-image:
    linear-gradient(rgba(255,255,255,.3) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,.3) 1px, transparent 1px),
    linear-gradient(rgba(255,255,255,.13) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,.13) 1px, transparent 1px);
  background-size: 92px 92px, 92px 92px, 23px 23px, 23px 23px;
  background-position: 22px 0, 22px 0, 22px 0, 22px 0;
  -webkit-mask-image: radial-gradient(ellipse 58% 70% at 50% 50%, #000 30%, transparent 100%);
  mask-image: radial-gradient(ellipse 58% 70% at 50% 50%, #000 30%, transparent 100%);
}
/* construction guides: the frame's own edges extended past its corners, with registration ticks */
.dsfx-lm-guides { position: absolute; inset: 0; pointer-events: none; }
.dsfx-lm-guides::before, .dsfx-lm-guides::after { content: ""; position: absolute; }
.dsfx-lm-guides::before {
  left: -58px; right: -58px; top: 0; bottom: 0;
  border-top: 1px dashed rgba(40,60,95,.28); border-bottom: 1px dashed rgba(40,60,95,.28);
}
.dsfx-lm-guides::after {
  top: -36px; bottom: -36px; left: 30px; right: 30px;
  border-left: 1px dashed rgba(40,60,95,.22); border-right: 1px dashed rgba(40,60,95,.22);
}
.dsfx-lm-tick { position: absolute; width: 9px; height: 9px; pointer-events: none;
  background:
    linear-gradient(rgba(30,48,80,.6), rgba(30,48,80,.6)) center / 9px 1px no-repeat,
    linear-gradient(rgba(30,48,80,.6), rgba(30,48,80,.6)) center / 1px 9px no-repeat;
}
.dsfx-lm-rim {
  position: relative; border-radius: 30px; padding: 2.5px;
  background:
    radial-gradient(150px circle at calc(var(--lm-px) * 1px) calc(var(--lm-py) * 1px),
      rgba(255,255,255,calc(.98 * var(--lm-near))) 0%,
      rgba(168,236,255,calc(.6 * var(--lm-near))) 30%,
      rgba(255,196,240,calc(.28 * var(--lm-near))) 52%,
      transparent 72%),
    conic-gradient(from calc(var(--lm-b) * 1deg) at 50% 50%,
      transparent 0deg, rgba(255,255,255,calc(.5 + .5 * var(--lm-i))) 7deg, transparent 19deg,
      transparent 148deg, rgba(186,242,255,calc(.4 + .5 * var(--lm-i))) 161deg, transparent 176deg,
      transparent 296deg, rgba(255,218,248,calc(.3 + .5 * var(--lm-i))) 307deg, transparent 322deg,
      transparent 360deg),
    conic-gradient(from calc(var(--lm-a) * 1deg) at var(--lm-cx) var(--lm-cy),
      #6f7885 0deg, #f9fbff 22deg, #aab4c2 48deg, #39414d 80deg, #cfd6e0 104deg,
      #ffffff 120deg, #9ee7ff 128deg, #f4c6ff 136deg, #fff3c4 143deg, #8e98a8 160deg,
      #2f3742 200deg, #dfe5ee 228deg, #ffffff 242deg, #b8f5e6 250deg, #c3ccff 258deg,
      #7b8594 285deg, #e9edf3 318deg, #555e6b 342deg, #6f7885 360deg);
  box-shadow:
    0 0 0 .5px rgba(24,32,48,.55),
    0 1px 1px rgba(20,30,50,.3),
    0 8px 22px rgba(20,30,50,.24),
    0 26px 60px rgba(20,30,50,.2);
}
.dsfx-lm-pane {
  position: relative; display: flex; align-items: flex-end; gap: 10px;
  min-height: 56px; box-sizing: border-box; padding: 9px 14px 9px 9px; border-radius: 27.5px;
  background: linear-gradient(180deg, #f8f9fc 0%, #eef0f5 60%, #e6e9ef 100%);
  box-shadow:
    inset 0 1px 0 rgba(255,255,255,.95),
    inset 0 0 0 .5px rgba(60,72,95,.35),
    inset 0 -2px 5px rgba(120,135,160,.22),
    inset 0 3px 7px rgba(255,255,255,.7);
}
.dsfx-lm-plus {
  position: relative; flex: none; width: 38px; height: 38px; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
  background: conic-gradient(from calc(var(--lm-b) * -1.6deg + 40deg),
    #7d8794, #ffffff 40deg, #a9e9ff 58deg, #b3bcc9 95deg, #3a424e 150deg, #e7ebf1 205deg,
    #ffffff 230deg, #f6caff 246deg, #8f99a8 290deg, #4a5360 330deg, #7d8794 360deg);
  box-shadow: 0 0 0 .5px rgba(24,32,48,.5), 0 2px 4px rgba(30,40,60,.3), 0 7px 14px rgba(30,40,60,.16);
  transition: transform .15s ease;
}
.dsfx-lm-plus::before {
  content: ""; position: absolute; inset: 2.5px; border-radius: 50%;
  background: radial-gradient(circle at 35% 28%, #ffffff 0%, #f1f3f7 45%, #dde1e8 100%);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.95), inset 0 -2px 3px rgba(110,125,150,.3), 0 0 0 .5px rgba(60,72,95,.4);
}
.dsfx-lm-plus::after {
  content: ""; position: absolute; inset: 0; border-radius: 50%;
  background:
    linear-gradient(#3b4658, #3b4658) center / 13px 1.6px no-repeat,
    linear-gradient(#3b4658, #3b4658) center / 1.6px 13px no-repeat;
}
.dsfx-lm-plus:hover { transform: translateY(-1px); }
.dsfx-lm-plus:active { transform: translateY(.5px) scale(.97); }
.dsfx-lm-content { flex: 1; min-width: 0; align-self: center; }

/* Docked layout: the controls sit in a tray milled out of the frame's bottom-left corner. The tray shares the
   frame's rim on its left and bottom, and grows a chrome bead of its own (same moving reflections) along the top
   and right, with liquid fillets where the bead runs back into the rim. */
.dsfx-lm-pane--dock { display: block; padding: 0; overflow: hidden; }
.dsfx-lm-pane--dock .dsfx-lm-content { padding: 16px 20px 4px; }
.dsfx-lm-dockrow { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
.dsfx-lm-tray {
  position: relative; display: flex; align-items: center; gap: 4px; min-width: 0;
  height: 48px; box-sizing: border-box; padding: 2px 14px 0 10px; border-radius: 0 18px 0 0;
  background: linear-gradient(180deg, #dde2ea 0%, #d2d8e2 100%);
  box-shadow: inset 0 3px 5px rgba(60,75,100,.2), inset -2px 0 3px rgba(60,75,100,.08);
}
.dsfx-lm-tray::before {
  content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1.5px 1.5px 0 0; pointer-events: none;
  /* stop the bead where each fillet takes over, so wall and curve read as one continuous line */
  clip-path: inset(0 0 18px 18px);
  background:
    conic-gradient(from calc(var(--lm-a) * 1deg) at 0% 100%,
      #6f7885 0deg, #f9fbff 22deg, #aab4c2 48deg, #39414d 80deg, #cfd6e0 104deg,
      #ffffff 120deg, #9ee7ff 128deg, #f4c6ff 136deg, #fff3c4 143deg, #8e98a8 160deg,
      #2f3742 200deg, #dfe5ee 228deg, #ffffff 242deg, #b8f5e6 250deg, #c3ccff 258deg,
      #7b8594 285deg, #e9edf3 318deg, #555e6b 342deg, #6f7885 360deg);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
}
/* Fillets: concave quarter-circles where the tray's bead runs back into the frame rim. Radii match the tray corner and
   every colour stop is spread over ~1px so the curve anti-aliases instead of stair-stepping. */
.dsfx-lm-fillet {
  --r: 18px;
  position: absolute; width: var(--r); height: var(--r); pointer-events: none;
  background: radial-gradient(circle at 100% 0,
    transparent calc(var(--r) - 2.4px),
    rgba(255,255,255,.55) calc(var(--r) - 1.8px),
    #8e98a7 calc(var(--r) - 1px),
    #8e98a7 calc(var(--r) - 0.4px),
    var(--fill) calc(var(--r) + 0.5px));
}
.dsfx-lm-fillet--foot { --fill: #d2d8e2; left: calc(100% - 1.5px); bottom: 0; }
.dsfx-lm-fillet--head { --fill: #dde2ea; left: 0; bottom: calc(100% - 1.5px); }
.dsfx-lm-action { flex: none; padding: 0 12px 9px 0; }
`

export function LiquidMetalFrame(props: LiquidMetalFrameProps) {
  let root!: HTMLDivElement

  onMount(() => {
    const state = { a: 0, b: 0, cx: 0.5, cy: 0.5, tx: 0.5, ty: 0.5, x: 0, y: 0, near: 0, targetNear: 0, kick: 0 }
    const frame = { id: 0, last: performance.now() }

    const move = (event: PointerEvent) => {
      const rect = root.getBoundingClientRect()

      if (rect.width === 0) return
      const nx = (event.clientX - rect.left) / rect.width
      const ny = (event.clientY - rect.top) / rect.height
      // moving the pointer drags the reflections along, like a changing viewpoint over water
      state.kick += (nx - state.tx) * 150 + (ny - state.ty) * 22
      state.tx = nx
      state.ty = ny
      state.x = event.clientX - rect.left
      state.y = event.clientY - rect.top
      const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right)
      const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom)
      state.targetNear = Math.max(0, 1 - Math.hypot(dx, dy) / 280)
    }

    window.addEventListener("pointermove", move, { passive: true })

    const tick = (now: number) => {
      // Every tick restyles and repaints the whole rim (and re-blurs the scene behind the glass), which was the
      // largest idle cost of the app on a 120 Hz display. The reflections drift slowly, so 30 fps is plenty.
      if (now - frame.last < 1000 / 30 - 2) {
        frame.id = requestAnimationFrame(tick)

        return
      }

      const dt = Math.min(0.05, (now - frame.last) / 1000)
      frame.last = now
      const intensity = Math.min(1.5, Math.max(0, props.intensity ?? 0.5))
      const speed = 7 + 26 * intensity
      const applied = state.kick * (1 - Math.exp(-dt * 7))
      state.kick -= applied
      state.a += dt * speed * (1 + 0.45 * Math.sin(now * 0.0007)) + applied
      state.b -= dt * speed * 0.63 * (1 + 0.5 * Math.sin(now * 0.0011 + 1.3)) + applied * 0.55
      const follow = 1 - Math.exp(-dt * 5)
      state.cx += (0.5 + (Math.min(1, Math.max(0, state.tx)) - 0.5) * 0.3 - state.cx) * follow
      state.cy += (0.5 + (Math.min(1, Math.max(0, state.ty)) - 0.5) * 0.5 - state.cy) * follow
      state.near += (state.targetNear - state.near) * follow
      root.style.setProperty("--lm-a", state.a.toFixed(2))
      root.style.setProperty("--lm-b", state.b.toFixed(2))
      root.style.setProperty("--lm-cx", `${(state.cx * 100).toFixed(2)}%`)
      root.style.setProperty("--lm-cy", `${(state.cy * 100).toFixed(2)}%`)
      root.style.setProperty("--lm-px", state.x.toFixed(1))
      root.style.setProperty("--lm-py", state.y.toFixed(1))
      root.style.setProperty("--lm-near", (state.near * (0.55 + 0.45 * Math.min(1, intensity))).toFixed(3))
      root.style.setProperty("--lm-i", Math.min(1, intensity).toFixed(3))
      frame.id = requestAnimationFrame(tick)
    }

    frame.id = requestAnimationFrame(tick)

    onCleanup(() => {
      cancelAnimationFrame(frame.id)
      window.removeEventListener("pointermove", move)
    })
  })

  return (
    <div class="dsfx-lm" ref={root}>
      <style>{css}</style>
      <div class="dsfx-lm-grid" />
      <div class="dsfx-lm-guides" />
      <div class="dsfx-lm-tick" style={{ left: "-62px", top: "-4px" }} />
      <div class="dsfx-lm-tick" style={{ right: "-62px", top: "-4px" }} />
      <div class="dsfx-lm-tick" style={{ left: "-62px", bottom: "-4px" }} />
      <div class="dsfx-lm-tick" style={{ right: "-62px", bottom: "-4px" }} />
      <div class="dsfx-lm-rim">
        <Show
          when={props.dock}
          fallback={
            <div class="dsfx-lm-pane">
              <button
                type="button"
                class="dsfx-lm-plus"
                aria-label="Add"
                onClick={(event) => event.currentTarget.dispatchEvent(new CustomEvent("lm-plus", { bubbles: true }))}
              />
              <div class="dsfx-lm-content">{props.children}</div>
            </div>
          }
        >
          <div class="dsfx-lm-pane dsfx-lm-pane--dock">
            <div class="dsfx-lm-content">{props.children}</div>
            <div class="dsfx-lm-dockrow">
              <div class="dsfx-lm-tray">
                <span class="dsfx-lm-fillet dsfx-lm-fillet--head" />
                <span class="dsfx-lm-fillet dsfx-lm-fillet--foot" />
                {props.dock}
              </div>
              <div class="dsfx-lm-action">{props.action}</div>
            </div>
          </div>
        </Show>
      </div>
    </div>
  )
}
