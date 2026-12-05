import { createEffect, createSignal, on, onCleanup, onMount, Show } from "solid-js"
import { unwrap } from "solid-js/store"
import {
  ACESFilmicToneMapping,
  AmbientLight,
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
import type { Role } from "../contracts"
import type { StormCloudHandle } from "../fx/cloud"
import { locations, locationScene } from "../shell/locations"
import { prefs } from "../shell/prefs"
import { createCloud, createFloodWater } from "./fx-source"
import { buildGlbCity, cityBounds, CITY_SCALE } from "./glb-city"
import { buildOsmCity } from "./osm-city"
import { PMREMGenerator } from "three"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { createRain } from "./rain"
import type { RainEmitter } from "./rain"
import { createLightning } from "./lightning"
import { createGovernor, CROWDED_CLOUDS, pixelRatioFor, TIERS } from "./quality"
import { LIGHTNING_GAP, reducedMotion, STORM_RAMP_SECONDS, STORM_THRESHOLD, stormWanted } from "./storm"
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
  id: string
  handle: StormCloudHandle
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

// Frame pacing. The loop never draws faster than 60 fps (a 120 Hz display would otherwise double the work for
// nothing), drops to 30 when nothing but ambient drift is on screen or the window is not focused, and stops
// completely when the picture cannot change, waking on input, on store changes and on a slow safety heartbeat.
const FULL_MS = 1000 / 60
const EASY_MS = 1000 / 30
const HEARTBEAT_MS = 2000
// keep drawing at full rate this long after the last pointer interaction
const INPUT_LINGER_MS = 1200
// seconds of stillness before the loop goes to sleep
const SETTLE_SECONDS = 1

type Cadence = "active" | "ambient" | "static"

const EXPOSURE = 1.05

export function DelegationScene() {
  const state: SceneState = useDelegation()
  const [card, setCard] = createSignal<{ id: string; x: number; y: number; pinned: boolean } | null>(null)
  let container!: HTMLDivElement
  let canvas!: HTMLCanvasElement
  let labelLayer!: HTMLDivElement

  onMount(() => {
    // the frame loop reads the plain objects behind the store: same data, without a proxy hop per field per cloud
    const raw = unwrap(state)
    // "?quality=medium" or "?quality=low" starts on a lower tier, for checking them by hand
    const asked = new URLSearchParams(location.search).get("quality")
    let tier = TIERS.find((candidate) => candidate.name === asked) ?? TIERS[0]

    // MSAA happens in the post pipeline's render target, so the default framebuffer needs none
    const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" })
    renderer.setPixelRatio(pixelRatioFor(tier, window.innerWidth, window.innerHeight))
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = EXPOSURE
    // the city never moves, so its shadow map is rendered once
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFSoftShadowMap
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = true
    // one frame is several render calls (scene, blur passes, output); count them together
    renderer.info.autoReset = false
    const post = createPost(renderer)
    post.setSamples(tier.samples)

    const scene = new Scene()
    const DAY_SKY = new Color("#9dc1e4")
    const STORM_SKY = new Color("#474d55")
    const DAY_ZENITH = new Color("#3a76bd")
    const STORM_ZENITH = new Color("#2b3037")
    const FLASH_SKY = new Color("#c9d8f5")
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
    // lightning fill: always in the scene at zero so a strike never changes the light count (no shader rebuild)
    const flashLight = new AmbientLight("#cfe0ff", 0)
    scene.add(hemi, sun, sun.target, flashLight)
    // soft studio reflections so glass, metal and car paint read as real materials (one-off, cheap)
    const pmrem = new PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environmentIntensity = 0.45
    pmrem.dispose()

    // The city under the clouds is swapped in place when the location changes (see showCity below). Every city
    // puts its hero at the origin inside the same bounds, so the flood plane and the camera never have to move.
    let city: ReturnType<typeof buildGlbCity> | undefined
    const flood = createFloodWater({ bounds: cityBounds() })
    scene.add(flood.object3D)
    flood.setLevel(0)

    const rain = createRain(TIERS[0].maxDrops)
    rain.setLimit(tier.maxDrops)
    const wisps = createWisps(64)
    const branches = createBranches(64)
    const shadows = createCloudShadows(64)
    const lightning = createLightning()
    scene.add(rain.object3D, wisps.object3D, branches.object3D, shadows.object3D, lightning.object3D)
    const labels = createLabels(labelLayer)

    // Live numbers for profiling (read by the perf harness; harmless otherwise).
    const stats = {
      tier: tier.name as string,
      pixelRatio: 1,
      cadence: "active" as Cadence,
      frames: 0,
      frameMs: 0,
      cpuMs: 0,
      calls: 0,
      triangles: 0,
      clouds: 0,
      working: 0,
      storm: 0,
      strikes: 0,
      location: "",
    }
    const debug = window as unknown as { __ffScene?: typeof stats }
    debug.__ffScene = stats

    const vis = new Map<string, Vis>()
    // the clouds in creation order, for allocation-free loops
    const list: Vis[] = []
    const links: Branch[] = []
    const emitters: RainEmitter[] = []
    const strikeable: Vis[] = []
    const tmpVec = new Vector3()
    const tmpDir = new Vector3()
    const tmpProject = new Vector3()
    const tmpA = new Vector3()
    const tmpB = new Vector3()
    const tmpHit = new Vector3()
    const hitPoint = new Vector3()
    const velocity = new Vector3()
    const boltFrom = new Vector3()
    const boltTo = new Vector3()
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
    let timer = 0
    let lastFrameAt = performance.now()
    let hidden = document.hidden
    let focused = document.hasFocus()
    let cadence: Cadence = "active"
    let wasFull = false
    let calmFor = 0
    let lastInput = -1e9
    let hoverId: string | null = null
    let hoverSince = 0
    let prevMoveAt = 0
    let seenNodes: SceneState["nodes"] | null = null
    let emitterCount = 0
    let strikeCount = 0
    let struck: Vis | null = null
    let threshold = STORM_THRESHOLD
    let stormOn = false
    let stormRamp = 0
    let nextStrike = -1
    let detailShown = tier.cloudDetail
    // the governor only judges frames once the model is in and its shaders are compiled
    let governorFrom = Infinity

    const bestTier = TIERS.indexOf(tier)

    function useTier(index: number) {
      const next = TIERS[index]

      if (!next || index < bestTier || next === tier) return
      tier = next
      stats.tier = tier.name
      post.setSamples(tier.samples)
      rain.setLimit(tier.maxDrops)
      resize()
      // rebuilding the render targets stalls a few frames; do not count those against the new tier
      governorFrom = performance.now() + 1500
    }

    const governor = createGovernor(
      () => useTier(TIERS.indexOf(tier) + 1),
      () => useTier(TIERS.indexOf(tier) - 1),
    )

    function resize() {
      view.width = Math.max(1, container.clientWidth)
      view.height = Math.max(1, container.clientHeight)
      renderer.setPixelRatio(pixelRatioFor(tier, view.width, view.height))
      renderer.setSize(view.width, view.height, false)
      const ratio = renderer.getPixelRatio()
      post.setSize(view.width * ratio, view.height * ratio)
      branches.setSize(view.width * ratio, view.height * ratio, ratio)
      lightning.setSize(view.width * ratio, view.height * ratio, ratio)
      camera.aspect = view.width / view.height
      camera.updateProjectionMatrix()
      stats.pixelRatio = ratio
      governor.reset()
      poke()
    }

    // Wakes the loop when it is asleep; a no-op while frames are already running.
    function poke() {
      if (cadence !== "static" || hidden) return
      cadence = "active"
      calmFor = 0
      window.clearTimeout(timer)
      timer = 0

      if (!raf) raf = requestAnimationFrame(frame)
    }

    // The safety net under the sleeping loop: one frame every couple of seconds. It keeps `calmFor`, so an
    // unchanged scene goes straight back to sleep after that single frame.
    function heartbeat() {
      timer = 0

      if (hidden || raf) return
      cadence = "active"
      raf = requestAnimationFrame(frame)
    }

    function pushLinks() {
      links.length = 0
      list.forEach((v) => {
        if (v.link) links.push(v.link)
      })
      wisps.setLinks(links)
    }

    function sync() {
      // nodes are added in place and the whole map is swapped on reset, so identity plus count covers every change
      if (raw.nodes === seenNodes && raw.order.length === vis.size) return
      seenNodes = raw.nodes
      vis.forEach((v, id) => {
        if (raw.nodes[id]) return
        scene.remove(v.handle.object3D)
        v.handle.dispose()
        labels.remove(id)
        vis.delete(id)
        lastStartAt = 0
      })
      list.length = 0
      vis.forEach((v) => list.push(v))
      strikeCount = 0
      struck = null

      if (raw.order.length === vis.size) return
      const fresh: Vis[] = []
      raw.order.forEach((id, index) => {
        const node = raw.nodes[id]

        if (!node || vis.has(id)) return
        const handle = createCloud({ role: node.role, seed: index + 1 })
        handle.object3D.scale.setScalar(0.001)
        scene.add(handle.object3D)
        const startAt = Math.max(now, lastStartAt + 0.25)
        lastStartAt = startAt

        const created: Vis = {
          id,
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
        list.push(created)
        fresh.push(created)
      })

      const layout = layoutTree(
        raw.order.flatMap((id) => {
          const n = raw.nodes[id]

          return n ? [{ id, parentId: n.parentId, role: n.role }] : []
        }),
      )

      list.forEach((v) => {
        const p = layout[v.id]

        if (p) v.target.set(p.x, p.y, p.z)
      })
      fresh.forEach((v) => v.pos.copy(v.target))

      list.forEach((v) => {
        const n = raw.nodes[v.id]
        v.link = null

        if (!n || n.role === "escalation" || !n.parentId) return
        const parent = vis.get(n.parentId)

        if (!parent) return
        v.link = { from: parent.pos, to: v.pos, progress: v.wisp, alert: false }
      })
      pushLinks()
    }

    // The escalation that summoned a cloud names the struggling node; later ones are it reporting back.
    function escalationPeer(id: string) {
      const all = raw.escalations

      for (let i = 0; i < all.length; i++) if (all[i].toId === id) return all[i].fromId

      for (let i = 0; i < all.length; i++) if (all[i].fromId === id) return all[i].toId

      return null
    }

    function easeOutBack(t: number) {
      return 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2
    }

    const onHit = (x: number, y: number, z: number) => {
      if (shownLevel <= 0.05 || now - lastRipple < 0.05) return
      lastRipple = now
      flood.addRipple(tmpVec.set(x, y, z))
    }

    // One bolt from the base of a random working cloud to the ground beside it, leaning towards the school.
    function strike() {
      const v = strikeable[Math.floor(Math.random() * strikeCount)]
      const scale = v.handle.object3D.scale.x
      const reach = v.handle.radius * scale * (1 + Math.random() * 1.4)
      const angle = Math.random() * Math.PI * 2
      const lean = 1 - Math.random() * 0.35
      boltFrom.set(v.pos.x, v.pos.y + v.handle.baseHeight * scale * 0.5, v.pos.z)
      boltTo.set((v.pos.x + Math.cos(angle) * reach) * lean, Math.max(0, shownLevel), (v.pos.z + Math.sin(angle) * reach) * lean)
      lightning.strike(boltFrom, boltTo)
      struck = v
      stats.strikes++

      if (shownLevel > 0.05) flood.addRipple(boltTo)
    }

    function frame(t: number) {
      // re-armed first, so one bad frame cannot stop the loop
      raf = requestAnimationFrame(frame)
      const elapsed = t - lastFrameAt
      const full = cadence === "active" && focused

      if (elapsed < (full ? FULL_MS : EASY_MS) - 2) return
      const began = performance.now()

      if (full && wasFull && began > governorFrom) governor.sample(elapsed)
      wasFull = full
      lastFrameAt = t
      const dt = Math.min(0.05, Math.max(0, elapsed) / 1000)
      now += dt

      // camera first, so clouds, labels and the hover card all project with this frame's view
      rig.update(dt)
      camera.updateMatrixWorld()
      sync()

      // storm: more agents working at once than the threshold, with hysteresis and a smooth two-second ramp
      let working = 0

      for (let i = 0; i < raw.order.length; i++) {
        const status = raw.nodes[raw.order[i]]?.status

        if (status === "thinking" || status === "coding") working++
      }

      stormOn = stormWanted(stormOn, working, threshold)
      stormRamp = Math.min(1, Math.max(0, stormRamp + (stormOn ? dt : -dt) / STORM_RAMP_SECONDS))
      const storm = stormRamp * stormRamp * (3 - 2 * stormRamp)

      // lightning: one bolt at a time, a few seconds apart, never for people who asked for less motion.
      // The candidates are the working clouds seen last frame.
      if (storm > 0.6 && !reducedMotion()) {
        if (nextStrike < 0) nextStrike = now + 0.8 + Math.random() * 2

        if (now >= nextStrike && !lightning.isActive() && strikeCount > 0) {
          strike()
          nextStrike = now + LIGHTNING_GAP[0] + Math.random() * (LIGHTNING_GAP[1] - LIGHTNING_GAP[0])
        }
      } else {
        nextStrike = -1
      }

      const flash = lightning.update(dt)

      const crowded = list.length > CROWDED_CLOUDS ? tier.crowdedDetail : tier.cloudDetail
      detailShown += (crowded - detailShown) * (1 - Math.exp(-dt * 1.5))

      const surface = Math.max(0.6, shownLevel + 0.15)
      const pxPerUnit = (view.height / 2) * camera.projectionMatrix.elements[5]
      // clouds are wide and flat: from above the tag clears the full radius, side-on only the shallow base
      const tagDrop = 0.2 + 0.42 * Math.abs(camera.getWorldDirection(tmpDir).y)
      let growing = false
      emitterCount = 0
      strikeCount = 0
      shadows.begin()

      for (let i = 0; i < list.length; i++) {
        const v = list[i]
        const id = v.id
        const n = raw.nodes[id]

        if (!n) continue
        const obj = v.handle.object3D

        if (n.role === "escalation") {
          const otherId = escalationPeer(id)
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

        if ((v.appear > 0 && v.appear < 1) || (v.wisp > 0 && v.wisp < 1) || v.pos.distanceToSquared(v.target) > 0.04) growing = true

        const tokens = n.inputTokens + n.outputTokens + n.cacheWriteTokens + 0.25 * n.cacheReadTokens
        const load = Math.min(1, tokens / FULL_TOKENS[n.role])
        v.handle.setLoad(load)
        const active = n.status === "thinking" || n.status === "coding"
        const drizzle = active && n.tokensPerSec > 0 ? Math.min(1, 0.2 + (0.8 * n.tokensPerSec) / FULL_RATE[n.role]) : 0
        // in a storm every working cloud pours, whatever its token rate
        v.rain = active ? Math.min(1, Math.max(drizzle, 0.6 * storm) * (1 + 0.5 * storm)) : 0
        v.handle.setRain(v.rain)
        v.handle.setActive(active)
        v.handle.setStorm(storm)
        v.handle.setDetail(detailShown)

        // every cloud lights up from inside with the bolt, the struck one brightest
        if (flash > 0.01) v.handle.flash((v === struck ? 1.6 : 0.6) * flash)
        v.handle.update(dt, camera)

        const scale = obj.scale.x
        const radius = v.handle.radius * scale

        if (obj.visible) {
          const drop = Math.max(0, v.pos.y - surface) * SHADOW_DROP
          shadows.add(v.pos.x - SUN_FLAT.x * drop, surface, v.pos.z - SUN_FLAT.y * drop, radius * 1.2, v.appear * Math.min(1, 0.4 + 0.3 * load + 0.25 * storm))

          if (v.rain > 0.02) {
            const emitter = emitters[emitterCount] ?? (emitters[emitterCount] = { x: 0, y: 0, z: 0, radius: 0, intensity: 0 })
            emitter.x = v.pos.x
            emitter.y = v.pos.y + v.handle.baseHeight * scale
            emitter.z = v.pos.z
            emitter.radius = radius
            emitter.intensity = v.rain * v.appear
            emitterCount++
          }

          if (active && v.appear > 0.9) strikeable[strikeCount++] = v
        }

        // name tag just under the cloud on screen
        labels.set(id, n)
        tmpProject.copy(v.pos).applyMatrix4(camera.matrixWorldInverse)
        const depth = -tmpProject.z

        if (v.appear < 0.5 || depth < camera.near) {
          labels.hide(id)
          continue
        }

        tmpProject.applyMatrix4(camera.projectionMatrix)
        labels.place(
          id,
          ((tmpProject.x + 1) / 2) * view.width,
          ((1 - tmpProject.y) / 2) * view.height + Math.min(96, (radius * tagDrop * pxPerUnit) / depth) + 8,
          Math.min(1, (v.appear - 0.5) * 4),
          depth,
        )
      }

      shadows.end()

      rain.setEmitters(emitters, emitterCount)
      rain.setStorm(storm)
      rain.update(dt, Math.max(0, shownLevel), onHit)

      const water = raw.water
      const ratio = water ? (water.todayMl ?? water.totalMl) / Math.max(1, water.weeklyBudgetMl) : 0
      // eased: the ground is flat, so early use must stay at puddle depth (a few cm); full flood only near the daily budget
      const level = Math.min(ratio, 1.5) ** 2 * 8 * CITY_SCALE
      const k = 1 - Math.exp(-dt * 1.1)
      shownLevel += (level - shownLevel) * k
      gloom += (Math.min(1, ratio) - gloom) * k
      // the sky darkens with the flood and, faster, with the storm
      const mood = Math.min(1, Math.max(gloom, 0.8 * storm))
      flood.setLevel(shownLevel)
      flood.setGloom(mood)
      // rough water needs both weather and work: storm strength plus how full the budget is, calm when nobody is working
      flood.setTurbulence(working > 0 ? 0.78 * storm + 0.5 * Math.min(1, ratio) ** 1.5 : 0)
      flood.setFlash(flash)
      wisps.setGloom(mood)
      skyColor.copy(DAY_SKY).lerp(STORM_SKY, mood).lerp(FLASH_SKY, 0.5 * flash)
      fog.color.copy(skyColor)
      fog.near = 900 - 400 * mood
      fog.far = 2100 - 700 * mood
      sky.horizon.copy(skyColor)
      sky.zenith.copy(DAY_ZENITH).lerp(STORM_ZENITH, mood).lerp(FLASH_SKY, 0.35 * flash)
      hemi.intensity = 1.05 - 0.62 * mood
      sun.intensity = 2.8 - 2.3 * mood
      // the flash itself: a cold fill light on the city plus a short exposure kick that reaches every shader
      flashLight.intensity = 3.2 * flash
      renderer.toneMappingExposure = EXPOSURE * (1 + 0.3 * flash)
      flood.update(dt)
      wisps.update(dt)
      branches.update(dt, links, mood)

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
      const idle = raw.phase === undefined ? raw.order.length === 0 : raw.phase === "idle"
      const blurGoal = idle ? 1 : 0
      startBlur += (blurGoal - startBlur) * (1 - Math.exp(-dt * 2.4))

      if (!idle && startBlur < 0.004) startBlur = 0
      const tiltGoal = cameraMode() === "top" ? 1 : 0
      tilt += (tiltGoal - tilt) * (1 - Math.exp(-dt * 2.6))

      if (tilt < 0.004) tilt = 0
      renderer.info.reset()
      // the low tier keeps the miniature grade but skips the tilt-shift blur passes
      post.render(scene, camera, startBlur, tier.tilt ? tilt : 0, tilt)

      // pick the pace of the next frames
      const running = raw.phase === undefined ? raw.order.length > 0 : raw.phase === "connecting" || raw.phase === "running"
      const moving =
        running ||
        working > 0 ||
        stormRamp > 0 ||
        growing ||
        rain.falling() > 0 ||
        lightning.isActive() ||
        rig.isAnimating() ||
        t - lastInput < INPUT_LINGER_MS ||
        Math.abs(blurGoal - startBlur) > 0.003 ||
        Math.abs(tiltGoal - tilt) > 0.003 ||
        Math.abs(level - shownLevel) > 0.02
      // finished clouds still breathe and standing water still ripples, at an easy pace; an empty dry scene is a still image
      const drifting = list.length > 0 || shownLevel > 0.004
      calmFor = moving || drifting ? 0 : calmFor + dt
      cadence = moving ? "active" : drifting || calmFor < SETTLE_SECONDS ? "ambient" : "static"

      stats.cadence = cadence
      stats.frames++
      stats.calls = renderer.info.render.calls
      stats.triangles = renderer.info.render.triangles
      stats.clouds = list.length
      stats.working = working
      stats.storm = storm

      if (elapsed < 250) stats.frameMs += (elapsed - stats.frameMs) * 0.05
      stats.cpuMs += (performance.now() - began - stats.cpuMs) * 0.05

      if (cadence !== "static") return
      // nothing can change until something pokes the loop: stop asking for frames
      cancelAnimationFrame(raf)
      raf = 0
      timer = window.setTimeout(heartbeat, HEARTBEAT_MS)
    }

    function pickCloud(clientX: number, clientY: number) {
      toNdc(clientX, clientY, ndc)
      raycaster.setFromCamera(ndc, camera)
      let best: { id: string; v: Vis; distance: number } | null = null

      for (const v of list) {
        const obj = v.handle.object3D

        if (!obj.visible || v.appear <= 0.5) continue
        sphere.set(v.pos, v.handle.radius * obj.scale.x)

        if (!raycaster.ray.intersectSphere(sphere, tmpHit)) continue
        const distance = raycaster.ray.origin.distanceTo(tmpHit)

        if (!best || distance < best.distance) best = { id: v.id, v, distance }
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

    // A press, a drag or a wheel turn: draw at full rate for a moment, and wake the loop if it sleeps.
    function touched() {
      lastInput = performance.now()
      poke()
    }

    function onPointerDown(event: PointerEvent) {
      down.x = event.clientX
      down.y = event.clientY
      touched()
    }

    function onPointerMove(event: PointerEvent) {
      const at = performance.now()

      if (rig.isDragging()) {
        hoverId = null
        toNdc(event.clientX, event.clientY, prevNdc)
        prevMoveAt = at
        touched()

        return
      }

      // with no clouds there is nothing to hover or stir, so a passing pointer costs no frames
      if (list.length === 0) return
      const hit = pickCloud(event.clientX, event.clientY)

      if (hit && prevMoveAt > 0) {
        const hv = vis.get(hit.id)
        raycaster2.setFromCamera(prevNdc, camera)
        const elapsed = Math.max(1 / 120, (at - prevMoveAt) / 1000)
        const a = raycaster.ray.at(hit.distance, tmpA)
        const b = raycaster2.ray.at(hit.distance, tmpB)
        velocity.subVectors(a, b).divideScalar(elapsed)
        hv?.handle.disturb(hit.point, velocity)
        // the mist parts under the pointer: worth full rate while it does
        lastInput = at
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
      touched()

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

    // Hidden tab, minimised or covered window: no frames, no timers, nothing.
    function onVisibility() {
      hidden = document.hidden

      if (hidden) {
        cancelAnimationFrame(raf)
        raf = 0
        window.clearTimeout(timer)
        timer = 0

        return
      }

      if (raf) return
      window.clearTimeout(timer)
      timer = 0
      lastFrameAt = performance.now()
      wasFull = false
      governor.reset()
      cadence = "active"
      raf = requestAnimationFrame(frame)
    }

    const onFocus = () => {
      focused = true
    }

    const onBlur = () => {
      focused = false
      wasFull = false
    }

    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    const rig = createCameraRig(camera, canvas)
    createEffect(() => {
      rig.setMode(cameraMode())
      poke()
    })
    createEffect(() => {
      threshold = prefs.stormThreshold > 0 ? prefs.stormThreshold : STORM_THRESHOLD
    })
    // whatever can start motion while the loop sleeps: a run, its first agent, a water reading
    createEffect(() => {
      void state.phase
      void state.order.length
      void state.water
      poke()
    })
    function showCity(next: ReturnType<typeof buildGlbCity>, name: string) {
      if (city) {
        scene.remove(city.object3D)
        city.dispose()
      }

      city = next
      stats.location = name
      scene.add(next.object3D)
      // new materials compile on their first frame; do not let that stall count against the quality tier
      governorFrom = Infinity
      // the campus model loads async and a built city is ready at once; either way the one-shot shadow map
      // is rendered again once the geometry is in
      void next.ready.then(() => {
        if (city !== next) return
        renderer.shadowMap.needsUpdate = true
        governorFrom = performance.now() + 4000
        poke()
      })
      poke()
    }

    // Iroquois Ridge unless a built location is active. While a remembered location is still being fetched the
    // current city stays (at start: none), so the example does not flash up first.
    createEffect(
      on(
        () => (locations.loading ? undefined : (locationScene() ?? "example")),
        (wanted) => {
          if (wanted === undefined) return

          if (wanted === "example") return showCity(buildGlbCity(), "iroquois-ridge")
          showCity(buildOsmCity(wanted), wanted.id)
        },
      ),
    )

    canvas.addEventListener("pointerdown", onPointerDown)
    canvas.addEventListener("pointermove", onPointerMove)
    canvas.addEventListener("pointerup", onPointerUp)
    canvas.addEventListener("wheel", touched, { passive: true })
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("focus", onFocus)
    window.addEventListener("blur", onBlur)

    if (!hidden) raf = requestAnimationFrame(frame)

    onCleanup(() => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      canvas.removeEventListener("pointerdown", onPointerDown)
      canvas.removeEventListener("pointermove", onPointerMove)
      canvas.removeEventListener("pointerup", onPointerUp)
      canvas.removeEventListener("wheel", touched)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("focus", onFocus)
      window.removeEventListener("blur", onBlur)
      resizeObserver.disconnect()
      delete debug.__ffScene
      vis.forEach((v) => v.handle.dispose())
      labels.dispose()
      flood.dispose()
      rain.dispose()
      wisps.dispose()
      branches.dispose()
      shadows.dispose()
      lightning.dispose()
      sky.dispose()
      city?.dispose()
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
