import { Color, Group, Mesh, MeshLambertMaterial, MeshPhongMaterial, PlaneGeometry, SphereGeometry, Vector3 } from "three"
import type { CloudHandle, CloudOptions, FloodHandle, FloodOptions } from "../contracts"

const WHITE = new Color(0xffffff)
const CLOUD_GREY = new Color(0x5d636b)
const WATER = new Color(0x3d7fb8)
const GLOOM = new Color(0x2b3a44)

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function createCloud(opts: CloudOptions): CloudHandle {
  const rand = mulberry32(opts.seed)
  const geometry = new SphereGeometry(1, 12, 8)
  const material = new MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 })
  const outer = new Group()
  const inner = new Group()
  const push = new Vector3()
  const impulse = new Vector3()
  const state = { load: 0, rain: 0, time: 0, radius: 25, baseHeight: -10 }
  outer.add(inner)

  Array.from({ length: 6 }).forEach(() => {
    const mesh = new Mesh(geometry, material)
    mesh.position.set(rand() * 2.4 - 1.2, rand() * 0.6 - 0.3, rand() * 2.4 - 1.2)
    mesh.scale.setScalar(0.6 + rand() * 0.5)
    inner.add(mesh)
  })

  return {
    object3D: outer,
    get radius() {
      return state.radius
    },
    get baseHeight() {
      return state.baseHeight
    },
    setLoad(ratio) {
      state.load = Math.min(1, Math.max(0, ratio))
      state.radius = 25 + 35 * state.load
      state.baseHeight = -0.4 * state.radius
      inner.scale.setScalar(state.radius)
      material.color.copy(WHITE).lerp(CLOUD_GREY, state.load)
    },
    setRain(intensity) {
      state.rain = intensity
    },
    setActive(active) {
      material.emissive.set(active ? 0x222831 : 0x000000)
    },
    disturb(_worldPoint, velocity) {
      impulse.copy(velocity).multiplyScalar(0.02)
      if (impulse.length() > 3) impulse.setLength(3)
      push.add(impulse)
    },
    update(dt) {
      state.time += dt
      push.multiplyScalar(Math.exp(-dt * 2))
      inner.position.set(push.x, Math.sin(state.time * 0.6 + opts.seed) * 1.5 + push.y, push.z)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}

export function createFloodWater(opts: FloodOptions): FloodHandle {
  const size = opts.bounds.getSize(new Vector3())
  const center = opts.bounds.getCenter(new Vector3())
  const geometry = new PlaneGeometry(size.x, size.z)
  const material = new MeshPhongMaterial({ color: 0x3d7fb8, transparent: true, opacity: 0.7, shininess: 80 })
  const mesh = new Mesh(geometry, material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.set(center.x, opts.bounds.min.y, center.z)

  return {
    object3D: mesh,
    setLevel(meters) {
      mesh.position.y = opts.bounds.min.y + meters
      mesh.visible = meters > 0.05
    },
    addRipple() {},
    setGloom(ratio) {
      material.color.copy(WATER).lerp(GLOOM, ratio)
    },
    update() {},
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
