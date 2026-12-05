import {
  BufferGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Points,
  PointsMaterial,
  Vector3,
} from "three"

export type WispLink = { from: Vector3; to: Vector3; progress: number }

export type Wisps = {
  object3D: Points
  setLinks(links: WispLink[]): void
  update(dt: number): void
  setGloom(ratio: number): void
  dispose(): void
}

const PER_LINK = 28
const HIDDEN_Y = -10000
const WHITE = new Color(0xffffff)
const GLOOM = new Color(0x8a9098)

export function createWisps(maxLinks = 64): Wisps {
  const array = new Float32Array(maxLinks * PER_LINK * 3)
  const positions = new Float32BufferAttribute(array, 3)
  positions.setUsage(DynamicDrawUsage)
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", positions)

  const canvas = document.createElement("canvas")
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext("2d")
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, "rgba(255,255,255,1)")
    gradient.addColorStop(1, "rgba(255,255,255,0)")
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  const tex = new CanvasTexture(canvas)

  const material = new PointsMaterial({
    size: 16,
    sizeAttenuation: true,
    map: tex,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    color: 0xffffff,
  })

  const object3D = new Points(geometry, material)
  object3D.frustumCulled = false

  let links: WispLink[] = []
  let clock = 0

  return {
    object3D,
    setLinks(list) {
      links = list
    },
    update(dt) {
      clock += dt
      const count = Math.min(links.length, maxLinks)
      for (let l = 0; l < count; l++) {
        const link = links[l]
        for (let i = 0; i < PER_LINK; i++) {
          const idx = (l * PER_LINK + i) * 3
          const t = (i / PER_LINK + clock * 0.12) % 1
          if (t > link.progress) {
            array[idx] = 0
            array[idx + 1] = HIDDEN_Y
            array[idx + 2] = 0
            continue
          }
          array[idx] =
            link.from.x + (link.to.x - link.from.x) * t + Math.sin(clock * 0.8 + i * 1.7) * 2.5
          array[idx + 1] =
            link.from.y +
            (link.to.y - link.from.y) * t -
            Math.sin(t * Math.PI) * 12 +
            Math.sin(clock * 1.1 + i) * 1.5
          array[idx + 2] =
            link.from.z + (link.to.z - link.from.z) * t + Math.cos(clock * 0.7 + i * 2.3) * 2.5
        }
      }
      geometry.setDrawRange(0, count * PER_LINK)
      object3D.visible = count > 0

      if (count === 0) return
      positions.clearUpdateRanges()
      positions.addUpdateRange(0, count * PER_LINK * 3)
      positions.needsUpdate = true
    },
    setGloom(ratio) {
      const r = Math.min(1, Math.max(0, ratio))
      material.color.copy(WHITE).lerp(GLOOM, r)
      material.opacity = 0.45 - 0.1 * r
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      tex.dispose()
    },
  }
}
