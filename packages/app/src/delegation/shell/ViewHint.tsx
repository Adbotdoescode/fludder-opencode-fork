import { cameraMode, setCameraMode } from "../scene/camera-mode"
import { ChromeIcon } from "../fx/chrome"

export function ViewHint() {
  return (
    <button class="cr cr-chip ds-hint" type="button" onClick={() => setCameraMode(cameraMode() === "top" ? "street" : "top")}>
      <ChromeIcon name="eye" size={13} />
      <span>
        <strong>{cameraMode() === "top" ? "Top view" : "Street view"}</strong>
        <span class="ds-hint-muted">{cameraMode() === "top" ? " · click the sky to tilt" : " · click the sky to look down"}</span>
      </span>
    </button>
  )
}
