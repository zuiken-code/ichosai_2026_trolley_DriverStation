/**
 * Joy-Con HID input report decoding.
 *
 * A Joy-Con paired to anything other than a Switch starts in "simple HID
 * mode" (report 0x3f), where the analog stick is reported as an eight
 * direction hat switch. The analog values are simply not in those reports,
 * which is why the Gamepad API can never see them.
 *
 * Sending subcommand 0x03 with argument 0x30 switches the controller into
 * "standard full mode", which reports the stick as two 12 bit values at
 * 60Hz. That subcommand needs an HID *output* report, so it is only
 * reachable through WebHID - not through the Gamepad API.
 *
 * This module holds the pure decoding half so it can be unit tested without
 * a controller attached. See joycon.ts for the device plumbing.
 */

export const NINTENDO_VENDOR_ID = 0x057e

export const JOYCON_LEFT_PRODUCT_ID = 0x2006
export const JOYCON_RIGHT_PRODUCT_ID = 0x2007
export const PRO_CONTROLLER_PRODUCT_ID = 0x2009
export const CHARGING_GRIP_PRODUCT_ID = 0x200e

/** Input report id used by standard full mode. */
export const FULL_REPORT_ID = 0x30

/** Output report id used to send subcommands. */
export const SUBCOMMAND_REPORT_ID = 0x01

/**
 * Neutral rumble payload.
 *
 * Every subcommand carries eight bytes of rumble data whether we want to
 * rumble or not. These are the documented "do nothing" values.
 */
export const NEUTRAL_RUMBLE = [0x00, 0x01, 0x40, 0x40, 0x00, 0x01, 0x40, 0x40]

export type JoyConSide = 'left' | 'right' | 'pro'

export interface RawStick {
  /** 12 bit horizontal count, roughly 0..4095. */
  x: number
  /** 12 bit vertical count, roughly 0..4095. */
  y: number
}

export interface ReportReading {
  /** Names of every button currently held. */
  buttons: string[]
  /** Raw left stick counts. Zeroed for a right Joy-Con. */
  left: RawStick
  /** Raw right stick counts. Zeroed for a left Joy-Con. */
  right: RawStick
  /** Battery level, 0 (empty) to 8 (full), or null when unknown. */
  battery: number | null
}

/**
 * Button bit layout of standard full mode, indexed by the three button
 * bytes. Empty strings are bits Nintendo leaves unused.
 *
 * The two Joy-Cons share the middle byte and have one byte each. A single
 * Joy-Con only ever sets bits in the middle byte and in its own byte.
 */
const BUTTON_BITS: readonly (readonly string[])[] = [
  // Right Joy-Con
  ['Y', 'X', 'B', 'A', 'SR', 'SL', 'R', 'ZR'],
  // Shared
  ['Minus', 'Plus', 'RStick', 'LStick', 'Home', 'Capture', '', 'Grip'],
  // Left Joy-Con
  ['Down', 'Up', 'Right', 'Left', 'SR', 'SL', 'L', 'ZL'],
]

/**
 * Which side a product id belongs to.
 *
 * Returns null for anything that is not a Joy-Con or Pro Controller, so the
 * caller can refuse to drive with a device it cannot decode.
 */
export function sideForProductId(productId: number): JoyConSide | null {
  if (productId === JOYCON_LEFT_PRODUCT_ID) {
    return 'left'
  }

  if (productId === JOYCON_RIGHT_PRODUCT_ID) {
    return 'right'
  }

  if (productId === PRO_CONTROLLER_PRODUCT_ID || productId === CHARGING_GRIP_PRODUCT_ID) {
    return 'pro'
  }

  return null
}

/**
 * Decode one 12 bit stick pair out of three bytes.
 *
 * The two axes are packed across the middle byte: the low nibble finishes
 * x, the high nibble starts y.
 */
function decodeStick(data: DataView, offset: number): RawStick {
  const first = data.getUint8(offset)
  const middle = data.getUint8(offset + 1)
  const last = data.getUint8(offset + 2)

  return {
    x: first | ((middle & 0x0f) << 8),
    y: (middle >> 4) | (last << 4),
  }
}

/** Names of the buttons held, decoded from the three button bytes. */
function decodeButtons(data: DataView): string[] {
  const pressed: string[] = []

  BUTTON_BITS.forEach((names, byteIndex) => {
    const value = data.getUint8(2 + byteIndex)

    names.forEach((name, bit) => {
      if (name && (value & (1 << bit)) !== 0) {
        pressed.push(name)
      }
    })
  })

  return pressed
}

/**
 * Decode the body of a standard full mode report.
 *
 * `data` is what WebHID hands to an `inputreport` listener: the report with
 * the leading report id already stripped. Every offset here is therefore one
 * lower than in the usual Joy-Con documentation, which counts the id as byte
 * zero.
 *
 *   data[0]      timer
 *   data[1]      battery (high nibble) and connection info (low nibble)
 *   data[2..4]   buttons
 *   data[5..7]   left stick
 *   data[8..10]  right stick
 *
 * Returns null for a report too short to be a full mode report, so a stray
 * report from another mode cannot be read as garbage stick values.
 */
export function parseFullReport(data: DataView): ReportReading | null {
  if (data.byteLength < 11) {
    return null
  }

  return {
    buttons: decodeButtons(data),
    left: decodeStick(data, 5),
    right: decodeStick(data, 8),
    battery: (data.getUint8(1) >> 4) & 0x0f,
  }
}

/** The stick this side actually uses. */
export function stickForSide(reading: ReportReading, side: JoyConSide): RawStick {
  return side === 'right' ? reading.right : reading.left
}

/**
 * Build the payload for a subcommand.
 *
 * The report id is passed to `sendReport` separately, so it is not part of
 * this array. `packetNumber` has to increment (and wrap at 16) between
 * commands or the controller ignores them.
 */
export function buildSubcommand(
  packetNumber: number,
  subcommand: number,
  args: readonly number[] = [],
): Uint8Array {
  return Uint8Array.from([
    packetNumber & 0x0f,
    ...NEUTRAL_RUMBLE,
    subcommand,
    ...args,
  ])
}
