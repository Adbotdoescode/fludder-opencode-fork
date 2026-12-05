import { type ComponentProps } from "solid-js"

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M20 40H44A9 9 0 0 0 45 22A13 13 0 0 0 20.5 20A10 10 0 0 0 20 40Z"
        stroke="currentColor"
        stroke-width="3.2"
        stroke-linejoin="round"
      />
      <path d="M26 47L23.5 54M34 47L31.5 54M42 47L39.5 54" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M20 40H44A9 9 0 0 0 45 22A13 13 0 0 0 20.5 20A10 10 0 0 0 20 40Z"
        stroke="currentColor"
        stroke-width="3.2"
        stroke-linejoin="round"
      />
      <path d="M26 47L23.5 54M34 47L31.5 54M42 47L39.5 54" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" />
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 420 64"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <g>
        <path
          d="M20 40H44A9 9 0 0 0 45 22A13 13 0 0 0 20.5 20A10 10 0 0 0 20 40Z"
          stroke="currentColor"
          stroke-width="3.2"
          stroke-linejoin="round"
        />
        <path d="M26 47L23.5 54M34 47L31.5 54M42 47L39.5 54" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" />
      </g>
      <text
        x="80"
        y="41"
        fill="currentColor"
        font-family="ui-monospace, 'SF Mono', Menlo, monospace"
        font-size="22"
        font-weight="600"
        letter-spacing="4.5"
      >
        DELEGATION STATION
      </text>
    </svg>
  )
}
