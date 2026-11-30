// How a joystick channel's raw value turns into a value for its SimRail feature, following the
// channel's binding (settings/config.json):
//   analog: a notch wins when the raw value is within ±tolerance of its position; otherwise an
//           area containing the raw value maps it linearly; otherwise there is no value.
//   button: 1 -> binding.pressed, 0 -> binding.released.
//   encoder: the count (plus the offset Sync added) picks one of positionCount positions:
//           `start` is the first, every clicksPerPosition counts the next one, and their values
//           are spread evenly from valueFrom to valueTo. Outside them there is no value.
// The server sends what server/src/joysticks/mapping.ts computes; this copy shows the same in the
// browser, including for edits not saved yet. Keep them in step.

import { t } from './i18n.js';

/** Top of an Arduino's analogRead() range (10-bit). */
export const ANALOG_MAX = 1023;
export const DEFAULT_TOLERANCE = 20;
export const DEFAULT_PRESSED = 1;
export const DEFAULT_RELEASED = 0;
export const DEFAULT_ENCODER_START = 0;
export const DEFAULT_CLICKS_PER_POSITION = 1;
/** Mirror MAX_ENCODER_POSITIONS and MAX_CLICKS_PER_POSITION in server/src/settings/schema.ts. */
export const MAX_ENCODER_POSITIONS = 1000;
export const MAX_CLICKS_PER_POSITION = 1000;

/**
 * @param {{ tolerance?: number, notches?: { position: number, value: number }[],
 *           areas?: { from: number, to: number, valueFrom: number, valueTo: number }[] }} binding
 * @param {number} raw
 * @returns {{ kind: 'notch' | 'area', index: number, value: number } | null}
 */
export function resolveAnalog(binding, raw) {
  const tolerance = binding.tolerance ?? DEFAULT_TOLERANCE;
  let best = null;
  (binding.notches ?? []).forEach((notch, index) => {
    const distance = Math.abs(raw - notch.position);
    if (distance <= tolerance && (!best || distance < best.distance)) best = { index, distance, value: notch.value };
  });
  if (best) return { kind: 'notch', index: best.index, value: best.value };

  const areas = binding.areas ?? [];
  const index = areas.findIndex((a) => raw >= Math.min(a.from, a.to) && raw <= Math.max(a.from, a.to));
  if (index < 0) return null;
  const area = areas[index];
  // from > to is allowed: the lever's direction is reversed.
  const t = (raw - area.from) / (area.to - area.from);
  return { kind: 'area', index, value: area.valueFrom + t * (area.valueTo - area.valueFrom) };
}

/** @returns {{ kind: 'button', value: number }} */
export function resolveButton(binding, raw) {
  return { kind: 'button', value: raw ? (binding.pressed ?? DEFAULT_PRESSED) : (binding.released ?? DEFAULT_RELEASED) };
}

/**
 * An encoder binding's positions, or null when they aren't set up (or a field is being edited).
 * @returns {{ start: number, end: number, clicks: number, count: number } | null}
 */
export function encoderRange(binding) {
  const count = binding?.positionCount;
  const start = binding?.start ?? DEFAULT_ENCODER_START;
  const clicks = binding?.clicksPerPosition ?? DEFAULT_CLICKS_PER_POSITION;
  const valid =
    Number.isInteger(count) && count >= 2 && Number.isInteger(start) && Number.isInteger(clicks) && clicks >= 1 &&
    Number.isFinite(binding.valueFrom) && Number.isFinite(binding.valueTo);
  return valid ? { start, end: start + (count - 1) * clicks, clicks, count } : null;
}

/**
 * @param {number} count  the encoder's count with the offset from Sync added
 * @returns {{ kind: 'position', index: number, value: number } | null}  index 0 = the first position
 */
export function resolveEncoder(binding, count) {
  const range = encoderRange(binding);
  if (!range || count < range.start || count > range.end) return null;
  const index = Math.floor((count - range.start) / range.clicks);
  return { kind: 'position', index, value: positionValue(binding, index) };
}

/** The value of an encoder's position (0 = the first). */
export function positionValue(binding, index) {
  const t = index / (binding.positionCount - 1);
  // Written so the first and last positions give valueFrom and valueTo exactly.
  return binding.valueFrom * (1 - t) + binding.valueTo * t;
}

/** 0.4300000001 -> "0.43", -0 -> "0", NaN (a field being edited) -> "?" */
export function formatValue(value) {
  return Number.isFinite(value) ? String(Number(value.toFixed(3)) || 0) : '?';
}

/** How the server names channels (server/src/joysticks/mask.ts, controllers.ts). */
const SERVER_LABEL = /^(Axis|Button|Encoder|Hat) (\d+)(?: (up|right|down|left))?$/;
const KIND_LABELS = { Axis: 'channel.axis', Button: 'channel.button', Encoder: 'channel.encoder' };

/** "Axis 1", "Button 3", "Encoder 1", "Hat 1 up": named by the server (joystick.labels), shown in the user's language. */
export function channelLabel(joystick, index) {
  const label = joystick.labels?.[index];
  if (label === undefined) return t('channel.fallback', { n: index + 1 });
  const match = label.match(SERVER_LABEL);
  if (!match) return label;
  const [, kind, n, direction] = match;
  if (kind === 'Hat') return direction ? t(`channel.hat.${direction}`, { n }) : label;
  return t(KIND_LABELS[kind], { n });
}
