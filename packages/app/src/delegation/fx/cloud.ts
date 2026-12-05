// Domain D: misty instanced cloud with GPU mouse dispersal.
//
// Each cloud is one InstancedBufferGeometry of soft billboards scattered over a few seeded lobes.
// Everything that moves is computed in the vertex shader from the rest position:
//   - slow churn along a divergence-free (ABC) flow field,
//   - dispersal from a ring buffer of recent pointer segments held in uniforms. Every particle evaluates a
//     critically damped spring response per segment, so the tunnel opens fast and heals over ~1.5 to 3 s with
//     curl drift, without any per-particle CPU work or render targets.
import {
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  Quaternion,
  RGBAFormat,
  ShaderMaterial,
  Sphere,
  UnsignedByteType,
  Vector3,
  Vector4,
} from "three"
import type { Camera, Intersection, Raycaster } from "three"
import type { CloudHandle, CloudOptions, Role } from "../contracts"

/** The frozen CloudHandle plus the storm controls the scene drives. */
export type StormCloudHandle = CloudHandle & {
  /** 0 = calm white cumulus, 1 = dark towering thundercloud with an anvil crown. The caller ramps it. */
  setStorm(ratio: number): void
  /** Light the cloud from inside, as a lightning flash does. Fades by itself. */
  flash(strength: number): void
  /** Fraction (0..1] of the particles drawn; lower it when the sky is crowded or frames run long. */
  setDetail(fraction: number): void
}

const EVENTS = 12

// people who asked for less motion get no flashes inside the clouds
const lessMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined

/** Direction towards the sun used for the baked self-shadowing. Point the scene's key light the same way. */
export const CLOUD_SUN_DIRECTION = new Vector3(0.45, 0.8, 0.35).normalize()

const ROLES: Record<Role, { count: number; scale: number; tint: [number, number, number] }> = {
  delegator: { count: 1300, scale: 1.2, tint: [1, 1, 1] },
  domain: { count: 1000, scale: 1.08, tint: [1, 1, 1] },
  subdomain: { count: 800, scale: 1, tint: [1, 1, 1] },
  worker: { count: 600, scale: 0.88, tint: [1, 1, 1] },
  escalation: { count: 700, scale: 0.95, tint: [1, 0.87, 0.8] },
}

// an idle cloud still has to read clearly against the city from the top view
const RADIUS_MIN = 31
const RADIUS_MAX = 60
const FLAT_BASE = -0.14

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash2(x: number, y: number, s: number) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function vnoise(x: number, y: number, s: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi, s)
  const b = hash2(xi + 1, yi, s)
  const c = hash2(xi, yi + 1, s)
  const d = hash2(xi + 1, yi + 1, s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function fbm(x: number, y: number, s: number, octaves: number) {
  let amp = 0.5
  let freq = 1
  let sum = 0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x * freq, y * freq, s + i * 17)
    norm += amp
    amp *= 0.5
    freq *= 2.03
  }
  return sum / norm
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// One 2x2 atlas of wispy puffs shared by every cloud. R = density, G = inner detail.
const sprite = { texture: undefined as DataTexture | undefined, users: 0 }

function acquireSprite() {
  sprite.users++
  if (sprite.texture) return sprite.texture
  const cell = 128
  const size = cell * 2
  const data = new Uint8Array(size * size * 4)
  for (let variant = 0; variant < 4; variant++) {
    const seed = 101 + variant * 53
    const ox = (variant % 2) * cell
    const oy = Math.floor(variant / 2) * cell
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const px = ((x + 0.5) / cell) * 2 - 1
        const py = ((y + 0.5) / cell) * 2 - 1
        const wx = px + (fbm(px * 1.6 + 7, py * 1.6 + 3, seed, 3) - 0.5) * 0.5
        const wy = py + (fbm(px * 1.6 - 4, py * 1.6 + 9, seed + 5, 3) - 0.5) * 0.5
        const n = fbm(px * 2.6 + 11, py * 2.6 + 5, seed + 9, 4)
        const body = 1 - smooth(0.08, 0.95, Math.hypot(wx, wy) + (n - 0.5) * 0.7)
        const density =
          Math.pow(body, 1.25) *
          (0.7 + 0.3 * fbm(px * 6, py * 6, seed + 21, 3)) *
          (1 - smooth(0.78, 0.98, Math.hypot(px, py)))
        const i = ((oy + y) * size + ox + x) * 4
        data[i] = Math.round(Math.min(1, density) * 255)
        data[i + 1] = Math.round(fbm(px * 4.5 + 2, py * 4.5 + 8, seed + 33, 4) * 255)
        data[i + 2] = 255
        data[i + 3] = 255
      }
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  sprite.texture = texture
  return texture
}

function releaseSprite() {
  sprite.users--
  if (sprite.users > 0 || !sprite.texture) return
  sprite.texture.dispose()
  sprite.texture = undefined
}

const vertexShader = /* glsl */ `
#define EVENTS ${EVENTS}
attribute vec3 aRest;
attribute vec4 aParams;   // x size, y seed, z sun occlusion, w appear threshold
attribute vec4 aParams2;  // x edge factor, y sprite variant, z rain skirt, w spring tau
uniform float uTime;
uniform float uLoad;
uniform float uRain;
uniform float uActive;
uniform float uFlash;
uniform float uStorm;
uniform float uChurn;
uniform float uDetail;
uniform float uDensity;
uniform float uPushRadius;
uniform vec3 uScale;
uniform vec2 uYRange;
uniform vec3 uSunDir;
uniform vec3 uCamLocal;
uniform vec3 uTint;
uniform vec4 uEvA[EVENTS];  // xyz segment start, w birth time
uniform vec4 uEvB[EVENTS];  // xyz segment end, w strength
uniform vec3 uEvV[EVENTS];  // view ray through the pointer, so the tunnel is cut along the line of sight
uniform vec3 uEvD[EVENTS];  // drag along the pointer velocity
varying vec2 vUv;
varying vec2 vAtlas;
varying vec4 vColor;
varying float vRim;

// ABC flow: divergence-free, so particles swirl without bunching up.
vec3 flow(vec3 p) {
  return vec3(sin(p.y) - cos(p.z), sin(p.z) - cos(p.x), sin(p.x) - cos(p.y));
}

void main() {
  vUv = uv;
  vAtlas = vec2(0.0);
  vColor = vec4(0.0);
  vRim = 0.0;

  float seed = aParams.y;
  float appear = smoothstep(aParams.w - 0.08, aParams.w + 0.08, uDensity);
  // a stable random subset is dropped when the sky is crowded; the survivors grow a little to cover for it
  if (appear < 0.004 || fract(seed * 91.37) > uDetail) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float R = uScale.x;
  float hgt = clamp((aRest.y - uYRange.x) / (uYRange.y - uYRange.x), 0.0, 1.0);

  // thundercloud: the body towers up from its flat base, pinches a little at the waist and its crown
  // spreads sideways into an anvil
  vec3 rest = aRest;
  float crown = smoothstep(0.5, 0.95, hgt);
  rest.y = uYRange.x + (aRest.y - uYRange.x) * (1.0 + uStorm * (1.5 - 0.6 * crown));
  rest.xz *= 1.0 + uStorm * (0.55 * crown - 0.12 * sin(3.14159 * min(hgt * 1.6, 1.0)) * (1.0 - crown));
  vec3 pos = rest * uScale;

  // slow breathing, stronger while the agent is active or raining
  vec3 q = aRest * 2.3 + seed * 6.2831;
  vec3 churn = flow(q + uTime * (0.12 + 0.3 * uActive) + uChurn) + 0.5 * flow(q.zxy * 2.1 - uTime * (0.17 + 0.2 * uActive) - uChurn * 1.3);
  pos += churn * R * (0.012 + 0.045 * uActive + 0.02 * uRain + 0.05 * uStorm);
  // storm: whole billows roll over each other (low spatial frequency, so neighbours move together)
  pos += flow(aRest.yzx * 1.15 + uChurn * 0.8 + 1.7) * R * 0.085 * uStorm * (0.45 + 0.55 * hgt);

  // dispersal: sum the spring response to every recent pointer segment
  vec3 disp = vec3(0.0);
  float stir = 0.0;
  float tau = aParams2.w;
  for (int i = 0; i < EVENTS; i++) {
    float age = uTime - uEvA[i].w;
    float strength = uEvB[i].w;
    if (age < 0.0 || age > 6.0 || strength <= 0.0) continue;
    vec3 V = uEvV[i];
    vec3 pa = pos - uEvA[i].xyz;
    vec3 ba = uEvB[i].xyz - uEvA[i].xyz;
    pa -= V * dot(pa, V) * 0.94;
    ba -= V * dot(ba, V) * 0.94;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
    vec3 d = pa - ba * h;
    float dist = length(d);
    float fall = 1.0 - smoothstep(0.0, uPushRadius, dist);
    fall *= fall;
    if (fall <= 0.0) continue;
    // fast push out, critically damped return
    float env = (1.0 - exp(-age / 0.07)) * (1.0 + age / tau) * exp(-age / tau);
    vec3 dir = dist > 0.001 ? d / dist : vec3(0.0, 1.0, 0.0);
    float w = fall * env * strength;
    disp += (dir * uPushRadius * 1.3 + uEvD[i]) * w;
    stir += w;
  }
  float dl = length(disp);
  float maxD = uPushRadius * 1.5;
  if (dl > 0.0001) disp *= maxD * (1.0 - exp(-dl / maxD)) / dl;
  float s = clamp(stir, 0.0, 1.0);
  vec3 curl = flow(pos * 0.09 + uTime * 0.9 + seed * 2.0) + 0.6 * flow(pos.yzx * 0.21 - uTime * 1.3 + seed * 5.0);
  pos += disp + curl * s * uPushRadius * 0.22;

  // rain skirt: wisps sag below the base while it rains
  float virga = aParams2.z * uRain;
  pos.y -= virga * R * (0.22 + 0.1 * sin(uTime * 0.6 + seed * 40.0));

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  float thin = 1.0 - uDetail;
  float size = aParams.x * R * length(modelMatrix[0].xyz) * mix(0.55, 1.0, appear) * (1.0 - 0.3 * s) * (1.0 + 0.28 * thin + 0.22 * uStorm);
  float nearFade = smoothstep(size * 0.25, size * 1.4, -mv.z);
  float ang = seed * 6.2831 + uTime * (0.02 + 0.06 * uActive) * (seed - 0.5) * 2.0;
  float ca = cos(ang);
  float sa = sin(ang);
  vec2 corner = position.xy * 2.0;
  mv.xy += vec2(corner.x * ca - corner.y * sa, corner.x * sa + corner.y * ca) * size;
  gl_Position = projectionMatrix * mv;

  float variant = aParams2.y;
  vAtlas = vec2(mod(variant, 2.0), floor(variant * 0.5)) * 0.5;

  // cheap lighting: baked occlusion towards the sun, brighter tops, darker bellies
  float edge = aParams2.x;
  float shade = aParams.z;
  // a storm darkens every cloud as if it were fully loaded, then a good deal further
  float ld = max(uLoad, uStorm);
  float lit = exp(-shade * mix(1.3, 3.0, ld));
  float belly = (1.0 - hgt) * (1.0 - hgt) * mix(0.12, 0.5, ld);
  // thin outer mist lets skylight through, which keeps storm bellies from reading as one flat blob
  float L = clamp(lit * 0.72 + hgt * 0.36 - belly + edge * edge * 0.24, 0.0, 1.0);
  vec3 lightCol = mix(vec3(1.0, 0.995, 0.975), vec3(0.56, 0.58, 0.63), ld * ld * 0.9 + ld * 0.1);
  vec3 shadeCol = mix(vec3(0.56, 0.65, 0.82), vec3(0.15, 0.16, 0.2), smoothstep(0.0, 1.0, ld));
  lightCol = mix(lightCol, vec3(0.2, 0.21, 0.26), uStorm * (0.92 - 0.14 * crown));
  shadeCol = mix(shadeCol, vec3(0.045, 0.05, 0.075), uStorm * 0.85);
  shadeCol *= 1.0 - 0.3 * uRain;
  vec3 col = mix(shadeCol, lightCol, L) * uTint * (0.88 + 0.24 * fract(seed * 13.7));

  // silver lining when looking towards the sun through the cloud's edge
  float back = max(dot(normalize(pos - uCamLocal), uSunDir), 0.0);
  float rim = pow(back, 3.0) * smoothstep(0.45, 1.0, edge);
  col += vec3(1.0, 0.94, 0.82) * rim * 0.55 * (1.0 - 0.5 * uLoad) * (1.0 - 0.8 * uStorm);
  col += vec3(0.7, 0.82, 1.0) * uFlash * (1.0 - 0.6 * edge) * (0.6 + 0.4 * sin(seed * 31.0 + uTime * 40.0));
  vRim = (rim * 0.8 + 0.12 * (1.0 - shade) * (1.0 - uLoad)) * (1.0 - 0.8 * uStorm);

  float alpha = (mix(0.15, 0.2, ld) + 0.05 * uStorm) * (0.7 + 0.6 * fract(seed * 7.31)) * (1.0 + 0.6 * thin);
  alpha *= appear * nearFade * (1.0 - 0.6 * s) * (1.0 - 0.45 * virga);
  vColor = vec4(col, alpha);
}
`

const fragmentShader = /* glsl */ `
uniform sampler2D uSprite;
varying vec2 vUv;
varying vec2 vAtlas;
varying vec4 vColor;
varying float vRim;

void main() {
  vec4 puff = texture2D(uSprite, vAtlas + (vUv * 0.96 + 0.02) * 0.5);
  float alpha = puff.r * vColor.a;
  if (alpha < 0.003) discard;
  float thin = 1.0 - puff.r;
  vec3 col = vColor.rgb * (0.82 + 0.36 * puff.g);
  col += vec3(1.0, 0.95, 0.85) * vRim * thin * thin * 0.4;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

type Particle = {
  x: number
  y: number
  z: number
  size: number
  seed: number
  shade: number
  threshold: number
  edge: number
  variant: number
  skirt: number
  tau: number
}

function buildParticles(count: number, rand: () => number) {
  const lobes = [{ x: 0, y: 0.06, z: 0, r: 0.6 }]
  const ring = 4 + Math.floor(rand() * 4)
  const stretch = 1 + rand() * 0.35
  const turn = rand() * Math.PI
  for (let i = 0; i < ring; i++) {
    const ang = ((i + rand() * 0.8) / ring) * Math.PI * 2
    const dist = 0.3 + rand() * 0.42
    const x = Math.cos(ang) * dist * stretch
    const z = Math.sin(ang) * dist
    lobes.push({
      x: x * Math.cos(turn) - z * Math.sin(turn),
      y: (rand() - 0.3) * 0.22,
      z: x * Math.sin(turn) + z * Math.cos(turn),
      r: 0.26 + rand() * 0.26,
    })
  }
  const turrets = 1 + Math.floor(rand() * 2)
  for (let i = 0; i < turrets; i++) {
    lobes.push({ x: (rand() - 0.5) * 0.5, y: 0.3 + rand() * 0.2, z: (rand() - 0.5) * 0.5, r: 0.22 + rand() * 0.16 })
  }
  // normalise so the widest horizontal extent is exactly 1 (handle.radius stays honest)
  const extent = Math.max(...lobes.map((lobe) => Math.hypot(lobe.x, lobe.z) + lobe.r))
  lobes.forEach((lobe) => {
    lobe.x /= extent
    lobe.y /= extent
    lobe.z /= extent
    lobe.r /= extent
  })
  const weights = lobes.map((lobe) => Math.pow(lobe.r, 2.2))
  const total = weights.reduce((sum, w) => sum + w, 0)
  const sun = CLOUD_SUN_DIRECTION

  const particles: Particle[] = []
  for (let i = 0; i < count; i++) {
    let pick = rand() * total
    let lobe = lobes[0]
    for (let j = 0; j < lobes.length; j++) {
      pick -= weights[j]
      if (pick <= 0) {
        lobe = lobes[j]
        break
      }
    }
    const cosT = rand() * 2 - 1
    const sinT = Math.sqrt(1 - cosT * cosT)
    const phi = rand() * Math.PI * 2
    const t = Math.pow(rand(), 0.5)
    const x = lobe.x + sinT * Math.cos(phi) * t * lobe.r
    const z = lobe.z + sinT * Math.sin(phi) * t * lobe.r
    const rawY = lobe.y + cosT * t * lobe.r * 0.72
    const y = rawY < FLAT_BASE ? FLAT_BASE + (rawY - FLAT_BASE) * 0.3 : rawY

    // edge factor: 0 deep inside any lobe, 1 on the outer shell
    const edge = Math.min(1, ...lobes.map((other) => Math.hypot(x - other.x, y - other.y, z - other.z) / other.r))

    // optical depth towards the sun through the lobe set
    const occlusion = lobes.reduce((sum, other) => {
      const ox = x - other.x
      const oy = y - other.y
      const oz = z - other.z
      const b = ox * sun.x + oy * sun.y + oz * sun.z
      const disc = b * b - (ox * ox + oy * oy + oz * oz - other.r * other.r)
      if (disc <= 0) return sum
      const root = Math.sqrt(disc)
      return sum + Math.max(0, -b + root) - Math.max(0, -b - root)
    }, 0)

    particles.push({
      x,
      y,
      z,
      size: (0.26 + rand() * 0.3) * (1.1 - 0.35 * edge),
      seed: rand(),
      shade: 1 - Math.exp(-occlusion * 1.4),
      threshold: rand(),
      edge,
      variant: Math.floor(rand() * 4),
      skirt: y < FLAT_BASE + 0.06 && rand() < 0.5 ? 0.4 + rand() * 0.6 : 0,
      tau: 0.32 + rand() * 0.3,
    })
  }
  return particles
}

function buildGeometry(particles: Particle[]) {
  const rest = new Float32Array(particles.length * 3)
  const params = new Float32Array(particles.length * 4)
  const params2 = new Float32Array(particles.length * 4)
  particles.forEach((p, i) => {
    rest.set([p.x, p.y, p.z], i * 3)
    params.set([p.size, p.seed, p.shade, p.threshold], i * 4)
    params2.set([p.edge, p.variant, p.skirt, p.tau], i * 4)
  })
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3))
  geometry.setAttribute("uv", new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute("aRest", new InstancedBufferAttribute(rest, 3))
  geometry.setAttribute("aParams", new InstancedBufferAttribute(params, 4))
  geometry.setAttribute("aParams2", new InstancedBufferAttribute(params2, 4))
  geometry.instanceCount = particles.length
  geometry.boundingSphere = new Sphere(new Vector3(0, 0, 0), RADIUS_MAX * 2.4)
  return geometry
}

export function createCloud(opts: CloudOptions): StormCloudHandle {
  const role = ROLES[opts.role] ?? ROLES.worker
  const rand = mulberry32(Math.floor(Math.abs(opts.seed) * 9973 + 1))
  const particles = buildParticles(role.count, rand)
  const yMin = Math.min(...particles.map((p) => p.y))
  const yMax = Math.max(...particles.map((p) => p.y))

  const uniforms = {
    uSprite: { value: acquireSprite() },
    uTime: { value: 0 },
    uLoad: { value: 0 },
    uRain: { value: 0 },
    uActive: { value: 0 },
    uFlash: { value: 0 },
    uStorm: { value: 0 },
    uChurn: { value: 0 },
    uDetail: { value: 1 },
    uDensity: { value: 0.56 },
    uPushRadius: { value: 12 },
    uScale: { value: new Vector3(RADIUS_MIN, RADIUS_MIN * 0.62, RADIUS_MIN) },
    uYRange: { value: [yMin, yMax] },
    uSunDir: { value: CLOUD_SUN_DIRECTION.clone() },
    uCamLocal: { value: new Vector3(0, 400, 0) },
    uTint: { value: new Vector3(...role.tint) },
    uEvA: { value: Array.from({ length: EVENTS }, () => new Vector4(0, 0, 0, -100)) },
    uEvB: { value: Array.from({ length: EVENTS }, () => new Vector4(0, 0, 0, 0)) },
    uEvV: { value: Array.from({ length: EVENTS }, () => new Vector3()) },
    uEvD: { value: Array.from({ length: EVENTS }, () => new Vector3()) },
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  })

  // Unsorted instances are fine for soft mist as long as bright tops and dark bellies composite in the right
  // order, so keep one geometry ordered bottom-to-top (camera above) and one top-to-bottom (camera below).
  const ascending = [...particles].sort((a, b) => a.y - b.y)
  const fromAbove = new Mesh(buildGeometry(ascending), material)
  const fromBelow = new Mesh(buildGeometry([...ascending].reverse()), material)
  fromBelow.visible = false
  // mist never writes depth, so it has to composite after the flood water and other transparent ground effects
  fromAbove.renderOrder = 10
  fromBelow.renderOrder = 10
  const group = new Group()
  group.add(fromAbove, fromBelow)

  const state = {
    time: 0,
    load: 0,
    targetLoad: 0,
    rain: 0,
    targetRain: 0,
    active: 0,
    targetActive: 0,
    flash: 0,
    storm: 0,
    churn: 0,
    slot: 0,
    lastDisturb: -100,
    hasCamera: false,
  }
  const lastPoint = new Vector3()
  const camLocal = uniforms.uCamLocal.value
  const local = new Vector3()
  const start = new Vector3()
  const vel = new Vector3()
  const view = new Vector3()
  const flat = new Vector3()
  const quat = new Quaternion()
  const sphere = new Sphere()

  const handle: StormCloudHandle = {
    object3D: group,
    baseHeight: (FLAT_BASE - 0.05) * RADIUS_MIN * 0.62 * role.scale,
    radius: RADIUS_MIN * role.scale,
    setLoad(ratio) {
      state.targetLoad = Math.min(1, Math.max(0, ratio))
    },
    setRain(intensity) {
      state.targetRain = Math.min(1, Math.max(0, intensity))
    },
    setActive(active) {
      state.targetActive = active ? 1 : 0
    },
    setStorm(ratio) {
      state.storm = Math.min(1, Math.max(0, ratio))
    },
    flash(strength) {
      state.flash = Math.max(state.flash, strength)
    },
    setDetail(fraction) {
      uniforms.uDetail.value = Math.min(1, Math.max(0.2, fraction))
    },
    disturb(worldPoint, velocity) {
      group.updateWorldMatrix(true, false)
      group.worldToLocal(local.copy(worldPoint))
      vel.copy(velocity).applyQuaternion(group.getWorldQuaternion(quat).invert())
      const speed = vel.length()
      // a non-finite pointer sample would write NaN into the event uniforms and blank every particle
      if (!Number.isFinite(speed) || !Number.isFinite(local.lengthSq())) return
      const push = uniforms.uPushRadius.value
      if (state.hasCamera) view.copy(local).sub(camLocal).normalize()
      else view.set(0, 0, 0)

      // ignore pointers whose line of sight misses the cloud entirely
      flat.copy(local).addScaledVector(view, -local.dot(view))
      if (flat.length() > handle.radius * 1.5 + push) return

      const fresh = state.time - state.lastDisturb > 0.25
      if (fresh) {
        if (speed > 0.001) start.copy(local).addScaledVector(vel, -Math.min(push * 0.5, speed * 0.016) / speed)
        else start.copy(local)
      } else {
        start.copy(lastPoint)
        const step = start.distanceTo(local)
        // wait until the pointer has travelled far enough to deserve its own segment
        if (step < push * 0.3) return
        // a jump (pointer left and re-entered) should not carve one giant slab
        if (step > push * 6) start.sub(local).multiplyScalar(push / step).add(local)
      }

      const slot = state.slot
      state.slot = (slot + 1) % EVENTS
      uniforms.uEvA.value[slot].set(start.x, start.y, start.z, state.time)
      uniforms.uEvB.value[slot].set(local.x, local.y, local.z, Math.min(1, 0.5 + speed / 120))
      uniforms.uEvV.value[slot].copy(view)
      if (speed > 0.001) uniforms.uEvD.value[slot].copy(vel).multiplyScalar((push * 0.45 * Math.min(1, speed / 80)) / speed)
      else uniforms.uEvD.value[slot].set(0, 0, 0)
      lastPoint.copy(local)
      state.lastDisturb = state.time
    },
    update(dt, camera: Camera) {
      const step = Math.min(Math.max(dt, 0), 0.1)
      state.time += step
      const ease = 1 - Math.exp(-step * 2.2)
      state.load += (state.targetLoad - state.load) * ease
      state.rain += (state.targetRain - state.rain) * ease
      state.active += (state.targetActive - state.active) * ease

      const grown = state.load * state.load * (3 - 2 * state.load)
      const radius = (RADIUS_MIN + (RADIUS_MAX - RADIUS_MIN) * grown) * role.scale
      const tall = radius * (0.62 + 0.2 * state.load)
      handle.radius = radius
      handle.baseHeight = (FLAT_BASE - 0.05) * tall

      // rare sheet lightning once the cloud is saturated and raining hard, and faint flickers inside any thundercloud
      if (!lessMotion?.matches) {
        if (state.load > 0.8 && state.rain > 0.5 && rand() < step * 0.3) state.flash = Math.max(state.flash, 1)
        if (state.storm > 0.7 && rand() < step * 0.16) state.flash = Math.max(state.flash, 0.35 + 0.35 * rand())
      }
      state.flash *= Math.exp(-step * 9)
      // the churn phase is integrated here, so changing the storm strength never makes the flow field jump
      state.churn += step * 0.6 * state.storm

      uniforms.uTime.value = state.time
      uniforms.uLoad.value = state.load
      uniforms.uRain.value = state.rain
      uniforms.uActive.value = state.active
      uniforms.uFlash.value = state.flash
      uniforms.uStorm.value = state.storm
      uniforms.uChurn.value = state.churn
      uniforms.uDensity.value = 0.56 + 0.49 * Math.max(state.load, 0.8 * state.storm)
      uniforms.uPushRadius.value = radius * 0.42
      uniforms.uScale.value.set(radius, tall, radius)

      group.updateWorldMatrix(true, false)
      camera.updateWorldMatrix(true, false)
      group.worldToLocal(camLocal.setFromMatrixPosition(camera.matrixWorld))
      state.hasCamera = true
      fromAbove.visible = camLocal.y >= 0
      fromBelow.visible = !fromAbove.visible
    },
    dispose() {
      group.removeFromParent()
      fromAbove.geometry.dispose()
      fromBelow.geometry.dispose()
      material.dispose()
      releaseSprite()
    },
  }

  // Let a plain Raycaster pick the cloud by its bounding sphere instead of the single base quad.
  fromAbove.raycast = (raycaster: Raycaster, intersects: Intersection[]) => {
    sphere.center.setFromMatrixPosition(group.matrixWorld)
    sphere.radius = handle.radius * 1.05
    const hit = raycaster.ray.intersectSphere(sphere, local)
    if (!hit) return
    const distance = raycaster.ray.origin.distanceTo(hit)
    if (distance < raycaster.near || distance > raycaster.far) return
    intersects.push({ distance, point: hit.clone(), object: fromAbove })
  }
  fromBelow.raycast = () => {}

  return handle
}
