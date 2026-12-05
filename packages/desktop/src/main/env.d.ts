interface ImportMetaEnv {
  readonly OPENCODE_CHANNEL: string
  readonly OPENCODE_VERSION?: string
  readonly DELEGATION_STATION_REPO?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
