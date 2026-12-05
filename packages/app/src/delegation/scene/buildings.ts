// Building massing for the campus model: flat-roofed civic blocks with parapets, window bays and rooftop
// units, and pitched-roof houses. Everything lands in one shared Builder so the city stays a single draw call.
import { Color } from "three"
import { boxPoint, inside, offsetRing, orientedBox, rectRing } from "./geo"
import type { Box, Builder, P3, Pt } from "./geo"

const GLASS = new Color("#232d38")
const CAP = new Color("#cdc8bd")
const UNIT = new Color("#aeb3b8")
const UNIT_TOP = new Color("#cfd3d6")
const DECK = new Color("#77787a")
const DECK_PALE = new Color("#a9aaa6")
const BRICK = new Color("#a1634a")
const BRICK_DARK = new Color("#8a5441")
const PRECAST = new Color("#b9b2a5")
const PANEL = new Color("#8f99a3")
const SHED = new Color("#9a958a")
const GARAGE_DOOR = new Color("#d8d4cb")

const HOUSE_WALLS = ["#9c5a43", "#a86a4e", "#b08a66", "#8a6b57", "#c4b8a4", "#9b9288", "#b59a80", "#7d5a4a"].map((hex) => new Color(hex))
const HOUSE_ROOFS = ["#4a4947", "#3c3d40", "#5a4a3f", "#62605c", "#54423a", "#474a4e"].map((hex) => new Color(hex))

type BlockStyle = { wall: Color; roof: Color; storeys: number; parapet: number; windows: boolean }
type RoofStyle = { wall: Color; roof: Color; pitch: number; hip: number }

/** Flat-roofed volume: shaded walls, window bays, a parapet and a recessed roof deck. */
function flatBlock(b: Builder, ring: Pt[], y0: number, y1: number, style: BlockStyle) {
  const top = y1 + style.parapet
  const n = ring.length
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % n]
    // darker towards the ground stands in for ambient occlusion
    b.wall(p, q, y0, top, style.wall, y0 === 0 ? 0.68 : 0.86, 1)
    if (style.windows) windows(b, p, q, y0, y1, style.storeys)
  })
  if (style.parapet <= 0) {
    b.polygon(ring, y1, style.roof)
    return
  }
  const inner = offsetRing(ring, -0.5)
  b.polygon(inner, y1, style.roof)
  ring.forEach((p, i) => {
    const j = (i + 1) % n
    b.flatQuad(p, ring[j], inner[j], inner[i], top, CAP)
    b.wall(inner[j], inner[i], y1, top, style.wall, 0.55, 0.8)
  })
}

function windows(b: Builder, p: Pt, q: Pt, y0: number, y1: number, storeys: number) {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1])
  if (len < 7) return
  const ux = (q[0] - p[0]) / len
  const uy = (q[1] - p[1]) / len
  const bay = 3.2
  const count = Math.floor((len - 2.4) / bay)
  const start = (len - count * bay) / 2
  const storey = (y1 - y0) / storeys
  const at = (s: number): Pt => [p[0] + ux * s + uy * 0.07, p[1] + uy * s - ux * 0.07]
  for (let s = 0; s < storeys; s++) {
    for (let k = 0; k < count; k++) {
      b.wall(at(start + k * bay + 0.45), at(start + (k + 1) * bay - 0.45), y0 + s * storey + 1, y0 + (s + 1) * storey - 1.1, GLASS)
    }
  }
}

function within(box: Box, p: Pt, margin: number) {
  const dx = p[0] - box.cx
  const dy = p[1] - box.cy
  return Math.abs(dx * box.ax + dy * box.ay) < box.halfL + margin && Math.abs(-dx * box.ay + dy * box.ax) < box.halfW + margin
}

/** Finds room for a rectangle inside the footprint, aligned to its frame, as far along `bias` as possible. */
function fitRect(ring: Pt[], frame: Box, halfU: number, halfV: number, avoid: Box[], bias: Pt) {
  let best: { box: Box; score: number } | undefined
  for (let u = -frame.halfL + halfU + 1.5; u <= frame.halfL - halfU - 1.5; u += 2.5) {
    for (let v = -frame.halfW + halfV + 1.5; v <= frame.halfW - halfV - 1.5; v += 2.5) {
      const c = boxPoint(frame, u, v)
      const box: Box = { cx: c[0], cy: c[1], ax: frame.ax, ay: frame.ay, halfL: halfU, halfW: halfV }
      const probes = [-1, -0.5, 0, 0.5, 1].flatMap((su) => [-1, -0.5, 0, 0.5, 1].map((sv) => boxPoint(box, su * (halfU + 1.2), sv * (halfV + 1.2))))
      if (!probes.every((probe) => inside(probe, ring))) continue
      if (avoid.some((other) => rectRing(box).some((corner) => within(other, corner, 2)) || within(box, [other.cx, other.cy], 2))) continue
      const score = c[0] * bias[0] + c[1] * bias[1]
      if (!best || score > best.score) best = { box, score }
    }
  }
  return best?.box
}

function rooftopUnits(b: Builder, ring: Pt[], frame: Box, y: number, count: number, rand: () => number, avoid: Box[]) {
  const inner = offsetRing(ring, -2.5)
  let placed = 0
  for (let tries = 0; tries < count * 14 && placed < count; tries++) {
    const c = boxPoint(frame, (rand() * 2 - 1) * frame.halfL, (rand() * 2 - 1) * frame.halfW)
    const unit: Box = { cx: c[0], cy: c[1], ax: frame.ax, ay: frame.ay, halfL: 1.2 + rand() * 1.5, halfW: 0.9 + rand() * 0.6 }
    if (!rectRing(unit).every((corner) => inside(corner, inner) && inside(corner, ring))) continue
    if (avoid.some((other) => within(other, c, 3.5))) continue
    b.box(unit, y, y + 1.1 + rand() * 0.9, UNIT, UNIT_TOP)
    placed++
  }
}

/** Iroquois Ridge: two brick storeys (about 9 m) with a parapet, a taller double gym and a raised hall. */
export function school(b: Builder, ring: Pt[], rand: () => number) {
  const frame = orientedBox(ring)
  flatBlock(b, ring, 0, 9, { wall: BRICK, roof: DECK, storeys: 2, parapet: 0.7, windows: true })
  const gym = fitRect(ring, frame, 19, 15, [], [1, 1])
  const hall = fitRect(ring, frame, 12, 9, gym ? [gym] : [], [-1, -0.4])
  const raised = [gym, hall].flatMap((box) => (box ? [box] : []))
  if (gym) flatBlock(b, rectRing(gym), 9, 13.4, { wall: BRICK_DARK, roof: DECK_PALE, storeys: 1, parapet: 0.6, windows: false })
  if (hall) flatBlock(b, rectRing(hall), 9, 11.6, { wall: PANEL, roof: DECK_PALE, storeys: 1, parapet: 0.5, windows: false })
  rooftopUnits(b, ring, frame, 9, 18, rand, raised)
  if (gym) rooftopUnits(b, rectRing(gym), gym, 13.4, 3, rand, [])
}

/** Community centre, church and other mapped non-residential buildings. */
export function civic(b: Builder, ring: Pt[], area: number, rand: () => number) {
  if (area < 80) {
    flatBlock(b, ring, 0, 3, { wall: SHED, roof: DECK, storeys: 1, parapet: 0, windows: false })
    return
  }
  const tall = area > 2500
  const height = tall ? 8.4 : 6.2
  const frame = orientedBox(ring)
  flatBlock(b, ring, 0, height, { wall: PRECAST, roof: DECK, storeys: tall ? 2 : 1, parapet: 0.6, windows: true })
  const raised = tall ? fitRect(ring, frame, 15, 10, [], [1, 0.3]) : undefined
  if (raised) flatBlock(b, rectRing(raised), height, height + 3.8, { wall: PANEL, roof: DECK_PALE, storeys: 1, parapet: 0.5, windows: false })
  rooftopUnits(b, ring, frame, height, Math.round(area / 420), rand, raised ? [raised] : [])
}

/** Hip or gable roof over a rectangle. hip = 0 is a gable, 1 a full hip. */
function pitchedRoof(b: Builder, box: Box, y: number, style: RoofStyle) {
  const top = y + box.halfW * style.pitch
  const ridge = Math.max(0, box.halfL - box.halfW * style.hip)
  const corner = (su: number, sv: number): P3 => {
    const p = boxPoint(box, su * box.halfL, sv * box.halfW)
    return [p[0], y, -p[1]]
  }
  const peak = (su: number): P3 => {
    const p = boxPoint(box, su * ridge, 0)
    return [p[0], top, -p[1]]
  }
  const up: P3 = [0, 1, 0]
  b.tri(corner(-1, 1), corner(1, 1), peak(1), style.roof, up)
  b.tri(corner(-1, 1), peak(1), peak(-1), style.roof, up)
  b.tri(corner(1, -1), corner(-1, -1), peak(-1), style.roof, up)
  b.tri(corner(1, -1), peak(-1), peak(1), style.roof, up)
  if (style.hip > 0.05) {
    b.tri(corner(1, 1), corner(1, -1), peak(1), style.roof, up)
    b.tri(corner(-1, -1), corner(-1, 1), peak(-1), style.roof, up)
    return
  }
  b.tri(corner(1, 1), corner(1, -1), peak(1), style.wall, [box.ax, 0, -box.ay])
  b.tri(corner(-1, -1), corner(-1, 1), peak(-1), style.wall, [-box.ax, 0, box.ay])
}

function houseStyle(rand: () => number): RoofStyle {
  return {
    wall: HOUSE_WALLS[Math.floor(rand() * HOUSE_WALLS.length)],
    roof: HOUSE_ROOFS[Math.floor(rand() * HOUSE_ROOFS.length)],
    pitch: 0.48 + rand() * 0.2,
    hip: rand() < 0.65 ? 0.75 + rand() * 0.25 : 0,
  }
}

/** Mapped house footprint: two storeys of wall under a pitched roof fitted to its bounding rectangle. */
export function house(b: Builder, ring: Pt[], rand: () => number) {
  const style = houseStyle(rand)
  const eave = 5.4 + rand() * 0.9
  ring.forEach((p, i) => b.wall(p, ring[(i + 1) % ring.length], 0, eave, style.wall, 0.7, 1))
  const box = orientedBox(ring)
  pitchedRoof(b, { ...box, halfL: box.halfL + 0.4, halfW: box.halfW + 0.4 }, eave, style)
}

/**
 * Generated garage-forward suburban house. `front` is the unit vector towards the street.
 * Returns the garage mouth so the caller can lay a driveway to the road, and a spot on the open front lawn.
 */
export function suburbanHouse(b: Builder, center: Pt, front: Pt, width: number, depth: number, rand: () => number) {
  const style = houseStyle(rand)
  const eave = 5.4 + rand() * 0.9
  const along: Pt = [-front[1], front[0]]
  const axis = width >= depth ? along : front
  const main: Box = { cx: center[0], cy: center[1], ax: axis[0], ay: axis[1], halfL: Math.max(width, depth) / 2, halfW: Math.min(width, depth) / 2 }
  const ring = rectRing(main)
  ring.forEach((p, i) => b.wall(p, ring[(i + 1) % 4], 0, eave, style.wall, 0.7, 1))
  pitchedRoof(b, { ...main, halfL: main.halfL + 0.4, halfW: main.halfW + 0.4 }, eave, style)

  const side = rand() < 0.5 ? 1 : -1
  const garageWidth = 5.6 + rand() * 0.6
  const garageDepth = 4.2 + rand() * 1.6
  const shift = side * (width / 2 - garageWidth / 2)
  const reach = depth / 2 + garageDepth / 2 - 0.4
  const garage: Box = {
    cx: center[0] + front[0] * reach + along[0] * shift,
    cy: center[1] + front[1] * reach + along[1] * shift,
    ax: front[0],
    ay: front[1],
    halfL: garageDepth / 2,
    halfW: garageWidth / 2,
  }
  const garageRing = rectRing(garage)
  garageRing.forEach((p, i) => b.wall(p, garageRing[(i + 1) % 4], 0, 2.9, style.wall, 0.7, 1))
  pitchedRoof(b, { ...garage, halfL: garage.halfL + 0.3, halfW: garage.halfW + 0.3 }, 2.9, { ...style, pitch: 0.4, hip: 1 })
  const mouth = boxPoint(garage, garage.halfL + 0.06, 0)
  b.wall(
    [mouth[0] - along[0] * 2.3, mouth[1] - along[1] * 2.3],
    [mouth[0] + along[0] * 2.3, mouth[1] + along[1] * 2.3],
    0.3,
    2.3,
    GARAGE_DOOR,
  )
  const lawn = boxPoint(garage, garage.halfL, -side * (width / 2))
  return { mouth, lawn, rings: [ring, garageRing] }
}

/** Stepped aluminium bleachers beside the track. */
export function bleachers(b: Builder, frame: Box) {
  const tread = (frame.halfW * 2) / 3
  for (let step = 0; step < 3; step++) {
    const c = boxPoint(frame, 0, -frame.halfW + tread * (step + 0.5))
    b.box({ ...frame, cx: c[0], cy: c[1], halfW: tread / 2 }, 0, 1.2 * (step + 1), UNIT, UNIT_TOP)
  }
}
