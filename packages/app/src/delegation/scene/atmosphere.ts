import * as THREE from "three"

const DAY_SKY = new THREE.Color(0xa9cbea)
const STORM_SKY = new THREE.Color(0x3d434b)
const DAY_SUN = new THREE.Color(0xfff3dc)
const STORM_SUN = new THREE.Color(0x9aa3ad)
const DAY_FOG = { near: 600, far: 2200 }
const STORM_FOG = { near: 150, far: 900 }
const DAY_HEMI = 0.9
const STORM_HEMI = 0.35
const DAY_SUN_INTENSITY = 1.6
const STORM_SUN_INTENSITY = 0.25
const DAY_EXPOSURE = 1.0
const STORM_EXPOSURE = 0.8
const EASE_RATE = 1.5

export function createAtmosphere(opts: { scene: THREE.Scene; renderer: THREE.WebGLRenderer }) {
  const sky = new THREE.Color().copy(DAY_SKY)
  const fog = new THREE.Fog(sky, DAY_FOG.near, DAY_FOG.far)
  const hemi = new THREE.HemisphereLight(0xdbe9f7, 0x8a9a6a, DAY_HEMI)
  const sun = new THREE.DirectionalLight(0xfff3dc, DAY_SUN_INTENSITY)
  sun.position.set(300, 500, 200)

  opts.scene.background = sky
  opts.scene.fog = fog
  opts.scene.add(hemi)
  opts.scene.add(sun)

  let target = 0
  let gloom = 0

  function apply() {
    sky.copy(DAY_SKY).lerp(STORM_SKY, gloom)
    fog.color.copy(sky)
    fog.near = DAY_FOG.near + (STORM_FOG.near - DAY_FOG.near) * gloom
    fog.far = DAY_FOG.far + (STORM_FOG.far - DAY_FOG.far) * gloom
    hemi.intensity = DAY_HEMI + (STORM_HEMI - DAY_HEMI) * gloom
    sun.intensity = DAY_SUN_INTENSITY + (STORM_SUN_INTENSITY - DAY_SUN_INTENSITY) * gloom
    sun.color.copy(DAY_SUN).lerp(STORM_SUN, gloom)
    opts.renderer.toneMappingExposure = DAY_EXPOSURE + (STORM_EXPOSURE - DAY_EXPOSURE) * gloom
  }

  apply()

  return {
    setGloom(ratio: number) {
      target = Math.min(1, Math.max(0, ratio))
    },
    update(dt: number) {
      gloom += (target - gloom) * (1 - Math.exp(-dt * EASE_RATE))
      apply()
    },
    hemi,
    sun,
    dispose() {
      opts.scene.remove(hemi)
      opts.scene.remove(sun)
      opts.scene.fog = null
    },
  }
}
