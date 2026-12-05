// Bright branch lines that make the delegation tree legible: one thin screen-space ribbon per parent to child
// link, following the same sagging path as the mist wisps, with pulses that travel from parent to child.
// All links share one instanced draw call; endpoints are plain per-instance attributes updated each frame.
import {
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector2,
} from "three"
import type { Vector3 } from "three"

export type Branch = { from: Vector3; to: Vector3; progress: number; alert: boolean }

export type Branches = {
  object3D: Mesh
  /** `from` is the parent end; pulses flow towards `to`. */
  update(dt: number, links: Branch[], gloom: number): void
  setSize(width: number, height: number, pixelRatio: number): void
  dispose(): void
}

const SEGMENTS = 40
const SAG = 12

const vertexShader = /* glsl */ `
attribute float aT;
attribute float aSide;
attribute vec3 aFrom;
attribute vec3 aTo;
attribute vec3 aInfo;   // x progress, y phase, z alert
uniform vec2 uResolution;
uniform float uHalfWidth;
varying float vT;
varying float vSide;
varying vec3 vInfo;

vec3 pathAt(float t) {
  vec3 p = mix(aFrom, aTo, t);
  p.y -= sin(t * 3.14159265) * ${SAG.toFixed(1)};
  return p;
}

void main() {
  vT = aT;
  vSide = aSide;
  vInfo = aInfo;
  mat4 viewProjection = projectionMatrix * viewMatrix;
  vec4 here = viewProjection * vec4(pathAt(aT), 1.0);
  vec4 ahead = viewProjection * vec4(pathAt(aT + 0.02), 1.0);
  // widen in screen space so the line stays a constant few pixels at any distance
  vec2 dir = (ahead.xy / max(ahead.w, 0.0001) - here.xy / max(here.w, 0.0001)) * uResolution;
  float len = length(dir);
  dir = len > 0.0001 ? dir / len : vec2(1.0, 0.0);
  here.xy += vec2(-dir.y, dir.x) * aSide * uHalfWidth / uResolution * 2.0 * here.w;
  gl_Position = here;
}
`

const fragmentShader = /* glsl */ `
uniform float uTime;
uniform float uGloom;
uniform vec3 uColor;
uniform vec3 uAlert;
varying float vT;
varying float vSide;
varying vec3 vInfo;

void main() {
  if (vT > vInfo.x) discard;
  float x = abs(vSide);

  // comet-shaped pulses running from parent to child
  float phase = fract(vT * 2.4 - uTime * 0.42 + vInfo.y);
  float pulse = smoothstep(0.55, 0.96, phase) * (1.0 - smoothstep(0.96, 1.0, phase));
  // the growing tip glows while the branch is still extending
  float tip = (1.0 - smoothstep(0.0, 0.08, vInfo.x - vT)) * step(vInfo.x, 0.995);
  float energy = max(pulse, tip);

  float core = 1.0 - smoothstep(0.16 + 0.14 * energy, 0.34 + 0.22 * energy, x);
  float halo = 1.0 - smoothstep(0.25, 1.0, x);
  // fade where the line dives into the clouds at either end
  float ends = smoothstep(0.0, 0.07, vT) * (1.0 - smoothstep(0.93, 1.0, vT));

  vec3 tint = mix(uColor, uAlert, vInfo.z);
  vec3 bright = tint * (1.15 + 1.7 * energy);
  // a dark rim keeps the line readable over pale ground and bright sky; it lifts to a glow in a storm
  vec3 rim = mix(vec3(0.02, 0.05, 0.1), tint * 0.5, max(uGloom, energy * 0.6));
  vec3 col = mix(rim, bright, core);
  float alpha = max(core, halo * halo * (0.52 + 0.3 * energy)) * ends;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function createBranches(maxLinks = 64): Branches {
  const t: number[] = []
  const side: number[] = []
  const index: number[] = []
  for (let i = 0; i <= SEGMENTS; i++) {
    t.push(i / SEGMENTS, i / SEGMENTS)
    side.push(-1, 1)
    if (i < SEGMENTS) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  }
  const from = new InstancedBufferAttribute(new Float32Array(maxLinks * 3), 3).setUsage(DynamicDrawUsage)
  const to = new InstancedBufferAttribute(new Float32Array(maxLinks * 3), 3).setUsage(DynamicDrawUsage)
  const info = new InstancedBufferAttribute(new Float32Array(maxLinks * 3), 3).setUsage(DynamicDrawUsage)
  const geometry = new InstancedBufferGeometry()
  // three needs a position attribute to size the draw; the shader builds the real one from aT and aSide
  geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(t.length * 3), 3))
  geometry.setAttribute("aT", new Float32BufferAttribute(t, 1))
  geometry.setAttribute("aSide", new Float32BufferAttribute(side, 1))
  geometry.setAttribute("aFrom", from)
  geometry.setAttribute("aTo", to)
  geometry.setAttribute("aInfo", info)
  geometry.setIndex(index)
  geometry.instanceCount = 0

  const uniforms = {
    uTime: { value: 0 },
    uGloom: { value: 0 },
    uHalfWidth: { value: 8 },
    uResolution: { value: new Vector2(1, 1) },
    uColor: { value: new Color("#f4fbff") },
    uAlert: { value: new Color("#ff6a45") },
  }
  // the ribbon's winding flips with its direction on screen, so both faces must draw
  const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: DoubleSide })
  const object3D = new Mesh(geometry, material)
  object3D.frustumCulled = false
  // after the flood water, before the cloud mist, so line ends sink into their clouds
  object3D.renderOrder = 9

  return {
    object3D,
    update(dt, links, gloom) {
      uniforms.uTime.value += dt
      uniforms.uGloom.value = gloom
      const count = Math.min(links.length, maxLinks)
      for (let i = 0; i < count; i++) {
        const link = links[i]
        from.setXYZ(i, link.from.x, link.from.y, link.from.z)
        to.setXYZ(i, link.to.x, link.to.y, link.to.z)
        info.setXYZ(i, link.progress, (i * 0.381966) % 1, link.alert ? 1 : 0)
      }
      from.needsUpdate = true
      to.needsUpdate = true
      info.needsUpdate = true
      geometry.instanceCount = count
      object3D.visible = count > 0
    },
    setSize(width, height, pixelRatio) {
      uniforms.uResolution.value.set(width, height)
      uniforms.uHalfWidth.value = 5 * pixelRatio
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
