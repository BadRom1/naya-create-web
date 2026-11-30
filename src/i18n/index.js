/**
 * @module i18n
 *
 * UI translation, without DOM (usable under Node and by the lower layers).
 *
 * - `t(key, params)`: text in the current locale. `{name}` is replaced by
 *   `params.name`; a parameter that is itself a message (`msg(key, params)`)
 *   is translated in the same locale. An entry `{ one, other }` (optionally
 *   with `'=0'`, `'=2'`… for an exact value) is a plural form selected by
 *   `params.count` with `Intl.PluralRules`.
 * - Fallback: unknown locale → English; key missing in a locale → English;
 *   key missing everywhere → the key itself, with a console warning.
 * - `resolveLocale({ stored, languages })`: pure locale choice (stored
 *   setting, then browser languages, then English).
 * - `localizedError(ErrorClass, key, params)`: error whose `message` is in
 *   English (logs) and which carries `code` and `params`; `errorMessage(e)`
 *   translates it at display time.
 */

import en from './en.js';
import fr from './fr.js';

export const DEFAULT_LOCALE = 'en';
export const availableLocales = Object.freeze(['en', 'fr']);

const DICTIONARIES = Object.freeze({ en, fr });

/** Name of each locale in its own language (EN / FR selector). */
export const LOCALE_NAMES = Object.freeze({ en: 'English', fr: 'Français' });

const PLURAL_CATEGORIES = Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other']);

let current = DEFAULT_LOCALE;
const listeners = new Set();
const warned = new Set();

/** Closest supported locale (`fr-CA` → `fr`), or null. */
export function normalizeLocale(locale) {
  if (typeof locale !== 'string' || !locale) return null;
  const lower = locale.toLowerCase();
  if (availableLocales.includes(lower)) return lower;
  const primary = lower.split(/[-_]/)[0];
  return availableLocales.includes(primary) ? primary : null;
}

/**
 * Stored setting if supported, else the first supported browser language,
 * else English.
 */
export function resolveLocale({ stored = null, languages = [] } = {}) {
  const saved = normalizeLocale(stored);
  if (saved) return saved;
  for (const lang of languages ?? []) {
    const l = normalizeLocale(lang);
    if (l) return l;
  }
  return DEFAULT_LOCALE;
}

export const getLocale = () => current;

/** Unknown locale → English; notifies subscribers only on an actual change. Returns the locale applied. */
export function setLocale(locale) {
  const next = normalizeLocale(locale) ?? DEFAULT_LOCALE;
  if (next === current) return current;
  current = next;
  for (const fn of [...listeners]) fn(current);
  return current;
}

/** Returns the unsubscribe function. */
export function onLocaleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Deferred message: translated at display time (parameter of another message,
 * problem reported by a lower layer, log entry).
 * `String(m)`, `${m}` and `[m].join()` give the text in the current locale.
 */
const MESSAGE_PROTO = Object.freeze({
  toString() {
    return translate(current, this.key, this.params);
  },
});

export const msg = (key, params) => Object.freeze(Object.assign(Object.create(MESSAGE_PROTO), { key, params: params ?? {} }));

const isMessage = (v) => v !== null && typeof v === 'object' && typeof v.key === 'string' && 'params' in v;

/** Plural entry: object whose keys are all CLDR categories or exact values `=n`, including `other`. */
export function isPluralEntry(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v) || typeof v.other !== 'string') return false;
  return Object.keys(v).every((k) => PLURAL_CATEGORIES.includes(k) || /^=\d+$/.test(k));
}

function lookup(dict, key) {
  let node = dict;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) return undefined;
    node = node[part];
  }
  return typeof node === 'string' || isPluralEntry(node) ? node : undefined;
}

const pluralRules = new Map();
function pluralCategory(locale, count) {
  if (!pluralRules.has(locale)) pluralRules.set(locale, new Intl.PluralRules(locale));
  return pluralRules.get(locale).select(count);
}

function choosePlural(entry, locale, count) {
  if (typeof count !== 'number') return entry.other;
  const exact = entry[`=${count}`];
  if (typeof exact === 'string') return exact;
  return entry[pluralCategory(locale, count)] ?? entry.other;
}

/** Whether the key exists in this locale (no fallback). */
export function hasKey(key, locale = current) {
  const dict = DICTIONARIES[normalizeLocale(locale) ?? DEFAULT_LOCALE];
  return lookup(dict, key) !== undefined;
}

function formatParam(locale, v) {
  if (isMessage(v)) return translate(locale, v.key, v.params);
  if (Array.isArray(v)) return v.map((x) => formatParam(locale, x)).join(', ');
  return String(v);
}

/** Text of `key` in `locale`, falling back to English, then to the key. */
export function translate(locale, key, params = {}) {
  const loc = normalizeLocale(locale) ?? DEFAULT_LOCALE;
  let entry = lookup(DICTIONARIES[loc], key);
  if (entry === undefined && loc !== DEFAULT_LOCALE) entry = lookup(DICTIONARIES[DEFAULT_LOCALE], key);
  if (entry === undefined) {
    if (!warned.has(key)) {
      warned.add(key);
      globalThis.console?.warn?.(`i18n: missing key "${key}"`);
    }
    return key;
  }
  const p = params ?? {};
  const text = typeof entry === 'string' ? entry : choosePlural(entry, loc, p.count);
  return text.replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(p, name) && p[name] !== undefined && p[name] !== null ? formatParam(loc, p[name]) : whole));
}

export const t = (key, params) => translate(current, key, params);

/** Translates a deferred message (`msg(...)`); any other value is returned as a string (`''` for null/undefined). */
export function render(m, locale = current) {
  if (isMessage(m)) return translate(locale, m.key, m.params);
  return m === null || m === undefined ? '' : String(m);
}

/**
 * Translatable error: `message` in English (logs, console), `code` (dictionary
 * key) and `params` for display in the UI locale.
 * `ErrorClass` keeps the type callers expect (RangeError, TypeError…).
 */
export function localizedError(ErrorClass, key, params = {}, options) {
  const e = new ErrorClass(translate(DEFAULT_LOCALE, key, params), options);
  e.code = key;
  e.params = params;
  return e;
}

/** Makes an existing error translatable (project error classes): sets `error.code` = dictionary key and `error.params`. */
export function localize(error, key, params = {}) {
  error.code = key;
  error.params = params;
  return error;
}

/** Error text in the current locale (or `locale`): translation of its `code` if it is a known key, else its `message`. */
export function errorMessage(e, locale = current) {
  if (e === null || e === undefined) return '';
  if (typeof e === 'string') return e;
  if (typeof e.code === 'string' && hasKey(e.code, DEFAULT_LOCALE)) return translate(locale, e.code, e.params);
  return e.message ?? String(e);
}
