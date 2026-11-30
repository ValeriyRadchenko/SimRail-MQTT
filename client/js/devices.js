// Virtual devices: joystick buttons (or axes past a threshold) that together drive one SimRail
// input (settings/config.json "devices"). The server sends what server/src/devices/ computes; this
// copy shows the same in the browser, including for edits not saved yet. Keep them in step.

import { ANALOG_MAX } from './axis-mapping.js';
import { t } from './i18n.js';

/** Per type: what it is called, what it does, and its inputs (min–max, and their names). */
export const DEVICE_TYPES = {
  combo: {
    get title() {
      return t('deviceType.combo');
    },
    get summary() {
      return t('deviceType.combo.summary');
    },
    min: 1,
    max: 6,
    roles: ['A', 'B', 'C', 'D', 'E', 'F'],
  },
  stepper: {
    get title() {
      return t('deviceType.stepper');
    },
    get summary() {
      return t('deviceType.stepper.summary');
    },
    min: 1,
    max: 2,
    get roles() {
      return [t('device.role.up'), t('device.role.down')];
    },
  },
  pulse: {
    get title() {
      return t('deviceType.pulse');
    },
    get summary() {
      return t('deviceType.pulse.summary');
    },
    min: 1,
    max: 1,
    get roles() {
      return [t('device.role.button')];
    },
  },
};

/** A rule's condition per button, and how it is shown. */
export const CONDITIONS = {
  get pressed() {
    return t('common.pressed');
  },
  get released() {
    return t('common.released');
  },
  get any() {
    return t('device.condition.any');
  },
};

/** Mirrors PULSE_MIN_MS / PULSE_MAX_MS in server/src/settings/schema.ts. */
export const PULSE_MIN_MS = 50;
export const PULSE_MAX_MS = 10000;
export const DEFAULT_PULSE_MS = 200;
export const MAX_POSITIONS = 64;

/** Mirror AXIS_THRESHOLD_MIN / _MAX and DEFAULT_AXIS_THRESHOLD in server/src/settings/schema.ts
 *  (percent of an axis's travel)… */
export const AXIS_THRESHOLD_MIN = 1;
export const AXIS_THRESHOLD_MAX = 99;
export const DEFAULT_AXIS_THRESHOLD = 20;
/** …and AXIS_HYSTERESIS in server/src/devices/logic.ts. */
export const AXIS_HYSTERESIS = 2;

/** A button channel's raw value: 1 pressed, 0 released (hats count as buttons). */
export const isPressed = (raw) => raw !== 0;

/** Channels a device can read: buttons, and axes as buttons (not encoders). */
export const isDeviceChannel = (kind) => kind === 'button' || kind === 'analog';

/** Where an axis is, in percent of its travel. */
export const axisPercent = (raw) => (raw / ANALOG_MAX) * 100;

/** The threshold and direction an axis input works with, defaults filled in. */
export function axisCondition(input) {
  return { threshold: input.threshold ?? DEFAULT_AXIS_THRESHOLD, direction: input.direction ?? 'above' };
}

/**
 * Threshold and direction for an axis just picked, from where it rests: 20 % of its travel away,
 * towards `direction` (by default the far end). A lever resting at 0 % is pressed above 20 %, a
 * stick centred at 50 % above 70 %, a lever resting at 100 % below 80 %.
 */
export function axisConditionFrom(restRaw, direction) {
  if (!Number.isFinite(restRaw)) return { threshold: DEFAULT_AXIS_THRESHOLD, direction: direction ?? 'above' };
  const rest = axisPercent(restRaw);
  const way = direction ?? (rest <= 50 ? 'above' : 'below');
  const threshold = Math.round(rest + (way === 'above' ? DEFAULT_AXIS_THRESHOLD : -DEFAULT_AXIS_THRESHOLD));
  return { threshold: Math.min(Math.max(threshold, AXIS_THRESHOLD_MIN), AXIS_THRESHOLD_MAX), direction: way };
}

/**
 * Whether an input counts as pressed: a button as it is, an axis past its threshold (staying
 * pressed until AXIS_HYSTERESIS back when `wasPressed`). Null when there is no value or the
 * channel is neither a button nor an axis.
 */
export function inputPressed(kind, raw, input, wasPressed) {
  if (!Number.isFinite(raw)) return null;
  if (kind === 'button') return isPressed(raw);
  if (kind !== 'analog') return null;
  const { threshold, direction } = axisCondition(input);
  const margin = wasPressed ? AXIS_HYSTERESIS : 0;
  const percent = axisPercent(raw);
  return direction === 'below' ? percent < threshold + margin : percent > threshold - margin;
}

/**
 * The input reads an axis: its joystick says so, or (unplugged, or its channels changed) it was
 * saved with a threshold.
 */
export function isAxisInput(joystick, input) {
  const kind = joystick?.channels[input.channel];
  return kind === 'analog' || (kind === undefined && input.threshold !== undefined);
}

/** "above 20%" for an axis input, '' for a button. */
export function axisConditionText(joystick, input) {
  if (!isAxisInput(joystick, input)) return '';
  const { threshold, direction } = axisCondition(input);
  return t(direction === 'below' ? 'device.axisBelow' : 'device.axisAbove', { threshold });
}

/** The same channel read the same way (an axis with the same threshold and direction). */
export function sameInput(a, b) {
  if (!a || !b || a.joystick !== b.joystick || a.channel !== b.channel) return false;
  const [x, y] = [axisCondition(a), axisCondition(b)];
  return x.threshold === y.threshold && x.direction === y.direction;
}

/** The same channel, however it is read. */
export const sameChannel = (a, b) => Boolean(a && b && a.joystick === b.joystick && a.channel === b.channel);

/**
 * Live states of device inputs, like the server's: an axis's state depends on the one before
 * (hysteresis), so each view keeps one of these.
 */
export class InputStates {
  /** input -> pressed */
  #pressed = new Map();

  /**
   * True pressed, false released, null unknown (the joystick isn't being read, or the channel is
   * neither a button nor an axis).
   * @param {object | undefined} joystick  JoystickInfo
   * @param {object | undefined} latest  its latest JoystickInput
   * @param {{ joystick: string, channel: number, threshold?: number, direction?: string }} input
   */
  get(joystick, latest, input) {
    const { threshold, direction } = axisCondition(input);
    const key = `${input.channel}:${direction}:${threshold}:${input.joystick}`;
    const state =
      joystick?.state === 'open'
        ? inputPressed(joystick.channels[input.channel], latest?.values?.[input.channel], input, this.#pressed.get(key) ?? false)
        : null;
    if (state === null) this.#pressed.delete(key);
    else this.#pressed.set(key, state);
    return state;
  }
}

/** Why an input's state is null, for a tooltip. */
export function unknownReason(joystick, channel) {
  if (!joystick) return t('device.unknown.absent');
  if (joystick.state !== 'open') return t('device.unknown.notRead', { name: joystick.name });
  if (!isDeviceChannel(joystick.channels[channel])) return t('device.unknown.notButton');
  return t('device.unknown.noValue');
}

/** Index of the first rule matching the buttons' states (true = pressed), or -1. */
export function matchRule(rules, pressed) {
  return rules.findIndex((rule) => rule.when.every((c, i) => c === 'any' || (c === 'pressed') === pressed[i]));
}

export function samePosition(a, b) {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Index of the position the value is at, or -1 (between positions). */
export const positionIndex = (positions, value) => positions.findIndex((p) => samePosition(p, value));

/**
 * Every combination of `count` buttons, as rules' `when`: all released first, then one pressed,
 * then two… (for 2 buttons: released+released, A, B, A+B).
 */
export function allCombinations(count) {
  const bits = (n) => n.toString(2).split('').filter((b) => b === '1').length;
  return [...Array(2 ** count).keys()]
    .sort((a, b) => bits(a) - bits(b) || a - b)
    .map((mask) => [...Array(count).keys()].map((i) => (mask & (1 << i) ? 'pressed' : 'released')));
}

/**
 * "0, 1, 2", "-1 1" or "0..7" (whole numbers from 0 to 7) -> { positions } ascending, or { error }.
 */
export function parsePositions(text) {
  const values = [];
  for (const token of String(text).split(/[\s,;]+/).filter(Boolean)) {
    const range = token.match(/^(-?\d+)\.\.(-?\d+)$/);
    if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])].sort((a, b) => a - b);
      if (to - from >= MAX_POSITIONS) return { error: t('positions.rangeTooLong', { range: token, max: MAX_POSITIONS }) };
      for (let v = from; v <= to; v++) values.push(v);
    } else if (token !== '' && Number.isFinite(Number(token))) {
      values.push(Number(token));
    } else {
      return { error: t('positions.notANumber', { token }) };
    }
  }
  const positions = [...new Set(values)].sort((a, b) => a - b);
  if (positions.length < 2) return { error: t('positions.tooFew') };
  if (positions.length > MAX_POSITIONS) return { error: t('positions.tooMany', { max: MAX_POSITIONS }) };
  return { positions };
}

/** [0, 1, 2, 3] -> "0..3", [-1, 1] -> "-1, 1" */
export function formatPositions(positions) {
  const consecutive =
    positions.length > 2 && positions.every((p, i) => Number.isInteger(p) && (i === 0 || p === positions[i - 1] + 1));
  return consecutive ? `${positions[0]}..${positions.at(-1)}` : positions.join(', ');
}

/**
 * The positions a feature's description documents (value-range.js), or null:
 * "0 = disabled / 1 = TL / 2 = PL" -> [0, 1, 2]; "1–12 = 12 positions" -> 1..12.
 */
export function positionsFromRange(range) {
  if (!range?.documented) return null;
  if (range.meanings.size >= 2) return [...range.ticks];
  const { min, max } = range;
  if (Number.isInteger(min) && Number.isInteger(max) && max - min >= 2 && max - min < MAX_POSITIONS) {
    return Array.from({ length: max - min + 1 }, (_, i) => min + i);
  }
  return range.ticks.length >= 2 ? [...range.ticks] : null;
}

/** An id for a new device: short, unique enough for one settings file. */
export function newDeviceId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
