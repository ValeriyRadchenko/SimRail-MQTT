import { ServerConnection } from './connection.js';
import { DevicesView } from './devices-view.js';
import { LANGUAGES, getLanguage, setLanguage, t, tOptional, translateDocument } from './i18n.js';
import { InputsView } from './inputs-view.js';
import { JoysticksView } from './joysticks-view.js';
import { readStored, store } from './storage.js';
import { TestingPanel } from './testing-panel.js';

const $ = (id) => document.getElementById(id);

translateDocument();

const languageSelect = $('language');
languageSelect.replaceChildren(
  ...LANGUAGES.map(({ code, name }) => {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = name;
    option.lang = code;
    return option;
  }),
);
languageSelect.value = getLanguage();
languageSelect.addEventListener('change', () => setLanguage(languageSelect.value));

const state = {
  serverOnline: false,
  /** @type {{ state: 'connected' | 'waiting', broker: string, error?: string, errorCode?: string } | null} */
  mqtt: null,
  /** @type {{ name: string | null, vehicleDesignation: string | null } | null} */
  trainset: null,
  /** Vehicle the server recognised from the live topics, e.g. "Dragon 2 (ET25 / E6ACTa)". */
  vehicle: null,
};

const connection = new ServerConnection(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);

const testingPanel = new TestingPanel(document, {
  onApply: (topic, value) => connection.publish(topic, value),
  onWatch: (topic) => connection.watch(topic),
});

const inputsView = new InputsView(
  { list: $('inputs-list'), filter: $('inputs-filter'), count: $('inputs-count'), source: $('inputs-source') },
  (item, { byUser }) => testingPanel.select(item, { focus: byUser }),
);

const joysticksView = new JoysticksView(
  {
    list: $('joysticks-list'),
    count: $('joysticks-count'),
    locomotive: $('locomotive'),
    notice: $('joysticks-notice'),
    sendingStatus: $('sending-status'),
    sendingToggle: $('sending-toggle'),
    portDialog: $('port-dialog'),
    channelDialog: $('channel-dialog'),
  },
  {
    onChange: (change) => connection.updateSettings(change),
    onSync: (channel) => connection.syncEncoder(channel),
  },
);

const devicesView = new DevicesView(
  { list: $('devices-list'), count: $('devices-count'), dialog: $('device-dialog') },
  { onChange: (change) => connection.updateSettings(change) },
);

setUpTabs([$('tab-joysticks'), $('tab-devices')], 'joysticks-tab');

/** ARIA tabs: click or arrow keys switch; the choice is kept for the next visit. */
function setUpTabs(tabs, storageKey) {
  const select = (tab, focus = false) => {
    for (const t of tabs) {
      const selected = t === tab;
      t.setAttribute('aria-selected', String(selected));
      t.tabIndex = selected ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) tab.focus();
    store(storageKey, tab.id);
  };
  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      select(tabs[(i + step + tabs.length) % tabs.length], true);
    });
  }
  const saved = readStored(storageKey);
  select(tabs.find((t) => t.id === saved) ?? tabs[0]);
}

// The desktop app's window has `window.desktopApp` (electron/preload.cts): its View menu shows and
// hides the testing panel and switches the language. The page keeps the state and reports it, so
// the menu shows it too.
const desktopApp = window.desktopApp ?? null;

const testing = { section: $('testing-panel'), toggle: $('testing-toggle'), content: $('testing-content') };
const TESTING_COLLAPSED_KEY = 'simrail.testing.collapsed';
const TESTING_HIDDEN_KEY = 'simrail.testing.hidden';

/** Collapsed to its header (the title is the button), or expanded. Remembered. */
function setTestingCollapsed(collapsed) {
  testing.toggle.setAttribute('aria-expanded', String(!collapsed));
  testing.toggle.title = t(collapsed ? 'testing.expand' : 'testing.collapse');
  testing.content.hidden = collapsed;
  testing.section.dataset.collapsed = String(collapsed);
  store(TESTING_COLLAPSED_KEY, collapsed);
}

/** Shown or hidden (View → Testing panel in the desktop app). Remembered. */
function setTestingVisible(visible) {
  testing.section.hidden = !visible;
  store(TESTING_HIDDEN_KEY, !visible);
  reportToDesktopApp();
}

function reportToDesktopApp() {
  desktopApp?.reportState({ testingPanel: !testing.section.hidden, language: getLanguage(), languages: LANGUAGES });
}

testing.toggle.addEventListener('click', () =>
  setTestingCollapsed(testing.toggle.getAttribute('aria-expanded') === 'true'),
);
setTestingCollapsed(readStored(TESTING_COLLAPSED_KEY) === 'true');
setTestingVisible(readStored(TESTING_HIDDEN_KEY) !== 'true');

desktopApp?.onCommand((command) => {
  if (command.type === 'testing-panel') setTestingVisible(command.visible);
  if (command.type === 'language') setLanguage(command.language);
});

const refreshButton = $('refresh-topics');
refreshButton.addEventListener('click', () => connection.requestTopics());

/** The last MQTT problem in the user's language when the UI has its own words for it, else as the server put it. */
function mqttError() {
  const { error, errorCode } = state.mqtt ?? {};
  if (!error) return null;
  return errorCode ? tOptional(`mqttError.${errorCode}`, error) : error;
}

function render() {
  const mqttConnected = state.serverOnline && state.mqtt?.state === 'connected';

  const status = $('status');
  const text = $('status-text');
  if (!state.serverOnline) {
    status.dataset.state = 'offline';
    text.textContent = t('status.offline');
    status.title = '';
  } else if (mqttConnected) {
    status.dataset.state = 'connected';
    text.textContent = t('status.connected', { broker: state.mqtt.broker });
    status.title = '';
  } else {
    status.dataset.state = 'waiting';
    text.textContent = t('status.waiting', { broker: state.mqtt?.broker ?? '' });
    status.title = mqttError() ?? '';
  }

  const trainset = $('trainset');
  const { name, vehicleDesignation } = state.trainset ?? {};
  const parts = [name, state.vehicle ?? vehicleDesignation].filter(Boolean);
  trainset.hidden = !(mqttConnected && parts.length);
  trainset.textContent = parts.join(' · ');

  refreshButton.disabled = !mqttConnected;
  inputsView.setConnected(mqttConnected);

  testingPanel.setContext({
    serverOnline: state.serverOnline,
    mqttConnected,
    mqttError: mqttError(),
    trainset: state.trainset,
    vehicle: state.vehicle,
  });

  joysticksView.setContext({
    serverOnline: state.serverOnline,
    mqttConnected,
    vehicle: mqttConnected ? state.vehicle : null,
  });
  devicesView.setContext({ serverOnline: state.serverOnline, mqttConnected });
}

connection.addEventListener('open', () => {
  state.serverOnline = true;
  render();
});

connection.addEventListener('close', () => {
  state.serverOnline = false;
  render();
});

connection.addEventListener('message', ({ detail: message }) => {
  switch (message.type) {
    case 'mqtt-status':
      state.mqtt = message.status;
      break;
    case 'trainset':
      state.trainset = message.trainset;
      break;
    case 'inputs':
      state.vehicle = message.inputs.vehicle ?? null;
      inputsView.setInputs(message.inputs);
      joysticksView.setInputs(message.inputs);
      devicesView.setInputs(message.inputs);
      break;
    case 'value':
      // Frequent while the game moves a control: update the panel only, skip the full render.
      testingPanel.setGameValue(message.topic, message.value, message.receivedAt);
      return;
    case 'catalog':
      joysticksView.setCatalog(message.items);
      devicesView.setCatalog(message.items);
      return;
    case 'settings':
      joysticksView.setSettings(message.settings);
      devicesView.setSettings(message.settings);
      return;
    case 'joysticks':
      joysticksView.setJoysticks(message.joysticks);
      devicesView.setJoysticks(message.joysticks);
      return;
    case 'joystick-input':
      // Many per second: update the joystick only.
      joysticksView.setInput(message.input);
      devicesView.setInput(message.input);
      return;
    case 'device-state':
      devicesView.setDeviceState(message.state);
      return;
    case 'encoder-offsets':
      joysticksView.setEncoderOffsets(message.offsets);
      return;
  }
  render();
});

render();
connection.connect();
