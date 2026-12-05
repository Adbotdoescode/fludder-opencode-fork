// Domain C: the sky-and-city scene. One full-screen WebGL canvas: OSM city of Iroquois Ridge High School,
// the delegation tree as clouds above it, rain, and the rising flood.
import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import * as THREE from "three"
import type { CameraMode, DelegationState, NodeState } from "../contracts"
import { createFloodWater } from "../fx"
import { useDelegationStore } from "../shell/store"
import { createAtmosphere } from "./atmosphere"
import { createCameraRig, type RigCloud } from "./camera-rig"
import { buildCity } from "./city"
import { createCloudManager } from "./clouds"
import cityRaw from "./data/iroquois-ridge.geojson?raw"
import { HoverCard } from "./hover-card"
import { createRain } from "./rain"
import type { CityGeoJSON, RainEmitter } from "./types"

const [mode, setMode] = createSignal<CameraMode>("top")
export const cameraMode = mode
export function toggleCameraMode() {
  setMode((m) => (m === "top" ? "street" : "top"))
}

/** Two storeys of water at 100% of the weekly budget, exaggerated 1.3x so the flood shows early in a demo. */
const FULL_BUDGET_DEPTH_M = 6.4
const FLOOD_BOOST = 1.3
const HOVER_DELAY_MS = 250

type FoamCapable = { setFoamObstacles?: (boxes: THREE.Box3[]) => void }

export function DelegationScene(props: { state?: DelegationState }) {
  const state = props.state ?? useDelegationStore().state
  const [hoverId, setHoverId] = createSignal<string | null>(null)
  const [pinnedId, setPinnedId] = createSignal<string | null>(null)
  const [cardPos, setCardPos] = createSignal({ x: 0, y: 0 })
  const shownId = () => pinnedId() ?? hoverId()
  const shownNode = (): NodeState | undefined => {
    const id = shownId()
    return id ? state.nodes[id] : undefined
  }
  const nodeWaterMl = () => {
    const node = shownNode()
    if (!node) return 0
    const total = state.nodeOrder.reduce((sum, id) => sum + tokensOf(state.nodes[id]), 0)
    return total > 0 ? (state.water.totalMl * tokensOf(node)) / total : 0
  }

  let container!: HTMLDivElement

  onMount(() => {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.outputColorSpace = THREE.SRGBColorSpace
    const canvas = renderer.domElement
    canvas.style.display = "block"
    canvas.style.width = "100%"
    canvas.style.height = "100%"
    canvas.style.touchAction = "none"
    container.prepend(canvas)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 1, 1, 8000)
    const atmosphere = createAtmosphere({ scene, renderer })

    const city = buildCity(JSON.parse(cityRaw) as CityGeoJSON)
    scene.add(city.group)

    const flood = createFloodWater({ bounds: city.bounds })
    scene.add(flood.object3D)
    ;(flood as FoamCapable).setFoamObstacles?.(city.buildingBoxes)

    const clouds = createCloudManager({ scene, center: city.schoolCenter })
    const rain = createRain({ scene, onHit: (point) => flood.addRipple(point) })

    const scratch = new THREE.Vector3()
    const rigClouds = new Map<string, RigCloud>()
    const rig = createCameraRig({
      camera,
      dom: canvas,
      target: city.schoolCenter,
      getClouds: () =>
        clouds.clouds().map((c) => {
          const entry = rigClouds.get(c.id) ?? { id: c.id, center: new THREE.Vector3(), radius: 1 }
          rigClouds.set(c.id, entry)
          c.handle.object3D.getWorldPosition(entry.center)
          entry.radius = Math.max(8, c.handle.radius)
          return entry
        }),
      onHover: (id) => {
        clearTimeout(hoverTimer)
        if (!id) return setHoverId(null)
        hoverTimer = setTimeout(() => setHoverId(id), HOVER_DELAY_MS)
      },
      onCloudClick: (id) => setPinnedId(id),
      onEmptyClick: () => {
        setPinnedId(null)
        toggleCameraMode()
      },
      onDisturb: (id, point, velocity) => clouds.get(id)?.handle.disturb(point, velocity),
    })
    let hoverTimer: ReturnType<typeof setTimeout> | undefined

    createEffect(on(mode, (m) => rig.setMode(m), { defer: true }))

    const resize = () => {
      const w = container.clientWidth || window.innerWidth
      const h = container.clientHeight || window.innerHeight
      renderer.setSize(w, h, false)
      rig.resize(w, h)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()

    const emitters: RainEmitter[] = []
    const clock = new THREE.Clock()
    let frame = 0

    const tick = () => {
      frame = requestAnimationFrame(tick)
      const dt = Math.min(clock.getDelta(), 0.05)

      clouds.sync(state)
      rig.setIdle(state.nodeOrder.length === 0)
      rig.update(dt)
      clouds.update(dt, camera)

      const budget = state.water.weeklyBudgetMl > 0 ? state.water.weeklyBudgetMl : 1
      const ratio = state.water.totalMl / budget
      const level = Math.min(ratio, 1.5) * FULL_BUDGET_DEPTH_M * FLOOD_BOOST
      const gloom = Math.min(1, ratio * FLOOD_BOOST)
      flood.setLevel(level)
      flood.setGloom(gloom)
      atmosphere.setGloom(gloom)
      atmosphere.update(dt)
      flood.update(dt)

      const active = clouds.clouds()
      emitters.length = 0
      for (const c of active) {
        if (c.rain < 0.01) continue
        c.handle.object3D.getWorldPosition(scratch)
        emitters.push({
          x: scratch.x,
          z: scratch.z,
          baseHeight: Math.min(c.handle.baseHeight, scratch.y),
          radius: Math.max(8, c.handle.radius),
          intensity: c.rain * c.appear,
        })
      }
      rain.update(dt, emitters, level)

      const id = shownId()
      const shown = id ? clouds.get(id) : undefined
      if (shown) {
        shown.handle.object3D.getWorldPosition(scratch)
        scratch.project(camera)
        setCardPos({
          x: ((scratch.x + 1) / 2) * container.clientWidth,
          y: ((1 - scratch.y) / 2) * container.clientHeight,
        })
      }

      renderer.render(scene, camera)
    }

    // Pause the whole scene while the tab is hidden.
    const onVisibility = () => {
      cancelAnimationFrame(frame)
      if (document.hidden) return
      clock.getDelta()
      frame = requestAnimationFrame(tick)
    }
    document.addEventListener("visibilitychange", onVisibility)
    if (!document.hidden) frame = requestAnimationFrame(tick)

    onCleanup(() => {
      cancelAnimationFrame(frame)
      clearTimeout(hoverTimer)
      document.removeEventListener("visibilitychange", onVisibility)
      observer.disconnect()
      rig.dispose()
      rain.dispose()
      clouds.dispose()
      scene.remove(flood.object3D)
      flood.dispose()
      scene.remove(city.group)
      city.dispose()
      atmosphere.dispose()
      renderer.dispose()
      canvas.remove()
    })
  })

  return (
    <div
      ref={container}
      style={{ position: "fixed", inset: "0", "z-index": "0", overflow: "hidden", background: "#a9cbea" }}
    >
      <HoverCard
        node={shownNode()}
        x={cardPos().x}
        y={cardPos().y}
        waterMl={nodeWaterMl()}
        pinned={pinnedId() !== null}
        onClose={() => setPinnedId(null)}
      />
    </div>
  )
}

function tokensOf(node: NodeState | undefined) {
  if (!node) return 0
  return node.usage.inputTokens + node.usage.outputTokens + node.usage.cacheReadTokens + node.usage.cacheWriteTokens
}
