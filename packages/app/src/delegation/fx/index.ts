// Domain D — premium visuals. Signatures are frozen in ../contracts.ts.
import type { CreateCloud, CreateFloodWater, LiquidMetalFrameComponent } from "../contracts"
import { createCloud } from "./cloud"
import { createFloodWater } from "./flood"
import { LiquidMetalFrame } from "./liquid-metal-frame"

createCloud satisfies CreateCloud
// The flood handle also carries an optional extra, `setFoamObstacles(boxes)`: the scene may pass building boxes
// to get foam along their walls. See FloodWaterHandle.
createFloodWater satisfies CreateFloodWater
LiquidMetalFrame satisfies LiquidMetalFrameComponent

export { createCloud, createFloodWater, LiquidMetalFrame }
export { CLOUD_SUN } from "./cloud"
export type { FloodWaterHandle } from "./flood"
