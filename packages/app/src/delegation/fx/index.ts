// PLACEHOLDER — Domain D (Fable) replaces this file with the real implementations.
// Signatures are frozen in ../contracts.ts.
import * as THREE from "three"
import type { CloudHandle, CreateCloud, CreateFloodWater, FloodHandle } from "../contracts"
export { LiquidMetalFrame } from "./liquid-metal-frame-placeholder"

export const createCloud: CreateCloud = (opts) => {
  const group = new THREE.Group()
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })
  const geo = new THREE.SphereGeometry(1, 12, 8)
  let rnd = opts.seed || 1
  const r = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 5; i++) {
    const m = new THREE.Mesh(geo, mat)
    m.position.set((r() - 0.5) * 30, (r() - 0.5) * 6, (r() - 0.5) * 30)
    m.scale.setScalar(10 + r() * 8)
    group.add(m)
  }
  let load = 0
  const handle: CloudHandle = {
    object3D: group,
    setLoad(ratio) {
      load = Math.max(0, Math.min(1, ratio))
      group.scale.setScalar(1 + load)
      mat.color.setScalar(1 - load * 0.6)
    },
    setRain() {},
    setActive() {},
    disturb() {},
    update() {},
    dispose() {
      geo.dispose()
      mat.dispose()
    },
    get baseHeight() {
      return group.position.y - 10 * group.scale.y
    },
    get radius() {
      return 25 * group.scale.x
    },
  }
  return handle
}

export const createFloodWater: CreateFloodWater = (opts) => {
  const size = opts.bounds.getSize(new THREE.Vector3())
  const center = opts.bounds.getCenter(new THREE.Vector3())
  const geo = new THREE.PlaneGeometry(size.x, size.z)
  geo.rotateX(-Math.PI / 2)
  const mat = new THREE.MeshLambertMaterial({ color: 0x3a6ea5, transparent: true, opacity: 0.75 })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.position.set(center.x, opts.bounds.min.y, center.z)
  let target = 0
  const handle: FloodHandle = {
    object3D: mesh,
    setLevel(m) {
      target = m
    },
    addRipple() {},
    setGloom(g) {
      mat.color.setHex(0x3a6ea5).lerp(new THREE.Color(0x3b4a3f), g)
    },
    update(dt) {
      const y = opts.bounds.min.y + target
      mesh.position.y += (y - mesh.position.y) * Math.min(1, dt * 2)
      mesh.visible = mesh.position.y > opts.bounds.min.y + 0.01
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
  return handle
}
