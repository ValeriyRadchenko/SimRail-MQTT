// Messages exchanged between the server and the browser over the WebSocket.
// The client (plain JS) mirrors these shapes in client/js/connection.js.

import type { ChannelKind } from './joysticks/mask.js';
import type { Settings } from './settings/schema.js';

export type { ChannelKind } from './joysticks/mask.js';
export type { Settings } from './settings/schema.js';

export type MqttConnectionState = 'connected' | 'waiting';

export interface MqttStatus {
  state: MqttConnectionState;
  /** e.g. "127.0.0.1:1883" */
  broker: string;
  /** Last connection problem, if any. */
  error?: string;
  /** Set for the problems the UI words itself, in the user's language (`error` is in English). */
  errorCode?: 'broker-unreachable';
}

export interface Trainset {
  name: string | null;
  vehicleDesignation: string | null;
}

/** One wiki description of a field and the vehicles it applies to (meanings differ per vehicle). */
export interface DescriptionVariant {
  description: string;
  vehicles: string[];
  /** Set when the description is our correction of the wiki: what was wrong. */
  correction?: string;
}

export interface InputElement {
  /** Full MQTT topic a value is published to. */
  topic: string;
  /** Field name in snake_case (last topic segment). */
  name: string;
  /** Grouping, e.g. "Physics_Input_General". */
  group: string;
  vehicles?: string[];
  /** Most informative first. */
  variants?: DescriptionVariant[];
  lastValue?: number | string | null;
}

/** "catalog" = bundled list from the SimRail wiki; "live" = topics reported by the running game. */
export type InputsSource = 'catalog' | 'live';

export interface InputList {
  source: InputsSource;
  items: InputElement[];
  /** Catalogue vehicle recognised from the live topics, e.g. "Dragon 2 (ET25 / E6ACTa)". */
  vehicle?: string | null;
}

/**
 * - off: the user hasn't turned reading on
 * - absent: turned on, but the device isn't there (unplugged)
 * - opening / open
 * - error: couldn't be opened or was lost; retried every few seconds
 */
export type JoystickState = 'off' | 'absent' | 'opening' | 'open' | 'error';

/** serial: a COM port sending lines of text; controller: a game controller read through SDL. */
export type JoystickKind = 'serial' | 'controller';

/** A serial port that is, or may be, a joystick, or a game controller. */
export interface JoystickInfo {
  /** Identifies the joystick in settings and bindings: "COM3", or "sdl:…" for a controller. */
  port: string;
  kind: JoystickKind;
  /** What to call it: the port ("COM3"), or the controller's name ("Generic USB Joystick",
   *  numbered when several are called the same). */
  name: string;
  /** Listed by the system right now. */
  present: boolean;
  /** e.g. "USB-SERIAL CH340" from the driver, or the kind of controller ("Throttle"). */
  description: string | null;
  state: JoystickState;
  error?: string;
  /** What each value is: from the port's mask, or the controller's axes, buttons and hats. */
  channels: ChannelKind[];
  /** One per channel, e.g. "Axis 1", "Button 3", "Hat 1 up". */
  labels: string[];
  /** Controllers, once they have been read. */
  layout?: ControllerLayout;
}

/** What a controller has. Each hat is four channels (up, right, down, left). */
export interface ControllerLayout {
  axes: number;
  buttons: number;
  hats: number;
}

/** The latest values read from a joystick. */
export interface JoystickInput {
  port: string;
  /** Serial ports: the line as received, trimmed; unprintable characters replaced. */
  line?: string;
  /** Values in channel order; null when the line doesn't match the mask. A controller's axes are
   *  scaled to 0–1023 like a serial joystick's analog values. */
  values: number[] | null;
  /** Serial ports send lines all the time; controllers only report changes. */
  receivedAt: number;
}

/**
 * What only the server knows of a virtual device: a step switch's position, i.e. its value in
 * game, or what was just sent while the game hasn't confirmed it yet. Null while not known.
 */
export interface DeviceState {
  id: string;
  value: number | null;
}

/**
 * Counts added to an encoder's count so that it matches the control in game (Sync). Kept while
 * the joystick is being read: most Arduinos restart when their port is opened, and count from 0.
 */
export interface EncoderOffset {
  locomotive: string;
  joystick: string;
  channel: number;
  offset: number;
}

/** Why Sync didn't work, for the UI to say in the user's language. */
export type SyncErrorCode = 'not-encoder' | 'not-set-up' | 'no-count' | 'not-connected' | 'no-value';

export type ServerMessage =
  | { type: 'mqtt-status'; status: MqttStatus }
  | { type: 'trainset'; trainset: Trainset }
  | { type: 'inputs'; inputs: InputList }
  /** The wiki catalogue, whatever the game reports: inputs per locomotive. */
  | { type: 'catalog'; items: InputElement[] }
  | { type: 'settings'; settings: Settings }
  | { type: 'joysticks'; joysticks: JoystickInfo[] }
  /** Latest line of a joystick; sent at most ~25 times a second per joystick. */
  | { type: 'joystick-input'; input: JoystickInput }
  /** A virtual device's state changed (step switches of the chosen locomotive). */
  | { type: 'device-state'; state: DeviceState }
  /** The offsets of the encoders that were synced (all of them, every time one changes). */
  | { type: 'encoder-offsets'; offsets: EncoderOffset[] }
  /** Answer to a request that has nothing else to report. `errorCode`: why sync-encoder failed. */
  | { type: 'result'; requestId: string; ok: boolean; error?: string; errorCode?: SyncErrorCode }
  /** Current value of the watched topic, as reported by the game (polled). */
  | { type: 'value'; topic: string; value: number; receivedAt: number }
  | {
      type: 'publish-result';
      requestId: string;
      ok: boolean;
      topic: string;
      value: number;
      error?: string;
    };

export type ClientMessage =
  | { type: 'publish'; requestId: string; topic: string; value: number }
  | { type: 'request-topics' }
  /** Follow one topic's value (replaces this tab's previous watch); null stops watching. */
  | { type: 'watch'; topic: string | null }
  /**
   * Change a setting; answered with 'result'. `change` is a SettingsChange, validated by the
   * settings module so the user gets told what is wrong with it.
   */
  | { type: 'update-settings'; requestId: string; change: unknown }
  /**
   * Line an encoder up with its control in game: its current count becomes the position nearest
   * to the control's value. Answered with 'result'.
   */
  | { type: 'sync-encoder'; requestId: string; locomotive: string; joystick: string; channel: number };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Validate an incoming WebSocket frame; returns null for anything malformed. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;

  if (data.type === 'publish') {
    const { requestId, topic, value } = data;
    if (typeof requestId !== 'string' || typeof topic !== 'string') return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return { type: 'publish', requestId, topic: topic.trim(), value };
  }
  if (data.type === 'request-topics') return { type: 'request-topics' };
  if (data.type === 'watch') {
    if (data.topic === null) return { type: 'watch', topic: null };
    if (typeof data.topic !== 'string') return null;
    const topic = data.topic.trim();
    return { type: 'watch', topic: topic === '' ? null : topic };
  }
  if (data.type === 'update-settings') {
    if (typeof data.requestId !== 'string') return null;
    return { type: 'update-settings', requestId: data.requestId, change: data.change };
  }
  if (data.type === 'sync-encoder') {
    const { requestId, locomotive, joystick, channel } = data;
    if (typeof requestId !== 'string' || typeof locomotive !== 'string' || typeof joystick !== 'string') return null;
    if (typeof channel !== 'number' || !Number.isInteger(channel) || channel < 0) return null;
    return { type: 'sync-encoder', requestId, locomotive, joystick, channel };
  }
  return null;
}
