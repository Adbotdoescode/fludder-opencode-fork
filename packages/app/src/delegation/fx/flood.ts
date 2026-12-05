// Domain D — stylised flood water.
// A single flat plane. The look comes from snapping every pattern to a world-space pixel grid (sized from screen
// derivatives so the pixels stay crisp at any camera distance) and dithering the depth bands with a Bayer matrix.
import {
  DataTexture,
  DoubleSide,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type Box3,
} from "three"
import type { FloodHandle, FloodOptions } from "../contracts"

const RIPPLES = 32
const OBSTACLE_RES = 512
/** Metres of shore distance stored in the obstacle map. */
const OBSTACLE_RANGE = 12

/** Optional extra beyond the frozen contract: Domain C may hand over building boxes to get foam along their walls. */
export type FloodWaterHandle = FloodHandle & { setFoamObstacles(boxes: Box3[]): void }

const vertexShader = /* glsl */ `
varying vec2 vW;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.);
  vW = world.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const fragmentShader = /* glsl */ `
#define NR ${RIPPLES}
uniform float uTime;
uniform float uLevel;
uniform float uGloom;
uniform float uHasObs;
uniform vec2 uHalf;
uniform vec2 uCenter;
uniform vec4 uRip[NR];
uniform sampler2D uObs;
varying vec2 vW;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}
float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x / 2. + a.y * a.y * .75);
}
float bayer4(vec2 a) {
  return bayer2(.5 * a) * .25 + bayer2(a);
}

void main() {
  // World-space pixels, at least ~1.6 screen pixels wide, in power-of-two metre steps.
  vec2 fw = fwidth(vW);
  float px = max(max(fw.x, fw.y), 1e-4);
  float cell = min(exp2(max(0., ceil(log2(px * 1.6)))), 64.);
  vec2 qi = floor(vW / cell);
  vec2 q = (qi + .5) * cell;
  vec2 ql = q - uCenter;
  float dth = bayer4(qi);
  float t = uTime;

  // There is no ground height map, so invent gentle dips: puddles form first, then join up as the level rises.
  float ground = (vnoise(q * 0.011 + 3.7) * 0.65 + vnoise(q * 0.043) * 0.35) * 1.4;
  float depth = uLevel - ground;
  if (depth <= 0.) discard;

  float n1 = vnoise(q * 0.07 + vec2(t * 0.22, t * 0.09));
  float n2 = vnoise(q * 0.12 - vec2(t * 0.15, -t * 0.19) + 13.1);
  float pools = vnoise(q * 0.0055 + 9.2);
  float tone = clamp(depth / 5., 0., 1.) * 0.5 + pools * 0.55 + (n1 - .5) * 0.14;
  // Dither only close to a band boundary: flat bands with stippled edges rather than speckle everywhere.
  float band = clamp(floor(tone * 5. + .5 + (dth - .47) * .55) / 5., 0., 1.);

  vec3 shallow = mix(vec3(0.44, 0.83, 0.80), vec3(0.49, 0.52, 0.42), uGloom);
  vec3 mid = mix(vec3(0.14, 0.56, 0.74), vec3(0.34, 0.39, 0.33), uGloom);
  vec3 deep = mix(vec3(0.05, 0.25, 0.51), vec3(0.20, 0.25, 0.22), uGloom);
  vec3 col = band < .5 ? mix(shallow, mid, band * 2.) : mix(mid, deep, band * 2. - 1.);

  // Gentle ripples: thin light streaks where two drifting noise fields cross, plus the odd glint.
  float streak = step(abs(n1 - n2), 0.028) * step(0.35, n1);
  col = mix(col, col * 1.18 + 0.07, streak * (1. - uGloom * 0.85));
  float glint = step(0.992, hash(qi + floor(t * 4.) * 17.)) * step(0.55, n2);
  col = mix(col, vec3(1.), glint * (1. - uGloom));

  // Foam wherever the water meets something: the invented shoreline, the city edge, and building walls if given.
  // The invented ground slopes at roughly 1 in 40, which turns depth into a distance from the waterline.
  float shore = min(depth * 40., min(uHalf.x - abs(ql.x), uHalf.y - abs(ql.y)));
  if (uHasObs > .5) shore = min(shore, texture2D(uObs, ql / (uHalf * 2.) + .5).r * ${OBSTACLE_RANGE.toFixed(1)});
  float wob = vnoise(q * 0.16 + vec2(-t * 0.2, t * 0.14));
  float foam = step(shore, 0.9 + wob * 1.9);
  float lines = step(0.8, fract(shore * 0.3 - t * 0.28 + wob * 1.5)) * step(dth * 0.9 + 0.05, 1. - shore / 11.);
  foam = max(foam, lines * step(0.25, wob));

  // Raindrop rings.
  float ring = 0.;
  for (int i = 0; i < NR; i++) {
    vec4 r = uRip[i];
    float age = t - r.z;
    if (age < 0. || age > 2.4) continue;
    float dist = distance(q, r.xy);
    float rad = 0.8 + age * 6.5;
    if (dist > rad + 2. * cell + 1.) continue;
    float w = max(0.4 + age * 0.25, cell * 0.55);
    float k = step(abs(dist - rad), w) + step(abs(dist - rad * 0.5), w * 0.8) * step(0.3, age);
    ring = max(ring, min(k, 1.) * step(dth * 0.95 + 0.04, (1. - age / 2.4) * r.w));
  }

  vec3 foamCol = mix(vec3(0.95, 0.99, 1.0), vec3(0.58, 0.62, 0.55), uGloom);
  float white = max(foam, ring * 0.85);
  col = mix(col, foamCol, white);
  float alpha = max(mix(0.8, 0.95, band) + uGloom * 0.04, white);
  gl_FragColor = vec4(col, alpha);
}
`

export function createFloodWater(opts: FloodOptions): FloodWaterHandle {
  const size = opts.bounds.getSize(new Vector3())
  const center = opts.bounds.getCenter(new Vector3())
  const ground = opts.bounds.min.y

  const geometry = new PlaneGeometry(size.x, size.z)
  geometry.rotateX(-Math.PI / 2)

  const obstacleData = new Uint8Array(OBSTACLE_RES * OBSTACLE_RES).fill(255)
  const obstacles = new DataTexture(obstacleData, OBSTACLE_RES, OBSTACLE_RES, RedFormat, UnsignedByteType)
  obstacles.minFilter = LinearFilter
  obstacles.magFilter = LinearFilter
  obstacles.needsUpdate = true

  const ripples = Array.from({ length: RIPPLES }, () => new Vector4(0, 0, -1000, 0))
  const uniforms = {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uGloom: { value: 0 },
    uHasObs: { value: 0 },
    uHalf: { value: new Vector2(size.x / 2, size.z / 2) },
    uCenter: { value: new Vector2(center.x, center.z) },
    uRip: { value: ripples },
    uObs: { value: obstacles },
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
  mesh.name = "flood-water"
  mesh.position.set(center.x, ground, center.z)
  mesh.visible = false
  // The water is the floor of everything transparent above it (rain, clouds), so it draws first.
  mesh.renderOrder = -1

  const state = { level: 0, target: 0, gloom: 0, gloomTarget: 0, next: 0 }

  return {
    object3D: mesh,
    setLevel(meters) {
      state.target = Math.max(0, meters)
    },
    addRipple(worldPoint) {
      ripples[state.next].set(worldPoint.x, worldPoint.z, uniforms.uTime.value, 0.75 + Math.random() * 0.25)
      state.next = (state.next + 1) % RIPPLES
    },
    setGloom(ratio) {
      state.gloomTarget = Math.min(1, Math.max(0, ratio))
    },
    setFoamObstacles(boxes) {
      obstacleData.fill(255)
      const texelX = size.x / OBSTACLE_RES
      const texelZ = size.z / OBSTACLE_RES
      const originX = center.x - size.x / 2
      const originZ = center.z - size.z / 2
      for (const box of boxes) {
        const x0 = Math.max(0, Math.floor((box.min.x - OBSTACLE_RANGE - originX) / texelX))
        const x1 = Math.min(OBSTACLE_RES - 1, Math.ceil((box.max.x + OBSTACLE_RANGE - originX) / texelX))
        const z0 = Math.max(0, Math.floor((box.min.z - OBSTACLE_RANGE - originZ) / texelZ))
        const z1 = Math.min(OBSTACLE_RES - 1, Math.ceil((box.max.z + OBSTACLE_RANGE - originZ) / texelZ))
        for (let iz = z0; iz <= z1; iz++) {
          const z = originZ + (iz + 0.5) * texelZ
          const dz = Math.max(box.min.z - z, 0, z - box.max.z)
          for (let ix = x0; ix <= x1; ix++) {
            const x = originX + (ix + 0.5) * texelX
            const dx = Math.max(box.min.x - x, 0, x - box.max.x)
            const value = Math.min(255, (Math.hypot(dx, dz) / OBSTACLE_RANGE) * 255)
            const at = iz * OBSTACLE_RES + ix
            if (value < obstacleData[at]) obstacleData[at] = value
          }
        }
      }
      obstacles.needsUpdate = true
      uniforms.uHasObs.value = boxes.length > 0 ? 1 : 0
    },
    update(dt) {
      const step = Math.min(0.1, Math.max(0, dt))
      state.level += (state.target - state.level) * (1 - Math.exp(-step * 1.8))
      state.gloom += (state.gloomTarget - state.gloom) * (1 - Math.exp(-step * 2.5))
      uniforms.uTime.value += step
      uniforms.uLevel.value = state.level
      uniforms.uGloom.value = state.gloom
      mesh.position.y = ground + state.level
      mesh.visible = state.level > 0.02
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      obstacles.dispose()
    },
  }
}
