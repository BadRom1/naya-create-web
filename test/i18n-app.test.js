// Traduction du HTML statique (index.html) et des textes du contrôleur (src/ui/app.js).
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

// Lettres accentuées et guillemets français : absents du texte anglais.
const FRENCH = /[àâäçéèêëîïôöùûüÿœæÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸŒÆ«»]/;

const collapse = (s) => s.replace(/\s+/g, ' ').trim();

/** HTML sans commentaires, scripts ni styles. */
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

test('index.html : langue par défaut anglaise (lang="en")', () => {
  assert.match(html, /<html lang="en">/);
});

test('index.html : chaque clé data-i18n / data-i18n-attr existe en anglais et en français', () => {
  const keys = [...i18nElements.map((e) => e.key), ...i18nAttrs.flatMap((a) => a.pairs.map(([, key]) => key))];
  assert.ok(keys.length > 50, `clés trouvées : ${keys.length}`);
  for (const key of keys) {
    assert.ok(hasKey(key, 'en'), `en : ${key}`);
    assert.ok(hasKey(key, 'fr'), `fr : ${key}`);
  }
});

test('index.html : le texte anglais du HTML est celui du dictionnaire (page sans JS = page traduite)', () => {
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

test('index.html : data-i18n seulement sur des éléments sans enfant autre que <code>, <strong>, <em>, <kbd>', () => {
  for (const { key, content } of i18nElements) {
    const tags = [...content.matchAll(/<\/?(\w+)/g)].map((m) => m[1]);
    assert.deepEqual(
      tags.filter((t) => !['code', 'strong', 'em', 'kbd'].includes(t)),
      [],
      key,
    );
  }
  // Éléments remplis par app.js : jamais traduits par le HTML statique.
  for (const id of ['status', 'error', 'log', 'find-status', 'changes-count', 'backup-status', 'log-status', 'picker-status', 'btn-flash', 'flash-dialog-summary']) {
    assert.doesNotMatch(html, new RegExp(`<\\w+[^>]*id="${id}"[^>]*data-i18n=`), id);
  }
});

test('index.html : aucun mot français dans le texte visible ni dans les attributs lisibles (hors noms propres)', () => {
  const text = visibleHtml.replace(/<[^>]*>/g, ' ');
  const words = text.split(/\s+/).filter((w) => FRENCH.test(w));
  assert.deepEqual(words, []);
  const attrs = [...visibleHtml.matchAll(/\s(?:title|aria-label|placeholder|alt)="([^"]*)"/g)].map((m) => m[1]).filter((v) => FRENCH.test(v));
  assert.deepEqual(attrs, []);
  assert.match(visibleHtml, /<title[^>]*>Naya Create — open-source configurator<\/title>/);
});

/** Feuilles (chaînes) d'un sous-arbre du dictionnaire, avec leur clé. */
function leaves(node, prefix) {
  if (typeof node === 'string') return [[prefix, node]];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, `${prefix}.${k}`));
}

test('dictionnaire anglais (page, app) : aucun texte français', () => {
  const bad = [...leaves(en.page, 'page'), ...leaves(en.app, 'app')].filter(([, v]) => FRENCH.test(v));
  assert.deepEqual(bad, []);
});

test('app.js : chaque clé « app.… » / « page.… » citée existe en anglais et en français', () => {
  const keys = new Set([...appSource.matchAll(/'((?:app|page)\.[\w.]+)'/g)].map((m) => m[1]));
  assert.ok(keys.size > 60, `clés trouvées : ${keys.size}`);
  for (const key of keys) {
    assert.ok(hasKey(key, 'en'), `en : ${key}`);
    assert.ok(hasKey(key, 'fr'), `fr : ${key}`);
  }
});

test('app.js : plus aucun texte français en dur dans le code (hors commentaires)', () => {
  const code = appSource
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/(^|\s)\/\/.*$/, ''))
    .join('\n');
  const literals = [...code.matchAll(/'[^'\n]*'|`[^`]*`|"[^"\n]*"/g)].map((m) => m[0]).filter((s) => FRENCH.test(s));
  assert.deepEqual(literals, []);
});

test('textes du contrôleur : français identique à l’existant, anglais au pluriel', () => {
  const fr = (key, params) => translate('fr', key, params);
  const enT = (key, params) => translate('en', key, params);
  // Français : « (s) » quel que soit le nombre, 0 compris.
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
  // Anglais : vrais pluriels.
  assert.equal(enT('app.log.copied', { count: 1 }), '1 line copied.');
  assert.equal(enT('app.log.copied', { count: 0 }), '0 lines copied.');
  assert.equal(enT('app.keymap.layerChanges', { count: 3 }), '(3 changes)');
  assert.equal(enT('app.status.profileRead', { count: 4 }), 'Profile read, 4 layers.');
});
