// Traduction : module i18n (t, pluriels, repli, choix de la langue), cohérence
// des dictionnaires en / fr, sélecteur de langue, HTML statique, et aucun texte
// français resté en dur dans le code (hors dictionnaires).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import en from '../src/i18n/en.js';
import fr from '../src/i18n/fr.js';
import {
  DEFAULT_LOCALE,
  LOCALE_NAMES,
  availableLocales,
  errorMessage,
  getLocale,
  isPluralEntry,
  localizedError,
  msg,
  onLocaleChange,
  resolveLocale,
  setLocale,
  t,
  translate,
} from '../src/i18n/index.js';
import { LOCALE_SETTING_KEY, loadLocaleSetting, saveLocaleSetting } from '../src/ui/format.js';
import { localePickerView, nextLocaleChoice, syncLocalePicker } from '../src/ui/locale-picker.js';
import { applyStaticTranslations, parseI18nAttr, richText } from '../src/ui/i18n-dom.js';
import { h } from '../src/ui/dom.js';
import { FakeNode, installFakeDom } from './helpers/fake-dom.js';

installFakeDom();

/** Feuilles d'un dictionnaire : `{ 'a.b.c': texte | entrée plurielle }`. */
function leaves(node, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(node)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string' || isPluralEntry(v)) out[key] = v;
    else leaves(v, key, out);
  }
  return out;
}

const forms = (v) => (typeof v === 'string' ? [v] : Object.values(v));
const params = (v) => new Set(forms(v).flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1])));

const EN = leaves(en);
const FR = leaves(fr);

/** Avertissements « clé absente » relevés pendant un appel. */
function captureWarnings(fn) {
  const seen = [];
  const warn = console.warn;
  console.warn = (...args) => seen.push(args.join(' '));
  try {
    return [fn(), seen];
  } finally {
    console.warn = warn;
  }
}

// ---------------------------------------------------------------------------
// Dictionnaires
// ---------------------------------------------------------------------------

test('dictionnaires : en et fr ont exactement les mêmes clés', () => {
  assert.ok(Object.keys(EN).length > 1000, `seulement ${Object.keys(EN).length} clés`);
  assert.deepEqual(Object.keys(FR).sort(), Object.keys(EN).sort());
});

test('dictionnaires : mêmes paramètres {x} dans les deux langues', () => {
  for (const key of Object.keys(EN)) assert.deepEqual([...params(FR[key])].sort(), [...params(EN[key])].sort(), key);
});

test('dictionnaires : formes plurielles complètes (one et other), choisies par {count}', () => {
  let plurals = 0;
  for (const [lang, dict] of [
    ['en', EN],
    ['fr', FR],
  ]) {
    for (const [key, v] of Object.entries(dict)) {
      if (typeof v === 'string') continue;
      plurals++;
      assert.ok(typeof v.one === 'string' && typeof v.other === 'string', `${lang} ${key} : one et other`);
      // La forme générale cite le compte (la forme « one » peut l'écrire en toutes lettres).
      assert.ok(params(v).has('count') || /\{count\}/.test(v.other), `${lang} ${key} : pluriel sans {count}`);
    }
  }
  assert.ok(plurals > 0);
});

test('dictionnaires : aucun texte vide, et rien de français dans le dictionnaire anglais', () => {
  for (const [key, v] of Object.entries(EN)) {
    for (const s of forms(v)) {
      assert.ok(s.trim().length > 0, key);
      assert.doesNotMatch(s, /[àâçéèêëîïôûùüÿœæÀÂÇÉÈÊËÎÏÔÛÙÜŒ«»]/, key);
    }
  }
  for (const [key, v] of Object.entries(FR)) for (const s of forms(v)) assert.ok(s.trim().length > 0, key);
});

// ---------------------------------------------------------------------------
// t(), pluriels, repli
// ---------------------------------------------------------------------------

test('t : langue courante, interpolation, paramètre absent laissé tel quel', () => {
  setLocale('en');
  assert.equal(t('theme.light.label'), 'Light');
  setLocale('fr');
  assert.equal(t('theme.light.label'), 'Clair');
  assert.equal(translate('en', 'theme.dark.title'), 'Dark theme');
  en.__test = { greet: 'Hello {name}, {name}! {missing}', nested: 'Theme: {theme}' };
  fr.__test = { greet: 'Bonjour {name}, {name} ! {missing}', nested: 'Thème : {theme}' };
  try {
    assert.equal(translate('en', '__test.greet', { name: 'Ada' }), 'Hello Ada, Ada! {missing}');
    assert.equal(translate('fr', '__test.greet', { name: 0 }), 'Bonjour 0, 0 ! {missing}');
    // Un paramètre qui est un message est traduit dans la même langue.
    assert.equal(translate('fr', '__test.nested', { theme: msg('theme.dark.label') }), 'Thème : Sombre');
    assert.equal(translate('en', '__test.nested', { theme: msg('theme.dark.label') }), 'Theme: Dark');
  } finally {
    delete en.__test;
    delete fr.__test;
  }
});

test('t : pluriel par Intl.PluralRules, valeur exacte =n prioritaire', () => {
  en.__test = { n: { one: '{count} change', other: '{count} changes' } };
  fr.__test = { n: { '=0': 'aucune modification', one: '{count} modification', other: '{count} modifications' } };
  try {
    assert.deepEqual(
      [0, 1, 2].map((count) => translate('en', '__test.n', { count })),
      ['0 changes', '1 change', '2 changes'],
    );
    assert.deepEqual(
      [0, 1, 2].map((count) => translate('fr', '__test.n', { count })),
      ['aucune modification', '1 modification', '2 modifications'],
    );
    // Sans compte : forme générale.
    assert.equal(translate('en', '__test.n'), '{count} changes');
  } finally {
    delete en.__test;
    delete fr.__test;
  }
});

test('t : repli sur l’anglais (langue inconnue, clé absente en français), puis sur la clé avec un avertissement', () => {
  en.__test = { onlyEn: 'English only' };
  try {
    assert.equal(translate('de', 'theme.light.label'), 'Light');
    assert.equal(translate('fr', '__test.onlyEn'), 'English only');
    const [text, warnings] = captureWarnings(() => translate('fr', '__test.nowhere'));
    assert.equal(text, '__test.nowhere');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /__test\.nowhere/);
    // Un seul avertissement par clé.
    assert.equal(captureWarnings(() => translate('en', '__test.nowhere'))[1].length, 0);
    // Un nœud intermédiaire n'est pas un texte.
    assert.equal(captureWarnings(() => translate('en', 'theme'))[0], 'theme');
  } finally {
    delete en.__test;
  }
});

test('msg : traduit au moment de l’affichage ; égalité structurelle', () => {
  const m = msg('theme.system.label');
  setLocale('en');
  assert.equal(String(m), 'System theme');
  setLocale('fr');
  assert.equal(`${m}`, 'Thème du système');
  assert.equal([m, msg('theme.light.label')].join(' / '), 'Thème du système / Clair');
  assert.deepEqual(msg('theme.light.label', { a: 1 }), msg('theme.light.label', { a: 1 }));
});

test('erreurs codées : message anglais pour les journaux, texte traduit à l’affichage', () => {
  const e = localizedError(RangeError, 'theme.dark.title');
  assert.ok(e instanceof RangeError);
  assert.equal(e.message, 'Dark theme');
  assert.equal(e.code, 'theme.dark.title');
  assert.equal(errorMessage(e, 'fr'), 'Thème sombre');
  // Erreur ordinaire, ou dont le code n'est pas une clé : son message.
  assert.equal(errorMessage(Object.assign(new Error('boom'), { code: 'ENOENT' }), 'fr'), 'boom');
  assert.equal(errorMessage(null), '');
});

// ---------------------------------------------------------------------------
// Choix de la langue
// ---------------------------------------------------------------------------

test('langue : réglage mémorisé, puis langues du navigateur (fr*), puis anglais', () => {
  assert.equal(DEFAULT_LOCALE, 'en');
  assert.deepEqual([...availableLocales], ['en', 'fr']);
  assert.deepEqual(LOCALE_NAMES, { en: 'English', fr: 'Français' });
  assert.equal(resolveLocale(), 'en');
  assert.equal(resolveLocale({ languages: ['fr-CA', 'en'] }), 'fr');
  assert.equal(resolveLocale({ languages: ['de-DE', 'fr'] }), 'fr');
  assert.equal(resolveLocale({ languages: ['en-GB', 'fr-FR'] }), 'en');
  assert.equal(resolveLocale({ languages: ['de', 'es'] }), 'en');
  assert.equal(resolveLocale({ stored: 'en', languages: ['fr-FR'] }), 'en');
  assert.equal(resolveLocale({ stored: 'fr', languages: ['en-US'] }), 'fr');
  assert.equal(resolveLocale({ stored: 'klingon', languages: ['fr'] }), 'fr');
  assert.equal(resolveLocale({ stored: null, languages: undefined }), 'en');
});

test('setLocale / getLocale / onLocaleChange : langue inconnue → anglais, abonnés prévenus seulement si elle change', () => {
  setLocale('en');
  const seen = [];
  const off = onLocaleChange((l) => seen.push(l));
  assert.equal(setLocale('fr-BE'), 'fr');
  assert.equal(getLocale(), 'fr');
  setLocale('fr');
  assert.equal(setLocale('xx'), 'en');
  off();
  setLocale('fr');
  assert.deepEqual(seen, ['fr', 'en']);
});

const memoryStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const brokenStore = {
  getItem: () => {
    throw new Error('refusé');
  },
  setItem: () => {
    throw new Error('plein');
  },
};

test('réglage de la langue : mémorisé dans le stockage local, tolérant aux erreurs', () => {
  const s = memoryStore();
  assert.equal(loadLocaleSetting(s), null);
  assert.equal(saveLocaleSetting(s, 'fr'), true);
  assert.equal(s.m.get(LOCALE_SETTING_KEY), 'fr');
  assert.equal(loadLocaleSetting(s), 'fr');
  assert.equal(saveLocaleSetting(s, 'de'), false);
  assert.equal(loadLocaleSetting(memoryStore({ [LOCALE_SETTING_KEY]: 'de' })), null);
  assert.equal(loadLocaleSetting(null), null);
  assert.equal(loadLocaleSetting(brokenStore), null);
  assert.equal(saveLocaleSetting(brokenStore, 'en'), false);
  assert.equal(saveLocaleSetting(null, 'en'), false);
});

test('sélecteur de langue : deux radios nommés dans leur langue, tabulation itinérante, flèches', () => {
  const buttons = localePickerView('fr', () => {});
  assert.deepEqual(
    buttons.map((b) => [b.getAttribute('role'), b.dataset.locale, b.getAttribute('lang'), b.getAttribute('aria-label'), b.textContent, b.getAttribute('aria-checked'), b.getAttribute('tabindex')]),
    [
      ['radio', 'en', 'en', 'English', 'EN', 'false', '-1'],
      ['radio', 'fr', 'fr', 'Français', 'FR', 'true', '0'],
    ],
  );
  const group = new FakeNode('div');
  group.append(...buttons);
  syncLocalePicker(group, 'en');
  assert.deepEqual(
    buttons.map((b) => [b.getAttribute('aria-checked'), b.getAttribute('tabindex')]),
    [
      ['true', '0'],
      ['false', '-1'],
    ],
  );
  assert.equal(nextLocaleChoice('en', 'ArrowRight'), 'fr');
  assert.equal(nextLocaleChoice('fr', 'ArrowDown'), 'en');
  assert.equal(nextLocaleChoice('en', 'ArrowLeft'), 'fr');
  assert.equal(nextLocaleChoice('fr', 'Home'), 'en');
  assert.equal(nextLocaleChoice('en', 'End'), 'fr');
  assert.equal(nextLocaleChoice('en', 'Enter'), null);
});

// ---------------------------------------------------------------------------
// HTML statique
// ---------------------------------------------------------------------------

test('data-i18n : contenu et attributs traduits, balises simples seulement', () => {
  assert.deepEqual(parseI18nAttr('aria-label:a.b; title : c.d;;bad'), [
    ['aria-label', 'a.b'],
    ['title', 'c.d'],
  ]);
  const nodes = richText('Run <code>npm test</code>, <strong>then</strong> <script>x</script>');
  assert.deepEqual(
    nodes.map((n) => (typeof n === 'string' ? n : `${n.tagName}:${n.textContent}`)),
    ['Run ', 'code:npm test', ', ', 'strong:then', ' <script>x</script>'],
  );
  const root = new FakeNode('div');
  const p = h('p', { dataset: { i18n: 'theme.dark.title' } }, 'old');
  const div = h('div', { dataset: { i18nAttr: 'aria-label:locale.picker.label;title:theme.picker.label' } });
  root.append(p, div);
  setLocale('fr');
  applyStaticTranslations(root);
  assert.equal(p.textContent, 'Thème sombre');
  assert.equal(div.getAttribute('aria-label'), 'Langue');
  assert.equal(div.getAttribute('title'), 'Thème');
  setLocale('en');
  applyStaticTranslations(root);
  assert.equal(p.textContent, 'Dark theme');
  assert.equal(div.getAttribute('aria-label'), 'Language');
});

// ---------------------------------------------------------------------------
// Aucun texte français en dur hors dictionnaires
// ---------------------------------------------------------------------------

/**
 * Littéraux de chaîne d'un source JS (commentaires retirés). Lexeur simple :
 * chaînes '…' et "…", gabarits `…` (avec ${…} imbriqués), commentaires, et
 * expressions régulières repérées par le caractère qui précède le `/`.
 */
function stringLiterals(src) {
  const out = [];
  let i = 0;
  let prev = '';
  const n = src.length;
  const readTemplate = () => {
    let text = '';
    i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') {
        text += src.slice(i, i + 2);
        i += 2;
      } else if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        let depth = 1;
        while (i < n && depth > 0) {
          const c = src[i];
          if (c === '{') depth++;
          else if (c === '}') depth--;
          else if (c === "'" || c === '"') {
            readQuoted(c);
            continue;
          } else if (c === '`') {
            out.push(readTemplate());
            continue;
          }
          i++;
        }
        text += '${…}';
      } else text += src[i++];
    }
    i++;
    return text;
  };
  const readQuoted = (q) => {
    let text = '';
    i++;
    while (i < n && src[i] !== q && src[i] !== '\n') {
      if (src[i] === '\\') {
        text += src.slice(i, i + 2);
        i += 2;
      } else text += src[i++];
    }
    i++;
    out.push(text);
  };
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      i = src.indexOf('\n', i);
      if (i < 0) break;
    } else if (c === '/' && src[i + 1] === '*') {
      i = src.indexOf('*/', i + 2) + 2;
      if (i < 2) break;
    } else if (c === "'" || c === '"') {
      readQuoted(c);
      prev = 'x';
    } else if (c === '`') {
      out.push(readTemplate());
      prev = 'x';
    } else if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev))) {
      // Expression régulière : ignorée (classes de caractères comprises).
      i++;
      let inClass = false;
      while (i < n && (inClass || src[i] !== '/')) {
        if (src[i] === '\\') i++;
        else if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        i++;
      }
      i++;
      while (/[a-z]/.test(src[i] ?? '')) i++;
      prev = 'x';
    } else {
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  return out;
}

const ACCENTED = /[àâçéèêëîïôûùüÿœæÀÂÇÉÈÊËÎÏÔÛÙÜŒ«»]/;
/** Mots-outils français fréquents dans une phrase (heuristique : au moins deux d'entre eux, ou un seul suivi d'un mot). */
const FRENCH_WORDS = /\b(le|la|les|des|une|du|au|aux|est|sont|pour|avec|sans|dans|sur|pas|aucun|aucune|touche|couche|clavier|réglage|cliquez|choisissez)\b/gi;

/**
 * Exceptions justifiées : textes qui ne sont pas de l'interface ou qui ne se
 * traduisent pas.
 */
const EXCEPTIONS = [
  // Nom de la langue dans sa propre langue (sélecteur EN / FR).
  /^Français$/,
];

function suspiciousLiterals(file) {
  const src = readFileSync(file, 'utf8');
  return stringLiterals(src).filter((s) => {
    if (EXCEPTIONS.some((re) => re.test(s))) return false;
    if (ACCENTED.test(s)) return true;
    const words = s.match(FRENCH_WORDS) ?? [];
    return words.length >= 2 && /\s/.test(s);
  });
}

test('le lexeur de littéraux ignore commentaires et expressions régulières', () => {
  const src = "// Une touche pour la couche\nconst a = 'x'; /* réglé */ const r = /é[/]+/g; const b = `y ${f('z')} w`; const c = \"d'é\";";
  assert.deepEqual(stringLiterals(src), ['x', 'z', 'y ${…} w', "d'é"]);
});

test('aucun texte français en dur dans src/ (hors dictionnaires src/i18n/)', () => {
  const root = new URL('../src/', import.meta.url);
  const offenders = [];
  for (const dir of ['ui', 'model', 'protocol', 'device']) {
    for (const name of readdirSync(new URL(`${dir}/`, root)).filter((f) => f.endsWith('.js'))) {
      for (const s of suspiciousLiterals(new URL(`${dir}/${name}`, root))) offenders.push(`${dir}/${name} : ${JSON.stringify(s)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('le test du français en dur reconnaît une phrase ou un accent', () => {
  const check = (s) => ACCENTED.test(s) || ((s.match(FRENCH_WORDS) ?? []).length >= 2 && /\s/.test(s));
  assert.ok(check('Écrire'));
  assert.ok(check('Choisissez une touche pour la modifier'));
  assert.ok(!check('Choose a key to edit it'));
  assert.ok(!check('LCTRL'));
});
