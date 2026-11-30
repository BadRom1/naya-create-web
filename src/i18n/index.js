/**
 * @module i18n
 *
 * Traduction de l'interface, sans DOM (utilisable sous Node et par les
 * couches basses).
 *
 * - `t(key, params)` : texte de la langue courante. `{name}` est remplacé par
 *   `params.name` ; un paramètre qui est lui-même un message (`msg(key, params)`)
 *   est traduit dans la même langue. Une entrée `{ one, other }` (et
 *   éventuellement `'=0'`, `'=2'`… pour une valeur exacte) est une forme
 *   plurielle choisie par `params.count` avec `Intl.PluralRules`.
 * - Repli : langue inconnue → anglais ; clé absente d'une langue → anglais ;
 *   clé absente partout → la clé elle-même, avec un avertissement en console.
 * - `setLocale`, `getLocale`, `availableLocales`, `onLocaleChange`.
 * - `resolveLocale({ stored, languages })` : choix pur de la langue (réglage
 *   mémorisé, puis langues du navigateur, puis anglais).
 * - `localizedError(Classe, key, params)` : erreur dont `message` est en
 *   anglais (journaux) et qui porte `code` et `params` ; `errorMessage(e)` la
 *   traduit au moment de l'affichage.
 */

import en from './en.js';
import fr from './fr.js';

export const DEFAULT_LOCALE = 'en';
export const availableLocales = Object.freeze(['en', 'fr']);

const DICTIONARIES = Object.freeze({ en, fr });

/** Nom de chaque langue dans sa propre langue (sélecteur EN / FR). */
export const LOCALE_NAMES = Object.freeze({ en: 'English', fr: 'Français' });

const PLURAL_CATEGORIES = Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other']);

let current = DEFAULT_LOCALE;
const listeners = new Set();
const warned = new Set();

/** Langue prise en charge la plus proche (`fr-CA` → `fr`), ou null. */
export function normalizeLocale(locale) {
  if (typeof locale !== 'string' || !locale) return null;
  const lower = locale.toLowerCase();
  if (availableLocales.includes(lower)) return lower;
  const primary = lower.split(/[-_]/)[0];
  return availableLocales.includes(primary) ? primary : null;
}

/**
 * Langue à utiliser : réglage mémorisé s'il est connu, sinon la première
 * langue du navigateur prise en charge, sinon l'anglais.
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

/** Change la langue (inconnue → anglais) ; prévient les abonnés si elle change. Renvoie la langue retenue. */
export function setLocale(locale) {
  const next = normalizeLocale(locale) ?? DEFAULT_LOCALE;
  if (next === current) return current;
  current = next;
  for (const fn of [...listeners]) fn(current);
  return current;
}

/** Abonnement aux changements de langue ; renvoie la fonction de désabonnement. */
export function onLocaleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Message différé : traduit au moment de l'affichage (paramètre d'un autre
 * message, problème signalé par une couche basse, entrée du journal).
 * `String(m)`, `${m}` et `[m].join()` donnent le texte dans la langue courante.
 */
const MESSAGE_PROTO = Object.freeze({
  toString() {
    return translate(current, this.key, this.params);
  },
});

export const msg = (key, params) => Object.freeze(Object.assign(Object.create(MESSAGE_PROTO), { key, params: params ?? {} }));

const isMessage = (v) => v !== null && typeof v === 'object' && typeof v.key === 'string' && 'params' in v;

/** Entrée plurielle : objet dont toutes les clés sont des catégories CLDR ou des valeurs exactes `=n`, avec `other`. */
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

/** La clé existe-t-elle dans cette langue (sans repli) ? */
export function hasKey(key, locale = current) {
  const dict = DICTIONARIES[normalizeLocale(locale) ?? DEFAULT_LOCALE];
  return lookup(dict, key) !== undefined;
}

function formatParam(locale, v) {
  if (isMessage(v)) return translate(locale, v.key, v.params);
  if (Array.isArray(v)) return v.map((x) => formatParam(locale, x)).join(', ');
  return String(v);
}

/** Texte de `key` dans `locale`, avec repli sur l'anglais puis sur la clé. */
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

/** Texte de `key` dans la langue courante. */
export const t = (key, params) => translate(current, key, params);

/** Traduit un message différé (`msg(...)`), ou renvoie une chaîne telle quelle. */
export function render(m, locale = current) {
  if (isMessage(m)) return translate(locale, m.key, m.params);
  return m === null || m === undefined ? '' : String(m);
}

/**
 * Erreur traduisible : `message` en anglais (journaux, console), `code` (clé
 * du dictionnaire) et `params` pour l'affichage dans la langue de l'interface.
 * `Classe` garde le type attendu par les appelants (RangeError, TypeError…).
 */
export function localizedError(ErrorClass, key, params = {}, options) {
  const e = new ErrorClass(translate(DEFAULT_LOCALE, key, params), options);
  e.code = key;
  e.params = params;
  return e;
}

/** Marque une erreur existante comme traduisible (classes d'erreur du projet). */
export function localize(error, key, params = {}) {
  error.code = key;
  error.params = params;
  return error;
}

/** Texte d'une erreur dans la langue courante (ou `locale`) : traduction de son `code`, sinon son `message`. */
export function errorMessage(e, locale = current) {
  if (e === null || e === undefined) return '';
  if (typeof e === 'string') return e;
  if (typeof e.code === 'string' && hasKey(e.code, DEFAULT_LOCALE)) return translate(locale, e.code, e.params);
  return e.message ?? String(e);
}
