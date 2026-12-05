// Domain D — misty particle clouds.
// Each cloud is one instanced draw of soft noise sprites laid over a few seeded lobes. Everything that moves
// (churn, load growth, pointer dispersal and healing) is computed in the vertex shader from the rest positions,
// so the CPU only writes a handful of uniforms per frame.
import {
  DataTexture,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  Sphere,
  UnsignedByteType,
  Vector3,
  Vector4,
  type Camera,
  type OrthographicCamera,
} from "three"
import type { CloudHandle, CloudOptions, NodeRole } from "../contracts"

const SEGMENTS = 32
/** Direction towards the sun, shared by every cloud (world space). */
export const CLOUD_SUN = new Vector3(0.42, 0.82, 0.38).normalize()

const ROLE: Record<NodeRole, { r0: number; r1: number; count: number; dark: number }> = {
  delegator: { r0: 45, r1: 80, count: 1200, dark: 0 },
  domain: { r0: 30, r1: 55, count: 800, dark: 0 },
  subdomain: { r0: 22, r1: 40, count: 600, dark: 0 },
  worker: { r0: 15, r1: 30, count: 380, dark: 0 },
  escalation: { r0: 30, r1: 50, count: 800, dark: 0.5 },
}

function mulberry(seed: number) {
  let a = (seed | 0) + 0x6d2b79f5
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── Shared sprite atlas: 2×2 soft noise puffs, generated once ────────────────
let spriteCache: DataTexture | undefined
function sprite() {
  if (spriteCache) return spriteCache
  const tile = 128
  const size = tile * 2
  const data = new Uint8Array(size * size)
  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
    return s - Math.floor(s)
  }
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const xf = x - xi
    const yf = y - yi
    const u = xf * xf * (3 - 2 * xf)
    const v = yf * yf * (3 - 2 * yf)
    const a = hash(xi, yi)
    const b = hash(xi + 1, yi)
    const c = hash(xi, yi + 1)
    const d = hash(xi + 1, yi + 1)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
  }
  const fbm = (x: number, y: number) =>
    (noise(x, y) + noise(x * 2.03, y * 2.03) * 0.5 + noise(x * 4.1, y * 4.1) * 0.25 + noise(x * 8.2, y * 8.2) * 0.125) /
    1.875
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  for (let v = 0; v < 4; v++) {
    const ox = (v % 2) * tile
    const oy = Math.floor(v / 2) * tile
    for (let y = 0; y < tile; y++) {
      for (let x = 0; x < tile; x++) {
        const u = (x + 0.5) / tile - 0.5
        const w = (y + 0.5) / tile - 0.5
        const base = Math.max(0, 1 - Math.sqrt(u * u + w * w) * 2)
        const n = fbm(u * 5.5 + v * 17.3 + 4, w * 5.5 + v * 9.1 + 4)
        const d = smooth(0, 0.78, base * 1.1 + (n - 0.52) * 0.75 * (1 - base * 0.6)) * smooth(0, 0.32, base)
        data[(oy + y) * size + ox + x] = Math.round(Math.pow(d, 1.25) * 255)
      }
    }
  }
  const tex = new DataTexture(data, size, size, RedFormat, UnsignedByteType)
  tex.minFilter = LinearMipmapLinearFilter
  tex.magFilter = LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  spriteCache = tex
  return tex
}

// The shader source is identical for every cloud, so three compiles one program and reuses it.
const vertexShader = /* glsl */ `
#define N ${SEGMENTS}
uniform float uTime;
uniform float uChurn;
uniform float uLoad;
uniform float uActive;
uniform float uRain;
uniform float uRadius;
uniform vec3 uSun;
uniform vec4 uDA[N];
uniform vec4 uDB[N];
uniform vec4 uDN[N];
attribute vec3 aRest;
attribute vec4 aA; // size, rotation, rank, baked sun shade
attribute vec4 aB; // heal rand, phase rand, sprite variant, alpha
varying vec2 vUv;
varying vec2 vSunUv;
varying vec4 vP; // shade, alpha, backlight, variant
varying float vBelly;

// Divergence-free ABC flow: a cheap stand-in for curl noise.
vec3 flow(vec3 p) {
  return vec3(sin(p.z) + cos(p.y), sin(p.x) + cos(p.z), sin(p.y) + cos(p.x));
}

void main() {
  vec3 rest = aRest;
  rest.y *= rest.y > 0. ? mix(1., 1.4, uLoad) : mix(1., 1.25, uLoad);
  float seed = aB.y * 6.2831;
  vec3 pos = rest + flow(rest * 2.6 + seed + uChurn) * (0.016 + 0.05 * uActive);

  // Pointer dispersal. Every ring-buffer entry is a short stroke of the pointer path seen along the view ray, so
  // the push happens in the plane facing the viewer: outward from the path plus along its direction of travel.
  vec3 pushSum = vec3(0.);
  float wsum = 0.;
  float heal = mix(1.5, 3.0, aB.x);
  vec3 jit = vec3(cos(seed), sin(seed * 1.7), sin(seed)) * 0.03;
  for (int i = 0; i < N; i++) {
    vec4 a = uDA[i];
    float age = uTime - a.w;
    if (age < 0. || age > 3.1) continue;
    vec3 n = uDN[i].xyz;
    vec3 ab = uDB[i].xyz - a.xyz;
    ab -= n * dot(ab, n);
    vec3 ap = rest - a.xyz;
    ap -= n * dot(ap, n);
    float h = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
    vec3 off = ap - ab * h + jit - n * dot(jit, n);
    float d2 = dot(off, off);
    float str = uDB[i].w;
    float r = 0.11 + 0.04 * str;
    float fall = exp(-d2 / (r * r));
    if (fall < 0.01) continue;
    float s = age / heal;
    float env = smoothstep(0., 0.2, age) * (1. - smoothstep(0.12, 1., s));
    float w = fall * env * str;
    vec3 dir = off * inversesqrt(max(d2, 1e-6));
    vec3 along = ab * inversesqrt(max(dot(ab, ab), 1e-6));
    // Drift peaks mid-heal so the mist wanders home instead of retracing its path.
    vec3 drift = flow(rest * 4.1 + seed + uTime * 0.6) * sin(3.14159 * clamp(s, 0., 1.)) * 0.4;
    pushSum += (dir + along * 0.45 + drift) * w;
    wsum += w;
  }
  float thin = clamp(wsum, 0., 1.);
  pos += pushSum / max(wsum, 1e-4) * (1. - exp(-wsum * 1.4)) * 0.28;

  // Rain makes the underside sag.
  float belly = 1. - smoothstep(-0.12, 0.14, aRest.y);
  pos.y -= uRain * belly * aB.x * 0.09;

  vec4 mv = modelViewMatrix * vec4(pos, 1.);
  float size = aA.x * uRadius * mix(0.92, 1.12, uLoad) * (1. - 0.3 * thin);
  float rot = aA.y + uChurn * (aB.y - .5) * 0.5;
  float c = cos(rot);
  float sn = sin(rot);
  mv.xy += mat2(c, sn, -sn, c) * position.xy * size;
  gl_Position = projectionMatrix * mv;

  vec3 sunView = (viewMatrix * vec4(uSun, 0.)).xyz;
  vSunUv = mat2(c, -sn, sn, c) * sunView.xy;
  vUv = uv;

  float density = mix(0.56, 1.08, uLoad);
  float visible = 1. - smoothstep(density - 0.08, density, aA.z);
  // Fade sprites the camera is about to fly through instead of letting them pop.
  float nearFade = smoothstep(size * 0.15, size * 1.1, -mv.z);
  float alpha = aB.w * visible * mix(0.62, 1., uLoad) * (1. - 0.5 * thin) * nearFade;
  float back = pow(max(dot(normalize(mv.xyz), sunView), 0.), 3.);
  vP = vec4(aA.w, alpha, back, aB.z);
  vBelly = belly;
}
`

const fragmentShader = /* glsl */ `
uniform sampler2D uSprite;
uniform float uDarkness;
uniform float uRain;
varying vec2 vUv;
varying vec2 vSunUv;
varying vec4 vP;
varying float vBelly;

void main() {
  vec2 cell = vec2(mod(vP.w, 2.), floor(vP.w * .5));
  float d = texture2D(uSprite, (vUv + cell) * .5).r;
  float a = d * vP.y;
  if (a < 0.004) discard;
  // Each puff gets a little relief from the sun's screen direction on top of the baked self-shadowing.
  float relief = dot(vUv - .5, vSunUv);
  float lit = clamp(0.2 + 0.8 * vP.x + relief * 0.5 * (1. - vP.x * 0.4), 0., 1.);
  lit = lit * lit * (3. - 2. * lit);
  float dark = uDarkness;
  vec3 hi = mix(vec3(1.0, 0.995, 0.98), vec3(0.62, 0.64, 0.69), dark * 0.85);
  vec3 lo = mix(vec3(0.73, 0.80, 0.91), vec3(0.19, 0.20, 0.25), dark);
  lo *= 1. - 0.22 * uRain * vBelly;
  vec3 col = mix(lo, hi, lit);
  // Silver lining: thin mist glows when the sun is behind it.
  col += vec3(1.0, 0.95, 0.86) * vP.z * (1. - d) * mix(0.55, 0.3, dark);
  gl_FragColor = vec4(col, a);
}
`

type Lobe = { c: [number, number, number]; r: [number, number, number] }

function build(role: NodeRole, seed: number) {
  const cfg = ROLE[role]
  const rnd = mulberry(seed * 2654435761 + cfg.count)
  const lobes: Lobe[] = [{ c: [0, 0.04, 0], r: [0.6, 0.34, 0.52] }]
  const sides = 4 + Math.floor(rnd() * 4)
  for (let i = 0; i < sides; i++) {
    const angle = rnd() * Math.PI * 2
    const dist = 0.3 + rnd() * 0.4
    const rx = 0.25 + rnd() * 0.22
    lobes.push({
      c: [Math.cos(angle) * dist, (rnd() - 0.35) * 0.16, Math.sin(angle) * dist * 0.85],
      r: [rx, rx * (0.55 + rnd() * 0.4), rx * (0.8 + rnd() * 0.4)],
    })
  }
  const towers = 1 + Math.floor(rnd() * 3)
  for (let i = 0; i < towers; i++) {
    const rx = 0.2 + rnd() * 0.14
    lobes.push({ c: [(rnd() - 0.5) * 0.55, 0.2 + rnd() * 0.14, (rnd() - 0.5) * 0.45], r: [rx, rx * 0.9, rx] })
  }
  const volume = lobes.map((l) => l.r[0] * l.r[1] * l.r[2])
  const total = volume.reduce((a, b) => a + b, 0)

  const n = cfg.count
  const rest = new Float32Array(n * 3)
  const a = new Float32Array(n * 4)
  const b = new Float32Array(n * 4)
  // Fewer particles means each one has to cover more of the cloud.
  const sizeMul = Math.min(1.5, Math.max(0.9, Math.sqrt(900 / n)))
  const floor = -0.13
  let reach = 0
  let minY = 0
  for (let i = 0; i < n; i++) {
    let pick = rnd() * total
    let lobe = lobes[0]
    for (let k = 0; k < lobes.length; k++) {
      pick -= volume[k]
      if (pick <= 0) {
        lobe = lobes[k]
        break
      }
    }
    const z = rnd() * 2 - 1
    const phi = rnd() * Math.PI * 2
    const ring = Math.sqrt(1 - z * z)
    const rad = Math.pow(rnd(), 0.4)
    const x = lobe.c[0] + Math.cos(phi) * ring * rad * lobe.r[0]
    const yRaw = lobe.c[1] + z * rad * lobe.r[1]
    const y = yRaw < floor ? floor + (yRaw - floor) * 0.2 : yRaw
    const zz = lobe.c[2] + Math.sin(phi) * ring * rad * lobe.r[2]

    // Baked self-shadowing: optical depth through every lobe on the way to the sun.
    let depth = 0
    for (const l of lobes) {
      const ox = (x - l.c[0]) / l.r[0]
      const oy = (y - l.c[1]) / l.r[1]
      const oz = (zz - l.c[2]) / l.r[2]
      const dx = CLOUD_SUN.x / l.r[0]
      const dy = CLOUD_SUN.y / l.r[1]
      const dz = CLOUD_SUN.z / l.r[2]
      const qa = dx * dx + dy * dy + dz * dz
      const qb = ox * dx + oy * dy + oz * dz
      const disc = qb * qb - qa * (ox * ox + oy * oy + oz * oz - 1)
      if (disc <= 0) continue
      const root = Math.sqrt(disc)
      const far = (-qb + root) / qa
      if (far <= 0) continue
      depth += far - Math.max(0, (-qb - root) / qa)
    }

    const surface = rad > 0.82
    const size = (surface ? 0.19 + rnd() * 0.16 : 0.27 + rnd() * 0.24) * sizeMul
    rest[i * 3] = x
    rest[i * 3 + 1] = y
    rest[i * 3 + 2] = zz
    a[i * 4] = size
    a[i * 4 + 1] = rnd() * Math.PI * 2
    a[i * 4 + 2] = rnd()
    a[i * 4 + 3] = Math.exp(-depth * 1.5)
    b[i * 4] = rnd()
    b[i * 4 + 1] = rnd()
    b[i * 4 + 2] = Math.floor(rnd() * 4)
    b[i * 4 + 3] = surface ? 0.15 + rnd() * 0.12 : 0.21 + rnd() * 0.15
    reach = Math.max(reach, Math.hypot(x, zz) + size * 0.22)
    minY = Math.min(minY, y)
  }
  // Normalise so the visible silhouette has a horizontal radius of one unit.
  const k = 1 / reach
  for (let i = 0; i < n; i++) {
    rest[i * 3] *= k
    rest[i * 3 + 1] *= k
    rest[i * 3 + 2] *= k
    a[i * 4] *= k
  }
  // Instances are never depth-sorted, so fix the draw order instead: shaded mist first, sunlit puffs last. The lit
  // surfaces then sit over the dark interior from the top and from the side alike.
  const order = Array.from({ length: n }, (_, i) => ({ i, key: a[i * 4 + 3] + rnd() * 0.3 }))
    .sort((x, y) => x.key - y.key)
    .map((entry) => entry.i)
  const pick = (source: Float32Array, width: number) =>
    Float32Array.from({ length: n * width }, (_, at) => source[order[Math.floor(at / width)] * width + (at % width)])
  return { cfg, rest: pick(rest, 3), a: pick(a, 4), b: pick(b, 4), n, base: (minY - 0.1) * k }
}

export function createCloud(opts: CloudOptions): CloudHandle {
  const shape = build(opts.role, opts.seed)
  const cfg = shape.cfg

  const quad = new PlaneGeometry(1, 1)
  const geometry = new InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.setAttribute("position", quad.getAttribute("position"))
  geometry.setAttribute("uv", quad.getAttribute("uv"))
  geometry.setAttribute("aRest", new InstancedBufferAttribute(shape.rest, 3))
  geometry.setAttribute("aA", new InstancedBufferAttribute(shape.a, 4))
  geometry.setAttribute("aB", new InstancedBufferAttribute(shape.b, 4))
  geometry.instanceCount = shape.n
  geometry.boundingSphere = new Sphere(new Vector3(0, 0.1, 0), 1.8)

  const segA = Array.from({ length: SEGMENTS }, () => new Vector4(0, 0, 0, -1000))
  const segB = Array.from({ length: SEGMENTS }, () => new Vector4(0, 0, 0, 0))
  const segN = Array.from({ length: SEGMENTS }, () => new Vector4(0, -1, 0, 0))
  const uniforms = {
    uSprite: { value: sprite() },
    uSun: { value: CLOUD_SUN },
    uTime: { value: 0 },
    uChurn: { value: (opts.seed % 97) * 0.37 },
    uLoad: { value: 0 },
    uActive: { value: 0 },
    uRain: { value: 0 },
    uRadius: { value: cfg.r0 },
    uDarkness: { value: cfg.dark },
    uDA: { value: segA },
    uDB: { value: segB },
    uDN: { value: segN },
  }
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    toneMapped: false,
  })

  const mesh = new Mesh(geometry, material)
  mesh.scale.setScalar(cfg.r0)
  const group = new Group()
  group.name = `cloud:${opts.role}`
  group.add(mesh)

  const state = { load: 0, loadTarget: 0, rain: 0, rainTarget: 0, active: 0, activeTarget: 0, radius: cfg.r0 }
  const stroke = { head: -1, last: -10, start: -10, length: 0 }
  const camera = { known: false, ortho: false, position: new Vector3(), direction: new Vector3(0, -1, 0) }
  const inverse = new Matrix4()
  const point = new Vector3()
  const normal = new Vector3()
  const scratch = new Vector3()
  const world = new Vector3()

  return {
    object3D: group,
    setLoad(ratio) {
      state.loadTarget = Math.min(1, Math.max(0, ratio))
    },
    setRain(intensity) {
      state.rainTarget = Math.min(1, Math.max(0, intensity))
    },
    setActive(active) {
      state.activeTarget = active ? 1 : 0
    },
    disturb(worldPoint, velocity) {
      mesh.updateWorldMatrix(true, false)
      inverse.copy(mesh.matrixWorld).invert()
      point.copy(worldPoint).applyMatrix4(inverse)
      if (camera.known && !camera.ortho) normal.copy(worldPoint).sub(camera.position)
      else normal.copy(camera.direction)
      if (normal.lengthSq() < 1e-8) normal.set(0, -1, 0)
      normal.transformDirection(inverse)
      const now = uniforms.uTime.value
      const speed = velocity.length() / state.radius
      const strength = Math.min(1.4, 0.6 + speed * 0.35)
      const chained = stroke.head >= 0 && now - stroke.last < 0.25
      stroke.last = now
      if (chained && stroke.length < 0.1 && now - stroke.start < 0.12) {
        const end = segB[stroke.head]
        const begin = segA[stroke.head]
        end.set(point.x, point.y, point.z, Math.max(end.w, strength))
        stroke.length = scratch.set(end.x - begin.x, end.y - begin.y, end.z - begin.z).length()
        return
      }
      const next = (stroke.head + 1) % SEGMENTS
      if (chained) {
        const prev = segB[stroke.head]
        segA[next].set(prev.x, prev.y, prev.z, now)
      } else {
        // A fresh stroke starts as a short dash pointing along the pointer velocity.
        scratch.copy(velocity)
        if (scratch.lengthSq() > 1e-8) scratch.transformDirection(inverse).multiplyScalar(0.03)
        segA[next].set(point.x - scratch.x, point.y - scratch.y, point.z - scratch.z, now)
      }
      segB[next].set(point.x, point.y, point.z, strength)
      segN[next].set(normal.x, normal.y, normal.z, 0)
      stroke.head = next
      stroke.start = now
      stroke.length = scratch
        .set(point.x - segA[next].x, point.y - segA[next].y, point.z - segA[next].z)
        .length()
    },
    update(dt, cam: Camera) {
      const step = Math.min(0.1, Math.max(0, dt))
      const ease = 1 - Math.exp(-step * 2.2)
      state.load += (state.loadTarget - state.load) * ease
      state.rain += (state.rainTarget - state.rain) * ease
      state.active += (state.activeTarget - state.active) * ease
      state.radius = cfg.r0 + (cfg.r1 - cfg.r0) * state.load
      mesh.scale.setScalar(state.radius)
      uniforms.uTime.value += step
      uniforms.uChurn.value += step * (0.22 + 0.9 * state.active)
      uniforms.uLoad.value = state.load
      uniforms.uRain.value = state.rain
      uniforms.uActive.value = state.active
      uniforms.uRadius.value = state.radius
      uniforms.uDarkness.value = Math.min(1, Math.max(cfg.dark, Math.pow(state.load, 1.2) * 0.95) + state.rain * 0.08)
      camera.known = true
      camera.ortho = (cam as OrthographicCamera).isOrthographicCamera === true
      cam.getWorldPosition(camera.position)
      cam.getWorldDirection(camera.direction)
    },
    dispose() {
      group.remove(mesh)
      geometry.dispose()
      quad.dispose()
      material.dispose()
    },
    get baseHeight() {
      return group.getWorldPosition(world).y + shape.base * (1 + 0.25 * state.load) * state.radius
    },
    get radius() {
      return state.radius
    },
  }
}
