// The UI's languages. English (locales/en.js) is the source text and the fallback for anything a
// translation lacks; locales/ru.js is Russian. The language is the one chosen in the top bar (or
// the desktop app's View → Language), else the browser's, else English. Changing it reloads the
// page, so everything is rendered in the new language.
//
//   t('joysticks.empty')                     -> "No joysticks found"
//   t('testing.sent', { value: 3, topic })   -> "Sent 3 → physics_input_general/drive_handle"
//   t('joystick.axes', { count: 2 })         -> "2 axes": an entry with plural forms
//                                               ({ one, few, many, other }, see Intl.PluralRules)
//
// Static text in index.html is marked data-i18n="key" (text), data-i18n-html (text with markup),
// data-i18n-title / data-i18n-placeholder / data-i18n-aria-label (attributes); translateDocument()
// fills it in. Not translated: what comes from SimRail and the wiki (input names, descriptions,
// vehicle names) and the server's error messages.

import en from './locales/en.js';
import ru from './locales/ru.js';
import { readStored, store } from './storage.js';

/** In the order the language menus list them; `name` is in the language itself. */
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'ru', name: 'Русский' },
];

const DICTIONARIES = { en, ru };
const STORAGE_KEY = 'simrail.language';

const isLanguage = (code) => Object.hasOwn(DICTIONARIES, code);

function detectLanguage() {
  const saved = readStored(STORAGE_KEY);
  if (saved && isLanguage(saved)) return saved;
  for (const tag of navigator.languages ?? [navigator.language]) {
    const code = String(tag).toLowerCase().split('-')[0];
    if (isLanguage(code)) return code;
  }
  return 'en';
}

const language = detectLanguage();
const dictionary = DICTIONARIES[language];
const pluralRules = new Intl.PluralRules(language);

/** e.g. "ru" */
export const getLanguage = () => language;

/** Switches to another language (remembered): the page reloads in it. */
export function setLanguage(code) {
  if (!isLanguage(code)) return;
  store(STORAGE_KEY, code);
  if (code !== language) location.reload();
}

/** The text for `key` in the current language, with {name}s replaced from `params`. */
export function t(key, params) {
  let text = dictionary[key] ?? en[key];
  if (text === undefined) {
    console.warn(`[i18n] no text for "${key}"`);
    return key;
  }
  if (typeof text === 'object') text = text[pluralRules.select(params?.count ?? 0)] ?? text.other;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/** A name in quotes: “Cab light” / «Cab light». */
export const quote = (text) => t('common.quote', { text });

/** A translation if there is one, else the text as it is (for fixed texts the server sends). */
export function tOptional(key, fallback, params) {
  return Object.hasOwn(dictionary, key) || Object.hasOwn(en, key) ? t(key, params) : fallback;
}

const ATTRIBUTES = [
  ['data-i18n-title', 'title'],
  ['data-i18n-placeholder', 'placeholder'],
  ['data-i18n-aria-label', 'aria-label'],
];

/** Fills in the marked static text of the page (see above). */
export function translateDocument(root = document) {
  document.documentElement.lang = language;
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const [data, attribute] of ATTRIBUTES) {
    for (const el of root.querySelectorAll(`[${data}]`)) el.setAttribute(attribute, t(el.getAttribute(data)));
  }
}
