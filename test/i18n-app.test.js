// Translation of the static HTML (index.html) and of the controller texts (src/ui/app.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import en from '../src/i18n/en.js';
import { hasKey, setLocale, translate } from '../src/i18n/index.js';
import { parseI18nAttr } from '../src/ui/i18n-dom.js';

setLocale('en');

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const html = read('index.html');
const appSource = read('src/ui/app.js');

// Accented letters and French quotes: absent from English text.
const FRENCH = /[àâäçéèêëîïôöùûüÿœæÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸŒÆ«»]/;

const collapse = (s) => s.replace(/\s+/g, ' ').trim();

const visibleHtml = html
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<script\b[\s\S]*?<\/script>/g, '')
  .replace(/<style\b[\s\S]*?<\/style>/g, '');

const i18nElements = [...visibleHtml.matchAll(/<(\w+)\b([^>]*?)\sdata-i18n="([^"]+)"([^>]*)>([\s\S]*?)<\/\1>/g)].map((m) => ({
  tag: m[1],
  key: m[3],
  content: m[5],
}));
const i18nAttrs = [...html.matchAll(/<\w+\b[^>]*\sdata-i18n-attr="([^"]+)"[^>]*>/g)].map((m) => ({
  tag: m[0],
  pairs: parseI18nAttr(m[1]),
}));

test('index.html: default language is English (lang="en")', () => {
  assert.match(html, /<html lang="en">/);
});

test('index.html: every data-i18n / data-i18n-attr key exists in English and French', () => {
  const keys = [...i18nElements.map((e) => e.key), ...i18nAttrs.flatMap((a) => a.pairs.map(([, key]) => key))];
  assert.ok(keys.length > 50, `keys found: ${keys.length}`);
  for (const key of keys) {
    assert.ok(hasKey(key, 'en'), `en: ${key}`);
    assert.ok(hasKey(key, 'fr'), `fr: ${key}`);
  }
});

test('index.html: the HTML English text is the dictionary text (page without JS = translated page)', () => {
  for (const { key, content } of i18nElements) {
    assert.equal(collapse(content), collapse(translate('en', key)), key);
  }
  for (const { tag, pairs } of i18nAttrs) {
    for (const [attr, key] of pairs) {
      const value = tag.match(new RegExp(`\\s${attr}="([^"]*)"`))?.[1];
      assert.equal(value, translate('en', key), `${attr} → ${key}`);
    }
  }
});

test('index.html: data-i18n only on elements with no child other than <code>, <strong>, <em>, <kbd>', () => {
  for (const { key, content } of i18nElements) {
    const tags = [...content.matchAll(/<\/?(\w+)/g)].map((m) => m[1]);
    assert.deepEqual(
      tags.filter((t) => !['code', 'strong', 'em', 'kbd'].includes(t)),
      [],
      key,
    );
  }
  // Elements filled by app.js: never translated by the static HTML.
  for (const id of ['status', 'error', 'log', 'find-status', 'changes-count', 'backup-status', 'log-status', 'picker-status', 'btn-flash', 'flash-dialog-summary']) {
    assert.doesNotMatch(html, new RegExp(`<\\w+[^>]*id="${id}"[^>]*data-i18n=`), id);
  }
});

test('index.html: no French word in visible text or readable attributes (proper nouns aside)', () => {
  const text = visibleHtml.replace(/<[^>]*>/g, ' ');
  const words = text.split(/\s+/).filter((w) => FRENCH.test(w));
  assert.deepEqual(words, []);
  const attrs = [...visibleHtml.matchAll(/\s(?:title|aria-label|placeholder|alt)="([^"]*)"/g)].map((m) => m[1]).filter((v) => FRENCH.test(v));
  assert.deepEqual(attrs, []);
  assert.match(visibleHtml, /<title[^>]*>Naya Create — open-source configurator<\/title>/);
});

/** Leaves (strings) of a dictionary subtree, with their key. */
function leaves(node, prefix) {
  if (typeof node === 'string') return [[prefix, node]];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, `${prefix}.${k}`));
}

test('English dictionary (page, app): no French text', () => {
  const bad = [...leaves(en.page, 'page'), ...leaves(en.app, 'app')].filter(([, v]) => FRENCH.test(v));
  assert.deepEqual(bad, []);
});

test('app.js: every quoted "app.…" / "page.…" key exists in English and French', () => {
  const keys = new Set([...appSource.matchAll(/'((?:app|page)\.[\w.]+)'/g)].map((m) => m[1]));
  assert.ok(keys.size > 60, `keys found: ${keys.size}`);
  for (const key of keys) {
    assert.ok(hasKey(key, 'en'), `en: ${key}`);
    assert.ok(hasKey(key, 'fr'), `fr: ${key}`);
  }
});

test('app.js: no hard-coded French text left in the code (comments aside)', () => {
  const code = appSource
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/(^|\s)\/\/.*$/, ''))
    .join('\n');
  const literals = [...code.matchAll(/'[^'\n]*'|`[^`]*`|"[^"\n]*"/g)].map((m) => m[0]).filter((s) => FRENCH.test(s));
  assert.deepEqual(literals, []);
});

test('controller texts: French unchanged from before, English with plurals', () => {
  const fr = (key, params) => translate('fr', key, params);
  const enT = (key, params) => translate('en', key, params);
  // French: « (s) » whatever the count, 0 included.
  assert.equal(fr('app.log.copied', { count: 0 }), '0 ligne(s) copiée(s).');
  assert.equal(fr('app.log.copied', { count: 1 }), '1 ligne(s) copiée(s).');
  assert.equal(fr('app.backup.imported', { name: 'a.json', count: 2 }), '« a.json » importé : 2 différence(s) avec la lecture du clavier.');
  assert.equal(fr('app.keymap.layerChanges', { count: 1 }), '(1 modif.)');
  assert.equal(fr('app.status.profileRead', { count: 1 }), 'Profil lu, 1 couches.');
  assert.equal(
    fr('app.flash.summary', { count: 3, target: 'le Create Left' }),
    '3 modification(s) à écrire sur le Create Left, puis relecture complète.',
  );
  assert.equal(fr('app.log.interface', { message: fr('app.log.portDisconnected') }), '[interface] port série déconnecté');
  // English: real plurals.
  assert.equal(enT('app.log.copied', { count: 1 }), '1 line copied.');
  assert.equal(enT('app.log.copied', { count: 0 }), '0 lines copied.');
  assert.equal(enT('app.keymap.layerChanges', { count: 3 }), '(3 changes)');
  assert.equal(enT('app.status.profileRead', { count: 4 }), 'Profile read, 4 layers.');
});

test('welcome screen: the browser requirement is always stated before connecting (both modes, both languages)', () => {
  const line = html.match(/<p id="browser-requirement" class="([^"]*)">([\s\S]*?)<\/p>/);
  assert.ok(line, 'line #browser-requirement');
  // Neither debug-only nor normal-only, and before the connection hints.
  assert.doesNotMatch(line[1], /debug-only|normal-only/);
  assert.ok(html.indexOf('id="browser-requirement"') < html.indexOf('data-i18n="page.welcome.hint"'));
  // Decorative icon outside the translated text.
  assert.match(line[2], /<svg[^>]*aria-hidden="true"/);
  assert.match(line[2], /data-i18n="page.welcome.browsers"/);
  for (const lang of ['en', 'fr']) {
    const text = translate(lang, 'page.welcome.browsers');
    for (const word of ['Chromium', 'Chrome', 'Edge', 'Opera', 'Firefox', 'Safari', 'iPhone', 'iPad', 'Brave']) assert.ok(text.includes(word), `${lang}: ${word}`);
    assert.match(translate(lang, 'app.support.notice', { cause: '' }), /Opera/, lang);
  }
  // Brave: stated cautiously.
  assert.match(translate('en', 'page.welcome.browsers'), /may disable/);
  assert.match(translate('fr', 'page.welcome.browsers'), /peuvent le désactiver/);
});

test('Connect button: without Web Serial, its title and aria-describedby point at the support notice', () => {
  assert.match(appSource, /setAttr\(connect, 'aria-describedby', serial \? null : 'serial-support'\)/);
  assert.match(appSource, /setAttr\(connect, 'title', serial \? null : t\('app\.support\.connectUnavailable'\)\)/);
  assert.ok(hasKey('app.support.connectUnavailable', 'en') && hasKey('app.support.connectUnavailable', 'fr'));
  // Static HTML: no description fixed in advance (decided at run time).
  assert.doesNotMatch(html, /id="btn-connect"[^>]*aria-describedby/);
});
