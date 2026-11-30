import { EventEmitter } from 'node:events';
import type { EncoderOffset, JoystickInfo, JoystickInput, SyncErrorCode } from '../protocol.js';
import type { Binding, Settings } from '../settings/schema.js';
import type { ChannelKind } from './mask.js';
import { encoderRange, nearestPosition, resolveAnalog, resolveButton, resolveEncoder, type Resolved } from './mapping.js';

export interface SenderOptions {
  /** Publishes a float to a SimRail input topic. */
  publish: (topic: string, value: number) => Promise<void>;
  /** What each value of a port's lines is (from its mask). */
  channelsOf: (port: string) => ChannelKind[];
  /** At most one value per feature this often; the last one always goes out. */
  intervalMs: number;
}

/** One channel's assignment on a locomotive. */
type ChannelRef = Pick<Binding, 'locomotive' | 'joystick' | 'channel'>;

const offsetKey = (ref: ChannelRef) => `${ref.locomotive}\n${ref.joystick}\n${ref.channel}`;

/** Sync didn't work: `code` tells the UI why; the message is for the log. */
export class SyncError extends Error {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

interface SenderEvents {
  /** An encoder was synced, or offsets were dropped. */
  offsets: [EncoderOffset[]];
}

interface Slot {
  /** Value waiting for the interval to pass. */
  pending: number | null;
  /** Send `pending` even if it is what the game was sent last. */
  force: boolean;
  timer: NodeJS.Timeout | null;
  lastAt: number;
}

/**
 * Sends joystick values to the game: for each channel assigned on the selected locomotive, the
 * value its notches/areas give, published to the feature's topic.
 *
 * - Only changes are sent, so the game's own controls (keyboard, mouse) still work for a lever
 *   nobody moves. A lever between notches (outside any area) sends nothing.
 * - Nothing is sent while paused or while SimRail isn't connected. When sending starts again (resume,
 *   connect, other train, changed settings), the levers' current values are sent, so the game
 *   matches the hardware.
 * - An encoder's count only means something once it is lined up with the game: Sync adds an offset
 *   so that its current count is the position the control has in game. Offsets last while the
 *   joystick is read (an Arduino restarts its count when the port is opened again).
 */
export class JoystickSender extends EventEmitter<SenderEvents> {
  private readonly options: SenderOptions;
  private settings: Settings | null = null;
  private connected = false;
  /** port -> values of its latest line that matched the mask */
  private readonly latest = new Map<string, number[]>();
  /** topic -> last value published, as float32 (what the game receives) */
  private readonly lastSent = new Map<string, number>();
  private readonly slots = new Map<string, Slot>();
  /** offsetKey -> counts added to the encoder's count by Sync */
  private readonly offsets = new Map<string, EncoderOffset>();
  private wasActive = false;

  constructor(options: SenderOptions) {
    super();
    this.options = options;
  }

  setSettings(settings: Settings): void {
    this.settings = settings;
    // A removed assignment forgets its sync.
    this.dropOffsets((o) => settings.bindings.some((b) => offsetKey(b) === offsetKey(o)));
    // Assignments, notches or the locomotive may have changed: bring the game in line.
    this.resync();
  }

  setConnected(connected: boolean): void {
    if (connected === this.connected) return;
    this.connected = connected;
    this.resync();
  }

  /** A line was read from a joystick. */
  onInput(input: JoystickInput): void {
    if (!input.values) return; // doesn't match the mask: keep the last good values
    this.latest.set(input.port, input.values);
    this.evaluate(input.port);
  }

  /** Ports that stopped being read no longer have current values. */
  onJoysticks(joysticks: JoystickInfo[]): void {
    const isOpen = (port: string) => joysticks.find((j) => j.port === port)?.state === 'open';
    for (const port of this.latest.keys()) {
      if (!isOpen(port)) this.latest.delete(port);
    }
    // Read again, an Arduino starts counting from 0: its encoders need syncing again.
    this.dropOffsets((o) => isOpen(o.joystick));
  }

  /** Offsets of the synced encoders. */
  getOffsets(): EncoderOffset[] {
    return [...this.offsets.values()];
  }

  /** The encoder assignment Sync would line up; throws a SyncError when it can't. */
  encoderToSync(ref: ChannelRef): Binding {
    const binding = this.settings?.bindings.find((b) => offsetKey(b) === offsetKey(ref));
    const name = `${ref.joystick} channel ${ref.channel + 1}`;
    if (!binding || this.options.channelsOf(ref.joystick)[ref.channel] !== 'encoder') {
      throw new SyncError('not-encoder', `${name} is not an encoder assigned on ${ref.locomotive}.`);
    }
    if (!encoderRange(binding)) throw new SyncError('not-set-up', `${name} has no positions set up.`);
    if (this.latest.get(ref.joystick)?.[ref.channel] === undefined) {
      throw new SyncError('no-count', `${name}: no count read yet.`);
    }
    return binding;
  }

  /**
   * Line an encoder up with the game: from now on its current count is the position whose value
   * is closest to `gameValue`, the control's value in game. Returns the offset.
   */
  syncEncoder(ref: ChannelRef, gameValue: number): number {
    // Checked again: the settings or the joystick may have changed while the game was asked.
    const binding = this.encoderToSync(ref);
    const range = encoderRange(binding)!;
    const count = this.latest.get(ref.joystick)![ref.channel]!;
    const offset = range.start + nearestPosition(binding, gameValue)! * range.clicks - count;
    const key = offsetKey(ref);
    if (offset === 0) this.offsets.delete(key);
    else this.offsets.set(key, { locomotive: ref.locomotive, joystick: ref.joystick, channel: ref.channel, offset });
    this.emit('offsets', this.getOffsets());
    // Sends the position's value: the game's own value is put on the position if it was between two.
    this.evaluate(ref.joystick);
    return offset;
  }

  /** Forget the offsets `keep` says no to. */
  private dropOffsets(keep: (offset: EncoderOffset) => boolean): void {
    let dropped = false;
    for (const [key, offset] of this.offsets) {
      if (keep(offset)) continue;
      this.offsets.delete(key);
      dropped = true;
    }
    if (dropped) this.emit('offsets', this.getOffsets());
  }

  /**
   * Send a value to a SimRail input with the same rate limit as the levers (virtual devices use
   * this). Unless `force`, a value the game was sent last is skipped. Dropped while not sending.
   */
  send(topic: string, value: number, force = false): void {
    if (this.isActive()) this.queue(topic, Math.fround(value), force);
  }

  /** Forget what was sent and send every lever's current value (e.g. a new train was loaded). */
  resync(): void {
    this.lastSent.clear();
    for (const slot of this.slots.values()) {
      slot.pending = null;
      slot.force = false;
    }
    const active = this.isActive();
    if (active !== this.wasActive) {
      this.wasActive = active;
      console.log(active ? '[send] sending joystick values to SimRail' : `[send] not sending: ${this.whyInactive()}`);
    }
    for (const port of this.latest.keys()) this.evaluate(port);
  }

  stop(): void {
    for (const slot of this.slots.values()) if (slot.timer) clearTimeout(slot.timer);
    this.slots.clear();
  }

  /** Values reach the game: SimRail is connected, sending isn't paused and a locomotive is chosen. */
  isActive(): boolean {
    return this.connected && this.settings !== null && !this.settings.paused && this.settings.locomotive !== null;
  }

  private whyInactive(): string {
    if (this.settings?.paused) return 'paused';
    if (!this.connected) return 'SimRail not connected';
    return 'no locomotive chosen';
  }

  private evaluate(port: string): void {
    const values = this.latest.get(port);
    if (!values || !this.isActive() || !this.settings) return;
    const { locomotive, bindings } = this.settings;
    const channels = this.options.channelsOf(port);
    for (const binding of bindings) {
      if (binding.locomotive !== locomotive || binding.joystick !== port) continue;
      const raw = values[binding.channel];
      if (raw === undefined) continue;
      const resolved = this.resolve(channels[binding.channel], binding, raw);
      if (resolved) this.queue(binding.feature, Math.fround(resolved.value));
    }
  }

  private resolve(kind: ChannelKind | undefined, binding: Binding, raw: number): Resolved | null {
    switch (kind) {
      case 'button':
        return resolveButton(binding, raw);
      case 'encoder':
        return resolveEncoder(binding, raw + (this.offsets.get(offsetKey(binding))?.offset ?? 0));
      default:
        return resolveAnalog(binding, raw);
    }
  }

  private queue(topic: string, value: number, force = false): void {
    let slot = this.slots.get(topic);
    if (!slot) {
      slot = { pending: null, force: false, timer: null, lastAt: 0 };
      this.slots.set(topic, slot);
    }
    if (!force && slot.pending === null && this.lastSent.get(topic) === value) return; // the game has it
    slot.pending = value;
    slot.force ||= force;
    if (slot.timer) return;
    const wait = this.options.intervalMs - (Date.now() - slot.lastAt);
    if (wait <= 0) this.flush(topic, slot);
    else slot.timer = setTimeout(() => this.flush(topic, slot), wait);
  }

  private flush(topic: string, slot: Slot): void {
    slot.timer = null;
    const value = slot.pending;
    const force = slot.force;
    slot.pending = null;
    slot.force = false;
    if (value === null || !this.isActive() || (!force && this.lastSent.get(topic) === value)) return;
    slot.lastAt = Date.now();
    this.lastSent.set(topic, value);
    this.options.publish(topic, value).catch((err: Error) => {
      // Not marked as sent, so the next change (or resync) tries again.
      if (this.lastSent.get(topic) === value) this.lastSent.delete(topic);
      console.warn(`[send] ${topic} <- ${value} failed: ${err.message}`);
    });
  }
}
