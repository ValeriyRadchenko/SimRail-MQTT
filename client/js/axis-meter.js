import { ANALOG_MAX, DEFAULT_TOLERANCE, encoderRange, resolveAnalog } from './axis-mapping.js';
import { t } from './i18n.js';

const fraction = (raw) => Math.min(Math.max(raw / ANALOG_MAX, 0), 1);
const percent = (f) => `${(f * 100).toFixed(3)}%`;
/** Positions are marked on an encoder's track up to this many; more would be a grey blur. */
const MAX_POSITION_TICKS = 60;
const METER_HTML = '<div class="meter-fill"></div><div class="meter-overlays"></div><div class="meter-needle" hidden></div>';

/**
 * A 0–1023 track for an analog channel: the binding's areas (shaded), its notches (bands as wide
 * as the tolerance) and the lever's position. The notch or area the lever is in is highlighted.
 */
export class AxisMeter {
  #overlays;
  #fill;
  #needle;
  #binding = null;
  #marks = [];
  #raw = null;

  /** @param {HTMLElement} el  emptied and filled with the meter */
  constructor(el) {
    el.classList.add('meter');
    el.innerHTML = METER_HTML;
    this.#fill = el.querySelector('.meter-fill');
    this.#overlays = el.querySelector('.meter-overlays');
    this.#needle = el.querySelector('.meter-needle');
  }

  /** @param {object | null} binding  notches/areas/tolerance; entries with missing numbers are skipped */
  setBinding(binding) {
    this.#binding = binding;
    const marks = [];
    const tolerance = binding?.tolerance ?? DEFAULT_TOLERANCE;

    (binding?.areas ?? []).forEach((area, index) => {
      if (![area.from, area.to].every(Number.isFinite)) return;
      const lo = fraction(Math.min(area.from, area.to));
      const hi = fraction(Math.max(area.from, area.to));
      marks.push({ kind: 'area', index, el: this.#mark('meter-area', lo, hi, t('mapping.area', { n: index + 1 })) });
    });
    (binding?.notches ?? []).forEach((notch, index) => {
      if (!Number.isFinite(notch.position)) return;
      const tol = Number.isFinite(tolerance) ? tolerance : 0;
      const title = t('mapping.notch', { n: index + 1 });
      const el = this.#mark('meter-notch', fraction(notch.position - tol), fraction(notch.position + tol), title);
      marks.push({ kind: 'notch', index, el });
    });

    this.#overlays.replaceChildren(...marks.map((m) => m.el));
    this.#marks = marks;
    this.setValue(this.#raw);
  }

  /** @param {number | null} raw  null when there is no live value */
  setValue(raw) {
    this.#raw = raw;
    const live = raw !== null && Number.isFinite(raw);
    this.#needle.hidden = !live;
    this.#fill.style.width = live ? percent(fraction(raw)) : '0%';
    if (live) this.#needle.style.left = percent(fraction(raw));
    const hit = live && this.#binding ? resolveAnalog(this.#binding, raw) : null;
    for (const mark of this.#marks) {
      mark.el.classList.toggle('is-active', hit?.kind === mark.kind && hit.index === mark.index);
    }
  }

  #mark(className, lo, hi, title) {
    const el = document.createElement('div');
    el.className = className;
    el.style.left = percent(lo);
    el.style.width = percent(hi - lo);
    el.title = title;
    return el;
  }
}

/**
 * An encoder's working range, from the count of its first position to the last's, with a tick
 * per position and the count. A count outside the range is shown dimmed at the end it is past:
 * nothing is sent there.
 */
export class EncoderMeter {
  #overlays;
  #fill;
  #needle;
  #range = null;
  #count = null;

  /** @param {HTMLElement} el  emptied and filled with the meter */
  constructor(el) {
    el.classList.add('meter');
    el.innerHTML = METER_HTML;
    this.#fill = el.querySelector('.meter-fill');
    this.#overlays = el.querySelector('.meter-overlays');
    this.#needle = el.querySelector('.meter-needle');
  }

  /** @param {object | null} binding  start, clicksPerPosition, positionCount, values; null: not set up */
  setBinding(binding) {
    const range = encoderRange(binding);
    this.#range = range;
    const ticks = [];
    if (range && range.count <= MAX_POSITION_TICKS) {
      for (let i = 1; i < range.count - 1; i++) {
        const tick = document.createElement('div');
        tick.className = 'meter-tick';
        tick.style.left = percent(i / (range.count - 1));
        ticks.push(tick);
      }
    }
    this.#overlays.replaceChildren(...ticks);
    this.setValue(this.#count);
  }

  /** @param {number | null} count  with the offset from Sync added; null when there is no live value */
  setValue(count) {
    this.#count = count;
    const range = this.#range;
    const live = range !== null && count !== null && Number.isFinite(count);
    this.#needle.hidden = !live;
    if (!live) {
      this.#fill.style.width = '0%';
      return;
    }
    const f = Math.min(Math.max((count - range.start) / (range.end - range.start), 0), 1);
    this.#fill.style.width = percent(f);
    this.#needle.style.left = percent(f);
    this.#needle.classList.toggle('is-outside', count < range.start || count > range.end);
  }
}
