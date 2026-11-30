// Translation: i18n module (t, plurals, fallback, language choice), consistency
// of the en / fr dictionaries, language picker, static HTML, and no French text
// left hard-coded in the code (outside the dictionaries).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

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

/** Leaves of a dictionary: `{ 'a.b.c': text | plural entry }`. */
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

/** “Missing key” warnings collected during a call. */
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
// Dictionaries
// ---------------------------------------------------------------------------

test('dictionaries: en and fr have exactly the same keys', () => {
  assert.ok(Object.keys(EN).length > 1000, `only ${Object.keys(EN).length} keys`);
  assert.deepEqual(Object.keys(FR).sort(), Object.keys(EN).sort());
});

test('dictionaries: same {x} parameters in both languages', () => {
  for (const key of Object.keys(EN)) assert.deepEqual([...params(FR[key])].sort(), [...params(EN[key])].sort(), key);
});

test('dictionaries: complete plural forms (one and other), selected by {count}', () => {
  let plurals = 0;
  for (const [lang, dict] of [
    ['en', EN],
    ['fr', FR],
  ]) {
    for (const [key, v] of Object.entries(dict)) {
      if (typeof v === 'string') continue;
      plurals++;
      assert.ok(typeof v.one === 'string' && typeof v.other === 'string', `${lang} ${key}: one and other`);
      // The general form quotes the count (the “one” form may spell it out in words).
      assert.ok(params(v).has('count') || /\{count\}/.test(v.other), `${lang} ${key}: plural without {count}`);
    }
  }
  assert.ok(plurals > 0);
});

test('dictionaries: no empty text, and nothing French in the English dictionary', () => {
  for (const [key, v] of Object.entries(EN)) {
    for (const s of forms(v)) {
      assert.ok(s.trim().length > 0, key);
      assert.doesNotMatch(s, /[àâçéèêëîïôûùüÿœæÀÂÇÉÈÊËÎÏÔÛÙÜŒ«»]/, key);
    }
  }
  for (const [key, v] of Object.entries(FR)) for (const s of forms(v)) assert.ok(s.trim().length > 0, key);
});

// ---------------------------------------------------------------------------
// t(), plurals, fallback
// ---------------------------------------------------------------------------

test('t: current language, interpolation, missing parameter left as is', () => {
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
    // A parameter that is a message is translated into the same language.
    assert.equal(translate('fr', '__test.nested', { theme: msg('theme.dark.label') }), 'Thème : Sombre');
    assert.equal(translate('en', '__test.nested', { theme: msg('theme.dark.label') }), 'Theme: Dark');
  } finally {
    delete en.__test;
    delete fr.__test;
  }
});

test('t: plural through Intl.PluralRules, exact =n value takes precedence', () => {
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
    // Without a count: general form.
    assert.equal(translate('en', '__test.n'), '{count} changes');
  } finally {
    delete en.__test;
    delete fr.__test;
  }
});

test('t: fallback to English (unknown language, key missing in French), then to the key with a warning', () => {
  en.__test = { onlyEn: 'English only' };
  try {
    assert.equal(translate('de', 'theme.light.label'), 'Light');
    assert.equal(translate('fr', '__test.onlyEn'), 'English only');
    const [text, warnings] = captureWarnings(() => translate('fr', '__test.nowhere'));
    assert.equal(text, '__test.nowhere');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /__test\.nowhere/);
    // Only one warning per key.
    assert.equal(captureWarnings(() => translate('en', '__test.nowhere'))[1].length, 0);
    // An intermediate node is not a text.
    assert.equal(captureWarnings(() => translate('en', 'theme'))[0], 'theme');
  } finally {
    delete en.__test;
  }
});

test('msg: translated at display time; structural equality', () => {
  const m = msg('theme.system.label');
  setLocale('en');
  assert.equal(String(m), 'System theme');
  setLocale('fr');
  assert.equal(`${m}`, 'Thème du système');
  assert.equal([m, msg('theme.light.label')].join(' / '), 'Thème du système / Clair');
  assert.deepEqual(msg('theme.light.label', { a: 1 }), msg('theme.light.label', { a: 1 }));
});

test('coded errors: English message for logs, text translated on display', () => {
  const e = localizedError(RangeError, 'theme.dark.title');
  assert.ok(e instanceof RangeError);
  assert.equal(e.message, 'Dark theme');
  assert.equal(e.code, 'theme.dark.title');
  assert.equal(errorMessage(e, 'fr'), 'Thème sombre');
  // Plain error, or one whose code is not a key: its message.
  assert.equal(errorMessage(Object.assign(new Error('boom'), { code: 'ENOENT' }), 'fr'), 'boom');
  assert.equal(errorMessage(null), '');
});

// ---------------------------------------------------------------------------
// Language choice
// ---------------------------------------------------------------------------

test('language: stored setting, then browser languages (fr*), then English', () => {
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

test('setLocale / getLocale / onLocaleChange: unknown language → English, subscribers notified only when it changes', () => {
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

test('language setting: stored in local storage, error tolerant', () => {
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

test('language picker: two radios named in their own language, roving tabindex, arrow keys', () => {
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
// Static HTML
// ---------------------------------------------------------------------------

test('data-i18n: translated content and attributes, simple tags only', () => {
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

test('footer links: README and specification point to the documents of the current language', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<a href="README\.md" data-i18n="page\.footer\.readme" data-i18n-attr="href:page\.footer\.readmeHref">/);
  assert.match(html, /<a href="docs\/PROTOCOL\.md" data-i18n="page\.footer\.spec" data-i18n-attr="href:page\.footer\.specHref">/);
  const root = new FakeNode('div');
  const readme = h('a', { dataset: { i18nAttr: 'href:page.footer.readmeHref' } });
  const spec = h('a', { dataset: { i18nAttr: 'href:page.footer.specHref' } });
  root.append(readme, spec);
  setLocale('fr');
  applyStaticTranslations(root);
  assert.equal(readme.getAttribute('href'), 'README.fr.md');
  assert.equal(spec.getAttribute('href'), 'docs/PROTOCOL.fr.md');
  setLocale('en');
  applyStaticTranslations(root);
  assert.equal(readme.getAttribute('href'), 'README.md');
  assert.equal(spec.getAttribute('href'), 'docs/PROTOCOL.md');
  for (const target of ['README.md', 'README.fr.md', 'docs/PROTOCOL.md', 'docs/PROTOCOL.fr.md']) {
    assert.ok(existsSync(new URL(`../${target}`, import.meta.url)), target);
  }
});

// ---------------------------------------------------------------------------
// No hard-coded French text outside the dictionaries
// ---------------------------------------------------------------------------

/**
 * String literals of a JS source (comments stripped). Simple lexer: '…' and
 * "…" strings, `…` templates (with nested ${…}), comments, and regular
 * expressions detected by the character preceding the `/`.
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
      // Regular expression: skipped (character classes included).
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
/** Common French function words (heuristic: at least two of them in a string containing whitespace). */
const FRENCH_WORDS = /\b(le|la|les|des|une|du|au|aux|est|sont|pour|avec|sans|dans|sur|pas|aucun|aucune|touche|couche|clavier|réglage|cliquez|choisissez)\b/gi;

/**
 * Justified exceptions: texts that are not UI text or that are not translated.
 */
const EXCEPTIONS = [
  // Language name in its own language (EN / FR picker).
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

test('the literal lexer skips comments and regular expressions', () => {
  const src = "// Une touche pour la couche\nconst a = 'x'; /* réglé */ const r = /é[/]+/g; const b = `y ${f('z')} w`; const c = \"d'é\";";
  assert.deepEqual(stringLiterals(src), ['x', 'z', 'y ${…} w', "d'é"]);
});

test('no hard-coded French text in src/ (outside the src/i18n/ dictionaries)', () => {
  const root = new URL('../src/', import.meta.url);
  const offenders = [];
  for (const dir of ['ui', 'model', 'protocol', 'device']) {
    for (const name of readdirSync(new URL(`${dir}/`, root)).filter((f) => f.endsWith('.js'))) {
      for (const s of suspiciousLiterals(new URL(`${dir}/${name}`, root))) offenders.push(`${dir}/${name} : ${JSON.stringify(s)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('the hard-coded French check detects a sentence or an accent', () => {
  const check = (s) => ACCENTED.test(s) || ((s.match(FRENCH_WORDS) ?? []).length >= 2 && /\s/.test(s));
  assert.ok(check('Écrire'));
  assert.ok(check('Choisissez une touche pour la modifier'));
  assert.ok(!check('Choose a key to edit it'));
  assert.ok(!check('LCTRL'));
});
