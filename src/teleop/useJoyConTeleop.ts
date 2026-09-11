/**
 * Driving the trolley from a Joy-Con paired to this PC.
 *
 * The safety rules here are the same ones the phone controller settled on,
 * because the failure they guard against is the same: the trolley must stop
 * the moment the operator stops asking for motion, whatever went wrong.
 *
 *   - hold a button to drive, release it to stop
 *   - stop when reports stop arriving (controller off, Bluetooth dropped)
 *   - stop when the window is hidden or loses focus
 *   - stop when the socket drops or the driver role is lost
 *   - after any stop the operator did not ask for, a button must be
 *     released and pressed again before the trolley moves
 *
 * That last rule matters more than it looks. Both the HID stack and the
 * browser will happily keep reporting the last button state, so simply
 * stopping is not enough: the next frame would see the same press and drive
 * straight off again.
 *
 * Note that HID reports keep arriving while the window is in the
 * background - unlike the Gamepad API, they are not tied to the frame loop.
 * The visibility and focus handling below is therefore load bearing, not a
 * nicety.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  JoyConLink,
  getGrantedControllers,
  isWebHidSupported,
  onControllerDisconnect,
  requestController,
  webHidUnavailableReason,
} from './joycon'
import type { HidDeviceLike } from './joycon'
import { stickForSide } from './report'
import type { JoyConSide, RawStick, ReportReading } from './report'
import {
  DEFAULT_DEADZONE,
  buildMapping,
  isValidMapping,
  learnAxis,
  normalizeStick,
  readCommand,
  widenRange,
} from './stick'
import type { AxisChoice, StickMapping } from './stick'
import { IDLE_TELEOP_STATE, TeleopSocket } from './socket'
import type { TeleopState } from './socket'

/** How often commands go out. Matches the phone controller. */
const SEND_INTERVAL_MS = 50

/**
 * Stop sending if no report arrived within this long.
 *
 * Standard full mode reports at 60Hz, so about 9 missed reports. Long
 * enough not to trip on scheduling noise, short enough that the robot's own
 * 0.3s watchdog is the thing that actually times out.
 */
const REPORT_TIMEOUT_MS = 150

/** Hold a button this long to take the driver role. */
const CLAIM_HOLD_MS = 1000

/** Do not spam claims. */
const CLAIM_INTERVAL_MS = 3000

/** How often the UI snapshot is refreshed. Reports arrive far faster. */
const UI_REFRESH_MS = 100

/** Raw counts a stick must move before calibration believes it. */
const LEARN_THRESHOLD = 500

/** How long a push must hold steady before it is recorded. */
const LEARN_HOLD_MS = 400

/** Counts within which the stick counts as centred while calibrating. */
const LEARN_CENTER_TOLERANCE = 400

const STORAGE_KEY = 'trolley.driverstation.joycon.mapping.v1'

export type LinkState = 'idle' | 'connecting' | 'ready' | 'error'

export interface CalibrationView {
  active: boolean
  step: number
  stepCount: number
  title: string
  body: string
  hint: string
}

export interface JoyConTeleopStatus {
  supported: boolean
  unavailableReason: string
  linkState: LinkState
  controllerName: string
  side: JoyConSide | null
  battery: number | null
  socketConnected: boolean
  teleop: TeleopState
  latency: number | null
  driving: boolean
  deadman: boolean
  needsRearm: boolean
  calibrated: boolean
  buttons: string[]
  stick: { x: number; y: number }
  command: { lx: number; az: number }
  message: string
  calibration: CalibrationView
}

const CALIBRATION_STEPS = [
  {
    title: 'Stick setup (1/3)',
    body: 'Let go of the stick and leave it centred.',
  },
  {
    title: 'Stick setup (2/3)',
    body: 'Push the stick the way you want the trolley to go forward, and hold it.',
  },
  {
    title: 'Stick setup (3/3)',
    body: 'Push the stick the way you want the trolley to turn right, and hold it.',
  },
]

function loadMapping(): StickMapping | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)

    if (!raw) {
      return null
    }

    const parsed: unknown = JSON.parse(raw)

    return isValidMapping(parsed) ? parsed : null
  } catch {
    return null
  }
}

function saveMapping(mapping: StickMapping) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(mapping))
  } catch {
    // A locked down browser just means setup runs again next time.
  }
}

function clearStoredMapping() {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to do.
  }
}

interface CalibrationProgress {
  active: boolean
  step: number
  rest: RawStick | null
  forward: AxisChoice | null
  holdSince: number
  candidate: string | null
  hint: string
}

const IDLE_CALIBRATION: CalibrationProgress = {
  active: false,
  step: 0,
  rest: null,
  forward: null,
  holdSince: 0,
  candidate: null,
  hint: '',
}

export function useJoyConTeleop(host: string, enabled: boolean) {
  const supported = useMemo(() => isWebHidSupported(), [])

  // Everything the send loop reads lives in refs. Reports arrive at 60Hz and
  // re-rendering at that rate would be pointless churn.
  const linkRef = useRef<JoyConLink | null>(null)
  const deviceRef = useRef<HidDeviceLike | null>(null)
  const socketRef = useRef<TeleopSocket | null>(null)

  const readingRef = useRef<ReportReading | null>(null)
  const sideRef = useRef<JoyConSide | null>(null)
  const lastReportAtRef = useRef(0)
  // Read once, before the first render, so the ref is never touched while
  // rendering.
  const initialMapping = useMemo(() => loadMapping(), [])
  const mappingRef = useRef<StickMapping | null>(initialMapping)

  /** Buttons held when the link came up, ignored until released. */
  const blockedRef = useRef<Set<string>>(new Set())
  const drivingRef = useRef(false)
  const deadmanSinceRef = useRef(0)
  const claimedAtRef = useRef<number | null>(null)

  const teleopStateRef = useRef<TeleopState>(IDLE_TELEOP_STATE)
  const socketConnectedRef = useRef(false)
  const latencyRef = useRef<number | null>(null)
  const calibrationRef = useRef<CalibrationProgress>(IDLE_CALIBRATION)

  const linkStateRef = useRef<LinkState>('idle')
  const controllerNameRef = useRef('')
  const messageRef = useRef('')

  const [status, setStatus] = useState<JoyConTeleopStatus>(() => ({
    supported,
    unavailableReason: supported ? '' : webHidUnavailableReason(),
    linkState: 'idle',
    controllerName: '',
    side: null,
    battery: null,
    socketConnected: false,
    teleop: IDLE_TELEOP_STATE,
    latency: null,
    driving: false,
    deadman: false,
    needsRearm: false,
    calibrated: initialMapping !== null,
    buttons: [],
    stick: { x: 0, y: 0 },
    command: { lx: 0, az: 0 },
    message: '',
    calibration: {
      active: false,
      step: 0,
      stepCount: CALIBRATION_STEPS.length,
      title: '',
      body: '',
      hint: '',
    },
  }))

  const setMessage = useCallback((text: string) => {
    messageRef.current = text
  }, [])

  // ============================================================
  // Stopping
  // ============================================================

  /** Stop driving. Safe to call repeatedly. */
  const stopDriving = useCallback(() => {
    if (!drivingRef.current) {
      return
    }

    drivingRef.current = false
    socketRef.current?.sendStop()
  }, [])

  /**
   * Stop, and refuse to drive again until every held button is released.
   *
   * Used for every stop the operator did not ask for.
   */
  const disarm = useCallback(() => {
    const reading = readingRef.current

    if (reading) {
      reading.buttons.forEach((name) => blockedRef.current.add(name))
    }

    deadmanSinceRef.current = 0
    stopDriving()
  }, [stopDriving])

  // ============================================================
  // The controller link
  // ============================================================

  const closeLink = useCallback(async () => {
    disarm()

    const link = linkRef.current
    linkRef.current = null
    deviceRef.current = null
    readingRef.current = null
    sideRef.current = null
    lastReportAtRef.current = 0
    linkStateRef.current = 'idle'
    controllerNameRef.current = ''

    await link?.close()
  }, [disarm])

  const openDevice = useCallback(
    async (device: HidDeviceLike) => {
      await closeLink()

      linkStateRef.current = 'connecting'
      setMessage('Waking the controller into full mode...')

      const link = new JoyConLink({
        onReading: (reading, side) => {
          readingRef.current = reading
          sideRef.current = side
          lastReportAtRef.current = performance.now()

          const mapping = mappingRef.current

          if (mapping && mapping.side === side) {
            // Let the range grow if this stick travels further than setup saw.
            mappingRef.current = widenRange(mapping, stickForSide(reading, side))
          }
        },
        onReady: (side, productName) => {
          linkStateRef.current = 'ready'
          controllerNameRef.current = productName
          setMessage('')

          // Whatever is held right now cannot be told apart from a stuck
          // button, so it does not count until it is released.
          blockedRef.current = new Set(readingRef.current?.buttons ?? [])

          const mapping = mappingRef.current

          if (mapping && mapping.side !== side) {
            mappingRef.current = null
            clearStoredMapping()
            setMessage('Different controller. Run stick setup again.')
          }
        },
        onClosed: (reason) => {
          linkStateRef.current = 'error'
          setMessage(reason)
          disarm()
        },
      })

      linkRef.current = link
      deviceRef.current = device

      await link.open(device)
    },
    [closeLink, disarm, setMessage],
  )

  const connectController = useCallback(async () => {
    if (!supported) {
      setMessage(webHidUnavailableReason())
      return
    }

    try {
      const granted = await getGrantedControllers()
      const device = granted[0] ?? (await requestController())

      if (!device) {
        setMessage('No Joy-Con was selected.')
        return
      }

      await openDevice(device)
    } catch (error) {
      linkStateRef.current = 'error'
      setMessage(error instanceof Error ? error.message : 'Could not reach the controller.')
    }
  }, [openDevice, setMessage, supported])

  const disconnectController = useCallback(() => {
    void closeLink()
    setMessage('')
  }, [closeLink, setMessage])

  // Reconnect if the controller goes away.
  useEffect(() => {
    return onControllerDisconnect((device) => {
      if (deviceRef.current === device) {
        disarm()
        linkStateRef.current = 'idle'
        controllerNameRef.current = ''
        readingRef.current = null
        setMessage('The controller disconnected.')
        void closeLink()
      }
    })
  }, [closeLink, disarm, setMessage])

  // ============================================================
  // The socket
  // ============================================================

  useEffect(() => {
    if (!host) {
      return
    }

    const socket = new TeleopSocket(host, {
      onOpen: () => {
        socketConnectedRef.current = true
      },
      onClose: () => {
        socketConnectedRef.current = false
        teleopStateRef.current = IDLE_TELEOP_STATE
        // A dropped socket is not something the operator asked for.
        disarm()
      },
      onState: (next) => {
        const lostDriver = teleopStateRef.current.driver && !next.driver
        teleopStateRef.current = next

        if (lostDriver) {
          disarm()
        }
      },
      onNotice: (_level, message) => {
        setMessage(message)
      },
      onLatency: (milliseconds) => {
        latencyRef.current = milliseconds
      },
    })

    socketRef.current = socket
    socket.connect()

    return () => {
      socket.dispose()
      socketRef.current = null
      socketConnectedRef.current = false
      teleopStateRef.current = IDLE_TELEOP_STATE
    }
  }, [disarm, host, setMessage])

  // ============================================================
  // Safety handlers
  // ============================================================

  useEffect(() => {
    const stopEverything = () => {
      disarm()
    }

    const onVisibility = () => {
      if (document.hidden) {
        stopEverything()
      }
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', stopEverything)
    window.addEventListener('pagehide', stopEverything)

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', stopEverything)
      window.removeEventListener('pagehide', stopEverything)
    }
  }, [disarm])

  // Stop if this component goes away with the trolley moving.
  useEffect(() => {
    return () => {
      socketRef.current?.sendStop()
      void linkRef.current?.close()
    }
  }, [])

  // ============================================================
  // Calibration
  // ============================================================

  const startCalibration = useCallback(() => {
    disarm()
    calibrationRef.current = { ...IDLE_CALIBRATION, active: true }
  }, [disarm])

  const cancelCalibration = useCallback(() => {
    // The last step ends with the stick pushed over, so leaving setup must
    // not hand control straight back with a live deflection.
    disarm()
    calibrationRef.current = IDLE_CALIBRATION
  }, [disarm])

  const resetCalibration = useCallback(() => {
    mappingRef.current = null
    clearStoredMapping()
    calibrationRef.current = IDLE_CALIBRATION
    disarm()
    setMessage('Stick setup cleared.')
  }, [disarm, setMessage])

  /** One calibration tick. Driven by the same timer as the UI refresh. */
  const stepCalibration = useCallback((reading: ReportReading, side: JoyConSide, now: number) => {
    const progress = calibrationRef.current
    const raw = stickForSide(reading, side)

    if (progress.step === 0) {
      const centred =
        progress.rest === null
          ? true
          : Math.abs(raw.x - progress.rest.x) < LEARN_CENTER_TOLERANCE &&
            Math.abs(raw.y - progress.rest.y) < LEARN_CENTER_TOLERANCE

      if (progress.rest === null || !centred) {
        // Track the resting position until it settles.
        calibrationRef.current = { ...progress, rest: raw, holdSince: now, hint: '' }
        return
      }

      if (now - progress.holdSince < LEARN_HOLD_MS) {
        return
      }

      calibrationRef.current = { ...progress, step: 1, rest: raw, holdSince: 0, candidate: null, hint: '' }
      return
    }

    const rest = progress.rest

    if (!rest) {
      calibrationRef.current = IDLE_CALIBRATION
      return
    }

    const wanted = progress.step === 1 ? 1 : -1
    const choice = learnAxis(rest, raw, LEARN_THRESHOLD, wanted as 1 | -1)

    if (choice === null) {
      calibrationRef.current = {
        ...progress,
        candidate: null,
        holdSince: 0,
        hint: 'Push it further, all the way over.',
      }
      return
    }

    const key = `${choice.axis}${choice.sign > 0 ? '+' : '-'}`

    if (progress.candidate !== key) {
      calibrationRef.current = { ...progress, candidate: key, holdSince: now, hint: '' }
      return
    }

    if (now - progress.holdSince < LEARN_HOLD_MS) {
      return
    }

    if (progress.step === 1) {
      calibrationRef.current = {
        ...progress,
        step: 2,
        forward: choice,
        candidate: null,
        holdSince: 0,
        hint: '',
      }
      return
    }

    const forward = progress.forward

    if (!forward) {
      calibrationRef.current = IDLE_CALIBRATION
      return
    }

    const mapping = buildMapping(rest, forward, choice, deviceRef.current?.productId ?? 0, side)

    if (mapping === null) {
      calibrationRef.current = {
        ...progress,
        candidate: null,
        holdSince: 0,
        hint: 'That is the same direction as forward. Push it sideways instead.',
      }
      return
    }

    mappingRef.current = mapping
    saveMapping(mapping)
    calibrationRef.current = IDLE_CALIBRATION

    // Setup ends with the stick pushed over, so require a fresh press.
    disarm()
    setMessage('Stick setup saved.')
  }, [disarm, setMessage])

  // ============================================================
  // The send loop
  // ============================================================

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now()
      const reading = readingRef.current
      const side = sideRef.current
      const socket = socketRef.current

      // Reports stopped: the controller is off, out of range, or asleep.
      const fresh = reading !== null && now - lastReportAtRef.current <= REPORT_TIMEOUT_MS

      if (!fresh) {
        if (drivingRef.current) {
          disarm()
        }
        return
      }

      // Held buttons stop being ignored once they are actually released.
      blockedRef.current.forEach((name) => {
        if (!reading.buttons.includes(name)) {
          blockedRef.current.delete(name)
        }
      })

      if (calibrationRef.current.active && side) {
        stepCalibration(reading, side, now)
        return
      }

      const deadman = reading.buttons.some((name) => !blockedRef.current.has(name))

      if (!deadman) {
        deadmanSinceRef.current = 0
        stopDriving()
        return
      }

      if (deadmanSinceRef.current === 0) {
        deadmanSinceRef.current = now
      }

      const teleop = teleopStateRef.current

      // No driver role yet: holding a button asks for it, the same way the
      // phone controller does, so nobody has to put the controller down.
      if (!teleop.driver) {
        if (
          socketConnectedRef.current &&
          now - deadmanSinceRef.current >= CLAIM_HOLD_MS &&
          (claimedAtRef.current === null || now - claimedAtRef.current >= CLAIM_INTERVAL_MS)
        ) {
          claimedAtRef.current = now
          socket?.claim()
        }

        stopDriving()
        return
      }

      const mapping = mappingRef.current

      if (!mapping || !side || !enabled || !teleop.muxAvailable) {
        stopDriving()
        return
      }

      // The window has to be in front. HID reports keep coming when it is
      // not, which is exactly how an unattended trolley keeps rolling.
      if (document.hidden || !document.hasFocus()) {
        disarm()
        return
      }

      const command = readCommand(stickForSide(reading, side), mapping, true, DEFAULT_DEADZONE)

      drivingRef.current = true
      socket?.sendCommand(command.lx, command.az)
    }, SEND_INTERVAL_MS)

    return () => {
      window.clearInterval(timer)
    }
  }, [disarm, enabled, stepCalibration, stopDriving])

  // ============================================================
  // UI snapshot
  // ============================================================

  useEffect(() => {
    let previous = ''

    const timer = window.setInterval(() => {
      const reading = readingRef.current
      const side = sideRef.current
      const mapping = mappingRef.current
      const progress = calibrationRef.current
      const now = performance.now()

      const fresh = reading !== null && now - lastReportAtRef.current <= REPORT_TIMEOUT_MS
      const raw = reading && side ? stickForSide(reading, side) : null

      const normalized = raw && mapping ? normalizeStick(raw, mapping) : [0, 0]
      const command = raw && mapping ? readCommand(raw, mapping, true, DEFAULT_DEADZONE) : null

      const buttons = fresh && reading ? reading.buttons : []
      const deadman = buttons.some((name) => !blockedRef.current.has(name))
      const needsRearm = buttons.length > 0 && !deadman

      const step = CALIBRATION_STEPS[progress.step] ?? CALIBRATION_STEPS[0]

      const next: JoyConTeleopStatus = {
        supported,
        unavailableReason: supported ? '' : webHidUnavailableReason(),
        linkState: linkStateRef.current,
        controllerName: controllerNameRef.current,
        side,
        battery: fresh && reading ? reading.battery : null,
        socketConnected: socketConnectedRef.current,
        teleop: teleopStateRef.current,
        latency: latencyRef.current,
        driving: drivingRef.current,
        deadman,
        needsRearm,
        calibrated: mapping !== null,
        buttons,
        stick: { x: normalized[0], y: normalized[1] },
        command: {
          lx: drivingRef.current && command ? command.lx : 0,
          az: drivingRef.current && command ? command.az : 0,
        },
        message: messageRef.current,
        calibration: {
          active: progress.active,
          step: progress.step,
          stepCount: CALIBRATION_STEPS.length,
          title: step.title,
          body: step.body,
          hint: progress.hint,
        },
      }

      // Only re-render when something visible actually moved.
      const signature = JSON.stringify(next)

      if (signature !== previous) {
        previous = signature
        setStatus(next)
      }
    }, UI_REFRESH_MS)

    return () => {
      window.clearInterval(timer)
    }
  }, [supported])

  const claimControl = useCallback(() => {
    socketRef.current?.claim()
  }, [])

  return {
    status,
    connectController,
    disconnectController,
    startCalibration,
    cancelCalibration,
    resetCalibration,
    claimControl,
  }
}
