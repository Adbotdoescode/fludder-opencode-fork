import { type ComponentProps } from "solid-js"
import { Logo } from "../../components/logo"

export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  return <Logo class={props.class} />
}
