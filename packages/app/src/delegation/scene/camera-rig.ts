import { Vector3 } from "three"
import type { PerspectiveCamera } from "three"
import type { CameraMode } from "../contracts"

export type CameraRig = {
  setMode(mode: "top" | "street"): void
  update(dt: number): void
  isDragging(): boolean
  /** True while a mode tween runs or a button is held, i.e. the view may change next frame without new input. */
  isAnimating(): boolean
  dispose(): void
}

type Pose = { target: Vector3; d: number; phi: number; theta: number }

type Tween = { from: Pose; to: Pose; elapsed: number }

const TWEEN_SECONDS = 1.2

const DRAG_THRESHOLD = 5

const PHI_MIN = 0.02

const PHI_MAX = 1.52

const DEG = Math.PI / 180

const BASE: Record<CameraMode, Pose> = {
  // a few degrees off vertical so walls and shadows show and the tilt-shift reads as a miniature
  top: { target: new Vector3(0, 60, 0), d: 780, phi: 0.2, theta: 0 },
  street: { target: new Vector3(0, 62, 0), d: 500, phi: 81 * DEG, theta: 18 * DEG },
}

const DRAG_LIMIT: Record<CameraMode, { theta: [number, number]; phi: [number, number] }> = {
  top: { theta: [-0.8, 0.8], phi: [-0.14, 0.5] },
  street: { theta: [-0.6, 0.6], phi: [-0.35, 0.05] },
}

function clamp(value: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, value))
}

export function createCameraRig(camera: PerspectiveCamera, dom: HTMLElement): CameraRig {
  let mode: CameraMode = "top"
  let tween: Tween | undefined
  const tweenPose: Pose = { target: new Vector3(), d: 0, phi: 0, theta: 0 }
  const scratch: Pose = { target: new Vector3(), d: 0, phi: 0, theta: 0 }
  let thetaOff = 0
  let phiOff = 0
  let zoom = 1
  let pressed = false
  let dragging = false
  let startX = 0
  let startY = 0
  let lastX = 0
  let lastY = 0

  // Writes the pose the camera should use now (base or tween, plus drag and zoom) into out.
  function effective(out: Pose) {
    const src = tween ? tweenPose : BASE[mode]
    out.target.copy(src.target)
    out.d = src.d * zoom
    out.phi = clamp(src.phi + phiOff, PHI_MIN, PHI_MAX)
    out.theta = src.theta + thetaOff
  }

  function advance(dt: number) {
    if (!tween) return
    tween.elapsed += dt
    const k = Math.min(tween.elapsed / TWEEN_SECONDS, 1)
    const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2
    const { from, to } = tween
    const mix = (a: number, b: number) => a + (b - a) * e
    tweenPose.target.lerpVectors(from.target, to.target, e)
    tweenPose.d = mix(from.d, to.d)
    tweenPose.phi = mix(from.phi, to.phi)
    tweenPose.theta = mix(from.theta, to.theta)

    if (k >= 1) tween = undefined
  }

  function place() {
    effective(scratch)
    const { target, d, phi, theta } = scratch
    const sinPhi = Math.sin(phi)
    camera.position.set(
      target.x + d * sinPhi * Math.sin(theta),
      target.y + d * Math.cos(phi),
      target.z + d * sinPhi * Math.cos(theta),
    )
    camera.lookAt(target)
  }

  function setMode(next: CameraMode) {
    if (next === mode && !tween) return
    const from: Pose = { target: new Vector3(), d: 0, phi: 0, theta: 0 }
    effective(from)
    thetaOff = 0
    phiOff = 0
    zoom = 1
    mode = next
    tween = { from, to: BASE[next], elapsed: 0 }
    advance(0)
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0) return
    startX = event.clientX
    startY = event.clientY
    lastX = event.clientX
    lastY = event.clientY
    pressed = true
    // keeps the release on this element even when the pointer ends up over a label or card
    dom.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent) {
    if (!pressed) return

    if (!dragging) {
      if (Math.hypot(event.clientX - startX, event.clientY - startY) <= DRAG_THRESHOLD) return
      dragging = true
      lastX = event.clientX
      lastY = event.clientY
    }

    // deltas come from tracked positions: movementX/Y is missing on some synthetic and WebView events,
    // and a NaN here would poison the camera matrix
    const dx = event.clientX - lastX
    const dy = event.clientY - lastY
    lastX = event.clientX
    lastY = event.clientY

    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    const limit = DRAG_LIMIT[mode]
    thetaOff = clamp(thetaOff - dx * 0.004, limit.theta[0], limit.theta[1])
    phiOff = clamp(phiOff - dy * 0.003, limit.phi[0], limit.phi[1])
  }

  // Dragging clears after a timeout so other pointerup listeners in this dispatch still see isDragging().
  function onPointerUp() {
    pressed = false
    setTimeout(() => {
      dragging = false
    }, 0)
  }

  function onWheel(event: WheelEvent) {
    event.preventDefault()

    if (!Number.isFinite(event.deltaY)) return
    zoom = clamp(zoom * (1 + clamp(event.deltaY, -400, 400) * 0.001), 0.6, 1.4)
  }

  dom.addEventListener("pointerdown", onPointerDown)
  dom.addEventListener("pointermove", onPointerMove)
  dom.addEventListener("pointerup", onPointerUp)
  dom.addEventListener("pointercancel", onPointerUp)
  dom.addEventListener("wheel", onWheel, { passive: false })

  place()

  return {
    setMode,
    update(dt) {
      advance(dt)
      place()
    },
    isDragging: () => dragging,
    isAnimating: () => tween !== undefined || pressed,
    dispose() {
      dom.removeEventListener("pointerdown", onPointerDown)
      dom.removeEventListener("pointermove", onPointerMove)
      dom.removeEventListener("pointerup", onPointerUp)
      dom.removeEventListener("pointercancel", onPointerUp)
      dom.removeEventListener("wheel", onWheel)
    },
  }
}
