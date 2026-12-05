// Delegation tree cloud manager: top-down layout, build-out animation, mist wisps, escalation cloud.
// World units are meters; +Y is up; opts.center is the school at ground level.
import * as THREE from "three"
import type { DelegationState, NodeState } from "../contracts"
import { createCloud } from "../fx"
import type { ManagedCloud } from "./types"

type Rec = {
  managed: ManagedCloud
  node: NodeState
  target: THREE.Vector3
  /** Clock time when condensing started; null until the stagger and parent rules allow it */
  startedAt: number | null
  rainNow: number
  rainTarget: number
  load: number
  /** Appear factor last multiplied into object3D.scale; divided out before setLoad so a handle that scales itself keeps working */
  factor: number
  /** Wisp source: the parent cloud, or the struggling cloud for an escalation */
  parent?: Rec
  /** Escalation only: the domain it is approaching */
  struggler?: Rec
}

const ALTITUDE: Record<NodeState["role"], number> = {
  delegator: 170,
  domain: 155,
  subdomain: 145,
  worker: 135,
  escalation: 175,
}
const TAU = Math.PI * 2
const WISPS_PER_EDGE = 60
const MAX_WISPS = 3000
const ESCALATION_OFFSET = { x: 380, y: 175, z: -380 }

const smoothstep = (a: number) => a * a * (3 - 2 * a)

function hash(s: string) {
  return ([...s].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261) >>> 0) || 1
}

// Places every non-escalation cloud. Domains sit on a ring around the delegator; deeper levels fan
// outward from their parent's direction (away from the delegator). Orphans attach to the delegator.
function layoutTree(recs: Map<string, Rec>, center: THREE.Vector3) {
  const tree = [...recs.values()].filter((r) => r.node.role !== "escalation")
  const delegator = tree.find((r) => r.node.role === "delegator")
  const kids = new Map<string | null, Rec[]>()
  for (const r of tree) {
    if (r === delegator) continue
    const direct = r.node.parentId ? recs.get(r.node.parentId) : undefined
    const parent = direct && direct.node.role !== "escalation" ? direct : delegator
    r.parent = parent
    const key = parent?.node.id ?? null
    kids.set(key, [...(kids.get(key) ?? []), r])
  }
  if (delegator) {
    delegator.parent = undefined
    delegator.target.set(center.x, ALTITUDE.delegator, center.z)
  }

  const place = (key: string | null, origin: THREE.Vector3, dir: number | null): void => {
    const list = kids.get(key) ?? []
    const n = list.length
    list.forEach((kid, i) => {
      const role = kid.node.role
      const radius = role === "domain" ? 150 : role === "worker" ? 80 : 110
      const spread = role === "worker" ? 1.8 : 1.2
      const angle =
        dir === null
          ? -Math.PI / 2 + (i * TAU) / n
          : n === 1
            ? dir
            : dir - spread / 2 + (spread * i) / (n - 1)
      const jitter = ((hash(kid.node.id) % 1000) / 1000 - 0.5) * 10
      kid.target.set(
        origin.x + Math.cos(angle) * radius,
        ALTITUDE[role] + jitter,
        origin.z + Math.sin(angle) * radius,
      )
      place(kid.node.id, kid.target, Math.atan2(kid.target.z - center.z, kid.target.x - center.x))
    })
  }
  place(delegator?.node.id ?? null, delegator?.target ?? center, null)
}

export function createCloudManager(opts: { scene: THREE.Scene; center: THREE.Vector3 }) {
  const { center } = opts
  const recs = new Map<string, Rec>()
  let ordered: Rec[] = []
  let clock = 0
  const activeEdges: Rec[] = []

  // One Points object carries every wisp in the tree.
  const geometry = new THREE.BufferGeometry()
  const positions = new Float32Array(MAX_WISPS * 3)
  const alphas = new Float32Array(MAX_WISPS)
  const posAttr = new THREE.BufferAttribute(positions, 3)
  const alphaAttr = new THREE.BufferAttribute(alphas, 1)
  geometry.setAttribute("position", posAttr)
  geometry.setAttribute("alpha", alphaAttr)
  geometry.setDrawRange(0, 0)
  const along = Float32Array.from({ length: MAX_WISPS }, (_, i) => (i * 0.618034) % 1)
  const angle = Float32Array.from({ length: MAX_WISPS }, (_, i) => ((i * 0.754877) % 1) * TAU)
  const material = new THREE.ShaderMaterial({
    uniforms: { size: { value: 10 } },
    vertexShader: `
      attribute float alpha;
      uniform float size;
      varying float vAlpha;
      void main() {
        vAlpha = alpha;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * (300.0 / -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
        float a = 1.0 - smoothstep(0.0, 1.0, d);
        gl_FragColor = vec4(1.0, 1.0, 1.0, a * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  })
  const wisps = new THREE.Points(geometry, material)
  wisps.frustumCulled = false
  opts.scene.add(wisps)

  const sync = (state: DelegationState): void => {
    let added = false
    for (const id of state.nodeOrder) {
      const node = state.nodes[id]
      if (!node) continue
      const existing = recs.get(id)
      if (existing) {
        existing.node = node
        continue
      }
      added = true
      const handle = createCloud({ role: node.role, seed: hash(id) })
      handle.object3D.visible = false
      opts.scene.add(handle.object3D)
      recs.set(id, {
        managed: { id, role: node.role, handle, appear: 0, rain: 0 },
        node,
        target: center.clone(),
        startedAt: null,
        rainNow: 0,
        rainTarget: 0,
        load: 0,
        factor: 1,
      })
    }

    // An escalation event names two ids; whichever has role "escalation" is the cloud, the other is the struggler.
    for (const e of state.escalations) {
      const escId = recs.get(e.fromId)?.node.role === "escalation" ? e.fromId : e.toId
      const strugId = escId === e.fromId ? e.toId : e.fromId
      const esc = recs.get(escId)
      const struggler = recs.get(strugId)
      if (!esc || !struggler || esc.node.role !== "escalation" || esc.struggler) continue
      esc.struggler = struggler
      esc.parent = struggler
      esc.managed.handle.object3D.position.set(
        center.x + ESCALATION_OFFSET.x,
        center.y + ESCALATION_OFFSET.y,
        center.z + ESCALATION_OFFSET.z,
      )
    }

    if (added) {
      layoutTree(recs, center)
      ordered = [...recs.values()]
        .filter((r) => r.node.role !== "escalation")
        .sort((a, b) => a.node.order - b.node.order)
    }

    for (const rec of recs.values()) {
      const u = rec.node.usage
      const tokens = u.inputTokens + u.outputTokens + u.cacheWriteTokens + u.cacheReadTokens * 0.1
      const active = rec.node.status === "thinking" || rec.node.status === "coding"
      rec.load = Math.min(1, Math.sqrt(tokens / 2_000_000) * 1.6)
      rec.rainTarget = active ? Math.min(1, u.tokensPerSec / 120) : 0
      rec.managed.handle.setActive(active)
    }
  }

  const update = (dt: number, camera: THREE.Camera): void => {
    clock += dt

    // Build-out: condense in order, each after its parent is 60% formed and 0.35 s after the last start.
    let lastStart: number | null = null
    for (const rec of ordered) {
      const parentReady = !rec.parent || rec.parent.managed.appear >= 0.6
      const staggerReady = lastStart === null || clock - lastStart >= 0.35
      if (rec.startedAt === null && parentReady && staggerReady) rec.startedAt = clock
      if (rec.startedAt === null) continue
      lastStart = rec.startedAt
      rec.managed.appear = Math.min(1, rec.managed.appear + dt / 1.2)
    }

    // Escalation condenses once its struggling domain is known, then drifts in slowly toward it.
    for (const rec of recs.values()) {
      if (rec.node.role !== "escalation" || !rec.struggler) continue
      rec.managed.appear = Math.min(1, rec.managed.appear + dt / 1.2)
      const sp = rec.struggler.managed.handle.object3D.position
      const dx = sp.x - center.x
      const dz = sp.z - center.z
      const len = Math.hypot(dx, dz) || 1
      rec.target.set(sp.x + (dx / len) * 45, sp.y + 15, sp.z + (dz / len) * 45)
    }

    for (const rec of recs.values()) {
      const obj = rec.managed.handle.object3D
      const a = rec.managed.appear
      const escalation = rec.node.role === "escalation"
      obj.visible = a > 0.001
      const factor = Math.max(0.001, smoothstep(a))
      obj.scale.divideScalar(rec.factor)
      rec.managed.handle.setLoad(rec.load)
      obj.scale.multiplyScalar(factor)
      rec.factor = factor
      if (!escalation && rec.startedAt === null) obj.position.copy(rec.target)
      else obj.position.lerp(rec.target, 1 - Math.exp(-dt * (escalation ? 0.6 : 2)))
      rec.rainNow += (rec.rainTarget - rec.rainNow) * (1 - Math.exp(-dt * 2))
      rec.managed.rain = rec.rainNow
      rec.managed.handle.setRain(rec.rainNow)
      rec.managed.handle.update(dt, camera)
    }

    // Wisps: particles drift parent -> child along each edge whose two clouds both exist.
    activeEdges.length = 0
    for (const rec of recs.values()) {
      if (rec.parent && rec.parent.managed.appear > 0 && rec.managed.appear > 0) activeEdges.push(rec)
    }
    const count = Math.min(activeEdges.length * WISPS_PER_EDGE, MAX_WISPS)
    for (let i = 0; i < count; i++) {
      const child = activeEdges[Math.floor(i / WISPS_PER_EDGE)]
      const parent = child.parent
      if (!parent) continue
      along[i] = (along[i] + dt * 0.12) % 1
      const t = along[i]
      const reach = Math.min(1, child.managed.appear / 0.6)
      const pp = parent.managed.handle.object3D.position
      const cp = child.managed.handle.object3D.position
      const wobble = Math.sin(clock * 0.3 + angle[i] * 3) * 4
      positions[i * 3] = pp.x + (cp.x - pp.x) * t + Math.cos(angle[i]) * wobble
      positions[i * 3 + 1] = pp.y + (cp.y - pp.y) * t - Math.sin(Math.PI * t) * 8
      positions[i * 3 + 2] = pp.z + (cp.z - pp.z) * t + Math.sin(angle[i]) * wobble
      alphas[i] = t <= reach ? 0.6 * Math.sin(Math.PI * t) : 0
    }
    geometry.setDrawRange(0, count)
    posAttr.needsUpdate = true
    alphaAttr.needsUpdate = true
  }

  return {
    sync,
    update,
    clouds: (): ManagedCloud[] =>
      [...recs.values()].filter((r) => r.managed.appear > 0.05).map((r) => r.managed),
    get: (id: string): ManagedCloud | undefined => recs.get(id)?.managed,
    dispose(): void {
      for (const rec of recs.values()) {
        opts.scene.remove(rec.managed.handle.object3D)
        rec.managed.handle.dispose()
      }
      recs.clear()
      opts.scene.remove(wisps)
      geometry.dispose()
      material.dispose()
    },
  }
}
