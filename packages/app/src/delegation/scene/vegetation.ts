// Instanced trees (three species) and parked cars. Each species is one InstancedMesh whose canopy carries a
// baked bottom-to-top shade, so foliage reads as volume without any per-tree lighting cost.
import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "three"
import type { BufferGeometry } from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"

export type TreeSpot = { x: number; n: number; species: 0 | 1 | 2; size: number }
export type CarSpot = { x: number; n: number; y: number; heading: number }

const UP = new Vector3(0, 1, 0)
const CAR_COLORS = ["#e9eaec", "#c3c7cb", "#8d9296", "#2a2c30", "#1d2430", "#7a1f1f", "#2f4a6b", "#b7b2a6", "#f4f4f2"].map((hex) => new Color(hex))

// Paints a part: `shade` maps normalised height to brightness, `tint` is the base colour.
function paint(geometry: BufferGeometry, tint: [number, number, number], shade: (t: number) => number) {
  const part = geometry.index ? geometry.toNonIndexed() : geometry
  const position = part.getAttribute("position")
  part.computeBoundingBox()
  const min = part.boundingBox?.min.y ?? 0
  const span = Math.max(0.001, (part.boundingBox?.max.y ?? 1) - min)
  const colors = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    const s = shade((position.getY(i) - min) / span)
    colors.set([tint[0] * s, tint[1] * s, tint[2] * s], i * 3)
  }
  return part.setAttribute("color", new Float32BufferAttribute(colors, 3))
}

// Lumpy blob with smooth normals. Displacement depends only on position so shared corners stay welded.
function blob(radius: number, detail: number, squash: number, lump: number) {
  const geometry = new IcosahedronGeometry(radius, detail)
  const position = geometry.getAttribute("position")
  const normal = geometry.getAttribute("normal")
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) / radius
    const y = position.getY(i) / radius
    const z = position.getZ(i) / radius
    const k = radius * (1 + lump * Math.sin(x * 4.1 + 1.3) * Math.sin(y * 3.7 + 0.4) * Math.sin(z * 4.5 + 2.1) * 2.2)
    position.setXYZ(i, x * k, y * k * squash, z * k)
    normal.setXYZ(i, x, y, z)
  }
  return geometry
}

const canopyShade = (t: number) => 0.5 + 0.5 * t * t * (3 - 2 * t)
const TRUNK: [number, number, number] = [0.5, 0.34, 0.24]
const LEAF: [number, number, number] = [1, 1, 1]

function deciduous() {
  return merge([
    paint(new CylinderGeometry(0.3, 0.42, 4.2, 5, 1, true).translate(0, 2.1, 0), TRUNK, () => 1),
    paint(blob(3.3, 1, 0.86, 0.09).translate(0, 6.5, 0), LEAF, canopyShade),
    paint(blob(2.2, 0, 0.9, 0.05).translate(1.7, 5.3, 0.9), LEAF, (t) => 0.5 + 0.38 * t),
    paint(blob(1.9, 0, 0.9, 0.05).translate(-1.5, 5.7, -1.1), LEAF, (t) => 0.5 + 0.4 * t),
  ])
}

function conifer() {
  const tier = (t: number) => 0.55 + 0.45 * t
  return merge([
    paint(new CylinderGeometry(0.25, 0.35, 2.2, 5, 1, true).translate(0, 1.1, 0), TRUNK, () => 1),
    paint(new ConeGeometry(2.7, 5, 7).translate(0, 4.4, 0), LEAF, tier),
    paint(new ConeGeometry(2.1, 4.4, 7).translate(0, 7.2, 0), LEAF, tier),
    paint(new ConeGeometry(1.4, 3.8, 7).translate(0, 9.8, 0), LEAF, tier),
  ])
}

function ornamental() {
  return merge([
    paint(new CylinderGeometry(0.18, 0.25, 2.6, 5, 1, true).translate(0, 1.3, 0), TRUNK, () => 1),
    paint(blob(2, 1, 1.3, 0.07).translate(0, 4.8, 0), LEAF, canopyShade),
  ])
}

function merge(parts: BufferGeometry[]) {
  const merged = mergeGeometries(parts)
  if (!merged) throw new Error("tree parts do not share attributes")
  parts.forEach((part) => part.dispose())
  return merged
}

function foliage(species: number, rand: () => number, out: Color) {
  // a few trees turn early, which breaks up the green
  if (species !== 1 && rand() < 0.04) return out.setHSL(0.11 + rand() * 0.05, 0.5, 0.36)
  if (species === 1) return out.setHSL(0.34 + rand() * 0.06, 0.3 + rand() * 0.15, 0.16 + rand() * 0.07)
  if (species === 2) return out.setHSL(0.21 + rand() * 0.07, 0.4 + rand() * 0.15, 0.3 + rand() * 0.08)
  return out.setHSL(0.25 + rand() * 0.07, 0.36 + rand() * 0.16, 0.22 + rand() * 0.1)
}

export function buildTrees(spots: TreeSpot[], rand: () => number) {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 })
  const matrix = new Matrix4()
  const position = new Vector3()
  const scale = new Vector3()
  const turn = new Quaternion()
  const color = new Color()
  return [deciduous(), conifer(), ornamental()].map((geometry, species) => {
    const own = spots.filter((spot) => spot.species === species)
    const mesh = new InstancedMesh(geometry, material, Math.max(1, own.length))
    mesh.count = own.length
    own.forEach((spot, i) => {
      const s = spot.size * (0.78 + rand() * 0.5)
      turn.setFromAxisAngle(UP, rand() * Math.PI * 2)
      matrix.compose(position.set(spot.x, 0, -spot.n), turn, scale.set(s, s * (0.9 + rand() * 0.3), s))
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, foliage(species, rand, color))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.castShadow = true
    mesh.receiveShadow = true
    // instances span the whole map, so the single-tree bounding sphere must not cull them
    mesh.frustumCulled = false
    return mesh
  })
}

export function buildCars(spots: CarSpot[], rand: () => number) {
  const geometry = merge([
    paint(new BoxGeometry(4.3, 0.8, 1.8).translate(0, 0.7, 0), [1, 1, 1], (t) => 0.75 + 0.25 * t),
    paint(new BoxGeometry(2.3, 0.6, 1.6).translate(-0.25, 1.38, 0), [0.2, 0.23, 0.26], () => 1),
  ])
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.25 })
  const mesh = new InstancedMesh(geometry, material, Math.max(1, spots.length))
  mesh.count = spots.length
  const matrix = new Matrix4()
  const position = new Vector3()
  const scale = new Vector3(1, 1, 1)
  const turn = new Quaternion()
  spots.forEach((spot, i) => {
    turn.setFromAxisAngle(UP, spot.heading)
    matrix.compose(position.set(spot.x, spot.y, -spot.n), turn, scale)
    mesh.setMatrixAt(i, matrix)
    mesh.setColorAt(i, CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)])
  })
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  return mesh
}
