// Soft drop shadows under the clouds: one instanced blob per cloud, laid on the ground (or the flood surface)
// and pushed away from the sun so it stays visible from the top view. They lift the clouds off the city.
import {
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
} from "three"

export type CloudShadows = {
  object3D: Mesh
  begin(): void
  /** x, z: ground position. radius in metres, opacity 0..1 */
  add(x: number, y: number, z: number, radius: number, opacity: number): void
  end(): void
  dispose(): void
}

const vertexShader = /* glsl */ `
attribute vec4 aPlace;    // xyz centre, w radius
attribute float aOpacity;
varying vec2 vLocal;
varying float vOpacity;
void main() {
  vLocal = position.xz;
  vOpacity = aOpacity;
  vec3 world = vec3(aPlace.x + position.x * aPlace.w, aPlace.y, aPlace.z + position.z * aPlace.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`

const fragmentShader = /* glsl */ `
varying vec2 vLocal;
varying float vOpacity;
void main() {
  float d = length(vLocal);
  float body = 1.0 - smoothstep(0.2, 1.0, d);
  float alpha = body * body * (3.0 - 2.0 * body) * vOpacity;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(0.02, 0.035, 0.07, alpha);
}
`

export function createCloudShadows(max = 64): CloudShadows {
  const place = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage)
  const opacity = new InstancedBufferAttribute(new Float32Array(max), 1).setUsage(DynamicDrawUsage)
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1], 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute("aPlace", place)
  geometry.setAttribute("aOpacity", opacity)
  geometry.instanceCount = 0
  // The blobs are far wider than anything they fall on, so skipping the depth test lets them darken roofs and
  // trees as well as the ground, the way a real cloud shadow does.
  const material = new ShaderMaterial({ vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false })
  const object3D = new Mesh(geometry, material)
  object3D.frustumCulled = false
  object3D.renderOrder = 2
  let count = 0

  return {
    object3D,
    begin() {
      count = 0
    },
    add(x, y, z, radius, alpha) {
      if (count >= max) return
      place.setXYZW(count, x, y, z, radius)
      opacity.setX(count, alpha)
      count++
    },
    end() {
      place.needsUpdate = true
      opacity.needsUpdate = true
      geometry.instanceCount = count
      object3D.visible = count > 0
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
