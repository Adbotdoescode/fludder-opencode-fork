// Flood Fill chrome kit. Every component is a thin wrapper over the classes in chrome.css, which also work on
// plain elements (the scene's cloud tags are raw DOM and use "cr cr-chip" directly).
import "./chrome.css"
import { createEffect, createSignal, createUniqueId, For, onCleanup, Show, splitProps } from "solid-js"
import type { JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Portal } from "solid-js/web"
import { ChromeIcon } from "./icons"
import type { IconName } from "./icons"
import { startChromePointer } from "./pointer"

export { ChromeIcon } from "./icons"

export type { IconName } from "./icons"

startChromePointer()

export type ChromeTone = "neutral" | "ok" | "info" | "warn" | "danger"

function classes(...parts: (string | false | undefined)[]) {
  return parts.filter(Boolean).join(" ")
}

/** A pale chrome-rimmed surface. `glass` frosts whatever is behind it; `scroll` scrolls the content, not the rim. */
export function ChromePanel(
  props: JSX.HTMLAttributes<HTMLDivElement> & { glass?: boolean; grid?: boolean; lift?: boolean; flush?: boolean; still?: boolean; scroll?: boolean },
) {
  const [own, rest] = splitProps(props, ["glass", "grid", "lift", "flush", "still", "scroll", "class", "children"])

  return (
    <div
      {...rest}
      class={classes(
        "cr cr-panel",
        own.glass && "cr--glass",
        own.grid && "cr--grid",
        own.lift && "cr--lift",
        own.still && "cr--still",
        (own.flush || own.scroll) && "cr-panel--flush",
        own.class,
      )}
    >
      <Show when={own.scroll} fallback={own.children}>
        <div class="cr-scroll" data-scrollable style={{ height: "100%", padding: "var(--cr-s4)", "box-sizing": "border-box" }}>
          {own.children}
        </div>
      </Show>
    </div>
  )
}

/** primary = the one main action on a screen (dark chrome); ghost = everything else; danger = stop / delete. */
export function ChromeButton(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger"; size?: "sm" | "md"; icon?: IconName; block?: boolean },
) {
  const [own, rest] = splitProps(props, ["variant", "size", "icon", "block", "class", "children"])

  return (
    <button
      type="button"
      {...rest}
      class={classes(
        "cr cr-btn",
        own.variant === "primary" && "cr-btn--primary",
        own.variant === "danger" && "cr-btn--danger",
        own.size === "sm" && "cr-btn--sm",
        own.block && "cr-btn--block",
        own.class,
      )}
    >
      <Show when={own.icon}>{(name) => <ChromeIcon name={name()} size={own.size === "sm" ? 13 : 15} />}</Show>
      {own.children}
    </button>
  )
}

/** Round icon-only button. `plain` drops the rim for use inside a panel header. `label` is the accessible name. */
export function ChromeIconButton(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; plain?: boolean },
) {
  const [own, rest] = splitProps(props, ["icon", "label", "plain", "class"])

  return (
    <button
      type="button"
      {...rest}
      aria-label={own.label}
      title={own.label}
      class={classes("cr cr-icon-btn", own.plain && "cr-icon-btn--plain", own.class)}
    >
      <ChromeIcon name={own.icon} />
    </button>
  )
}

/** Small status pill: an optional coloured dot, then text. */
export function ChromeChip(props: { tone?: ChromeTone; dot?: boolean; pulse?: boolean; class?: string; title?: string; children: JSX.Element }) {
  return (
    <span class={classes("cr cr-chip", props.class)} title={props.title}>
      <Show when={props.dot ?? props.tone !== undefined}>
        <span class="cr-dot" data-tone={props.tone ?? "neutral"} data-pulse={props.pulse ? "true" : "false"} />
      </Show>
      <span>{props.children}</span>
    </span>
  )
}

/** Vertical tab stuck to the left or right screen edge. `top` is a CSS length, for example "26vh". */
export function ChromeTab(props: {
  side: "left" | "right"
  top: string
  label: string
  icon?: IconName
  active?: boolean
  badge?: string | number
  onClick: () => void
}) {
  return (
    <button
      type="button"
      class="cr cr-tab"
      data-side={props.side}
      data-active={props.active ? "true" : "false"}
      aria-pressed={props.active ?? false}
      style={{ top: props.top }}
      onClick={() => props.onClick()}
    >
      <Show when={props.icon}>{(name) => <ChromeIcon name={name()} size={14} />}</Show>
      {props.label}
      <Show when={props.badge !== undefined && props.badge !== 0 && props.badge !== ""}>
        <span class="cr-tab-badge">{props.badge}</span>
      </Show>
    </button>
  )
}

/** Labelled text / number field. All native input attributes pass through to the <input>. */
export function ChromeInput(props: JSX.InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string; mono?: boolean }) {
  const [own, rest] = splitProps(props, ["label", "hint", "mono", "class"])
  const id = createUniqueId()

  return (
    <label class={classes("cr-field", own.class)} for={id}>
      <Show when={own.label}>
        <span class="cr-field-label">{own.label}</span>
      </Show>
      <input {...rest} id={id} class={classes("cr-input", own.mono && "cr-input--mono")} />
      <Show when={own.hint}>
        <span class="cr-field-hint">{own.hint}</span>
      </Show>
    </label>
  )
}

/** On/off switch with a label and an optional one-line explanation. */
export function ChromeToggle(props: { checked: boolean; onChange: (next: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      class="cr-toggle"
      aria-checked={props.checked}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
    >
      <span class="cr-toggle-text">
        <span class="cr-field-label">{props.label}</span>
        <Show when={props.hint}>
          <span class="cr-field-hint">{props.hint}</span>
        </Show>
      </span>
      <span class="cr-toggle-track">
        <span class="cr cr-toggle-thumb" />
      </span>
    </button>
  )
}

/** Pick one of a few options; a liquid chrome thumb slides to the chosen one. */
export function ChromeSegmented<T extends string>(props: {
  options: { id: T; label: string; icon?: IconName; title?: string }[]
  value: T
  onChange: (id: T) => void
  label: string
  class?: string
}) {
  const [thumb, setThumb] = createStore({ x: 0, w: 0, ready: false })
  const items = new Map<string, HTMLButtonElement>()
  let root: HTMLDivElement | undefined

  const measure = () => {
    const el = items.get(props.value)

    if (!el || el.offsetWidth === 0) return
    setThumb({ x: el.offsetLeft, w: el.offsetWidth })
    // the first placement must not animate from the left edge
    requestAnimationFrame(() => setThumb("ready", true))
  }

  createEffect(() => {
    void props.value
    void props.options.length
    queueMicrotask(measure)
  })

  createEffect(() => {
    if (!root) return
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    onCleanup(() => observer.disconnect())
  })

  return (
    <div class={classes("cr-seg", props.class)} role="radiogroup" aria-label={props.label} ref={root}>
      <span
        class="cr cr-seg-thumb"
        data-ready={thumb.ready ? "true" : "false"}
        style={{ transform: `translateX(${thumb.x}px)`, width: `${thumb.w}px` }}
      />
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            role="radio"
            class="cr-seg-item"
            aria-checked={props.value === option.id}
            title={option.title}
            ref={(el) => items.set(option.id, el)}
            onClick={() => props.onChange(option.id)}
          >
            <Show when={option.icon}>{(name) => <ChromeIcon name={name()} size={14} />}</Show>
            {option.label}
          </button>
        )}
      </For>
    </div>
  )
}

/**
 * Dialog. Default: centred over a dimmed page, Escape or a click outside closes it.
 * `floating`: no dimming, the page stays usable, and the header drags the window around (used by the chat window).
 * `glass` frosts the scene behind the window only (never put a filter on the scene itself).
 */
export function ChromeModal(props: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  width?: number
  height?: number
  floating?: boolean
  glass?: boolean
  class?: string
  headerExtra?: JSX.Element
  footer?: JSX.Element
  children: JSX.Element
}) {
  const [drag, setDrag] = createStore({ x: 0, y: 0 })
  const titleId = createUniqueId()
  let panel: HTMLDivElement | undefined

  createEffect(() => {
    if (!props.open) return

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.stopPropagation()
      props.onClose()
    }

    window.addEventListener("keydown", onKey)
    queueMicrotask(() => panel?.focus({ preventScroll: true }))
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  const startDrag = (event: PointerEvent) => {
    if (!props.floating || event.button !== 0) return

    if (event.target instanceof Element && event.target.closest("button, input, select, textarea, a")) return
    const head = event.currentTarget as HTMLElement
    const origin = { x: event.clientX - drag.x, y: event.clientY - drag.y }
    head.setPointerCapture(event.pointerId)

    const move = (e: PointerEvent) => {
      const rect = panel?.getBoundingClientRect()

      if (!rect) return
      // keep at least a strip of the header on screen
      const dx = e.clientX - origin.x - drag.x
      const dy = e.clientY - origin.y - drag.y
      const nx = Math.min(window.innerWidth - 80 - rect.left, Math.max(80 - rect.right, dx))
      const ny = Math.min(window.innerHeight - 48 - rect.top, Math.max(-rect.top, dy))
      setDrag({ x: drag.x + nx, y: drag.y + ny })
    }

    const up = () => {
      head.removeEventListener("pointermove", move)
      head.removeEventListener("pointerup", up)
      head.removeEventListener("pointercancel", up)
    }

    head.addEventListener("pointermove", move)
    head.addEventListener("pointerup", up)
    head.addEventListener("pointercancel", up)
  }

  return (
    <Show when={props.open}>
      <Portal>
        <div
          class={classes("cr-modal-layer", props.floating ? "cr-modal-layer--floating" : "cr-modal-layer--dim")}
          onPointerDown={(event) => {
            if (props.floating || event.target !== event.currentTarget) return
            props.onClose()
          }}
        >
          <div
            ref={panel}
            class={classes("cr cr-modal cr--grid", props.glass && "cr--glass", props.class)}
            role="dialog"
            aria-modal={props.floating ? undefined : "true"}
            aria-labelledby={titleId}
            data-floating-overlay
            tabindex="-1"
            style={{
              "--cr-modal-w": props.width ? `${props.width}px` : undefined,
              "--cr-modal-h": props.height ? `${props.height}px` : undefined,
              height: props.height ? `${props.height}px` : undefined,
              translate: props.floating ? `${drag.x}px ${drag.y}px` : undefined,
            }}
          >
            <header class="cr-modal-head" data-drag={props.floating ? "true" : "false"} onPointerDown={startDrag}>
              <div class="cr-grow">
                <h2 class="cr-title" id={titleId}>
                  {props.title}
                </h2>
                <Show when={props.subtitle}>
                  <div class="cr-caption cr-truncate">{props.subtitle}</div>
                </Show>
              </div>
              {props.headerExtra}
              <ChromeIconButton icon="close" label="Close" plain onClick={() => props.onClose()} />
            </header>
            <div class="cr-modal-body cr-scroll" data-scrollable>
              {props.children}
            </div>
            <Show when={props.footer}>
              <footer class="cr-modal-foot">{props.footer}</footer>
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  )
}

/**
 * A small "?" button (or your own trigger) that opens an explanation. Hover or focus previews it, a click pins it.
 * Children are the explanation: plain paragraphs read best.
 */
export function ChromeTooltip(props: { label: string; width?: number; trigger?: JSX.Element; children: JSX.Element }) {
  const [state, setState] = createStore({ open: false, pinned: false, x: 0, y: 0 })
  let anchor: HTMLSpanElement | undefined
  let pop: HTMLDivElement | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined

  const place = () => {
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const width = Math.min(props.width ?? 320, window.innerWidth - 24)
    const height = pop?.offsetHeight ?? 0
    const centred = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left + rect.width / 2 - width / 2))
    const beside = Math.min(window.innerHeight - height - 12, Math.max(12, rect.top - 40))

    // below, else above, else to the side with room: the explanation must never cover the button it belongs to
    if (rect.bottom + 8 + height <= window.innerHeight - 12) return setState({ x: centred, y: rect.bottom + 8 })

    if (rect.top - 8 - height >= 12) return setState({ x: centred, y: rect.top - 8 - height })

    if (rect.right + 10 + width <= window.innerWidth - 12) return setState({ x: rect.right + 10, y: beside })
    setState({ x: Math.max(12, rect.left - 10 - width), y: beside })
  }

  const open = (pinned: boolean) => {
    clearTimeout(closeTimer)
    setState({ open: true, pinned: pinned || state.pinned })
    place()
    requestAnimationFrame(place)
  }

  const close = () => setState({ open: false, pinned: false })

  const closeSoon = () => {
    if (state.pinned) return
    clearTimeout(closeTimer)
    closeTimer = setTimeout(close, 140)
  }

  createEffect(() => {
    if (!state.open) return

    const onDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return

      if (anchor?.contains(event.target) || pop?.contains(event.target)) return
      close()
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close()
    }

    document.addEventListener("pointerdown", onDown)
    window.addEventListener("keydown", onKey)
    window.addEventListener("resize", place)
    onCleanup(() => {
      document.removeEventListener("pointerdown", onDown)
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("resize", place)
    })
  })

  onCleanup(() => clearTimeout(closeTimer))

  return (
    <>
      <span
        ref={anchor}
        style={{ display: "inline-flex" }}
        onPointerEnter={() => open(false)}
        onPointerLeave={closeSoon}
        onFocusIn={() => open(false)}
        onFocusOut={closeSoon}
        onClick={() => (state.open && state.pinned ? close() : open(true))}
      >
        <Show
          when={props.trigger}
          fallback={
            <button type="button" class="cr cr-icon-btn cr-help" aria-label={props.label} aria-expanded={state.open}>
              ?
            </button>
          }
        >
          {props.trigger}
        </Show>
      </span>
      <Show when={state.open}>
        <Portal>
          <div
            ref={pop}
            class="cr cr-pop"
            role="tooltip"
            data-floating-overlay
            style={{ left: `${state.x}px`, top: `${state.y}px`, "--cr-pop-w": props.width ? `${props.width}px` : undefined }}
            onPointerEnter={() => clearTimeout(closeTimer)}
            onPointerLeave={closeSoon}
          >
            <div class="cr-pop-body cr-scroll" data-scrollable>
              {props.children}
            </div>
          </div>
        </Portal>
      </Show>
    </>
  )
}

/** Empty state: an icon, one sentence that says what this place is for, and (optionally) the action to take. */
export function ChromeEmpty(props: { icon: IconName; title: string; children?: JSX.Element; action?: JSX.Element }) {
  return (
    <div class="cr-empty">
      <ChromeIcon name={props.icon} size={22} />
      <div class="cr-title">{props.title}</div>
      <Show when={props.children}>
        <div class="cr-body cr-muted" style={{ "max-width": "340px" }}>
          {props.children}
        </div>
      </Show>
      {props.action}
    </div>
  )
}

// kept so callers can show a transient "copied" / "saved" tick without their own timer plumbing
export function createFlash(ms = 1600) {
  const [on, setOn] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))

  return [
    on,
    () => {
      setOn(true)
      clearTimeout(timer)
      timer = setTimeout(() => setOn(false), ms)
    },
  ] as const
}
