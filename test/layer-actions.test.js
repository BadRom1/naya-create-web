// Layer actions beyond MO and right-hand modifiers (encodings from the NayaFlow
// binary analysis and the standard HID layout, never captured on the wire,
// verified on the keyboard on 2026-11-30, firmware 0.3.41.0): one-shot / switch
// to / toggle layer (TYPE 0x0B / 0x0C / 0x0D, LEN 4, p1 = layer) and
// right-hand modifiers (bits 0x10-0x80) on a plain key. The write gates accept
// exactly these forms and nothing broader.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fromHex, toHex } from '../src/protocol/bytes.js';
import { MODIFIER_BITS, PAGE } from '../src/protocol/hid.js';
import {
  decodeAction,
  encodeHoldTap,
  encodeKey,
  encodeMo,
  encodeStickyLayer,
  encodeToLayer,
  encodeToggleLayer,
  writableGestureActionProblems,
  writableKeyActionProblems,
} from '../src/protocol/records.js';
import { assertAllowed } from '../src/protocol/whitelist.js';
import { diffToWritePlan, setKey, compareProfiles } from '../src/model/profile.js';
import { moduleConfigTypes } from '../src/model/module-settings.js';
import { planToFrames } from '../src/device/session.js';
import { EDITOR_KINDS, GESTURE_KINDS, KEY_MODIFIERS, buildAction, editorStateFromAction, kindsForLayer, sameEditorState } from '../src/ui/editor-model.js';
import {
  applyTile,
  modifierStatus,
  pickerAction,
  pickerCatalog,
  pickerFromAction,
  searchTiles,
  slotView,
  tileStatus,
  toggleModifier,
} from '../src/ui/action-picker-model.js';
import { ACTION_ICON_IDS, LAYER_ACTION_ICONS, actionIconInfo, actionParts, pickerSlotIcon, tileIcon } from '../src/ui/action-icons.js';
import { plainActionLabel } from '../src/ui/format.js';
import { changeSummary } from '../src/ui/change-summary.js';
import { readEpisodes } from './helpers/fixtures.js';
import { installFakeDom } from './helpers/fake-dom.js';
import { setLocale } from '../src/i18n/index.js';

setLocale('fr');
installFakeDom();

const original = readEpisodes('lecture')[0].profile;
const layerIndices = original.layerIndices; // 0, 1, 2
const ctx = (layer) => ({ layer, layerIndices });
const key = (hex, layer = 1) => writableKeyActionProblems(fromHex(hex), { layer, layerIndices });
const ENCODERS = { sticky: [encodeStickyLayer, 0x0b], to: [encodeToLayer, 0x0c], toggle: [encodeToggleLayer, 0x0d] };

test('encoders: same shape as MO, TYPE 0x0B / 0x0C / 0x0D, LEN 4, layer u32 LE', () => {
  assert.equal(toHex(encodeStickyLayer(1)), '0b 04 01 00 00 00');
  assert.equal(toHex(encodeToLayer(2)), '0c 04 02 00 00 00');
  assert.equal(toHex(encodeToggleLayer(0)), '0d 04 00 00 00 00');
  for (const [encode] of Object.values(ENCODERS)) {
    assert.throws(() => encode(-1), RangeError);
    assert.throws(() => encode(0x1e), RangeError);
    assert.throws(() => encode(1.5), RangeError);
  }
  assert.equal(toHex(encodeKey({ usage: 0x04, mods: MODIFIER_BITS.RSHIFT })), '01 04 04 00 07 20');
});

test('key whitelist: the three layer actions are accepted towards an existing layer, from any layer', () => {
  for (const type of ['0b', '0c', '0d']) {
    for (const layer of layerIndices) {
      for (const target of layerIndices) assert.deepEqual(key(`${type} 04 0${target} 00 00 00`, layer), [], `${type} ${layer}→${target}`);
    }
  }
});

test('key whitelist: nothing broader for the layer actions', () => {
  const problems = (hex) => key(hex).length;
  for (const type of ['0b', '0c', '0d']) {
    assert.ok(problems(`${type} 04 03 00 00 00`), `${type}: missing layer`);
    assert.ok(problems(`${type} 04 00 01 00 00`), `${type}: p1 = 0x100`);
    assert.ok(problems(`${type} 04 01 00 00 01`), `${type}: high byte set`);
    assert.ok(problems(`${type} 00`), `${type}: LEN 0`);
    assert.ok(problems(`${type} 02 01 00`), `${type}: LEN 2`);
    assert.ok(problems(`${type} 08 01 00 00 00 00 00 00 00`), `${type}: LEN 8`);
    assert.ok(problems(`${type} 04 01 00 00`), `${type}: truncated`);
  }
  // Other never-written TYPEs stay refused.
  assert.ok(problems('0a 00'), 'sticky_key');
  assert.ok(problems('0a 04 01 00 00 00'), 'sticky_key LEN 4');
  assert.ok(problems('02 00'), 'macro');
  assert.ok(problems('04 00'), 'grave_escape');
  // A hold-tap whose hold is a new layer action: refused (only MO is verified).
  const ht = encodeHoldTap({ layer: 1, tap: { usage: 0x28 } });
  ht[2] = 0x0c;
  assert.ok(writableKeyActionProblems(ht, { layer: 1, layerIndices }).length, 'hold-tap with TO hold');
});

test('key whitelist: right-hand modifiers on a plain key only', () => {
  for (const mods of [0x10, 0x20, 0x40, 0x80, 0xf0, 0x11, 0xff]) assert.deepEqual(key(`01 04 04 00 07 ${mods.toString(16)}`), [], `mods ${mods}`);
  // Consumer page: never a modifier, left or right.
  assert.ok(key('01 04 e9 00 0c 10').length);
  // Hold-tap: the tap takes no modifier.
  const ht = encodeHoldTap({ layer: 1, tap: { usage: 0x04 } });
  ht[18] = 0x10;
  assert.ok(writableKeyActionProblems(ht, { layer: 1, layerIndices }).length);
  assert.throws(() => encodeHoldTap({ layer: 1, tap: { usage: 0x04, mods: 0x10 } }), RangeError);
  // Module gesture: left only.
  assert.deepEqual(writableGestureActionProblems(fromHex('01 04 2b 00 07 08')), []);
  assert.ok(writableGestureActionProblems(fromHex('01 04 2b 00 07 10')).length);
});

test('frame whitelist: a gesture with a right-hand modifier is still refused', () => {
  const TYPES = new Map([[0, 0x80], [1, 0x00], [2, 0x01], [3, 0x02]]);
  const frame = (mods) => ({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(1, 0x19, 0x01, 0x04, 0x2b, 0x00, 0x07, mods) });
  const c = { writeEnabled: true, moduleConfigTypes: TYPES };
  assert.doesNotThrow(() => assertAllowed(frame(0x08), c)); // LGUI + Tab: control
  assert.throws(() => assertAllowed(frame(0x10), c), /right-hand modifiers \(0x10\) refused/);
});

test('plan: each layer action and right-hand modifier goes through setKey and diffToWritePlan; frames pass the whitelist', () => {
  const cases = [
    [encodeStickyLayer(1), '0b 04 01 00 00 00'],
    [encodeToLayer(2), '0c 04 02 00 00 00'],
    [encodeToggleLayer(1), '0d 04 01 00 00 00'],
    [encodeKey({ usage: 0x04, mods: MODIFIER_BITS.RSHIFT }), '01 04 04 00 07 20'],
  ];
  for (const [action, hex] of cases) {
    const t = setKey(original, 1, 5, action);
    const plan = diffToWritePlan(original, t);
    assert.equal(plan.length, 1, hex);
    const frames = planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(original) });
    assert.equal(frames.length, 1);
    assert.ok(toHex(frames[0]).includes(`05 ${hex}`), hex);
  }
  // Missing layer: refused by editing.
  assert.throws(() => setKey(original, 1, 5, encodeToLayer(4)), /layer 4 does not exist/);
});

test('editor model: kinds, round trip, layer constraints, gestures excluded', () => {
  const kinds = EDITOR_KINDS.map((k) => k.kind);
  for (const k of ['sticky', 'to', 'toggle']) {
    assert.ok(kinds.includes(k), k);
    assert.ok(kindsForLayer(0).some((x) => x.kind === k), `${k} on layer 0`);
    assert.equal(GESTURE_KINDS.some((x) => x.kind === k), false);
  }
  for (const [kind, [encode]] of Object.entries(ENCODERS)) {
    for (const layer of layerIndices) {
      const action = buildAction({ kind, layer }, ctx(1));
      assert.equal(toHex(action), toHex(encode(layer)));
      const back = editorStateFromAction(action, ctx(1));
      assert.equal(back.kind, kind);
      assert.equal(back.layer, layer);
      assert.equal(back.supported, true);
      assert.ok(sameEditorState(back, { kind, layer }));
      assert.equal(sameEditorState(back, { kind: 'mo', layer }), false);
    }
    assert.throws(() => buildAction({ kind, layer: 5 }, ctx(1)), /layer 5 does not exist/);
    assert.throws(() => buildAction({ kind, layer: 1 }, { ...ctx(1), gesture: true }), RangeError);
    // In a gesture, the action is not representable.
    assert.equal(editorStateFromAction(encode(1), { ...ctx(1), gesture: true }).kind, null);
  }
  // Right-hand modifiers: combo on a key, not in a gesture.
  assert.deepEqual(editorStateFromAction(fromHex('01 04 04 00 07 30'), ctx(1)).mods, ['RCTRL', 'RSHIFT']);
  assert.equal(editorStateFromAction(fromHex('01 04 04 00 07 30'), ctx(1)).supported, true);
  assert.equal(editorStateFromAction(fromHex('01 04 2b 00 07 10'), { ...ctx(1), gesture: true }).kind, null);
  assert.equal(toHex(buildAction({ kind: 'combo', page: PAGE.KEYBOARD, usage: 4, mods: ['LCTRL', 'RALT'] }, ctx(1))), '01 04 04 00 07 41');
});

test('picker: one group per layer action, hold accepts MO only', () => {
  const catalog = pickerCatalog({ layerIndices });
  const groups = catalog.tabs.find((t) => t.key === 'layers').groups;
  assert.deepEqual(groups.map((g) => g.key), ['layers', 'sticky', 'to', 'toggle']);
  assert.deepEqual(groups.map((g) => g.label), ['Couche active pendant le maintien', 'Couche pour une touche (la suivante seulement)', 'Aller à la couche', 'Basculer la couche']);
  const tile = (id) => catalog.tiles.find((t) => t.id === id);
  assert.equal(tile('l-toggle-2').label, 'Basculer la couche 2');
  assert.equal(tile('l-to-1').label, 'Aller à la couche 1');
  assert.equal(tile('l-sticky-1').label, 'Couche 1 pour une touche');
  assert.ok(searchTiles(catalog, 'basculer couche 2').some((t) => t.id === 'l-toggle-2'));
  // Tap: each tile builds its action.
  const start = pickerFromAction(encodeKey({ usage: 0x28 }), ctx(1));
  for (const [a, [encode]] of Object.entries(ENCODERS)) {
    const p = applyTile(start, tile(`l-${a}-2`), 'tap', ctx(1));
    assert.equal(toHex(pickerAction(p, ctx(1))), toHex(encode(2)));
    assert.deepEqual(pickerFromAction(encode(2), ctx(1)), p);
    // Hold: only a momentary layer.
    const s = tileStatus(start, tile(`l-${a}-2`), 'hold', ctx(1));
    assert.equal(s.ok, false);
    assert.match(s.reason, /active pendant le maintien/);
  }
  assert.equal(tileStatus(start, tile('l-2'), 'hold', ctx(1)).ok, true);
  // Slot texts: plain statements.
  const sticky = applyTile(start, tile('l-sticky-1'), 'tap', ctx(1));
  assert.match(slotView(sticky, 'tap').title, /la touche suivante vient de la couche 1/);
  const to = applyTile(start, tile('l-to-1'), 'tap', ctx(1));
  assert.match(slotView(to, 'tap').title, /elle reste active jusqu’à une autre touche de couche/);
  const tg = applyTile(start, tile('l-toggle-1'), 'tap', ctx(1));
  assert.equal(slotView(tg, 'tap').label, 'Basculer la couche 1');
  assert.match(slotView(tg, 'tap').title, /un appui l’active, le suivant la désactive/);
});

test('picker: right-hand modifier chips on a key, combined with left ones', () => {
  let p = pickerFromAction(encodeKey({ usage: 0x04 }), ctx(1));
  for (const m of KEY_MODIFIERS) assert.equal(modifierStatus(p, m).ok, true, m);
  p = toggleModifier(toggleModifier(p, 'RSHIFT'), 'LCTRL');
  assert.deepEqual(p.mods, ['LCTRL', 'RSHIFT']);
  assert.equal(toHex(pickerAction(p, ctx(1))), '01 04 04 00 07 21');
  // Read back: representable, same chips.
  assert.deepEqual(pickerFromAction(fromHex('01 04 04 00 07 21'), ctx(1)).mods, ['LCTRL', 'RSHIFT']);
});

test('icons: one drawn icon per layer action, right modifiers tagged', () => {
  for (const id of Object.values(LAYER_ACTION_ICONS)) assert.ok(ACTION_ICON_IDS.includes(id), id);
  assert.equal(new Set(Object.values(LAYER_ACTION_ICONS)).size, 4);
  const catalog = pickerCatalog({ layerIndices });
  for (const [a, id] of Object.entries(LAYER_ACTION_ICONS)) {
    const t = catalog.tiles.find((x) => x.id === (a === 'mo' ? 'l-1' : `l-${a}-1`));
    assert.deepEqual(tileIcon(t), { id, layer: 1, shortcut: null });
    assert.equal(tileIcon(t, { debug: true }), null);
  }
  for (const [a, [encode]] of Object.entries(ENCODERS)) {
    const d = decodeAction(encode(2));
    assert.equal(actionIconInfo(d).id, LAYER_ACTION_ICONS[a]);
    assert.deepEqual(actionParts(d), [{ icon: LAYER_ACTION_ICONS[a], layer: 2 }]);
    assert.equal(pickerSlotIcon(pickerFromAction(encode(2), ctx(1)), 'tap').id, LAYER_ACTION_ICONS[a]);
  }
  // [⇧R]+[A]-like rendering: the Shift icon with a side tag, then the key.
  setLocale('en');
  try {
    assert.deepEqual(actionParts(decodeAction(fromHex('01 04 04 00 07 20'))), [{ icon: 'mod-shift', side: 'R' }, { text: 'A' }]);
  } finally {
    setLocale('fr');
  }
});

test('labels and change summary: plain labels, no extra mark in the change line', () => {
  setLocale('en');
  try {
    assert.equal(plainActionLabel(decodeAction(encodeToggleLayer(1))).full, 'Toggle layer 1');
    assert.equal(plainActionLabel(decodeAction(encodeToLayer(1))).full, 'Switch to layer 1');
    assert.equal(plainActionLabel(decodeAction(fromHex('01 04 04 00 07 20'))).main, 'R Shift+A');
    const t = setKey(setKey(original, 1, 5, encodeToLayer(2)), 1, 6, encodeMo(2));
    const lines = changeSummary(compareProfiles(original, t), { reference: original, target: t });
    assert.equal(lines.length, 2);
    assert.match(lines[0], /→ To layer 2$/);
    assert.match(lines[1], /→ Layer 2$/);
  } finally {
    setLocale('fr');
  }
});

/** Visible texts of a fake DOM tree (text nodes, aria-label, title). */
function texts(node, out = []) {
  if (!node) return out;
  if (node.tagName === '#text') {
    out.push(node.text);
    return out;
  }
  for (const k of ['aria-label', 'title']) {
    const v = node.getAttribute?.(k);
    if (v) out.push(v);
  }
  for (const c of node.children ?? []) texts(c, out);
  return out;
}
const classed = (node, cls, out = []) => {
  if (!node) return out;
  if (String(node.getAttribute?.('class') ?? node.className ?? '').split(' ').includes(cls)) out.push(node);
  for (const c of node.children ?? []) classed(c, cls, out);
  return out;
};

test('views: no badge nor notice on layer actions and right-hand modifier chips', async () => {
  const { actionLibraryView, keyPickerView } = await import('../src/ui/action-picker-view.js');
  const catalog = pickerCatalog({ layerIndices });
  const noop = () => {};
  const base = pickerFromAction(encodeKey({ usage: 0x04 }), ctx(1));
  const toggle = applyTile(base, catalog.tiles.find((t) => t.id === 'l-toggle-1'), 'tap', ctx(1));
  const sticky = applyTile(base, catalog.tiles.find((t) => t.id === 'l-sticky-1'), 'tap', ctx(1));
  const panel = (picker, debug) =>
    keyPickerView({ picker, activeSlot: 'tap', layer: 1, currentLabel: '', modified: true, locked: false, debug, onSelectSlot: noop, onClearSlot: noop, onToggleModifier: noop, onSpecial: noop, onRevert: noop });
  for (const debug of [false, true]) {
    for (const p of [sticky, toggle, toggleModifier(base, 'RGUI')]) {
      const node = panel(p, debug);
      assert.equal(classed(node, 'notice').length, 0);
      assert.ok(!texts(node).some((x) => /expérimental/i.test(x)));
    }
  }
  // Chips: the four left-hand ones, then the four right-hand ones, plain labels.
  const chips = classed(panel(base, false), 'pill');
  assert.deepEqual(chips.map((c) => c.getAttribute('id')), KEY_MODIFIERS.map((m) => `kp-mod-${m}`));
  assert.equal(chips[5].getAttribute('aria-label'), 'Maj d.');
  // Library: no note under the groups; the TG tile is current, not the MO one.
  for (const debug of [false, true]) {
    const lib = actionLibraryView({ catalog, tab: 'layers', query: '', closed: new Set(), picker: toggle, activeSlot: 'tap', ctx: ctx(1), disabledReason: null, debug, onTab: noop, onQuery: noop, onTile: noop, onToggleGroup: noop });
    assert.ok(!texts(lib).some((x) => /expérimental/i.test(x)));
    assert.deepEqual(classed(lib, 'current').map((n) => n.dataset.tile), ['l-toggle-1']);
  }
});
