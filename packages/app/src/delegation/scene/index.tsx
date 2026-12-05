// PLACEHOLDER — Domain C replaces this file. Exports frozen in ../contracts.ts ("Module locations").
import { createSignal } from "solid-js"
import type { CameraMode } from "../contracts"

const [mode, setMode] = createSignal<CameraMode>("top")
export const cameraMode = mode
export function toggleCameraMode() {
  setMode((m) => (m === "top" ? "street" : "top"))
}

export function DelegationScene() {
  return <div style={{ position: "fixed", inset: "0", background: "linear-gradient(#9cc7ef,#e6f0f7)", "z-index": "0" }} />
}
