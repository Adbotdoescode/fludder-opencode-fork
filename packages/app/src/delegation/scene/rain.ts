// Rain: one instanced quad per drop, stretched along the fall direction and turned towards the camera in the
// vertex shader. Live drops are kept packed at the front of a single vec4 buffer, so each frame uploads and draws
// only the drops that exist (two triangles each).
import {
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
} from "three"

export type RainEmitter = { x: number; y: number; z: number; radius: number; intensity: number }

export type Rain = {
  object3D: Mesh
  /** `count` entries of `list` are live; the list itself may be a longer pool. */
  setEmitters(list: RainEmitter[], count: number): void
  /** 0 = drizzle straight down, 1 = dense, long, wind-driven sheets */
  setStorm(ratio: number): void
  /** Quality cap on live drops. */
  setLimit(drops: number): void
  update(dt: number, surfaceY: number, onHit: (x: number, y: number, z: number) => void): void
  /** Drops still in the air. */
  falling(): number
  dispose(): void
}

// The storm wind blows the same way as the flood's swell and foam streaks.
const WIND = new Vector3(0.894, 0, 0.447)
const BREEZE = 4.5
const GALE = 34
const FALL = 85
const DROPS_PER_INTENSITY = 700
const SPAWN_PER_SECOND = 7200

const vertexShader = /* glsl */ `
attribute vec4 aDrop;   // xyz head of the streak, w fall speed
uniform vec3 uDir;      // unit fall direction
uniform float uLength;
uniform float uWidth;
uniform float uMinPixels;
uniform float uViewHeight;
varying float vAlong;

void main() {
  vec3 head = aDrop.xyz;
  vec3 toCam = cameraPosition - head;
  float dist = length(toCam);
  vec3 side = cross(uDir, toCam / max(dist, 0.001));
  float facing = length(side);
  side = facing > 0.001 ? side / facing : vec3(1.0, 0.0, 0.0);
  // a streak thinner than a pixel flickers in and out of the samples, so keep it a pixel wide at any distance
  float perPixel = dist / max(0.5 * uViewHeight * projectionMatrix[1][1], 1.0);
  float width = max(uWidth, perPixel * uMinPixels);
  vAlong = position.y;
  vec3 world = head - uDir * (position.y * uLength) + side * (position.x * width);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`

const fragmentShader = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlong;

void main() {
  // bright head, fading tail
  gl_FragColor = vec4(uColor, uOpacity * (1.0 - 0.75 * vAlong));
}
`

export function createRain(maxDrops = 5000): Rain {
  const drops = new Float32Array(maxDrops * 4)
  const attribute = new InstancedBufferAttribute(drops, 4).setUsage(DynamicDrawUsage)
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute("aDrop", attribute)
  geometry.instanceCount = 0

  const uniforms = {
    uDir: { value: new Vector3(0, -1, 0) },
    uLength: { value: 7 },
    uWidth: { value: 0.25 },
    uMinPixels: { value: 0.9 },
    uViewHeight: { value: 900 },
    uColor: { value: new Color(0x9fb4c8) },
    uOpacity: { value: 0.55 },
  }
  const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: DoubleSide })
  const object3D = new Mesh(geometry, material)
  object3D.frustumCulled = false
  object3D.visible = false
  object3D.onBeforeRender = (renderer) => {
    const target = renderer.getRenderTarget()
    uniforms.uViewHeight.value = target ? target.height : renderer.domElement.height
  }

  const state = { alive: 0, storm: 0, limit: maxDrops, emitters: [] as RainEmitter[], count: 0 }

  return {
    object3D,
    setEmitters(list, count) {
      state.emitters = list
      state.count = count
    },
    setStorm(ratio) {
      state.storm = Math.min(1, Math.max(0, ratio))
    },
    setLimit(limit) {
      state.limit = Math.min(maxDrops, Math.max(0, Math.floor(limit)))
    },
    update(dt, surfaceY, onHit) {
      const storm = state.storm
      const wind = BREEZE + (GALE - BREEZE) * storm
      const windX = WIND.x * wind
      const windZ = WIND.z * wind
      const fall = FALL * (1 + 0.3 * storm)
      uniforms.uDir.value.set(windX, -fall, windZ).normalize()
      uniforms.uLength.value = 7 + 7 * storm
      uniforms.uWidth.value = 0.25 + 0.12 * storm
      uniforms.uMinPixels.value = 0.9 + 0.6 * storm
      uniforms.uOpacity.value = 0.55 + 0.2 * storm

      let total = 0
      for (let e = 0; e < state.count; e++) total += state.emitters[e].intensity

      const target = Math.min(state.limit, Math.round(total * DROPS_PER_INTENSITY * (1 + 0.9 * storm)))
      const spawn = total > 0 ? Math.min(target - state.alive, Math.ceil(SPAWN_PER_SECOND * (1 + storm) * dt)) : 0

      for (let n = 0; n < spawn; n++) {
        let pick = Math.random() * total
        let emitter = state.emitters[0]
        for (let e = 0; e < state.count; e++) {
          emitter = state.emitters[e]

          if (pick < emitter.intensity) break
          pick -= emitter.intensity
        }
        const r = emitter.radius * 0.8 * Math.sqrt(Math.random())
        const angle = Math.random() * Math.PI * 2
        const o = state.alive * 4
        drops[o] = emitter.x + Math.cos(angle) * r
        drops[o + 1] = emitter.y - Math.random() * 4
        drops[o + 2] = emitter.z + Math.sin(angle) * r
        drops[o + 3] = 0.85 + Math.random() * 0.3
        state.alive++
      }

      for (let i = 0; i < state.alive; ) {
        const o = i * 4
        drops[o] += windX * dt
        drops[o + 1] -= drops[o + 3] * fall * dt
        drops[o + 2] += windZ * dt

        if (drops[o + 1] > surfaceY) {
          i++
          continue
        }

        onHit(drops[o], surfaceY, drops[o + 2])
        // the last live drop takes this slot, so the live range stays packed
        state.alive--
        const last = state.alive * 4
        drops[o] = drops[last]
        drops[o + 1] = drops[last + 1]
        drops[o + 2] = drops[last + 2]
        drops[o + 3] = drops[last + 3]
      }

      geometry.instanceCount = state.alive
      object3D.visible = state.alive > 0

      if (state.alive === 0) return
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, state.alive * 4)
      attribute.needsUpdate = true
    },
    falling: () => state.alive,
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
