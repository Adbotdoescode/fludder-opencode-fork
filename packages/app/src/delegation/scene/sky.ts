// Gradient sky dome that follows the camera: horizon colour (shared with the fog) rising to a deeper zenith.
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry } from "three"

const vertexShader = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clip = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  // pin to the far plane so everything else draws over it
  gl_Position = clip.xyww;
}
`

const fragmentShader = /* glsl */ `
uniform vec3 uHorizon;
uniform vec3 uZenith;
varying vec3 vDir;
void main() {
  float h = clamp(normalize(vDir).y, 0.0, 1.0);
  gl_FragColor = vec4(mix(uHorizon, uZenith, pow(h, 0.55)), 1.0);
}
`

export function createSky() {
  const uniforms = { uHorizon: { value: new Color() }, uZenith: { value: new Color() } }
  const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: BackSide, depthWrite: false })
  const geometry = new SphereGeometry(1, 24, 12)
  const object3D = new Mesh(geometry, material)
  object3D.frustumCulled = false
  object3D.renderOrder = -1
  return {
    object3D,
    horizon: uniforms.uHorizon.value,
    zenith: uniforms.uZenith.value,
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
