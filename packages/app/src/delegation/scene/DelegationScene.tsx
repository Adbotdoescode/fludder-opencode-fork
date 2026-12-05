import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFSoftShadowMap,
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
import { buildGlbCity, CITY_SCALE } from "./glb-city"
import { PMREMGenerator } from "three"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { createRain } from "./rain"
import { createWisps } from "./wisps"
import { createBranches } from "./branches"
import type { Branch } from "./branches"
import { createCloudShadows } from "./cloud-shadows"
import { createLabels } from "./labels"
import { createPost } from "./post"
import { createSky } from "./sky"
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
  link: Branch | null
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

// Same azimuth as the clouds' baked lighting, a little lower so buildings and trees throw readable shadows.
const SUN = new Vector3(0.604, 0.643, 0.47).normalize()

const SUN_FLAT = new Vector2(SUN.x, SUN.z).normalize()

// Cloud shadows land a little under half the cloud's height down-sun: far enough to show from above, close enough to pair up.
const SHADOW_DROP = 0.45

export function DelegationScene() {
  const state: SceneState = useDelegation()
  const [card, setCard] = createSignal<{ id: string; x: number; y: number; pinned: boolean } | null>(null)
  let container!: HTMLDivElement
  let canvas!: HTMLCanvasElement
  let labelLayer!: HTMLDivElement

  onMount(() => {
    // MSAA happens in the post pipeline's render target, so the default framebuffer needs none
    const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    // the city never moves, so its shadow map is rendered once
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFSoftShadowMap
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = true
    const post = createPost(renderer)

    const scene = new Scene()
    const DAY_SKY = new Color("#9dc1e4")
    const STORM_SKY = new Color("#474d55")
    const DAY_ZENITH = new Color("#3a76bd")
    const STORM_ZENITH = new Color("#2b3037")
    const skyColor = DAY_SKY.clone()
    scene.background = skyColor
    const fog = new Fog(DAY_SKY.clone(), 900, 2100)
    scene.fog = fog
    const sky = createSky()
    scene.add(sky.object3D)

    const camera = new PerspectiveCamera(45, 1, 10, 8000)
    const view = { width: 1, height: 1 }

    const hemi = new HemisphereLight("#d9e8ff", "#6c7758", 1.05)
    const sun = new DirectionalLight("#fff4e6", 2.8)
    sun.position.copy(SUN).multiplyScalar(1300)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    sun.shadow.camera.left = -660
    sun.shadow.camera.right = 660
    sun.shadow.camera.top = 480
    sun.shadow.camera.bottom = -480
    sun.shadow.camera.near = 100
    sun.shadow.camera.far = 2600
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.bias = -0.0003
    sun.shadow.normalBias = 0.35
    scene.add(hemi, sun, sun.target)
    // soft studio reflections so glass, metal and car paint read as real materials (one-off, cheap)
    const pmrem = new PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environmentIntensity = 0.45
    pmrem.dispose()

    const city = buildGlbCity()
    scene.add(city.object3D)
    // the model loads async; re-render the one-shot shadow map once it lands
    city.ready.then(() => (renderer.shadowMap.needsUpdate = true))
    const flood = createFloodWater({ bounds: city.bounds })
    scene.add(flood.object3D)
    flood.setLevel(0)

    const rain = createRain(4000)
    const wisps = createWisps(64)
    const branches = createBranches(64)
    const shadows = createCloudShadows(64)
    scene.add(rain.object3D, wisps.object3D, branches.object3D, shadows.object3D)
    const labels = createLabels(labelLayer)

    function resize() {
      view.width = Math.max(1, container.clientWidth)
      view.height = Math.max(1, container.clientHeight)
      renderer.setSize(view.width, view.height, false)
      const ratio = renderer.getPixelRatio()
      post.setSize(view.width * ratio, view.height * ratio)
      branches.setSize(view.width * ratio, view.height * ratio, ratio)
      camera.aspect = view.width / view.height
      camera.updateProjectionMatrix()
    }

    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    const rig = createCameraRig(camera, canvas)
    createEffect(() => rig.setMode(cameraMode()))

    const vis = new Map<string, Vis>()
    const links: Branch[] = []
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
    let startBlur = 1
    let tilt = 1
    let lastRipple = -1
    let raf = 0
    let lastTime = performance.now()
    let paused = false
    let hoverId: string | null = null
    let hoverSince = 0
    let prevMoveAt = 0

    function pushLinks() {
      links.length = 0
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
        labels.remove(id)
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
        v.link = { from: parent.pos, to: v.pos, progress: v.wisp, alert: false }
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

      // camera first, so clouds, labels and the hover card all project with this frame's view
      rig.update(dt)
      camera.updateMatrixWorld()
      sync()

      const surface = Math.max(0.6, shownLevel + 0.15)
      const pxPerUnit = (view.height / 2) * camera.projectionMatrix.elements[5]
      // clouds are wide and flat: from above the tag clears the full radius, side-on only the shallow base
      const tagDrop = 0.2 + 0.42 * Math.abs(camera.getWorldDirection(tmpDir).y)
      shadows.begin()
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
              v.link = { from: v.pos, to: other.pos, progress: 0, alert: true }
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
        const load = Math.min(1, tokens / FULL_TOKENS[n.role])
        v.handle.setLoad(load)
        const active = n.status === "thinking" || n.status === "coding"
        v.rain = active && n.tokensPerSec > 0 ? Math.min(1, 0.2 + (0.8 * n.tokensPerSec) / FULL_RATE[n.role]) : 0
        v.handle.setRain(v.rain)
        v.handle.setActive(active)
        v.handle.update(dt, camera)

        const radius = v.handle.radius * obj.scale.x

        if (obj.visible) {
          const drop = Math.max(0, v.pos.y - surface) * SHADOW_DROP
          shadows.add(v.pos.x - SUN_FLAT.x * drop, surface, v.pos.z - SUN_FLAT.y * drop, radius * 1.2, v.appear * (0.4 + 0.3 * load))
        }

        // name tag just under the cloud on screen
        labels.set(id, n)
        tmpProject.copy(v.pos).applyMatrix4(camera.matrixWorldInverse)
        const depth = -tmpProject.z

        if (v.appear < 0.5 || depth < camera.near) {
          labels.hide(id)

          return
        }

        tmpProject.applyMatrix4(camera.projectionMatrix)
        labels.place(
          id,
          ((tmpProject.x + 1) / 2) * view.width,
          ((1 - tmpProject.y) / 2) * view.height + Math.min(96, (radius * tagDrop * pxPerUnit) / depth) + 8,
          Math.min(1, (v.appear - 0.5) * 4),
          depth,
        )
      })
      shadows.end()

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

      const ratio = state.water ? (state.water.todayMl ?? state.water.totalMl) / Math.max(1, state.water.weeklyBudgetMl) : 0
      // eased: the ground is flat, so early use must stay at puddle depth (a few cm); full flood only near the daily budget
      const level = Math.min(ratio, 1.5) ** 2 * 8 * CITY_SCALE
      const k = 1 - Math.exp(-dt * 1.1)
      shownLevel += (level - shownLevel) * k
      gloom += (Math.min(1, ratio) - gloom) * k
      flood.setLevel(shownLevel)
      flood.setGloom(gloom)
      wisps.setGloom(gloom)
      skyColor.copy(DAY_SKY).lerp(STORM_SKY, gloom)
      fog.color.copy(skyColor)
      fog.near = 900 - 400 * gloom
      fog.far = 2100 - 700 * gloom
      sky.horizon.copy(skyColor)
      sky.zenith.copy(DAY_ZENITH).lerp(STORM_ZENITH, gloom)
      hemi.intensity = 1.05 - 0.62 * gloom
      sun.intensity = 2.8 - 2.3 * gloom
      flood.update(dt)
      wisps.update(dt)
      branches.update(dt, links, gloom)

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
        const x = ((tmpProject.x + 1) / 2) * view.width
        const y = ((1 - tmpProject.y) / 2) * view.height

        if (tmpProject.z > 1 && !c.pinned) {
          setCard(null)
        } else if (Math.abs(x - c.x) > 0.5 || Math.abs(y - c.y) > 0.5) {
          setCard({ ...c, x, y })
        }
      }

      // soft blur behind the composer until a run exists, then a tilt-shift band while looking down
      const idle = state.phase === undefined ? state.order.length === 0 : state.phase === "idle"
      startBlur += ((idle ? 1 : 0) - startBlur) * (1 - Math.exp(-dt * 2.4))

      if (!idle && startBlur < 0.004) startBlur = 0
      tilt += ((cameraMode() === "top" ? 1 : 0) - tilt) * (1 - Math.exp(-dt * 2.6))

      if (tilt < 0.004) tilt = 0
      post.render(scene, camera, startBlur, tilt)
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
      labels.dispose()
      flood.dispose()
      rain.dispose()
      wisps.dispose()
      branches.dispose()
      shadows.dispose()
      sky.dispose()
      city.dispose()
      rig.dispose()
      post.dispose()
      renderer.dispose()
      // hot reloads remount the scene; without this the old GL contexts pile up until the browser evicts one
      renderer.forceContextLoss()
    })
  })

  // The canvas and both overlay layers are declared here, each in its own element. The hover card's <Show> must
  // never be the only framework-managed child of a node that also holds hand-inserted elements: when the card
  // hides, Solid clears that whole parent, which used to delete the canvas and leave the page blank.
  return (
    <div ref={container} style={{ position: "fixed", inset: "0", overflow: "hidden", "z-index": 0, transform: "translateZ(0)", "will-change": "transform", isolation: "isolate" }}>
      <canvas ref={canvas} style={{ display: "block", width: "100%", height: "100%" }} />
      <div ref={labelLayer} style={{ position: "absolute", inset: "0", overflow: "hidden", "pointer-events": "none", "z-index": 1 }} />
      <div style={{ position: "absolute", inset: "0", "pointer-events": "none", "z-index": 2 }}>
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
    </div>
  )
}
