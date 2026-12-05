// PLACEHOLDER — Domain D replaces. Props frozen in ../contracts.ts (LiquidMetalFrameProps).
import type { LiquidMetalFrameProps } from "../contracts"

export function LiquidMetalFrame(props: LiquidMetalFrameProps) {
  return (
    <div style={{ "border-radius": "28px", border: "1px solid #c9ccd2", background: "#f4f5f7", padding: "12px", "box-shadow": "0 10px 40px rgba(0,0,0,.12)" }}>
      {props.children}
    </div>
  )
}
