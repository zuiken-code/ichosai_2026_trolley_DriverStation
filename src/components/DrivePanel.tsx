import type { ChangeEvent } from 'react'
import type { DriveMode } from '../types/api'

type DrivePanelProps = {
  enabled: boolean
  mode: DriveMode
  isLoading: boolean
  loadingLabel: string | null
  onToggleEnabled: () => void
  onModeChange: (mode: DriveMode) => void
}

function DrivePanel({
  enabled,
  mode,
  isLoading,
  loadingLabel,
  onToggleEnabled,
  onModeChange,
}: DrivePanelProps) {
  const handleModeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    onModeChange(event.target.value as DriveMode)
  }

  return (
    <section className="panel panel--drive" aria-labelledby="drive-title">
      <div className="panel__header">
        <div>
          <p className="panel__eyebrow">DRIVE CONTROL</p>
          <h2 id="drive-title">Command State</h2>
        </div>
        <span className="panel__code">REMOTE</span>
      </div>

      <button
        type="button"
        className={`driveButton ${enabled ? 'driveButton--enabled' : 'driveButton--disabled'}`}
        onClick={onToggleEnabled}
        disabled={isLoading}
        aria-pressed={enabled}
      >
        <span className="driveButton__inner">
          <span className="driveButton__status">{loadingLabel ?? (enabled ? 'ENABLED' : 'DISABLED')}</span>
          <span className="driveButton__hint">
            {enabled ? 'Press to disable drive output' : 'Press to enable drive output'}
          </span>
        </span>
      </button>

      <div className="fieldGroup fieldGroup--mode">
        <label className="fieldLabel" htmlFor="drive-mode">
          Operation mode
        </label>
        <div className="selectShell">
          <select
            id="drive-mode"
            className="selectInput"
            value={mode}
            onChange={handleModeChange}
            disabled={isLoading}
            aria-busy={isLoading}
          >
            <option value="teleop">TELEOP</option>
            <option value="auto">AUTO</option>
          </select>
        </div>
      </div>

      <div className="modeSummary">
        <span className="modeSummary__label">Current mode</span>
        <span className="modeSummary__value">{mode.toUpperCase()}</span>
      </div>
    </section>
  )
}

export default DrivePanel
