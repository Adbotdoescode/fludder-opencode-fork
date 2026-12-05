// Post pipeline for the scene: renders into a multisampled HDR target, then a single output pass applies
// blur, a light grade, tone mapping and the sRGB transfer.
//   - `start` blurs the whole frame softly (the city behind the composer before a run exists),
//   - `tilt` is a tilt-shift band for the top view: sharp across the middle, blurred towards the edges,
//     which makes the campus read as a miniature.
// The blur lives here rather than in a CSS filter so the canvas keeps a plain compositing path.
import {
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
} from "three"
import type { Camera, Texture, WebGLRenderer } from "three"

export type Post = {
  setSize(width: number, height: number): void
  /** MSAA samples of the scene target (0 turns it off); a quality tier setting. */
  setSamples(samples: number): void
  /** start and tilt are 0..1. `grade` is the miniature colour grade, which low quality keeps without the blur. */
  render(scene: Scene, camera: Camera, start: number, tilt: number, grade?: number): void
  dispose(): void
}

const START_SIGMA = 8
const TILT_SIGMA = 5.5

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

// Blur strength in CSS pixels at a screen position.
const sigma = /* glsl */ `
uniform float uStart;
uniform float uTilt;
float sigmaAt(vec2 uv) {
  vec2 c = uv - 0.5;
  float d = length(vec2(c.x * 0.85, c.y * 2.0));
  return uStart + uTilt * smoothstep(0.42, 1.08, d);
}
`

const copyShader = /* glsl */ `
uniform sampler2D tSource;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tSource, vUv);
}
`

const blurShader = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uStep;       // one texel along the blur axis
uniform float uPerTexel;  // CSS pixels per texel of this target
varying vec2 vUv;
${sigma}
void main() {
  float s = sigmaAt(vUv) / uPerTexel;
  vec4 sum = texture2D(tSource, vUv);
  if (s < 0.02) {
    gl_FragColor = sum;
    return;
  }
  // 11 taps across +-2.5 sigma: the source is quarter resolution and bilinear, so more taps buy nothing visible
  float total = 1.0;
  for (int i = 1; i <= 5; i++) {
    float x = float(i) / 2.0;
    float w = exp(-0.5 * x * x);
    vec2 o = uStep * (x * s);
    sum += (texture2D(tSource, vUv + o) + texture2D(tSource, vUv - o)) * w;
    total += 2.0 * w;
  }
  gl_FragColor = sum / total;
}
`

const outputShader = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBlur;
uniform float uGrade;
varying vec2 vUv;
${sigma}
void main() {
  vec3 col = texture2D(tScene, vUv).rgb;
  float s = sigmaAt(vUv);
  // the blurred copy is quarter resolution, so short radii cross-fade into it
  if (s > 0.02) col = mix(col, texture2D(tBlur, vUv).rgb, clamp(s / 2.5, 0.0, 1.0));
  // miniature grade for the top view: a touch more saturation and a soft vignette
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, 1.0 + 0.14 * uGrade);
  vec2 c = vUv - 0.5;
  col *= 1.0 - (0.1 + 0.12 * uGrade) * smoothstep(0.35, 0.9, length(c * vec2(1.0, 1.15)));
  col *= 1.0 - 0.012 * uStart;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function createPost(renderer: WebGLRenderer): Post {
  const sceneTarget = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, depthBuffer: true })
  const lowOptions = { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter }
  const half = new WebGLRenderTarget(1, 1, lowOptions)
  const quarterA = new WebGLRenderTarget(1, 1, lowOptions)
  const quarterB = new WebGLRenderTarget(1, 1, lowOptions)

  const copy = new ShaderMaterial({ uniforms: { tSource: { value: null as Texture | null } }, vertexShader, fragmentShader: copyShader, depthTest: false, depthWrite: false, toneMapped: false })
  const blur = new ShaderMaterial({
    uniforms: {
      tSource: { value: null as Texture | null },
      uStep: { value: new Vector2() },
      uPerTexel: { value: 1 },
      uStart: { value: 0 },
      uTilt: { value: 0 },
    },
    vertexShader,
    fragmentShader: blurShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const output = new ShaderMaterial({
    uniforms: {
      tScene: { value: sceneTarget.texture },
      tBlur: { value: quarterA.texture },
      uStart: { value: 0 },
      uTilt: { value: 0 },
      uGrade: { value: 0 },
    },
    vertexShader,
    fragmentShader: outputShader,
    depthTest: false,
    depthWrite: false,
  })

  const quad = new Mesh(new PlaneGeometry(2, 2), copy)
  quad.frustumCulled = false
  const stage = new Scene().add(quad)
  const lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const css = { width: 1, quarter: 1 }

  function pass(material: ShaderMaterial, target: WebGLRenderTarget | null) {
    quad.material = material
    renderer.setRenderTarget(target)
    renderer.render(stage, lens)
  }

  return {
    setSize(width, height) {
      const w = Math.max(1, Math.floor(width))
      const h = Math.max(1, Math.floor(height))
      sceneTarget.setSize(w, h)
      half.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1))
      quarterA.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2))
      quarterB.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2))
      css.width = w / renderer.getPixelRatio()
      css.quarter = quarterA.width
    },
    setSamples(samples) {
      if (sceneTarget.samples === samples) return
      sceneTarget.samples = samples
      // the multisample buffers are allocated with the target, so it has to be rebuilt; the texture object survives
      sceneTarget.dispose()
    },
    render(scene, camera, start, tilt, grade = tilt) {
      renderer.setRenderTarget(sceneTarget)
      renderer.render(scene, camera)

      const startSigma = START_SIGMA * start
      const tiltSigma = TILT_SIGMA * tilt
      output.uniforms.uStart.value = startSigma
      output.uniforms.uTilt.value = tiltSigma
      output.uniforms.uGrade.value = grade
      if (startSigma + tiltSigma > 0.02) {
        copy.uniforms.tSource.value = sceneTarget.texture
        pass(copy, half)
        copy.uniforms.tSource.value = half.texture
        pass(copy, quarterA)
        blur.uniforms.uStart.value = startSigma
        blur.uniforms.uTilt.value = tiltSigma
        blur.uniforms.uPerTexel.value = css.width / css.quarter
        blur.uniforms.tSource.value = quarterA.texture
        blur.uniforms.uStep.value.set(1 / quarterA.width, 0)
        pass(blur, quarterB)
        blur.uniforms.tSource.value = quarterB.texture
        blur.uniforms.uStep.value.set(0, 1 / quarterA.height)
        pass(blur, quarterA)
      }
      pass(output, null)
    },
    dispose() {
      sceneTarget.dispose()
      half.dispose()
      quarterA.dispose()
      quarterB.dispose()
      copy.dispose()
      blur.dispose()
      output.dispose()
      quad.geometry.dispose()
    },
  }
}
