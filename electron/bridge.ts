// What the desktop app's menu (electron/main.ts) and the page (client/js/main.js) tell each other,
// through electron/preload.cts. The page owns the state (it is saved in its localStorage, as in a
// browser) and reports it on load and on every change; the menu shows what was reported and sends
// commands when an item is clicked.

/** IPC channels, main -> page and page -> main. Repeated in preload.cts, which can't import them. */
export const COMMAND_CHANNEL = 'desktop-app:command';
export const STATE_CHANNEL = 'desktop-app:state';

/** Menu -> page. */
export type DesktopCommand = { type: 'testing-panel'; visible: boolean };

/** Page -> menu. */
export interface PageState {
  testingPanel: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A state reported by the page, or null when it isn't one. */
export function parsePageState(raw: unknown): PageState | null {
  if (!isRecord(raw) || typeof raw.testingPanel !== 'boolean') return null;
  return { testingPanel: raw.testingPanel };
}
