// 2D footprint helpers and a flat-shaded triangle soup builder for the city.
// Map space is (east, north) in metres; world space is (east, up, -north).
import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from "three"
import type { Color } from "three"

export type Pt = [number, number]
export type P3 = [number, number, number]
export type Box = { cx: number; cy: number; ax: number; ay: number; halfL: number; halfW: number }

export function mulberry32(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function signedArea(ring: Pt[]) {
  return ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length]
    return sum + p[0] * q[1] - q[0] * p[1]
  }, 0) / 2
}

/** Open, de-duplicated, counter-clockwise copy of a ring. */
export function ccw(ring: Pt[]) {
  const open = ring.filter((p, i) => {
    const q = ring[(i + 1) % ring.length]
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05
  })
  return signedArea(open) < 0 ? open.reverse() : open
}

export function inside(point: Pt, ring: Pt[]) {
  const x = point[0]
  const y = point[1]
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

export function centroid(ring: Pt[]): Pt {
  return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length]
}

export function distToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t)
}

// Mitre of two unit normals, capped so sharp corners do not spike.
function mitre(n1: Pt, n2: Pt): Pt {
  const k = 1 / Math.max(0.4, 1 + n1[0] * n2[0] + n1[1] * n2[1])
  return [(n1[0] + n2[0]) * k, (n1[1] + n2[1]) * k]
}

function unit(a: Pt, b: Pt): Pt {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
}

/** Grow (d > 0) or shrink (d < 0) a counter-clockwise ring. */
export function offsetRing(ring: Pt[], d: number): Pt[] {
  return ring.map((p, i) => {
    const u1 = unit(ring[(i + ring.length - 1) % ring.length], p)
    const u2 = unit(p, ring[(i + 1) % ring.length])
    const m = mitre([u1[1], -u1[0]], [u2[1], -u2[0]])
    return [p[0] + m[0] * d, p[1] + m[1] * d]
  })
}

/** Offset an open polyline; d > 0 moves it to the left of the travel direction. */
export function offsetLine(run: Pt[], d: number): Pt[] {
  return run.map((p, i) => {
    const u1 = unit(run[Math.max(0, i - 1)], run[Math.max(1, i)])
    const u2 = unit(run[Math.min(run.length - 2, i)], run[Math.min(run.length - 1, i + 1)])
    const m = mitre([-u1[1], u1[0]], [-u2[1], u2[0]])
    return [p[0] + m[0] * d, p[1] + m[1] * d]
  })
}

/** Minimum-area bounding rectangle aligned to one of the ring's edges. `a` is the long axis. */
export function orientedBox(ring: Pt[]): Box {
  let best = { area: Infinity, ux: 1, uy: 0, minU: 0, maxU: 0, minV: 0, maxV: 0 }
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]
    const len = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (len < 0.5) return
    const ux = (q[0] - p[0]) / len
    const uy = (q[1] - p[1]) / len
    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const r of ring) {
      const u = r[0] * ux + r[1] * uy
      const v = -r[0] * uy + r[1] * ux
      minU = Math.min(minU, u)
      maxU = Math.max(maxU, u)
      minV = Math.min(minV, v)
      maxV = Math.max(maxV, v)
    }
    const area = (maxU - minU) * (maxV - minV)
    if (area < best.area) best = { area, ux, uy, minU, maxU, minV, maxV }
  })
  const midU = (best.minU + best.maxU) / 2
  const midV = (best.minV + best.maxV) / 2
  const cx = midU * best.ux - midV * best.uy
  const cy = midU * best.uy + midV * best.ux
  const lenU = (best.maxU - best.minU) / 2
  const lenV = (best.maxV - best.minV) / 2
  if (lenU >= lenV) return { cx, cy, ax: best.ux, ay: best.uy, halfL: lenU, halfW: lenV }
  return { cx, cy, ax: -best.uy, ay: best.ux, halfL: lenV, halfW: lenU }
}

/** Point in a box's local frame: u along the long axis, v across it. */
export function boxPoint(box: Box, u: number, v: number): Pt {
  return [box.cx + box.ax * u - box.ay * v, box.cy + box.ay * u + box.ax * v]
}

export function rectRing(box: Box): Pt[] {
  return [boxPoint(box, -box.halfL, -box.halfW), boxPoint(box, box.halfL, -box.halfW), boxPoint(box, box.halfL, box.halfW), boxPoint(box, -box.halfL, box.halfW)]
}

export type Builder = ReturnType<typeof createBuilder>

/** Accumulates flat-shaded, vertex-coloured triangles. `alpha` adds a fourth colour component. */
export function createBuilder(alpha = false) {
  const position: number[] = []
  const normal: number[] = []
  const color: number[] = []

  function push(a: P3, b: P3, c: P3, col: Color, sa: number, sb: number, sc: number, opacity: P3) {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) return
    position.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
    normal.push(nx / len, ny / len, nz / len, nx / len, ny / len, nz / len, nx / len, ny / len, nz / len)
    if (alpha) {
      color.push(col.r * sa, col.g * sa, col.b * sa, opacity[0], col.r * sb, col.g * sb, col.b * sb, opacity[1], col.r * sc, col.g * sc, col.b * sc, opacity[2])
      return
    }
    color.push(col.r * sa, col.g * sa, col.b * sa, col.r * sb, col.g * sb, col.b * sb, col.r * sc, col.g * sc, col.b * sc)
  }

  const OPAQUE: P3 = [1, 1, 1]
  const world = (p: Pt, y: number): P3 => [p[0], y, -p[1]]

  const builder = {
    /** Triangle wound so its normal has a positive component along `facing`. */
    tri(a: P3, b: P3, c: P3, col: Color, facing: P3, shade: P3 = OPAQUE, opacity: P3 = OPAQUE) {
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1])
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      if (nx * facing[0] + ny * facing[1] + nz * facing[2] >= 0) push(a, b, c, col, shade[0], shade[1], shade[2], opacity)
      else push(a, c, b, col, shade[0], shade[2], shade[1], [opacity[0], opacity[2], opacity[1]])
    },
    /** Up-facing triangle in map space at height y. */
    flat(a: Pt, b: Pt, c: Pt, y: number, col: Color) {
      builder.tri(world(a, y), world(b, y), world(c, y), col, [0, 1, 0])
    },
    flatQuad(a: Pt, b: Pt, c: Pt, d: Pt, y: number, col: Color) {
      builder.flat(a, b, c, y, col)
      builder.flat(a, c, d, y, col)
    },
    /** Filled polygon in map space. */
    polygon(ring: Pt[], y: number, col: Color) {
      const faces = ShapeUtils.triangulateShape(ring.map((p) => new Vector2(p[0], p[1])), [])
      for (const face of faces) builder.flat(ring[face[0]], ring[face[1]], ring[face[2]], y, col)
    },
    /** Vertical quad from a to b; faces outward when a to b follows a counter-clockwise ring. */
    wall(a: Pt, b: Pt, y0: number, y1: number, col: Color, shade0 = 1, shade1 = 1) {
      const facing: P3 = [b[1] - a[1], 0, b[0] - a[0]]
      builder.tri(world(a, y0), world(b, y0), world(b, y1), col, facing, [shade0, shade0, shade1])
      builder.tri(world(a, y0), world(b, y1), world(a, y1), col, facing, [shade0, shade1, shade1])
    },
    /** Band between two polylines with matching point counts. */
    ribbon(left: Pt[], right: Pt[], y: number, col: Color) {
      for (let i = 1; i < left.length; i++) builder.flatQuad(left[i - 1], right[i - 1], right[i], left[i], y, col)
    },
    /** Straight painted line. */
    line(a: Pt, b: Pt, width: number, y: number, col: Color) {
      const u = unit(a, b)
      const ox = (-u[1] * width) / 2
      const oy = (u[0] * width) / 2
      builder.flatQuad([a[0] + ox, a[1] + oy], [a[0] - ox, a[1] - oy], [b[0] - ox, b[1] - oy], [b[0] + ox, b[1] + oy], y, col)
    },
    /** Soft quad on the ground fading from `opacity` at a to b towards zero at the outer edge. */
    fade(a: Pt, b: Pt, outerA: Pt, outerB: Pt, y: number, col: Color, opacity: number) {
      builder.tri(world(a, y), world(b, y), world(outerB, y), col, [0, 1, 0], OPAQUE, [opacity, opacity, 0])
      builder.tri(world(a, y), world(outerB, y), world(outerA, y), col, [0, 1, 0], OPAQUE, [opacity, 0, 0])
    },
    /** Box aligned to a frame, with a lighter top than its sides. */
    box(frame: Box, y0: number, y1: number, side: Color, top: Color) {
      const ring = rectRing(frame)
      ring.forEach((p, i) => builder.wall(p, ring[(i + 1) % 4], y0, y1, side, 0.8, 1))
      builder.flatQuad(ring[0], ring[1], ring[2], ring[3], y1, top)
    },
    get triangles() {
      return position.length / 9
    },
    /** uvScale: metres per texture repeat. Walls use height for v so the grain does not smear. */
    build(uvScale: number) {
      const uv = new Float32Array((position.length / 3) * 2)
      for (let i = 0; i < position.length / 3; i++) {
        const up = Math.abs(normal[i * 3 + 1]) > 0.5
        uv[i * 2] = (position[i * 3] + (up ? 0 : position[i * 3 + 2])) / uvScale
        uv[i * 2 + 1] = (up ? position[i * 3 + 2] : position[i * 3 + 1]) / uvScale
      }
      return new BufferGeometry()
        .setAttribute("position", new Float32BufferAttribute(position, 3))
        .setAttribute("normal", new Float32BufferAttribute(normal, 3))
        .setAttribute("color", new Float32BufferAttribute(color, alpha ? 4 : 3))
        .setAttribute("uv", new Float32BufferAttribute(uv, 2))
    },
  }
  return builder
}

function lattice(x: number, y: number) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

/** Smooth value noise in 0..1. `period` wraps the lattice so the result tiles. */
export function noise2(x: number, y: number, period = 0) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const wrap = (n: number) => (period > 0 ? ((n % period) + period) % period : n)
  const a = lattice(wrap(xi), wrap(yi))
  const b = lattice(wrap(xi + 1), wrap(yi))
  const c = lattice(wrap(xi), wrap(yi + 1))
  const d = lattice(wrap(xi + 1), wrap(yi + 1))
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
