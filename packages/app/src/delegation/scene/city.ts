import { Box3, BufferGeometry, CircleGeometry, Color, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, Shape, ShapeGeometry, Vector2, Vector3 } from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import raw from "./data/iroquois-ridge.geojson?raw"

export type City = { object3D: Group; bounds: Box3; schoolCenter: Vector3; dispose(): void }

type Kind = "school" | "house" | "building" | "road_major" | "road_minor" | "path" | "parking" | "school_grounds" | "pitch" | "park" | "water" | "wood" | "tree"
type Feature = {
  properties: { kind: Kind; id: number; name?: string }
  geometry: { type: "Point"; coordinates: [number, number] } | { type: "LineString"; coordinates: [number, number][] } | { type: "Polygon"; coordinates: [number, number][][] }
}
type Data = { origin: { lat: number; lon: number }; features: Feature[] }
type Pt = [number, number]
type Area = { kind: Kind; id: number; ring: Pt[] }
type Colors = { roof: Color; walls: Color }

const RADIUS = 620
const SEED = 1123
const SCATTER_TREES = 260
const ROAD_TREES = 200
const ROAD_TREE_SPACING = 30
const ROAD_TREE_OFFSET = 9

const FLAT = new Map<Kind, { y: number; color: string }>([
  ["school_grounds", { y: 0, color: "#cfe0b8" }],
  ["park", { y: 0.3, color: "#b9d99f" }],
  ["wood", { y: 0.3, color: "#93bf86" }],
  ["pitch", { y: 0.6, color: "#8cc97f" }],
  ["parking", { y: 0.6, color: "#b4b8bd" }],
  ["water", { y: 0.6, color: "#8ec5e0" }],
])

const ROADS: { kind: Kind; width: number; y: number; color: string }[] = [
  { kind: "road_major", width: 12, y: 0.9, color: "#a9adb3" },
  { kind: "road_minor", width: 8, y: 0.9, color: "#c4c7cb" },
  { kind: "path", width: 2.2, y: 1.0, color: "#e6dcc6" },
]

export function buildCity(): City {
  const data = JSON.parse(raw) as Data
  const lat0 = data.origin.lat
  const lon0 = data.origin.lon
  const cosLat = Math.cos((lat0 * Math.PI) / 180)
  const project = ([lon, lat]: Pt): Pt => [(lon - lon0) * cosLat * 111320, (lat - lat0) * 110540]
  const rand = mulberry32(SEED)

  const polygons = data.features.flatMap((feature) => {
    if (feature.geometry.type !== "Polygon") return []
    const outline = feature.geometry.coordinates[0]
    if (outline.length < 4) return []
    const ring = outline.map(project)
    if (far(ring[0])) return []
    return [{ kind: feature.properties.kind, id: feature.properties.id, ring }]
  })

  const lines = data.features.flatMap((feature) => {
    if (feature.geometry.type !== "LineString") return []
    return [{ kind: feature.properties.kind, runs: clipLine(feature.geometry.coordinates.map(project)) }]
  })

  const pointTrees = data.features.flatMap((feature) => {
    if (feature.geometry.type !== "Point" || feature.properties.kind !== "tree") return []
    const point = project(feature.geometry.coordinates)
    return far(point) ? [] : [point]
  })

  const ground = new CircleGeometry(1800, 64).rotateX(-Math.PI / 2).translate(0, -0.3, 0)

  const flatMaterial = new MeshLambertMaterial({ vertexColors: true })
  const flatParts = polygons.flatMap((area) => {
    const style = FLAT.get(area.kind)
    if (!style) return []
    const color = new Color(style.color)
    const geometry = new ShapeGeometry(shapeOf(area.ring)).rotateX(-Math.PI / 2)
    return [paint(geometry, () => color).translate(0, style.y, 0)]
  })

  const roadParts = ROADS.flatMap((style) => {
    const positions = lines
      .filter((line) => line.kind === style.kind)
      .flatMap((line) => line.runs.flatMap((run) => ribbon(run, style.width)))
    if (positions.length === 0) return []
    const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3))
    const color = new Color(style.color)
    return [paint(geometry, () => color).translate(0, style.y, 0)]
  })

  const buildingMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true })
  const buildingAreas = polygons.filter((area) => area.kind === "school" || area.kind === "building" || area.kind === "house")
  const schoolAreas = buildingAreas.filter((area) => area.kind === "school")
  const schoolMesh = new Mesh(merge(schoolAreas.map(extrude)), buildingMaterial)
  const houseParts = buildingAreas.filter((area) => area.kind !== "school").map(extrude)

  const forests = polygons.filter((area) => area.kind === "park" || area.kind === "wood")
  const minorRuns = lines.filter((line) => line.kind === "road_minor").flatMap((line) => line.runs)
  const spots = [...pointTrees, ...scatterTrees(forests, rand), ...roadTreeSpots(minorRuns).slice(0, ROAD_TREES)]

  const canopies = new InstancedMesh(new IcosahedronGeometry(3.2, 0), new MeshLambertMaterial({ color: "#6fa564", flatShading: true }), spots.length)
  const trunks = new InstancedMesh(new CylinderGeometry(0.35, 0.45, 3, 5), new MeshLambertMaterial({ color: "#8a6a4c" }), spots.length)
  const matrix = new Matrix4()
  spots.forEach(([east, north], i) => {
    const scale = 0.8 + rand() * 0.5
    matrix.makeScale(scale, scale, scale)
    matrix.setPosition(east, 5 + rand() * 1.5, -north)
    canopies.setMatrixAt(i, matrix)
    trunks.setMatrixAt(i, matrix.makeTranslation(east, 1.5, -north))
  })
  canopies.instanceMatrix.needsUpdate = true
  trunks.instanceMatrix.needsUpdate = true

  const group = new Group().add(
    new Mesh(ground, new MeshLambertMaterial({ color: "#d7e3c4" })),
    new Mesh(merge(flatParts), flatMaterial),
    new Mesh(merge(roadParts), flatMaterial),
    new Mesh(merge(houseParts), buildingMaterial),
    schoolMesh,
    canopies,
    trunks,
  )

  const school = schoolAreas.at(0)
  const schoolCenter = school ? centerOf(school.ring) : new Vector3(0, 11, 0)
  const bounds = new Box3(new Vector3(-RADIUS, 0, -RADIUS), new Vector3(RADIUS, 25, RADIUS))

  return {
    object3D: group,
    bounds,
    schoolCenter,
    dispose() {
      group.traverse((object) => {
        if (!(object instanceof Mesh)) return
        object.geometry.dispose()
        const materials = [object.material].flat()
        materials.forEach((material) => material.dispose())
      })
    },
  }
}

function far(point: Pt) {
  return Math.hypot(point[0], point[1]) > RADIUS
}

function openRing(ring: Pt[]) {
  const first = ring[0]
  const last = ring[ring.length - 1]
  return first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring
}

function shapeOf(ring: Pt[]) {
  return new Shape(openRing(ring).map(([east, north]) => new Vector2(east, north)))
}

function centerOf(ring: Pt[]) {
  const open = openRing(ring)
  const east = open.reduce((sum, point) => sum + point[0], 0) / open.length
  const north = open.reduce((sum, point) => sum + point[1], 0) / open.length
  return new Vector3(east, 11, -north)
}

function clipLine(line: Pt[]) {
  const runs: Pt[][] = [[]]
  for (const point of line) {
    if (far(point)) runs.push([])
    else runs[runs.length - 1].push(point)
  }
  return runs.filter((run) => run.length >= 2)
}

function ribbon(run: Pt[], width: number) {
  const half = width / 2
  return run.slice(1).flatMap((to, i) => {
    const from = run[i]
    const de = to[0] - from[0]
    const dn = to[1] - from[1]
    const length = Math.hypot(de, dn)
    if (length === 0) return []
    const offsetEast = (-dn / length) * half
    const offsetNorth = (de / length) * half
    const corner = (point: Pt, side: number): number[] => [point[0] + side * offsetEast, 0, -(point[1] + side * offsetNorth)]
    return [corner(from, 1), corner(from, -1), corner(to, 1), corner(from, -1), corner(to, -1), corner(to, 1)].flat()
  })
}

function roadTreeSpots(runs: Pt[][]) {
  const spots: Pt[] = []
  for (const run of runs) {
    let next = ROAD_TREE_SPACING
    let travelled = 0
    for (let i = 1; i < run.length; i++) {
      const from = run[i - 1]
      const to = run[i]
      const length = Math.hypot(to[0] - from[0], to[1] - from[1])
      while (next <= travelled + length) {
        const t = (next - travelled) / length
        const side = spots.length % 2 === 0 ? 1 : -1
        const east = from[0] + (to[0] - from[0]) * t - ((to[1] - from[1]) / length) * ROAD_TREE_OFFSET * side
        const north = from[1] + (to[1] - from[1]) * t + ((to[0] - from[0]) / length) * ROAD_TREE_OFFSET * side
        spots.push([east, north])
        next += ROAD_TREE_SPACING
      }
      travelled += length
    }
  }
  return spots
}

function inside(point: Pt, ring: Pt[]) {
  const [x, y] = point
  let hit = false
  ring.forEach(([xi, yi], i) => {
    const [xj, yj] = ring[(i + ring.length - 1) % ring.length]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  })
  return hit
}

function scatterTrees(forests: Area[], rand: () => number) {
  const boxes = forests.map((area) => {
    const east = area.ring.map((point) => point[0])
    const north = area.ring.map((point) => point[1])
    const min: Pt = [Math.min(...east), Math.min(...north)]
    const size: Pt = [Math.max(...east) - min[0], Math.max(...north) - min[1]]
    return { ring: area.ring, min, size, weight: size[0] * size[1] }
  })
  const total = boxes.reduce((sum, box) => sum + box.weight, 0)
  return Array.from({ length: SCATTER_TREES }).flatMap(() => {
    let pick = rand() * total
    const box = boxes.find((candidate) => (pick -= candidate.weight) < 0) ?? boxes.at(-1)
    if (!box) return []
    for (let tries = 0; tries < 40; tries++) {
      const point: Pt = [box.min[0] + rand() * box.size[0], box.min[1] + rand() * box.size[1]]
      if (inside(point, box.ring)) return [point]
    }
    return []
  })
}

function paint(geometry: BufferGeometry, pick: (normalY: number) => Color) {
  const part = geometry.index ? geometry.toNonIndexed() : geometry
  part.deleteAttribute("uv")
  if (!part.getAttribute("normal")) part.computeVertexNormals()
  const normal = part.getAttribute("normal")
  const colors = new Float32Array(normal.count * 3)
  for (let i = 0; i < normal.count; i++) {
    const color = pick(normal.getY(i))
    colors.set([color.r, color.g, color.b], i * 3)
  }
  return part.setAttribute("color", new Float32BufferAttribute(colors, 3))
}

function merge(parts: BufferGeometry[]) {
  if (parts.length === 0) return new BufferGeometry()
  return mergeGeometries(parts) ?? new BufferGeometry()
}

function extrude(area: Area) {
  const colors = colorsOf(area.kind)
  const depth = heightOf(area)
  const geometry = new ExtrudeGeometry(shapeOf(area.ring), { depth, bevelEnabled: false }).rotateX(-Math.PI / 2)
  return paint(geometry, (normalY) => (normalY > 0.5 ? colors.roof : colors.walls))
}

function colorsOf(kind: Kind): Colors {
  if (kind === "school") return { roof: new Color("#e07a5f"), walls: new Color("#f3e7d3") }
  if (kind === "building") return { roof: new Color("#9fb3c8"), walls: new Color("#ece6dc") }
  return { roof: new Color("#c9bba9"), walls: new Color("#f6f2ea") }
}

function heightOf(area: Area) {
  if (area.kind === "school") return 11
  if (area.kind === "building") return 8
  return 6 + (area.id % 7) * 0.4
}

function mulberry32(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
