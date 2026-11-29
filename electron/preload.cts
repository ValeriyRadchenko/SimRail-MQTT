// Runs in the desktop app's window before the page and gives it `window.desktopApp`: the View
// menu's commands, and a way to tell the menu what to show (see bridge.ts). In a browser the page
// runs without it.
//
// CommonJS (.cts -> .cjs): the window is sandboxed, and a sandboxed preload can't be an ES module.
// For the same reason it can't import bridge.ts at run time, only its types.

import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopCommand, PageState } from './bridge.js';

const COMMAND_CHANNEL = 'desktop-app:command';
const STATE_CHANNEL = 'desktop-app:state';

contextBridge.exposeInMainWorld('desktopApp', {
  onCommand(listener: (command: DesktopCommand) => void): void {
    ipcRenderer.on(COMMAND_CHANNEL, (_event, command: DesktopCommand) => listener(command));
  },
  reportState(state: PageState): void {
    ipcRenderer.send(STATE_CHANNEL, state);
  },
});
