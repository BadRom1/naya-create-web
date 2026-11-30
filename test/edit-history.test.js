// Edit history (undo / redo): the model (edit-history.js), every kind of edit
// made by the page, replayed with the same model functions as app.js on real
// profiles (fixtures), the labels, and the keyboard shortcuts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { actionOf } from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan, fromBackup, setKey, toBackup } from '../src/model/profile.js';
import { EDIT_HISTORY_LIMIT, EditHistory, commitEdit, historyShortcut, isMacPlatform, isTextEntry, stepLabel } from '../src/ui/edit-history.js';
import { assignKeyPicker, pickerFromAction } from '../src/ui/action-picker-model.js';
import { buildAction, editorStateFromAction } from '../src/ui/editor-model.js';
import { allLedIndices, applyLayerEffect, applyLedColor, applyLedColorToAllMaps, applyLedOff, applyLedOffToAllMaps, resetLayerEffect, resetLeds } from '../src/ui/led-editor-model.js';
import {
  applyCombinedValue,
  applyGestureEditor,
  applySetting,
  clearGesture,
  openGestureEditor,
  resetRecord,
} from '../src/ui/module-editor-model.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { msg, setLocale, t } from '../src/i18n/index.js';

setLocale('en');

// Real profile: read of the `lecture` capture, with the module configs of the
// first read of `gestes2` (Touch, Track, Tune).
const base = readEpisodes('lecture')[0].profile;
const REF = withModuleRead(base, moduleEpisodes('gestes2').find((e) => e.kind === 'read'));
const DEMO = fromBackup(readFileSync(new URL('../demo/demo-profile.json', import.meta.url), 'utf8'));

const recordOf = (profile, layer, index) => profile.layer(layer).records.find((r) => r.index === index);
const key = (usage, page = 0x07) => ({ kind: 'key', page, usage, mods: [] });

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

// Stand-ins for profiles: the model only compares references.
const states = (n) => Array.from({ length: n }, (_, i) => ({ name: `s${i}` }));

test('history: push, undo, redo return the target to restore and the label', () => {
  const h = new EditHistory();
  const [s0, s1, s2] = states(3);
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
  assert.equal(h.undo(), null);
  assert.equal(h.redo(), null);
  assert.equal(h.push(s0, s1, 'a'), true);
  assert.equal(h.push(s1, s2, 'b'), true);
  assert.equal(h.size, 2);
  assert.equal(h.undoLabel, 'b');
  assert.equal(h.redoLabel, null);
  assert.deepEqual(h.undo(), { target: s1, label: 'b' });
  assert.equal(h.undoLabel, 'a');
  assert.equal(h.redoLabel, 'b');
  assert.deepEqual(h.undo(), { target: s0, label: 'a' });
  assert.equal(h.canUndo, false);
  assert.equal(h.undo(), null);
  assert.deepEqual(h.redo(), { target: s1, label: 'a' });
  assert.deepEqual(h.redo(), { target: s2, label: 'b' });
  assert.equal(h.canRedo, false);
  assert.equal(h.redo(), null);
});

test('history: a new edit after an undo clears the redo stack', () => {
  const h = new EditHistory();
  const [s0, s1, s2, s3] = states(4);
  h.push(s0, s1, 'a');
  h.push(s1, s2, 'b');
  h.undo();
  assert.equal(h.canRedo, true);
  h.push(s1, s3, 'c');
  assert.equal(h.canRedo, false);
  assert.equal(h.redo(), null);
  assert.deepEqual(h.undo(), { target: s1, label: 'c' });
  assert.deepEqual(h.undo(), { target: s0, label: 'a' });
});

test('history: same object (nothing changed) pushes nothing and keeps the redo stack', () => {
  const h = new EditHistory();
  const [s0, s1] = states(2);
  h.push(s0, s1, 'a');
  h.undo();
  assert.equal(h.push(s0, s0, 'noop'), false);
  assert.equal(h.size, 0);
  assert.equal(h.canRedo, true);
  assert.equal(h.push(s0, null, 'none'), false);
});

test('history: bounded depth (100 by default), the oldest edits are dropped', () => {
  assert.equal(EDIT_HISTORY_LIMIT, 100);
  const s = states(131);
  const h = new EditHistory();
  for (let i = 0; i < 130; i++) h.push(s[i], s[i + 1], i);
  assert.equal(h.size, 100);
  let last = null;
  while (h.canUndo) last = h.undo();
  // Edits 0 to 29 are gone: the oldest state reachable is the one before edit 30.
  assert.deepEqual(last, { target: s[30], label: 30 });
  const small = new EditHistory({ limit: 2 });
  for (let i = 0; i < 5; i++) small.push(s[i], s[i + 1], i);
  assert.equal(small.size, 2);
  assert.throws(() => new EditHistory({ limit: 0 }), RangeError);
});

test('history: clear empties both stacks', () => {
  const h = new EditHistory();
  const [s0, s1, s2] = states(3);
  h.push(s0, s1, 'a');
  h.push(s1, s2, 'b');
  h.undo();
  h.clear();
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
  assert.equal(h.undoLabel, null);
  assert.equal(h.redoLabel, null);
});

test('commitEdit: a clone without any difference records nothing', () => {
  const h = new EditHistory();
  assert.equal(commitEdit(h, REF, REF), false);
  assert.equal(commitEdit(h, REF, REF.clone()), false);
  assert.equal(commitEdit(h, REF, null), false);
  assert.equal(h.size, 0);
  const next = applyLedColor(REF, REF, REF.ledMaps[0].index, [0], '#123456');
  assert.equal(commitEdit(h, REF, next, 'led'), true);
  assert.equal(h.size, 1);
});

// ---------------------------------------------------------------------------
// Every kind of edit of the page is undoable (same model functions as app.js)
// ---------------------------------------------------------------------------

/**
 * Applies the edits in order, as `commitTarget` does, then undoes everything:
 * back to the read, the write plan is empty; redoing everything gives the
 * last target again.
 */
function replay(reference, edits) {
  const h = new EditHistory();
  let target = reference.clone();
  const targets = [target];
  for (const [name, fn, label] of edits) {
    const next = fn(reference, target);
    assert.notEqual(next, target, `${name}: the edit changes nothing`);
    assert.equal(commitEdit(h, target, next, label ?? null), true, name);
    // The edit really changes the write plan (not only the object identity).
    assert.notDeepEqual(diffToWritePlan(reference, next), diffToWritePlan(reference, target), name);
    target = next;
    targets.push(target);
  }
  assert.equal(h.size, edits.length);
  // Something was edited along the way (the last edit may be « Revert changes »).
  assert.ok(targets.slice(1).some((x) => diffToWritePlan(reference, x).length > 0));
  for (let i = edits.length - 1; i >= 0; i--) {
    const step = h.undo();
    assert.equal(step.target, targets[i], `undo ${edits[i][0]}`);
    target = step.target;
  }
  assert.equal(h.canUndo, false);
  assert.deepEqual(compareProfiles(reference, target), []);
  assert.deepEqual(diffToWritePlan(reference, target), []);
  while (h.canRedo) target = h.redo().target;
  assert.equal(target, targets.at(-1));
  return { history: h, targets };
}

test('undoable: keys (picker, detailed editor, revert of a key)', () => {
  const ctx = { layer: 0, layerIndices: REF.layerIndices };
  const [a, b] = REF.layer(0).records.filter((r) => r.index <= 0x49 && r.kind !== 'module-slot');
  const pickerOf = (rec) => pickerFromAction(actionOf(rec), ctx);
  replay(REF, [
    // Picker: key a takes the action of key b.
    ['picker', (r, t) => assignKeyPicker(r, t, 0, a.index, pickerOf(b))],
    // Detailed editor: key b takes the action of key a (buildAction + setKey).
    ['editor', (r, t) => setKey(t, 0, b.index, buildAction(editorStateFromAction(actionOf(a), ctx), ctx))],
    // « Revert » on key a: the read record comes back.
    [
      'revert key',
      (r, t) => {
        const next = t.clone();
        const l = next.layer(0);
        l.records = l.records.map((x) => (x.index === a.index ? recordOf(r, 0, a.index) : x));
        return next;
      },
    ],
  ]);
});

test('undoable: LED colours (LED, bar, whole layer, all layers, switch off, relight, revert) and layer effect', () => {
  const map = REF.ledMaps[0].index;
  const read = REF.layerList.entries.find((e) => e.index === map);
  const other = [0, 1, 2, 3].find((v) => v !== read.effect);
  replay(REF, [
    ['LED', (r, t) => applyLedColor(r, t, map, [0], '#ff0000')],
    ['bar', (r, t) => applyLedColor(r, t, map, [1, 2, 3], '#00ff00')],
    ['whole layer', (r, t) => applyLedColor(r, t, map, allLedIndices(t, map), '#0000ff')],
    ['all layers', (r, t) => applyLedColorToAllMaps(r, t, '#ffff00'), msg('app.history.allMaps')],
    ['switch off LED', (r, t) => applyLedOff(r, t, map, [4]), msg('app.history.ledOff', { layer: map, count: 1 })],
    ['relight LED', (r, t) => applyLedColor(r, t, map, [4], '#ff00ff')],
    ['switch off layer', (r, t) => applyLedOff(r, t, map, allLedIndices(t, map)), msg('app.history.ledOffLayer', { layer: map })],
    ['switch off all layers', (r, t) => applyLedOffToAllMaps(r, t), msg('app.history.ledOffAllMaps')],
    ['colour all layers again', (r, t) => applyLedColorToAllMaps(r, t, '#ffff00'), msg('app.history.allMaps')],
    ['revert LEDs', (r, t) => resetLeds(r, t, map, [0, 1])],
    ['effect', (r, t) => applyLayerEffect(r, t, map, other), msg('app.history.effect', { layer: map })],
    ['revert effect', (r, t) => resetLayerEffect(r, t, map), msg('app.history.effect', { layer: map })],
  ]);
});

test('undoable: modules (setting, revert, gesture editor, clear, combined value)', () => {
  const edit = openGestureEditor(REF, 1, 0x19);
  edit.ed = { ...edit.ed, ...key(0x2b) };
  replay(REF, [
    ['setting', (r, t) => applySetting(r, t, 2, 0x01, 10)],
    ['setting 2', (r, t) => applySetting(r, t, 1, 0x01, 77)],
    ['revert setting', (r, t) => resetRecord(r, t, 1, 0x01)],
    ['gesture editor', (r, t) => applyGestureEditor(r, t, edit).target],
    ['clear gesture', (r, t) => clearGesture(r, t, 1, 0x19)],
    ['combined value', (r, t) => applyCombinedValue(r, t, 3, 'pinch&spread:tune:2_fingers', 'volume')],
  ]);
});

test('undoable: import of a backup, then « Revert changes »', () => {
  // Backup made from an edited profile, imported as the page does (fromBackup of the JSON).
  const edited = applySetting(REF, applyLedColor(REF, REF, REF.ledMaps[0].index, [0, 1], '#abcdef'), 2, 0x01, 10);
  const json = JSON.stringify(toBackup(edited, { exportedBy: 'test' }));
  const { history } = replay(REF, [
    ['import', () => fromBackup(json), msg('app.history.import', { name: 'backup.json' })],
    ['revert all', (r) => r.clone(), msg('app.history.revertAll')],
  ]);
  history.undo();
  assert.equal(String(t('app.history.undo', { action: history.undoLabel })), 'Undo: Import of backup.json');
});

test('undoable: demo profile, a mix of every kind of edit', () => {
  const ctx = { layer: 0, layerIndices: DEMO.layerIndices };
  const [a, b] = DEMO.layer(0).records.filter((r) => r.index <= 0x49 && r.kind !== 'module-slot');
  replay(DEMO, [
    ['key', (r, t) => assignKeyPicker(r, t, 0, a.index, pickerFromAction(actionOf(b), ctx))],
    ['colour', (r, t) => applyLedColor(r, t, 1, allLedIndices(t, 1).slice(0, 12), '#112233')],
    ['effect', (r, t) => applyLayerEffect(r, t, 2, (r.layerList.entries.find((e) => e.index === 2).effect + 1) % 4)],
    ['setting', (r, t) => applySetting(r, t, 1, 0x01, 31)],
  ]);
});

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

test('labels: derived from the list of changes, in the current locale', () => {
  const ctx = { layer: 0, layerIndices: DEMO.layerIndices };
  const [a, b] = DEMO.layer(0).records.filter((r) => r.index <= 0x49 && r.kind !== 'module-slot');
  const keyEdit = assignKeyPicker(DEMO, DEMO, 0, a.index, pickerFromAction(actionOf(b), ctx));
  assert.match(stepLabel(DEMO, keyEdit), /^Layer 0, .+: .+ → .+$/);
  const leds = applyLedColor(DEMO, DEMO, 1, allLedIndices(DEMO, 1).slice(0, 12), '#112233');
  assert.equal(stepLabel(DEMO, leds), 'Colors, layer 1: 12 LEDs');
  const setting = applySetting(DEMO, DEMO, 1, 0x01, 31);
  assert.equal(stepLabel(DEMO, setting, { moduleName: () => 'Touch' }), 'Module Touch: 1 setting or gesture');
  assert.equal(stepLabel(DEMO, applySetting(DEMO, leds, 1, 0x01, 31), { moduleName: () => 'Touch' }), 'Module Touch: 1 setting or gesture (+1 other change)');
  assert.equal(stepLabel(DEMO, DEMO.clone()), 'No change');
  setLocale('fr');
  try {
    assert.equal(stepLabel(DEMO, leds), 'Couleurs, couche 1 : 12 LED');
    assert.equal(t('app.history.undo', { action: msg('app.history.effect', { layer: 2 }) }), 'Annuler : Effet lumineux de la couche 2');
    assert.equal(t('app.history.redo', { action: msg('app.history.allMaps') }), 'Refaire : Couleur de tout le clavier, toutes les couches');
  } finally {
    setLocale('en');
  }
});

// ---------------------------------------------------------------------------
// Keyboard shortcuts
// ---------------------------------------------------------------------------

const body = { tagName: 'BODY', closest: () => null };
const ev = (key, extra = {}) => ({ type: 'keydown', key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: body, ...extra });

test('shortcuts: Ctrl+Z undo, Ctrl+Y and Ctrl+Shift+Z redo (Cmd on macOS)', () => {
  assert.equal(historyShortcut(ev('z', { ctrlKey: true })), 'undo');
  assert.equal(historyShortcut(ev('Z', { ctrlKey: true, shiftKey: true })), 'redo');
  assert.equal(historyShortcut(ev('y', { ctrlKey: true })), 'redo');
  assert.equal(historyShortcut(ev('y', { ctrlKey: true, shiftKey: true })), null);
  assert.equal(historyShortcut(ev('z')), null);
  assert.equal(historyShortcut(ev('a', { ctrlKey: true })), null);
  assert.equal(historyShortcut(ev('z', { ctrlKey: true, type: 'keyup' })), null);
  // macOS: Cmd, not Ctrl.
  assert.equal(historyShortcut(ev('z', { metaKey: true }), { mac: true }), 'undo');
  assert.equal(historyShortcut(ev('z', { metaKey: true, shiftKey: true }), { mac: true }), 'redo');
  assert.equal(historyShortcut(ev('y', { metaKey: true }), { mac: true }), 'redo');
  assert.equal(historyShortcut(ev('z', { ctrlKey: true }), { mac: true }), null);
  assert.equal(historyShortcut(ev('z', { metaKey: true })), null);
  // AZERTY: the Z letter is on the KeyW position; `key` is what counts.
  assert.equal(historyShortcut(ev('z', { ctrlKey: true, code: 'KeyW' })), 'undo');
  assert.equal(historyShortcut(ev('w', { ctrlKey: true, code: 'KeyZ' })), null);
});

test('shortcuts: ignored with Alt, in a text field, in a dialog, in find mode, already handled, during IME', () => {
  assert.equal(historyShortcut(ev('z', { ctrlKey: true, altKey: true })), null);
  assert.equal(historyShortcut(ev('y', { ctrlKey: true, altKey: true })), null);
  assert.equal(historyShortcut(ev('z', { metaKey: true, altKey: true }), { mac: true }), null);
  for (const target of [
    { tagName: 'INPUT', type: 'search' }, // library search field
    { tagName: 'INPUT', type: 'text' },
    { tagName: 'INPUT', type: 'number' },
    { tagName: 'INPUT', type: '' },
    { tagName: 'TEXTAREA' },
    { tagName: 'DIV', isContentEditable: true },
    { tagName: 'SPAN', closest: (sel) => (sel.includes('contenteditable') ? {} : null) },
  ]) {
    assert.equal(isTextEntry(target), true, JSON.stringify(target));
    assert.equal(historyShortcut(ev('z', { ctrlKey: true, target })), null, JSON.stringify(target));
  }
  // Slider, checkbox, colour, button: no undo of their own, the shortcut applies.
  for (const type of ['range', 'checkbox', 'color', 'radio']) {
    assert.equal(historyShortcut(ev('z', { ctrlKey: true, target: { tagName: 'INPUT', type } })), 'undo', type);
  }
  assert.equal(historyShortcut(ev('z', { ctrlKey: true, target: { tagName: 'BUTTON', closest: () => null } })), 'undo');
  assert.equal(historyShortcut(ev('z', { ctrlKey: true }), { dialogOpen: true }), null);
  assert.equal(historyShortcut(ev('z', { ctrlKey: true }), { findMode: true }), null);
  assert.equal(historyShortcut(ev('z', { ctrlKey: true, defaultPrevented: true })), null);
  assert.equal(historyShortcut(ev('z', { ctrlKey: true, isComposing: true })), null);
  assert.equal(historyShortcut(null), null);
});

test('platform: macOS and iPadOS use Cmd', () => {
  assert.equal(isMacPlatform({ platform: 'MacIntel' }), true);
  assert.equal(isMacPlatform({ userAgentData: { platform: 'macOS' } }), true);
  assert.equal(isMacPlatform({ platform: 'iPad' }), true);
  assert.equal(isMacPlatform({ platform: 'Linux x86_64' }), false);
  assert.equal(isMacPlatform({ userAgentData: { platform: 'Windows' } }), false);
  assert.equal(isMacPlatform(undefined), false);
});

// ---------------------------------------------------------------------------
// Page: buttons, icons, dictionaries
// ---------------------------------------------------------------------------

test('page: Undo and Redo buttons next to « Changes », icons distinct from « Revert »', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const group = html.match(/<div class="topbar-edits"[\s\S]*?<\/div>/)?.[0] ?? '';
  for (const id of ['btn-undo', 'btn-redo', 'btn-changes', 'history-status']) assert.match(group, new RegExp(`id="${id}"`), id);
  assert.match(group, /id="btn-undo"[^>]*data-button-icon="undo"/);
  assert.match(group, /id="btn-redo"[^>]*data-button-icon="redo"/);
  assert.match(group, /id="history-status"[^>]*role="status"/);
  const { BUTTON_ICON_SHAPES } = await import('../src/ui/button-icons.js');
  const { REVERT_SHAPES } = await import('../src/ui/icons.js');
  const ds = (shapes) => JSON.stringify(shapes);
  assert.notEqual(ds(BUTTON_ICON_SHAPES.undo), ds(REVERT_SHAPES));
  assert.notEqual(ds(BUTTON_ICON_SHAPES.redo), ds(REVERT_SHAPES));
  assert.notEqual(ds(BUTTON_ICON_SHAPES.undo), ds(BUTTON_ICON_SHAPES.redo));
});

test('dictionaries: history texts in both languages', async () => {
  const { translate } = await import('../src/i18n/index.js');
  for (const k of [
    'page.history.group',
    'app.history.undo',
    'app.history.redo',
    'app.history.nothingToUndo',
    'app.history.nothingToRedo',
    'app.history.undone',
    'app.history.redone',
    'app.history.shortcut',
    'app.history.import',
    'app.history.revertAll',
    'app.history.effect',
    'app.history.allMaps',
    'history.noChange',
    'history.more',
  ]) {
    for (const locale of ['en', 'fr']) assert.notEqual(translate(locale, k, { count: 1 }), k, `${locale}: ${k}`);
  }
});

test('app.js: the target is replaced only by commitTarget, undo/redo and a new read; the history is cleared there', () => {
  const src = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8');
  // Name of the function enclosing each match (top-level `function` or handler `name(...) {`).
  const owner = (index) => {
    const before = src.slice(0, index);
    const m = [...before.matchAll(/^(?:async )?function (\w+)|^  (\w+)\([^)]*\) \{$/gm)].at(-1);
    return m?.[1] ?? m?.[2] ?? null;
  };
  const sites = (re) => [...src.matchAll(re)].map((m) => owner(m.index)).sort();
  assert.deepEqual(sites(/state\.target = /g), ['commitTarget', 'detectAndRead', 'onReread', 'runFlash', 'stepHistory'].sort());
  assert.deepEqual(sites(/\bresetHistory\(\);/g), ['detectAndRead', 'onReread', 'runFlash', 'teardown'].sort());
  // Every edit handler goes through commitTarget.
  for (const fn of ['applyEditor', 'applyPicker', 'revertKey', 'onImport', 'onRevert', '_change', 'onSetValue', 'onReset', 'onGestureApply']) {
    assert.ok(sites(/commitTarget\(/g).includes(fn), fn);
  }
  // No direct push on the history outside commitTarget.
  assert.deepEqual(sites(/commitEdit\(/g), ['commitTarget']);
});
