import type { ChangeEvent } from 'react'

type ConnectionPanelProps = {
  draftIp: string
  connected: boolean
  baseUrl: string
  isLoading: boolean
  buttonLabel: string
  validationError: string | null
  onDraftIpChange: (value: string) => void
  onSetIp: () => void
}

function ConnectionPanel({
  draftIp,
  connected,
  baseUrl,
  isLoading,
  buttonLabel,
  validationError,
  onDraftIpChange,
  onSetIp,
}: ConnectionPanelProps) {
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onDraftIpChange(event.target.value)
  }

  return (
    <section className="panel panel--connection" aria-labelledby="connection-title">
      <div className="panel__header">
        <div>
          <p className="panel__eyebrow">CONNECTION</p>
          <h2 id="connection-title">Raspberry Pi</h2>
        </div>
        <span className="panel__code">HTTP / 8000</span>
      </div>

      <div className="fieldGroup">
        <label className="fieldLabel" htmlFor="raspberry-pi-ip">
          Target address
        </label>
        <div className="inputShell">
          <input
            id="raspberry-pi-ip"
            className="textInput"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            value={draftIp}
            onChange={handleChange}
            placeholder="192.168.1.155"
            aria-describedby="connection-hint connection-error"
          />
          <button type="button" className="miniButton" onClick={onSetIp} disabled={isLoading}>
            {buttonLabel}
          </button>
        </div>
      </div>

      <div className="connectionInfo">
        <div>
          <span className="connectionInfo__label">Base URL</span>
          <code className="connectionInfo__value">{baseUrl}</code>
        </div>

        <div className={`connectionPill ${connected ? 'connectionPill--online' : 'connectionPill--offline'}`}>
          {connected ? 'ONLINE' : 'OFFLINE'}
        </div>
      </div>

      <p id="connection-hint" className="panel__hint">
        IPv4 or hostname. Port 8000 is fixed for the FastAPI bridge.
      </p>

      {validationError ? (
        <p id="connection-error" className="panel__error" role="alert">
          {validationError}
        </p>
      ) : null}
    </section>
  )
}

export default ConnectionPanel
