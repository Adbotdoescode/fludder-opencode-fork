import * as THREE from "three"
import type { RainEmitter } from "./types"

const SPAWN_PER_SEC = 900
const FALL_SPEED = 55
const SPEED_JITTER = 15
const STREAK_LEN = 6
const STREAK_SPEED_REF = 60
const HIT_PER_SEC = 25

export function createRain(opts: {
  scene: THREE.Scene
  maxDrops?: number
  onHit: (point: THREE.Vector3) => void
}) {
  const maxDrops = opts.maxDrops ?? 4000
  const px = new Float32Array(maxDrops)
  const py = new Float32Array(maxDrops)
  const pz = new Float32Array(maxDrops)
  const vy = new Float32Array(maxDrops)
  const alive = new Uint8Array(maxDrops)
  const segments = new Float32Array(maxDrops * 6)

  const attr = new THREE.BufferAttribute(segments, 3)
  attr.setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", attr)
  geometry.setDrawRange(0, 0)
  const material = new THREE.LineBasicMaterial({
    color: 0xa9bccf,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    fog: true,
  })
  const lines = new THREE.LineSegments(geometry, material)
  lines.frustumCulled = false
  opts.scene.add(lines)

  const hitPoint = new THREE.Vector3()
  let spawnAccum = new Float32Array(0)
  let aliveCount = 0
  let cursor = 0
  let hitBudget = 0

  function acquireSlot() {
    for (let k = 0; k < maxDrops; k++) {
      const i = (cursor + k) % maxDrops
      if (alive[i]) continue
      cursor = (i + 1) % maxDrops
      return i
    }
    return -1
  }

  function spawn(e: RainEmitter, count: number) {
    const reach = e.radius * 0.8
    for (let n = 0; n < count && aliveCount < maxDrops; n++) {
      const i = acquireSlot()
      if (i < 0) return
      const a = Math.random() * Math.PI * 2
      const r = reach * Math.sqrt(Math.random())
      px[i] = e.x + Math.cos(a) * r
      pz[i] = e.z + Math.sin(a) * r
      py[i] = e.baseHeight - Math.random() * 4
      vy[i] = -(FALL_SPEED + Math.random() * SPEED_JITTER)
      alive[i] = 1
      aliveCount++
    }
  }

  function spawnFrom(emitters: RainEmitter[], dt: number) {
    if (spawnAccum.length < emitters.length) {
      const next = new Float32Array(emitters.length)
      next.set(spawnAccum)
      spawnAccum = next
    }
    for (let e = 0; e < emitters.length; e++) {
      const emitter = emitters[e]
      if (emitter.intensity <= 0.01) continue
      spawnAccum[e] += emitter.intensity * SPAWN_PER_SEC * dt
      const count = Math.floor(spawnAccum[e])
      spawnAccum[e] -= count
      spawn(emitter, count)
    }
  }

  return {
    update(dt: number, emitters: RainEmitter[], groundY: number) {
      spawnFrom(emitters, dt)
      hitBudget = Math.min(hitBudget + dt * HIT_PER_SEC, HIT_PER_SEC)

      // Move drops and compact the live ones into the front of the buffer.
      let w = 0
      for (let i = 0; i < maxDrops; i++) {
        if (!alive[i]) continue
        const speed = vy[i]
        const y = py[i] + speed * dt
        if (y <= groundY) {
          alive[i] = 0
          aliveCount--
          if (hitBudget >= 1) {
            hitBudget -= 1
            opts.onHit(hitPoint.set(px[i], groundY, pz[i]))
          }
          continue
        }
        py[i] = y
        const x = px[i]
        const z = pz[i]
        const len = STREAK_LEN * Math.max(0.3, -speed / STREAK_SPEED_REF)
        const o = w * 6
        segments[o] = x
        segments[o + 1] = y
        segments[o + 2] = z
        segments[o + 3] = x
        segments[o + 4] = y + len
        segments[o + 5] = z
        w++
      }

      attr.needsUpdate = true
      geometry.setDrawRange(0, w * 2)
    },
    dispose() {
      opts.scene.remove(lines)
      geometry.dispose()
      material.dispose()
    },
  }
}
