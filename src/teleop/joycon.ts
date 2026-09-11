/**
 * WebHID plumbing for a Joy-Con.
 *
 * Why WebHID and not the Gamepad API: a Joy-Con paired to a PC starts in
 * simple HID mode, where the stick is an eight direction hat switch and the
 * analog values are absent from the reports. Getting them means sending
 * subcommand 0x03/0x30 to switch the controller into standard full mode,
 * and sending an HID output report is something only WebHID can do.
 *
 * Requirements this imposes on the app:
 *   - a secure context, so http://localhost or https://
 *   - one user gesture to pick the device the first time
 *
 * The structural types below are deliberate. WebHID is not in every
 * TypeScript lib.dom, and declaring the real interfaces globally would
 * collide with the ones that are. Only the handful of members used here are
 * described.
 */

import {
  FULL_REPORT_ID,
  NINTENDO_VENDOR_ID,
  SUBCOMMAND_REPORT_ID,
  buildSubcommand,
  parseFullReport,
  sideForProductId,
} from './report'
import type { JoyConSide, ReportReading } from './report'

interface HidInputReportEventLike extends Event {
  reportId: number
  data: DataView
}

export interface HidDeviceLike {
  vendorId: number
  productId: number
  productName?: string
  opened: boolean
  open(): Promise<void>
  close(): Promise<void>
  sendReport(reportId: number, data: Uint8Array): Promise<void>
  addEventListener(type: string, listener: (event: Event) => void): void
  removeEventListener(type: string, listener: (event: Event) => void): void
}

interface HidLike {
  getDevices(): Promise<HidDeviceLike[]>
  requestDevice(options: { filters: { vendorId: number; productId?: number }[] }): Promise<HidDeviceLike[]>
  addEventListener(type: string, listener: (event: Event) => void): void
  removeEventListener(type: string, listener: (event: Event) => void): void
}

/** How often to retry the mode switch until full reports start arriving. */
const MODE_RETRY_MS = 1500

/** Subcommand ids. */
const SUBCOMMAND_SET_INPUT_MODE = 0x03
const SUBCOMMAND_SET_IMU = 0x40
const SUBCOMMAND_SET_PLAYER_LIGHTS = 0x30

function hidApi(): HidLike | null {
  const candidate = (navigator as unknown as { hid?: HidLike }).hid

  return candidate ?? null
}

/** Whether this browser exposes WebHID at all. */
export function isWebHidSupported(): boolean {
  return hidApi() !== null
}

/**
 * Why WebHID is unavailable, phrased for the operator.
 *
 * The usual cause is opening the page over plain http from another machine,
 * which is not a secure context. Saying so beats "not supported".
 */
export function webHidUnavailableReason(): string {
  if (!window.isSecureContext) {
    return 'WebHID needs a secure context. Open this page from http://localhost or https://.'
  }

  return 'This browser has no WebHID. Use Chrome or Edge on desktop.'
}

/** Joy-Cons and Pro Controllers this page has already been granted. */
export async function getGrantedControllers(): Promise<HidDeviceLike[]> {
  const hid = hidApi()

  if (!hid) {
    return []
  }

  const devices = await hid.getDevices()

  return devices.filter(
    (device) => device.vendorId === NINTENDO_VENDOR_ID && sideForProductId(device.productId) !== null,
  )
}

/**
 * Show the browser's device picker.
 *
 * Must be called from a user gesture or the browser rejects it. The grant is
 * remembered, so this is a one time step per browser profile.
 */
export async function requestController(): Promise<HidDeviceLike | null> {
  const hid = hidApi()

  if (!hid) {
    return null
  }

  const devices = await hid.requestDevice({
    filters: [{ vendorId: NINTENDO_VENDOR_ID }],
  })

  const usable = devices.filter((device) => sideForProductId(device.productId) !== null)

  return usable[0] ?? null
}

export interface JoyConLinkCallbacks {
  /** A decoded standard full mode report. Fires at about 60Hz. */
  onReading: (reading: ReportReading, side: JoyConSide) => void
  /** The link went away, or could not be established. */
  onClosed: (reason: string) => void
  /** Full mode reports started arriving. */
  onReady: (side: JoyConSide, productName: string) => void
}

/**
 * An open Joy-Con, kept in standard full mode.
 *
 * One instance owns one device. Call `close` before opening another.
 */
export class JoyConLink {
  private readonly callbacks: JoyConLinkCallbacks
  private device: HidDeviceLike | null = null
  private side: JoyConSide | null = null
  private packetNumber = 0
  private modeTimer: number | null = null
  private ready = false
  private closed = false

  constructor(callbacks: JoyConLinkCallbacks) {
    this.callbacks = callbacks
  }

  /**
   * Open a device and put it into standard full mode.
   *
   * The mode command is retried until full reports actually arrive. A
   * Joy-Con that was just woken sometimes ignores the first one, and a
   * controller left in simple HID mode looks exactly like a broken stick.
   */
  async open(device: HidDeviceLike): Promise<void> {
    const side = sideForProductId(device.productId)

    if (side === null) {
      this.callbacks.onClosed('That device is not a Joy-Con or Pro Controller.')
      return
    }

    this.device = device
    this.side = side
    this.closed = false
    this.ready = false

    device.addEventListener('inputreport', this.handleInputReport)

    try {
      if (!device.opened) {
        await device.open()
      }
    } catch (error) {
      this.callbacks.onClosed(
        error instanceof Error ? `Could not open the controller: ${error.message}` : 'Could not open the controller.',
      )
      return
    }

    await this.enterFullMode()

    this.modeTimer = window.setInterval(() => {
      if (this.ready) {
        this.stopModeRetry()
        return
      }

      void this.enterFullMode()
    }, MODE_RETRY_MS)
  }

  /** Stop reading and release the device. */
  async close(): Promise<void> {
    this.closed = true
    this.ready = false
    this.stopModeRetry()

    const device = this.device
    this.device = null
    this.side = null

    if (!device) {
      return
    }

    device.removeEventListener('inputreport', this.handleInputReport)

    try {
      await device.close()
    } catch {
      // Already gone. Nothing useful to do about it.
    }
  }

  /** Is this link holding that device? */
  holds(device: HidDeviceLike): boolean {
    return this.device === device
  }

  private stopModeRetry() {
    if (this.modeTimer !== null) {
      window.clearInterval(this.modeTimer)
      this.modeTimer = null
    }
  }

  private async sendSubcommand(subcommand: number, args: readonly number[]): Promise<void> {
    const device = this.device

    if (!device) {
      return
    }

    this.packetNumber = (this.packetNumber + 1) & 0x0f

    try {
      await device.sendReport(SUBCOMMAND_REPORT_ID, buildSubcommand(this.packetNumber, subcommand, args))
    } catch (error) {
      // A send that fails after the controller walked away is expected.
      if (!this.closed) {
        this.callbacks.onClosed(
          error instanceof Error ? `Lost the controller: ${error.message}` : 'Lost the controller.',
        )
      }
    }
  }

  private async enterFullMode(): Promise<void> {
    // The IMU is off: we only need the stick, and the extra data would be
    // decoded and thrown away sixty times a second.
    await this.sendSubcommand(SUBCOMMAND_SET_IMU, [0x00])
    await this.sendSubcommand(SUBCOMMAND_SET_INPUT_MODE, [FULL_REPORT_ID])

    // Player light 1, so it is obvious which controller the station holds.
    await this.sendSubcommand(SUBCOMMAND_SET_PLAYER_LIGHTS, [0x01])
  }

  private readonly handleInputReport = (event: Event) => {
    const report = event as HidInputReportEventLike

    if (report.reportId !== FULL_REPORT_ID || this.side === null) {
      // Simple HID mode reports (0x3f) land here until the mode switch
      // takes. Ignoring them is what keeps a half-configured controller
      // from being read as a stick stuck at one corner.
      return
    }

    const reading = parseFullReport(report.data)

    if (reading === null) {
      return
    }

    if (!this.ready) {
      this.ready = true
      this.stopModeRetry()
      this.callbacks.onReady(this.side, this.device?.productName ?? 'Joy-Con')
    }

    this.callbacks.onReading(reading, this.side)
  }
}

/**
 * Watch for the controller being unplugged or powered off.
 *
 * Returns the unsubscribe function.
 */
export function onControllerDisconnect(handler: (device: HidDeviceLike) => void): () => void {
  const hid = hidApi()

  if (!hid) {
    return () => {}
  }

  const listener = (event: Event) => {
    const detail = event as unknown as { device?: HidDeviceLike }

    if (detail.device) {
      handler(detail.device)
    }
  }

  hid.addEventListener('disconnect', listener)

  return () => {
    hid.removeEventListener('disconnect', listener)
  }
}
