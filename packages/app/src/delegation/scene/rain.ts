import {
  BoxGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from "three"

export type RainEmitter = { x: number; y: number; z: number; radius: number; intensity: number }

export type Rain = {
  object3D: InstancedMesh
  setEmitters(list: RainEmitter[]): void
  update(dt: number, surfaceY: number, onHit: (x: number, y: number, z: number) => void): void
  dispose(): void
}

const WIND = new Vector3(4, 0, 2)
const FALL = 85
const TILT = new Quaternion().setFromUnitVectors(
  new Vector3(0, 1, 0),
  new Vector3(-WIND.x, FALL, -WIND.z).normalize(),
)

export function createRain(maxDrops = 4000): Rain {
  const geometry = new BoxGeometry(0.25, 7, 0.25)
  const material = new MeshBasicMaterial({
    color: 0x9fb4c8,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  })
  const object3D = new InstancedMesh(geometry, material, maxDrops)
  object3D.frustumCulled = false
  object3D.instanceMatrix.setUsage(DynamicDrawUsage)

  const px = new Float32Array(maxDrops)
  const py = new Float32Array(maxDrops)
  const pz = new Float32Array(maxDrops)
  const vy = new Float32Array(maxDrops)
  const alive = new Uint8Array(maxDrops)

  const zero = new Matrix4().makeScale(0, 0, 0)
  const matrix = new Matrix4()
  const position = new Vector3()
  const unit = new Vector3(1, 1, 1)

  for (let i = 0; i < maxDrops; i++) object3D.setMatrixAt(i, zero)

  let emitters: RainEmitter[] = []

  return {
    object3D,
    setEmitters(list) {
      emitters = list
    },
    update(dt, surfaceY, onHit) {
      let aliveCount = 0
      for (let i = 0; i < maxDrops; i++) aliveCount += alive[i]

      const total = emitters.reduce((sum, e) => sum + e.intensity, 0)
      const target = Math.min(maxDrops, Math.round(total * 700))
      const toSpawn = Math.min(target - aliveCount, 120)

      if (total > 0 && toSpawn > 0) {
        let spawned = 0
        for (let i = 0; i < maxDrops && spawned < toSpawn; i++) {
          if (alive[i]) continue
          let pick = Math.random() * total
          let emitter = emitters[0]
          for (const candidate of emitters) {
            emitter = candidate
            if (pick < candidate.intensity) break
            pick -= candidate.intensity
          }
          const r = emitter.radius * 0.8 * Math.sqrt(Math.random())
          const angle = Math.random() * Math.PI * 2
          px[i] = emitter.x + Math.cos(angle) * r
          pz[i] = emitter.z + Math.sin(angle) * r
          py[i] = emitter.y - Math.random() * 4
          vy[i] = FALL * (0.85 + Math.random() * 0.3)
          alive[i] = 1
          spawned++
        }
      }

      for (let i = 0; i < maxDrops; i++) {
        if (!alive[i]) continue
        py[i] -= vy[i] * dt
        px[i] += WIND.x * dt
        pz[i] += WIND.z * dt
        if (py[i] <= surfaceY) {
          onHit(px[i], surfaceY, pz[i])
          alive[i] = 0
          object3D.setMatrixAt(i, zero)
          continue
        }
        position.set(px[i], py[i], pz[i])
        matrix.compose(position, TILT, unit)
        object3D.setMatrixAt(i, matrix)
      }

      object3D.instanceMatrix.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
