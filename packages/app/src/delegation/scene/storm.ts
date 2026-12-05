// Storm mode: when many agents work at once the calm clouds turn into thunderclouds.
// The switch has hysteresis so a count hovering around the threshold does not flicker the sky.

/** Storm starts when more than this many agents are thinking or coding at the same time. */
export const STORM_THRESHOLD = 6

/** Storm ends once the count is this far below the threshold (on at > 6, off at <= 4). */
export const STORM_RELEASE_GAP = 2

/** Seconds for clouds, rain and water to move between calm and storm. */
export const STORM_RAMP_SECONDS = 2

/** Seconds between lightning strikes, picked at random in this range. */
export const LIGHTNING_GAP: [number, number] = [3, 9]

export function stormWanted(on: boolean, active: number, threshold: number) {
  if (active > threshold) return true

  if (active <= Math.max(0, threshold - STORM_RELEASE_GAP)) return false

  return on
}

const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined

/** No lightning or flashes for people who asked for less motion: the storm is just darker clouds. */
export function reducedMotion() {
  return reduced?.matches ?? false
}
