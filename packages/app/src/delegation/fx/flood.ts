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

// the ripple loop runs for every water pixel, so the ring buffer is kept short; storms add procedural rings instead
const RIPPLES = 16
const RIPPLE_LIFE = 2.4

// the wind that drives the storm swell and the foam streaks (xz, unit length); the rain slants the same way
const WIND = [0.894, 0.447]

/** World metres per water "pixel". */
export const FLOOD_PIXEL_SIZE = 1.6

export type FloodWaterHandle = FloodHandle & {
  /**
   * Optional. Pass the depth texture of the scene rendered WITHOUT the water (hide `object3D`, render to a
   * WebGLRenderTarget that has a DepthTexture, show it again) from the same camera. Enables foam where walls and
   * terrain break the surface plus true depth shading. Pass null to go back to the procedural fallback.
   */
  setSceneDepth(depth: Texture | null): void
  /** 0 = calm, 1 = storm sea: bigger and faster chop, whitecaps, foam streaks, more rings, darker water. Eased here. */
  setTurbulence(ratio: number): void
  /** 0..1 lightning flash reflected off the surface. */
  setFlash(strength: number): void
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
uniform float uTurb;
uniform float uWaveTime;
uniform float uFlash;
uniform vec2 uWind;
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

// one sine swell: slope in xy, height in z. uWaveTime runs faster in a storm (integrated on the CPU, so no jumps).
vec3 wave(vec2 p, vec2 dir, float freq, float speed, float amp) {
  float ph = dot(dir, p) * freq + uWaveTime * speed;
  return vec3(dir * (cos(ph) * amp * freq), sin(ph) * amp);
}

// Procedural raindrop rings for heavy rain: every grid cell fires one expanding ring on its own clock, at a new
// spot each cycle. Constant cost per pixel, unlike the ring buffer of real drops.
float rainRings(vec2 p, float cellSize, float t, float density) {
  vec2 g = p / cellSize;
  vec2 id = floor(g);
  float h = hash21(id);
  if (h > density) return 0.0;
  float clock = t * (0.5 + 0.45 * h) + h * 9.0;
  float cycle = floor(clock);
  float ph = clock - cycle;
  vec2 o = vec2(hash21(id + cycle * 1.31), hash21(id.yx + 17.0 + cycle * 0.73)) * 0.5 + 0.25;
  float d = distance(fract(g), o) * cellSize;
  float rad = 0.6 + ph * cellSize * 0.24;
  float ring = 1.0 - smoothstep(0.0, uPixel * 0.7, abs(d - rad));
  return ring * (1.0 - ph) * (1.0 - ph);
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

  // swell: gentle when calm (glints and fresnel only), tall and choppy as the turbulence rises
  float chop = uTurb;
  bool rough = chop > 0.004;
  float grow = 1.0 + 2.2 * chop;
  vec2 wp = pc + (3.0 + 6.0 * chop) * (vnoise(pc * 0.05 + uWaveTime * 0.05) - 0.5);
  vec3 swell = wave(wp, vec2(0.8, 0.6), 0.35, 1.1, 0.5 * grow)
    + wave(wp, vec2(-0.5, 0.866), 0.52, 1.45, 0.3 * grow)
    + wave(wp, vec2(0.25, -0.968), 0.83, 1.9, 0.17 * grow)
    + wave(wp, vec2(-0.93, -0.37), 1.31, 2.4, 0.09 * (1.0 + 4.5 * chop));
  // long rollers running with the wind, there only when it is rough
  if (rough) {
    swell += wave(wp, uWind, 0.11, 0.95, 2.6 * chop) + wave(wp, vec2(0.61, -0.79), 0.19, 1.35, 1.1 * chop);
  }
  vec2 slope = swell.xy;
  // wave height in roughly -1..1
  float crest = swell.z / (1.06 + 6.4 * chop);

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

  // heavy rain peppers the surface with far more rings than the drop buffer can hold
  if (rough) {
    ring += (rainRings(pc, uPixel * 15.0, uWaveTime * 0.8, chop * 0.85) + rainRings(pc + 37.0, uPixel * 22.0, uWaveTime * 0.8 + 3.1, chop * 0.7)) * smoothstep(0.0, 0.25, chop);
  }

  // depth bands, dithered between steps
  float d01 = 1.0 - exp(-depth * 0.55);
  float q = clamp(floor(d01 * 5.0 + (dith - 0.5) * 0.9 + 0.5) / 5.0, 0.0, 1.0);
  vec3 shallow = mix(vec3(0.33, 0.72, 0.78), vec3(0.30, 0.33, 0.26), uGloom);
  vec3 middle = mix(vec3(0.10, 0.44, 0.62), vec3(0.17, 0.21, 0.17), uGloom);
  vec3 deep = mix(vec3(0.03, 0.17, 0.36), vec3(0.06, 0.09, 0.08), uGloom);
  vec3 col = q < 0.5 ? mix(shallow, middle, q * 2.0) : mix(middle, deep, q * 2.0 - 1.0);

  // storm water goes dark slate, and the swell shows as dithered light and dark bands marching across it
  col *= mix(vec3(1.0), vec3(0.3, 0.38, 0.5), chop);
  float band = floor((crest * 0.5 + 0.5) * 4.0 + (dith - 0.5) * 0.9 + 0.5) / 4.0;
  col *= 1.0 + (band - 0.5) * (0.05 + 0.62 * chop);

  // thin caustic network drifting across the surface; it breaks up as the water gets rough
  float n1 = vnoise(pc * 0.16 + vec2(uTime * 0.11, uTime * 0.07));
  float n2 = vnoise(pc * 0.272 - vec2(uTime * 0.09, -uTime * 0.05) + 31.0);
  float net = step(0.25 + dith * 0.55, 1.0 - smoothstep(0.0, 0.07, abs(n1 - n2)));
  col += mix(vec3(0.16, 0.24, 0.22), vec3(0.05, 0.06, 0.05), uGloom) * net * (1.0 - 0.85 * chop);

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
  if (rough) {
    // whitecaps where the tallest crests break, torn by noise
    float capNoise = vnoise(pc * 0.21 + vec2(uWaveTime * 0.33, -uWaveTime * 0.21));
    float caps = smoothstep(0.46, 0.88, crest + (capNoise - 0.5) * 0.75) * smoothstep(0.12, 0.6, chop);
    // foam streaks: long thin lines stretched down the wind
    vec2 across = vec2(-uWind.y, uWind.x);
    float lane = vnoise(vec2(dot(pc, across) * 0.3, dot(pc, uWind) * 0.03 - uWaveTime * 0.22));
    float streaks = smoothstep(0.74, 0.9, lane) * smoothstep(0.3, 0.85, chop) * (0.55 + 0.45 * fn);
    foam = max(foam, max(caps * 0.95, streaks * 0.8));
  }
  float foamMask = step(0.42 + dith * 0.35, foam);
  // foam stays pale in a storm even though the water under it is dark
  col = mix(col, mix(vec3(0.95, 0.98, 1.0), vec3(0.6, 0.63, 0.57), uGloom * (1.0 - 0.45 * chop)), foamMask);
  // lightning lights the surface, the foam and the grazing reflections most of all
  col += vec3(0.5, 0.6, 0.8) * uFlash * (0.16 + 0.55 * fres + 0.3 * foamMask);

  float alpha = mix(mix(0.62, 0.94, q), 0.97, max(uGloom * 0.6, chop * 0.55));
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
    uTurb: { value: 0 },
    uWaveTime: { value: 0 },
    uFlash: { value: 0 },
    uWind: { value: new Vector2(WIND[0], WIND[1]) },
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

  const state = { time: 0, waveTime: 0, level: 0, target: 0, gloom: 0, targetGloom: 0, turb: 0, targetTurb: 0, slot: 0, lastRipple: -100 }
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
    setTurbulence(ratio) {
      state.targetTurb = Math.min(1, Math.max(0, ratio))
    },
    setFlash(strength) {
      uniforms.uFlash.value = Math.min(1, Math.max(0, strength))
    },
    update(dt) {
      const step = Math.min(Math.max(dt, 0), 0.1)
      state.time += step
      state.level += (state.target - state.level) * (1 - Math.exp(-step * 1.4))
      state.gloom += (state.targetGloom - state.gloom) * (1 - Math.exp(-step * 2))
      state.turb += (state.targetTurb - state.turb) * (1 - Math.exp(-step * 1.3))

      if (state.turb < 0.002 && state.targetTurb === 0) state.turb = 0
      // waves speed up with the turbulence; integrating the phase keeps them continuous while it changes
      state.waveTime += step * (1 + 1.5 * state.turb)
      uniforms.uTime.value = state.time
      uniforms.uTurb.value = state.turb
      uniforms.uWaveTime.value = state.waveTime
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
