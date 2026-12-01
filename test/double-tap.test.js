// Double tap (TYPE 0x10 wrapper, from NayaCore Key::serializeBindingData;
// verified on the keyboard on 2026-11-30, tap_hold side not). Key k carries
// (tap, hold) at index k and (double tap, tap-hold) at 0x52+k; when a key has a
// double tap, both records are wrapped: `[idx] 10 [LEN] [term u16 LE] [inner
// TYPE] [inner params]` with LEN = 3 + inner LEN. Only layers whose read
// already holds 0x52+k can take one (fixture: layer 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, fromHex, toHex } from '../src/protocol/bytes.js';
import {
  DEFAULT_TAPPING_TERM_MS,
  decodeAction,
  doubleTapTermOf,
  encodeDoubleTapWrapper,
  encodeHoldTap,
  encodeKey,
  encodeNone,
  encodeTrans,
  parseLayerStream,
  unwrapDoubleTap,
  writableKeyActionProblems,
  writableSecondSlotActionProblems,
} from '../src/protocol/records.js';
import { PlanError, Profile, compareProfiles, diffToWritePlan, doubleTapPairProblems, setKey, setKeyPair, verifyReadback } from '../src/model/profile.js';
import { moduleConfigTypes } from '../src/model/module-settings.js';
import { planToFrames } from '../src/device/session.js';
import { assertAllowed } from '../src/protocol/whitelist.js';
import {
  applyDoubleTile,
  applyTile,
  assignKeyPair,
  assignKeyPicker,
  doubleModifierStatus,
  doubleTapOf,
  doubleTileStatus,
  pickerCatalog,
  pickerFromAction,
  tileDropStatus,
  toggleDoubleModifier,
} from '../src/ui/action-picker-model.js';
import { keyPickerView } from '../src/ui/action-picker-view.js';
import { changeGroupsView } from '../src/ui/views.js';
import { ACTION_ICON_IDS, actionIconInfo, actionParts } from '../src/ui/action-icons.js';
import { actionCategory, plainActionLabel, shortActionLabel } from '../src/ui/format.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { findKeyPositions } from '../src/ui/keycodes.js';
import { readEpisodes } from './helpers/fixtures.js';
import { installFakeDom } from './helpers/fake-dom.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';

setLocale('en');
installFakeDom();

const original = readEpisodes('lecture')[0].profile; // layer 2 holds 0x52-0x9B, layers 0 and 1 do not
const layerIndices = original.layerIndices;
const ctx = (layer) => ({ layer, layerIndices });
const KEY = 0x10; // a plain key of layer 2
const SECOND = 0x52 + KEY;
const catalog = pickerCatalog({ layerIndices });
const tile = (id) => catalog.tiles.find((t) => t.id === id);
const rec = (profile, layer, index) => profile.layer(layer).records.find((r) => r.index === index);
const hex = (profile, layer, index) => toHex(rec(profile, layer, index).raw);
const refusedWith = (fn, pattern) => assert.throws(fn, (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'en')));

/** Layer `layer` of `profile` with record `index` replaced by `raw`. */
function withRecord(profile, layer, index, raw) {
  const next = profile.clone();
  const l = next.layer(layer);
  l.records = l.records.map((r) => (r.index === index ? parseLayerStream(raw)[0] : r));
  return next;
}

// ---------------------------------------------------------------------------
// Encoding and decoding
// ---------------------------------------------------------------------------

test('encoding: examples from the NayaCore serializer', () => {
  const a = encodeKey({ usage: 0x04 });
  const b = encodeKey({ usage: 0x05 });
  assert.equal(toHex(concatBytes(0x05, encodeDoubleTapWrapper(a, 200))), '05 10 07 c8 00 01 04 00 07 00');
  assert.equal(toHex(concatBytes(0x52 + 5, encodeDoubleTapWrapper(b))), '57 10 07 c8 00 01 05 00 07 00');
  assert.equal(toHex(encodeDoubleTapWrapper(encodeNone())), '10 03 c8 00 07');
  const ht = encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 } }));
  assert.equal(ht[1], 0x18);
  assert.equal(ht.length, 2 + 0x18);
  assert.equal(DEFAULT_TAPPING_TERM_MS, 200);
  assert.throws(() => encodeDoubleTapWrapper(encodeDoubleTapWrapper(a)), RangeError);
  assert.throws(() => encodeDoubleTapWrapper(Uint8Array.of(0x01, 0x05, 0x04)), RangeError);
  assert.throws(() => encodeDoubleTapWrapper(a, 0), RangeError);
});

test('decoding: round trip, inner decoded with its LEN re-inserted', () => {
  const w = fromHex('10 07 2c 01 01 04 00 07 02');
  const d = decodeAction(w);
  assert.equal(d.behaviour, 'double_tap');
  assert.equal(d.known, true);
  assert.equal(d.params.termMs, 300);
  assert.equal(d.params.inner.label, 'LSHIFT+A');
  assert.match(d.label, /Double-tap wrapper \(300 ms\): LSHIFT\+A/);
  assert.equal(toHex(unwrapDoubleTap(w)), '01 04 04 00 07 02');
  assert.equal(doubleTapTermOf(w), 300);
  assert.equal(toHex(encodeDoubleTapWrapper(unwrapDoubleTap(w), 300)), toHex(w));
  // Inside a layer stream: the record keeps its bytes.
  const [r] = parseLayerStream(fromHex('05 10 03 c8 00 07'));
  assert.equal(r.kind, 'key');
  assert.equal(decodeAction(r.raw.slice(1)).params.inner.behaviour, 'none');
  // Wrapped hold-tap.
  const ht = decodeAction(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x28 } })));
  assert.equal(ht.params.inner.behaviour, 'hold_tap');
});

test('decoding: malformed or unknown inner → not known, never writable', () => {
  for (const h of [
    '10 02 c8 00', // shorter than 3
    '10 06 c8 00 01 04 00 07', // key_press with 3 bytes
    '10 03 c8 00 42', // unknown inner TYPE
    '10 05 c8 00 10 c8 00', // nested wrapper
    '10 08 c8 00 01 04 00 07 00 00', // inner LEN 5 instead of 4
  ]) {
    const d = decodeAction(fromHex(h));
    assert.equal(d.known, false, h);
    assert.ok(writableKeyActionProblems(fromHex(h), ctx(2)).length > 0, h);
    assert.ok(writableSecondSlotActionProblems(fromHex(h), ctx(2)).length > 0, h);
  }
});

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

test('wire gate: plain allowed actions, none, trans, hold-tap inside; term 100..1000, equal to the inner hold-tap term', () => {
  const ok = (a, layer = 2) => assert.deepEqual(writableKeyActionProblems(a, ctx(layer)), [], toHex(a));
  const ko = (a, pattern, layer = 2) => assert.match(writableKeyActionProblems(a, ctx(layer)).map(String).join('\n'), pattern, toHex(a));
  ok(encodeDoubleTapWrapper(encodeKey({ usage: 0x04, mods: 0x22 })));
  ok(encodeDoubleTapWrapper(encodeNone()));
  ok(encodeDoubleTapWrapper(encodeTrans()));
  ok(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 } })));
  ok(encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 100));
  ok(encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 1000));
  ko(fromHex('10 07 00 00 01 04 00 07 00'), /term 0 ms outside 100\.\.1000/);
  ko(encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 99), /term 99 ms/);
  ko(encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 1001), /term 1001 ms/);
  // Formerly accepted (1..5000): now refused.
  ko(encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 1), /term 1 ms/);
  ko(encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 5000), /term 5000 ms/);
  ko(encodeDoubleTapWrapper(encodeTrans()), /transparent not allowed on layer 0/, 0);
  // Inner hold-tap: same term as the wrapper (per-key delay, 200 ms by default).
  ok(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 }, termMs: 300 }), 300));
  ko(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 }, termMs: 300 })), /wrapper delay 200 ms differs from the hold delay 300 ms/);
  ko(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 }, termMs: 1001 }), 1001), /term 1001 ms/);
  // The inner hold-tap keeps its own other rules (flavour 0 only).
  ko(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 }, flavour: 1 })), /flavour 1/);
  ko(encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 200).map((x, i) => (i === 5 ? 0xff : x)), /usage|ff/i);
});

test('second-set gate: 07 00 or a wrapper of a plain action / none / allowed hold-tap; no trans, no plain record', () => {
  const ok = (a) => assert.deepEqual(writableSecondSlotActionProblems(a, ctx(2)), [], toHex(a));
  const ko = (a, pattern) => assert.match(writableSecondSlotActionProblems(a, ctx(2)).map(String).join('\n'), pattern, toHex(a));
  ok(encodeNone());
  ok(encodeDoubleTapWrapper(encodeKey({ usage: 0x05 })));
  ok(encodeDoubleTapWrapper(encodeKey({ usage: 0xe9, page: 0x0c })));
  ok(encodeDoubleTapWrapper(fromHex('0d 04 01 00 00 00')));
  ok(encodeDoubleTapWrapper(encodeNone()));
  ko(encodeKey({ usage: 0x05 }), /only no action \(07 00\) or a 0x10 wrapper/);
  ko(encodeTrans(), /only no action/);
  // Hold-tap inner = (double tap, tap-hold): same rules as on a key (tap-hold.test.js).
  ok(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 } })));
  ko(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 }, flavour: 1 })), /flavour 1/);
  ko(encodeDoubleTapWrapper(encodeTrans()), /not supported as a double tap/);
  ko(fromHex('10 07 00 00 01 05 00 07 00'), /term 0 ms/);
  ko(encodeDoubleTapWrapper(fromHex('0d 04 09 00 00 00')), /layer 9 does not exist/);
});

// ---------------------------------------------------------------------------
// Profile and plan
// ---------------------------------------------------------------------------

const B = { supported: true, tap: { type: 'usage', page: 7, usage: 0x05 }, mods: [], hold: null };

test('plan: setting a double tap writes both records, wrapped, in one command', () => {
  const t = assignKeyPair(original, original, 2, KEY, { double: B });
  assert.equal(hex(t, 2, SECOND), '62 10 07 c8 00 01 05 00 07 00');
  // Wire: the read action, wrapped with 200 ms (LEN = 3 + inner LEN).
  const inner = rec(original, 2, KEY).raw.slice(1);
  assert.equal(hex(t, 2, KEY), toHex(concatBytes(KEY, 0x10, 3 + inner[1], 0xc8, 0x00, inner[0], inner.subarray(2))));
  const plan = diffToWritePlan(original, t);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].cmd, 0x1004);
  assert.equal(toHex(plan[0].data), `02 ${hex(t, 2, KEY)} ${hex(t, 2, SECOND)}`);
  // The frames pass the whitelist (size of WRITE LAYER DATA).
  for (const f of planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(original) })) assert.ok(f.length > 0);
  assert.doesNotThrow(() => assertAllowed({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x1004, status: 0, data: plan[0].data }, { writeEnabled: true }));
  // Two differences, one change line, with no experimental marking.
  assert.equal(compareProfiles(original, t).length, 2);
  const groups = changeGroups(compareProfiles(original, t), { reference: original, target: t });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].lines.length, 1);
  assert.match(groups[0].lines[0], /, double tap: none → B$/);
  assert.equal(groups[0].experimental, undefined);
  assert.match(changeSummary(compareProfiles(original, t), { reference: original, target: t })[0], /^Layer 2, .*, double tap: none → B$/);
  assert.doesNotMatch(texts(changeGroupsView(groups)).join('\n'), /exp\.|experimental/i);
});

test('plan: clearing restores the plain wire and 07 00; back to the read state writes nothing', () => {
  const set = assignKeyPair(original, original, 2, KEY, { double: B });
  // From the read profile: back to it exactly (read records reused).
  const cleared = assignKeyPair(original, set, 2, KEY, { double: null });
  assert.deepEqual(compareProfiles(original, cleared), []);
  assert.deepEqual(diffToWritePlan(original, cleared), []);
  // From a keyboard that has the double tap: two records written, unwrapped.
  const plan = diffToWritePlan(set, assignKeyPair(set, set, 2, KEY, { double: null }));
  assert.equal(toHex(plan[0].data), `02 ${hex(original, 2, KEY)} 62 07 00`);
});

test('plan: changing the tap keeps both wrapped; the terms read are aligned on the wire\'s', () => {
  // Keyboard state with a double tap whose terms differ: 250 (wire) and 300 (second set).
  const device = withRecord(
    withRecord(original, 2, KEY, concatBytes(KEY, encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), 250))),
    2,
    SECOND,
    concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 0x05 }), 300)),
  );
  const p = applyTile(pickerFromAction(encodeKey({ usage: 0x04 }), ctx(2)), tile('u-7-6'), 'tap', ctx(2)); // C
  const t = assignKeyPicker(device, device, 2, KEY, p);
  assert.equal(hex(t, 2, KEY), '10 10 07 fa 00 01 06 00 07 00');
  assert.equal(hex(t, 2, SECOND), '62 10 07 fa 00 01 05 00 07 00');
  assert.equal(toHex(diffToWritePlan(device, t)[0].data), '02 10 10 07 fa 00 01 06 00 07 00 62 10 07 fa 00 01 05 00 07 00');
  // A hold on top: wrapped hold-tap (LEN 0x18).
  const held = assignKeyPicker(device, t, 2, KEY, applyTile(p, tile('l-1'), 'hold', ctx(2)));
  assert.equal(rec(held, 2, KEY).raw[2], 0x18);
  assert.equal(diffToWritePlan(device, held).length, 1);
  // Changing the double tap: the key's term (the wire's).
  const dt = doubleTapOf({ reference: device, target: device, layer: 2, index: KEY });
  assert.equal(dt.status, 'set');
  const t2 = assignKeyPair(device, device, 2, KEY, { double: applyDoubleTile(dt, tile('u-7-7'), ctx(2)) });
  assert.equal(hex(t2, 2, SECOND), '62 10 07 fa 00 01 07 00 07 00');
  // Modifiers on the double tap.
  const shifted = toggleDoubleModifier(dt, 'RSHIFT');
  assert.equal(hex(assignKeyPair(device, device, 2, KEY, { double: shifted }), 2, SECOND), '62 10 07 fa 00 01 05 00 07 20');
  // The mismatched read pair itself is refused when written (other change on the key).
  refusedWith(() => diffToWritePlan(original, device), /different delays in its records \(250 \/ 300 ms\)/);
});

test('plan: inconsistent pairs and other second-set content are refused', () => {
  const wrappedA = encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }));
  // Wire wrapped, second set still 07 00.
  refusedWith(() => diffToWritePlan(original, setKey(original, 2, KEY, wrappedA)), /wrapped in 0x10 .* but record 0x62 is not/);
  // Second set wrapped, wire plain.
  refusedWith(() => diffToWritePlan(original, withRecord(original, 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 5 }))))), /record 0x62 is a double tap .* but the key is not wrapped/);
  // Wrapped wire on a layer without the second set (layer 0).
  refusedWith(() => diffToWritePlan(original, setKey(original, 0, KEY, wrappedA)), /without record 0x62 on this layer/);
  // Hold-tap (double tap + tap-hold) outside the allowed form: flavour other than 0.
  const ht = withRecord(setKey(original, 2, KEY, wrappedA), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, flavour: 1 }))));
  refusedWith(() => diffToWritePlan(original, ht), /flavour 1/);
  // Transparent as a double tap.
  refusedWith(() => diffToWritePlan(original, withRecord(setKey(original, 2, KEY, wrappedA), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeTrans())))), /not supported as a double tap/);
  // Term 0 on the second set.
  refusedWith(() => diffToWritePlan(original, withRecord(setKey(original, 2, KEY, wrappedA), 2, SECOND, fromHex('62 10 07 00 00 01 05 00 07 00'))), /term 0 ms/);
  // The setter refuses the same.
  assert.throws(() => setKeyPair(original, 2, KEY, { wire: wrappedA }), /both must be wrapped/);
  assert.throws(() => setKeyPair(original, 0, KEY, { wire: wrappedA }), /without record 0x62/);
  assert.deepEqual(doubleTapPairProblems(original.layer(2).records, KEY), []);
});

test('post-write verification stays strict on double-tap records', () => {
  const t = assignKeyPair(original, original, 2, KEY, { double: B });
  assert.deepEqual(verifyReadback(t, t).differences, []);
  const other = withRecord(t, 2, SECOND, fromHex('62 10 07 c8 00 01 06 00 07 00'));
  assert.equal(verifyReadback(t, other).differences.length, 1);
  const unwrapped = withRecord(t, 2, SECOND, fromHex('62 07 00'));
  assert.equal(verifyReadback(t, unwrapped).differences.length, 1);
});

// ---------------------------------------------------------------------------
// Picker model and view
// ---------------------------------------------------------------------------

test('availability: only where the layer read from the keyboard holds 0x52+k', () => {
  assert.equal(doubleTapOf({ reference: original, target: original, layer: 0, index: KEY }).status, 'unavailable');
  assert.equal(doubleTapOf({ reference: original, target: original, layer: 1, index: KEY }).status, 'unavailable');
  const empty = doubleTapOf({ reference: original, target: original, layer: 2, index: KEY });
  assert.equal(empty.status, 'empty');
  assert.equal(doubleTileStatus(empty, tile('u-7-5'), ctx(2)).ok, true);
  assert.equal(doubleTileStatus(empty, tile('s-copy'), ctx(2)).ok, true);
  assert.equal(doubleTileStatus(empty, tile('l-toggle-1'), ctx(2)).ok, true);
  assert.equal(doubleModifierStatus(empty, 'LCTRL').ok, false);
  const unavailable = doubleTapOf({ reference: original, target: original, layer: 0, index: KEY });
  assert.equal(doubleTileStatus(unavailable, tile('u-7-5'), ctx(0)).ok, false);
  assert.match(doubleTileStatus(unavailable, tile('u-7-5'), ctx(0)).reason, /not available on this layer/);
  // The target has 0x52+k but the keyboard does not (imported backup): still unavailable.
  const streams = original.streams();
  streams.layers = streams.layers.map((l) => (l.index === 2 ? { ...l, stream: concatBytes(...original.layer(2).records.filter((r) => r.index < 0x52).map((r) => r.raw)) } : l));
  const noSecond = Profile.fromStreams(streams);
  assert.equal(doubleTapOf({ reference: noSecond, target: original, layer: 2, index: KEY }).status, 'unavailable');
  assert.throws(() => assignKeyPair(noSecond, original, 2, KEY, { double: B }), RangeError);
  // Tap-hold (wrapped hold-tap) read in the second set outside the writable form (flavour 1): read-only.
  const tapHold = withRecord(setKey(original, 2, KEY, encodeDoubleTapWrapper(encodeKey({ usage: 4 }))), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, flavour: 1 }))));
  const ro = doubleTapOf({ reference: tapHold, target: tapHold, layer: 2, index: KEY });
  assert.equal(ro.status, 'unsupported');
  // Editing the tap of such a key keeps the wire wrapped and the second set untouched.
  const p = applyTile(pickerFromAction(encodeKey({ usage: 4 }), ctx(2)), tile('u-7-6'), 'tap', ctx(2));
  const edited = assignKeyPicker(tapHold, tapHold, 2, KEY, p);
  assert.equal(hex(edited, 2, KEY), '10 10 07 c8 00 01 06 00 07 00');
  assert.equal(hex(edited, 2, SECOND), hex(tapHold, 2, SECOND));
  assert.equal(diffToWritePlan(tapHold, edited).length, 1);
});

test('display: a wrapped key shows as its tap; drop and find look at the tap', () => {
  const w = decodeAction(encodeDoubleTapWrapper(encodeKey({ usage: 0x4f })));
  assert.equal(actionCategory(w), 'key');
  assert.equal(plainActionLabel(w).full, '→');
  assert.equal(shortActionLabel(w).sub, '2×');
  assert.deepEqual(actionIconInfo(w), actionIconInfo(decodeAction(encodeKey({ usage: 0x4f }))));
  assert.deepEqual(actionParts(w), actionParts(decodeAction(encodeKey({ usage: 0x4f }))));
  assert.ok(ACTION_ICON_IDS.includes('double-tap'));
  const t = setKeyPair(original, 2, KEY, { wire: encodeDoubleTapWrapper(encodeKey({ usage: 0x06 })), shadow: encodeDoubleTapWrapper(encodeKey({ usage: 0x05 })) });
  assert.ok(findKeyPositions(t.layer(2).records, [0x06]).includes(KEY));
  assert.ok(!findKeyPositions(t.layer(2).records, [0x05]).includes(KEY));
  assert.equal(tileDropStatus({ target: t, layer: 2, index: KEY, tile: tile('u-7-6') }).ok, true);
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
  for (const c of node.childNodes ?? node.children ?? []) texts(c, out);
  return out;
}

const panel = (doubleTap, picker = pickerFromAction(encodeKey({ usage: 4 }), ctx(2))) => {
  const noop = () => {};
  return keyPickerView({
    picker,
    activeSlot: 'tap',
    layer: 2,
    currentLabel: '',
    modified: false,
    locked: false,
    debug: false,
    onSelectSlot: noop,
    onClearSlot: noop,
    onToggleModifier: noop,
    onSpecial: noop,
    onRevert: noop,
    doubleTap,
    onToggleDoubleModifier: noop,
  });
};

test('view: « Double tap » and « Tap-hold » slots without experimental marking; disabled with its reason where unavailable', () => {
  // Available: a select button, its own modifier chips.
  const ok = panel(doubleTapOf({ reference: original, target: original, layer: 2, index: KEY }));
  const all = texts(ok).join('\n');
  assert.match(all, /Double tap/);
  // Nor the « Tap-hold » slot that follows it (verified on 2026-12-01, tap-hold.test.js).
  const doubleSlot = ok.querySelector('div.slot[data-slot="double"]');
  assert.ok(doubleSlot);
  assert.doesNotMatch(texts(doubleSlot).join('\n'), /exp\.|experimental/i);
  assert.equal(ok.querySelectorAll('.exp-badge').length, 0);
  assert.doesNotMatch(all, /exp\.|experimental/i);
  assert.match(all, /200 ms by default/);
  const set = assignKeyPair(original, original, 2, KEY, { double: B });
  const node = panel(doubleTapOf({ reference: original, target: set, layer: 2, index: KEY }));
  assert.match(texts(node).join('\n'), /Clear the double tap/);
  // Unavailable: static card, reason in the note and the accessible name.
  const off = panel(doubleTapOf({ reference: original, target: original, layer: 0, index: KEY }));
  const offTexts = texts(off).join('\n');
  assert.match(offTexts, /not available on this layer/);
  assert.doesNotMatch(offTexts, /Clear the double tap/);
  // No `doubleTap` prop: no slot.
  assert.doesNotMatch(texts(panel(null)).join('\n'), /Double tap/);
});

test('i18n: French slot name and reason', () => {
  setLocale('fr');
  try {
    const off = panel(doubleTapOf({ reference: original, target: original, layer: 0, index: KEY }));
    const all = texts(off).join('\n');
    assert.match(all, /Double appui/);
    assert.doesNotMatch(all, /exp\.|expérimental/i);
    assert.match(all, /indisponible sur cette couche/);
  } finally {
    setLocale('en');
  }
});

test('review follow-ups: tap-hold never cleared, shadow term bound, detailed-editor path, unknown wire', () => {
  const wrappedA = encodeDoubleTapWrapper(encodeKey({ usage: 4 }));
  // A read-only tap-hold in the second set (flavour 1: not the writable form) cannot be cleared by the model.
  const tapHold = withRecord(setKey(original, 2, KEY, wrappedA), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, flavour: 1 }))));
  assert.throws(() => assignKeyPair(tapHold, tapHold, 2, KEY, { double: null }), /Read-only/);
  // Second-set term above 1000 ms: refused by the plan.
  refusedWith(() => diffToWritePlan(original, withRecord(setKey(original, 2, KEY, wrappedA), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 5 }), 1001)))), /term 1001 ms/);
  // Detailed editor (raw main action): the double tap and its term are kept.
  const device = setKeyPair(original, 2, KEY, { wire: encodeDoubleTapWrapper(encodeKey({ usage: 4 }), 250), shadow: encodeDoubleTapWrapper(encodeKey({ usage: 5 }), 250) });
  const t = assignKeyPair(device, device, 2, KEY, { mainAction: encodeKey({ usage: 6 }) });
  assert.equal(hex(t, 2, KEY), '10 10 07 fa 00 01 06 00 07 00');
  assert.equal(assignKeyPair(device, device, 2, KEY, { mainAction: encodeKey({ usage: 4 }) }), device);
  // An unknown 0x10 wire is not re-wrapped: clear reason, nothing written.
  const unknown = withRecord(original, 2, KEY, fromHex('10 10 02 c8 00'));
  assert.throws(() => assignKeyPair(unknown, unknown, 2, KEY, { mainAction: encodeKey({ usage: 6 }) }), /can’t be edited here/);
});
