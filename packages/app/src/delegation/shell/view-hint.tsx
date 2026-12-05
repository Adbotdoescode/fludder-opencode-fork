import { cameraMode, toggleCameraMode } from "../scene"
import "./toasts.css"

export function ViewHint() {
  return (
    <button type="button" class="ds-hint" onClick={() => toggleCameraMode()}>
      <span class="ds-hint-dot" />
      {cameraMode() === "top" ? "TOP VIEW · click the sky to tilt" : "STREET VIEW · click the sky to look down"}
    </button>
  )
}
