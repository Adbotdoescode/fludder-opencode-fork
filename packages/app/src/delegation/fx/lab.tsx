// Domain D scratch page: one cloud, the flood over a few dummy buildings, and the composer frame.
// Open /src/delegation/fx/lab.html in the Vite dev server. Query: ?cam=street|top&role=domain&load=1&level=3...
import { createSignal, For, onCleanup, onMount } from "solid-js"
import { render } from "solid-js/web"
import {
  AmbientLight,
  Box3,
  BoxGeometry,
  Clock,
  Color,
  DirectionalLight,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three"
import type { NodeRole } from "../contracts"
import { CLOUD_SUN, createCloud, createFloodWater, LiquidMetalFrame } from "./index"

const query = new URLSearchParams(location.search)
const numeric = (key: string, fallback: number) => {
  const raw = query.get(key)
  return raw === null || Number.isNaN(Number(raw)) ? fallback : Number(raw)
}
const SLIDERS = [
  { key: "load", label: "Load", max: 1, step: 0.01 },
  { key: "rain", label: "Rain", max: 1, step: 0.01 },
  { key: "level", label: "Water level (m)", max: 12, step: 0.1 },
  { key: "gloom", label: "Gloom", max: 1, step: 0.01 },
] as const
type Key = (typeof SLIDERS)[number]["key"]

function Lab() {
  let canvas: HTMLCanvasElement | undefined
  const [values, setValues] = createSignal<Record<Key, number>>({
    load: numeric("load", 0.3),
    rain: numeric("rain", 0.4),
    level: numeric("level", 2.5),
    gloom: numeric("gloom", 0),
  })
  const [active, setActive] = createSignal(query.get("active") !== "0")
  const [view, setView] = createSignal(query.get("cam") === "top" ? "top" : "street")

  onMount(() => {
    if (!canvas) return
    const renderer = new WebGLRenderer({ canvas, antialias: true })
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    const scene = new Scene()
    scene.background = new Color("#a9c8e6")
    const camera = new PerspectiveCamera(45, 1, 1, 4000)

    scene.add(new AmbientLight("#ffffff", 1.5))
    const sun = new DirectionalLight("#fff4e0", 2)
    sun.position.copy(CLOUD_SUN).multiplyScalar(500)
    scene.add(sun)

    const ground = new Mesh(new PlaneGeometry(1000, 1000), new MeshLambertMaterial({ color: "#8d9a8a" }))
    ground.rotation.x = -Math.PI / 2
    scene.add(ground)
    const boxes = [
      [-70, -30, 40, 60, 46],
      [10, -60, 34, 90, 30],
      [80, -10, 50, 40, 60],
      [-20, 50, 60, 28, 40],
      [-130, 40, 44, 70, 36],
      [120, 80, 36, 50, 44],
      [40, 120, 70, 22, 30],
    ].map(([x, z, w, h, d]) => {
      const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshLambertMaterial({ color: "#d9d4cc" }))
      mesh.position.set(x, h / 2, z)
      scene.add(mesh)
      return new Box3().setFromObject(mesh)
    })

    const flood = createFloodWater({ bounds: new Box3(new Vector3(-500, 0, -500), new Vector3(500, 200, 500)) })
    if (query.get("obstacles") !== "0") flood.setFoamObstacles(boxes)
    scene.add(flood.object3D)

    const cloud = createCloud({ role: (query.get("role") as NodeRole) ?? "domain", seed: numeric("seed", 7) })
    cloud.object3D.position.set(0, 150, 0)
    scene.add(cloud.object3D)

    const resize = () => {
      renderer.setSize(window.innerWidth, window.innerHeight, false)
      camera.aspect = window.innerWidth / window.innerHeight
      camera.updateProjectionMatrix()
    }
    resize()
    window.addEventListener("resize", resize)

    // Pointer → sphere raycast → disturb, the same way the scene will drive it.
    const raycaster = new Raycaster()
    const ndc = new Vector2()
    const hit = new Vector3()
    const previous = { point: new Vector3(), time: 0, valid: false }
    const velocity = new Vector3()
    const centre = new Vector3()
    const onPointer = (event: PointerEvent) => {
      ndc.set((event.clientX / window.innerWidth) * 2 - 1, -(event.clientY / window.innerHeight) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      const sphere = new Sphere(cloud.object3D.getWorldPosition(centre), cloud.radius)
      if (!raycaster.ray.intersectSphere(sphere, hit)) {
        previous.valid = false
        return
      }
      const now = performance.now() / 1000
      velocity.set(0, 0, 0)
      if (previous.valid && now > previous.time)
        velocity.copy(hit).sub(previous.point).divideScalar(Math.max(0.004, now - previous.time))
      cloud.disturb(hit, velocity)
      previous.point.copy(hit)
      previous.time = now
      previous.valid = true
    }
    canvas.addEventListener("pointermove", onPointer)

    const clock = new Clock()
    const drop = new Vector3()
    const loop = { frame: 0, rain: 0 }
    const tick = () => {
      loop.frame = requestAnimationFrame(tick)
      const dt = clock.getDelta()
      const v = values()
      cloud.setLoad(v.load)
      cloud.setRain(v.rain)
      cloud.setActive(active())
      flood.setLevel(v.level)
      flood.setGloom(v.gloom)
      if (view() === "top") {
        camera.position.set(0, 560, 0.01)
        camera.lookAt(0, 0, 0)
      } else {
        camera.position.set(-40, 96, 330)
        camera.lookAt(0, 96, 0)
      }
      // Stand-in rain: random drops under the cloud so the ring ripples can be judged.
      loop.rain += dt * v.rain * 14
      while (loop.rain > 1) {
        loop.rain -= 1
        const angle = Math.random() * Math.PI * 2
        const reach = Math.sqrt(Math.random()) * cloud.radius * 2.2
        flood.addRipple(drop.set(Math.cos(angle) * reach, 0, Math.sin(angle) * reach))
      }
      cloud.update(dt, camera)
      flood.update(dt)
      renderer.render(scene, camera)
    }
    tick()

    Object.assign(window, { __fxLab: { cloud, flood, set: (next: Partial<Record<Key, number>>) => setValues((v) => ({ ...v, ...next })) } })

    onCleanup(() => {
      cancelAnimationFrame(loop.frame)
      window.removeEventListener("resize", resize)
      cloud.dispose()
      flood.dispose()
      renderer.dispose()
    })
  })

  return (
    <>
      <canvas ref={canvas} style={{ position: "fixed", inset: "0", width: "100%", height: "100%", display: "block" }} />
      <form
        onSubmit={(event) => event.preventDefault()}
        style={{
          position: "fixed",
          top: "16px",
          left: "16px",
          display: "grid",
          gap: "10px",
          width: "220px",
          padding: "14px 16px",
          "border-radius": "14px",
          background: "rgba(248, 250, 252, 0.86)",
          "backdrop-filter": "blur(10px)",
          color: "#1d2433",
          "font-size": "13px",
        }}
      >
        <For each={SLIDERS}>
          {(slider) => (
            <label style={{ display: "grid", gap: "2px" }}>
              <span style={{ display: "flex", "justify-content": "space-between" }}>
                <span>{slider.label}</span>
                <span style={{ "font-variant-numeric": "tabular-nums" }}>{values()[slider.key].toFixed(2)}</span>
              </span>
              <input
                type="range"
                data-key={slider.key}
                min="0"
                max={slider.max}
                step={slider.step}
                value={values()[slider.key]}
                onInput={(event) => setValues((v) => ({ ...v, [slider.key]: Number(event.currentTarget.value) }))}
              />
            </label>
          )}
        </For>
        <label style={{ display: "flex", gap: "8px", "align-items": "center" }}>
          <input type="checkbox" checked={active()} onChange={(event) => setActive(event.currentTarget.checked)} />
          Agent is working (churn)
        </label>
        <button type="button" onClick={() => setView((v) => (v === "top" ? "street" : "top"))}>
          Switch to {view() === "top" ? "street" : "top"} view
        </button>
      </form>
      <div style={{ position: "fixed", left: "0", right: "0", bottom: "56px", padding: "0 24px" }}>
        <LiquidMetalFrame intensity={0.8}>
          <textarea rows="1" placeholder="Describe what to build" />
          <button
            type="button"
            style={{
              border: "0",
              "border-radius": "999px",
              padding: "8px 16px",
              background: "#1d2433",
              color: "#f6f7f9",
              font: "inherit",
              cursor: "pointer",
            }}
          >
            Send
          </button>
        </LiquidMetalFrame>
      </div>
    </>
  )
}

const mount = document.getElementById("lab")
if (mount) render(() => <Lab />, mount)
