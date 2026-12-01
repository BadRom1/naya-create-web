// Tap-hold (4th sub-slot of a key, PROTOCOL.md §9.2): tap once, then press
// again and hold → the tap-hold action is active while held. Format from the
// NayaCore decompilation, verified on the keyboard on 2026-12-01 (firmware
// 0.3.41.0, written by naya-create-web; observed: triggered at release).
// Record 0x52+k carries the pair (double tap, tap-hold); with both, it is a
// hold-tap (hold side = tap-hold, tap side = double tap) inside the 0x10
// wrapper, with the key's term. A tap-hold alone would serialise like a
// double tap, so a tap-hold always needs a double tap (a key, no modifier).
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

import { concatBytes, fromHex, toHex } from '../src/protocol/bytes.js';
import {
  decodeAction,
  encodeDoubleTapWrapper,
  encodeHoldTap,
  encodeKey,
  encodeModTap,
  parseLayerStream,
  unwrapDoubleTap,
  writableKeyActionProblems,
  writableSecondSlotActionProblems,
} from '../src/protocol/records.js';
import { PlanError, compareProfiles, diffToWritePlan, setKeyPair, verifyReadback } from '../src/model/profile.js';
import {
  applyDoubleTile,
  applyTapHoldTile,
  assignKeyPair,
  clearTapHold,
  doubleModifierStatus,
  doubleTapOf,
  doubleTileStatus,
  keyDelayOf,
  pickerCatalog,
  tapHoldAvailable,
  tapHoldDoubleBlocker,
  tapHoldTileStatus,
  toggleDoubleModifier,
} from '../src/ui/action-picker-model.js';
import { keyPickerView } from '../src/ui/action-picker-view.js';
import { changeGroupsView } from '../src/ui/views.js';
import { ACTION_ICON_IDS, actionIconSpec } from '../src/ui/action-icons.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { plainActionLabel } from '../src/ui/format.js';
import { readEpisodes } from './helpers/fixtures.js';
import { installFakeDom } from './helpers/fake-dom.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';

setLocale('en');
installFakeDom();

const original = readEpisodes('lecture')[0].profile; // layer 2 holds 0x52-0x9B
const layerIndices = original.layerIndices;
const ctx = (layer) => ({ layer, layerIndices });
const KEY = 0x10; // a plain key of layer 2
const SECOND = 0x52 + KEY;
const GRAVE = 0x35;
const catalog = pickerCatalog({ layerIndices });
const tile = (id) => catalog.tiles.find((t) => t.id === id);
const rec = (profile, layer, index) => profile.layer(layer).records.find((r) => r.index === index);
const hex = (profile, index) => toHex(rec(profile, 2, index).raw);
const dtOf = (target, reference = target) => doubleTapOf({ reference, target, layer: 2, index: KEY });

/** Layer 2 of `profile` with record `index` replaced by `raw`. */
function withRecord(profile, index, raw) {
  const next = profile.clone();
  const l = next.layer(2);
  l.records = l.records.map((r) => (r.index === index ? parseLayerStream(raw)[0] : r));
  return next;
}

/** Key "`" with the double tap "b", as read from the keyboard (term `term`). */
const graveWithB = (term = 200) =>
  setKeyPair(original, 2, KEY, { wire: encodeDoubleTapWrapper(encodeKey({ usage: GRAVE }), term), shadow: encodeDoubleTapWrapper(encodeKey({ usage: 0x05 }), term) });
const device = graveWithB();

const WIRE = '10 10 07 c8 00 01 35 00 07 00';
const SHADOW_B = '62 10 07 c8 00 01 05 00 07 00';
const SHADOW_B_LSHIFT = '62 10 18 c8 00 03 01 01 00 c8 00 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00';
const SHADOW_B_MO2 = '62 10 18 c8 00 03 05 01 00 c8 00 02 00 00 00 00 00 00 00 05 00 07 00 00 00 00 00';

/** `device` with tap-hold `tileId` on its double tap. */
const withTapHold = (tileId, from = device) => assignKeyPair(from, from, 2, KEY, { double: applyTapHoldTile(dtOf(from), tile(tileId), ctx(2)) });

// ---------------------------------------------------------------------------
// Encoding and decoding
// ---------------------------------------------------------------------------

test('encoding: key "`", double tap "b", tap-hold LSHIFT, 200 ms → expected wire and shadow bytes', () => {
  assert.equal(hex(device, KEY), WIRE);
  assert.equal(hex(device, SECOND), SHADOW_B);
  const next = withTapHold('u-7-e1');
  // Wire unchanged, shadow = 0x10 wrapper (LEN 0x18 = 2 + 1 + 21) of hold-tap(hold LSHIFT, tap b).
  assert.equal(hex(next, KEY), WIRE);
  assert.equal(hex(next, SECOND), SHADOW_B_LSHIFT);
  assert.equal(0x18, 2 + 1 + 21);
  // Same bytes as the core encoders: hold side = tap-hold, tap side = double tap.
  assert.equal(toHex(concatBytes(SECOND, encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: { usage: 0x05 } })))), SHADOW_B_LSHIFT);
  // One difference, one write command: only 0x52+k changes.
  const diffs = compareProfiles(device, next);
  assert.deepEqual(diffs.map((d) => d.record), [SECOND]);
  assert.equal(diffToWritePlan(device, next).length, 1);
  assert.deepEqual(verifyReadback(next, next).differences, []);
  // MO layer 2 as tap-hold.
  assert.equal(hex(withTapHold('l-2'), SECOND), SHADOW_B_MO2);
});

test('decoding: the read shadow gives back the double tap and the tap-hold', () => {
  const shadow = fromHex(SHADOW_B_LSHIFT).subarray(1);
  const d = decodeAction(shadow);
  assert.equal(d.behaviour, 'double_tap');
  assert.equal(d.params.termMs, 200);
  assert.equal(d.params.inner.behaviour, 'hold_tap');
  assert.equal(d.params.inner.params.holdType, 0x01);
  assert.equal(d.params.inner.params.tapType, 0x01);
  assert.equal(toHex(unwrapDoubleTap(shadow)), toHex(encodeModTap({ modifier: 0xe1, tap: { usage: 0x05 } })));
  // Read back as an editable double tap whose picker carries the tap-hold.
  const read = withRecord(device, SECOND, fromHex(SHADOW_B_LSHIFT));
  const dt = dtOf(read);
  assert.equal(dt.status, 'set');
  assert.deepEqual(dt.picker.tap, { type: 'usage', page: 0x07, usage: 0x05 });
  assert.equal(dt.picker.hold, 'LSHIFT');
  assert.equal(tapHoldAvailable(dt), true);
  assert.equal(dtOf(withRecord(device, SECOND, fromHex(SHADOW_B_MO2))).picker.hold, 2);
  // Re-assigning the same picker: nothing changes (same object).
  assert.equal(assignKeyPair(read, read, 2, KEY, { double: dt.picker }), read);
});

// ---------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------

test('gate: a 0x10 wrapper of a hold-tap passing exactly the key hold-tap rules', () => {
  const ok = (a) => assert.deepEqual(writableSecondSlotActionProblems(a, ctx(2)), [], toHex(a));
  const ko = (a, pattern) => assert.match(writableSecondSlotActionProblems(a, ctx(2)).map(String).join('\n'), pattern, toHex(a));
  const b = { usage: 0x05 };
  ok(encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: b })));
  ok(encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe7, tap: b })));
  ok(encodeDoubleTapWrapper(encodeHoldTap({ layer: 2, tap: b })));
  ok(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: b, termMs: 300 }), 300));
  // Key hold (key_press A): accepted, as on a key; usage 0 is refused.
  const keyHold = encodeModTap({ modifier: 0xe1, tap: b });
  keyHold[7] = 0x04;
  ok(encodeDoubleTapWrapper(keyHold));
  keyHold[7] = 0x00;
  ko(encodeDoubleTapWrapper(keyHold), /key_press hold 00 00 07 00 refused: unknown keyboard usage/);
  // Tap (the double tap) with modifiers.
  ko(encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: { usage: 0x05, mods: 0x02 } })), /modifiers on the tap/);
  // TO (to_layer) hold.
  ko(encodeDoubleTapWrapper(fromHex('03 15 0c 01 00 c8 00 01 00 00 00 00 00 00 00 05 00 07 00 00 00 00 00')), /only hold = MO or key \(key_press\)/);
  // Mismatched terms: wrapper 200, hold-tap 300.
  ko(encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: b, termMs: 300 })), /wrapper delay 200 ms differs from the hold delay 300 ms/);
  // Flavour other than 0.
  ko(encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: b, flavour: 1 })), /flavour 1/);
  ko(encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: b, flavour: 2 })), /flavour 2/);
  // Term out of range, MO to a missing layer.
  ko(encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: b, termMs: 1001 }), 1001), /term 1001 ms/);
  ko(encodeDoubleTapWrapper(encodeHoldTap({ layer: 9, tap: b })), /layer 9 does not exist/);
  // A bare hold-tap (no wrapper) is never a second-set record.
  ko(encodeModTap({ modifier: 0xe1, tap: b }), /only no action \(07 00\) or a 0x10 wrapper/);
});

test('gate: the double tap (tap side) of a second-set hold-tap is a keyboard key only; TYPE and p2 checked', () => {
  const ko = (a, pattern) => assert.match(writableSecondSlotActionProblems(a, ctx(2)).map(String).join('\n'), pattern, toHex(a));
  // Consumer tap side (Play/Pause, page 0x0C): refused in the shadow, still accepted on a wire hold-tap.
  const media = encodeModTap({ modifier: 0xe1, tap: { usage: 0xcd, page: 0x0c } });
  assert.deepEqual(writableKeyActionProblems(media, ctx(2)), []);
  assert.deepEqual(writableKeyActionProblems(encodeDoubleTapWrapper(media), ctx(2)), []);
  ko(encodeDoubleTapWrapper(media), /the double tap must be a keyboard key \(page 07\), not page 0c/);
  // Inner hold-tap bytes: [03 LEN] [hold TYPE] [tap TYPE] [flavour] [term u16] [hold p1 p2] [tap p1 p2].
  const inner = () => encodeModTap({ modifier: 0xe1, tap: { usage: 0x05 } });
  // Tap TYPE other than key_press (MO 0x05).
  const moTap = inner();
  moTap[3] = 0x05;
  ko(encodeDoubleTapWrapper(moTap), /only hold = MO or key \(key_press\), tap = key/);
  // Tap p2 ≠ 0.
  const tapP2 = inner();
  tapP2[2 + 13 + 4] = 0x01;
  ko(encodeDoubleTapWrapper(tapP2), /non-zero p2/);
  // Hold p2 ≠ 0.
  const holdP2 = inner();
  holdP2[2 + 5 + 4] = 0x01;
  ko(encodeDoubleTapWrapper(holdP2), /non-zero p2/);
});

test('labels: the double tap of a pair is named alone (`.main`), the tap-hold by `.hold` (announcement, key title)', () => {
  const inner = decodeAction(fromHex(SHADOW_B_LSHIFT).subarray(1)).params.inner;
  const label = plainActionLabel(inner);
  assert.equal(label.main, 'B');
  assert.notEqual(label.full, label.main);
  assert.ok(label.hold);
  // app.js announces the « Double tap » slot of a pair with `.main`, and lists the tap-hold line in the key title.
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8');
  assert.match(app, /pair \? plainActionLabel\(inner\)\.main : plainActionLabel\(inner\)\.full/);
  assert.equal(app.match(/\$\{tapHoldLine !== null \? `\\n\$\{tapHoldLine\}` : ''\}/g)?.length, 2);
});

test('plan: wire and shadow terms must match; the setter refuses what the gate refuses', () => {
  const refusedWith = (fn, pattern) => assert.throws(fn, (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'en')));
  // Shadow consistent on its own (300 / 300) but the wire stays at 200.
  const mismatched = withRecord(device, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: { usage: 5 }, termMs: 300 }), 300)));
  refusedWith(() => diffToWritePlan(device, mismatched), /different delays in its records/);
  assert.throws(() => setKeyPair(device, 2, KEY, { wire: encodeDoubleTapWrapper(encodeKey({ usage: GRAVE })), shadow: encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: { usage: 5 }, flavour: 1 })) }), /flavour 1/);
});

// ---------------------------------------------------------------------------
// Picker model
// ---------------------------------------------------------------------------

test('picker: same tiles as « Hold »; refused without a double tap that is a plain key', () => {
  const dt = dtOf(device);
  assert.equal(tapHoldTileStatus(dt, tile('u-7-e1'), ctx(2)).ok, true);
  assert.equal(tapHoldTileStatus(dt, tile('u-7-e4'), ctx(2)).ok, true);
  assert.equal(tapHoldTileStatus(dt, tile('l-1'), ctx(2)).ok, true);
  // Key hold: a key and a shortcut are accepted too; layer actions other than MO stay refused.
  assert.equal(tapHoldTileStatus(dt, tile('u-7-4'), ctx(2)).ok, true);
  assert.equal(tapHoldTileStatus(dt, tile('s-copy'), ctx(2)).ok, true);
  assert.match(tapHoldTileStatus(dt, tile('l-to-1'), ctx(2)).reason, /active while held \(MO\), a key or a shortcut/);
  // No double tap: refused with a clear reason (no « none » tap side is invented).
  const empty = dtOf(original);
  assert.equal(empty.status, 'empty');
  assert.equal(tapHoldAvailable(empty), true);
  assert.match(tapHoldTileStatus(empty, tile('u-7-e1'), ctx(2)).reason, /Set a double tap \(the key sent on a quick second tap\) first/);
  assert.throws(() => applyTapHoldTile(empty, tile('u-7-e1'), ctx(2)), /Set a double tap/);
  // A layer as double tap, or a combination: refused too.
  const layerDt = assignKeyPair(original, original, 2, KEY, { double: applyDoubleTile(empty, tile('l-toggle-1'), ctx(2)) });
  assert.match(tapHoldTileStatus(dtOf(layerDt, original), tile('u-7-e1'), ctx(2)).reason, /needs a double tap that is a key/);
  const combo = assignKeyPair(device, device, 2, KEY, { double: toggleDoubleModifier(dtOf(device), 'LCTRL') });
  assert.match(tapHoldTileStatus(dtOf(combo, device), tile('u-7-e1'), ctx(2)).reason, /remove them from the double tap first/);
  // A media double tap: refused too (the second-set gate takes a keyboard key only).
  const mediaDt = assignKeyPair(device, device, 2, KEY, { double: applyDoubleTile(dtOf(device), tile('u-c-cd'), ctx(2)) });
  assert.match(tapHoldTileStatus(dtOf(mediaDt, device), tile('u-7-e1'), ctx(2)).reason, /needs a double tap that is a keyboard key: a media key/);
  assert.throws(() => applyTapHoldTile(dtOf(mediaDt, device), tile('l-1'), ctx(2)), /keyboard key/);
  // Unavailable double tap (layer without the second set): no tap-hold either.
  const off = doubleTapOf({ reference: original, target: original, layer: 0, index: KEY });
  assert.equal(tapHoldAvailable(off), false);
  assert.equal(tapHoldTileStatus(off, tile('u-7-e1'), ctx(0)).ok, false);
});

test('picker: set, change the double tap, clear the tap-hold, clear the double tap', () => {
  const set = withTapHold('u-7-e1');
  const dt = dtOf(set, device);
  // Changing the double tap keeps the tap-hold; layers, shortcuts and modifiers are refused while it is there.
  const toC = assignKeyPair(device, set, 2, KEY, { double: applyDoubleTile(dt, tile('u-7-6'), ctx(2)) });
  assert.equal(hex(toC, SECOND), '62 10 18 c8 00 03 01 01 00 c8 00 e1 00 07 00 00 00 00 00 06 00 07 00 00 00 00 00');
  assert.equal(hex(toC, KEY), WIRE);
  assert.match(doubleTileStatus(dt, tile('l-1'), ctx(2)).reason, /clear the tap-hold first/);
  assert.match(doubleTileStatus(dt, tile('s-copy'), ctx(2)).reason, /clear the tap-hold first/);
  assert.match(doubleModifierStatus(dt, 'LCTRL').reason, /clear the tap-hold first/);
  // A media key as double tap is refused while the tap-hold is there (keyboard page only).
  assert.match(doubleTileStatus(dt, tile('u-c-cd'), ctx(2)).reason, /media key can’t be the double tap of a key with a tap-hold/);
  assert.throws(() => applyDoubleTile(dt, tile('u-c-cd'), ctx(2)), /media key/);
  // Without a tap-hold, the media key stays a valid double tap.
  assert.equal(doubleTileStatus(dtOf(device), tile('u-c-cd'), ctx(2)).ok, true);
  // Replacing the tap-hold by a layer.
  assert.equal(hex(assignKeyPair(device, set, 2, KEY, { double: applyTapHoldTile(dt, tile('l-2'), ctx(2)) }), SECOND), SHADOW_B_MO2);
  // ✕ on « Tap-hold »: back to the wrapped plain double tap, i.e. the read bytes (nothing to write).
  const cleared = assignKeyPair(device, set, 2, KEY, { double: clearTapHold(dt) });
  assert.equal(hex(cleared, SECOND), SHADOW_B);
  assert.deepEqual(compareProfiles(device, cleared), []);
  // ✕ on « Double tap » with a tap-hold: both cleared, the wire unwrapped.
  const none = assignKeyPair(device, set, 2, KEY, { double: null });
  assert.equal(hex(none, SECOND), '62 07 00');
  assert.equal(hex(none, KEY), '10 01 04 35 00 07 00');
  assert.equal(dtOf(none, device).status, 'empty');
});

test('picker: the delay sets the term of the wrappers and of the hold-tap inside the shadow', () => {
  const set = withTapHold('u-7-e1');
  const d = keyDelayOf({ reference: device, target: set, layer: 2, index: KEY });
  assert.equal(d.editable, true);
  assert.equal(d.consistent, true);
  const at300 = assignKeyPair(device, set, 2, KEY, { delay: 300 });
  assert.equal(hex(at300, KEY), '10 10 07 2c 01 01 35 00 07 00');
  assert.equal(hex(at300, SECOND), '62 10 18 2c 01 03 01 01 00 2c 01 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00');
  assert.equal(diffToWritePlan(device, at300).length, 1);
  // A key already at 300 ms: a new tap-hold takes the key's term (not 200).
  const device300 = graveWithB(300);
  const set300 = withTapHold('u-7-e1', device300);
  assert.equal(hex(set300, SECOND), '62 10 18 2c 01 03 01 01 00 2c 01 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00');
  assert.equal(diffToWritePlan(device300, set300).length, 1);
  // A read shadow whose inner term differs from its wrapper: shown inconsistent, aligned by any edit.
  const skew = withRecord(device, SECOND, fromHex('62 10 18 c8 00 03 01 01 00 2c 01 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00'));
  assert.equal(keyDelayOf({ reference: skew, target: skew, layer: 2, index: KEY }).consistent, false);
  assert.equal(hex(assignKeyPair(skew, skew, 2, KEY, { delay: 200 }), SECOND), SHADOW_B_LSHIFT);
});

test('read-only: a tap-hold outside the writable form stays unsupported and is never cleared', () => {
  const toHold = withRecord(device, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(fromHex('03 15 0c 01 00 c8 00 01 00 00 00 00 00 00 00 05 00 07 00 00 00 00 00'))));
  const dt = dtOf(toHold);
  assert.equal(dt.status, 'unsupported');
  assert.equal(tapHoldAvailable(dt), false);
  assert.throws(() => clearTapHold(dt), RangeError);
  assert.throws(() => assignKeyPair(toHold, toHold, 2, KEY, { double: null }), /Read-only/);
  // Double tap with modifiers + tap-hold: not the writable form either.
  const mods = withRecord(device, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeModTap({ modifier: 0xe1, tap: { usage: 5, mods: 1 } }))));
  assert.equal(dtOf(mods).status, 'unsupported');
});

// ---------------------------------------------------------------------------
// Change summary
// ---------------------------------------------------------------------------

test('change summary: its own plain line (no experimental marking), EN and FR; counts add up', () => {
  const next = withTapHold('u-7-e1');
  const opts = { reference: device, target: next };
  const lines = changeSummary(compareProfiles(device, next), opts);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Layer 2, .*, tap-hold: none → Shift$/);
  assert.doesNotMatch(lines[0], /exp\.|experimental/i);
  const groups = changeGroups(compareProfiles(device, next), opts);
  assert.equal(groups[0].count, 1);
  assert.match(groups[0].lines[0], /tap-hold: none → Shift$/);
  assert.doesNotMatch(texts(changeGroupsView(groups)).join('\n'), /exp\.|experimental/i);
  // Double tap and tap-hold from nothing: two lines, the two differences (wire + shadow) counted once.
  const both = withTapHold('l-2', assignKeyPair(original, original, 2, KEY, { double: applyDoubleTile(dtOf(original), tile('u-7-5'), ctx(2)) }));
  const diffs = compareProfiles(original, both);
  assert.equal(diffs.length, 2);
  const bothLines = changeSummary(diffs, { reference: original, target: both });
  assert.equal(bothLines.length, 2);
  assert.match(bothLines[0], /double tap: none → B$/);
  assert.match(bothLines[1], /tap-hold: none → Layer 2$/i);
  assert.equal(changeGroups(diffs, { reference: original, target: both }).reduce((n, g) => n + g.count, 0), 2);
  // Clearing the tap-hold back to the read state: nothing to show; a delay-only change: a delay line, no tap-hold line.
  const at300 = assignKeyPair(next, next, 2, KEY, { delay: 300 });
  const delayLines = changeSummary(compareProfiles(next, at300), { reference: next, target: at300 });
  assert.equal(delayLines.length, 1);
  assert.match(delayLines[0], /delay 200 → 300 ms$/);
  setLocale('fr');
  try {
    const fr = changeSummary(compareProfiles(device, next), opts);
    assert.match(fr[0], /^Couche 2, .*, appui puis maintien : aucun → Maj$/);
    assert.doesNotMatch(fr[0], /exp\.|expérimental/i);
  } finally {
    setLocale('en');
  }
});

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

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

const panel = (doubleTap, { debug = false, activeSlot = 'tap', onSelectSlot = () => {}, onChooseDouble = undefined } = {}) => {
  const noop = () => {};
  return keyPickerView({
    picker: { supported: true, tap: { type: 'usage', page: 0x07, usage: GRAVE }, mods: [], hold: null },
    activeSlot,
    layer: 2,
    currentLabel: '',
    modified: false,
    locked: false,
    debug,
    onSelectSlot,
    onClearSlot: noop,
    onToggleModifier: noop,
    onSpecial: noop,
    onRevert: noop,
    doubleTap,
    onChooseDouble,
  });
};

test('view: « Tap-hold » slot with icon, no experimental marking (EN, FR); debug note with the bytes', () => {
  assert.ok(ACTION_ICON_IDS.includes('tap-hold'));
  assert.ok(actionIconSpec('tap-hold'));
  const set = withTapHold('u-7-e1');
  const node = panel({ ...dtOf(set, device), tapHoldNote: `Tap-hold encoding: 0x62 = ${SHADOW_B_LSHIFT.slice(3)}` }, { debug: true, activeSlot: 'tapHold' });
  const slot = node.querySelector('div.slot[data-slot="tapHold"]');
  assert.ok(slot);
  const select = slot.querySelector('button.slot-select');
  assert.equal(select.getAttribute('id'), 'kp-slot-taphold');
  assert.equal(select.getAttribute('aria-pressed'), 'true');
  assert.match(select.getAttribute('aria-label'), /^Tap-hold: /);
  assert.equal(slot.querySelector('span.exp-badge'), null);
  assert.equal(slot.querySelectorAll('.exp-badge').length, 0);
  for (const attr of ['aria-label', 'title']) assert.doesNotMatch(select.getAttribute(attr), /exp\.|experimental/i);
  assert.doesNotMatch(texts(slot).join('\n'), /exp\.|experimental|not yet verified/i);
  assert.ok(slot.querySelector('svg.slot-name-icon'));
  assert.ok(slot.querySelector('button.slot-clear'));
  assert.match(texts(slot).join('\n'), /Clear the tap-hold: the double tap stays/);
  assert.match(texts(slot).join('\n'), new RegExp(SHADOW_B_LSHIFT.slice(3)));
  // The double tap ✕ says the tap-hold goes with it.
  assert.match(texts(node.querySelector('div.slot[data-slot="double"]')).join('\n'), /Clear the double tap and its tap-hold/);
  // Empty tap-hold: hint, no ✕; no note outside debug mode.
  const empty = panel(dtOf(device));
  const emptySlot = empty.querySelector('div.slot[data-slot="tapHold"]');
  assert.equal(emptySlot.querySelector('button.slot-clear'), null);
  assert.match(texts(emptySlot).join('\n'), /Needs a double tap that is a key\./);
  assert.doesNotMatch(texts(emptySlot).join('\n'), /exp\.|experimental/i);
  for (const attr of ['aria-label', 'title']) assert.doesNotMatch(emptySlot.querySelector('button.slot-select').getAttribute(attr), /exp\.|experimental/i);
  // Unavailable double tap: no « Tap-hold » slot.
  const off = panel(doubleTapOf({ reference: original, target: original, layer: 0, index: KEY }));
  assert.equal(off.querySelector('div.slot[data-slot="tapHold"]'), null);
  setLocale('fr');
  try {
    for (const frPanel of [panel(dtOf(set, device), { debug: true }), panel(dtOf(device))]) {
      const fr = frPanel.querySelector('div.slot[data-slot="tapHold"]');
      const frSelect = fr.querySelector('button.slot-select');
      assert.match(frSelect.getAttribute('aria-label'), /^Appui puis maintien/);
      assert.equal(fr.querySelectorAll('.exp-badge').length, 0);
      assert.doesNotMatch(texts(fr).join('\n'), /exp\.|expérimental|pas encore vérifié/i);
      for (const attr of ['aria-label', 'title']) assert.doesNotMatch(frSelect.getAttribute(attr), /exp\.|expérimental/i);
    }
  } finally {
    setLocale('en');
  }
});

// ---------------------------------------------------------------------------
// Double tap missing or unsuitable: notice under the slots, « needs a double tap »
// ---------------------------------------------------------------------------

/** Double-tap states of key KEY (layer 2): each reason keeping a tap-hold out, and a valid one. */
const blockedCases = () => {
  const withDouble = (picker, from = original) => dtOf(assignKeyPair(from, from, 2, KEY, { double: picker }), from);
  return {
    missing: dtOf(original),
    notKey: withDouble(applyDoubleTile(dtOf(original), tile('l-1'), ctx(2))),
    media: withDouble(applyDoubleTile(dtOf(original), tile('u-c-6f'), ctx(2))),
    modifiers: withDouble(toggleDoubleModifier(dtOf(device), 'LCTRL'), device),
  };
};

const clickOf = (el) => el.listeners.find(([type]) => type === 'click')[1];

test('model: tapHoldDoubleBlocker names why the double tap keeps a tap-hold out (gates unchanged)', () => {
  for (const [reason, dt] of Object.entries(blockedCases())) {
    assert.equal(tapHoldAvailable(dt), true, reason);
    assert.equal(tapHoldDoubleBlocker(dt), reason);
    // Every tile stays refused, with the same reasons as before.
    assert.equal(tapHoldTileStatus(dt, tile('l-1'), ctx(2)).ok, false);
    assert.equal(tapHoldTileStatus(dt, tile('u-7-e1'), ctx(2)).ok, false);
  }
  assert.equal(tapHoldTileStatus(blockedCases().modifiers, tile('u-7-e1'), ctx(2)).code, 'picker.reasons.tapHoldNoModifiers');
  assert.equal(tapHoldDoubleBlocker(dtOf(device)), null);
  assert.equal(tapHoldDoubleBlocker(dtOf(withTapHold('u-7-e1'))), null);
  assert.equal(tapHoldDoubleBlocker(doubleTapOf({ reference: original, target: original, layer: 0, index: KEY })), null);
  assert.equal(tapHoldDoubleBlocker(null), null);
});

test('view: « Tap-hold » selected without a suitable double tap → notice with the reason and « Choose the double tap » (EN, FR)', () => {
  const expected = {
    en: {
      intro: 'A tap-hold is stored in the same record as the double tap: the quick second tap sends the double tap, holding the second press activates the tap-hold.',
      missing: /Choose a double tap first \(a plain key, without modifiers or media key\)\.$/,
      notKey: /double tap is a layer: choose a plain key/,
      media: /double tap is a media key: choose a plain keyboard key/,
      modifiers: /double tap is combined with Ctrl, Shift, Alt or Win: choose a plain key as double tap first, without modifiers\.$/,
      button: 'Choose the double tap',
      needs: 'needs a double tap',
      needsLong: 'Needs a double tap.',
      warnAria: 'Warning: needs a double tap',
    },
    fr: {
      intro: 'Le maintien après un appui s’écrit dans le même enregistrement que le double appui : un second appui bref envoie le double appui, un second appui maintenu active l’appui puis maintien.',
      missing: /Choisissez d’abord un double appui \(une touche simple, sans modificateur ni touche média\)\.$/,
      notKey: /double appui est une couche : choisissez d’abord une touche simple/,
      media: /double appui est une touche média : choisissez d’abord une touche simple du clavier/,
      modifiers: /double appui est combiné à Ctrl, Maj, Alt ou Win : choisissez d’abord une touche simple/,
      button: 'Choisir le double appui',
      needs: 'nécessite un double appui',
      needsLong: 'Nécessite un double appui.',
      warnAria: 'Attention : nécessite un double appui',
    },
  };
  for (const locale of ['en', 'fr']) {
    setLocale(locale);
    try {
      const x = expected[locale];
      for (const [reason, dt] of Object.entries(blockedCases())) {
        const node = panel(dt, { activeSlot: 'tapHold' });
        const notice = node.querySelector('[id="kp-taphold-blocked"]');
        assert.ok(notice, `${locale} ${reason}`);
        assert.equal(notice.getAttribute('role'), 'status');
        const text = texts(notice.querySelector('p')).join('');
        assert.ok(text.startsWith(`${x.intro} `), `${locale} ${reason}: ${text}`);
        assert.match(text, x[reason]);
        // The other reasons' sentences are not there.
        for (const other of Object.keys(blockedCases())) if (other !== reason) assert.doesNotMatch(text, x[other]);
        const button = notice.querySelector('[id="kp-choose-double"]');
        assert.equal(button.tagName.toLowerCase(), 'button');
        assert.equal(button.getAttribute('type'), 'button');
        assert.equal(texts(button).filter((s) => s === x.button).length >= 1, true);
        // The notice comes right after the slots.
        const kids = node.children;
        assert.equal(kids[kids.indexOf(notice) - 1].getAttribute('class'), 'slots');
        // « Tap-hold » slot: an amber warning icon next to the name (no visible sentence); its
        // popover says why, and is the slot's accessible description.
        const slot = node.querySelector('div.slot[data-slot="tapHold"]');
        const warn = slot.querySelector('[id="kp-slot-taphold-warn-btn"]');
        assert.ok(warn, `${locale} ${reason}: warning icon`);
        assert.equal(warn.tagName.toLowerCase(), 'button');
        assert.equal(warn.getAttribute('class'), 'slot-help warn');
        assert.equal(warn.getAttribute('aria-label'), x.warnAria);
        assert.equal(warn.querySelector('svg').getAttribute('data-icon'), 'warning');
        assert.ok(warn.parentNode.getAttribute('class') === 'slot-name', 'next to the slot name');
        const needs = slot.querySelector('[id="kp-taphold-needs"]');
        assert.equal(warn.getAttribute('aria-describedby'), 'kp-taphold-needs');
        assert.equal(needs.getAttribute('role'), 'tooltip');
        assert.equal(needs.hidden, true, 'closed until hovered, focused or tapped');
        const needsText = texts(needs).join('');
        assert.ok(needsText.startsWith(`${x.needsLong} `), needsText);
        assert.match(needsText, x[reason]);
        const select = slot.querySelector('button.slot-select');
        assert.ok(!select.getAttribute('aria-label').includes(x.needs));
        assert.deepEqual(select.getAttribute('aria-describedby').split(' '), ['kp-slot-taphold-info', 'kp-taphold-needs']);
        // Already the select button's description (the warning popover): not repeated in its tooltip.
        assert.ok(!select.getAttribute('title').includes(x.needs));
        // No visible sentence under the card any more.
        assert.equal(slot.querySelectorAll('p.slot-needs').length, 0);
        // Another slot selected: no notice, the warning icon stays.
        const other = panel(dt, { activeSlot: 'tap' });
        assert.equal(other.querySelector('[id="kp-taphold-blocked"]'), null);
        assert.ok(other.querySelector('[id="kp-taphold-needs"]'));
        assert.ok(other.querySelector('[id="kp-slot-taphold-warn-btn"]'));
      }
      // A valid double tap (with or without a tap-hold): no notice, no warning.
      for (const dt of [dtOf(device), dtOf(withTapHold('u-7-e1'))]) {
        const node = panel(dt, { activeSlot: 'tapHold' });
        assert.equal(node.querySelector('[id="kp-taphold-blocked"]'), null);
        assert.equal(node.querySelector('[id="kp-taphold-needs"]'), null);
        assert.equal(node.querySelector('[id="kp-slot-taphold-warn-btn"]'), null);
        assert.equal(node.querySelectorAll('button.slot-help.warn').length, 0);
        assert.ok(!node.querySelector('[id="kp-slot-taphold"]').getAttribute('aria-label').includes(x.needs));
        assert.equal(node.querySelector('[id="kp-slot-taphold"]').getAttribute('aria-describedby'), 'kp-slot-taphold-info');
      }
      // Double tap not editable: no « Tap-hold » slot, no notice.
      const off = panel(doubleTapOf({ reference: original, target: original, layer: 0, index: KEY }), { activeSlot: 'tapHold' });
      assert.equal(off.querySelector('[id="kp-taphold-blocked"]'), null);
    } finally {
      setLocale('en');
    }
  }
});

test('view: « Choose the double tap » selects the « Double tap » slot (onChooseDouble, else onSelectSlot)', () => {
  const { missing, media } = blockedCases();
  const selected = [];
  clickOf(panel(missing, { activeSlot: 'tapHold', onSelectSlot: (s) => selected.push(s) }).querySelector('[id="kp-choose-double"]'))();
  assert.deepEqual(selected, ['double']);
  // With the app's callback (which also moves focus to « Double tap »): it is called instead.
  let chosen = 0;
  const node = panel(media, { activeSlot: 'tapHold', onSelectSlot: (s) => selected.push(s), onChooseDouble: () => chosen++ });
  clickOf(node.querySelector('[id="kp-choose-double"]'))();
  assert.equal(chosen, 1);
  assert.deepEqual(selected, ['double']);
  // Once « Double tap » is selected, the notice (and its button) goes away; the slot to focus exists.
  const after = panel(media, { activeSlot: 'double' });
  assert.equal(after.querySelector('[id="kp-choose-double"]'), null);
  assert.ok(after.querySelector('[id="kp-slot-double"]'));
});
