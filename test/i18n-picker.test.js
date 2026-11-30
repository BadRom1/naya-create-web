// Action picker, library and action editor: English rendering, no French left.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom } from './helpers/fake-dom.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { encodeKey } from '../src/protocol/records.js';
import { EDITOR_KINDS, GESTURE_KINDS, MOUSE_BUTTONS, buildAction, kindsForLayer, usageOptions } from '../src/ui/editor-model.js';
import { MODIFIER_LABELS, PICKER_TABS, SHORTCUTS, SLOT_NAMES, applyTile, pickerCatalog, pickerFromAction, searchTiles, setSpecial, slotView, toggleModifier } from '../src/ui/action-picker-model.js';
import { actionLibraryView, keyPickerView } from '../src/ui/action-picker-view.js';
import { actionEditorView } from '../src/ui/action-editor.js';

installFakeDom();

// Key missing from the dictionary: `t()` warns on the console; collect those warnings.
const missing = [];
const warn = console.warn;
console.warn = (...args) => {
  if (String(args[0]).includes('missing key')) missing.push(String(args[0]));
  else warn(...args);
};

const FRENCH_LETTERS = /[àâäçéèêëîïôöùûüÿœæÀÂÇÉÈÊËÎÏÔÙÛÜŒ«»]/;
const FRENCH_WORDS =
  /\b(Couches?|couches?|Appui|appui|Touches?|touches?|Aucune?|aucune?|Rechercher|Vider|Maj|Pavé|Choisissez|choisissez|résultats?|vide|Vide|Raccourcis|Transparente|Bouton|Combinaison|Modificateurs|indisponible|actuelle|Lettres|Chiffres|Verrous|Système|Copier|Coller|Annuler|Lecture|Muet|Effacer|Entrée|Espace|Échap|Suppr|souris|clic|masque|emplacement)\b/;

/** Visible texts of a tree: text nodes and read attributes (aria-label, title, placeholder, label). */
function texts(node, out = []) {
  if (!node) return out;
  if (node.tagName === '#text') {
    out.push(node.text);
    return out;
  }
  for (const k of ['aria-label', 'title', 'placeholder', 'label']) {
    const v = node.getAttribute?.(k);
    if (v) out.push(v);
  }
  for (const c of node.children ?? []) texts(c, out);
  return out;
}

function assertEnglish(strings, where) {
  for (const s of strings) {
    assert.doesNotMatch(s, FRENCH_LETTERS, `${where}: "${s}"`);
    assert.doesNotMatch(s, FRENCH_WORDS, `${where}: "${s}"`);
    assert.doesNotMatch(s, /\b(picker|editor)\.[a-zA-Z]/, `${where}: raw key "${s}"`);
  }
}

const layerIndices = [0, 1, 2, 3];
const ctx = { layer: 0, layerIndices };
const noop = () => {};

function samplePickers(catalog) {
  const key = pickerFromAction(encodeKey({ usage: 0x06 }), ctx);
  const media = catalog.tiles.find((t) => t.type === 'usage' && t.page === 0x0c);
  return {
    key,
    combo: toggleModifier(key, 'LCTRL'),
    media: applyTile(key, media, 'tap', ctx),
    hold: applyTile(key, catalog.tiles.find((t) => t.id === 'l-2'), 'hold', ctx),
    layer: applyTile(key, catalog.tiles.find((t) => t.id === 'l-2'), 'tap', ctx),
    sticky: applyTile(key, catalog.tiles.find((t) => t.id === 'l-sticky-2'), 'tap', ctx),
    to: applyTile(key, catalog.tiles.find((t) => t.id === 'l-to-2'), 'tap', ctx),
    toggle: applyTile(key, catalog.tiles.find((t) => t.id === 'l-toggle-2'), 'tap', ctx),
    rightCombo: toggleModifier(toggleModifier(key, 'RALT'), 'LCTRL'),
    none: setSpecial(key, 'none', ctx),
    trans: setSpecial(key, 'trans', { layer: 1 }),
    unsupported: pickerFromAction(Uint8Array.from([0x0f, 8, 3, 0, 0, 0, 2, 0, 0, 0]), ctx),
  };
}

test('English: key panel without French (normal and debug)', () => {
  setLocale('en');
  const catalog = pickerCatalog({ layerIndices });
  for (const debug of [false, true]) {
    for (const [name, picker] of Object.entries(samplePickers(catalog))) {
      for (const activeSlot of ['tap', 'hold']) {
        const view = keyPickerView({
          picker,
          activeSlot,
          layer: name === 'trans' ? 1 : 0,
          currentLabel: 'M2',
          modified: name === 'combo',
          locked: name === 'none',
          debug,
          onSelectSlot: noop,
          onClearSlot: noop,
          onToggleModifier: noop,
          onSpecial: noop,
          onRevert: noop,
        });
        assertEnglish(texts(view), `panel ${name}/${activeSlot}/${debug}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('English: library (tabs, groups, tiles, search) without French', () => {
  setLocale('en');
  const catalog = pickerCatalog({ layerIndices });
  const picker = samplePickers(catalog).combo;
  for (const debug of [false, true]) {
    for (const [tab, query] of [['basic', ''], ['extended', ''], ['layers', ''], ['shortcuts', ''], ['basic', 'copy'], ['basic', 'zzzz'], ['basic', 'a']]) {
      for (const activeSlot of ['tap', 'hold']) {
        const view = actionLibraryView({ catalog, tab, query, closed: new Set(), picker, activeSlot, ctx, disabledReason: null, debug, onTab: noop, onQuery: noop, onTile: noop, onToggleGroup: noop });
        assertEnglish(texts(view), `library ${tab}/${query}/${activeSlot}/${debug}`);
      }
    }
  }
  const empty = actionLibraryView({ catalog: pickerCatalog({ layerIndices: [] }), tab: 'layers', query: '', closed: new Set(), picker, activeSlot: 'tap', ctx, disabledReason: null, debug: false, onTab: noop, onQuery: noop, onTile: noop, onToggleGroup: noop });
  assert.ok(texts(empty).includes('No layers.'));
  assert.deepEqual(missing, []);
});

test('English: action editor (key, gesture) without French', () => {
  setLocale('en');
  const eds = [
    { kind: 'combo', page: 7, usage: 4, mods: ['LCTRL'], layer: 1, supported: true },
    { kind: 'holdtap', page: 7, usage: 4, mods: [], layer: 1, supported: false },
    { kind: 'modtap', page: 7, usage: 4, mods: [], layer: 1, holdMod: 'RSHIFT', supported: true },
    { kind: 'mo', page: 7, usage: 4, mods: [], layer: 1, supported: true },
    { kind: 'mouse', page: 7, usage: 4, mods: [], layer: 1, button: 2, supported: true },
    { kind: null, page: 7, usage: 4, mods: [], layer: 1, supported: false },
  ];
  for (const debug of [false, true]) {
    for (const ed of eds) {
      for (const query of ['', 'zzzz']) {
        const view = actionEditorView({ ed, kinds: ed.kind === 'mouse' ? GESTURE_KINDS : kindsForLayer(1), layerIndices: [0, 1, 2], query, title: 'Key', submitLabel: 'Apply', debug, onUpdate: noop, onPatch: noop, onQuery: noop, onSubmit: noop });
        assertEnglish(texts(view), `editor ${ed.kind}/${query}/${debug}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('English: translatable errors and reasons (English message, code)', () => {
  setLocale('en');
  const cases = [
    () => buildAction({ kind: 'mo', layer: 1 }, { gesture: true }),
    () => buildAction({ kind: 'combo', page: 0x0c, usage: 0xe9, mods: ['LCTRL'] }, ctx),
    () => buildAction({ kind: 'combo', page: 0x07, usage: 4, mods: [] }, ctx),
    () => buildAction({ kind: 'combo', page: 0x07, usage: 4, mods: ['RCTRL'] }, { ...ctx, gesture: true }),
    () => buildAction({ kind: 'mo', layer: 7 }, ctx),
    () => buildAction({ kind: 'trans' }, ctx),
    () => buildAction({ kind: 'mouse', button: 1 }, ctx),
    () => buildAction({ kind: 'mouse', button: 3 }, { gesture: true }),
    () => setSpecial(null, 'trans', ctx),
    () => toggleModifier(samplePickers(pickerCatalog({ layerIndices })).media, 'LCTRL'),
  ];
  for (const f of cases) {
    assert.throws(f, (e) => {
      assert.ok(e instanceof RangeError);
      assert.match(e.code, /^(picker|editor)\./);
      assertEnglish([e.message, errorMessage(e)], e.code);
      assert.notEqual(errorMessage(e, 'fr'), e.message);
      return true;
    });
  }
  assert.equal(errorMessage(catchError(cases[5]), 'fr'), 'transparente interdite sur la couche 0 (couche de base)');
});

function catchError(f) {
  try {
    f();
  } catch (e) {
    return e;
  }
  return null;
}

test('live language switch: catalogue, tables and search follow the language', () => {
  setLocale('en');
  const enCat = pickerCatalog({ layerIndices });
  assert.deepEqual(enCat.tabs.map((t) => t.label), ['Basic', 'Extended', 'Layers', 'Shortcuts']);
  assert.deepEqual(enCat.tabs[0].groups.map((g) => g.label), ['Letters', 'Digits', 'Modifiers', 'Control', 'Symbols']);
  assert.equal(enCat.tiles.find((t) => t.id === 's-copy').label, 'Copy');
  assert.equal(enCat.tiles.find((t) => t.id === 'l-2').label, 'Layer 2');
  assert.equal(enCat.tiles.find((t) => t.raw === 'ESCAPE').title, 'Escape');
  assert.deepEqual([SLOT_NAMES.tap, SLOT_NAMES.hold], ['Tap', 'Hold']);
  assert.equal(MODIFIER_LABELS.LSHIFT, 'Shift');
  assert.equal(EDITOR_KINDS[0].label, 'Key');
  assert.equal(MOUSE_BUTTONS[0].label, 'M1 (left click)');
  assert.equal(usageOptions().find((o) => o.page === 0x0c).group, 'Consumer (media)');
  assert.equal(slotView({ supported: true, tap: { type: 'layer', layer: 1 }, mods: [], hold: null }, 'tap').title, 'Layer 1 while the key is held');
  // English search: English labels and keywords, raw HID names.
  assert.ok(searchTiles(enCat, 'copy').some((t) => t.id === 's-copy'));
  assert.ok(searchTiles(enCat, 'layer 2').some((t) => t.id === 'l-2'));
  assert.ok(searchTiles(enCat, 'page_up').some((t) => t.raw === 'PAGE_UP'));

  setLocale('fr');
  const frCat = pickerCatalog({ layerIndices });
  assert.deepEqual(frCat.tabs.map((t) => t.label), ['Basique', 'Étendu', 'Couches', 'Raccourcis']);
  assert.equal(frCat.tiles.find((t) => t.id === 's-copy').label, 'Copier');
  assert.equal(frCat.tiles.find((t) => t.raw === 'ESCAPE').title, 'Échap');
  assert.equal(PICKER_TABS[0].label, 'Basique');
  assert.equal(SHORTCUTS[0].label, 'Copier');
  assert.equal(GESTURE_KINDS[3].label, 'Aucune action (effacer)');
  assert.ok(searchTiles(frCat, 'couche 2').some((t) => t.id === 'l-2'));

  // Back to English: the per-language cache returns English labels again.
  setLocale('en');
  assert.equal(pickerCatalog({ layerIndices }).tabs[1].groups[0].label, 'Navigation');
  assert.equal(pickerCatalog({ layerIndices }).tabs[1].groups[2].label, 'Numeric keypad');
  assert.equal(PICKER_TABS[0].label, 'Basic');
  assert.deepEqual(missing, []);
});
