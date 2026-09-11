/**
 * Turning raw Joy-Con stick counts into a drive command.
 *
 * Everything here is pure so it can be unit tested without a controller.
 *
 * Command orientation, matching the robot side:
 *
 *     lx (linear)  : forward is positive
 *     az (angular) : left turn is positive, same as ROS angular.z
 *
 * A Joy-Con used sideways has its stick rotated 90 degrees, and the two
 * sides rotate opposite ways. Rather than hard code a table per product id,
 * the orientation is learned from the operator once ("tilt forward", "tilt
 * right") and stored. That is the same approach the phone controller uses,
 * and it is the only one that survives holding the controller differently.
 */

import type { JoyConSide, RawStick } from './report'

/**
 * Deadzone applied to the combined stick deflection.
 *
 * A used stick does not return exactly to centre. Without this the trolley
 * creeps with nobody touching it.
 */
export const DEFAULT_DEADZONE = 0.15

/**
 * Smallest half-range we will divide by, in raw counts.
 *
 * Guards against a botched calibration turning into enormous gain, where a
 * millimetre of stick travel means full speed.
 */
export const MIN_RANGE = 300

/**
 * Half-range assumed before anything better is known, in raw counts.
 *
 * Real sticks travel roughly 1300 counts from centre. Calibration replaces
 * this with what the stick actually did.
 */
export const NOMINAL_RANGE = 1300

export interface StickMapping {
  /** Raw counts at rest. */
  centerX: number
  centerY: number
  /** Raw counts from centre to full deflection. */
  rangeX: number
  rangeY: number
  /** Which normalized axis (0 = x, 1 = y) carries forward/back. */
  linearAxis: 0 | 1
  linearSign: 1 | -1
  /** Which normalized axis carries turning. */
  angularAxis: 0 | 1
  angularSign: 1 | -1
  /** Which controller this was learned on. */
  productId: number
  side: JoyConSide
}

export interface Command {
  lx: number
  az: number
  axis: 'linear' | 'angular' | null
}

function clampUnit(value: number) {
  if (!Number.isFinite(value)) {
    return 0
  }

  return Math.max(-1, Math.min(1, value))
}

/**
 * Raw counts to -1..1 for both axes.
 *
 * The result is in *stick* orientation, not command orientation. Applying
 * the learned axis assignment is a separate step.
 */
export function normalizeStick(raw: RawStick, mapping: StickMapping): [number, number] {
  const rangeX = Math.max(MIN_RANGE, mapping.rangeX)
  const rangeY = Math.max(MIN_RANGE, mapping.rangeY)

  return [
    clampUnit((raw.x - mapping.centerX) / rangeX),
    clampUnit((raw.y - mapping.centerY) / rangeY),
  ]
}

/**
 * Remove the deadzone and rescale what is left back to 0..1.
 *
 * Simply zeroing everything below the threshold makes the speed jump the
 * moment the stick leaves the deadzone. Measuring from the edge instead
 * keeps it smooth.
 */
export function applyDeadzone(x: number, y: number, deadzone: number): [number, number] {
  let magnitude = Math.sqrt(x * x + y * y)

  if (magnitude <= deadzone) {
    return [0, 0]
  }

  let nx = x
  let ny = y

  if (magnitude > 1) {
    // A diagonal push exceeds 1; round it onto the circle.
    nx = x / magnitude
    ny = y / magnitude
    magnitude = 1
  }

  if (deadzone >= 1) {
    return [0, 0]
  }

  const scale = (magnitude - deadzone) / (1 - deadzone) / magnitude

  return [nx * scale, ny * scale]
}

/**
 * Pick one axis and build the command.
 *
 * Driving and turning are exclusive: only the axis pushed furthest is used.
 * The touch stick, joy_teleop and the phone controller all behave this way,
 * and matching them means the trolley feels the same whoever is driving.
 */
export function toCommand(x: number, y: number): Command {
  if (x === 0 && y === 0) {
    return { lx: 0, az: 0, axis: null }
  }

  if (Math.abs(y) >= Math.abs(x)) {
    return { lx: y, az: 0, axis: 'linear' }
  }

  return { lx: 0, az: x, axis: 'angular' }
}

/**
 * Full path from a raw report to a command.
 *
 * `deadman` gates the output rather than the input: the stick position is
 * still reported so the UI can show it, but nothing is commanded unless a
 * button is held.
 */
export function readCommand(
  raw: RawStick,
  mapping: StickMapping,
  deadman: boolean,
  deadzone: number = DEFAULT_DEADZONE,
): Command & { tilted: boolean } {
  const normalized = normalizeStick(raw, mapping)

  // Reorder into command orientation: y drives, x turns.
  const steer = normalized[mapping.angularAxis] * mapping.angularSign
  const drive = normalized[mapping.linearAxis] * mapping.linearSign

  const [x, y] = applyDeadzone(steer, drive, deadzone)
  const command = toCommand(x, y)

  return {
    lx: deadman ? command.lx : 0,
    az: deadman ? command.az : 0,
    axis: deadman ? command.axis : null,
    tilted: command.axis !== null,
  }
}

// ============================================================
// Learning the orientation
// ============================================================

export interface AxisChoice {
  axis: 0 | 1
  sign: 1 | -1
  /** How far it moved, in raw counts. Used to size the range. */
  travel: number
}

/**
 * Work out which axis moved, and which way, when the operator was asked to
 * push in a particular direction.
 *
 * `wanted` is the command sign that push should produce:
 *   forward -> +1 (forward is positive lx)
 *   right   -> -1 (a right turn is negative az)
 *
 * Returns null when neither axis moved far enough to be sure, so the caller
 * can keep waiting instead of recording a guess.
 */
export function learnAxis(
  rest: RawStick,
  moved: RawStick,
  threshold: number,
  wanted: 1 | -1,
): AxisChoice | null {
  const deltas: [number, number] = [moved.x - rest.x, moved.y - rest.y]

  const axis: 0 | 1 = Math.abs(deltas[1]) > Math.abs(deltas[0]) ? 1 : 0
  const delta = deltas[axis]

  if (Math.abs(delta) < threshold) {
    return null
  }

  return {
    axis,
    // Pushing that way must come out as `wanted`. If the count went up,
    // the raw value already has the right sense.
    sign: delta > 0 ? wanted : ((-wanted) as 1 | -1),
    travel: Math.abs(delta),
  }
}

/**
 * Assemble a mapping from what the two learning steps saw.
 *
 * Returns null when the two steps picked the same axis, which means the
 * pushes were not perpendicular - usually the operator pushed diagonally.
 * Saving that would leave one direction dead and the other doubled up.
 */
export function buildMapping(
  rest: RawStick,
  forward: AxisChoice,
  right: AxisChoice,
  productId: number,
  side: JoyConSide,
): StickMapping | null {
  if (forward.axis === right.axis) {
    return null
  }

  const range: [number, number] = [NOMINAL_RANGE, NOMINAL_RANGE]

  // The travel seen while calibrating is close to full deflection, so it is
  // a better range than the nominal guess. Never go below the nominal one:
  // a timid push during setup would otherwise make the stick twitchy.
  range[forward.axis] = Math.max(NOMINAL_RANGE, forward.travel)
  range[right.axis] = Math.max(NOMINAL_RANGE, right.travel)

  return {
    centerX: rest.x,
    centerY: rest.y,
    rangeX: range[0],
    rangeY: range[1],
    linearAxis: forward.axis,
    linearSign: forward.sign,
    angularAxis: right.axis,
    angularSign: right.sign,
    productId,
    side,
  }
}

/**
 * Let the range grow when a stick turns out to travel further than we
 * recorded, so full deflection always reaches full speed.
 *
 * It only ever grows. Shrinking it at runtime would silently increase gain,
 * which is the direction that hurts.
 */
export function widenRange(mapping: StickMapping, raw: RawStick): StickMapping {
  const seenX = Math.abs(raw.x - mapping.centerX)
  const seenY = Math.abs(raw.y - mapping.centerY)

  if (seenX <= mapping.rangeX && seenY <= mapping.rangeY) {
    return mapping
  }

  return {
    ...mapping,
    rangeX: Math.max(mapping.rangeX, seenX),
    rangeY: Math.max(mapping.rangeY, seenY),
  }
}

/**
 * Check a mapping read back out of storage.
 *
 * Values from an older version, another machine or a different controller
 * can be sitting there. A mapping with a zero range would mean full speed at
 * the slightest touch, so this is checked on every load.
 */
export function isValidMapping(value: unknown): value is StickMapping {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const mapping = value as Record<string, unknown>

  const numbers = ['centerX', 'centerY', 'rangeX', 'rangeY', 'productId']
  for (const key of numbers) {
    if (typeof mapping[key] !== 'number' || !Number.isFinite(mapping[key] as number)) {
      return false
    }
  }

  if ((mapping.rangeX as number) < MIN_RANGE || (mapping.rangeY as number) < MIN_RANGE) {
    return false
  }

  if (mapping.linearAxis !== 0 && mapping.linearAxis !== 1) {
    return false
  }

  if (mapping.angularAxis !== 0 && mapping.angularAxis !== 1) {
    return false
  }

  if (mapping.linearAxis === mapping.angularAxis) {
    return false
  }

  if (mapping.linearSign !== 1 && mapping.linearSign !== -1) {
    return false
  }

  if (mapping.angularSign !== 1 && mapping.angularSign !== -1) {
    return false
  }

  return mapping.side === 'left' || mapping.side === 'right' || mapping.side === 'pro'
}
