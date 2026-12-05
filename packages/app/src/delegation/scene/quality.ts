// Render quality tiers and the governor that steps down when frames run long.
// The scene starts on the best tier and drops one whenever the average frame takes too long for two seconds.
// A fast frame at a fixed refresh rate says nothing about spare headroom, so climbing back is a careful guess:
// one tier up after a long steady stretch, and every time that guess fails the stretch it waits for doubles.

export type Tier = {
  name: "high" | "medium" | "low"
  /** device pixel ratio cap for ordinary windows */
  pixelRatio: number
  /** cap for small windows, where the extra pixels are cheap */
  smallPixelRatio: number
  /** MSAA samples of the scene target */
  samples: number
  /** fraction of each cloud's particles drawn */
  cloudDetail: number
  /** the same, once the sky is crowded */
  crowdedDetail: number
  /** tilt-shift blur in the top view */
  tilt: boolean
  maxDrops: number
}

export const TIERS: Tier[] = [
  { name: "high", pixelRatio: 1.5, smallPixelRatio: 2, samples: 4, cloudDetail: 1, crowdedDetail: 0.68, tilt: true, maxDrops: 5000 },
  { name: "medium", pixelRatio: 1.25, smallPixelRatio: 1.5, samples: 2, cloudDetail: 0.75, crowdedDetail: 0.52, tilt: true, maxDrops: 3500 },
  { name: "low", pixelRatio: 1, smallPixelRatio: 1, samples: 0, cloudDetail: 0.55, crowdedDetail: 0.4, tilt: false, maxDrops: 2200 },
]

/** More clouds than this and each one draws fewer particles. */
export const CROWDED_CLOUDS = 10

/** CSS pixels: below this area a window counts as small. */
const SMALL_WINDOW = 900 * 700

/** Average frame time that counts as too slow, and how long it has to last. */
const SLOW_FRAME_MS = 20
const SLOW_WINDOW_MS = 2000

/** A window this fast counts towards climbing back, after this much unbroken steady time. */
const STEADY_FRAME_MS = 17.5
const STEADY_MS = 20000
const STEADY_MAX_MS = 320000

// a stall this long is a tab switch, a shader compile or a debugger, not the steady cost of a frame
const HITCH_MS = 250

export function pixelRatioFor(tier: Tier, width: number, height: number) {
  return Math.min(window.devicePixelRatio || 1, width * height <= SMALL_WINDOW ? tier.smallPixelRatio : tier.pixelRatio)
}

export type Governor = {
  /** feed the time between two consecutive full-rate frames */
  sample(ms: number): void
  /** forget the current window (after a pause, a resize, a tier change) */
  reset(): void
}

export function createGovernor(onSlow: () => void, onSteady: () => void): Governor {
  const win = { sum: 0, frames: 0, steady: 0, need: STEADY_MS }

  return {
    sample(ms) {
      if (ms > HITCH_MS) return
      win.sum += ms
      win.frames++

      if (win.sum < SLOW_WINDOW_MS) return
      const average = win.sum / win.frames
      const span = win.sum
      win.sum = 0
      win.frames = 0

      if (average > SLOW_FRAME_MS) {
        win.steady = 0
        win.need = Math.min(STEADY_MAX_MS, win.need * 2)
        onSlow()

        return
      }

      win.steady = average <= STEADY_FRAME_MS ? win.steady + span : 0

      if (win.steady < win.need) return
      win.steady = 0
      onSteady()
    },
    reset() {
      win.sum = 0
      win.frames = 0
    },
  }
}
