import type { Role } from "../contracts"

export type LayoutNode = { id: string; parentId: string | null; role: Role }

export type LayoutPos = { x: number; y: number; z: number }

const ROOT_ALTITUDE = 185

const ROOT_ANGLE = -Math.PI / 2 + 0.3

const FULL_CIRCLE = Math.PI * 2

const ALTITUDE: Partial<Record<Role, number>> = { delegator: 185, domain: 170, subdomain: 160, worker: 150 }

export function layoutTree(nodes: LayoutNode[]): Record<string, LayoutPos> {
  const positions: Record<string, LayoutPos> = {}
  nodes
    .filter((node) => node.role === "escalation")
    .forEach((node, index) => {
      positions[node.id] = { x: 520, y: 190, z: -100 * (index + 1) }
    })

  const tree = nodes.filter((node) => node.role !== "escalation")
  const ids = new Set(tree.map((node) => node.id))
  const roots = tree.filter((node) => node.parentId === null || !ids.has(node.parentId))
  const root = roots[0]

  if (!root) return positions

  // Extra roots hang off the first root so they share its wedge.
  const parentOf = (node: LayoutNode) => (roots.includes(node) ? root.id : node.parentId)
  const childrenOf = (id: string) => tree.filter((node) => node !== root && parentOf(node) === id)

  const leavesOf = (id: string): number => {
    const kids = childrenOf(id)

    if (kids.length === 0) return 1

    return kids.reduce((sum, kid) => sum + leavesOf(kid.id), 0)
  }

  const spread = (parentId: string, depth: number, start: number, span: number): void => {
    const kids = childrenOf(parentId)
    const total = kids.reduce((sum, kid) => sum + leavesOf(kid.id), 0)
    kids.reduce((cursor, kid) => {
      const wedge = (span * leavesOf(kid.id)) / total
      place(kid, depth, cursor + wedge / 2, wedge)

      return cursor + wedge
    }, start)
  }

  const place = (node: LayoutNode, depth: number, angle: number, span: number): void => {
    const jitter = hashJitter(node.id)
    const radius = ringRadius(depth) + jitter.radial * 9
    positions[node.id] = {
      x: radius * Math.cos(angle),
      y: (ALTITUDE[node.role] ?? 155) + jitter.vertical * 6,
      z: radius * Math.sin(angle),
    }
    spread(node.id, depth + 1, angle - span / 2, span)
  }

  positions[root.id] = { x: 0, y: ROOT_ALTITUDE, z: 0 }
  spread(root.id, 1, ROOT_ANGLE, FULL_CIRCLE)

  return positions
}

function ringRadius(depth: number): number {
  if (depth <= 1) return 135

  if (depth === 2) return 230

  return 230 + 90 * (depth - 2)
}

// FNV-1a over the id; a second mix gives an independent value for altitude.
function hashJitter(id: string) {
  const hash = [...id].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 0x01000193), 0x811c9dc5) >>> 0
  const mixed = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d) >>> 0

  return { radial: unit(hash & 0xffff), vertical: unit(mixed & 0xffff) }
}

const unit = (bits: number) => (bits / 0xffff) * 2 - 1
