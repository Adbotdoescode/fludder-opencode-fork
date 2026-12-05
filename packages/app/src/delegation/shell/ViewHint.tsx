import { cameraMode, setCameraMode } from "../scene/camera-mode"
import "./toasts.css"

export function ViewHint() {
  return (
    <button
      class="dst-hint"
      type="button"
      onClick={() => setCameraMode(cameraMode() === "top" ? "street" : "top")}
    >
      <strong>{cameraMode() === "top" ? "TOP VIEW" : "STREET VIEW"}</strong>
      <span class="dst-hint-muted">
        {cameraMode() === "top" ? " · click the sky to tilt" : " · click the sky to look down"}
      </span>
    </button>
  )
}
