// One branching lightning bolt, drawn as screen-space capsules: every segment of the jagged path is an instance of a
// single quad, widened in clip space and shaded as a white-hot core inside a blue glow. The whole bolt is one
// additive draw call that only exists for the half second a strike lasts, and its buffers are written once per
// strike, never per frame. A zero-length segment renders as a round flare, used for the impact point and for the
// glow at the cloud base.
import {
  AdditiveBlending,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three"

export type Lightning = {
  object3D: Mesh
  /** Start a bolt from a cloud base to a point on the ground. Ignored while one is still alive. */
  strike(from: Vector3, to: Vector3): void
  /** Advances the bolt and returns the scene-wide flash, 0..1. */
  update(dt: number): number
  isActive(): boolean
  setSize(width: number, height: number, pixelRatio: number): void
  dispose(): void
}

const MAX_SEGMENTS = 128
const MAIN_STEPS = 20
// long enough to read as a bolt and not a glitch: the channel flickers through up to three strokes, then fades
const LIFE = 0.9
// the leader crawls down first, then the return stroke lights the whole channel
const LEADER = 0.07

const vertexShader = /* glsl */ `
attribute float aT;
attribute float aSide;
attribute vec3 aFrom;
attribute vec3 aTo;
attribute vec3 aInfo;   // x width scale, y distance down the channel 0..1, z brightness
uniform vec2 uResolution;
uniform float uHalfWidth;
varying vec2 vLocal;
varying float vCap;
varying vec2 vInfo;

void main() {
  mat4 viewProjection = projectionMatrix * viewMatrix;
  vec4 a = viewProjection * vec4(aFrom, 1.0);
  vec4 b = viewProjection * vec4(aTo, 1.0);
  vec2 span = (b.xy / max(b.w, 0.0001) - a.xy / max(a.w, 0.0001)) * uResolution * 0.5;
  float len = length(span);
  vec2 dir = len > 0.0001 ? span / len : vec2(0.0, 1.0);
  float halfWidth = uHalfWidth * aInfo.x;
  float end = aT * 2.0 - 1.0;
  // pad both ends by the half width so neighbouring capsules overlap into round joints
  vec4 here = mix(a, b, aT);
  here.xy += (vec2(-dir.y, dir.x) * aSide + dir * end) * halfWidth / uResolution * 2.0 * here.w;
  gl_Position = here;
  vCap = len * 0.5 / halfWidth;
  vLocal = vec2(aSide, end * (vCap + 1.0));
  vInfo = aInfo.yz;
}
`

const fragmentShader = /* glsl */ `
uniform float uIntensity;
uniform float uReveal;
varying vec2 vLocal;
varying float vCap;
varying vec2 vInfo;

void main() {
  if (vInfo.x > uReveal) discard;
  float d = length(vec2(vLocal.x, max(abs(vLocal.y) - vCap, 0.0)));
  if (d >= 1.0) discard;
  float core = 1.0 - smoothstep(0.05, 0.17, d);
  float glow = (1.0 - d) * (1.0 - d);
  glow *= glow;
  // HDR on purpose: the output pass tone-maps the core to white and leaves the halo blue-violet
  vec3 col = vec3(1.0, 0.97, 1.0) * core * 7.0 + vec3(0.42, 0.58, 1.0) * glow * 1.6;
  // the tip of the growing leader burns brightest
  float tip = 1.0 + 1.5 * (1.0 - smoothstep(0.0, 0.12, uReveal - vInfo.x)) * step(uReveal, 0.999);
  gl_FragColor = vec4(col * uIntensity * vInfo.y * tip, 1.0);
}
`

export function createLightning(): Lightning {
  const from = new InstancedBufferAttribute(new Float32Array(MAX_SEGMENTS * 3), 3).setUsage(DynamicDrawUsage)
  const to = new InstancedBufferAttribute(new Float32Array(MAX_SEGMENTS * 3), 3).setUsage(DynamicDrawUsage)
  const info = new InstancedBufferAttribute(new Float32Array(MAX_SEGMENTS * 3), 3).setUsage(DynamicDrawUsage)
  const geometry = new InstancedBufferGeometry()
  // three sizes the draw from "position"; the shader builds the real one from aT and aSide
  geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(12), 3))
  geometry.setAttribute("aT", new Float32BufferAttribute([0, 0, 1, 1], 1))
  geometry.setAttribute("aSide", new Float32BufferAttribute([-1, 1, -1, 1], 1))
  geometry.setIndex([0, 1, 2, 1, 3, 2])
  geometry.setAttribute("aFrom", from)
  geometry.setAttribute("aTo", to)
  geometry.setAttribute("aInfo", info)
  geometry.instanceCount = 0

  const uniforms = {
    uResolution: { value: new Vector2(1, 1) },
    uHalfWidth: { value: 16 },
    uIntensity: { value: 0 },
    uReveal: { value: 0 },
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    // the ribbon's winding flips with its direction on screen
    side: DoubleSide,
    toneMapped: false,
  })
  const object3D = new Mesh(geometry, material)
  object3D.frustumCulled = false
  object3D.visible = false
  // after the flood water and branch lines, before the cloud mist: seen from above, the struck cloud hides the top
  object3D.renderOrder = 9.5

  const bolt = { age: LIFE, count: 0, restrike: 0, second: 0 }
  const axis = new Vector3()
  const sideA = new Vector3()
  const sideB = new Vector3()
  const drift = new Vector3()
  const point = new Vector3()
  const prev = new Vector3()
  const heading = new Vector3()
  const main = Array.from({ length: MAIN_STEPS + 1 }, () => new Vector3())

  function push(a: Vector3, b: Vector3, width: number, along: number, bright: number) {
    if (bolt.count >= MAX_SEGMENTS) return
    from.setXYZ(bolt.count, a.x, a.y, a.z)
    to.setXYZ(bolt.count, b.x, b.y, b.z)
    info.setXYZ(bolt.count, width, along, bright)
    bolt.count++
  }

  // A fork leaves the channel at `start`, leans away from it and peters out before it reaches the ground.
  function fork(start: Vector3, along: number, length: number, width: number, depth: number) {
    const angle = Math.random() * Math.PI * 2
    heading
      .copy(axis)
      .addScaledVector(sideA, Math.cos(angle) * (0.55 + Math.random() * 0.5))
      .addScaledVector(sideB, Math.sin(angle) * (0.55 + Math.random() * 0.5))
      .normalize()
    const steps = 4 + Math.floor(Math.random() * 4)
    const dir = heading.clone()
    const at = start.clone()
    const next = new Vector3()

    for (let i = 0; i < steps; i++) {
      const k = i / steps
      next
        .copy(at)
        .addScaledVector(dir, length / steps)
        .addScaledVector(sideA, (Math.random() - 0.5) * length * 0.16)
        .addScaledVector(sideB, (Math.random() - 0.5) * length * 0.16)
      push(at, next, width * (1 - 0.55 * k), Math.min(1, along + 0.25 * k), 0.55 * (1 - 0.6 * k))

      // fork() reuses the shared heading scratch, which is why dir above is a copy
      if (depth > 0 && i === 1 && Math.random() < 0.5) fork(next, Math.min(1, along + 0.1), length * 0.5, width * 0.7, depth - 1)

      at.copy(next)
    }
  }

  return {
    object3D,
    strike(start, end) {
      if (bolt.age < LIFE) return
      bolt.age = 0
      bolt.count = 0
      // never more than three strokes a strike, which also keeps the flicker under three flashes a second
      bolt.restrike = LEADER + 0.16 + Math.random() * 0.08
      bolt.second = Math.random() < 0.7 ? bolt.restrike + 0.15 + Math.random() * 0.1 : LIFE * 2

      axis.subVectors(end, start)
      const length = axis.length()
      axis.normalize()
      sideA.set(axis.y, -axis.x, 0)

      if (sideA.lengthSq() < 1e-4) sideA.set(1, 0, 0)
      sideA.normalize()
      sideB.crossVectors(axis, sideA).normalize()

      // jagged channel: a damped random walk sideways, pinned at both ends
      drift.set(0, 0, 0)
      main.forEach((p, i) => {
        const t = i / MAIN_STEPS
        drift.addScaledVector(sideA, (Math.random() - 0.5) * length * 0.075).addScaledVector(sideB, (Math.random() - 0.5) * length * 0.075)
        drift.multiplyScalar(0.86)
        p.copy(start)
          .addScaledVector(axis, length * t)
          .addScaledVector(drift, Math.sin(Math.PI * t) ** 0.6)
      })
      main.forEach((p, i) => {
        if (i === 0) return void prev.copy(p)
        push(prev, p, 1, i / MAIN_STEPS, 1)
        prev.copy(p)
      })

      const forks = 3 + Math.floor(Math.random() * 3)

      for (let i = 0; i < forks; i++) {
        const at = 2 + Math.floor(Math.random() * (MAIN_STEPS - 6))
        const t = at / MAIN_STEPS
        fork(main[at], t, length * (1 - t) * (0.3 + Math.random() * 0.35), 0.62, 1)
      }

      // flares: the impact point and the glow inside the cloud base
      push(end, end, 3.4, 1, 0.5)
      point.copy(start)
      push(point, point, 5, 0, 0.22)

      from.needsUpdate = true
      to.needsUpdate = true
      info.needsUpdate = true
      geometry.instanceCount = bolt.count
      object3D.visible = true
    },
    update(dt) {
      if (bolt.age >= LIFE) return 0
      bolt.age += dt

      if (bolt.age >= LIFE) {
        object3D.visible = false
        uniforms.uIntensity.value = 0

        return 0
      }

      const a = bolt.age
      const stroke =
        a < LEADER
          ? 0
          : Math.max(
              Math.exp(-(a - LEADER) * 8),
              a >= bolt.restrike ? 0.85 * Math.exp(-(a - bolt.restrike) * 9) : 0,
              a >= bolt.second ? 0.7 * Math.exp(-(a - bolt.second) * 10) : 0,
            )
      uniforms.uReveal.value = Math.min(1, a / LEADER)
      // a faint afterglow holds the channel between strokes, then the whole thing fades out
      uniforms.uIntensity.value = a < LEADER ? 0.4 : Math.max(0.06, stroke) * Math.min(1, (LIFE - a) / 0.15)

      return a < LEADER ? 0.08 : stroke
    },
    isActive: () => bolt.age < LIFE,
    setSize(width, height, pixelRatio) {
      uniforms.uResolution.value.set(width, height)
      uniforms.uHalfWidth.value = 18 * pixelRatio
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
