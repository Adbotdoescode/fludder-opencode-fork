// The campus model: Iroquois Ridge High School and the surrounding Oakville neighbourhood, built from
// OpenStreetMap footprints plus generated detail (suburban houses along residential streets, the running
// track, parking stalls, cars, trees). Geometry is merged per material, so the whole city is a handful of
// draw calls and its shadow map can be rendered once.
import {
  Box3,
  Color,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  RGBAFormat,
  Vector3,
} from "three"
import raw from "./data/iroquois-ridge.geojson?raw"
import { bleachers, civic, house, school, suburbanHouse } from "./buildings"
import { boxPoint, ccw, centroid, createBuilder, distToSegment, inside, mulberry32, noise2, offsetLine, offsetRing, orientedBox, signedArea } from "./geo"
import type { Box, Builder, P3, Pt } from "./geo"
import { buildCars, buildTrees } from "./vegetation"
import type { CarSpot, TreeSpot } from "./vegetation"

export type City = { object3D: Group; bounds: Box3; schoolCenter: Vector3; dispose(): void }

type Kind = "school" | "house" | "building" | "road_major" | "road_minor" | "path" | "parking" | "school_grounds" | "pitch" | "park" | "water" | "wood" | "tree"
type Feature = {
  properties: { kind: Kind; id: number; name?: string; sport?: string }
  geometry: { type: "Point"; coordinates: Pt } | { type: "LineString"; coordinates: Pt[] } | { type: "Polygon"; coordinates: Pt[][] }
}
type Data = { origin: { lat: number; lon: number }; features: Feature[] }
type Area = { kind: Kind; id: number; sport?: string; ring: Pt[] }
type Segment = { a: Pt; b: Pt; half: number; mx: number; my: number; rx: number; ry: number }

const RADIUS = 620
const SEED = 1123
const MAJOR_HALF = 5.5
const MINOR_HALF = 3.75
const PATH_HALF = 1
const WALK = 2.1
const LOT = 14.5
const UP: P3 = [0, 1, 0]

// The data has no track, so a six-lane oval sits in the open north-east half of the school grounds.
const TRACK = { cx: 26, cy: 60, angle: -Math.PI / 4, straight: 40, inner: 33, lanes: 6, lane: 1.22 }

// Layer heights keep coplanar ground features apart in the depth buffer.
const Y = {
  ground: -0.3,
  grounds: 0.02,
  green: 0.05,
  shore: 0.07,
  pitch: 0.09,
  water: 0.11,
  track: 0.13,
  lot: 0.16,
  line: 0.23,
  drive: 0.25,
  walk: 0.29,
  curb: 0.33,
  path: 0.36,
  road: 0.4,
  mark: 0.47,
  contact: 0.52,
}

const C = {
  ground: new Color("#70876b"),
  grounds: new Color("#768b6a"),
  park: new Color("#65845b"),
  wood: new Color("#4c6647"),
  turf: new Color("#5f9150"),
  turfAlt: new Color("#6a9b58"),
  dirt: new Color("#b08d62"),
  court: new Color("#3d6c8f"),
  hardcourt: new Color("#5a6b7c"),
  net: new Color("#1d2228"),
  shore: new Color("#8c8a6c"),
  water: new Color("#3b6a7d"),
  lot: new Color("#6d6f72"),
  major: new Color("#585a5e"),
  minor: new Color("#626467"),
  walk: new Color("#bfbbaf"),
  curb: new Color("#d6d2c8"),
  path: new Color("#b1ab9d"),
  drive: new Color("#9b9993"),
  white: new Color("#ecebe6"),
  yellow: new Color("#dbb53c"),
  rubber: new Color("#a9523d"),
  shadow: new Color("#05070a"),
}

const FLAT: Partial<Record<Kind, { y: number; color: Color }>> = {
  school_grounds: { y: Y.grounds, color: C.grounds },
  park: { y: Y.green, color: C.park },
  wood: { y: Y.green, color: C.wood },
}

export function buildCity(): City {
  const data = JSON.parse(raw) as Data
  const lat0 = data.origin.lat
  const lon0 = data.origin.lon
  const cosLat = Math.cos((lat0 * Math.PI) / 180)
  const project = (point: Pt): Pt => [(point[0] - lon0) * cosLat * 111320, (point[1] - lat0) * 110540]
  const rand = mulberry32(SEED)

  const areas: Area[] = data.features.flatMap((feature) => {
    if (feature.geometry.type !== "Polygon") return []
    const outline = feature.geometry.coordinates[0]
    if (outline.length < 4) return []
    const projected = outline.map(project)
    if (far(projected[0])) return []
    const ring = ccw(projected)
    if (ring.length < 3) return []
    return [{ kind: feature.properties.kind, id: feature.properties.id, sport: feature.properties.sport, ring }]
  })
  const runsOf = (kind: Kind) =>
    data.features.flatMap((feature) =>
      feature.geometry.type === "LineString" && feature.properties.kind === kind ? clipLine(feature.geometry.coordinates.map(project)) : [],
    )
  const majors = runsOf("road_major")
  const minors = runsOf("road_minor")
  const grounds = areas.find((area) => area.kind === "school_grounds")
  const hasTrack = grounds !== undefined && inside([TRACK.cx, TRACK.cy], grounds.ring)
  const nearTrack = (p: Pt, margin: number) => hasTrack && ovalDistance(p) < TRACK.inner + TRACK.lanes * TRACK.lane + margin
  // footpaths stop at the track instead of crossing it
  const paths = runsOf("path").flatMap((run) => splitRun(run, (p) => !nearTrack(p, 2)))

  const segments = [
    ...majors.flatMap((run) => segmentsOf(run, MAJOR_HALF)),
    ...minors.flatMap((run) => segmentsOf(run, MINOR_HALF)),
    ...paths.flatMap((run) => segmentsOf(run, PATH_HALF)),
  ]
  const clear = (p: Pt, extra: number) =>
    !segments.some(
      (seg) =>
        Math.abs(p[0] - seg.mx) < seg.rx + seg.half + extra &&
        Math.abs(p[1] - seg.my) < seg.ry + seg.half + extra &&
        distToSegment(p, seg.a, seg.b) < seg.half + extra,
    )

  // ground: lawns, parks, sports surfaces, parking, roads and paint in one mesh
  const g = createBuilder()
  const water = createBuilder()
  groundDisc(g)
  const cars: CarSpot[] = []
  areas.forEach((area) => {
    const style = FLAT[area.kind]
    if (style) g.polygon(area.ring, style.y, style.color)
    if (area.kind === "pitch") pitch(g, area)
    if (area.kind === "parking") parkingLot(g, area.ring, rand, cars)
    if (area.kind !== "water") return
    g.polygon(offsetRing(area.ring, 1.8), Y.shore, C.shore)
    water.polygon(area.ring, Y.water, C.water)
  })
  if (hasTrack) track(g)
  majors.forEach((run) => road(g, run, MAJOR_HALF, C.major, true))
  minors.forEach((run) => road(g, run, MINOR_HALF, C.minor, false))
  paths.forEach((run) => g.ribbon(offsetLine(run, PATH_HALF), offsetLine(run, -PATH_HALF), Y.path, C.path))

  // buildings
  const b = createBuilder()
  const mapped = areas.filter((area) => area.kind === "school" || area.kind === "building" || area.kind === "house")
  const footprints = mapped.map((area) => area.ring)
  mapped.forEach((area) => {
    if (area.kind === "school") return school(b, area.ring, rand)
    if (area.kind === "building") return civic(b, area.ring, Math.abs(signedArea(area.ring)), rand)
    house(b, area.ring, rand)
  })
  if (hasTrack) {
    const c = trackPoint(0, -(TRACK.inner + TRACK.lanes * TRACK.lane + 7))
    const stand: Box = { cx: c[0], cy: c[1], ax: Math.cos(TRACK.angle), ay: Math.sin(TRACK.angle), halfL: 22, halfW: 3 }
    bleachers(b, stand)
    footprints.push([boxPoint(stand, -22, -3), boxPoint(stand, 22, -3), boxPoint(stand, 22, 3), boxPoint(stand, -22, 3)])
  }

  const trees: TreeSpot[] = []
  const reserved = areas.filter((area) => ["park", "wood", "water", "pitch", "parking", "school_grounds"].includes(area.kind))
  const obstacles = mapped.map((area) => {
    const c = centroid(area.ring)
    return { c, r: Math.max(...area.ring.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) }
  })
  suburb({ b, g, minors, clear, reserved, obstacles, footprints, trees, rand })

  // trees: mapped points, groves in parks and woods, boulevard rows, a few on the school lawn
  const solid = [...areas.filter((area) => area.kind === "pitch" || area.kind === "parking" || area.kind === "water").map((area) => area.ring), ...mapped.map((area) => offsetRing(area.ring, 3))]
  const plantable = (p: Pt) => !far(p) && !nearTrack(p, 6) && clear(p, 2.5) && !solid.some((ring) => inside(p, ring))
  data.features.forEach((feature) => {
    if (feature.geometry.type !== "Point" || feature.properties.kind !== "tree") return
    const p = project(feature.geometry.coordinates)
    if (plantable(p)) trees.push({ x: p[0], n: p[1], species: feature.properties.id % 4 === 0 ? 2 : 0, size: 1 })
  })
  areas.forEach((area) => {
    if (area.kind === "wood") scatter(area.ring, 36, [0.45, 0.95], 1.15, plantable, rand, trees)
    if (area.kind === "park") scatter(area.ring, 170, [0.7, 0.86], 1, plantable, rand, trees)
    if (area.kind === "school_grounds") scatter(area.ring, 520, [0.7, 0.8], 0.95, plantable, rand, trees)
  })
  majors.forEach((run) => {
    stations(run, 9, 17, (base, tangent) => {
      for (const side of [1, -1]) {
        const reach = side * (MAJOR_HALF + WALK + 2.6)
        const p: Pt = [base[0] - tangent[1] * reach, base[1] + tangent[0] * reach]
        if (plantable(p)) trees.push({ x: p[0], n: p[1], species: 0, size: 0.82 })
      }
    })
  })

  // soft dark skirts where walls meet the ground stand in for ambient occlusion
  const contact = createBuilder(true)
  footprints.forEach((ring) => {
    const outer = offsetRing(ring, 2.4)
    ring.forEach((p, i) => {
      const j = (i + 1) % ring.length
      contact.fade(p, ring[j], outer[i], outer[j], Y.contact, C.shadow, 0.3)
    })
  })

  const grain = grainTexture()
  const groundMaterial = new MeshStandardMaterial({ vertexColors: true, map: grain, roughnessMap: grain, roughness: 1, metalness: 0 })
  const buildingMaterial = new MeshStandardMaterial({ vertexColors: true, map: grain, roughnessMap: grain, roughness: 0.94, metalness: 0 })
  const waterMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0.05 })
  const contactMaterial = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })

  const ground = new Mesh(g.build(97), groundMaterial)
  ground.receiveShadow = true
  const ponds = new Mesh(water.build(97), waterMaterial)
  ponds.receiveShadow = true
  const buildings = new Mesh(b.build(11), buildingMaterial)
  buildings.castShadow = true
  buildings.receiveShadow = true
  const skirts = new Mesh(contact.build(97), contactMaterial)
  skirts.renderOrder = 1

  const group = new Group().add(ground, ponds, skirts, buildings, ...buildTrees(trees, rand), buildCars(cars, rand))

  const schoolArea = areas.find((area) => area.kind === "school")
  const schoolAt = schoolArea ? centroid(schoolArea.ring) : undefined
  const schoolCenter = schoolAt ? new Vector3(schoolAt[0], 11, -schoolAt[1]) : new Vector3(0, 11, 0)
  const bounds = new Box3(new Vector3(-RADIUS, 0, -RADIUS), new Vector3(RADIUS, 25, RADIUS))

  return {
    object3D: group,
    bounds,
    schoolCenter,
    dispose() {
      grain.dispose()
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

function clipLine(line: Pt[]) {
  return splitRun(line, (point) => !far(point))
}

// Splits a polyline wherever `keep` fails and drops near-duplicate points so segment normals stay defined.
function splitRun(line: Pt[], keep: (point: Pt) => boolean) {
  const runs: Pt[][] = [[]]
  for (const point of line) {
    if (!keep(point)) {
      runs.push([])
      continue
    }
    const run = runs[runs.length - 1]
    const last = run[run.length - 1]
    if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < 0.5) continue
    run.push(point)
  }
  return runs.filter((run) => run.length >= 2)
}

function segmentsOf(run: Pt[], half: number): Segment[] {
  return run.slice(1).map((b, i) => {
    const a = run[i]
    return { a, b, half, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2, rx: Math.abs(b[0] - a[0]) / 2, ry: Math.abs(b[1] - a[1]) / 2 }
  })
}

// Calls `visit` every `spacing` metres along a polyline with the position and unit tangent.
function stations(run: Pt[], first: number, spacing: number, visit: (base: Pt, tangent: Pt) => void) {
  let travelled = 0
  let next = first
  for (let i = 1; i < run.length; i++) {
    const from = run[i - 1]
    const to = run[i]
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    const tangent: Pt = [(to[0] - from[0]) / length, (to[1] - from[1]) / length]
    while (next <= travelled + length) {
      const s = next - travelled
      visit([from[0] + tangent[0] * s, from[1] + tangent[1] * s], tangent)
      next += spacing
    }
    travelled += length
  }
}

function groundDisc(g: Builder) {
  // lawn out to the modelled radius, then a slow fade so the fogged horizon has no hard rim
  const rings = [
    { r: 0, shade: 1 },
    { r: 680, shade: 1 },
    { r: 1150, shade: 0.88 },
    { r: 4400, shade: 0.8 },
  ]
  const steps = 48
  const at = (r: number, i: number): P3 => [Math.cos((i / steps) * Math.PI * 2) * r, Y.ground, Math.sin((i / steps) * Math.PI * 2) * r]
  for (let k = 1; k < rings.length; k++) {
    const inner = rings[k - 1]
    const outer = rings[k]
    for (let i = 0; i < steps; i++) {
      g.tri(at(inner.r, i), at(inner.r, i + 1), at(outer.r, i + 1), C.ground, UP, [inner.shade, inner.shade, outer.shade])
      g.tri(at(inner.r, i), at(outer.r, i + 1), at(outer.r, i), C.ground, UP, [inner.shade, outer.shade, outer.shade])
    }
  }
}

function road(g: Builder, run: Pt[], half: number, asphalt: Color, marked: boolean) {
  // sidewalk and curb sit under the carriageway so crossing roads cover them at junctions
  g.ribbon(offsetLine(run, half + WALK), offsetLine(run, -(half + WALK)), Y.walk, C.walk)
  g.ribbon(offsetLine(run, half + 0.3), offsetLine(run, -(half + 0.3)), Y.curb, C.curb)
  g.ribbon(offsetLine(run, half), offsetLine(run, -half), Y.road, asphalt)
  if (!marked) return
  g.ribbon(offsetLine(run, 0.25), offsetLine(run, -0.25), Y.mark, C.yellow)
  for (const side of [-1, 1]) {
    const edge = side * (half - 1.5)
    g.ribbon(offsetLine(run, edge + 0.15), offsetLine(run, edge - 0.15), Y.mark, C.white)
  }
}

function polyline(g: Builder, points: Pt[], width: number, y: number, color: Color) {
  for (let i = 1; i < points.length; i++) g.line(points[i - 1], points[i], width, y, color)
}

function arc(center: Pt, radius: number, from: number, to: number, steps: number): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps
    return [center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius]
  })
}

// Mown stripes and white lines for a rectangular grass field.
function field(g: Builder, box: Box, y: number) {
  const bands = Math.max(4, Math.round(box.halfL / 5))
  for (let i = 0; i < bands; i++) {
    const u0 = -box.halfL + (i * 2 * box.halfL) / bands
    const u1 = -box.halfL + ((i + 1) * 2 * box.halfL) / bands
    g.flatQuad(boxPoint(box, u0, -box.halfW), boxPoint(box, u1, -box.halfW), boxPoint(box, u1, box.halfW), boxPoint(box, u0, box.halfW), y, i % 2 ? C.turf : C.turfAlt)
  }
  const length = box.halfL - 2
  const width = box.halfW - 2
  const paint = y + 0.06
  const at = (u: number, v: number) => boxPoint(box, u, v)
  polyline(g, [at(-length, -width), at(length, -width), at(length, width), at(-length, width), at(-length, -width)], 0.35, paint, C.white)
  g.line(at(0, -width), at(0, width), 0.35, paint, C.white)
  polyline(g, arc(at(0, 0), Math.min(9.15, width * 0.4), 0, Math.PI * 2, 28), 0.35, paint, C.white)
  const boxWidth = Math.min(width * 0.65, 20.15)
  const boxDepth = Math.min(length * 0.3, 16.5)
  for (const end of [-1, 1]) {
    polyline(g, [at(end * length, -boxWidth), at(end * (length - boxDepth), -boxWidth), at(end * (length - boxDepth), boxWidth), at(end * length, boxWidth)], 0.35, paint, C.white)
  }
}

function pitch(g: Builder, area: Area) {
  const ring = area.ring
  const box = orientedBox(ring)
  const at = (u: number, v: number) => boxPoint(box, u, v)
  if (area.sport === "baseball") return baseball(g, ring)
  if (area.sport === "tennis" || area.sport === "basketball") {
    const tennis = area.sport === "tennis"
    const paint = Y.pitch + 0.06
    g.polygon(ring, Y.pitch, tennis ? C.court : C.hardcourt)
    if (ring.length !== 4) return
    const length = box.halfL - 0.4
    const width = box.halfW - 0.4
    polyline(g, [at(-length, -width), at(length, -width), at(length, width), at(-length, width), at(-length, -width)], 0.25, paint, C.white)
    g.line(at(0, -box.halfW), at(0, box.halfW), 0.3, paint, tennis ? C.net : C.white)
    if (!tennis) return polyline(g, arc(at(0, 0), 1.8, 0, Math.PI * 2, 16), 0.2, paint, C.white)
    for (const end of [-1, 1]) g.line(at(end * 6.4, -width * 0.75), at(end * 6.4, width * 0.75), 0.2, paint, C.white)
    g.line(at(-6.4, 0), at(6.4, 0), 0.2, paint, C.white)
    return
  }
  if (ring.length !== 4) return g.polygon(ring, Y.pitch, C.turf)
  field(g, box, Y.pitch)
}

function baseball(g: Builder, ring: Pt[]) {
  g.polygon(ring, Y.pitch, C.turf)
  // home plate sits at the sharpest corner of the outfield fan
  const angles = ring.map((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length]
    const c = ring[(i + 1) % ring.length]
    const ux = a[0] - p[0]
    const uy = a[1] - p[1]
    const vx = c[0] - p[0]
    const vy = c[1] - p[1]
    return Math.acos((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)))
  })
  const home = ring[angles.indexOf(Math.min(...angles))]
  const middle = centroid(ring)
  const facing = Math.atan2(middle[1] - home[1], middle[0] - home[0])
  const out = (distance: number, turn = 0): Pt => [home[0] + Math.cos(facing + turn) * distance, home[1] + Math.sin(facing + turn) * distance]
  const dirt = Y.pitch + 0.04
  g.polygon([home, ...arc(home, 40, facing - Math.PI / 4, facing + Math.PI / 4, 14)], dirt, C.dirt)
  g.polygon([out(7), out(19.4 * Math.SQRT2 * 0.72, -Math.PI / 4), out(32), out(19.4 * Math.SQRT2 * 0.72, Math.PI / 4)], dirt + 0.03, C.turfAlt)
  g.polygon(arc(out(18.4), 2.8, 0, Math.PI * 2, 12).slice(0, -1), dirt + 0.06, C.dirt)
  for (const turn of [-Math.PI / 4, Math.PI / 4]) g.line(home, out(84, turn), 0.3, dirt + 0.08, C.white)
}

function trackPoint(u: number, v: number): Pt {
  const ax = Math.cos(TRACK.angle)
  const ay = Math.sin(TRACK.angle)
  return [TRACK.cx + ax * u - ay * v, TRACK.cy + ay * u + ax * v]
}

// Distance from the track's centre line segment, so a constant value traces a stadium oval.
function ovalDistance(p: Pt) {
  const ax = Math.cos(TRACK.angle)
  const ay = Math.sin(TRACK.angle)
  const dx = p[0] - TRACK.cx
  const dy = p[1] - TRACK.cy
  return Math.hypot(Math.max(Math.abs(dx * ax + dy * ay) - TRACK.straight, 0), -dx * ay + dy * ax)
}

function track(g: Builder) {
  const steps = 26
  const oval = (r: number): Pt[] => {
    const right = Array.from({ length: steps + 1 }, (_, i) => {
      const a = -Math.PI / 2 + (Math.PI * i) / steps
      return trackPoint(TRACK.straight + r * Math.cos(a), r * Math.sin(a))
    })
    const left = Array.from({ length: steps + 1 }, (_, i) => {
      const a = Math.PI / 2 + (Math.PI * i) / steps
      return trackPoint(-TRACK.straight + r * Math.cos(a), r * Math.sin(a))
    })
    return [...right, ...left, right[0]]
  }
  const outer = TRACK.inner + TRACK.lanes * TRACK.lane
  g.ribbon(oval(outer + 0.9), oval(TRACK.inner - 0.6), Y.track - 0.02, C.walk)
  g.ribbon(oval(outer), oval(TRACK.inner), Y.track, C.rubber)
  for (let i = 0; i <= TRACK.lanes; i++) {
    const r = TRACK.inner + i * TRACK.lane
    g.ribbon(oval(r + 0.13), oval(r - 0.13), Y.track + 0.06, C.white)
  }
  g.polygon(oval(TRACK.inner - 0.6).slice(0, -1), Y.track, C.turf)
  field(g, { cx: TRACK.cx, cy: TRACK.cy, ax: Math.cos(TRACK.angle), ay: Math.sin(TRACK.angle), halfL: 47, halfW: 29 }, Y.track + 0.03)
  // start and finish line across the home straight
  g.line(trackPoint(TRACK.straight * 0.6, -TRACK.inner), trackPoint(TRACK.straight * 0.6, -outer), 0.4, Y.track + 0.07, C.white)
}

function parkingLot(g: Builder, ring: Pt[], rand: () => number, cars: CarSpot[]) {
  g.polygon(ring, Y.lot, C.lot)
  const box = orientedBox(ring)
  const stall = 2.7
  const depth = 5.2
  const aisle = 6.6
  const top = box.halfW - 0.5
  // single rows against both long edges, double-loaded rows between them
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
    const stripe = (u: number) => g.line(boxPoint(box, u, row.spine), boxPoint(box, u, end), 0.24, Y.line, C.white)
    let open = false
    for (let u = -box.halfL + 1; u + stall <= box.halfL - 1; u += stall) {
      const near = row.spine + row.side * 0.3
      const fits = [boxPoint(box, u + 0.2, near), boxPoint(box, u + stall - 0.2, near), boxPoint(box, u + stall - 0.2, end), boxPoint(box, u + 0.2, end)].every((corner) => inside(corner, ring))
      if (fits || open) stripe(u)
      open = fits
      if (!fits || rand() > 0.46) continue
      const c = boxPoint(box, u + stall / 2, row.spine + row.side * (depth / 2 + (rand() - 0.5) * 0.5))
      cars.push({ x: c[0], n: c[1], y: Y.lot, heading: heading + (rand() < 0.5 ? Math.PI : 0) + (rand() - 0.5) * 0.06 })
    }
  }
}

type Suburb = {
  b: Builder
  g: Builder
  minors: Pt[][]
  clear: (p: Pt, extra: number) => boolean
  reserved: Area[]
  obstacles: { c: Pt; r: number }[]
  footprints: Pt[][]
  trees: TreeSpot[]
  rand: () => number
}

// OpenStreetMap only has a few dozen house footprints here, so residential streets get generated lots:
// garage-forward houses on both sides with a driveway each, skipped wherever something mapped is in the way.
function suburb(input: Suburb) {
  const rand = input.rand
  const cells = new Map<string, Pt[]>()
  const cell = (p: Pt, dx = 0, dy = 0) => `${Math.floor(p[0] / 16) + dx},${Math.floor(p[1] / 16) + dy}`
  const crowded = (p: Pt) =>
    [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => (cells.get(cell(p, dx, dy)) ?? []).some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 13.4)))

  for (const run of input.minors) {
    stations(run, 8 + rand() * 6, LOT, (base, tangent) => {
      for (const side of [1, -1]) {
        const out: Pt = [-tangent[1] * side, tangent[0] * side]
        const width = 9.6 + rand() * 1.8
        const depth = 10.5 + rand() * 2.6
        const reach = MINOR_HALF + WALK + 10 + rand() * 1.2 + depth / 2
        const center: Pt = [base[0] + out[0] * reach, base[1] + out[1] * reach]
        if (Math.hypot(center[0], center[1]) > RADIUS - 12) continue
        // its own street is exactly `reach` away on a straight; anything closer is a junction or an inside bend
        if (!input.clear(center, reach - MINOR_HALF - 1.5)) continue
        const probes: Pt[] = [center, ...[-1, 1].flatMap((su) => [-1, 1].map((sv): Pt => [center[0] + tangent[0] * su * (width / 2 + 1.5) + out[0] * sv * (depth / 2 + 1.5), center[1] + tangent[1] * su * (width / 2 + 1.5) + out[1] * sv * (depth / 2 + 1.5)]))]
        if (input.reserved.some((area) => probes.some((probe) => inside(probe, area.ring)))) continue
        if (input.obstacles.some((o) => Math.hypot(center[0] - o.c[0], center[1] - o.c[1]) < o.r + 9)) continue
        if (crowded(center)) continue

        const made = suburbanHouse(input.b, center, [-out[0], -out[1]], width, depth, rand)
        cells.set(cell(center), [...(cells.get(cell(center)) ?? []), center])
        input.footprints.push(...made.rings)
        const drive = (made.mouth[0] - base[0]) * out[0] + (made.mouth[1] - base[1]) * out[1] - MINOR_HALF
        input.g.line(made.mouth, [made.mouth[0] - out[0] * drive, made.mouth[1] - out[1] * drive], 4.8, Y.drive, C.drive)

        if (rand() < 0.45) input.trees.push({ x: made.lawn[0], n: made.lawn[1], species: rand() < 0.5 ? 2 : 0, size: 0.7 })
        if (rand() > 0.7) continue
        const back = depth / 2 + 4 + rand() * 5
        const slide = (rand() - 0.5) * 8
        const spot: Pt = [center[0] + out[0] * back + tangent[0] * slide, center[1] + out[1] * back + tangent[1] * slide]
        if (input.clear(spot, 4)) input.trees.push({ x: spot[0], n: spot[1], species: rand() < 0.25 ? 1 : 0, size: 0.9 })
      }
    })
  }
}

// Rejection-samples tree spots inside a ring. `mix` holds the cumulative odds of deciduous and conifer.
function scatter(ring: Pt[], areaPerTree: number, mix: [number, number], size: number, ok: (p: Pt) => boolean, rand: () => number, out: TreeSpot[]) {
  const east = ring.map((p) => p[0])
  const north = ring.map((p) => p[1])
  const minE = Math.min(...east)
  const minN = Math.min(...north)
  const spanE = Math.max(...east) - minE
  const spanN = Math.max(...north) - minN
  const count = Math.round(Math.abs(signedArea(ring)) / areaPerTree)
  let planted = 0
  for (let tries = 0; tries < count * 40 && planted < count; tries++) {
    const p: Pt = [minE + rand() * spanE, minN + rand() * spanN]
    // low-frequency noise gathers trees into groves with open lawn between
    const grove = noise2(p[0] / 55 + 40, p[1] / 55 + 40)
    if (rand() > 0.08 + 0.92 * Math.min(1, Math.max(0, (grove - 0.3) / 0.35))) continue
    if (!inside(p, ring) || !ok(p)) continue
    const pick = rand()
    out.push({ x: p[0], n: p[1], species: pick < mix[0] ? 0 : pick < mix[1] ? 1 : 2, size })
    planted++
  }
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
