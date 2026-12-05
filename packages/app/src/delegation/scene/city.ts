// Builds the Iroquois Ridge campus city: extruded buildings, flat ground layers, roads and trees.
// World units are meters; +Y is up; ground is y = 0. Without usable building data the built-in
// school campus is used instead, expressed as GeoJSON around origin [0, 0] so one pipeline serves both.
import * as THREE from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import type { CityFeature, CityFeatureKind, CityGeoJSON, CityResult } from "./types"

type Pt = [number, number] // local [x, z] in meters (north is -z)
type Proj = (c: number[]) => Pt
type Plant = { p: Pt; blob: boolean; s: number }

const PALE = [0xe9e4da, 0xece6dc, 0xe3e0da, 0xefe8e0, 0xdcdcd6]
const ROAD_WIDTH: Record<string, number> = {
  motorway: 14,
  trunk: 14,
  primary: 14,
  secondary: 11,
  tertiary: 11,
  residential: 8,
  unclassified: 8,
}
const FLAT: { k: CityFeatureKind; color: number; y: number }[] = [
  { k: "grounds", color: 0xc8d8a8, y: 0.02 },
  { k: "wood", color: 0x7aa65a, y: 0.03 },
  { k: "water", color: 0x7fb2d6, y: 0.03 },
  { k: "field", color: 0x8fc06a, y: 0.04 },
  { k: "track", color: 0xc8664e, y: 0.05 },
  { k: "parking", color: 0xa9a9a6, y: 0.06 },
]
const MAX_TREES = 1500
const RANDOM_TREES = 150
const CLAMP_MIN = new THREE.Vector3(-600, 0, -600)
const CLAMP_MAX = new THREE.Vector3(600, 0, 600)

export function buildCity(input: CityGeoJSON | null): CityResult {
  const geo = input?.features.some(isBuilding) ? input : fallbackCity()
  const proj = projector(geo.origin)
  const rng = mulberry32(1234)
  const local = geo.features.map((f) => localize(f, proj))
  const bounds = boundsOf(local)
  const group = new THREE.Group()
  group.name = "city"

  const boxes = addBuildings(group, local, rng)
  addGround(group, bounds)
  addFlat(group, local)
  addRoads(group, local)
  addTrees(group, local, bounds, boxes, rng)

  return {
    group,
    bounds,
    buildingBoxes: boxes,
    schoolCenter: schoolCenterOf(local),
    dispose() {
      group.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return
        o.geometry.dispose()
        const mats = [o.material].flat()
        mats.forEach((m) => m.dispose())
      })
    },
  }
}

// ── Projection and features ───────────────────────────────────────────────────

function projector(origin: [number, number]): Proj {
  const [lon0, lat0] = origin
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180)
  return (c) => [(c[0] - lon0) * kx, -(c[1] - lat0) * 110540]
}

function localize(f: CityFeature, proj: Proj) {
  return {
    k: f.properties.k,
    lv: f.properties.lv,
    hw: f.properties.hw,
    rings: f.geometry.type === "Polygon" ? f.geometry.coordinates.map((r) => r.map(proj)) : [],
    line: f.geometry.type === "LineString" ? f.geometry.coordinates.map(proj) : [],
    point: f.geometry.type === "Point" ? proj(f.geometry.coordinates) : null,
  }
}
type Local = ReturnType<typeof localize>

const isBuilding = (f: CityFeature) => f.properties.k === "building" || f.properties.k === "school"
const hasOuter = (l: Local) => (l.rings[0]?.length ?? 0) >= 3
const hasBuilding = (l: Local) => (l.k === "building" || l.k === "school") && hasOuter(l)

function boundsOf(local: Local[]) {
  const pts = local.flatMap((l) => [...l.rings.flat(), ...l.line, ...(l.point ? [l.point] : [])])
  const bounds = pts.length
    ? new THREE.Box3().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)))
    : new THREE.Box3(new THREE.Vector3(-300, 0, -300), new THREE.Vector3(300, 0, 300))
  bounds.min.clamp(CLAMP_MIN, CLAMP_MAX)
  bounds.max.clamp(CLAMP_MIN, CLAMP_MAX)
  return bounds
}

function schoolCenterOf(local: Local[]) {
  const pts = local
    .filter((l) => l.k === "school" && hasOuter(l))
    .flatMap((l) => l.rings[0].map(([x, z]) => new THREE.Vector3(x, 0, z)))
  return pts.length ? new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3()) : new THREE.Vector3()
}

// ── Shapes and materials ──────────────────────────────────────────────────────

function toVecs(ring: Pt[]) {
  const first = ring[0]
  const last = ring[ring.length - 1]
  const open = first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring
  return open.map(([x, z]) => new THREE.Vector2(x, -z))
}

// Shape space is (x, -z) so that rotateX(-PI/2) lands the shape on the ground with north as -Z.
function shapeOf([outer, ...holes]: Pt[][]) {
  const shape = new THREE.Shape(toVecs(outer))
  shape.holes = holes.map((h) => new THREE.Path(toVecs(h)))
  return shape
}

function lambert(color: number, vertexColors = false) {
  return new THREE.MeshLambertMaterial({ color, vertexColors })
}

function paint(g: THREE.BufferGeometry, hex: number) {
  const c = new THREE.Color(hex)
  const count = g.getAttribute("position").count
  const rgb = Array.from({ length: count }, () => [c.r, c.g, c.b]).flat()
  g.setAttribute("color", new THREE.Float32BufferAttribute(rgb, 3))
}

function addMesh(group: THREE.Group, list: THREE.BufferGeometry[], color: number, vertexColors = false) {
  if (!list.length) return
  const geo = mergeGeometries(list)
  list.forEach((g) => g.dispose())
  if (!geo) return
  group.add(new THREE.Mesh(geo, lambert(color, vertexColors)))
}

function pointInRing([x, z]: Pt, ring: Pt[]) {
  const crossings = ring.filter(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]
    return az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax
  })
  return crossings.length % 2 === 1
}

function ringArea(ring: Pt[]) {
  const twice = ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length]
    return sum + p[0] * q[1] - q[0] * p[1]
  }, 0)
  return Math.abs(twice) / 2
}

function sampleIn(ring: Pt[], n: number, rnd: () => number): Pt[] {
  const xs = ring.map((p) => p[0])
  const zs = ring.map((p) => p[1])
  const x0 = Math.min(...xs)
  const z0 = Math.min(...zs)
  const dx = Math.max(...xs) - x0
  const dz = Math.max(...zs) - z0
  const candidates = Array.from({ length: n * 8 }, (): Pt => [x0 + rnd() * dx, z0 + rnd() * dz])
  return candidates.filter((p) => pointInRing(p, ring)).slice(0, n)
}

// ── Buildings ─────────────────────────────────────────────────────────────────

function addBuildings(group: THREE.Group, local: Local[], rng: () => number) {
  const houses: THREE.BufferGeometry[] = []
  const walls: THREE.BufferGeometry[] = []
  const roofs: THREE.BufferGeometry[] = []
  const boxes = local.filter(hasBuilding).map((l) => {
    const shape = shapeOf(l.rings)
    const school = l.k === "school"
    const height = l.lv ? l.lv * 3.2 : school ? 10 : 6 + rng() * 3
    const body = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false })
    body.rotateX(-Math.PI / 2)
    body.computeBoundingBox()
    const box = body.boundingBox?.clone() ?? new THREE.Box3()
    if (school) {
      walls.push(body)
      const roof = new THREE.ShapeGeometry(shape)
      roof.rotateX(-Math.PI / 2)
      roof.translate(0, height + 0.05, 0)
      roofs.push(roof)
    } else {
      body.deleteAttribute("uv")
      paint(body, PALE[Math.floor(rng() * PALE.length)])
      houses.push(body)
    }
    return box
  })
  addMesh(group, houses, 0xffffff, true)
  addMesh(group, walls, 0xd9c7a7)
  addMesh(group, roofs, 0xc0533a)
  return boxes
}

// ── Ground and flat layers ────────────────────────────────────────────────────

function addGround(group: THREE.Group, bounds: THREE.Box3) {
  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  const plane = new THREE.PlaneGeometry(size.x + 400, size.z + 400)
  plane.rotateX(-Math.PI / 2)
  plane.translate(center.x, 0, center.z)
  group.add(new THREE.Mesh(plane, lambert(0xb9cf9a)))
}

function flatShapes(local: Local[], k: CityFeatureKind) {
  return local.filter((l) => l.k === k && hasOuter(l)).map((l) => shapeOf(l.rings))
}

// Track holes are the infield, so they take the field color beneath the track's own layer.
function fieldShapes(local: Local[]) {
  const holes = local
    .filter((l) => l.k === "track" && hasOuter(l))
    .flatMap((l) => l.rings.slice(1).map((h) => shapeOf([h])))
  return [...flatShapes(local, "field"), ...holes]
}

function addFlat(group: THREE.Group, local: Local[]) {
  FLAT.forEach(({ k, color, y }) => {
    const shapes = k === "field" ? fieldShapes(local) : flatShapes(local, k)
    const list = shapes.map((s) => {
      const g = new THREE.ShapeGeometry(s)
      g.rotateX(-Math.PI / 2)
      g.translate(0, y, 0)
      return g
    })
    addMesh(group, list, color)
  })
}

// ── Roads ─────────────────────────────────────────────────────────────────────

// Flat triangles at y = 0 (x, 0, z); callers translate to the road height.
function tri(...p: Pt[]) {
  return p.flatMap(([x, z]) => [x, 0, z])
}

function circleTris(cx: number, cz: number, r: number, n: number) {
  return Array.from({ length: n }, (_, i) => {
    const a0 = (i / n) * 2 * Math.PI
    const a1 = ((i + 1) / n) * 2 * Math.PI
    return tri([cx, cz], [cx + r * Math.cos(a0), cz + r * Math.sin(a0)], [cx + r * Math.cos(a1), cz + r * Math.sin(a1)])
  }).flat()
}

function ribbonTris(line: Pt[], hw: number) {
  const quads = line.slice(1).flatMap((b, i) => {
    const a = line[i]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len === 0) return []
    const nx = (-(b[1] - a[1]) / len) * hw
    const nz = ((b[0] - a[0]) / len) * hw
    const p1: Pt = [a[0] + nx, a[1] + nz]
    const p2: Pt = [a[0] - nx, a[1] - nz]
    const p3: Pt = [b[0] - nx, b[1] - nz]
    const p4: Pt = [b[0] + nx, b[1] + nz]
    return [...tri(p1, p2, p3), ...tri(p1, p3, p4)]
  })
  const joints = line.flatMap(([x, z]) => circleTris(x, z, hw, 8))
  return [...quads, ...joints]
}

function roadMesh(group: THREE.Group, tris: number[], color: number) {
  if (!tris.length) return
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(tris, 3))
  g.setAttribute("normal", new THREE.Float32BufferAttribute(tris.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  g.translate(0, 0.08, 0)
  group.add(new THREE.Mesh(g, lambert(color)))
}

function addRoads(group: THREE.Group, local: Local[]) {
  const roads = local.filter((l) => l.k === "road" && l.line.length > 1)
  const paths = local.filter((l) => l.k === "path" && l.line.length > 1)
  roadMesh(
    group,
    roads.flatMap((l) => ribbonTris(l.line, (ROAD_WIDTH[l.hw ?? ""] ?? 7) / 2)),
    0x8d8f94,
  )
  roadMesh(
    group,
    paths.flatMap((l) => ribbonTris(l.line, 1.25)),
    0xd8d2c4,
  )
}

// ── Trees ─────────────────────────────────────────────────────────────────────

function scatter(group: THREE.Group, geo: THREE.BufferGeometry, color: number, items: Plant[]) {
  const mesh = new THREE.InstancedMesh(geo, lambert(color), items.length)
  const m = new THREE.Matrix4()
  const up = new THREE.Quaternion()
  items.forEach((t, i) => {
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(t.p[0], 0, t.p[1]), up, new THREE.Vector3(t.s, t.s, t.s)))
  })
  group.add(mesh)
}

function addTrees(group: THREE.Group, local: Local[], bounds: THREE.Box3, boxes: THREE.Box3[], rng: () => number) {
  const points = local.flatMap((l) => (l.k === "tree" && l.point ? [l.point] : []))
  const woods = local
    .filter((l) => l.k === "wood" && hasOuter(l))
    .flatMap((l) => sampleIn(l.rings[0], Math.floor(ringArea(l.rings[0]) / 150), rng))
  const forest = [...points, ...woods].slice(0, MAX_TREES)
  const scattered = Array.from({ length: RANDOM_TREES * 2 }, (): Pt => [
    bounds.min.x + rng() * (bounds.max.x - bounds.min.x),
    bounds.min.z + rng() * (bounds.max.z - bounds.min.z),
  ])
    .filter((p) => !boxes.some((b) => b.containsPoint(new THREE.Vector3(p[0], 0, p[1]))))
    .slice(0, RANDOM_TREES)
  const plants: Plant[] = [...forest, ...scattered].map((p) => ({ p, blob: rng() < 0.5, s: 0.8 + rng() * 0.6 }))

  const cone = new THREE.ConeGeometry(2.5, 7, 6)
  cone.translate(0, 4.5, 0)
  const blob = new THREE.IcosahedronGeometry(3, 0)
  blob.translate(0, 4.5, 0)
  scatter(group, cone, 0x5f8f4a, plants.filter((t) => !t.blob))
  scatter(group, blob, 0x6f9f55, plants.filter((t) => t.blob))
}

// ── Fallback: the built-in school campus, expressed as GeoJSON around origin [0, 0] ──

// Local meters back to [lon, lat] for origin [0, 0] (inverse of projector).
const toLL = ([x, z]: Pt) => [x / 111320, -z / 110540]

function polygon(properties: CityFeature["properties"], rings: Pt[][]): CityFeature {
  return { type: "Feature", properties, geometry: { type: "Polygon", coordinates: rings.map((r) => r.map(toLL)) } }
}

function line(properties: CityFeature["properties"], pts: Pt[]): CityFeature {
  return { type: "Feature", properties, geometry: { type: "LineString", coordinates: pts.map(toLL) } }
}

function rect(cx: number, cz: number, w: number, d: number, rot = 0): Pt[] {
  const c = Math.cos(rot)
  const s = Math.sin(rot)
  return [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ].map(([x, z]): Pt => [cx + x * c - z * s, cz + x * s + z * c])
}

function stadium(cx: number, cz: number, halfLen: number, r: number, steps = 24): Pt[] {
  const caps = [
    { x: cx + halfLen, start: -Math.PI / 2 },
    { x: cx - halfLen, start: Math.PI / 2 },
  ]
  return caps.flatMap((cap) =>
    Array.from({ length: steps + 1 }, (_, i): Pt => {
      const a = cap.start + (i / steps) * Math.PI
      return [cap.x + r * Math.cos(a), cz + r * Math.sin(a)]
    }),
  )
}

function fallbackCity(): CityGeoJSON {
  const houses = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 40) * 2 * Math.PI
    const rot = ((i * 97) % 360) * (Math.PI / 180)
    return polygon({ k: "building", lv: 7 / 3.2 }, [rect(260 * Math.cos(a), 260 * Math.sin(a), 10, 12, rot)])
  })
  const features: CityFeature[] = [
    polygon({ k: "school", lv: 14 / 3.2 }, [rect(0, 0, 90, 40)]),
    polygon({ k: "school", lv: 14 / 3.2 }, [rect(25, 60, 40, 80)]),
    polygon({ k: "school", lv: 12 / 3.2 }, [rect(-20, 42.5, 50, 35)]),
    polygon({ k: "track" }, [stadium(0, 150, 35, 45), stadium(0, 150, 35, 35)]),
    polygon({ k: "parking" }, [rect(-120, 60, 80, 50)]),
    line({ k: "road", hw: "primary" }, [
      [-300, -60],
      [300, -60],
    ]),
    line({ k: "road", hw: "residential" }, [
      [-260, -200],
      [260, -200],
    ]),
    line({ k: "road", hw: "residential" }, [
      [-200, -200],
      [-200, 200],
    ]),
    ...houses,
  ]
  return { type: "FeatureCollection", origin: [0, 0], features }
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
