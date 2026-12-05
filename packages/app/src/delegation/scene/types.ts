// Domain C internal module interfaces. World units are meters; +Y is up; ground is y = 0.
import type * as THREE from "three"
import type { CloudHandle, NodeState } from "../contracts"

// ── City (city.ts) ────────────────────────────────────────────────────────────
/** Compact GeoJSON stored at scene/data/iroquois-ridge.geojson. Coordinates are [lon, lat]. */
export type CityFeatureKind =
  | "school" // the hero school building
  | "building"
  | "road" // LineString, prop hw = highway value
  | "path" // LineString footway/cycleway/service
  | "field" // sports pitch / park / grass / recreation ground (Polygon)
  | "track" // running track (Polygon)
  | "parking" // Polygon
  | "grounds" // school grounds polygon (amenity=school)
  | "wood" // Polygon
  | "water" // Polygon
  | "tree" // Point
export type CityFeature = {
  type: "Feature"
  properties: { k: CityFeatureKind; name?: string; lv?: number; hw?: string }
  geometry:
    | { type: "Polygon"; coordinates: number[][][] }
    | { type: "LineString"; coordinates: number[][] }
    | { type: "Point"; coordinates: number[] }
}
export type CityGeoJSON = { type: "FeatureCollection"; origin: [number, number]; features: CityFeature[] }

export type CityResult = {
  group: THREE.Group
  /** Ground-level bounds of the city in world meters (min.y = 0) */
  bounds: THREE.Box3
  /** One axis-aligned box per extruded building (world space) */
  buildingBoxes: THREE.Box3[]
  /** World-space center of the school building at ground level */
  schoolCenter: THREE.Vector3
  dispose(): void
}

// ── Clouds (clouds.ts) ────────────────────────────────────────────────────────
export type ManagedCloud = {
  id: string
  role: NodeState["role"]
  handle: CloudHandle
  /** Condensation progress 0..1 (0 = invisible clear sky, 1 = fully formed) */
  appear: number
  /** Eased rain intensity 0..1 currently applied to the handle */
  rain: number
}

// ── Rain (rain.ts) ────────────────────────────────────────────────────────────
export type RainEmitter = {
  /** World x/z of the cloud center */
  x: number
  z: number
  /** World y of the cloud underside where drops start */
  baseHeight: number
  /** Horizontal radius drops are spread over */
  radius: number
  /** 0..1 */
  intensity: number
}
