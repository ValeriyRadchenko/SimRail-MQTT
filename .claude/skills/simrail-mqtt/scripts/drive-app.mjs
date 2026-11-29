// Drives the desktop app for checks and screenshots, without the game and without touching a copy
// the user may be running (port 8090, their settings, their %APPDATA%\SimRail Controllers).
//
//   import { launch } from 'file:///D:/SimRail-MQTT/.claude/skills/simrail-mqtt/scripts/drive-app.mjs';
//   const app = await launch({ args: ['--fake-joystick'] });   // run `npm run build` first
//   await app.page.eval(`document.getElementById('testing-toggle').click()`);
//   await app.shot('collapsed');                // -> <os tmp>/simrail-app-test/shots/collapsed.png
//   console.log(await app.menu());              // the application menu, as data
//   await app.clickMenu('testing-panel');       // a menu item by id (electron/main.ts)
//   await app.close();
//
// - The app runs from dist/ (npm run build); the page is served from client/ as it is.
// - Its own port (8091), settings file and Electron user data, all in <os tmp>/simrail-app-test.
// - page: Chrome DevTools Protocol on the window (eval, send). main: the Node inspector of the main
//   process; its eval has `require`, so require('electron') reaches Menu, BrowserWindow…
// - With a SimRail stand-in: start `npm run fake-simrail` with FAKE_SIMRAIL_PORT=1884 and pass
//   env: { SIMRAIL_MQTT_PORT: '1884' } (1883 may be SimRail itself, or the user's app's broker).

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT = fileURLToPath(new URL('../../../../', import.meta.url));
const DATA = join(tmpdir(), 'simrail-app-test');
export const SHOTS = join(DATA, 'shots');

const PORT = '8091';
const PAGE_DEBUG_PORT = 9223;
const MAIN_INSPECT_PORT = 9230;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getJson(url) {
  for (let i = 0; i < 100; i++) {
    try {
      return await (await fetch(url)).json();
    } catch {
      await sleep(200);
    }
  }
  throw new Error(`no answer from ${url}`);
}

/** A DevTools Protocol connection; collects console messages and exceptions in `events`. */
class Cdp {
  events = [];
  #ws;
  #id = 0;
  #pending = new Map();

  static async connect(url) {
    const cdp = new Cdp();
    cdp.#ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      cdp.#ws.onopen = resolve;
      cdp.#ws.onerror = reject;
    });
    cdp.#ws.onmessage = (event) => cdp.#receive(JSON.parse(event.data));
    return cdp;
  }

  #receive(msg) {
    if (msg.id && this.#pending.has(msg.id)) {
      this.#pending.get(msg.id)(msg);
      this.#pending.delete(msg.id);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      this.events.push(`console.${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const details = msg.params.exceptionDetails;
      this.events.push(`exception: ${details.exception?.description ?? details.text}`);
    }
  }

  send(method, params = {}) {
    const id = ++this.#id;
    this.#ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve) => this.#pending.set(id, resolve));
  }

  /** Evaluates an expression (awaiting promises) and returns its value as JSON. */
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      includeCommandLineAPI: true,
    });
    if (res.error) throw new Error(JSON.stringify(res.error));
    if (res.result.exceptionDetails) {
      const details = res.result.exceptionDetails;
      throw new Error(details.exception?.description ?? details.text);
    }
    return res.result.result.value;
  }

  close() {
    this.#ws.close();
  }
}

/**
 * Starts the app.
 * @param {{ args?: string[], env?: Record<string, string>, config?: object }} options
 *   args: the server's flags (--fake-joystick, --no-controllers); env: e.g. SIMRAIL_MQTT_PORT;
 *   config: settings/config.json to start with (default: empty settings).
 */
export async function launch({ args = [], env = {}, config = { version: 1 } } = {}) {
  mkdirSync(SHOTS, { recursive: true });
  const settings = join(DATA, 'config.json');
  writeFileSync(settings, JSON.stringify(config));
  const electron = createRequire(join(PROJECT, 'package.json'))('electron');
  const child = spawn(
    electron,
    [
      '.',
      ...args,
      `--remote-debugging-port=${PAGE_DEBUG_PORT}`,
      `--inspect=${MAIN_INSPECT_PORT}`,
      // Its own single-instance lock and localStorage: the user's packaged app may be running.
      `--user-data-dir=${join(DATA, 'user-data')}`,
    ],
    {
      cwd: PROJECT,
      env: { ...process.env, PORT, SETTINGS_FILE: settings, RUNTIME_DIR: join(DATA, 'runtime'), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));

  let target;
  for (let i = 0; i < 100 && !target; i++) {
    const list = await getJson(`http://127.0.0.1:${PAGE_DEBUG_PORT}/json`).catch(() => []);
    target = list.find((t) => t.type === 'page' && t.url.startsWith(`http://127.0.0.1:${PORT}`));
    if (!target) await sleep(300);
  }
  if (!target) {
    child.kill();
    throw new Error(`the app's page didn't show up. Its output:\n${log}`);
  }
  const page = await Cdp.connect(target.webSocketDebuggerUrl);
  await page.send('Runtime.enable');
  const [mainTarget] = await getJson(`http://127.0.0.1:${MAIN_INSPECT_PORT}/json`);
  const main = await Cdp.connect(mainTarget.webSocketDebuggerUrl);

  const app = {
    page,
    main,
    sleep,
    /** What the app (server and main process) printed. */
    log: () => log,
    /** The page's console messages and exceptions. */
    events: () => page.events,
    /** Waits until the page has loaded and reached its server (after a start or a reload). */
    async waitReady() {
      await sleep(300);
      for (let i = 0; i < 100; i++) {
        const ready = await page
          .eval(`document.readyState === 'complete' && document.getElementById('status')?.dataset.state !== 'offline'`)
          .catch(() => false);
        if (ready) break;
        await sleep(100);
      }
      await sleep(800);
    },
    /** Saves a PNG of the window to SHOTS/<name>.png and returns its path. */
    async shot(name) {
      const res = await page.send('Page.captureScreenshot', { format: 'png' });
      const file = join(SHOTS, `${name}.png`);
      writeFileSync(file, Buffer.from(res.result.data, 'base64'));
      return file;
    },
    /** The application menu: [{ label, submenu: [{ id, label, type, checked, enabled, role, submenu }] }]. */
    menu() {
      return main.eval(`(() => {
        const { Menu } = require('electron');
        const walk = (menu) => menu.items.map((i) => ({ id: i.id, label: i.label, type: i.type, checked: i.checked,
          enabled: i.enabled, role: i.role, submenu: i.submenu ? walk(i.submenu) : undefined }));
        return walk(Menu.getApplicationMenu());
      })()`);
    },
    /** Clicks a menu item by id, as the user would (checkboxes and radios flip themselves). */
    clickMenu(id) {
      return main.eval(`(() => {
        const { Menu, BrowserWindow } = require('electron');
        const item = Menu.getApplicationMenu().getMenuItemById(${JSON.stringify(id)});
        if (!item) return 'no menu item ' + ${JSON.stringify(id)};
        item.click(undefined, BrowserWindow.getAllWindows()[0], undefined);
        return 'clicked';
      })()`);
    },
    async close() {
      page.close();
      main.close();
      child.kill();
      await sleep(500);
    },
  };
  await app.waitReady();
  return app;
}
