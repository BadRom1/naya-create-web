// Mod-tap: a hold-tap (TYPE 0x03, LEN 21) whose hold is key_press
// (TYPE 0x01) of a single modifier key, `[E0..E7] 00 07 00`, p2 = 0, as
// NayaCore serialises a `modifier` binding on the hold side (FUN_140372350).
// Verified on the keyboard on 2026-11-30 (written by naya-create-web,
// firmware 0.3.41.0): tap gives the key, hold gives the modifier.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fromHex, toHex } from '../src/protocol/bytes.js';
import {
  MOD_TAP_HOLD_USAGES,
  decodeAction,
  encodeDoubleTapWrapper,
  encodeHoldTap,
  encodeKey,
  encodeModTap,
  isModTapAction,
  writableGestureActionProblems,
  writableKeyActionProblems,
  writableSecondSlotActionProblems,
} from '../src/protocol/records.js';
import { PlanError, compareProfiles, diffToWritePlan, fromBackup, setKey, toBackup } from '../src/model/profile.js';
import { buildAction, editorStateFromAction, sameEditorState } from '../src/ui/editor-model.js';
import {
  applyTile,
  assignKeyPair,
  assignKeyPicker,
  clearSlot,
  doubleTapOf,
  isModTapPicker,
  modifierStatus,
  pickerAction,
  pickerCatalog,
  pickerFromAction,
  slotView,
  tileStatus,
  toggleModifier,
} from '../src/ui/action-picker-model.js';
import { keyPickerView } from '../src/ui/action-picker-view.js';
import { holdIconInfo, pickerSlotIcon } from '../src/ui/action-icons.js';
import { plainActionLabel } from '../src/ui/format.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { changeGroupsView } from '../src/ui/views.js';
import { readEpisodes } from './helpers/fixtures.js';
import { installFakeDom } from './helpers/fake-dom.js';
import { setLocale } from '../src/i18n/index.js';

setLocale('en');
installFakeDom();

const original = readEpisodes('lecture')[0].profile; // layer 2 holds 0x52-0x9B
const layerIndices = original.layerIndices;
const ctx = (layer) => ({ layer, layerIndices });
const catalog = pickerCatalog({ layerIndices });
const usageTile = (page, usage) => catalog.tiles.find((t) => t.type === 'usage' && t.page === page && t.usage === usage);
const key = (usage) => usageTile(0x07, usage);
const tile = (id) => catalog.tiles.find((t) => t.id === id);
const problems = (hex, layer = 0) => writableKeyActionProblems(fromHex(hex), ctx(layer));

const A_LSHIFT = '03 15 01 01 00 c8 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00';
const A_RCTRL = '03 15 01 01 00 c8 00 e4 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00';

// ---------------------------------------------------------------------------
// Encoding, decoding, gate
// ---------------------------------------------------------------------------

test('encoding: tap A, hold LSHIFT or RCTRL; same layout as the captured MO hold-tap', () => {
  assert.equal(toHex(encodeModTap({ modifier: 0xe1, tap: { usage: 0x04 } })), A_LSHIFT);
  assert.equal(toHex(encodeModTap({ modifier: 0xe4, tap: { usage: 0x04 } })), A_RCTRL);
  // The captured MO hold-tap is unchanged (key 7 of layer 0, §9.3).
  assert.equal(toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x28 } })), '03 15 05 01 00 c8 00 02 00 00 00 00 00 00 00 28 00 07 00 00 00 00 00');
  // Hold: only the 8 modifier keys.
  for (const bad of [0x04, 0xe8, 0xdf, undefined]) assert.throws(() => encodeModTap({ modifier: bad, tap: { usage: 0x04 } }), RangeError);
  assert.deepEqual(MOD_TAP_HOLD_USAGES, [0xe0, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7]);
});

test('decoding: round trip, hold decoded as the modifier key', () => {
  for (const [hex, name] of [[A_LSHIFT, 'LSHIFT'], [A_RCTRL, 'RCTRL']]) {
    const d = decodeAction(fromHex(hex));
    assert.equal(d.known, true);
    assert.equal(d.behaviour, 'hold_tap');
    assert.equal(d.params.holdType, 0x01);
    assert.equal(d.params.hold.params.name, name);
    assert.equal(d.params.tap.params.name, 'A');
    assert.equal(d.params.termMs, 200);
    assert.equal(d.params.flavourName, 'hold-preferred');
    assert.equal(isModTapAction(d), true);
    assert.equal(isModTapAction(fromHex(hex)), true);
    assert.match(d.label, new RegExp(`Hold: ${name} / Tap: A \\(200 ms, hold-preferred\\)`));
  }
  assert.equal(isModTapAction(encodeHoldTap({ layer: 2, tap: { usage: 0x04 } })), false);
  assert.equal(isModTapAction(encodeKey({ usage: 0xe1 })), false);
});

test('gate: modifier hold accepted; key holds accepted; everything else refused', () => {
  assert.deepEqual(problems(A_LSHIFT), []);
  assert.deepEqual(problems(A_RCTRL), []);
  for (let u = 0xe0; u <= 0xe7; u++) assert.deepEqual(problems(toHex(encodeModTap({ modifier: u, tap: { usage: 0x2c } }))), [], u.toString(16));
  // MO hold still accepted.
  assert.deepEqual(problems(toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x04 } }))), []);
  const refused = (hex, pattern) => {
    const p = problems(hex);
    assert.ok(p.length > 0, hex);
    if (pattern) assert.match(p.map(String).join(' | '), pattern);
  };
  // Key holds (key-hold.test.js): a letter, a modifier key with a mask, a media key.
  assert.deepEqual(problems('03 15 01 01 00 c8 00 04 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00'), []);
  assert.deepEqual(problems('03 15 01 01 00 c8 00 e1 00 07 02 00 00 00 00 04 00 07 00 00 00 00 00'), []);
  assert.deepEqual(problems('03 15 01 01 00 c8 00 e2 00 0c 00 00 00 00 00 04 00 07 00 00 00 00 00'), []);
  // Hold usage high byte: unknown keyboard usage 0x1E1.
  refused('03 15 01 01 00 c8 00 e1 01 07 00 00 00 00 00 04 00 07 00 00 00 00 00', /key_press hold e1 01 07 00 refused: unknown keyboard usage/);
  // Hold p2 ≠ 0.
  refused('03 15 01 01 00 c8 00 e1 00 07 00 01 00 00 00 04 00 07 00 00 00 00 00', /p2/);
  // Flavour or term other than the captured ones.
  refused('03 15 01 01 01 c8 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00', /flavour/);
  refused('03 15 01 01 00 e9 03 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00', /tapping term\) 1001 ms outside 100\.\.1000/);
  refused('03 15 01 01 00 63 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00', /99 ms/);
  // Per-key delay 100..1000 ms (200 by default) accepted.
  assert.deepEqual(problems('03 15 01 01 00 2c 01 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00'), []);
  // Modifiers on the tap.
  refused('03 15 01 01 00 c8 00 e1 00 07 00 00 00 00 00 04 00 07 01 00 00 00 00', /modifiers on the tap/);
  // Hold TO, TG, OSL (layer actions other than MO) stay refused.
  for (const t of ['0c', '0d', '0b']) refused(`03 15 ${t} 01 00 c8 00 02 00 00 00 00 00 00 00 04 00 07 00 00 00 00 00`, /only hold = MO or key \(key_press\)/);
  // Hold TYPE TO (0x0c) with a modifier-like p1: refused (the hold type decides, not p1).
  refused('03 15 0c 01 00 c8 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00', /only hold = MO or key \(key_press\)/);
  // Tap other than a key.
  refused('03 15 01 05 00 c8 00 e1 00 07 00 00 00 00 00 02 00 00 00 00 00 00 00', /only hold = MO or key \(key_press\)/);
});

test('gesture: a mod-tap is never writable to a module gesture slot', () => {
  for (const hex of [A_LSHIFT, A_RCTRL]) {
    assert.ok(writableGestureActionProblems(fromHex(hex)).length > 0, hex);
    assert.ok(writableGestureActionProblems(fromHex(hex), { movement: true }).length > 0, hex);
  }
});

test('backup: a mod-tap key is imported and planned; an invalid key_press hold is refused at the plan', () => {
  const KEY = 0x10;
  const modTap = setKey(original, 0, KEY, fromHex(A_LSHIFT));
  const restored = fromBackup(JSON.stringify(toBackup(modTap)));
  assert.deepEqual(restored.streams(), modTap.streams());
  assert.equal(toHex(restored.layer(0).records.find((r) => r.index === KEY).raw), `10 ${A_LSHIFT}`);
  assert.equal(diffToWritePlan(original, restored).length, 1);
  // setKey refuses it, so the bytes are changed in the backup itself (hold E1 → usage 0, unknown).
  const text = JSON.stringify(toBackup(modTap));
  const BAD = '03 15 01 01 00 c8 00 00 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00';
  const [from, to] = text.includes(A_LSHIFT) ? [A_LSHIFT, BAD] : [A_LSHIFT.replaceAll(' ', ''), BAD.replaceAll(' ', '')];
  assert.equal(text.split(from).length, 2, 'mod-tap bytes found once in the backup');
  // fromBackup only checks the structure; the write gate is the plan built on the import.
  const imported = fromBackup(text.replace(from, to));
  assert.throws(() => diffToWritePlan(original, imported), (e) => e instanceof PlanError && /key_press hold 00 00 07 00 refused: unknown keyboard usage 0x0/.test(e.message));
});

test('double tap: a mod-tap inside the 0x10 wire wrapper passes the gate (also the tap-hold form of the second set)', () => {
  const wire = encodeDoubleTapWrapper(fromHex(A_LSHIFT));
  assert.equal(toHex(wire), '10 18 c8 00 03 01 01 00 c8 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00');
  assert.deepEqual(writableKeyActionProblems(wire, ctx(2)), []);
  assert.equal(isModTapAction(wire), true);
  // The same bytes in the second set read as double tap A + tap-hold LSHIFT (tap-hold.test.js): accepted.
  assert.deepEqual(writableSecondSlotActionProblems(wire, ctx(2)), []);
  // Picker path: a key of layer 2 with a mod-tap gets a double tap, both records wrapped.
  const KEY = 0x10;
  const modTap = setKey(original, 2, KEY, fromHex(A_LSHIFT));
  const dt = doubleTapOf({ reference: original, target: modTap, layer: 2, index: KEY });
  assert.equal(dt.status, 'empty');
  const double = applyTile(pickerFromAction(encodeKey({ usage: 0x04 }), ctx(2)), key(0x05), 'tap', ctx(2));
  const next = assignKeyPair(original, modTap, 2, KEY, { double });
  const recHex = (i) => toHex(next.layer(2).records.find((r) => r.index === i).raw);
  assert.equal(recHex(KEY), `10 ${toHex(wire)}`);
  assert.equal(recHex(0x52 + KEY), '62 10 07 c8 00 01 05 00 07 00');
  assert.ok(diffToWritePlan(original, next).length === 1);
});

// ---------------------------------------------------------------------------
// Editor model and picker
// ---------------------------------------------------------------------------

test('editor model: modtap kind, round trip, same state, not in a gesture', () => {
  const ed = editorStateFromAction(fromHex(A_RCTRL), ctx(0));
  assert.equal(ed.kind, 'modtap');
  assert.equal(ed.holdMod, 'RCTRL');
  assert.equal(ed.supported, true);
  assert.equal(toHex(buildAction(ed, ctx(0))), A_RCTRL);
  assert.equal(sameEditorState(ed, editorStateFromAction(fromHex(A_RCTRL), ctx(0))), true);
  assert.equal(sameEditorState(ed, editorStateFromAction(fromHex(A_LSHIFT), ctx(0))), false);
  assert.throws(() => buildAction({ ...ed, holdMod: 'HYPER' }, ctx(0)), RangeError);
  assert.equal(editorStateFromAction(fromHex(A_RCTRL), { gesture: true }).supported, false);
  assert.throws(() => buildAction({ kind: 'modtap', holdMod: 'LSHIFT', usage: 0x04, page: 0x07 }, { gesture: true }), RangeError);
  // Flavour other than 0: not representable.
  assert.equal(editorStateFromAction(fromHex(A_LSHIFT.replace('01 01 00 c8', '01 01 01 c8')), ctx(0)).supported, false);
});

test('picker: the hold takes a modifier tile, with the tap rules of a layer hold', () => {
  let p = pickerFromAction(encodeKey({ usage: 0x04 }), ctx(0));
  // Modifier tiles (Basic › Modifiers) fill the hold; other keys and C_MUTE (0x0C:0xE2) too (key hold).
  for (let u = 0xe0; u <= 0xe7; u++) assert.equal(tileStatus(p, key(u), 'hold', ctx(0)).ok, true, u.toString(16));
  assert.equal(tileStatus(p, key(0x05), 'hold', ctx(0)).ok, true);
  assert.equal(tileStatus(p, usageTile(0x0c, 0xe2), 'hold', ctx(0)).ok, true);
  assert.equal(tileStatus(p, tile('l-to-2'), 'hold', ctx(0)).ok, false);
  assert.match(tileStatus(p, tile('l-to-2'), 'hold', ctx(0)).reason, /Hold accepts a layer active while held \(MO\), a key or a shortcut/);
  p = applyTile(p, key(0xe1), 'hold', ctx(0));
  assert.equal(p.hold, 'LSHIFT');
  assert.equal(isModTapPicker(p), true);
  assert.equal(toHex(pickerAction(p, ctx(0))), A_LSHIFT);
  // Same tap rules as a layer hold: no modifier chip, no layer or shortcut on tap; a key keeps the hold.
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  assert.equal(tileStatus(p, tile('l-1'), 'tap', ctx(0)).ok, false);
  assert.equal(tileStatus(p, tile('s-copy'), 'tap', ctx(0)).ok, false);
  assert.equal(toHex(pickerAction(applyTile(p, key(0x2c), 'tap', ctx(0)), ctx(0))), '03 15 01 01 00 c8 00 e1 00 07 00 00 00 00 00 2c 00 07 00 00 00 00 00');
  // A tap with modifiers refuses a hold modifier.
  const combo = toggleModifier(pickerFromAction(encodeKey({ usage: 0x06 }), ctx(0)), 'LCTRL');
  assert.equal(tileStatus(combo, key(0xe1), 'hold', ctx(0)).ok, false);
  // A layer replaces the modifier, and back.
  const mo = applyTile(p, tile('l-2'), 'hold', ctx(0));
  assert.equal(toHex(pickerAction(mo, ctx(0))), toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x04 } })));
  assert.equal(toHex(pickerAction(applyTile(mo, key(0xe4), 'hold', ctx(0)), ctx(0))), A_RCTRL);
  // ✕ on the hold: plain key again.
  assert.equal(toHex(pickerAction(clearSlot(p, 'hold'), ctx(0))), toHex(encodeKey({ usage: 0x04 })));
  // Slot content.
  assert.equal(slotView(p, 'hold').label, 'Shift');
  assert.equal(slotView(p, 'hold').title, 'Shift while the key is held');
  assert.equal(slotView(p, 'hold', { debug: true }).label, 'LSHIFT');
  // Read back: same picker.
  assert.deepEqual(pickerFromAction(fromHex(A_RCTRL), ctx(0)), { supported: true, tap: { type: 'usage', page: 0x07, usage: 0x04 }, mods: [], hold: 'RCTRL' });
});

test('picker: modifier hold → MO → modifier, with a double tap, keeps the double tap', () => {
  const KEY = 0x10;
  const double = applyTile(pickerFromAction(encodeKey({ usage: 0x04 }), ctx(2)), key(0x05), 'tap', ctx(2));
  const shadowHex = '62 10 07 c8 00 01 05 00 07 00';
  let target = setKey(original, 2, KEY, fromHex(A_LSHIFT));
  target = assignKeyPair(original, target, 2, KEY, { double });
  const recHex = (profile, i) => toHex(profile.layer(2).records.find((r) => r.index === i).raw);
  const check = (profile, inner) => {
    assert.equal(recHex(profile, KEY), `10 ${toHex(encodeDoubleTapWrapper(inner))}`);
    assert.equal(recHex(profile, 0x52 + KEY), shadowHex);
    assert.equal(doubleTapOf({ reference: original, target: profile, layer: 2, index: KEY }).status, 'set');
  };
  check(target, fromHex(A_LSHIFT));
  // Hold → MO 1 (layer 1 present on this profile): the double tap stays.
  const single = pickerFromAction(fromHex(A_LSHIFT), ctx(2));
  const mo = applyTile(single, tile('l-1'), 'hold', ctx(2));
  target = assignKeyPair(original, target, 2, KEY, { main: mo });
  check(target, encodeHoldTap({ layer: 1, tap: { usage: 0x04 } }));
  // Back to a modifier (RCTRL): the double tap stays.
  target = assignKeyPair(original, target, 2, KEY, { main: applyTile(mo, key(0xe4), 'hold', ctx(2)) });
  check(target, fromHex(A_RCTRL));
});

test('plan: a mod-tap on layer 0 is written as such; back to the read state writes nothing', () => {
  const KEY = 0x10;
  const p = applyTile(pickerFromAction(encodeKey({ usage: 0x04 }), ctx(0)), key(0xe1), 'hold', ctx(0));
  const next = assignKeyPicker(original, original, 0, KEY, p);
  assert.equal(toHex(next.layer(0).records.find((r) => r.index === KEY).raw), `10 ${A_LSHIFT}`);
  const plan = diffToWritePlan(original, next);
  assert.equal(plan.length, 1);
  assert.ok(toHex(plan[0].data).includes(A_LSHIFT));
  const read = pickerFromAction(original.layer(0).records.find((r) => r.index === KEY).raw.slice(1), ctx(0));
  assert.deepEqual(compareProfiles(original, assignKeyPicker(original, next, 0, KEY, read)), []);
});

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

test('display: tap with the modifier held, modifier icons (right-hand tag), debug label', () => {
  const d = decodeAction(fromHex(A_LSHIFT));
  const plain = plainActionLabel(d);
  assert.equal(plain.main, 'A');
  assert.equal(plain.hold, 'Shift');
  assert.deepEqual(holdIconInfo(d), { id: 'mod-shift', layer: null, shortcut: null });
  assert.deepEqual(holdIconInfo(decodeAction(fromHex(A_RCTRL))), { id: 'mod-ctrl', layer: null, shortcut: null, side: 'R' });
  assert.equal(holdIconInfo(d, { debug: true }), null);
  // Through a double-tap wrapper too.
  assert.deepEqual(holdIconInfo(decodeAction(encodeDoubleTapWrapper(fromHex(A_LSHIFT)))), { id: 'mod-shift', layer: null, shortcut: null });
  assert.equal(holdIconInfo(decodeAction(encodeDoubleTapWrapper(fromHex(A_LSHIFT))), { debug: true }), null);
  const p = pickerFromAction(fromHex(A_RCTRL), ctx(0));
  assert.deepEqual(pickerSlotIcon(p, 'hold'), { id: 'mod-ctrl', layer: null, shortcut: null, side: 'R' });
  // MO hold unchanged.
  assert.deepEqual(holdIconInfo(decodeAction(encodeHoldTap({ layer: 2, tap: { usage: 0x04 } }))), { id: 'layers', layer: 2, shortcut: null });
});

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
  for (const c of node.childNodes ?? node.children ?? []) texts(c, out);
  return out;
}
const classed = (node, cls, out = []) => {
  if (!node) return out;
  if (String(node.getAttribute?.('class') ?? node.className ?? '').split(' ').includes(cls)) out.push(node);
  for (const c of node.childNodes ?? node.children ?? []) classed(c, cls, out);
  return out;
};
const panel = (picker, debug = false) => {
  const noop = () => {};
  return keyPickerView({ picker, activeSlot: 'hold', layer: 0, currentLabel: '', modified: true, locked: false, debug, onSelectSlot: noop, onClearSlot: noop, onToggleModifier: noop, onSpecial: noop, onRevert: noop });
};

test('view: modifier hold hint, debug note with the bytes, no experimental marking', () => {
  const modTap = panel(pickerFromAction(fromHex(A_LSHIFT), ctx(0)));
  assert.match(texts(modTap).join('\n'), /Tap: the key; hold: the modifier\./);
  // Normal mode: no encoding note.
  assert.doesNotMatch(texts(modTap).join('\n'), /03 15 01 01/);
  // Debug mode: the encoding.
  assert.match(texts(panel(pickerFromAction(fromHex(A_LSHIFT), ctx(0)), true)).join('\n'), new RegExp(`Mod-tap encoding.*${A_LSHIFT}`));
  // No badge nor experimental wording, mod-tap included, in both languages.
  const actions = [fromHex(A_LSHIFT), fromHex(A_RCTRL), encodeHoldTap({ layer: 2, tap: { usage: 0x04 } }), encodeKey({ usage: 0x04 })];
  for (const locale of ['en', 'fr']) {
    setLocale(locale);
    try {
      for (const action of actions) {
        for (const debug of [false, true]) {
          const node = panel(pickerFromAction(action, ctx(0)), debug);
          assert.equal(classed(node, 'exp').length, 0);
          assert.doesNotMatch(texts(node).join('\n'), /exp\.|exp[ée]rimental/i, `${locale} ${debug}`);
          assert.doesNotMatch(String(slotView(pickerFromAction(action, ctx(0)), 'hold').title ?? ''), /exp[ée]rimental/i);
        }
      }
    } finally {
      setLocale('en');
    }
  }
});

test('change summary: the mod-tap line is plain (no experimental marking), in both languages', () => {
  const KEY = 0x10;
  const next = setKey(original, 0, KEY, fromHex(A_LSHIFT));
  const lines = changeSummary(compareProfiles(original, next), { reference: original, target: next });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /→ A \/ hold Shift$/);
  assert.doesNotMatch(lines[0], /exp\.|experimental/i);
  assert.doesNotMatch(texts(changeGroupsView(changeGroups(compareProfiles(original, next), { reference: original, target: next }))).join('\n'), /exp\.|experimental/i);
  setLocale('fr');
  try {
    const fr = changeSummary(compareProfiles(original, next), { reference: original, target: next })[0];
    assert.match(fr, /→ A \/ appui long Maj$/);
    assert.doesNotMatch(fr, /exp\.|expérimental/i);
    assert.doesNotMatch(texts(changeGroupsView(changeGroups(compareProfiles(original, next), { reference: original, target: next }))).join('\n'), /exp\.|expérimental/i);
  } finally {
    setLocale('en');
  }
});

test('detailed editor (debug): modtap form with the held modifier and the tap key', async () => {
  const { actionEditorView } = await import('../src/ui/action-editor.js');
  const { kindsForLayer } = await import('../src/ui/editor-model.js');
  const noop = () => {};
  const ed = editorStateFromAction(fromHex(A_RCTRL), ctx(0));
  const view = actionEditorView({ ed, kinds: kindsForLayer(0), layerIndices, title: 'Key', submitLabel: 'Apply', debug: true, onUpdate: noop, onPatch: noop, onQuery: noop, onSubmit: noop });
  const all = texts(view).join('\n');
  assert.match(all, /Modifier key held/);
  assert.match(all, /Hold = key_press of the modifier key/);
  assert.doesNotMatch(all, /experimental/i);
  assert.ok(kindsForLayer(0).some((k) => k.kind === 'modtap'));
});
