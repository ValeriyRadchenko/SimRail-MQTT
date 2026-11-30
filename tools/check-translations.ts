// npm run check-translations: the UI's texts (client/js/locales/) against what the client uses.
// - every key used in client/js (t('key'), and data-i18n* in index.html) is in en.js;
// - every language has the keys en.js has, and no others;
// - placeholders ({name}) match English, and plural entries have the forms the language needs.
// Keys built at run time (t(`sending.${state}`)) can't be found this way: their prefixes are listed
// below, and only checked to have some keys.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Entry = string | Record<string, string>;
type Dictionary = Record<string, Entry>;

const client = fileURLToPath(new URL('../client/', import.meta.url));
const localesDir = join(client, 'js', 'locales');

/** Prefixes of keys built at run time. */
const DYNAMIC_PREFIXES = [
  'sending.',
  'sent.',
  'inputs.source.',
  'mapping.',
  'channel.hat.',
  'channelDialog.capture.',
  'channelDialog.field.',
  'controllerType.',
  'mqttError.',
  'syncError.',
];

const load = async (file: string): Promise<Dictionary> =>
  ((await import(pathToFileURL(join(localesDir, file)).href)) as { default: Dictionary }).default;

const placeholders = (entry: Entry) =>
  [...new Set(Object.values(typeof entry === 'string' ? { other: entry } : entry).flatMap((text) => text.match(/\{\w+\}/g) ?? []))]
    .sort()
    .join(' ');

async function usedKeys(): Promise<Set<string>> {
  const keys = new Set<string>();
  const sources = (await readdir(join(client, 'js'))).filter((f) => f.endsWith('.js'));
  for (const file of sources) {
    const text = await readFile(join(client, 'js', file), 'utf8');
    for (const [, key] of text.matchAll(/\bt\(\s*'([^']+)'/g)) keys.add(key!);
    // t(cond ? 'a' : 'b')
    for (const [, a, b] of text.matchAll(/\bt\([^'`)]*\?\s*'([^']+)'\s*:\s*'([^']+)'/g)) keys.add(a!).add(b!);
  }
  const html = await readFile(join(client, 'index.html'), 'utf8');
  for (const [, key] of html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) keys.add(key!);
  return keys;
}

async function main(): Promise<void> {
  const problems: string[] = [];
  const en = await load('en.js');
  const languages = (await readdir(localesDir)).filter((f) => f.endsWith('.js') && f !== 'en.js');

  for (const key of await usedKeys()) {
    if (!(key in en)) problems.push(`en.js: no "${key}" (used in client/)`);
  }
  for (const prefix of DYNAMIC_PREFIXES) {
    if (!Object.keys(en).some((k) => k.startsWith(prefix))) problems.push(`en.js: no keys under "${prefix}"`);
  }

  for (const file of languages) {
    const code = file.replace(/\.js$/, '');
    const dictionary = await load(file);
    const forms = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
    for (const [key, entry] of Object.entries(en)) {
      const translated = dictionary[key];
      if (translated === undefined) {
        problems.push(`${file}: no "${key}"`);
        continue;
      }
      if (placeholders(translated) !== placeholders(entry)) {
        problems.push(`${file}: "${key}" has ${placeholders(translated) || 'no placeholders'}, English ${placeholders(entry) || 'none'}`);
      }
      if (typeof entry === 'object') {
        const missing = typeof translated === 'string' ? forms : forms.filter((f) => !(f in translated));
        if (missing.length) problems.push(`${file}: "${key}" lacks the plural forms ${missing.join(', ')}`);
      }
    }
    for (const key of Object.keys(dictionary)) {
      if (!(key in en)) problems.push(`${file}: "${key}" is not in en.js`);
    }
  }

  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`Translations OK: ${Object.keys(en).length} texts in en.js, checked ${languages.join(', ')}.`);
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
