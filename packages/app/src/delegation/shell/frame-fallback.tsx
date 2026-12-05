import type { JSX } from "solid-js"

export function LiquidMetalFrame(props: { children: JSX.Element; intensity?: number }) {
  return <div class="ds-frame-fallback">{props.children}</div>
}
