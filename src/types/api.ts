export type DriveMode = 'teleop' | 'auto'

export interface AppState {
  raspberryPiIp: string
  baseUrl: string
  connected: boolean
  enabled: boolean
  mode: DriveMode
  isLoading: boolean
}

export interface ApiRequestResult {
  ok: boolean
  httpStatus?: number
  body: unknown
  errorType?: 'network' | 'http' | 'api'
  errorMessage?: string
}

export type TerminalLineKind = 'request' | 'response' | 'error' | 'status'

export interface TerminalLine {
  kind: TerminalLineKind
  text: string
}

export interface TerminalEntry {
  id: string
  timestamp: string
  lines: TerminalLine[]
}
