import { useEffect, useRef, useState } from 'react'
import ApiTerminal from './components/ApiTerminal'
import ConnectionPanel from './components/ConnectionPanel'
import DrivePanel from './components/DrivePanel'
import Header from './components/Header'
import JoyConPanel from './components/JoyConPanel'
import { buildBaseUrl, checkConnection, normalizeConnectionTarget, setEnabled, setMode } from './api/client'
import type { ApiRequestResult, AppState, DriveMode, TerminalEntry, TerminalLine } from './types/api'
import './App.css'

const DEFAULT_HOST = '192.168.1.155'
const STORAGE_KEY = 'trolley.driverstation.raspberryPiIp'
const MAX_LOG_ENTRIES = 5

type PendingAction = 'checking-connection' | 'enabling' | 'disabling' | 'changing-mode' | null

function formatTimestamp(date = new Date()) {
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  const seconds = String(date.getSeconds()).padStart(2, '0')
  return `${hours}:${minutes}:${seconds}`
}

function readStoredIp() {
  if (typeof window === 'undefined') {
    return DEFAULT_HOST
  }

  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)?.trim()
    if (!stored) {
      return DEFAULT_HOST
    }

    const normalized = normalizeConnectionTarget(stored)
    return normalized.ok ? normalized.value : DEFAULT_HOST
  } catch {
    return DEFAULT_HOST
  }
}

function persistIp(value: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // Ignore storage failures on locked-down browsers.
  }
}

function makeId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function stringifyBody(body: unknown) {
  if (body === null) {
    return 'null'
  }

  if (typeof body === 'string') {
    return body
  }

  if (typeof body === 'undefined') {
    return 'undefined'
  }

  if (typeof body === 'object') {
    try {
      return JSON.stringify(body, null, 2)
    } catch {
      return String(body)
    }
  }

  return String(body)
}

function hasRenderableBody(body: unknown) {
  if (body === null || typeof body === 'undefined') {
    return false
  }

  if (typeof body === 'string') {
    return body.trim().length > 0
  }

  return true
}

function buildTerminalEntry(requestLine: string, result: ApiRequestResult): TerminalEntry {
  const lines: TerminalLine[] = [{ kind: 'request', text: `> ${requestLine}` }]

  if (result.ok) {
    lines.push({
      kind: 'response',
      text: `< HTTP ${result.httpStatus ?? 200}`,
    })

    if (hasRenderableBody(result.body)) {
      lines.push({
        kind: 'response',
        text: `< ${stringifyBody(result.body)}`,
      })
    }

    return {
      id: makeId(),
      timestamp: formatTimestamp(),
      lines,
    }
  }

  if (result.errorType === 'http') {
    lines.push({
      kind: 'error',
      text: `< HTTP ${result.httpStatus ?? 'ERROR'}`,
    })

    if (result.errorMessage) {
      lines.push({
        kind: 'error',
        text: `< ${result.errorMessage}`,
      })
    }

    if (hasRenderableBody(result.body)) {
      lines.push({
        kind: 'error',
        text: `< ${stringifyBody(result.body)}`,
      })
    }
  } else if (result.errorType === 'api') {
    lines.push({
      kind: 'error',
      text: `< HTTP ${result.httpStatus ?? 200}`,
    })
    lines.push({
      kind: 'error',
      text: '< REQUEST FAILED',
    })
    if (result.errorMessage) {
      lines.push({
        kind: 'error',
        text: `< ${result.errorMessage}`,
      })
    }
    if (hasRenderableBody(result.body)) {
      lines.push({
        kind: 'error',
        text: `< ${stringifyBody(result.body)}`,
      })
    }
  } else {
    lines.push({
      kind: 'error',
      text: '< NETWORK ERROR',
    })
    if (result.errorMessage) {
      lines.push({
        kind: 'error',
        text: `< ${result.errorMessage}`,
      })
    }
  }

  return {
    id: makeId(),
    timestamp: formatTimestamp(),
    lines,
  }
}

function App() {
  const [draftIp, setDraftIp] = useState(readStoredIp)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([])
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)
  const [appState, setAppState] = useState<AppState>(() => {
    const raspberryPiIp = readStoredIp()
    return {
      raspberryPiIp,
      baseUrl: buildBaseUrl(raspberryPiIp),
      connected: false,
      enabled: false,
      mode: 'teleop',
      isLoading: false,
    }
  })

  const didBootProbe = useRef(false)

  useEffect(() => {
    document.title = 'TROLLEY DRIVER STATION'
  }, [])

  useEffect(() => {
    persistIp(appState.raspberryPiIp)
  }, [appState.raspberryPiIp])

  const pushTerminalEntry = (entry: TerminalEntry) => {
    setTerminalEntries((current) => [...current, entry].slice(-MAX_LOG_ENTRIES))
  }

  const finalizeConnectionState = (result: ApiRequestResult) => {
    setAppState((current) => ({
      ...current,
      connected: result.errorType === 'network' ? false : true,
      isLoading: false,
    }))
    setPendingAction(null)
  }

  async function runConnectionCheck(baseUrl: string) {
    setPendingAction('checking-connection')
    setAppState((current) => ({
      ...current,
      isLoading: true,
    }))

    const result = await checkConnection(baseUrl)
    pushTerminalEntry(buildTerminalEntry('GET /api/status', result))
    finalizeConnectionState(result)
  }

  async function handleSetIp() {
    const normalized = normalizeConnectionTarget(draftIp)

    if (!normalized.ok) {
      setValidationError(normalized.errorMessage ?? 'Invalid address.')
      return
    }

    setValidationError(null)
    setPendingAction('checking-connection')

    const nextBaseUrl = buildBaseUrl(normalized.value)
    setAppState((current) => ({
      ...current,
      raspberryPiIp: normalized.value,
      baseUrl: nextBaseUrl,
      isLoading: true,
    }))

    const result = await checkConnection(nextBaseUrl)
    pushTerminalEntry(buildTerminalEntry('GET /api/status', result))
    finalizeConnectionState(result)
  }

  async function handleToggleEnabled() {
    if (appState.isLoading) {
      return
    }

    const nextEnabled = !appState.enabled
    const action: PendingAction = nextEnabled ? 'enabling' : 'disabling'
    setPendingAction(action)
    setAppState((current) => ({
      ...current,
      isLoading: true,
    }))

    const result = await setEnabled(appState.baseUrl, nextEnabled)
    pushTerminalEntry(
      buildTerminalEntry(`POST /api/enable?enabled=${String(nextEnabled)}`, result),
    )

    setAppState((current) => ({
      ...current,
      connected: result.errorType === 'network' ? false : true,
      enabled: result.ok ? nextEnabled : current.enabled,
      isLoading: false,
    }))
    setPendingAction(null)
  }

  async function handleModeChange(nextMode: DriveMode) {
    if (appState.isLoading || nextMode === appState.mode) {
      return
    }

    setPendingAction('changing-mode')
    setAppState((current) => ({
      ...current,
      isLoading: true,
    }))

    const result = await setMode(appState.baseUrl, nextMode)
    pushTerminalEntry(buildTerminalEntry(`POST /api/mode?mode=${nextMode}`, result))

    setAppState((current) => ({
      ...current,
      connected: result.errorType === 'network' ? false : true,
      mode: result.ok ? nextMode : current.mode,
      isLoading: false,
    }))
    setPendingAction(null)
  }

  useEffect(() => {
    if (didBootProbe.current) {
      return
    }

    didBootProbe.current = true
    void runConnectionCheck(appState.baseUrl)
  }, [appState.baseUrl])

  const busyLabel =
    pendingAction === 'enabling'
      ? 'ENABLING...'
      : pendingAction === 'disabling'
        ? 'DISABLING...'
        : pendingAction === 'changing-mode'
          ? 'CHANGING...'
          : null

  const connectionButtonLabel = pendingAction === 'checking-connection' ? 'CHECKING...' : 'SET'

  return (
    <main className="appShell">
      <Header connected={appState.connected} baseUrl={appState.baseUrl} />

      <div className="dashboard">
        <section className="leftColumn" aria-label="Robot controls">
          <ConnectionPanel
            draftIp={draftIp}
            connected={appState.connected}
            baseUrl={appState.baseUrl}
            isLoading={appState.isLoading}
            buttonLabel={connectionButtonLabel}
            validationError={validationError}
            onDraftIpChange={(value) => {
              setDraftIp(value)
              if (validationError) {
                setValidationError(null)
              }
            }}
            onSetIp={() => {
              void handleSetIp()
            }}
          />

          <div className="stack">
            <DrivePanel
              enabled={appState.enabled}
              mode={appState.mode}
              isLoading={appState.isLoading}
              loadingLabel={busyLabel}
              onToggleEnabled={() => {
                void handleToggleEnabled()
              }}
              onModeChange={(mode) => {
                void handleModeChange(mode)
              }}
            />

            <JoyConPanel host={appState.raspberryPiIp} driveEnabled={appState.enabled} />
          </div>
        </section>

        <section className="rightColumn" aria-label="API log">
          <ApiTerminal
            entries={terminalEntries}
            onClear={() => {
              setTerminalEntries([])
            }}
          />
        </section>
      </div>
    </main>
  )
}

export default App
