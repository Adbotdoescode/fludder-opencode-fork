// A city for any place on Earth, built at runtime from the map the engine saved for it (location-scene.ts):
// OpenStreetMap footprints, roads and land cover, plus the heights, hero and palette the connected agent chose.
// Same contract as the bundled campus (glb-city.ts): the hero sits at the world origin under the delegator cloud,
// the bounds match, geometry is merged per material and trees and cars are instanced, so a whole city is about
// a dozen draw calls and its shadow map is rendered once.
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  DataTexture,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  ShapeUtils,
  Vector2,
  Vector3,
} from "three"
import type { BufferGeometry } from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import type { City } from "./city"
import { boxPoint, ccw, centroid, createBuilder, distToSegment, inside, mulberry32, noise2, offsetLine, offsetRing, orientedBox, rectRing, signedArea } from "./geo"
import type { Box, Builder, P3, Pt } from "./geo"
import { CITY_SCALE, cityBounds } from "./glb-city"
import type { LocationScene, SceneArea } from "./location-scene"
import { buildCars, buildTrees } from "./vegetation"
import type { CarSpot, TreeSpot } from "./vegetation"

// Triangle budgets for the merged ground + building + glass meshes. Buildings arrive nearest-first, so when a
// dense downtown runs out, it is the far rim (already in the fog) that loses its windows, then its small sheds.
const WINDOW_BUDGET = 230_000
const DETAIL_BUDGET = 300_000
const HARD_BUDGET = 380_000
// metres from the hero inside which buildings get windows, parapets, rooftop units and contact shadows
const NEAR = 470
// full-detail trees close to the hero, cheap ones (26 triangles) everywhere else
const TREES_NEAR = 240
const MAX_NEAR_TREES = 380
const MAX_FAR_TREES = 3600
const MAX_CARS = 420
const UP: P3 = [0, 1, 0]

// Layer heights keep coplanar ground features apart in the depth buffer. Everything is at or above zero so the
// flood plane, which starts just under the ground, covers lawns first and roads last.
const Y = {
  ground: 0,
  grounds: 0.012,
  green: 0.03,
  shore: 0.042,
  sand: 0.048,
  pitch: 0.06,
  water: 0.072,
  track: 0.054,
  lot: 0.096,
  line: 0.138,
  walk: 0.174,
  curb: 0.198,
  path: 0.216,
  rail: 0.228,
  road: 0.246,
  major: 0.26,
  mark: 0.3,
  contact: 0.33,
}

const FIXED = {
  turf: new Color("#5f9150"),
  turfAlt: new Color("#6a9b58"),
  rubber: new Color("#a9523d"),
  court: new Color("#3d6c8f"),
  hardcourt: new Color("#5a6b7c"),
  sand: new Color("#cdbb8c"),
  plaza: new Color("#b9b4a8"),
  shore: new Color("#8c8a6c"),
  water: new Color("#3b6a7d"),
  lot: new Color("#6d6f72"),
  major: new Color("#585a5e"),
  minor: new Color("#626467"),
  service: new Color("#797b7e"),
  walk: new Color("#bfbbaf"),
  curb: new Color("#d6d2c8"),
  path: new Color("#b1ab9d"),
  ballast: new Color("#716b63"),
  steel: new Color("#3a3b3e"),
  white: new Color("#ecebe6"),
  yellow: new Color("#dbb53c"),
  shadow: new Color("#05070a"),
  cap: new Color("#cdc8bd"),
  unit: new Color("#aeb3b8"),
  unitTop: new Color("#cfd3d6"),
  glass: new Color("#3a4756"),
  curtain: new Color("#6b8196"),
}

type Style = { wall: Color; top: Color; pane: Color }
type Segment = { a: Pt; b: Pt; half: number }

export function buildOsmCity(data: LocationScene): City & { ready: Promise<void> } {
  const rand = mulberry32(seedOf(data.id))
  const lawn = new Color(data.palette.ground)
  const C = {
    ...FIXED,
    ground: lawn,
    grounds: lawn.clone().offsetHSL(0, -0.02, 0.025),
    park: lawn.clone().offsetHSL(0.012, 0.04, -0.03),
    wood: lawn.clone().offsetHSL(0.02, 0.02, -0.11),
    farm: lawn.clone().offsetHSL(-0.04, -0.04, 0.05),
  }

  // spatial hashes so thousands of scattered trees do not each test every road and every footprint
  const roadCells = new Map<number, Segment[]>()
  const footCells = new Map<number, Pt[][]>()
  const clear = (p: Pt, extra: number) => !(roadCells.get(cellOf(p[0], p[1])) ?? []).some((s) => distToSegment(p, s.a, s.b) < s.half + extra)
  const built = (p: Pt) => (footCells.get(cellOf(p[0], p[1])) ?? []).some((ring) => inside(p, ring))

  const g = createBuilder()
  const water = createBuilder()
  groundDisc(g, C.ground)

  // land cover, largest first so small features end up on top of the parks that contain them
  const cars: CarSpot[] = []
  const solid: Pt[][] = []
  const groves: { ring: Pt[]; kind: SceneArea["k"]; reach: number }[] = []
  for (const area of data.areas) {
    const ring = ringOf(area.p)
    if (ring.length < 3) continue
    const c = centroid(ring)
    const reach = Math.hypot(c[0], c[1])
    if (area.k === "water") {
      if (ring.length <= 400) g.polygon(offsetRing(ring, 1.6), Y.shore, C.shore)
      water.polygon(ring, Y.water, C.water)
      solid.push(ring)
      continue
    }
    if (area.k === "pitch") {
      pitch(g, ring, area.sport ?? "")
      solid.push(ring)
      continue
    }
    if (area.k === "parking") {
      g.polygon(ring, Y.lot, C.lot)
      if (reach < NEAR + 60 && cars.length < MAX_CARS) stalls(g, ring, rand, cars)
      solid.push(ring)
      continue
    }
    if (area.k === "plaza") {
      g.polygon(ring, Y.lot, C.plaza)
      solid.push(ring)
      continue
    }
    if (area.k === "sand") {
      g.polygon(ring, Y.sand, C.sand)
      continue
    }
    g.polygon(ring, area.k === "grounds" ? Y.grounds : Y.green, area.k === "grounds" ? C.grounds : area.k === "wood" ? C.wood : area.k === "farm" ? C.farm : C.park)
    if (area.k !== "farm") groves.push({ ring, kind: area.k, reach })
  }

  for (const road of data.roads) {
    const run = lineOf(road.p)
    if (run.length < 2) continue
    for (let i = 1; i < run.length; i++) addSegment(roadCells, { a: run[i - 1], b: run[i], half: road.w })
    const band = (half: number, y: number, color: Color) => g.ribbon(offsetLine(run, half), offsetLine(run, -half), y, color)
    if (road.k === "stream") {
      band(road.w + 1.2, Y.shore, C.shore)
      water.ribbon(offsetLine(run, road.w), offsetLine(run, -road.w), Y.water, C.water)
      continue
    }
    if (road.k === "path") {
      band(road.w, Y.path, C.path)
      continue
    }
    if (road.k === "rail") {
      band(road.w + 0.7, Y.rail, C.ballast)
      for (const side of [-1, 1]) g.ribbon(offsetLine(run, side * 0.72 + 0.09), offsetLine(run, side * 0.72 - 0.09), Y.rail + 0.02, C.steel)
      continue
    }
    if (road.k === "service") {
      band(road.w, Y.road - 0.012, C.service)
      continue
    }
    // sidewalk and curb sit under the carriageway so crossing roads cover them at junctions
    band(road.w + 2, Y.walk, C.walk)
    if (road.k === "minor") {
      band(road.w, Y.road, C.minor)
      continue
    }
    band(road.w + 0.3, Y.curb, C.curb)
    band(road.w, Y.major, C.major)
    band(0.22, Y.mark, C.yellow)
  }

  // buildings, nearest to the hero first
  const b = createBuilder()
  const panes = createBuilder()
  const contact = createBuilder(true)
  const spent = () => g.triangles + b.triangles + panes.triangles
  for (const item of data.buildings) {
    const ring = ringOf(item.p)
    if (ring.length < 3) continue
    const area = Math.abs(signedArea(ring))
    const c = centroid(ring)
    const reach = Math.hypot(c[0], c[1])
    const hero = item.hero === true
    if (!hero && spent() > HARD_BUDGET && area < 500) continue
    const y0 = rise(item.min ?? 0)
    const y1 = Math.max(y0 + 1.2, rise(item.h))
    const tall = item.h > 45
    const base = data.palette[hero ? "hero" : tall ? "tower" : item.use]
    const style: Style = {
      wall: item.wall ? new Color(item.wall) : vary(new Color(base.wall), rand, hero ? 0 : 0.08),
      top: item.top ? new Color(item.top) : vary(new Color(base.roof), rand, hero ? 0 : 0.05),
      pane: vary((tall ? C.curtain : C.glass).clone(), rand, 0.06),
    }
    const detail = hero || (reach < NEAR && spent() < DETAIL_BUDGET)
    const windows = hero || (reach < NEAR && area > 70 && spent() < WINDOW_BUDGET)
    const holes = (item.holes ?? []).map(ringOf).filter((hole) => hole.length >= 3)
    if (y0 < 0.01) {
      addRing(footCells, ring)
      if (detail && ring.length <= 48) skirt(contact, ring, C.shadow)
      // a pale apron marks the hero's plot from above
      if (hero && ring.length <= 80) g.polygon(offsetRing(ring, 5), Y.walk + 0.006, C.plaza)
    }
    if (item.shape === "spire" && !item.part) {
      spire(b, ring, area, y1, style)
      continue
    }
    if (item.roof === "dome") {
      const springing = y0 + (y1 - y0) * (item.shape === "dome" ? 0.42 : 0.55)
      walls(b, ring, y0, springing, style.wall, y0 < 0.01)
      if (windows) bands(panes, ring, y0, springing, style.pane, false)
      dome(b, ring, springing, y1 - springing, style.top)
      continue
    }
    if (item.roof === "pyramid") {
      const eave = y0 + (y1 - y0) * 0.55
      walls(b, ring, y0, eave, style.wall, y0 < 0.01)
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]
        b.tri([p[0], eave, -p[1]], [q[0], eave, -q[1]], [c[0], y1, -c[1]], style.top, UP)
      })
      continue
    }
    if (item.roof === "pitched" && holes.length === 0) {
      pitched(b, ring, area, y0, y1, style, rand)
      continue
    }
    const frame = orientedBox(ring)
    const crown = (item.shape === "tower" || (tall && !item.part)) && ring.length <= 14 && frame.halfW > 8 && holes.length === 0
    const parapet = detail && !item.part && holes.length === 0 && ring.length <= 20 && frame.halfW > 3.5 ? Math.min(0.75, (y1 - y0) * 0.08) : 0
    if (!crown) {
      block(b, ring, holes, y0, y1, style, parapet)
      if (windows) bands(panes, ring, y0, y1 - parapet, style.pane, tall)
      if (detail && !item.part && area > 600) rooftop(b, ring, holes, frame, y1 - parapet, Math.min(6, Math.round(area / 520)), rand)
      continue
    }
    // high-rises step in near the top: a main shaft, then a smaller mechanical crown
    const shoulder = y1 - Math.min(7, (y1 - y0) * 0.1)
    block(b, ring, holes, y0, shoulder, style, 0.5)
    if (windows) bands(panes, ring, y0, shoulder - 0.5, style.pane, true)
    block(b, offsetRing(ring, -Math.min(3.5, frame.halfW * 0.28)), [], shoulder - 0.5, y1, { ...style, wall: style.wall.clone().multiplyScalar(0.82) }, 0)
  }

  // trees: the mapped ones first, then groves in woods and parks, nearest areas first
  const near: TreeSpot[] = []
  const far: TreeSpot[] = []
  const plant = (p: Pt, species: 0 | 1 | 2, size: number) => {
    if (Math.hypot(p[0], p[1]) < TREES_NEAR && near.length < MAX_NEAR_TREES) return void near.push({ x: p[0], n: p[1], species, size })
    if (far.length < MAX_FAR_TREES) far.push({ x: p[0], n: p[1], species, size })
  }
  for (let i = 0; i + 1 < data.trees.length; i += 2) plant([data.trees[i], data.trees[i + 1]], i % 16 === 0 ? 2 : 0, 0.95)
  const plantable = (p: Pt) => Math.hypot(p[0], p[1]) < data.contextRadius + 200 && clear(p, 2.5) && !built(p) && !solid.some((ring) => inside(p, ring))
  groves
    .sort((a, b2) => a.reach - b2.reach)
    .forEach((grove) => {
      if (grove.kind === "wood") return scatter(grove.ring, 55, [0.45, 0.95], 1.1, 420, plantable, rand, plant)
      if (grove.kind === "park") return scatter(grove.ring, 240, [0.7, 0.86], 1, 260, plantable, rand, plant)
      scatter(grove.ring, 650, [0.7, 0.8], 0.95, 120, plantable, rand, plant)
    })

  const grain = grainTexture()
  const groundMaterial = new MeshStandardMaterial({ vertexColors: true, map: grain, roughnessMap: grain, roughness: 1, metalness: 0 })
  const buildingMaterial = new MeshStandardMaterial({ vertexColors: true, map: grain, roughnessMap: grain, roughness: 0.9, metalness: 0.02 })
  // the same glass tuning as the campus model: smooth and metallic, so the sky environment shows in it
  const glassMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.9 })
  const waterMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0.05 })
  const contactMaterial = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })

  const ground = new Mesh(g.build(97), groundMaterial)
  ground.receiveShadow = true
  const ponds = new Mesh(water.build(97), waterMaterial)
  ponds.receiveShadow = true
  const buildings = new Mesh(b.build(11), buildingMaterial)
  buildings.castShadow = true
  buildings.receiveShadow = true
  const glazing = new Mesh(panes.build(11), glassMaterial)
  glazing.receiveShadow = true
  const skirts = new Mesh(contact.build(97), contactMaterial)
  skirts.renderOrder = 1

  const object3D = new Group().add(ground, ponds, skirts, buildings, glazing, ...buildTrees(near, rand), ...simpleTrees(far, rand), buildCars(cars, rand))
  // same scale and anchoring as the campus, and like it the city never moves: matrices are composed once
  object3D.scale.setScalar(CITY_SCALE)
  object3D.updateMatrix()
  object3D.matrixAutoUpdate = false
  object3D.updateMatrixWorld(true)
  object3D.traverse((node) => {
    node.matrixAutoUpdate = false
  })

  return {
    object3D,
    bounds: cityBounds(),
    schoolCenter: new Vector3(0, 0, 0),
    ready: Promise.resolve(),
    dispose() {
      grain.dispose()
      object3D.traverse((node) => {
        if (!(node instanceof Mesh)) return
        node.geometry.dispose()
        const materials = [node.material].flat()
        materials.forEach((material) => material.dispose())
      })
    },
  }
}

/**
 * Real metres to model metres. The clouds hang about 95 m (model) above the ground, so real skylines would
 * skewer them: everything above 20 m is compressed logarithmically, which keeps the order of the skyline
 * (a 553 m needle still towers over 200 m offices) while the tallest thing on Earth stays under the clouds.
 */
function rise(metres: number) {
  return metres <= 20 ? metres : 20 + 16 * Math.log(1 + (metres - 20) / 16)
}

function seedOf(text: string) {
  return [...text].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 0x01000193), 0x811c9dc5) >>> 0
}

function ringOf(flat: number[]): Pt[] {
  return ccw(Array.from({ length: flat.length >> 1 }, (_, i): Pt => [flat[i * 2], flat[i * 2 + 1]]))
}

// Polyline without near-duplicate points, so segment normals stay defined.
function lineOf(flat: number[]) {
  const run: Pt[] = []
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const last = run[run.length - 1]
    if (last && Math.hypot(flat[i] - last[0], flat[i + 1] - last[1]) < 0.5) continue
    run.push([flat[i], flat[i + 1]])
  }
  return run
}

function vary(color: Color, rand: () => number, amount: number) {
  if (amount <= 0) return color
  return color.offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.05, (rand() - 0.5) * amount)
}

const CELL = 48

function cellOf(x: number, y: number) {
  return (Math.floor(x / CELL) + 512) * 1024 + Math.floor(y / CELL) + 512
}

function addSegment(cells: Map<number, Segment[]>, segment: Segment) {
  // padded by the widest road plus the widest clearance asked for, so one cell lookup is enough
  const pad = segment.half + 6
  for (let x = Math.floor((Math.min(segment.a[0], segment.b[0]) - pad) / CELL); x <= Math.floor((Math.max(segment.a[0], segment.b[0]) + pad) / CELL); x++) {
    for (let y = Math.floor((Math.min(segment.a[1], segment.b[1]) - pad) / CELL); y <= Math.floor((Math.max(segment.a[1], segment.b[1]) + pad) / CELL); y++) {
      const key = (x + 512) * 1024 + y + 512
      const list = cells.get(key)
      if (list) list.push(segment)
      else cells.set(key, [segment])
    }
  }
}

function addRing(cells: Map<number, Pt[][]>, ring: Pt[]) {
  const xs = ring.map((p) => p[0])
  const ys = ring.map((p) => p[1])
  for (let x = Math.floor(Math.min(...xs) / CELL); x <= Math.floor(Math.max(...xs) / CELL); x++) {
    for (let y = Math.floor(Math.min(...ys) / CELL); y <= Math.floor(Math.max(...ys) / CELL); y++) {
      const key = (x + 512) * 1024 + y + 512
      const list = cells.get(key)
      if (list) list.push(ring)
      else cells.set(key, [ring])
    }
  }
}

function groundDisc(g: Builder, color: Color) {
  // open ground out past the mapped radius, then a slow fade so the fogged horizon has no hard rim
  const rings = [
    { r: 0, shade: 1 },
    { r: 700, shade: 1 },
    { r: 1150, shade: 0.9 },
    { r: 2750, shade: 0.8 },
  ]
  const steps = 48
  const at = (r: number, i: number): P3 => [Math.cos((i / steps) * Math.PI * 2) * r, Y.ground, Math.sin((i / steps) * Math.PI * 2) * r]
  for (let k = 1; k < rings.length; k++) {
    const inner = rings[k - 1]
    const outer = rings[k]
    for (let i = 0; i < steps; i++) {
      g.tri(at(inner.r, i), at(inner.r, i + 1), at(outer.r, i + 1), color, UP, [inner.shade, inner.shade, outer.shade])
      g.tri(at(inner.r, i), at(outer.r, i + 1), at(outer.r, i), color, UP, [inner.shade, outer.shade, outer.shade])
    }
  }
}

// ---- buildings ----

function walls(b: Builder, ring: Pt[], y0: number, y1: number, color: Color, grounded: boolean) {
  // darker towards the ground stands in for ambient occlusion
  ring.forEach((p, i) => b.wall(p, ring[(i + 1) % ring.length], y0, y1, color, grounded ? 0.68 : 0.86, 1))
}

function fill(b: Builder, ring: Pt[], holes: Pt[][], y: number, color: Color) {
  if (holes.length === 0) return b.polygon(ring, y, color)
  const all = [ring, ...holes].flat()
  const faces = ShapeUtils.triangulateShape(
    ring.map((p) => new Vector2(p[0], p[1])),
    holes.map((hole) => hole.map((p) => new Vector2(p[0], p[1]))),
  )
  for (const face of faces) b.flat(all[face[0]], all[face[1]], all[face[2]], y, color)
}

/** Flat-roofed volume with optional courtyards and a parapet around a recessed roof deck. */
function block(b: Builder, ring: Pt[], holes: Pt[][], y0: number, y1: number, style: Style, parapet: number) {
  if (ring.length < 3) return
  walls(b, ring, y0, y1, style.wall, y0 < 0.01)
  // a courtyard wall faces into the hole, so its ring runs the other way
  holes.forEach((hole) => walls(b, [...hole].reverse(), y0, y1, style.wall, y0 < 0.01))
  if (parapet <= 0) return fill(b, ring, holes, y1, style.top)
  const deck = y1 - parapet
  const inner = offsetRing(ring, -0.45)
  b.polygon(inner, deck, style.top)
  ring.forEach((p, i) => {
    const j = (i + 1) % ring.length
    b.flatQuad(p, ring[j], inner[j], inner[i], y1, FIXED.cap)
    b.wall(inner[j], inner[i], deck, y1, style.wall, 0.55, 0.8)
  })
}

/** One strip of glass per storey per wall: two triangles each, so even a tower costs a few hundred. */
function bands(panes: Builder, ring: Pt[], y0: number, y1: number, color: Color, tall: boolean) {
  const height = y1 - y0
  const storeys = Math.max(1, Math.min(tall ? 26 : 12, Math.round(height / (tall ? 3.5 : 3.3))))
  const storey = height / storeys
  const sill = tall ? 0.5 : 1
  const head = tall ? 0.4 : 0.95
  if (storey - sill - head < 0.7) return
  const inset = tall ? 0.5 : 1.1
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]
    const length = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (length < 5) return
    const ux = (q[0] - p[0]) / length
    const uy = (q[1] - p[1]) / length
    // pushed a few centimetres off the wall so the glass wins the depth test
    const at = (s: number): Pt => [p[0] + ux * s + uy * 0.07, p[1] + uy * s - ux * 0.07]
    for (let s = 0; s < storeys; s++) panes.wall(at(inset), at(length - inset), y0 + s * storey + sill, y0 + (s + 1) * storey - head, color)
  })
}

function within(ring: Pt[], holes: Pt[][], p: Pt) {
  return inside(p, ring) && !holes.some((hole) => inside(p, hole))
}

function rooftop(b: Builder, ring: Pt[], holes: Pt[][], frame: Box, y: number, count: number, rand: () => number) {
  let placed = 0
  for (let tries = 0; tries < count * 12 && placed < count; tries++) {
    const c = boxPoint(frame, (rand() * 2 - 1) * frame.halfL, (rand() * 2 - 1) * frame.halfW)
    const unit: Box = { cx: c[0], cy: c[1], ax: frame.ax, ay: frame.ay, halfL: 1.6 + rand() * 1.8, halfW: 1.1 + rand() * 0.8 }
    const probe: Box = { ...unit, halfL: unit.halfL + 2, halfW: unit.halfW + 2 }
    if (!rectRing(probe).every((corner) => within(ring, holes, corner))) continue
    b.box(unit, y, y + 1.2 + rand() * 1.1, FIXED.unit, FIXED.unitTop)
    placed++
  }
}

/** House roof. Near-rectangles get a real hip or gable; L-shapes and other odd plans get a hipped frustum. */
function pitched(b: Builder, ring: Pt[], area: number, y0: number, y1: number, style: Style, rand: () => number) {
  const box = orientedBox(ring)
  const span = y1 - y0
  if (area / (4 * box.halfL * box.halfW) > 0.78) {
    const lift = Math.min(box.halfW * (0.45 + rand() * 0.2), span * 0.45)
    const eave = y1 - lift
    walls(b, ring, y0, eave, style.wall, y0 < 0.01)
    const hip = rand() < 0.65 ? 0.75 + rand() * 0.25 : 0
    const roof: Box = { ...box, halfL: box.halfL + 0.4, halfW: box.halfW + 0.4 }
    const ridge = Math.max(0, roof.halfL - roof.halfW * hip)
    const corner = (su: number, sv: number): P3 => {
      const p = boxPoint(roof, su * roof.halfL, sv * roof.halfW)
      return [p[0], eave, -p[1]]
    }
    const peak = (su: number): P3 => {
      const p = boxPoint(roof, su * ridge, 0)
      return [p[0], y1, -p[1]]
    }
    b.tri(corner(-1, 1), corner(1, 1), peak(1), style.top, UP)
    b.tri(corner(-1, 1), peak(1), peak(-1), style.top, UP)
    b.tri(corner(1, -1), corner(-1, -1), peak(-1), style.top, UP)
    b.tri(corner(1, -1), peak(-1), peak(1), style.top, UP)
    if (hip > 0.05) {
      b.tri(corner(1, 1), corner(1, -1), peak(1), style.top, UP)
      b.tri(corner(-1, -1), corner(-1, 1), peak(-1), style.top, UP)
      return
    }
    b.tri(corner(1, 1), corner(1, -1), peak(1), style.wall, [roof.ax, 0, -roof.ay])
    b.tri(corner(-1, -1), corner(-1, 1), peak(-1), style.wall, [-roof.ax, 0, roof.ay])
    return
  }
  const inset = Math.min(box.halfW * 0.6, 3.2)
  const eave = y1 - Math.min(inset * 0.7, span * 0.4)
  walls(b, ring, y0, eave, style.wall, y0 < 0.01)
  const inner = offsetRing(ring, -inset)
  ring.forEach((p, i) => {
    const j = (i + 1) % ring.length
    const q = ring[j]
    b.tri([p[0], eave, -p[1]], [q[0], eave, -q[1]], [inner[j][0], y1, -inner[j][1]], style.top, UP)
    b.tri([p[0], eave, -p[1]], [inner[j][0], y1, -inner[j][1]], [inner[i][0], y1, -inner[i][1]], style.top, UP)
  })
  b.polygon(inner, y1 - 0.01, style.top)
}

/** Quarter-circle cap over any footprint: the outline shrinks towards its centre as it climbs. */
function dome(b: Builder, ring: Pt[], y: number, lift: number, color: Color) {
  const c = centroid(ring)
  const steps = 5
  const level = (k: number) => {
    const angle = (k / steps) * (Math.PI / 2)
    const shrink = Math.max(0.04, Math.cos(angle))
    return { y: y + lift * Math.sin(angle), ring: ring.map((p): Pt => [c[0] + (p[0] - c[0]) * shrink, c[1] + (p[1] - c[1]) * shrink]) }
  }
  for (let k = 0; k < steps; k++) {
    const low = level(k)
    const high = level(k + 1)
    ring.forEach((_, i) => {
      const j = (i + 1) % ring.length
      const facing: P3 = [low.ring[i][0] - c[0], lift, -(low.ring[i][1] - c[1])]
      b.tri([low.ring[i][0], low.y, -low.ring[i][1]], [low.ring[j][0], low.y, -low.ring[j][1]], [high.ring[j][0], high.y, -high.ring[j][1]], color, facing)
      b.tri([low.ring[i][0], low.y, -low.ring[i][1]], [high.ring[j][0], high.y, -high.ring[j][1]], [high.ring[i][0], high.y, -high.ring[i][1]], color, facing)
    })
  }
}

/** Needle tower for heroes the agent calls a spire and the map has no 3D parts for: podium, shaft, pod, mast. */
function spire(b: Builder, ring: Pt[], area: number, top: number, style: Style) {
  const c = centroid(ring)
  const podium = Math.min(9, top * 0.1)
  block(b, ring, [], 0, podium, style, 0)
  const r = Math.min(15, Math.max(4.5, Math.sqrt(area / Math.PI) * 0.42))
  const profile: [number, number][] = [
    [r, podium],
    [r * 0.55, top * 0.56],
    [r * 0.5, top * 0.6],
    [r * 1.55, top * 0.63],
    [r * 1.65, top * 0.67],
    [r * 0.95, top * 0.7],
    [r * 0.32, top * 0.74],
    [r * 0.12, top * 0.97],
    [0.05, top],
  ]
  const sides = 10
  const at = (radius: number, y: number, i: number): P3 => [c[0] + Math.cos((i / sides) * Math.PI * 2) * radius, y, -c[1] + Math.sin((i / sides) * Math.PI * 2) * radius]
  for (let k = 1; k < profile.length; k++) {
    const low = profile[k - 1]
    const high = profile[k]
    // the pod (the wide part) takes the roof colour so it reads as a separate deck
    const color = k >= 3 && k <= 5 ? style.top : style.wall
    for (let i = 0; i < sides; i++) {
      const mid = ((i + 0.5) / sides) * Math.PI * 2
      const facing: P3 = [Math.cos(mid), 0.05, Math.sin(mid)]
      b.tri(at(low[0], low[1], i), at(low[0], low[1], i + 1), at(high[0], high[1], i + 1), color, facing, [0.8, 0.8, 1])
      b.tri(at(low[0], low[1], i), at(high[0], high[1], i + 1), at(high[0], high[1], i), color, facing, [0.8, 1, 1])
    }
  }
}

// Soft dark skirt where walls meet the ground stands in for ambient occlusion.
function skirt(contact: Builder, ring: Pt[], color: Color) {
  const outer = offsetRing(ring, 2.4)
  ring.forEach((p, i) => {
    const j = (i + 1) % ring.length
    contact.fade(p, ring[j], outer[i], outer[j], Y.contact, color, 0.3)
  })
}

// ---- ground detail ----

function polyline(g: Builder, points: Pt[], width: number, y: number, color: Color) {
  for (let i = 1; i < points.length; i++) g.line(points[i - 1], points[i], width, y, color)
}

function arc(center: Pt, radius: number, from: number, to: number, steps: number): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps
    return [center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius]
  })
}

function pitch(g: Builder, ring: Pt[], sport: string) {
  if (sport === "running") return g.polygon(ring, Y.track, FIXED.rubber)
  const box = orientedBox(ring)
  const at = (u: number, v: number) => boxPoint(box, u, v)
  const paint = Y.pitch + 0.03
  if (sport === "tennis" || sport === "basketball") {
    g.polygon(ring, Y.pitch, sport === "tennis" ? FIXED.court : FIXED.hardcourt)
    if (ring.length !== 4) return
    const length = box.halfL - 0.4
    const width = box.halfW - 0.4
    polyline(g, [at(-length, -width), at(length, -width), at(length, width), at(-length, width), at(-length, -width)], 0.25, paint, FIXED.white)
    g.line(at(0, -box.halfW), at(0, box.halfW), 0.3, paint, FIXED.white)
    return
  }
  if (ring.length !== 4 || box.halfL < 25) return g.polygon(ring, Y.pitch, FIXED.turf)
  // mown stripes and white lines for a full-size rectangular field
  const stripes = Math.max(4, Math.round(box.halfL / 5))
  for (let i = 0; i < stripes; i++) {
    const u0 = -box.halfL + (i * 2 * box.halfL) / stripes
    const u1 = -box.halfL + ((i + 1) * 2 * box.halfL) / stripes
    g.flatQuad(at(u0, -box.halfW), at(u1, -box.halfW), at(u1, box.halfW), at(u0, box.halfW), Y.pitch, i % 2 ? FIXED.turf : FIXED.turfAlt)
  }
  const length = box.halfL - 2
  const width = box.halfW - 2
  polyline(g, [at(-length, -width), at(length, -width), at(length, width), at(-length, width), at(-length, -width)], 0.35, paint, FIXED.white)
  g.line(at(0, -width), at(0, width), 0.35, paint, FIXED.white)
  polyline(g, arc(at(0, 0), Math.min(9.15, width * 0.4), 0, Math.PI * 2, 24), 0.35, paint, FIXED.white)
}

// Painted stalls and parked cars: single rows against both long edges, double-loaded rows between them.
function stalls(g: Builder, ring: Pt[], rand: () => number, cars: CarSpot[]) {
  const box = orientedBox(ring)
  if (box.halfW < 5 || box.halfL > 160) return
  const stall = 2.7
  const depth = 5.2
  const aisle = 6.6
  const top = box.halfW - 0.5
  const rows = [{ spine: -top, side: 1 }]
  let cursor = -top + depth + aisle
  while (cursor + depth * 2 + aisle + depth <= top) {
    rows.push({ spine: cursor + depth, side: -1 }, { spine: cursor + depth, side: 1 })
    cursor += depth * 2 + aisle
  }
  if (cursor + depth <= top) rows.push({ spine: top, side: -1 })
  const heading = Math.atan2(box.ax, -box.ay)
  for (const row of rows) {
    const end = row.spine + row.side * depth
    let open = false
    for (let u = -box.halfL + 1; u + stall <= box.halfL - 1; u += stall) {
      const nearSide = row.spine + row.side * 0.3
      const fits = [boxPoint(box, u + 0.2, nearSide), boxPoint(box, u + stall - 0.2, nearSide), boxPoint(box, u + stall - 0.2, end), boxPoint(box, u + 0.2, end)].every((corner) => inside(corner, ring))
      if (fits || open) g.line(boxPoint(box, u, row.spine), boxPoint(box, u, end), 0.24, Y.line, FIXED.white)
      open = fits
      if (!fits || rand() > 0.42 || cars.length >= MAX_CARS) continue
      const c = boxPoint(box, u + stall / 2, row.spine + row.side * (depth / 2 + (rand() - 0.5) * 0.5))
      cars.push({ x: c[0], n: c[1], y: Y.lot, heading: heading + (rand() < 0.5 ? Math.PI : 0) + (rand() - 0.5) * 0.06 })
    }
  }
}

// ---- trees ----

// Rejection-samples tree spots inside a ring. `mix` holds the cumulative odds of deciduous and conifer.
function scatter(
  ring: Pt[],
  areaPerTree: number,
  mix: [number, number],
  size: number,
  cap: number,
  ok: (p: Pt) => boolean,
  rand: () => number,
  plant: (p: Pt, species: 0 | 1 | 2, size: number) => void,
) {
  const east = ring.map((p) => p[0])
  const north = ring.map((p) => p[1])
  const minE = Math.min(...east)
  const minN = Math.min(...north)
  const spanE = Math.max(...east) - minE
  const spanN = Math.max(...north) - minN
  const count = Math.min(cap, Math.round(Math.abs(signedArea(ring)) / areaPerTree))
  let planted = 0
  for (let tries = 0; tries < count * 30 && planted < count; tries++) {
    const p: Pt = [minE + rand() * spanE, minN + rand() * spanN]
    // low-frequency noise gathers trees into groves with open lawn between
    const grove = noise2(p[0] / 55 + 40, p[1] / 55 + 40)
    if (rand() > 0.08 + 0.92 * Math.min(1, Math.max(0, (grove - 0.3) / 0.35))) continue
    if (!inside(p, ring) || !ok(p)) continue
    const pick = rand()
    plant(p, pick < mix[0] ? 0 : pick < mix[1] ? 1 : 2, size)
    planted++
  }
}

// Paints a part: `shade` maps normalised height to brightness, `tint` is the base colour.
function tinted(geometry: BufferGeometry, tint: [number, number, number], shade: (t: number) => number) {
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
  part.deleteAttribute("uv")
  return part.setAttribute("color", new Float32BufferAttribute(colors, 3))
}

function fuse(parts: BufferGeometry[]) {
  const merged = mergeGeometries(parts)
  if (!merged) throw new Error("tree parts do not share attributes")
  parts.forEach((part) => part.dispose())
  return merged
}

/** Distant trees: a 20-face canopy on a three-sided trunk, or a single cone. One draw call per kind. */
function simpleTrees(spots: TreeSpot[], rand: () => number) {
  const trunk: [number, number, number] = [0.5, 0.34, 0.24]
  const canopy = new IcosahedronGeometry(3.2, 0)
  const position = canopy.getAttribute("position")
  const normal = canopy.getAttribute("normal")
  // smooth normals on a 20-face ball: it shades like a soft crown instead of a faceted gem
  for (let i = 0; i < position.count; i++) normal.setXYZ(i, position.getX(i) / 3.2, position.getY(i) / 3.2, position.getZ(i) / 3.2)
  const round = fuse([
    tinted(new CylinderGeometry(0.3, 0.42, 4, 3, 1, true).translate(0, 2, 0), trunk, () => 1),
    tinted(canopy.scale(1, 0.86, 1).translate(0, 6.2, 0), [1, 1, 1], (t) => 0.5 + 0.5 * t),
  ])
  const cone = fuse([
    tinted(new CylinderGeometry(0.25, 0.35, 2, 3, 1, true).translate(0, 1, 0), trunk, () => 1),
    tinted(new ConeGeometry(2.5, 9, 6, 1, true).translate(0, 6.2, 0), [1, 1, 1], (t) => 0.5 + 0.5 * t),
  ])
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 })
  const matrix = new Matrix4()
  const at = new Vector3()
  const scale = new Vector3()
  const turn = new Quaternion()
  const up = new Vector3(0, 1, 0)
  const color = new Color()
  return [round, cone].map((geometry, kind) => {
    const own = spots.filter((spot) => (spot.species === 1) === (kind === 1))
    const mesh = new InstancedMesh(geometry, material, Math.max(1, own.length))
    mesh.count = own.length
    own.forEach((spot, i) => {
      const s = spot.size * (0.78 + rand() * 0.5)
      turn.setFromAxisAngle(up, rand() * Math.PI * 2)
      matrix.compose(at.set(spot.x, 0, -spot.n), turn, scale.set(s, s * (0.9 + rand() * 0.3), s))
      mesh.setMatrixAt(i, matrix)
      if (kind === 1) color.setHSL(0.34 + rand() * 0.06, 0.3 + rand() * 0.15, 0.16 + rand() * 0.07)
      else if (rand() < 0.04) color.setHSL(0.11 + rand() * 0.05, 0.5, 0.36)
      else color.setHSL(0.24 + rand() * 0.08, 0.36 + rand() * 0.16, 0.22 + rand() * 0.1)
      mesh.setColorAt(i, color)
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

// Tiling grey grain: multiplies albedo and roughness so large surfaces are not flat fills.
function grainTexture() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0
      let weight = 0
      for (let octave = 0; octave < 5; octave++) {
        const period = 6 << octave
        const amp = 1 / (octave + 1.5)
        sum += amp * noise2((x / size) * period + octave * 13, (y / size) * period + octave * 29, period)
        weight += amp
      }
      const value = Math.round(255 * (0.8 + 0.2 * (sum / weight)))
      data.set([value, value, value, 255], (y * size + x) * 4)
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat)
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 8
  texture.needsUpdate = true
  return texture
}
