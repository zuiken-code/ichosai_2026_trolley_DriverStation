import { useJoyConTeleop } from '../teleop/useJoyConTeleop'

type JoyConPanelProps = {
  host: string
  driveEnabled: boolean
}

function formatAxis(value: number) {
  return value.toFixed(2).padStart(5, ' ')
}

/**
 * The one line that tells the operator what to do next.
 *
 * Ordered by what blocks driving first, so the message always names the
 * nearest obstacle rather than the most interesting one.
 */
function statusLine(status: ReturnType<typeof useJoyConTeleop>['status'], driveEnabled: boolean) {
  if (!status.supported) {
    return { text: status.unavailableReason, tone: 'warn' as const }
  }

  if (status.linkState === 'idle') {
    return { text: 'No controller. Press PAIR and pick the Joy-Con.', tone: 'idle' as const }
  }

  if (status.linkState === 'connecting') {
    return { text: 'Switching the controller into full mode...', tone: 'idle' as const }
  }

  if (status.linkState === 'error') {
    return { text: status.message || 'The controller link failed.', tone: 'warn' as const }
  }

  if (!status.calibrated) {
    return { text: 'Stick orientation unknown. Run STICK SETUP.', tone: 'warn' as const }
  }

  if (!status.socketConnected) {
    return { text: 'No teleop socket. Check the robot address.', tone: 'warn' as const }
  }

  if (!status.teleop.muxAvailable) {
    return { text: 'cmd_vel_mux is not running on the robot.', tone: 'warn' as const }
  }

  if (!status.teleop.driver) {
    return { text: 'No control. Hold a button for one second to take it.', tone: 'idle' as const }
  }

  if (!driveEnabled) {
    return { text: 'Drive output is disabled. Enable it above.', tone: 'warn' as const }
  }

  if (status.needsRearm) {
    return { text: 'Release the button and press it again.', tone: 'warn' as const }
  }

  if (status.driving) {
    return { text: 'DRIVING', tone: 'active' as const }
  }

  return { text: 'Ready. Hold a button and push the stick.', tone: 'ok' as const }
}

function JoyConPanel({ host, driveEnabled }: JoyConPanelProps) {
  const { status, connectController, disconnectController, startCalibration, cancelCalibration, resetCalibration } =
    useJoyConTeleop(host, driveEnabled)

  const line = statusLine(status, driveEnabled)
  const linked = status.linkState === 'ready'

  return (
    <section className="panel panel--joycon" aria-labelledby="joycon-title">
      <div className="panel__header">
        <div>
          <p className="panel__eyebrow">JOY-CON</p>
          <h2 id="joycon-title">Local Controller</h2>
        </div>
        <span className="panel__code">WEBHID</span>
      </div>

      <div className={`joyconStatus joyconStatus--${line.tone}`} role="status">
        <span className="joyconStatus__dot" aria-hidden="true" />
        <span className="joyconStatus__text">{line.text}</span>
      </div>

      <div className="joyconActions">
        <button
          type="button"
          className="miniButton joyconActions__wide"
          onClick={() => {
            if (linked) {
              disconnectController()
              return
            }

            void connectController()
          }}
          disabled={!status.supported}
        >
          {linked ? 'RELEASE' : 'PAIR'}
        </button>

        <button
          type="button"
          className="miniButton joyconActions__wide"
          onClick={startCalibration}
          disabled={!linked || status.calibration.active}
        >
          STICK SETUP
        </button>
      </div>

      <dl className="joyconFacts">
        <div>
          <dt>Controller</dt>
          <dd>{linked ? `${status.controllerName} (${status.side ?? '-'})` : '-'}</dd>
        </div>
        <div>
          <dt>Battery</dt>
          <dd>{status.battery === null ? '-' : `${status.battery}/8`}</dd>
        </div>
        <div>
          <dt>Control</dt>
          <dd>{status.teleop.driver ? 'THIS STATION' : status.teleop.source === 'joy' ? 'SWITCH PAD' : 'NONE'}</dd>
        </div>
        <div>
          <dt>Link</dt>
          <dd>
            {status.socketConnected ? 'UP' : 'DOWN'}
            {status.latency === null ? '' : ` ${status.latency}ms`}
          </dd>
        </div>
      </dl>

      <div className="joyconReadout">
        <span className="joyconReadout__label">STICK</span>
        <code>
          x{formatAxis(status.stick.x)} y{formatAxis(status.stick.y)}
        </code>
        <span className="joyconReadout__label">CMD</span>
        <code>
          lx{formatAxis(status.command.lx)} az{formatAxis(status.command.az)}
        </code>
      </div>

      <div className="joyconReadout joyconReadout--buttons">
        <span className="joyconReadout__label">HELD</span>
        <code>{status.buttons.length ? status.buttons.join(' ') : '-'}</code>
      </div>

      {status.calibration.active ? (
        <div className="joyconSetup" role="dialog" aria-label="Stick setup">
          <p className="joyconSetup__title">{status.calibration.title}</p>
          <p className="joyconSetup__body">
            {status.calibration.body}
            {status.calibration.hint ? ` — ${status.calibration.hint}` : ''}
          </p>
          <div className="joyconSetup__actions">
            <button type="button" className="ghostButton" onClick={resetCalibration}>
              CLEAR
            </button>
            <button type="button" className="ghostButton" onClick={cancelCalibration}>
              CANCEL
            </button>
          </div>
        </div>
      ) : null}

      <p className="joyconHint">
        Hold any button to drive, release to stop. The trolley also stops if this window loses focus.
      </p>
    </section>
  )
}

export default JoyConPanel
