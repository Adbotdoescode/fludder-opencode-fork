import * as THREE from "three"

export type RigCloud = { id: string; center: THREE.Vector3; radius: number }

type Mode = "top" | "street"
type View = { yaw: number; pitch: number; distance: number; lookAt: THREE.Vector3; fov: number }

const TRANSITION_S = 1.2
const DRAG_PX = 5
const IDLE_YAW_RATE = 0.03
const MAX_SPEED = 200
const MIN_DT = 0.008
const TOP_PITCH = (89 * Math.PI) / 180
const STREET_PITCH = (7 * Math.PI) / 180
const STREET_YAW = 0.35
const ORBIT_YAW_GAIN = 0.004
const ORBIT_PITCH_GAIN = 0.003

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

export function createCameraRig(opts: {
  camera: THREE.PerspectiveCamera
  dom: HTMLElement
  target: THREE.Vector3
  getClouds: () => RigCloud[]
  onHover: (id: string | null) => void
  onCloudClick: (id: string) => void
  onEmptyClick: () => void
  onDisturb: (id: string, point: THREE.Vector3, velocity: THREE.Vector3) => void
}) {
  const { camera, dom, target } = opts
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const sphere = new THREE.Sphere()
  const hitPoint = new THREE.Vector3()
  const prevPoint = new THREE.Vector3()
  const velocity = new THREE.Vector3()
  const lerpScratch = new THREE.Vector3()

  let mode: Mode = "top"
  let idle = false
  let orbitYaw = 0
  let orbitPitch = 0
  let zoom = 1
  let transition: { from: View; to: View; elapsed: number } | null = null
  const current: View = { ...preset("top"), lookAt: new THREE.Vector3() }

  let dragging = false
  let downX = 0
  let downY = 0
  let lastX = 0
  let lastY = 0
  let hoverId: string | null = null
  let hasPrevHit = false
  let prevHitTime = 0

  function preset(m: Mode): View {
    if (m === "top") {
      return { yaw: 0, pitch: TOP_PITCH, distance: 980, lookAt: target.clone(), fov: 50 }
    }
    return {
      yaw: STREET_YAW,
      pitch: STREET_PITCH,
      distance: 620,
      lookAt: target.clone().add(new THREE.Vector3(0, 60, 0)),
      fov: 55,
    }
  }

  // Preset plus user orbit offsets and zoom; the value the camera should show when no transition runs.
  function orbited(m: Mode): View {
    const base = preset(m)
    return { ...base, yaw: base.yaw + orbitYaw, pitch: base.pitch + orbitPitch, distance: base.distance * zoom }
  }

  function applyView(v: View) {
    current.yaw = v.yaw
    current.pitch = v.pitch
    current.distance = v.distance
    current.fov = v.fov
    current.lookAt.copy(v.lookAt)
    camera.position.set(
      v.lookAt.x + v.distance * Math.cos(v.pitch) * Math.sin(v.yaw),
      v.lookAt.y + v.distance * Math.sin(v.pitch),
      v.lookAt.z + v.distance * Math.cos(v.pitch) * Math.cos(v.yaw),
    )
    camera.fov = v.fov
    camera.updateProjectionMatrix()
    camera.lookAt(v.lookAt)
  }

  function setPointerNdc(e: PointerEvent) {
    const rect = dom.getBoundingClientRect()
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
  }

  // Nearest cloud under the pointer; writes its hit point into hitPoint.
  function pickCloud(e: PointerEvent): RigCloud | null {
    setPointerNdc(e)
    raycaster.setFromCamera(ndc, camera)
    let best: RigCloud | null = null
    let bestDist = Infinity
    for (const cloud of opts.getClouds()) {
      sphere.set(cloud.center, cloud.radius)
      if (!raycaster.ray.intersectSphere(sphere, lerpScratch)) continue
      const d = lerpScratch.distanceToSquared(camera.position)
      if (d < bestDist) {
        bestDist = d
        best = cloud
        hitPoint.copy(lerpScratch)
      }
    }
    return best
  }

  function setHover(id: string | null) {
    if (id === hoverId) return
    hoverId = id
    opts.onHover(id)
  }

  function onPointerDown(e: PointerEvent) {
    dragging = false
    downX = lastX = e.clientX
    downY = lastY = e.clientY
    dom.style.cursor = "grabbing"
  }

  function onPointerMove(e: PointerEvent) {
    if (e.buttons & 1) {
      if (!dragging && Math.hypot(e.clientX - downX, e.clientY - downY) > DRAG_PX) dragging = true
      if (dragging) {
        const dx = e.clientX - lastX
        const dy = e.clientY - lastY
        lastX = e.clientX
        lastY = e.clientY
        orbitYaw -= dx * ORBIT_YAW_GAIN
        orbitPitch += dy * ORBIT_PITCH_GAIN
        if (mode === "street") {
          orbitYaw = THREE.MathUtils.clamp(orbitYaw, -0.8, 0.8)
          orbitPitch = THREE.MathUtils.clamp(orbitPitch, -0.05, 0.25)
        } else {
          orbitPitch = THREE.MathUtils.clamp(orbitPitch, -0.35, 0)
        }
        if (!transition) applyView(orbited(mode))
        setHover(null)
        hasPrevHit = false
        return
      }
    }

    const hit = pickCloud(e)
    setHover(hit ? hit.id : null)
    dom.style.cursor = hit ? "pointer" : dragging ? "grabbing" : "grab"
    if (!hit) {
      hasPrevHit = false
      return
    }

    const now = performance.now()
    if (hasPrevHit) {
      const dt = Math.max((now - prevHitTime) / 1000, MIN_DT)
      velocity.copy(hitPoint).sub(prevPoint).divideScalar(dt)
      if (velocity.length() > MAX_SPEED) velocity.setLength(MAX_SPEED)
    } else {
      velocity.set(0, 0, 0)
    }
    prevPoint.copy(hitPoint)
    prevHitTime = now
    hasPrevHit = true
    opts.onDisturb(hit.id, hitPoint, velocity)
  }

  function onPointerUp(e: PointerEvent) {
    const wasDrag = dragging
    dragging = false
    dom.style.cursor = "grab"
    if (wasDrag || e.button !== 0) return
    const hit = pickCloud(e)
    if (hit) opts.onCloudClick(hit.id)
    else opts.onEmptyClick()
  }

  // Pointer released outside the canvas: end the drag without treating it as a click.
  function onWindowPointerUp() {
    dragging = false
  }

  function onPointerLeave() {
    hasPrevHit = false
    setHover(null)
    dom.style.cursor = "default"
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault()
    zoom = THREE.MathUtils.clamp(zoom * (1 + e.deltaY * 0.001), 0.6, 1.4)
    if (!transition) applyView(orbited(mode))
  }

  function setMode(next: Mode) {
    mode = next
    transition = {
      from: { ...current, lookAt: current.lookAt.clone() },
      to: orbited(next),
      elapsed: 0,
    }
  }

  function setIdle(value: boolean) {
    idle = value
  }

  function update(dt: number) {
    if (transition) {
      transition.elapsed += dt
      const t = easeInOutCubic(Math.min(1, transition.elapsed / TRANSITION_S))
      const { from, to } = transition
      const lerp = (a: number, b: number) => a + (b - a) * t
      applyView({
        yaw: lerp(from.yaw, to.yaw),
        pitch: lerp(from.pitch, to.pitch),
        distance: lerp(from.distance, to.distance),
        fov: lerp(from.fov, to.fov),
        lookAt: lerpScratch.lerpVectors(from.lookAt, to.lookAt, t),
      })
      if (t >= 1) transition = null
      return
    }
    if (idle && mode === "top") {
      orbitYaw += IDLE_YAW_RATE * dt
      applyView(orbited(mode))
    }
  }

  function resize(width: number, height: number) {
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  dom.addEventListener("pointerdown", onPointerDown)
  dom.addEventListener("pointermove", onPointerMove)
  dom.addEventListener("pointerup", onPointerUp)
  dom.addEventListener("pointerleave", onPointerLeave)
  dom.addEventListener("wheel", onWheel, { passive: false })
  window.addEventListener("pointerup", onWindowPointerUp)

  applyView(orbited(mode))

  function dispose() {
    dom.removeEventListener("pointerdown", onPointerDown)
    dom.removeEventListener("pointermove", onPointerMove)
    dom.removeEventListener("pointerup", onPointerUp)
    dom.removeEventListener("pointerleave", onPointerLeave)
    dom.removeEventListener("wheel", onWheel)
    window.removeEventListener("pointerup", onWindowPointerUp)
  }

  return { setMode, setIdle, update, resize, dispose }
}
