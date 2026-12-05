// Iroquois Ridge campus from github.com/AenXeros/iroquois-ridge-3d (procedural model; street/building outlines © OpenStreetMap contributors, ODbL).
// Cropped to a square around the school, greenspace stripped, materials tuned for a light-weight realistic look.
import {
  Box3,
  BufferAttribute,
  Color,
  Group,
  type InstancedMesh,
  Matrix4,
  type Mesh,
  type MeshStandardMaterial,
  Vector3,
} from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import glbUrl from "./data/iroquois-ridge.glb?url"
import type { City } from "./city"

export const CITY_SCALE = 1.6

// Centre of the main school building in model coordinates (brick/stone bounding box).
const SCHOOL_X = -39

const SCHOOL_Z = 32

const FLOOD_HALF = 1400

// Crop radius in model units. The crop runs on gltf model coordinates before the group scales them,
// so dividing by CITY_SCALE keeps the same world extent (FLOOD_HALF) on screen.
const RADIUS = FLOOD_HALF / CITY_SCALE

// Nothing is removed; kept as a hook for trimming the model later.
const DROP_MATERIALS = new Set<string>()

// Light PBR tuning per material name: [roughness, metalness].
const TUNE: Record<string, [number, number]> = {
  glass: [0.06, 0.9],
  skyglass: [0.06, 0.9],
  houseGlass: [0.12, 0.7],
  carGlass: [0.08, 0.8],
  metal: [0.35, 0.8],
  metalPanel: [0.4, 0.7],
  metalRoof: [0.45, 0.6],
  chrome: [0.15, 1],
  carPaint: [0.3, 0.4],
  frame: [0.4, 0.6],
  solar: [0.2, 0.5],
  brick: [0.92, 0],
  stone: [0.85, 0],
  roof: [0.8, 0.05],
  roofWhite: [0.7, 0],
  asphalt: [0.95, 0],
  road: [0.95, 0],
  concrete: [0.9, 0],
}

/** The square every city fills, hero at the centre. The flood plane and the camera are set up for this box. */
export function cityBounds() {
  return new Box3(new Vector3(-FLOOD_HALF, -0.2, -FLOOD_HALF), new Vector3(FLOOD_HALF, 30 * CITY_SCALE, FLOOD_HALF))
}

export function buildGlbCity(): City & { ready: Promise<void> } {
  const object3D = new Group()
  let disposed = false
  // recentre so the school sits at the world origin, under the delegator cloud
  object3D.scale.setScalar(CITY_SCALE)
  object3D.position.set(-SCHOOL_X * CITY_SCALE, 0, -SCHOOL_Z * CITY_SCALE)
  // The campus never moves: its matrices are computed once (again when the model lands) and then left alone,
  // so a frame does not recompose the transforms of ~170 nodes that cannot change.
  object3D.updateMatrix()
  object3D.matrixAutoUpdate = false

  const ready = new GLTFLoader().loadAsync(glbUrl).then((gltf) => {
    gltf.scene.updateMatrixWorld(true)
    const drop: Mesh[] = []
    gltf.scene.traverse((node) => {
      const mesh = node as Mesh

      if (!mesh.isMesh) return
      const material = mesh.material as MeshStandardMaterial

      if (DROP_MATERIALS.has(material.name)) return void drop.push(mesh)

      if ((mesh as InstancedMesh).isInstancedMesh) cropInstances(mesh as InstancedMesh)
      else cropTriangles(mesh)
      const tune = TUNE[material.name]

      if (tune && material.isMeshStandardMaterial) {
        material.roughness = tune[0]
        material.metalness = tune[1]
      }

      mesh.castShadow = true
      mesh.receiveShadow = true
    })
    drop.forEach((mesh) => {
      mesh.removeFromParent()
      mesh.geometry.dispose()
    })
    object3D.add(gltf.scene)
    object3D.updateMatrixWorld(true)
    gltf.scene.traverse((node) => {
      node.matrixAutoUpdate = false
    })

    // the location was switched while the model was still loading: nobody will dispose it later
    if (disposed) release()
  })

  function release() {
    object3D.traverse((node) => {
      const mesh = node as Mesh

      if (!mesh.isMesh) return
      mesh.geometry.dispose()
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      materials.forEach((material) => material.dispose())
    })
  }

  return {
    object3D,
    bounds: cityBounds(),
    schoolCenter: new Vector3(0, 0, 0),
    ready,
    dispose() {
      disposed = true
      release()
    },
  }
}

// square crop so the flood plane (a box) lines up with the ground edge
const inside = (x: number, z: number) => Math.abs(x - SCHOOL_X) <= RADIUS && Math.abs(z - SCHOOL_Z) <= RADIUS

function cropTriangles(mesh: Mesh) {
  const geometry = mesh.geometry
  const position = geometry.getAttribute("position")
  const index = geometry.index ? Array.from(geometry.index.array) : Array.from({ length: position.count }, (_, i) => i)
  const world = mesh.matrixWorld
  const v = new Vector3()
  const kept: number[] = []

  for (let t = 0; t < index.length; t += 3) {
    const cx = (position.getX(index[t]) + position.getX(index[t + 1]) + position.getX(index[t + 2])) / 3
    const cy = (position.getY(index[t]) + position.getY(index[t + 1]) + position.getY(index[t + 2])) / 3
    const cz = (position.getZ(index[t]) + position.getZ(index[t + 1]) + position.getZ(index[t + 2])) / 3
    v.set(cx, cy, cz).applyMatrix4(world)

    if (inside(v.x, v.z)) kept.push(index[t], index[t + 1], index[t + 2])
  }

  const IndexArray = position.count > 65535 ? Uint32Array : Uint16Array
  geometry.setIndex(new BufferAttribute(new IndexArray(kept), 1))
  geometry.computeBoundingSphere()
}

function cropInstances(mesh: InstancedMesh) {
  const m = new Matrix4()
  const p = new Vector3()
  let write = 0

  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m)
    p.setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld)

    if (!inside(p.x, p.z)) continue

    if (write !== i) {
      mesh.setMatrixAt(write, m)

      if (mesh.instanceColor) {
        const c = new Color()
        mesh.getColorAt(i, c)
        mesh.setColorAt(write, c)
      }
    }

    write++
  }

  mesh.count = write
  mesh.instanceMatrix.needsUpdate = true

  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  mesh.computeBoundingSphere()
}
