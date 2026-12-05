// Domain D: stylised flood water.
//
// A single plane over the city bounds. All shading is snapped to a world-space pixel grid and band-dithered with a
// Bayer matrix, so it reads as crisp pixel-art water from the top camera while still sitting correctly in 3D.
// Foam against walls needs to know where geometry breaks the surface. Give it the scene's depth texture with
// setSceneDepth() and it draws real waterlines; without one it falls back to a procedural band along the bounds.
import {
  Group,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from "three"
import type { Texture } from "three"
import type { FloodHandle, FloodOptions } from "../contracts"

const RIPPLES = 24
const RIPPLE_LIFE = 2.6

/** World metres per water "pixel". */
export const FLOOD_PIXEL_SIZE = 1.6

export type FloodWaterHandle = FloodHandle & {
  /**
   * Optional. Pass the depth texture of the scene rendered WITHOUT the water (hide `object3D`, render to a
   * WebGLRenderTarget that has a DepthTexture, show it again) from the same camera. Enables foam where walls and
   * terrain break the surface plus true depth shading. Pass null to go back to the procedural fallback.
   */
  setSceneDepth(depth: Texture | null): void
}

const vertexShader = /* glsl */ `
varying vec3 vWorld;
varying float vViewZ;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * world;
  vWorld = world.xyz;
  vViewZ = mv.z;
  gl_Position = projectionMatrix * mv;
}
`

const fragmentShader = /* glsl */ `
#define RIPPLES ${RIPPLES}
#define RIPPLE_LIFE ${RIPPLE_LIFE.toFixed(2)}
#include <packing>
uniform float uTime;
uniform float uLevel;
uniform float uGloom;
uniform float uPixel;
uniform float uFoamWidth;
uniform vec2 uBoundsMin;
uniform vec2 uBoundsMax;
uniform vec3 uSunDir;
uniform vec4 uRipples[RIPPLES];  // xy = world xz, z = birth time, w = strength
uniform sampler2D uDepthTex;
uniform float uUseDepth;
uniform float uOrtho;
uniform float uNear;
uniform float uFar;
uniform float uProjScale;
uniform vec2 uResolution;
varying vec3 vWorld;
varying float vViewZ;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float amp = 0.5;
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    sum += amp * vnoise(p);
    p = p * 2.03 + 17.1;
    amp *= 0.5;
  }
  return sum / 0.875;
}

float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x / 2.0 + a.y * a.y * 0.75);
}

float bayer4(vec2 a) {
  return bayer2(0.5 * a) * 0.25 + bayer2(a);
}

float sceneViewZ(vec2 uv) {
  float d = texture2D(uDepthTex, uv).x;
  return uOrtho > 0.5 ? orthographicDepthToViewZ(d, uNear, uFar) : perspectiveDepthToViewZ(d, uNear, uFar);
}

vec2 waveSlope(vec2 p, vec2 dir, float freq, float speed, float amp) {
  return dir * (cos(dot(dir, p) * freq + uTime * speed) * amp * freq);
}

void main() {
  // snap everything to the world pixel grid
  vec2 cell = floor(vWorld.xz / uPixel);
  vec2 pc = (cell + 0.5) * uPixel;
  float dith = bayer4(cell);

  vec3 toCam = cameraPosition - vWorld;
  vec3 V = toCam / max(length(toCam), 0.0001);
  float steep = abs(V.y);

  // the first centimetres of flood arrive as puddles that grow and merge
  float bump = fbm(pc * 0.045 + 11.0);
  float puddle = uLevel - bump * 0.9 * (1.0 - smoothstep(0.25, 1.4, uLevel));
  if (puddle <= 0.0) discard;

  float bathy = fbm(pc * 0.012 + 3.7);
  vec2 inset = min(pc - uBoundsMin, uBoundsMax - pc);
  float edgeDist = min(inset.x, inset.y);
  float depth = uLevel * (0.55 + 0.9 * bathy) * smoothstep(0.0, 30.0, edgeDist + 4.0);

  float wallFoam = 0.0;
  if (uUseDepth > 0.5) {
    vec2 suv = gl_FragCoord.xy / uResolution;
    float thick = max(vViewZ - sceneViewZ(suv), 0.0);
    float vert = thick * steep;
    depth = min(vert, 40.0) * (0.8 + 0.4 * bathy);

    // grazing views: the ray through the water is cut short by a wall or a rising shore
    float horiz = thick * sqrt(max(1.0 - steep * steep, 0.0));
    float expected = uLevel / max(steep, 0.05);
    float rayFoam = (1.0 - smoothstep(0.0, uFoamWidth, horiz))
      * step(thick, expected * 0.9 - 0.05)
      * (1.0 - smoothstep(0.5, 3.0, vert));

    // steep views: look for geometry that sticks out of the water within the foam width on screen
    float rpx = uFoamWidth * uProjScale;
    if (uOrtho < 0.5) rpx /= max(-vViewZ, 1.0);
    rpx = clamp(rpx, 1.5, 28.0);
    vec2 grad = vec2(dFdx(vViewZ), dFdy(vViewZ));
    float inner = 0.0;
    float outer = 0.0;
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.7853982;
      vec2 o = vec2(cos(ang), sin(ang)) * rpx;
      outer = max(outer, step(vViewZ + dot(grad, o) + 0.25, sceneViewZ(suv + o / uResolution)));
      vec2 o2 = o * 0.45;
      inner = max(inner, step(vViewZ + dot(grad, o2) + 0.25, sceneViewZ(suv + o2 / uResolution)));
    }
    float tapFoam = max(inner, outer * 0.62) * smoothstep(0.25, 0.7, steep);
    wallFoam = max(rayFoam, tapFoam);
  }

  // gentle swell, used for glints and fresnel
  vec2 wp = pc + 3.0 * (vnoise(pc * 0.05 + uTime * 0.05) - 0.5);
  vec2 slope = waveSlope(wp, vec2(0.8, 0.6), 0.35, 1.1, 0.5)
    + waveSlope(wp, vec2(-0.5, 0.866), 0.52, 1.45, 0.3)
    + waveSlope(wp, vec2(0.25, -0.968), 0.83, 1.9, 0.17)
    + waveSlope(wp, vec2(-0.93, -0.37), 1.31, 2.4, 0.09);

  // raindrop rings
  float ring = 0.0;
  for (int i = 0; i < RIPPLES; i++) {
    vec4 rp = uRipples[i];
    float age = uTime - rp.z;
    if (age < 0.0 || age > RIPPLE_LIFE || rp.w <= 0.0) continue;
    float d = distance(pc, rp.xy);
    float life = 1.0 - age / RIPPLE_LIFE;
    float rad = 1.2 + age * 5.5;
    float width = uPixel * 0.75 + age * 0.35;
    float r1 = 1.0 - smoothstep(0.0, width, abs(d - rad));
    float r2 = 1.0 - smoothstep(0.0, width, abs(d - rad * 0.5));
    float splash = (1.0 - smoothstep(0.0, uPixel * 1.2, d)) * (1.0 - smoothstep(0.0, 0.25, age));
    ring += (r1 + 0.6 * r2 * step(0.5, age)) * life * life * rp.w + splash;
    slope += normalize(pc - rp.xy + 0.0001) * r1 * life * 0.35;
  }

  // depth bands, dithered between steps
  float d01 = 1.0 - exp(-depth * 0.55);
  float q = clamp(floor(d01 * 5.0 + (dith - 0.5) * 0.9 + 0.5) / 5.0, 0.0, 1.0);
  vec3 shallow = mix(vec3(0.33, 0.72, 0.78), vec3(0.30, 0.33, 0.26), uGloom);
  vec3 middle = mix(vec3(0.10, 0.44, 0.62), vec3(0.17, 0.21, 0.17), uGloom);
  vec3 deep = mix(vec3(0.03, 0.17, 0.36), vec3(0.06, 0.09, 0.08), uGloom);
  vec3 col = q < 0.5 ? mix(shallow, middle, q * 2.0) : mix(middle, deep, q * 2.0 - 1.0);

  // thin caustic network drifting across the surface
  float n1 = vnoise(pc * 0.16 + vec2(uTime * 0.11, uTime * 0.07));
  float n2 = vnoise(pc * 0.272 - vec2(uTime * 0.09, -uTime * 0.05) + 31.0);
  float net = step(0.25 + dith * 0.55, 1.0 - smoothstep(0.0, 0.07, abs(n1 - n2)));
  col += mix(vec3(0.16, 0.24, 0.22), vec3(0.05, 0.06, 0.05), uGloom) * net;

  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  vec3 sky = mix(vec3(0.66, 0.82, 0.95), vec3(0.34, 0.37, 0.36), uGloom);
  col = mix(col, sky, fres * 0.65);

  // crisp sun glints, gone once the sky is gloomy
  vec3 H = normalize(uSunDir + V);
  float spec = step(0.5 + dith * 0.3, pow(max(dot(N, H), 0.0), 420.0));
  col += vec3(1.0, 0.98, 0.9) * spec * (1.0 - uGloom) * (1.0 - uGloom);

  // pixel-art highlight dashes: short runs of lighter cells that creep sideways and blink
  float row = hash21(vec2(cell.y, 7.0));
  vec2 dc = vec2(floor((cell.x + floor(uTime * (0.5 + row) + row * 9.0)) / 4.0), cell.y);
  float dash = step(0.95, hash21(dc + floor(uTime * 0.3 + hash21(dc) * 4.0) * 0.37));
  col += mix(vec3(0.2, 0.26, 0.25), vec3(0.05, 0.06, 0.05), uGloom) * dash;

  float ringMask = step(0.35 + dith * 0.3, ring);
  col += mix(vec3(0.5, 0.56, 0.58), vec3(0.2, 0.22, 0.2), uGloom) * ringMask;

  // foam: waterlines, puddle rims, the bounds edge when there is no depth, plus a few drifting flecks
  float fn = vnoise(pc * 0.35 + vec2(uTime * 0.25, -uTime * 0.18));
  float shore = 1.0 - smoothstep(0.0, 0.045, puddle);
  float edgeBand = (1.0 - smoothstep(0.0, uFoamWidth, edgeDist)) * (1.0 - uUseDepth);
  float foam = max(max(wallFoam, shore), edgeBand) * (0.65 + 0.7 * fn);
  float foamMask = step(0.42 + dith * 0.35, foam);
  col = mix(col, mix(vec3(0.95, 0.98, 1.0), vec3(0.6, 0.63, 0.57), uGloom), foamMask);

  float alpha = mix(mix(0.62, 0.94, q), 0.97, uGloom * 0.6);
  alpha = max(alpha, max(foamMask, ringMask * 0.9));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function createFloodWater(opts: FloodOptions): FloodWaterHandle {
  const min = opts.bounds.min
  const max = opts.bounds.max
  const uniforms = {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uGloom: { value: 0 },
    uPixel: { value: FLOOD_PIXEL_SIZE },
    uFoamWidth: { value: 3.2 },
    uBoundsMin: { value: new Vector2(min.x, min.z) },
    uBoundsMax: { value: new Vector2(max.x, max.z) },
    uSunDir: { value: new Vector3(0.45, 0.8, 0.35).normalize() },
    uRipples: { value: Array.from({ length: RIPPLES }, () => new Vector4(0, 0, -100, 0)) },
    uDepthTex: { value: null as Texture | null },
    uUseDepth: { value: 0 },
    uOrtho: { value: 0 },
    uNear: { value: 0.1 },
    uFar: { value: 2000 },
    uProjScale: { value: 1000 },
    uResolution: { value: new Vector2(1, 1) },
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
  })
  const geometry = new PlaneGeometry(max.x - min.x, max.z - min.z)
  geometry.rotateX(-Math.PI / 2)
  const mesh = new Mesh(geometry, material)
  mesh.position.set((min.x + max.x) / 2, min.y, (min.z + max.z) / 2)
  mesh.visible = false
  const group = new Group()
  group.add(mesh)

  const state = { time: 0, level: 0, target: 0, gloom: 0, targetGloom: 0, slot: 0, lastRipple: -100 }
  const depth = { texture: null as Texture | null }

  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const target = renderer.getRenderTarget()
    if (target) uniforms.uResolution.value.set(target.width, target.height)
    else renderer.getDrawingBufferSize(uniforms.uResolution.value)
    if (camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera) {
      uniforms.uNear.value = camera.near
      uniforms.uFar.value = camera.far
    }
    uniforms.uOrtho.value = camera instanceof OrthographicCamera ? 1 : 0
    uniforms.uProjScale.value = uniforms.uResolution.value.y * 0.5 * camera.projectionMatrix.elements[5]
    // never sample the depth texture of the target being drawn into
    uniforms.uUseDepth.value = depth.texture && target?.depthTexture !== depth.texture ? 1 : 0
  }

  return {
    object3D: group,
    setLevel(meters) {
      state.target = Math.max(0, meters)
    },
    addRipple(worldPoint) {
      // the ring buffer holds one ripple lifetime's worth of drops; extra drops in between are skipped
      if (state.time - state.lastRipple < RIPPLE_LIFE / RIPPLES) return
      state.lastRipple = state.time
      uniforms.uRipples.value[state.slot].set(worldPoint.x, worldPoint.z, state.time, 0.75 + Math.random() * 0.25)
      state.slot = (state.slot + 1) % RIPPLES
    },
    setGloom(ratio) {
      state.targetGloom = Math.min(1, Math.max(0, ratio))
    },
    setSceneDepth(texture) {
      depth.texture = texture
      uniforms.uDepthTex.value = texture
    },
    update(dt) {
      const step = Math.min(Math.max(dt, 0), 0.1)
      state.time += step
      state.level += (state.target - state.level) * (1 - Math.exp(-step * 1.4))
      state.gloom += (state.targetGloom - state.gloom) * (1 - Math.exp(-step * 2))
      uniforms.uTime.value = state.time
      uniforms.uLevel.value = state.level
      uniforms.uGloom.value = state.gloom
      mesh.position.y = min.y + state.level + 0.03
      mesh.visible = state.level > 0.01
    },
    dispose() {
      group.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
