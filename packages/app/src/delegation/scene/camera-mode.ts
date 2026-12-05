import { createSignal } from "solid-js"
export const [cameraMode, setCameraMode] = createSignal<"top"|"street">("top")
