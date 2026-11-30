// Translation of the « Modules » and « LED » tabs: English rendering with no
// leftover French, language switch without reload, coded errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDom } from './helpers/fake-dom.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { fromBackup } from '../src/model/profile.js';
import { moduleScreenView } from '../src/ui/module-view.js';
import { ledScreenView } from '../src/ui/led-view.js';
import {
  applyCombinedValue,
  applyGestureEdit,
  applySetting,
  clearGesture,
  combinedOptions,
  gestureModel,
  moduleConfigEntries,
  openGestureEditor,
  resetRecord,
  settingRows,
} from '../src/ui/module-editor-model.js';
import { applyLayerEffect, applyLedColor, ledMapModel, resetLayerEffect, resetLeds } from '../src/ui/led-editor-model.js';
import { GESTURE_PICKER_TABS, gestureContext, gesturePickerCatalog, gesturePickerOf, gestureTileStatus, isCurrentGestureTile } from '../src/ui/gesture-picker-model.js';
import { actionLibraryView } from '../src/ui/action-picker-view.js';

installFakeDom();

const reference = fromBackup(readFileSync(new URL('../demo/demo-profile.json', import.meta.url), 'utf8'));
const handlers = new Proxy({}, { get: () => () => {} });
const configs = moduleConfigEntries(reference)
  .filter((e) => e.info)
  .map((e) => e.index);
const gesturesOf = (target, c) => gestureModel({ reference, target, configIndex: c }).groups.flatMap((g) => g.gestures);

/** Modified target: settings, combined value, cleared gesture, lone half (problem), open form. */
function modifiedModules() {
  let target = reference;
  const edits = new Map();
  for (const c of configs) {
    const rows = settingRows({ reference, target, configIndex: c });
    const slider = rows.find((r) => r.control === 'slider' && r.editable);
    target = applySetting(reference, target, c, slider.index, slider.value === slider.def.min ? slider.def.min + 1 : slider.def.min);
    const toggle = rows.find((r) => r.control === 'toggle' && r.editable);
    if (toggle) target = applySetting(reference, target, c, toggle.index, toggle.byte ? 0 : 1);
    const all = gesturesOf(target, c);
    const comb = all.find((g) => g.combinable);
    if (comb) target = applyCombinedValue(reference, target, c, comb.key, 'scroll_vertical');
    const editable = all.flatMap((g) => g.halves).filter((x) => x.editable);
    if (editable.length) target = clearGesture(reference, target, c, editable.at(-1).slot);
    // First config: form on one half of a combined value (action not representable).
    const half = comb?.halves.find((x) => x.editable);
    const slot = c === configs[0] && half ? half.slot : editable[0]?.slot;
    if (slot !== undefined) edits.set(c, openGestureEditor(target, c, slot));
  }
  for (const c of configs.slice(1)) {
    const comb = gesturesOf(target, c).find((g) => g.combinable && g.halves.some((x) => x.editable));
    if (!comb) continue;
    const half = comb.halves.find((x) => x.editable);
    target = applyGestureEdit(reference, target, c, half.slot, { kind: 'key', page: 7, usage: 4, mods: [], supported: true });
    break;
  }
  return { target, edits };
}

/** Visible texts and user-read attributes (titles, ARIA labels). */
function texts(node, out = []) {
  if (node.tagName === '#text') {
    out.push(node.text);
    return out;
  }
  for (const k of ['title', 'aria-label', 'aria-valuetext', 'label', 'placeholder']) {
    const v = node.getAttribute?.(k);
    if (v) out.push(v);
  }
  for (const c of node.children) texts(c, out);
  return out;
}

function moduleScreens() {
  const { target, edits } = modifiedModules();
  const out = [];
  for (const debug of [true, false]) {
    for (const [editable, busy] of [
      [true, false],
      [false, false],
      [false, true],
    ]) {
      for (const c of [...configs, 99]) {
        for (const tab of ['settings', 'gestures']) {
          const groups = tab === 'gestures' && c !== 99 ? gestureModel({ reference, target, configIndex: c }).groups.map((g) => g.key) : [null];
          for (const gestureGroup of groups) {
            for (const gestureEdit of [null, tab === 'gestures' ? edits.get(c) ?? null : null]) {
              out.push(
                moduleScreenView({
                  reference,
                  target,
                  configIndex: c,
                  tab,
                  editable,
                  busy,
                  chosenTicks: null,
                  error: null,
                  changed: new Map([[c, new Set([1, 2])]]),
                  rawView: null,
                  rawOpen: false,
                  gestureGroup,
                  gestureEdit,
                  handlers,
                  debug,
                }),
              );
            }
          }
        }
      }
    }
  }
  return out;
}

function ledScreens() {
  const map = reference.ledMaps[0].index;
  let target = applyLedColor(reference, reference, map, [0x01], '#00ff00');
  target = applyLedColor(reference, target, map, [ledMapModel({ reference, target, mapIndex: map }).bars[0].indices[0]], '#0000ff');
  target = applyLayerEffect(reference, target, map, 2);
  const keyLabel = (i) => ({ main: i % 3 ? `K${i}` : '', description: `desc ${i}`, full: `full ${i}` });
  const out = [];
  for (const debug of [true, false]) {
    for (const editable of [true, false]) {
      for (const selected of [null, 0x01, 0x02, 0x50]) {
        out.push(
          ledScreenView({
            reference,
            target,
            mapIndex: map,
            selected,
            editable,
            error: null,
            keyLabel,
            layerName: (i) => `Layer ${i}`,
            rawView: null,
            rawOpen: false,
            handlers,
            debug,
          }),
        );
      }
    }
  }
  // Layer missing from the list: unknown effect.
  out.push(
    ledScreenView({ reference, target: reference, mapIndex: map, selected: null, editable: true, keyLabel, layerName: () => 'X', handlers, debug: true }),
  );
  return out;
}

const ACCENTED = /[àâçéèêëîïôûùüÿœæÀÂÇÉÈÊËÎÏÔÛÙÜŸŒÆ«»]/;
const FRENCH_WORDS = /\b(Modifier|Effacer|Appliquer|Fermer|Gestes|Réglages|touche|couche|Couleur|valeur|lecture seule|Rétablir|emplacement|moitié|crans|Aucun)\b/;

function frenchLeft(views) {
  const all = new Set(views.flatMap((v) => texts(v)));
  return [...all].filter((s) => ACCENTED.test(s) || FRENCH_WORDS.test(s));
}

test('modules in English: no French text on screen', () => {
  setLocale('en');
  try {
    assert.deepEqual(frenchLeft(moduleScreens()), []);
  } finally {
    setLocale('fr');
  }
});

/** Gestures tab with the graphical picker: every half selected in turn, panel, old form (debug) and library. */
function gesturePickerScreens() {
  const { target } = modifiedModules();
  const out = [];
  for (const debug of [true, false]) {
    for (const c of configs) {
      for (const group of gestureModel({ reference, target, configIndex: c }).groups) {
        for (const half of group.gestures.flatMap((g) => g.halves)) {
          const ctx = gestureContext({ reference, target, configIndex: c, slot: half.slot });
          const picker = gesturePickerOf(target, c, half.slot);
          const pick = { ctx, picker, error: null };
          for (const [tab, query] of [...GESTURE_PICKER_TABS.map((k) => [k, '']), ['basic', 'click'], ['basic', 'zzzz']]) {
            const libraryView = actionLibraryView({
              catalog: gesturePickerCatalog(),
              idPrefix: 'glib',
              tab,
              query,
              closed: new Set(),
              picker,
              activeSlot: 'tap',
              ctx: null,
              disabledReason: null,
              statusOf: (tile) => gestureTileStatus(picker, tile, ctx),
              isCurrent: (tile) => isCurrentGestureTile(picker, tile, ctx),
              targetHint: 'x',
              note: { text: 'x', title: 'x' },
              debug,
              onTab: () => {},
              onQuery: () => {},
              onTile: () => {},
              onToggleGroup: () => {},
            });
            out.push(libraryView);
          }
          out.push(
            moduleScreenView({
              reference,
              target,
              configIndex: c,
              tab: 'gestures',
              editable: true,
              busy: false,
              chosenTicks: null,
              error: null,
              changed: new Map(),
              rawView: null,
              rawOpen: false,
              gestureGroup: group.key,
              gesturePick: pick,
              gestureEdit: half.editable && debug ? openGestureEditor(target, c, half.slot) : null,
              gestureDetailOpen: true,
              libraryView: null,
              handlers,
              debug,
            }),
          );
        }
      }
    }
  }
  return out;
}

test('gesture picker in English: panel, rows and library without French', () => {
  setLocale('en');
  try {
    const screens = gesturePickerScreens();
    assert.ok(screens.length > 100);
    assert.deepEqual(frenchLeft(screens), []);
  } finally {
    setLocale('fr');
  }
});

test('LED in English: no French text on screen', () => {
  setLocale('en');
  try {
    assert.deepEqual(frenchLeft(ledScreens()), []);
  } finally {
    setLocale('fr');
  }
});

test('modules model: labels computed in the current language', () => {
  setLocale('en');
  try {
    assert.deepEqual(
      moduleConfigEntries(reference).map((e) => e.label),
      ['Touch — config 1', 'Track — config 2', 'Tune — config 3', 'Config 0 — empty'],
    );
    assert.equal(combinedOptions()[0].label, 'No action');
    setLocale('fr');
    // Language switch without reload: nothing is frozen at load time.
    assert.equal(combinedOptions()[0].label, 'Aucune action');
    assert.equal(moduleConfigEntries(reference).at(-1).label, 'Config 0 — vide');
  } finally {
    setLocale('fr');
  }
});

test('model errors: English message, text translated on display', () => {
  setLocale('fr');
  const c = configs[0];
  const comb = gesturesOf(reference, c).find((g) => g.combinable);
  const map = reference.ledMaps[0].index;
  const cases = [
    [() => applyCombinedValue(reference, reference, c, 'nope', 'volume'), 'no combined value offered for “nope”', 'valeur combinée non proposée pour « nope »'],
    [() => applyCombinedValue(reference, reference, c, comb.key, undefined), /unknown combined value “undefined”/, /valeur combinée « undefined » inconnue/],
    [() => clearGesture(reference, reference, c, 0x7f), 'slot 0x7f cannot be edited', 'emplacement 0x7f non modifiable'],
    [() => resetRecord(reference, reference, c, 0x7f), `config ${c}: record 0x7f missing from the read`, `config ${c} : enregistrement 0x7f absent de la lecture`],
    [() => applyLedColor(reference, reference, 99, [1], '#ff0000'), 'LED map 99 does not exist', 'carte LED 99 inexistante'],
    [() => resetLeds(reference, reference, map, [0x99]), `LED map ${map}: LED 0x99 missing from the read`, `carte LED ${map} : LED 0x99 absente de la lecture`],
    [() => applyLayerEffect(reference, reference, 99, 1), 'layer 99 missing from the layer list', 'couche 99 absente de la liste des couches'],
    [() => resetLayerEffect(reference, reference, 99), 'layer 99 missing from the list that was read', 'couche 99 absente de la liste lue'],
  ];
  for (const [fn, en, fr] of cases) {
    assert.throws(fn, (e) => {
      assert.ok(e instanceof RangeError);
      if (en instanceof RegExp) assert.match(e.message, en);
      else assert.equal(e.message, en);
      if (fr instanceof RegExp) assert.match(errorMessage(e, 'fr'), fr);
      else assert.equal(errorMessage(e, 'fr'), fr);
      return true;
    });
  }
});
