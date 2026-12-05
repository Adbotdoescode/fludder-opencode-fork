// The map the engine serves for a built location (GET /locations/{id}/scene, written by engine/locations.py).
// Everything is in metres on a flat plane centred on the hero building: x east, y north. Outlines are flat
// [x0, y0, x1, y1, ...] arrays, not closed. Data © OpenStreetMap contributors (ODbL).

export type SceneUse = "residential" | "commercial" | "civic" | "industrial" | "minor"

export type SceneColors = { wall: string; roof: string }

export type SceneBuilding = {
  p: number[]
  /** courtyards */
  holes?: number[][]
  /** real height of the top, in metres */
  h: number
  /** height of the underside for parts that start above the ground */
  min?: number
  use: SceneUse
  roof: "flat" | "pitched" | "dome" | "pyramid"
  /** massing picked by the agent for the hero and other landmarks */
  shape?: "block" | "tower" | "spire" | "dome"
  hero?: boolean
  /** a building:part, i.e. one volume of a building mapped in 3D */
  part?: boolean
  /** colours for this building alone (agent landmark or OpenStreetMap colour tags) */
  wall?: string
  top?: string
  name?: string
}

export type SceneRoad = {
  k: "major" | "minor" | "service" | "path" | "rail" | "stream"
  /** half width in metres */
  w: number
  p: number[]
}

export type SceneArea = {
  k: "park" | "wood" | "water" | "pitch" | "parking" | "sand" | "grounds" | "farm" | "plaza"
  p: number[]
  holes?: number[][]
  sport?: string
}

export type LocationScene = {
  version: 1
  id: string
  name: string
  attribution: string
  /** buildings and trees are mapped out to this distance from the hero; roads and land cover go further */
  radius: number
  contextRadius: number
  character: "urban" | "suburban" | "campus" | "rural" | "industrial"
  hero: { name: string; height: number }
  palette: Record<SceneUse | "tower" | "hero", SceneColors> & { ground: string }
  buildings: SceneBuilding[]
  roads: SceneRoad[]
  areas: SceneArea[]
  /** mapped single trees as flat [x0, y0, x1, y1, ...] */
  trees: number[]
}
