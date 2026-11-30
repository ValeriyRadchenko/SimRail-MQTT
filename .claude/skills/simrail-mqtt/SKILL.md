---
name: simrail-mqtt
description: Map of the SimRail MQTT Controllers codebase (Node/TypeScript server, plain-JS browser UI, Electron desktop app, joysticks driving SimRail over MQTT). Load it before reading or changing code in this repository. It says which files to open for a task, the conventions every change follows (translations, settings, mirrored client/server logic, README), and how to check a change without the game or hardware, including a ready-made script that drives the desktop app and takes screenshots.
---

# SimRail MQTT Controllers

Joysticks (Arduino-style serial ports and USB game controllers) drive SimRail's inputs over its MQTT
interface. A local server reads the joysticks, maps their channels to SimRail inputs ("features")
per locomotive and publishes the values. A browser UI (or the Electron window) sets it all up.
`README.md` is the user manual and the reference for behaviour: read the section you touch, and
update it with every user-visible change.

## How it fits together

```
SimRail (MQTT broker :1883) <-mqtt-> server/src/simrail/bridge.ts
joysticks (COM ports, SDL) --------> server/src/joysticks/*  -> sender.ts (values -> MQTT)
                                     server/src/devices/engine.ts (virtual devices -> sender)
server/src/index.ts wires these and ws.ts <-WebSocket /ws-> client/js/connection.js
settings/config.json <- server/src/settings/store.ts (validated by schema.ts)
electron/main.ts: runs the server (dist/) in a utility process + a window on http://127.0.0.1:8090
```

- The server is the source of truth. The client never changes settings locally: it sends
  `update-settings` with a `SettingsChange` ({ kind: 'binding' | 'device' | 'joystick' | … }), the
  server validates it (schema.ts `parse*`), saves it and broadcasts the whole `settings` to every tab.
- Message shapes live in `server/src/protocol.ts`, with a summary at the top of
  `client/js/connection.js`. A new message touches protocol.ts (+ `parseClientMessage`), index.ts
  (snapshot / broadcast / handler), connection.js's comment and the `switch` in `client/js/main.js`.
- `client/js/main.js` keeps the connection state and `render()` pushes it into the views
  (`setContext`). High-frequency messages (`value`, `joystick-input`) update one view directly.
- SimRail does **not** publish input changes. Values are read by polling `request_topics` with the
  topic as prefix (bridge.ts `watch`). Published values are raw float32 LE; received ones carry a
  type byte. Details are in the README's "How it talks to SimRail".

## Where to change what

| Task | Files |
| --- | --- |
| Any UI text | `client/js/locales/en.js` + `ru.js`, used via `t()`; see Translations below |
| Testing panel | `client/js/testing-panel.js`, `value-range.js` (range from wiki text); collapse/hide in `main.js` |
| Inputs column | `inputs-view.js`, `humanize.js` (snake_case -> title, stays English) |
| Joystick cards, channel assignment | `joysticks-view.js`, `joystick-dialogs.js`, `axis-meter.js`, `axis-mapping.js` |
| Virtual devices | `devices-view.js`, `device-dialog.js`, `devices.js`; server `devices/engine.ts`, `devices/logic.ts` |
| Which features a locomotive has | `client/js/features.js` (catalogue + live topics) |
| A setting | `server/src/settings/schema.ts` (type, `parse*`, `SettingsChange`, `applyChange`), README "Settings file" |
| Reading joysticks | `server/src/joysticks/serial.ts`, `controllers.ts` (SDL), `mask.ts`, `manager.ts`, `fake.ts` |
| What reaches the game | `server/src/joysticks/sender.ts` (rate limit, pause, resync, encoder offsets), `mapping.ts` |
| MQTT, topics, catalogue | `server/src/simrail/*`, `server/data/*.json` |
| Desktop window, menu | `electron/main.ts`, `strings.ts`; page <-> menu via `bridge.ts`, `preload.cts`, `window.desktopApp` in `main.js` |
| Packaging, release | `electron-builder.js`, `.github/workflows/release.yml`, `tsconfig.build.json` |

## Conventions

- **Client is plain ES modules, no build, no framework.** Classes with `#private` fields. Views
  render HTML strings into `innerHTML`: pass every data value and every translated text through
  `escapeHtml` (each module has its own copy). Lists are rebuilt whole, and keyboard focus is
  restored through `data-focus-key`. A `<select>` is only rebuilt when its options changed, or an
  open dropdown closes.
- **Dialogs** extend `ModalForm` (`joystick-dialogs.js`): `this.$('role')` finds `[data-role]`,
  `submit()` validates into a friendly message, and `send()` waits for the server and closes only
  on success. Edits are previewed live against the joysticks before saving.
- **Mirrored logic.** `client/js/axis-mapping.js` mirrors `server/src/joysticks/mapping.ts`, and
  `client/js/devices.js` mirrors `server/src/devices/logic.ts`. Defaults (baud rate, mask,
  `CONTROLLER_PREFIX`, pulse limits) are repeated in the client too. Change both sides together.
- **Channels**: a joystick's values in order; serial ones from the mask (`{a,a,b}`), controllers'
  axes, then buttons, then each hat as four buttons. Axes are 0–1023, buttons 0/1, encoders (`e`,
  serial only) any whole number. The server names them "Axis 1", "Button 3", "Encoder 1", "Hat 1 up";
  the client translates those (`channelLabel`). An encoder's offset from Sync is runtime state in
  sender.ts (not a setting), sent to the client as `encoder-offsets`.
- **UI preferences** are in localStorage (`client/js/storage.js`): `simrail.language`,
  `simrail.testing.collapsed`, `simrail.testing.hidden`, `simrail.slider.live`, `joysticks-tab`.
  Everything else is in settings/config.json.
- **Comments** say what something is for and why, in plain sentences. Match the surrounding style.
- **Commits**: subject in the third person present ("Adds …", "Makes …"), body says why.

## Translations

- `en.js` is the source text and the fallback; `ru.js` has the same keys. `t('key', { name })`
  fills `{name}`. An entry can be `{ one, few, many, other }` for plurals (`t(key, { count })`,
  Intl.PluralRules). `quote(text)` gives “…” or «…».
- Static HTML: `data-i18n="key"` (text), `data-i18n-html` (text with markup),
  `data-i18n-title` / `-placeholder` / `-aria-label`. Keep the English in the HTML too.
- Fixed English texts from the server: translate on the client with `tOptional('prefix.' + text,
  text)` (see `controllerType.*`), or send a code next to the text (`MqttStatus.errorCode`).
- Not translated: input names, wiki descriptions, vehicle names, other server errors.
- Changing the language reloads the page, so text can be looked up at render time without
  re-render plumbing. Module-level tables use getters (`DEVICE_TYPES` in devices.js).
- Run `npm run check-translations` after touching texts. A key built at run time
  (`` t(`sending.${state}`) ``) needs its prefix listed in `tools/check-translations.ts`.
- The Electron menu and dialogs: `electron/strings.ts`, following the language the page reports.

## Checking a change

There are no unit tests. Check the parts you touched:

1. `npm run typecheck`: ts-node only transpiles, so type errors show up only here.
2. `npm run check-translations` if texts changed.
3. Run it without the game or hardware: `npm run fake-simrail` (a broker that acts like SimRail;
   type `set drive_handle 12` in its terminal) and `--fake-joystick` (FAKE1 `{a,a}` sweeping,
   FAKE2 four buttons with mask `{b,b,b,b}`, FAKE3 an encoder with mask `{e}`). See the README's
   "Developing without the game".
4. In the desktop app: `npm run build` first (the app runs dist/; client/ is served as is). Then use
   [scripts/drive-app.mjs](scripts/drive-app.mjs) to start it isolated, run JS in the page, click
   menu items and take screenshots (read the PNGs to look at them).

**The user may have the packaged app running.** It holds port 8090, its MQTT client connects to
whatever listens on 1883, and its single-instance lock and localStorage sit in
`%APPDATA%\SimRail Controllers`. A second `npm run app` would just focus it and quit. drive-app.mjs therefore uses port 8091, a temp
settings file and `--user-data-dir`. For `npm start` or `npm run dev`, set `PORT=8091` and
`SETTINGS_FILE` to a copy, so the user's `settings/config.json` is left alone. Give a fake broker
another port (`FAKE_SIMRAIL_PORT=1884` with `SIMRAIL_MQTT_PORT=1884`).

## Gotchas

- The window is sandboxed: the preload must be CommonJS (`electron/preload.cts` -> `.cjs`) and can
  import only types. Its IPC channel names are repeated from `bridge.ts`.
- `npm start` runs the TypeScript sources; the desktop app and the release build run `dist/`.
- The release workflow starts tsc and electron-builder with `node …/cli.js`: through npm's .bin
  shims, electron-builder exited 0 on the runner without building.
- `core.autocrlf=true`: "LF will be replaced by CRLF" warnings are expected.
- On this Windows machine the Bash tool can fail to parse long quoted heredocs ("unexpected EOF").
  Write the script to a file with the Write tool and run that instead.
