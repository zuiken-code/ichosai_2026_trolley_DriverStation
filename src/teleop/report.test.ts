import { describe, expect, it } from 'vitest'
import {
  FULL_REPORT_ID,
  JOYCON_LEFT_PRODUCT_ID,
  JOYCON_RIGHT_PRODUCT_ID,
  PRO_CONTROLLER_PRODUCT_ID,
  buildSubcommand,
  parseFullReport,
  sideForProductId,
  stickForSide,
} from './report'

/**
 * Build the body of a standard full mode report.
 *
 * The report id is not included, matching what WebHID hands to an
 * `inputreport` listener.
 */
function fullReport(options: {
  buttons?: [number, number, number]
  left?: { x: number; y: number }
  right?: { x: number; y: number }
  battery?: number
}) {
  const bytes = new Uint8Array(12)

  bytes[0] = 0x11 // timer
  bytes[1] = ((options.battery ?? 8) << 4) | 0x0e

  const buttons = options.buttons ?? [0, 0, 0]
  bytes[2] = buttons[0]
  bytes[3] = buttons[1]
  bytes[4] = buttons[2]

  const packStick = (offset: number, stick: { x: number; y: number }) => {
    bytes[offset] = stick.x & 0xff
    bytes[offset + 1] = ((stick.x >> 8) & 0x0f) | ((stick.y & 0x0f) << 4)
    bytes[offset + 2] = (stick.y >> 4) & 0xff
  }

  packStick(5, options.left ?? { x: 0, y: 0 })
  packStick(8, options.right ?? { x: 0, y: 0 })

  return new DataView(bytes.buffer)
}

describe('sideForProductId', () => {
  it('recognises both Joy-Cons and the Pro Controller', () => {
    expect(sideForProductId(JOYCON_LEFT_PRODUCT_ID)).toBe('left')
    expect(sideForProductId(JOYCON_RIGHT_PRODUCT_ID)).toBe('right')
    expect(sideForProductId(PRO_CONTROLLER_PRODUCT_ID)).toBe('pro')
  })

  it('refuses anything else', () => {
    // Driving with a device we cannot decode would mean reading whatever
    // bytes happen to line up as stick positions.
    expect(sideForProductId(0x0001)).toBeNull()
  })
})

describe('parseFullReport', () => {
  it('recovers 12 bit stick values from both sticks', () => {
    const reading = parseFullReport(
      fullReport({ left: { x: 2048, y: 1234 }, right: { x: 4095, y: 0 } }),
    )

    expect(reading).not.toBeNull()
    expect(reading?.left).toEqual({ x: 2048, y: 1234 })
    expect(reading?.right).toEqual({ x: 4095, y: 0 })
  })

  it('names the buttons that are held', () => {
    // SR on the right byte, Plus on the shared byte, ZL on the left byte.
    const reading = parseFullReport(
      fullReport({ buttons: [1 << 4, 1 << 1, 1 << 7] }),
    )

    expect(reading?.buttons.sort()).toEqual(['Plus', 'SR', 'ZL'])
  })

  it('reports nothing held when no bits are set', () => {
    expect(parseFullReport(fullReport({}))?.buttons).toEqual([])
  })

  it('reads the battery level', () => {
    expect(parseFullReport(fullReport({ battery: 4 }))?.battery).toBe(4)
  })

  it('rejects a report too short to be full mode', () => {
    // Simple HID mode reports are shorter. Reading one as full mode would
    // produce a stick stuck in a corner.
    const short = new DataView(new Uint8Array(6).buffer)

    expect(parseFullReport(short)).toBeNull()
  })
})

describe('stickForSide', () => {
  it('uses the stick the controller actually has', () => {
    const reading = parseFullReport(
      fullReport({ left: { x: 100, y: 200 }, right: { x: 300, y: 400 } }),
    )!

    expect(stickForSide(reading, 'left')).toEqual({ x: 100, y: 200 })
    expect(stickForSide(reading, 'right')).toEqual({ x: 300, y: 400 })
    expect(stickForSide(reading, 'pro')).toEqual({ x: 100, y: 200 })
  })
})

describe('buildSubcommand', () => {
  it('lays out the packet number, rumble and subcommand', () => {
    const payload = buildSubcommand(3, 0x03, [FULL_REPORT_ID])

    expect(payload[0]).toBe(3)
    // Eight bytes of neutral rumble sit between the counter and the command.
    expect(Array.from(payload.slice(1, 9))).toEqual([0x00, 0x01, 0x40, 0x40, 0x00, 0x01, 0x40, 0x40])
    expect(payload[9]).toBe(0x03)
    expect(payload[10]).toBe(0x30)
  })

  it('wraps the packet number at 16', () => {
    // The controller ignores subcommands whose counter does not advance,
    // and the field is only four bits wide.
    expect(buildSubcommand(16, 0x03)[0]).toBe(0)
    expect(buildSubcommand(17, 0x03)[0]).toBe(1)
  })
})
