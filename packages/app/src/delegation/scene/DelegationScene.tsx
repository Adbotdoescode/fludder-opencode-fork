import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three"
import type { CloudHandle, Role } from "../contracts"
import { createCloud, createFloodWater } from "./fx-source"
import { buildCity } from "./city"
import { createRain } from "./rain"
import { createWisps } from "./wisps"
import type { WispLink } from "./wisps"
import { createCameraRig } from "./camera-rig"
import { layoutTree } from "./layout"
import { HoverCard } from "./HoverCard"
import { cameraMode, setCameraMode } from "./camera-mode"
import { useDelegation } from "./source"
import type { SceneState } from "./types"

type Vis = {
  handle: CloudHandle
  pos: Vector3
  target: Vector3
  scale: number
  appear: number
  wisp: number
  startAt: number
  link: WispLink | null
  rain: number
}

const ROLE_SCALE: Record<Role, number> = {
  delegator: 1.4,
  domain: 1.15,
  subdomain: 1.0,
  worker: 0.85,
  escalation: 1.25,
}

const FULL_TOKENS: Record<Role, number> = {
  delegator: 200000,
  domain: 300000,
  subdomain: 200000,
  worker: 200000,
  escalation: 150000,
}

// tokens/sec at which a cloud rains at full intensity; live runs are far slower than the demo, so a floor keeps them drizzling
const FULL_RATE: Record<Role, number> = {
  delegator: 5000,
  domain: 5000,
  subdomain: 3000,
  worker: 2000,
  escalation: 3000,
}

export function DelegationScene() {
  const state: SceneState = useDelegation()
  const [card, setCard] = createSignal<{ id: string; x: number; y: number; pinned: boolean } | null>(null)
  let container!: HTMLDivElement

  onMount(() => {
    const renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    const canvas = renderer.domElement
    canvas.style.display = "block"
    canvas.style.width = "100%"
    canvas.style.height = "100%"
    container.prepend(canvas)

    function resize() {
      const w = container.clientWidth
      const h = container.clientHeight
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    const scene = new Scene()
    const DAY_SKY = new Color("#bcdcf2")
    const STORM_SKY = new Color("#3f454d")
    const skyColor = DAY_SKY.clone()
    scene.background = skyColor
    const fog = new Fog(DAY_SKY.clone(), 1500, 4200)
    scene.fog = fog

    const camera = new PerspectiveCamera(45, 1, 5, 8000)
    resize()

    const hemi = new HemisphereLight("#e6f2ff", "#b5c29a", 1.3)
    const sun = new DirectionalLight("#fff3df", 2.2)
    sun.position.set(400, 700, 250)
    scene.add(hemi, sun)

    const city = buildCity()
    scene.add(city.object3D)
    const flood = createFloodWater({ bounds: city.bounds })
    scene.add(flood.object3D)
    flood.setLevel(0)

    const rain = createRain(4000)
    const wisps = createWisps(64)
    scene.add(rain.object3D, wisps.object3D)

    const rig = createCameraRig(camera, canvas)
    createEffect(() => rig.setMode(cameraMode()))

    const vis = new Map<string, Vis>()
    const emitters: { x: number; y: number; z: number; radius: number; intensity: number }[] = []
    const tmpVec = new Vector3()
    const tmpDir = new Vector3()
    const tmpProject = new Vector3()
    const tmpA = new Vector3()
    const tmpB = new Vector3()
    const tmpHit = new Vector3()
    const hitPoint = new Vector3()
    const velocity = new Vector3()
    const raycaster = new Raycaster()
    const raycaster2 = new Raycaster()
    const sphere = new Sphere()
    const ndc = new Vector2()
    const prevNdc = new Vector2()
    const down = { x: 0, y: 0 }

    let now = 0
    let lastStartAt = 0
    let shownLevel = 0
    let gloom = 0
    let lastRipple = -1
    let raf = 0
    let lastTime = performance.now()
    let paused = false
    let hoverId: string | null = null
    let hoverSince = 0
    let prevMoveAt = 0

    function pushLinks() {
      const links: WispLink[] = []
      vis.forEach((v) => {
        if (v.link) links.push(v.link)
      })
      wisps.setLinks(links)
    }

    function sync() {
      vis.forEach((v, id) => {
        if (state.nodes[id]) return
        scene.remove(v.handle.object3D)
        v.handle.dispose()
        vis.delete(id)
        lastStartAt = 0
      })
      if (state.order.length === vis.size) return
      const fresh: Vis[] = []
      state.order.forEach((id, index) => {
        const node = state.nodes[id]
        if (!node || vis.has(id)) return
        const handle = createCloud({ role: node.role, seed: index + 1 })
        handle.object3D.scale.setScalar(0.001)
        scene.add(handle.object3D)
        const startAt = Math.max(now, lastStartAt + 0.25)
        lastStartAt = startAt
        const created: Vis = {
          handle,
          pos: new Vector3(),
          target: new Vector3(),
          scale: ROLE_SCALE[node.role],
          appear: 0,
          wisp: 0,
          startAt,
          link: null,
          rain: 0,
        }
        vis.set(id, created)
        fresh.push(created)
      })

      const layout = layoutTree(
        state.order.flatMap((id) => {
          const n = state.nodes[id]
          return n ? [{ id, parentId: n.parentId, role: n.role }] : []
        }),
      )
      vis.forEach((v, id) => {
        const p = layout[id]
        if (p) v.target.set(p.x, p.y, p.z)
      })
      fresh.forEach((v) => v.pos.copy(v.target))

      vis.forEach((v, id) => {
        const n = state.nodes[id]
        v.link = null
        if (!n || n.role === "escalation" || !n.parentId) return
        const parent = vis.get(n.parentId)
        if (!parent) return
        v.link = { from: parent.pos, to: v.pos, progress: 0 }
      })
      pushLinks()
    }

    function easeOutBack(t: number) {
      return 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2
    }

    const onHit = (x: number, y: number, z: number) => {
      if (shownLevel <= 0.05 || now - lastRipple < 0.05) return
      lastRipple = now
      flood.addRipple(tmpVec.set(x, y, z))
    }

    function frame() {
      raf = requestAnimationFrame(frame)
      const t = performance.now()
      const dt = Math.min(0.05, (t - lastTime) / 1000)
      lastTime = t
      now += dt

      sync()

      vis.forEach((v, id) => {
        const n = state.nodes[id]
        if (!n) return
        const obj = v.handle.object3D

        if (n.role === "escalation") {
          // The escalation that summoned this cloud names the struggling node; later ones are it reporting back.
          const esc = state.escalations.find((e) => e.toId === id) ?? state.escalations.find((e) => e.fromId === id)
          const otherId = esc ? (esc.toId === id ? esc.fromId : esc.toId) : null
          const other = otherId ? vis.get(otherId) : undefined
          if (other) {
            tmpDir.set(other.target.x, 0, other.target.z)
            if (tmpDir.lengthSq() < 1e-6) tmpDir.set(1, 0, 0)
            tmpDir.normalize()
            v.target.set(other.target.x + tmpDir.x * 90, other.target.y + 25, other.target.z + tmpDir.z * 90)
            if (!v.link) {
              v.link = { from: v.pos, to: other.pos, progress: 0 }
              pushLinks()
            }
            v.appear = Math.min(1, v.appear + dt / 0.9)
            v.link.progress = v.appear
          }
        } else {
          const parent = n.parentId ? vis.get(n.parentId) : undefined
          if (now >= v.startAt) {
            if (!parent) {
              v.appear = Math.min(1, v.appear + dt / 0.9)
            } else if (parent.appear >= 0.8) {
              v.wisp = Math.min(1, v.wisp + dt / 0.6)
              if (v.wisp >= 1) v.appear = Math.min(1, v.appear + dt / 0.9)
            }
          }
          if (v.link) v.link.progress = v.wisp
        }

        v.pos.lerp(v.target, 1 - Math.exp(-dt * 2))
        obj.position.copy(v.pos)
        obj.scale.setScalar(Math.max(0.001, v.scale * easeOutBack(v.appear)))
        obj.visible = v.appear > 0.001

        const tokens = n.inputTokens + n.outputTokens + n.cacheWriteTokens + 0.25 * n.cacheReadTokens
        v.handle.setLoad(Math.min(1, tokens / FULL_TOKENS[n.role]))
        const active = n.status === "thinking" || n.status === "coding"
        v.rain = active && n.tokensPerSec > 0 ? Math.min(1, 0.2 + (0.8 * n.tokensPerSec) / FULL_RATE[n.role]) : 0
        v.handle.setRain(v.rain)
        v.handle.setActive(active)
        v.handle.update(dt, camera)
      })

      emitters.length = 0
      vis.forEach((v) => {
        const obj = v.handle.object3D
        if (!obj.visible || v.rain <= 0.02) return
        const s = obj.scale.x
        emitters.push({
          x: v.pos.x,
          y: v.pos.y + v.handle.baseHeight * s,
          z: v.pos.z,
          radius: v.handle.radius * s,
          intensity: v.rain * v.appear,
        })
      })
      rain.setEmitters(emitters)
      rain.update(dt, Math.max(0, shownLevel), onHit)

      const ratio = state.water ? state.water.totalMl / Math.max(1, state.water.weeklyBudgetMl) : 0
      const level = Math.min(ratio, 1.5) * 7 * 1.3
      const k = 1 - Math.exp(-dt * 1.5)
      shownLevel += (level - shownLevel) * k
      gloom += (Math.min(1, ratio) - gloom) * k
      flood.setLevel(shownLevel)
      flood.setGloom(gloom)
      wisps.setGloom(gloom)
      skyColor.copy(DAY_SKY).lerp(STORM_SKY, gloom)
      fog.color.copy(skyColor)
      fog.near = 1500 - 800 * gloom
      fog.far = 4200 - 2000 * gloom
      hemi.intensity = 1.3 - 0.85 * gloom
      sun.intensity = 2.2 - 1.8 * gloom
      flood.update(dt)
      wisps.update(dt)

      rig.update(dt)

      const current = card()
      if (!current?.pinned) {
        if (hoverId && performance.now() - hoverSince > 250) {
          if (current?.id !== hoverId) setCard({ id: hoverId, x: 0, y: 0, pinned: false })
        } else if (!hoverId && current) {
          setCard(null)
        }
      }
      const c = card()
      const cv = c ? vis.get(c.id) : undefined
      if (c && cv) {
        tmpProject.copy(cv.pos)
        tmpProject.y += cv.handle.radius * cv.handle.object3D.scale.x * 0.6
        tmpProject.project(camera)
        const x = ((tmpProject.x + 1) / 2) * container.clientWidth
        const y = ((1 - tmpProject.y) / 2) * container.clientHeight
        if (tmpProject.z > 1 && !c.pinned) {
          setCard(null)
        } else if (Math.abs(x - c.x) > 0.5 || Math.abs(y - c.y) > 0.5) {
          setCard({ ...c, x, y })
        }
      }

      renderer.render(scene, camera)
    }

    function pickCloud(clientX: number, clientY: number) {
      toNdc(clientX, clientY, ndc)
      raycaster.setFromCamera(ndc, camera)
      let best: { id: string; v: Vis; distance: number } | null = null
      for (const [id, v] of vis) {
        const obj = v.handle.object3D
        if (!obj.visible || v.appear <= 0.5) continue
        sphere.set(v.pos, v.handle.radius * obj.scale.x)
        if (!raycaster.ray.intersectSphere(sphere, tmpHit)) continue
        const distance = raycaster.ray.origin.distanceTo(tmpHit)
        if (!best || distance < best.distance) best = { id, v, distance }
      }
      if (!best) return null
      sphere.set(best.v.pos, best.v.handle.radius * best.v.handle.object3D.scale.x)
      raycaster.ray.intersectSphere(sphere, hitPoint)
      return { id: best.id, point: hitPoint, distance: best.distance }
    }

    function toNdc(clientX: number, clientY: number, out: Vector2) {
      const rect = canvas.getBoundingClientRect()
      return out.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    }

    function onPointerDown(event: PointerEvent) {
      down.x = event.clientX
      down.y = event.clientY
    }

    function onPointerMove(event: PointerEvent) {
      const at = performance.now()
      if (rig.isDragging()) {
        hoverId = null
        toNdc(event.clientX, event.clientY, prevNdc)
        prevMoveAt = at
        return
      }
      const hit = pickCloud(event.clientX, event.clientY)
      if (hit && prevMoveAt > 0) {
        const hv = vis.get(hit.id)
        raycaster2.setFromCamera(prevNdc, camera)
        const elapsed = Math.max(1 / 120, (at - prevMoveAt) / 1000)
        const a = raycaster.ray.at(hit.distance, tmpA)
        const b = raycaster2.ray.at(hit.distance, tmpB)
        velocity.subVectors(a, b).divideScalar(elapsed)
        hv?.handle.disturb(hit.point, velocity)
      }
      toNdc(event.clientX, event.clientY, prevNdc)
      prevMoveAt = at

      const hitId = hit ? hit.id : null
      if (hitId !== hoverId) {
        hoverId = hitId
        hoverSince = at
      }
      canvas.style.cursor = hit ? "pointer" : "default"
    }

    function onPointerUp(event: PointerEvent) {
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5 || rig.isDragging()) return
      const hit = pickCloud(event.clientX, event.clientY)
      if (hit) {
        const c = card()
        if (c?.pinned && c.id === hit.id) setCard(null)
        else setCard({ id: hit.id, x: c?.x ?? 0, y: c?.y ?? 0, pinned: true })
        return
      }
      setCard(null)
      setCameraMode(cameraMode() === "top" ? "street" : "top")
    }

    function start() {
      lastTime = performance.now()
      raf = requestAnimationFrame(frame)
    }

    function onVisibility() {
      if (document.hidden) {
        cancelAnimationFrame(raf)
        paused = true
        return
      }
      if (!paused) return
      paused = false
      start()
    }

    canvas.addEventListener("pointerdown", onPointerDown)
    canvas.addEventListener("pointermove", onPointerMove)
    canvas.addEventListener("pointerup", onPointerUp)
    document.addEventListener("visibilitychange", onVisibility)
    start()

    onCleanup(() => {
      cancelAnimationFrame(raf)
      canvas.removeEventListener("pointerdown", onPointerDown)
      canvas.removeEventListener("pointermove", onPointerMove)
      canvas.removeEventListener("pointerup", onPointerUp)
      document.removeEventListener("visibilitychange", onVisibility)
      resizeObserver.disconnect()
      vis.forEach((v) => v.handle.dispose())
      flood.dispose()
      rain.dispose()
      wisps.dispose()
      city.dispose()
      rig.dispose()
      renderer.dispose()
      canvas.remove()
    })
  })

  return (
    <div ref={container} style={{ position: "fixed", inset: "0", overflow: "hidden", "z-index": 0, transform: "translateZ(0)", "will-change": "transform", isolation: "isolate" }}>
      <Show when={card() && state.nodes[card()!.id] ? card() : null}>
        {(c) => (
          <HoverCard
            node={state.nodes[c().id]}
            x={c().x}
            y={c().y}
            pinned={c().pinned}
            onClose={() => setCard(null)}
          />
        )}
      </Show>
    </div>
  )
}
