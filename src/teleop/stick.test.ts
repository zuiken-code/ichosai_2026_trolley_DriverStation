import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DEADZONE,
  MIN_RANGE,
  NOMINAL_RANGE,
  applyDeadzone,
  buildMapping,
  isValidMapping,
  learnAxis,
  normalizeStick,
  readCommand,
  toCommand,
  widenRange,
} from './stick'
import type { StickMapping } from './stick'

/**
 * A sideways Joy-Con: pushing "forward" moves raw x up, pushing "right"
 * moves raw y up. This is what calibration produces once the operator has
 * shown it which way they are holding the thing.
 */
const SIDEWAYS: StickMapping = {
  centerX: 2000,
  centerY: 2000,
  rangeX: 1300,
  rangeY: 1300,
  linearAxis: 0,
  linearSign: 1,
  angularAxis: 1,
  angularSign: -1,
  productId: 0x2006,
  side: 'left',
}

describe('normalizeStick', () => {
  it('maps centre to zero and full deflection to one', () => {
    expect(normalizeStick({ x: 2000, y: 2000 }, SIDEWAYS)).toEqual([0, 0])
    expect(normalizeStick({ x: 3300, y: 700 }, SIDEWAYS)).toEqual([1, -1])
  })

  it('clamps beyond full deflection', () => {
    expect(normalizeStick({ x: 4095, y: 0 }, SIDEWAYS)).toEqual([1, -1])
  })

  it('refuses to divide by a tiny range', () => {
    // A botched calibration must not turn a millimetre of travel into full
    // speed, so the divisor has a floor.
    const broken = { ...SIDEWAYS, rangeX: 1, rangeY: 1 }
    const [x] = normalizeStick({ x: 2000 + MIN_RANGE / 2, y: 2000 }, broken)

    expect(x).toBeCloseTo(0.5, 5)
  })
})

describe('applyDeadzone', () => {
  it('zeroes everything inside the deadzone', () => {
    expect(applyDeadzone(0.1, 0.05, 0.15)).toEqual([0, 0])
  })

  it('starts from zero just outside the deadzone', () => {
    // Without this the speed jumps the moment the stick leaves the centre.
    const [, y] = applyDeadzone(0, 0.15001, 0.15)

    expect(y).toBeGreaterThan(0)
    expect(y).toBeLessThan(0.001)
  })

  it('reaches one at full deflection', () => {
    const [, y] = applyDeadzone(0, 1, 0.15)

    expect(y).toBeCloseTo(1, 6)
  })

  it('keeps a diagonal push on the circle', () => {
    const [x, y] = applyDeadzone(1, 1, 0.15)

    expect(Math.sqrt(x * x + y * y)).toBeLessThanOrEqual(1.0000001)
  })
})

describe('toCommand', () => {
  it('uses only the axis pushed furthest', () => {
    expect(toCommand(0.3, 0.9)).toEqual({ lx: 0.9, az: 0, axis: 'linear' })
    expect(toCommand(0.9, 0.3)).toEqual({ lx: 0, az: 0.9, axis: 'angular' })
  })

  it('prefers driving when the push is even', () => {
    expect(toCommand(0.5, 0.5).axis).toBe('linear')
  })

  it('picks nothing at centre', () => {
    expect(toCommand(0, 0)).toEqual({ lx: 0, az: 0, axis: null })
  })
})

describe('readCommand', () => {
  it('drives forward when the stick goes the way setup was told', () => {
    const command = readCommand({ x: 3300, y: 2000 }, SIDEWAYS, true)

    expect(command.lx).toBeCloseTo(1, 6)
    expect(command.az).toBe(0)
    expect(command.axis).toBe('linear')
  })

  it('turns right as a negative angular command', () => {
    // angular.z is positive to the left, so a right turn has to be negative.
    const command = readCommand({ x: 2000, y: 3300 }, SIDEWAYS, true)

    expect(command.az).toBeCloseTo(-1, 6)
    expect(command.lx).toBe(0)
  })

  it('reverses when the stick goes the other way', () => {
    expect(readCommand({ x: 700, y: 2000 }, SIDEWAYS, true).lx).toBeCloseTo(-1, 6)
    expect(readCommand({ x: 2000, y: 700 }, SIDEWAYS, true).az).toBeCloseTo(1, 6)
  })

  it('commands nothing without the deadman, even at full deflection', () => {
    // This is the property the whole feature rests on.
    const command = readCommand({ x: 3300, y: 2000 }, SIDEWAYS, false)

    expect(command.lx).toBe(0)
    expect(command.az).toBe(0)
    expect(command.axis).toBeNull()

    // The stick is still reported as pushed, so the UI can show it.
    expect(command.tilted).toBe(true)
  })

  it('ignores stick drift', () => {
    const drift = Math.floor(1300 * DEFAULT_DEADZONE * 0.8)
    const command = readCommand({ x: 2000 + drift, y: 2000 }, SIDEWAYS, true)

    expect(command.lx).toBe(0)
    expect(command.az).toBe(0)
  })
})

describe('learnAxis', () => {
  const rest = { x: 2000, y: 2000 }

  it('picks the axis that moved and the sign that satisfies the request', () => {
    // Pushed "forward", raw x went up, so x used as-is gives forward.
    expect(learnAxis(rest, { x: 3300, y: 2010 }, 500, 1)).toEqual({
      axis: 0,
      sign: 1,
      travel: 1300,
    })
  })

  it('flips the sign when the count went the other way', () => {
    expect(learnAxis(rest, { x: 700, y: 2010 }, 500, 1)?.sign).toBe(-1)
  })

  it('uses the turn sign for the turning step', () => {
    // A right turn is negative angular.z.
    expect(learnAxis(rest, { x: 2010, y: 3300 }, 500, -1)).toEqual({
      axis: 1,
      sign: -1,
      travel: 1300,
    })
  })

  it('waits rather than guessing on a small push', () => {
    expect(learnAxis(rest, { x: 2100, y: 2100 }, 500, 1)).toBeNull()
  })

  it('works from an off-centre rest position', () => {
    expect(learnAxis({ x: 2300, y: 2000 }, { x: 1000, y: 2000 }, 500, 1)).toEqual({
      axis: 0,
      sign: -1,
      travel: 1300,
    })
  })
})

describe('buildMapping', () => {
  const rest = { x: 2000, y: 2000 }

  it('assembles a usable mapping from the two pushes', () => {
    const mapping = buildMapping(
      rest,
      { axis: 0, sign: 1, travel: 1400 },
      { axis: 1, sign: -1, travel: 1350 },
      0x2006,
      'left',
    )

    expect(mapping).not.toBeNull()
    expect(isValidMapping(mapping)).toBe(true)
    expect(mapping?.rangeX).toBe(1400)
    expect(mapping?.rangeY).toBe(1350)
  })

  it('refuses two pushes on the same axis', () => {
    // Pushing diagonally both times would leave one direction dead.
    expect(
      buildMapping(rest, { axis: 0, sign: 1, travel: 1400 }, { axis: 0, sign: -1, travel: 1300 }, 0x2006, 'left'),
    ).toBeNull()
  })

  it('never trusts a range smaller than the nominal one', () => {
    // A timid push during setup would otherwise make the stick twitchy.
    const mapping = buildMapping(
      rest,
      { axis: 0, sign: 1, travel: 600 },
      { axis: 1, sign: -1, travel: 700 },
      0x2006,
      'left',
    )

    expect(mapping?.rangeX).toBe(NOMINAL_RANGE)
    expect(mapping?.rangeY).toBe(NOMINAL_RANGE)
  })
})

describe('widenRange', () => {
  it('grows when the stick travels further than setup saw', () => {
    const widened = widenRange(SIDEWAYS, { x: 2000 + 1500, y: 2000 })

    expect(widened.rangeX).toBe(1500)
    expect(widened.rangeY).toBe(1300)
  })

  it('never shrinks', () => {
    // Shrinking would quietly raise the gain, which is the direction that
    // hurts.
    expect(widenRange(SIDEWAYS, { x: 2100, y: 2100 })).toBe(SIDEWAYS)
  })
})

describe('isValidMapping', () => {
  it('accepts a mapping that came out of setup', () => {
    expect(isValidMapping(SIDEWAYS)).toBe(true)
  })

  it('rejects rubbish from storage', () => {
    expect(isValidMapping(null)).toBe(false)
    expect(isValidMapping({})).toBe(false)
    expect(isValidMapping({ ...SIDEWAYS, rangeX: 0 })).toBe(false)
    expect(isValidMapping({ ...SIDEWAYS, linearSign: 0 })).toBe(false)
    expect(isValidMapping({ ...SIDEWAYS, side: 'middle' })).toBe(false)
  })

  it('rejects one axis doing both jobs', () => {
    expect(isValidMapping({ ...SIDEWAYS, angularAxis: 0 })).toBe(false)
  })
})
