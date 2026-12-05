// Domain D scratch page: one hero cloud (plus a puff and a storm for comparison), the flood water and the chrome
// frame, with sliders. Mounted by the delegator on /fx-lab, or run standalone from fx/lab (see its vite.config.ts).
import { createSignal, For, onCleanup, onMount } from "solid-js"
import {
  AmbientLight,
  BoxGeometry,
  Box3,
  Color,
  DepthTexture,
  DirectionalLight,
  Group,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three"
import { CLOUD_SUN_DIRECTION, createCloud } from "./cloud"
import { createFloodWater } from "./flood"
import { LiquidMetalFrame } from "./LiquidMetalFrame"

const BUILDINGS = [
  { x: 0, z: 0, w: 96, h: 12, d: 30 },
  { x: -52, z: 38, w: 30, h: 10, d: 62 },
  { x: 62, z: -34, w: 42, h: 15, d: 42 },
  { x: 40, z: 44, w: 54, h: 8, d: 22 },
  { x: -84, z: -44, w: 14, h: 4, d: 14 },
  { x: -20, z: -70, w: 22, h: 6, d: 16 },
]

export function FxLab() {
  let host!: HTMLDivElement
  const [load, setLoad] = createSignal(0.35)
  const [rain, setRain] = createSignal(0.4)
  const [level, setLevel] = createSignal(2.5)
  const [gloom, setGloom] = createSignal(0)
  const [intensity, setIntensity] = createSignal(0.5)
  const [active, setActive] = createSignal(true)
  const [top, setTop] = createSignal(true)
  const [depthFoam, setDepthFoam] = createSignal(true)
  const [fps, setFps] = createSignal(0)
  const sweep = { t: -1 }

  const sliders = [
    { label: "load", get: load, set: setLoad, max: 1 },
    { label: "rain", get: rain, set: setRain, max: 1 },
    { label: "level (m)", get: level, set: setLevel, max: 12 },
    { label: "gloom", get: gloom, set: setGloom, max: 1 },
    { label: "frame intensity", get: intensity, set: setIntensity, max: 1 },
  ]

  onMount(() => {
    const renderer = new WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    host.appendChild(renderer.domElement)

    const scene = new Scene()
    const clear = new Color(0xa4cdf0)
    const stormSky = new Color(0x565d61)
    const fairSky = new Color(0xa4cdf0)
    scene.background = clear
    const camera = new PerspectiveCamera(45, 1, 1, 3000)

    scene.add(new AmbientLight(0xffffff, 1.1))
    const sun = new DirectionalLight(0xfff4e0, 2.2)
    sun.position.copy(CLOUD_SUN_DIRECTION).multiplyScalar(500)
    scene.add(sun)

    const ground = new Mesh(new PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x78925f }))
    scene.add(ground)
    const yard = new Mesh(new PlaneGeometry(240, 190).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x8b8d90 }))
    yard.position.y = 0.05
    scene.add(yard)
    const brick = new MeshLambertMaterial({ color: 0xb9a58c })
    const boxes = BUILDINGS.map((b) => {
      const mesh = new Mesh(new BoxGeometry(b.w, b.h, b.d), brick)
      mesh.position.set(b.x, b.h / 2, b.z)
      scene.add(mesh)
      return mesh
    })

    const flood = createFloodWater({ bounds: new Box3(new Vector3(-500, 0, -500), new Vector3(500, 40, 500)) })
    scene.add(flood.object3D)

    const sky = new Group()
    scene.add(sky)
    const hero = createCloud({ role: "domain", seed: 7 })
    hero.object3D.position.set(0, 140, 0)
    const puff = createCloud({ role: "worker", seed: 21 })
    puff.object3D.position.set(-150, 150, -50)
    puff.setLoad(0.05)
    const storm = createCloud({ role: "delegator", seed: 3 })
    storm.object3D.position.set(150, 165, -70)
    storm.setLoad(1)
    storm.setRain(1)
    storm.setActive(true)
    const clouds = [hero, puff, storm]
    clouds.forEach((cloud) => sky.add(cloud.object3D))

    const depthTarget = new WebGLRenderTarget(2, 2, { depthTexture: new DepthTexture(2, 2) })
    const size = new Vector2()
    const resize = () => {
      renderer.setSize(host.clientWidth, host.clientHeight)
      renderer.getDrawingBufferSize(size)
      depthTarget.setSize(size.x, size.y)
      camera.aspect = host.clientWidth / Math.max(1, host.clientHeight)
      camera.updateProjectionMatrix()
    }
    resize()
    window.addEventListener("resize", resize)

    // pointer -> point on the pointer ray closest to each cloud's centre
    const raycaster = new Raycaster()
    const ndc = new Vector2()
    const center = new Vector3()
    const hit = new Vector3()
    const velocity = new Vector3()
    const trail = clouds.map(() => ({ point: new Vector3(), time: 0, live: false }))
    const pointerMove = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      const now = performance.now() / 1000
      clouds.forEach((cloud, i) => {
        cloud.object3D.getWorldPosition(center)
        raycaster.ray.closestPointToPoint(center, hit)
        if (hit.distanceTo(center) > cloud.radius * 1.4) {
          trail[i].live = false
          return
        }
        const dt = Math.max(now - trail[i].time, 1 / 240)
        if (trail[i].live && dt < 0.25) velocity.copy(hit).sub(trail[i].point).divideScalar(dt)
        else velocity.set(0, 0, 0)
        cloud.disturb(hit, velocity)
        trail[i].point.copy(hit)
        trail[i].time = now
        trail[i].live = true
      })
    }
    renderer.domElement.addEventListener("pointermove", pointerMove)

    const right = new Vector3()
    const drop = new Vector3()
    const frame = { id: 0, last: performance.now(), frames: 0, since: 0, rainDebt: 0 }
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - frame.last) / 1000)
      frame.last = now
      frame.frames++
      frame.since += dt
      if (frame.since > 0.5) {
        setFps(Math.round(frame.frames / frame.since))
        frame.frames = 0
        frame.since = 0
      }

      if (top()) camera.position.set(0, 520, 150)
      else camera.position.set(-250, level() + 6, 320)
      camera.lookAt(0, top() ? 20 : 110, 0)
      clear.copy(fairSky).lerp(stormSky, gloom())

      hero.setLoad(load())
      hero.setRain(rain())
      hero.setActive(active())
      flood.setLevel(level())
      flood.setGloom(gloom())

      // scripted pass straight through the hero cloud, like a plane
      if (sweep.t >= 0) {
        sweep.t += dt
        const k = sweep.t / 0.45
        right.setFromMatrixColumn(camera.matrixWorld, 0)
        hero.object3D.getWorldPosition(center)
        hit.copy(center).addScaledVector(right, (k * 2 - 1) * hero.radius * 1.3)
        velocity.copy(right).multiplyScalar((hero.radius * 2.6) / 0.45)
        hero.disturb(hit, velocity)
        if (k >= 1) sweep.t = -1
      }

      // stand-in for Domain C's rain: drops under the raining clouds
      frame.rainDebt += dt * 14
      while (frame.rainDebt > 1) {
        frame.rainDebt -= 1
        const cloud = Math.random() < 0.5 ? hero : storm
        if (Math.random() > (cloud === hero ? rain() : 1)) continue
        const r = Math.sqrt(Math.random()) * cloud.radius
        const a = Math.random() * Math.PI * 2
        cloud.object3D.getWorldPosition(drop)
        flood.addRipple(drop.set(drop.x + Math.cos(a) * r, 0, drop.z + Math.sin(a) * r))
      }

      clouds.forEach((cloud) => cloud.update(dt, camera))
      flood.update(dt)

      if (depthFoam()) {
        // depth pre-pass without water or clouds, so the water can find its waterlines
        flood.object3D.visible = false
        sky.visible = false
        renderer.setRenderTarget(depthTarget)
        renderer.render(scene, camera)
        renderer.setRenderTarget(null)
        flood.object3D.visible = true
        sky.visible = true
        flood.setSceneDepth(depthTarget.depthTexture)
      } else flood.setSceneDepth(null)
      renderer.render(scene, camera)
      frame.id = requestAnimationFrame(tick)
    }
    frame.id = requestAnimationFrame(tick)

    onCleanup(() => {
      cancelAnimationFrame(frame.id)
      window.removeEventListener("resize", resize)
      renderer.domElement.removeEventListener("pointermove", pointerMove)
      clouds.forEach((cloud) => cloud.dispose())
      flood.dispose()
      depthTarget.depthTexture?.dispose()
      depthTarget.dispose()
      boxes.forEach((mesh) => mesh.geometry.dispose())
      brick.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    })
  })

  return (
    <div style={{ position: "fixed", inset: "0", overflow: "hidden", background: "#a4cdf0" }}>
      <div ref={host} style={{ position: "absolute", inset: "0" }} />
      <div
        style={{
          position: "absolute",
          top: "14px",
          left: "14px",
          width: "230px",
          padding: "12px 14px",
          "border-radius": "12px",
          background: "rgba(16,22,32,.72)",
          color: "#e8edf5",
          font: "12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace",
          "backdrop-filter": "blur(8px)",
        }}
      >
        <div style={{ "margin-bottom": "6px", "font-weight": "600" }}>fx lab · {fps()} fps</div>
        <For each={sliders}>
          {(slider) => (
            <label style={{ display: "block", "margin-bottom": "6px" }}>
              {slider.label} {slider.get().toFixed(2)}
              <input
                type="range"
                min="0"
                max={slider.max}
                step="0.01"
                value={slider.get()}
                data-fx={slider.label}
                onInput={(event) => slider.set(Number(event.currentTarget.value))}
                style={{ width: "100%" }}
              />
            </label>
          )}
        </For>
        <label style={{ display: "block" }}>
          <input type="checkbox" checked={active()} onChange={(event) => setActive(event.currentTarget.checked)} /> active
          (churn)
        </label>
        <label style={{ display: "block" }}>
          <input type="checkbox" checked={top()} data-fx="top" onChange={(event) => setTop(event.currentTarget.checked)} />{" "}
          top camera
        </label>
        <label style={{ display: "block" }}>
          <input type="checkbox" checked={depthFoam()} onChange={(event) => setDepthFoam(event.currentTarget.checked)} />{" "}
          depth foam
        </label>
        <button type="button" data-fx="sweep" onClick={() => (sweep.t = 0)} style={{ "margin-top": "8px", width: "100%" }}>
          sweep through cloud
        </button>
        <div style={{ "margin-top": "6px", opacity: "0.7" }}>or drag the mouse through any cloud</div>
      </div>
      <div style={{ position: "absolute", left: "50%", bottom: "64px", transform: "translateX(-50%)" }}>
        <LiquidMetalFrame intensity={intensity()}>
          <textarea
            rows="1"
            placeholder="Describe the project to delegate…"
            style={{
              width: "100%",
              border: "0",
              outline: "0",
              resize: "none",
              background: "transparent",
              color: "#1b2330",
              font: "15px/1.4 ui-sans-serif, system-ui, sans-serif",
              padding: "8px 2px",
            }}
          />
        </LiquidMetalFrame>
      </div>
    </div>
  )
}
