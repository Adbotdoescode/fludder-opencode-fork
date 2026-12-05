// Small line icons for the chrome kit: 16px grid, 1.5px strokes, currentColor.
import type { JSX } from "solid-js"

export type IconName =
  | "plus"
  | "close"
  | "gear"
  | "home"
  | "chat"
  | "drop"
  | "chart"
  | "folder"
  | "replay"
  | "bolt"
  | "terminal"
  | "stop"
  | "trash"
  | "send"
  | "chevron"
  | "check"
  | "eye"
  | "agents"
  | "reset"

const PATHS: Record<IconName, () => JSX.Element> = {
  plus: () => <path d="M8 3.2v9.6M3.2 8h9.6" />,
  close: () => <path d="M4 4l8 8M12 4l-8 8" />,
  gear: () => (
    <g transform="scale(0.6667)" stroke-width="2.1">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  ),
  home: () => <path d="M2.5 7.4 8 2.8l5.5 4.6M4 6.4v6.4h8V6.4M6.7 12.8V9.4h2.6v3.4" />,
  chat: () => <path d="M2.6 4.2a1.4 1.4 0 0 1 1.4-1.4h8a1.4 1.4 0 0 1 1.4 1.4v5a1.4 1.4 0 0 1-1.4 1.4H7.4L4.6 13v-2.4H4a1.4 1.4 0 0 1-1.4-1.4z" />,
  drop: () => <path d="M8 2.2c2.3 2.7 3.7 4.7 3.7 6.7a3.7 3.7 0 0 1-7.4 0c0-2 1.4-4 3.7-6.7z" />,
  chart: () => <path d="M3 13V8.5M6.3 13V4.5M9.7 13V7M13 13V3" />,
  folder: () => <path d="M2.4 4.6a1 1 0 0 1 1-1h2.9l1.3 1.5h5a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1z" />,
  replay: () => <path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5M3.2 2.6v2.6h2.6M6.9 6.2v3.6L10 8z" />,
  bolt: () => <path d="M8.8 2 4 9h3.4l-.6 5L11.6 7H8.2z" />,
  terminal: () => (
    <>
      <rect x="2.2" y="3" width="11.6" height="10" rx="1.6" />
      <path d="M5 6.6 7 8.2 5 9.8M8.6 10h2.4" />
    </>
  ),
  stop: () => <rect x="4" y="4" width="8" height="8" rx="1.4" fill="currentColor" stroke="none" />,
  trash: () => <path d="M3.2 4.6h9.6M6.4 4.6V3.2h3.2v1.4M4.4 4.6l.6 8.2h6l.6-8.2M6.8 7v3.6M9.2 7v3.6" />,
  send: () => <path d="M8 12.6V3.4M4.2 7.2 8 3.4l3.8 3.8" />,
  chevron: () => <path d="M4.6 6.4 8 9.8l3.4-3.4" />,
  check: () => <path d="M3.4 8.4 6.6 11.4 12.6 4.8" />,
  eye: () => (
    <>
      <path d="M1.8 8S4.2 3.8 8 3.8 14.2 8 14.2 8 11.8 12.2 8 12.2 1.8 8 1.8 8z" />
      <circle cx="8" cy="8" r="1.8" />
    </>
  ),
  agents: () => (
    <>
      <circle cx="8" cy="3.8" r="1.6" />
      <circle cx="3.8" cy="12" r="1.6" />
      <circle cx="12.2" cy="12" r="1.6" />
      <path d="M8 5.4v2.4M8 7.8 4.4 10.5M8 7.8l3.6 2.7" />
    </>
  ),
  reset: () => <path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5M3.2 2.6v2.6h2.6" />,
}

export function ChromeIcon(props: { name: IconName; size?: number }) {
  return (
    <svg
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      style={{ flex: "none" }}
    >
      {PATHS[props.name]()}
    </svg>
  )
}
