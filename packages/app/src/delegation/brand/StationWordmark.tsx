import "./station-wordmark.css"

export function StationWordmark() {
  return (
    <div data-component="station-wordmark" aria-hidden="true" class="station-wordmark">
      <svg width="56" height="56" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path
          d="M20 40H44A9 9 0 0 0 45 22A13 13 0 0 0 20.5 20A10 10 0 0 0 20 40Z"
          stroke="currentColor"
          stroke-width="3.2"
          stroke-linejoin="round"
        />
        <path d="M26 47L23.5 54M42 47L39.5 54" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" />
        <path d="M34 47L31.5 54" stroke="#e5412d" stroke-width="3.2" stroke-linecap="round" />
      </svg>
      <div class="station-wordmark-title">Delegation Station</div>
      <div class="station-wordmark-caption">DISPATCH · DELEGATE · OBSERVE</div>
    </div>
  )
}
