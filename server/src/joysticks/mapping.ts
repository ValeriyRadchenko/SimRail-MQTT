import type { Binding } from '../settings/schema.js';

// How a joystick channel's raw value turns into the value sent to its SimRail feature:
//   analog:  a notch wins when the raw value is within ±tolerance of its position (the closest
//            one if several); otherwise an area containing the raw value maps it linearly;
//            otherwise there is no value (nothing is sent, the game keeps the last one).
//   button:  1 -> binding.pressed, 0 -> binding.released.
//   encoder: the count (plus the offset Sync added) picks one of positionCount positions:
//            `start` is the first, every clicksPerPosition counts the next one, and their values
//            are spread evenly from valueFrom to valueTo. Counts before the first or past the last
//            position have no value; the encoder keeps counting, so turning back finds the range.
// client/js/axis-mapping.js does the same for the previews in the browser; keep them in step.

export const DEFAULT_TOLERANCE = 20;
export const DEFAULT_PRESSED = 1;
export const DEFAULT_RELEASED = 0;
export const DEFAULT_ENCODER_START = 0;
export const DEFAULT_CLICKS_PER_POSITION = 1;

export interface Resolved {
  kind: 'notch' | 'area' | 'button' | 'position';
  /** Which notch or area (0-based), the encoder's position (0 = the first); 0 for buttons. */
  index: number;
  value: number;
}

export function resolveAnalog(binding: Binding, raw: number): Resolved | null {
  const tolerance = binding.tolerance ?? DEFAULT_TOLERANCE;
  let best: { index: number; distance: number; value: number } | null = null;
  for (const [index, notch] of (binding.notches ?? []).entries()) {
    const distance = Math.abs(raw - notch.position);
    if (distance <= tolerance && (!best || distance < best.distance)) best = { index, distance, value: notch.value };
  }
  if (best) return { kind: 'notch', index: best.index, value: best.value };

  const areas = binding.areas ?? [];
  const index = areas.findIndex((a) => raw >= Math.min(a.from, a.to) && raw <= Math.max(a.from, a.to));
  const area = areas[index];
  if (!area) return null;
  // from > to is allowed: the lever's direction is reversed.
  const t = (raw - area.from) / (area.to - area.from);
  return { kind: 'area', index, value: area.valueFrom + t * (area.valueTo - area.valueFrom) };
}

export function resolveButton(binding: Binding, raw: number): Resolved {
  return {
    kind: 'button',
    index: 0,
    value: raw ? (binding.pressed ?? DEFAULT_PRESSED) : (binding.released ?? DEFAULT_RELEASED),
  };
}

/** An encoder binding's positions, or null when they aren't set up (nothing is sent). */
export function encoderRange(binding: Binding): { start: number; end: number; clicks: number; count: number } | null {
  const { positionCount: count, valueFrom, valueTo } = binding;
  if (count === undefined || valueFrom === undefined || valueTo === undefined) return null;
  const start = binding.start ?? DEFAULT_ENCODER_START;
  const clicks = binding.clicksPerPosition ?? DEFAULT_CLICKS_PER_POSITION;
  return { start, end: start + (count - 1) * clicks, clicks, count };
}

/** @param count  the encoder's count with the offset from Sync added */
export function resolveEncoder(binding: Binding, count: number): Resolved | null {
  const range = encoderRange(binding);
  if (!range || count < range.start || count > range.end) return null;
  const index = Math.floor((count - range.start) / range.clicks);
  return { kind: 'position', index, value: positionValue(binding, index) };
}

/** The value of an encoder's position (0 = the first). */
export function positionValue(binding: Binding, index: number): number {
  const t = index / ((binding.positionCount ?? 2) - 1);
  // Written so the first and last positions give valueFrom and valueTo exactly.
  return (binding.valueFrom ?? 0) * (1 - t) + (binding.valueTo ?? 0) * t;
}

/** The encoder position whose value is closest to `value` (the control's value in game). */
export function nearestPosition(binding: Binding, value: number): number | null {
  const range = encoderRange(binding);
  if (!range) return null;
  const { valueFrom = 0, valueTo = 0 } = binding;
  const t = (value - valueFrom) / (valueTo - valueFrom);
  return Math.min(Math.max(Math.round(t * (range.count - 1)), 0), range.count - 1);
}
