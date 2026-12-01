// Per-key delay (tapping term), 200 ms by default.
// NayaCore always writes one global term (default 200) in every term field:
// the hold-tap term (bare or inside a 0x10 wrapper), the wire wrapper term and
// the second-set wrapper term. naya-create-web writes one term per key, in
// 100..1000 ms, the same in every field of the key; the firmware honours a
// per-key value (verified on the keyboard on 2026-12-01), so no value is
// marked experimental.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, fromHex, toHex } from '../src/protocol/bytes.js';
import {
  TAPPING_TERM_MAX,
  TAPPING_TERM_MIN,
  decodeAction,
  encodeDoubleTapWrapper,
  encodeHoldTap,
  encodeKey,
  encodeModTap,
  holdTapTermOf,
  isExperimentalTerm,
  isWritableTerm,
  parseLayerStream,
  withTappingTerm,
  writableKeyActionProblems,
  writableSecondSlotActionProblems,
} from '../src/protocol/records.js';
import { PlanError, compareProfiles, diffToWritePlan, doubleTapPairProblems } from '../src/model/profile.js';
import { applyTile, assignKeyPair, assignKeyPicker, keyDelayOf, mainActionOf, pickerCatalog, pickerFromAction } from '../src/ui/action-picker-model.js';
import { keyPickerView } from '../src/ui/action-picker-view.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { EditHistory, commitEdit, stepLabel } from '../src/ui/edit-history.js';
import { changeGroupsView } from '../src/ui/views.js';
import { editorStateFromAction } from '../src/ui/editor-model.js';
import { readEpisodes } from './helpers/fixtures.js';
import { installFakeDom } from './helpers/fake-dom.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';

setLocale('en');
installFakeDom();

const original = readEpisodes('lecture')[0].profile; // layer 2 holds 0x52-0x9B; key 7 of layer 0 = MO(2) / Enter, 200 ms
const layerIndices = original.layerIndices;
const ctx = (layer) => ({ layer, layerIndices });
const KEY = 0x10; // a plain key of layer 2
const SECOND = 0x52 + KEY;
const HOLD_KEY = 7; // layer 0: hold-tap MO(2) / Enter
const catalog = pickerCatalog({ layerIndices });
const tile = (id) => catalog.tiles.find((t) => t.id === id);
const rec = (profile, layer, index) => profile.layer(layer).records.find((r) => r.index === index);
const hex = (profile, layer, index) => toHex(rec(profile, layer, index).raw);
const B = { supported: true, tap: { type: 'usage', page: 7, usage: 0x05 }, mods: [], hold: null };
const refusedWith = (fn, pattern) => assert.throws(fn, (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'en')));

/** Layer `layer` of `profile` with record `index` replaced by `raw`. */
function withRecord(profile, layer, index, raw) {
  const next = profile.clone();
  const l = next.layer(layer);
  l.records = l.records.map((r) => (r.index === index ? parseLayerStream(raw)[0] : r));
  return next;
}

/** Key KEY of layer 2 with a double tap (B) at `term` ms on both records. */
const withDoubleTap = (term = 200) =>
  withRecord(
    withRecord(original, 2, KEY, concatBytes(KEY, encodeDoubleTapWrapper(encodeKey({ usage: 0x04 }), term))),
    2,
    SECOND,
    concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 0x05 }), term)),
  );

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

test('encoding: hold-tap, mod-tap and wrapper with other terms', () => {
  assert.equal(toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 250 })), '03 15 05 01 00 fa 00 02 00 00 00 00 00 00 00 28 00 07 00 00 00 00 00');
  assert.equal(toHex(encodeModTap({ modifier: 0xe1, tap: { usage: 0x04 }, termMs: 400 })), '03 15 01 01 00 90 01 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00');
  assert.equal(toHex(encodeDoubleTapWrapper(encodeKey({ usage: 0x35 }), 120)), '10 07 78 00 01 35 00 07 00');
  // Wrapper with an inner hold-tap: the same term in both places.
  const wrapped = encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 0x04 }, termMs: 1000 }), 1000);
  assert.equal(toHex(wrapped), '10 18 e8 03 03 05 01 00 e8 03 01 00 00 00 00 00 00 00 04 00 07 00 00 00 00 00');
  assert.equal(holdTapTermOf(wrapped), 1000);
  assert.equal(decodeAction(wrapped).params.termMs, 1000);
  assert.equal(decodeAction(wrapped).params.inner.params.termMs, 1000);
});

test('withTappingTerm: every term field of an action, only the term bytes', () => {
  const ht = encodeHoldTap({ layer: 2, tap: { usage: 0x28 } });
  assert.equal(toHex(withTappingTerm(ht, 300)), toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 300 })));
  const mt = encodeModTap({ modifier: 0xe4, tap: { usage: 0x04 } });
  assert.equal(toHex(withTappingTerm(mt, 150)), toHex(encodeModTap({ modifier: 0xe4, tap: { usage: 0x04 }, termMs: 150 })));
  // Wrapper around a hold-tap: wrapper and inner term.
  assert.equal(toHex(withTappingTerm(encodeDoubleTapWrapper(ht), 400)), toHex(encodeDoubleTapWrapper(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 400 }), 400)));
  // Wrapper around a key: wrapper term only.
  assert.equal(toHex(withTappingTerm(encodeDoubleTapWrapper(encodeKey({ usage: 4 })), 400)), '10 07 90 01 01 04 00 07 00');
  // Other actions: unchanged.
  assert.equal(toHex(withTappingTerm(encodeKey({ usage: 4 }), 400)), '01 04 04 00 07 00');
  assert.equal(holdTapTermOf(encodeKey({ usage: 4 })), null);
  assert.equal(holdTapTermOf(ht), 200);
  // Range and non-default helpers.
  assert.deepEqual([TAPPING_TERM_MIN, TAPPING_TERM_MAX], [100, 1000]);
  for (const ms of [100, 200, 1000]) assert.equal(isWritableTerm(ms), true, String(ms));
  for (const ms of [0, 99, 1001, 250.5, Number.NaN, '200']) assert.equal(isWritableTerm(ms), false, String(ms));
  assert.equal(isExperimentalTerm(200), false);
  assert.equal(isExperimentalTerm(250), true);
});

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

test('gate: hold-tap term 100..1000 accepted, flavour still exactly 0', () => {
  const problems = (a, layer = 0) => writableKeyActionProblems(a, ctx(layer)).map(String);
  for (const termMs of [100, 200, 250, 1000]) {
    assert.deepEqual(problems(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs })), [], String(termMs));
    assert.deepEqual(problems(encodeModTap({ modifier: 0xe0, tap: { usage: 0x04 }, termMs })), [], String(termMs));
  }
  const term = (ms) => encodeHoldTap({ layer: 2, tap: { usage: 0x28 } }).map((x, i) => (i === 5 ? ms & 0xff : i === 6 ? ms >> 8 : x));
  for (const ms of [0, 99, 1001]) assert.match(problems(term(ms)).join(' | '), new RegExp(`delay \\(tapping term\\) ${ms} ms outside 100\\.\\.1000 ms`), String(ms));
  assert.match(problems(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 250, flavour: 1 })).join(' | '), /flavour 1 never observed/);
  assert.match(problems(encodeModTap({ modifier: 0xe0, tap: { usage: 0x04 }, termMs: 250, flavour: 2 })).join(' | '), /flavour 2 never observed/);
});

test('gate: wrapper term 100..1000 on both records, equal to an inner hold-tap term', () => {
  const wire = (a) => writableKeyActionProblems(a, ctx(2)).map(String).join(' | ');
  const second = (a) => writableSecondSlotActionProblems(a, ctx(2)).map(String).join(' | ');
  for (const ms of [100, 400, 1000]) {
    assert.equal(wire(encodeDoubleTapWrapper(encodeKey({ usage: 4 }), ms)), '', String(ms));
    assert.equal(second(encodeDoubleTapWrapper(encodeKey({ usage: 5 }), ms)), '', String(ms));
  }
  for (const ms of [99, 1001]) {
    assert.match(wire(encodeDoubleTapWrapper(encodeKey({ usage: 4 }), ms)), new RegExp(`term ${ms} ms outside 100\\.\\.1000`));
    assert.match(second(encodeDoubleTapWrapper(encodeKey({ usage: 5 }), ms)), new RegExp(`term ${ms} ms outside 100\\.\\.1000`));
  }
  assert.match(wire(fromHex('10 07 00 00 01 04 00 07 00')), /term 0 ms/);
  // Hold-tap inside the wrapper: same term, else refused.
  assert.equal(wire(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, termMs: 250 }), 250)), '');
  assert.match(wire(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, termMs: 250 }), 300)), /wrapper delay 300 ms differs from the hold delay 250 ms/);
  assert.match(wire(encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, termMs: 250, flavour: 1 }), 250)), /flavour 1/);
});

test('plan: a wrapped pair must use one term (wire, second set, inner hold-tap)', () => {
  // Wire 250, second set 300.
  const mismatched = withRecord(withDoubleTap(250), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 5 }), 300)));
  assert.match(doubleTapPairProblems(mismatched.layer(2).records, KEY).map(String).join(), /different delays in its records \(250 \/ 300 ms\)/);
  refusedWith(() => diffToWritePlan(original, mismatched), /key 0x10: different delays in its records \(250 \/ 300 ms\)/);
  // Equal terms other than 200: accepted.
  assert.equal(diffToWritePlan(original, withDoubleTap(400)).length, 1);
  // Inner hold-tap 250 in a wire wrapped at 250, second set 200.
  const held = withRecord(
    withDoubleTap(200),
    2,
    KEY,
    concatBytes(KEY, encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, termMs: 250 }), 250)),
  );
  refusedWith(() => diffToWritePlan(original, held), /different delays in its records \(250 \/ 250 \/ 200 ms\)/);
  // A mismatched pair read from the keyboard and left untouched never blocks a write elsewhere.
  const other = assignKeyPair(mismatched, mismatched, 0, 5, { mainAction: encodeKey({ usage: 0x06 }) });
  assert.equal(diffToWritePlan(mismatched, other).length, 1);
});

// ---------------------------------------------------------------------------
// Picker model: delay of a key, change, undo
// ---------------------------------------------------------------------------

test('keyDelayOf: only for a key with a hold and/or a double tap', () => {
  const plain = keyDelayOf({ reference: original, target: original, layer: 2, index: KEY });
  assert.equal(plain.available, false);
  assert.equal(plain.value, null);
  assert.match(plain.reason, /hold or a double tap/);
  const held = keyDelayOf({ reference: original, target: original, layer: 0, index: HOLD_KEY });
  assert.deepEqual(
    { available: held.available, value: held.value, readValue: held.readValue, hold: held.hold, double: held.double, consistent: held.consistent, editable: held.editable, experimental: held.experimental },
    { available: true, value: 200, readValue: 200, hold: true, double: false, consistent: true, editable: true, experimental: undefined },
  );
  const dt = keyDelayOf({ reference: original, target: withDoubleTap(), layer: 2, index: KEY });
  assert.equal(dt.double, true);
  assert.equal(dt.hold, false);
  assert.equal(dt.value, 200);
  assert.equal(dt.readValue, null);
  // Delay on a key without hold or double tap: nothing changes.
  assert.equal(assignKeyPair(original, original, 2, KEY, { delay: 300 }), original);
});

test('delay: a hold key gets the new term; back to 200 = the read record (nothing to write)', () => {
  const t = assignKeyPair(original, original, 0, HOLD_KEY, { delay: 250 });
  assert.equal(hex(t, 0, HOLD_KEY), '07 03 15 05 01 00 fa 00 02 00 00 00 00 00 00 00 28 00 07 00 00 00 00 00');
  const plan = diffToWritePlan(original, t);
  assert.equal(plan.length, 1);
  assert.equal(toHex(plan[0].data), `00 ${hex(t, 0, HOLD_KEY)}`);
  const d = keyDelayOf({ reference: original, target: t, layer: 0, index: HOLD_KEY });
  assert.equal(d.value, 250);
  assert.equal(d.readValue, 200);
  assert.equal(d.experimental, undefined);
  // The picker still recognises the hold-tap (not « unsupported »).
  assert.equal(pickerFromAction(rec(t, 0, HOLD_KEY).raw.slice(1), ctx(0)).supported, true);
  // Changing the tap keeps the key's delay.
  const tapped = assignKeyPicker(original, t, 0, HOLD_KEY, applyTile(pickerFromAction(rec(t, 0, HOLD_KEY).raw.slice(1), ctx(0)), tile('u-7-2c'), 'tap', ctx(0)));
  assert.equal(holdTapTermOf(rec(tapped, 0, HOLD_KEY).raw.slice(1)), 250);
  // Back to 200: the read record itself.
  const back = assignKeyPair(original, t, 0, HOLD_KEY, { delay: 200 });
  assert.deepEqual(compareProfiles(original, back), []);
  assert.deepEqual(diffToWritePlan(original, back), []);
});

test('delay: a double-tap key gets it on the wire, the second set and an inner hold', () => {
  const device = withDoubleTap(200);
  const t = assignKeyPair(device, device, 2, KEY, { delay: 400 });
  assert.equal(hex(t, 2, KEY), '10 10 07 90 01 01 04 00 07 00');
  assert.equal(hex(t, 2, SECOND), '62 10 07 90 01 01 05 00 07 00');
  assert.equal(toHex(diffToWritePlan(device, t)[0].data), '02 10 10 07 90 01 01 04 00 07 00 62 10 07 90 01 01 05 00 07 00');
  // A hold added afterwards takes the key's term (400), inside the wrapper too.
  const p = pickerFromAction(encodeKey({ usage: 0x04 }), ctx(2));
  const held = assignKeyPicker(device, t, 2, KEY, applyTile(p, tile('l-1'), 'hold', ctx(2)));
  const wire = rec(held, 2, KEY).raw.slice(1);
  assert.equal(holdTapTermOf(wire), 400);
  assert.equal(toHex(wire.subarray(0, 4)), '10 18 90 01');
  assert.equal(diffToWritePlan(device, held).length, 1);
  // Then a new delay: all three term fields.
  const t2 = assignKeyPair(device, held, 2, KEY, { delay: 120 });
  const d = keyDelayOf({ reference: device, target: t2, layer: 2, index: KEY });
  assert.deepEqual(d.terms, { wire: 120, hold: 120, shadow: 120 });
  assert.equal(d.consistent, true);
  // A new double tap on a plain key: 200; on a hold key, the hold's term.
  const fresh = assignKeyPair(original, original, 2, KEY, { double: B });
  assert.equal(hex(fresh, 2, SECOND), '62 10 07 c8 00 01 05 00 07 00');
  const heldPlain = assignKeyPicker(original, original, 2, KEY, applyTile(p, tile('l-1'), 'hold', ctx(2)));
  assert.equal(holdTapTermOf(rec(heldPlain, 2, KEY).raw.slice(1)), 200);
  const slow = assignKeyPair(original, heldPlain, 2, KEY, { delay: 300 });
  const both = assignKeyPair(original, slow, 2, KEY, { double: B });
  assert.deepEqual(keyDelayOf({ reference: original, target: both, layer: 2, index: KEY }).terms, { wire: 300, hold: 300, shadow: 300 });
  assert.equal(diffToWritePlan(original, both).length, 1);
});

test('delay: out-of-range values refused with a readable reason; mismatched read terms shown and aligned', () => {
  for (const ms of [99, 1001, 0, 250.5, Number.NaN]) {
    assert.throws(() => assignKeyPair(original, original, 0, HOLD_KEY, { delay: ms }), (e) => e instanceof RangeError && /Delay: .* between 100 and 1000 ms/.test(errorMessage(e, 'en')), String(ms));
  }
  assert.throws(() => assignKeyPair(original, original, 0, HOLD_KEY, { delay: 1001 }), (e) => /Délai : 1001 ms/.test(errorMessage(e, 'fr')));
  // The wording names the problem: range, whole number, or no number at all (never « NaN ms »).
  const reason = (ms) => {
    try {
      assignKeyPair(original, original, 0, HOLD_KEY, { delay: ms });
    } catch (e) {
      return errorMessage(e, 'en');
    }
    return null;
  };
  assert.match(reason(1001), /1001 ms is outside the allowed range/);
  assert.doesNotMatch(reason(1001), /whole number/);
  assert.match(reason(250.5), /250\.5 ms is not a whole number/);
  assert.doesNotMatch(reason(Number.NaN), /NaN/);
  const mismatched = withRecord(withDoubleTap(250), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 5 }), 300)));
  const d = keyDelayOf({ reference: mismatched, target: mismatched, layer: 2, index: KEY });
  assert.equal(d.consistent, false);
  assert.equal(d.value, 250); // the wire's
  assert.deepEqual(d.terms, { wire: 250, hold: null, shadow: 300 });
  const aligned = assignKeyPair(mismatched, mismatched, 2, KEY, { delay: 250 });
  assert.equal(hex(aligned, 2, SECOND), '62 10 07 fa 00 01 05 00 07 00');
  assert.equal(keyDelayOf({ reference: mismatched, target: aligned, layer: 2, index: KEY }).consistent, true);
  assert.equal(diffToWritePlan(mismatched, aligned).length, 1);
  // Read-only double tap (tap-hold outside the writable form: flavour 1): the delay can't be changed here.
  const tapHold = withRecord(withDoubleTap(200), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, flavour: 1 }))));
  const ro = keyDelayOf({ reference: tapHold, target: tapHold, layer: 2, index: KEY });
  assert.equal(ro.available, true);
  assert.equal(ro.editable, false);
  assert.match(ro.reason, /read-only/);
  // Hold-tap with another flavour: shown, not editable.
  const flav = withRecord(original, 0, HOLD_KEY, concatBytes(HOLD_KEY, encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, flavour: 1 })));
  assert.equal(keyDelayOf({ reference: flav, target: flav, layer: 0, index: HOLD_KEY }).editable, false);
  assert.equal(editorStateFromAction(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 250 }), ctx(0)).supported, true);
  // A hold-tap read at 1500 ms (unwritable): the key is read-only, its delay is not.
  const far = withRecord(original, 0, HOLD_KEY, concatBytes(HOLD_KEY, encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 1500 })));
  const farDelay = keyDelayOf({ reference: far, target: far, layer: 0, index: HOLD_KEY });
  assert.deepEqual([farDelay.editable, farDelay.outOfRange], [true, true]);
  assert.equal(pickerFromAction(rec(far, 0, HOLD_KEY).raw.slice(1), ctx(0)).supported, false);
  const fixed = assignKeyPair(far, far, 0, HOLD_KEY, { delay: 300 });
  assert.equal(holdTapTermOf(rec(fixed, 0, HOLD_KEY).raw.slice(1)), 300);
  assert.equal(pickerFromAction(rec(fixed, 0, HOLD_KEY).raw.slice(1), ctx(0)).supported, true);
  assert.equal(diffToWritePlan(far, fixed).length, 1);
  // Same with a double tap whose key holds a hold-tap, all at 1500 ms: every field re-termed.
  const farDt = withRecord(
    withRecord(original, 2, KEY, concatBytes(KEY, encodeDoubleTapWrapper(encodeHoldTap({ layer: 1, tap: { usage: 4 }, termMs: 1500 }), 1500))),
    2,
    SECOND,
    concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 5 }), 1500)),
  );
  assert.equal(keyDelayOf({ reference: farDt, target: farDt, layer: 2, index: KEY }).editable, true);
  const fixedDt = assignKeyPair(farDt, farDt, 2, KEY, { delay: 300 });
  assert.deepEqual(keyDelayOf({ reference: farDt, target: fixedDt, layer: 2, index: KEY }).terms, { wire: 300, hold: 300, shadow: 300 });
  assert.equal(diffToWritePlan(farDt, fixedDt).length, 1);
  // Other content still blocks (flavour 1 at 1500 ms): not editable.
  const farFlav = withRecord(original, 0, HOLD_KEY, concatBytes(HOLD_KEY, encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 1500, flavour: 1 })));
  assert.equal(keyDelayOf({ reference: farFlav, target: farFlav, layer: 0, index: HOLD_KEY }).editable, false);
  // Or replaced by a plain key, then a new hold gets 200, not 1500.
  const plainKey = assignKeyPair(far, far, 0, HOLD_KEY, { mainAction: encodeKey({ usage: 0x28 }) });
  const reheld = assignKeyPicker(far, plainKey, 0, HOLD_KEY, applyTile(pickerFromAction(encodeKey({ usage: 0x28 }), ctx(0)), tile('l-2'), 'hold', ctx(0)));
  assert.equal(holdTapTermOf(rec(reheld, 0, HOLD_KEY).raw.slice(1)), 200);
  assert.equal(diffToWritePlan(far, reheld).length, 1);
  // Within range, the read term comes back (clear the hold, add it again: nothing to write).
  const at300 = withRecord(original, 0, HOLD_KEY, concatBytes(HOLD_KEY, encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 300 })));
  const cleared = assignKeyPair(at300, at300, 0, HOLD_KEY, { mainAction: encodeKey({ usage: 0x28 }) });
  const again = assignKeyPicker(at300, cleared, 0, HOLD_KEY, applyTile(pickerFromAction(encodeKey({ usage: 0x28 }), ctx(0)), tile('l-2'), 'hold', ctx(0)));
  assert.deepEqual(diffToWritePlan(at300, again), []);
});

test('delay: one undoable edit through the history (commitEdit), label from the change list', () => {
  const history = new EditHistory();
  const t = assignKeyPair(original, original, 0, HOLD_KEY, { delay: 300 });
  assert.equal(commitEdit(history, original, t, null), true);
  assert.equal(history.size, 1);
  assert.match(stepLabel(original, t), /delay 200 → 300 ms/);
  assert.doesNotMatch(stepLabel(original, t), /exp\.|experimental/i);
  const undone = history.undo();
  assert.equal(undone.target, original);
  assert.equal(history.redo().target, t);
  // Same value again: nothing recorded.
  assert.equal(commitEdit(history, t, assignKeyPair(original, t, 0, HOLD_KEY, { delay: 300 }), null), false);
});

// ---------------------------------------------------------------------------
// Change summary
// ---------------------------------------------------------------------------

test('change summary: one plain delay line, never marked experimental', () => {
  const sum = (ref, tgt) => changeSummary(compareProfiles(ref, tgt), { reference: ref, target: tgt });
  const t = assignKeyPair(original, original, 0, HOLD_KEY, { delay: 250 });
  assert.deepEqual(sum(original, t), [sum(original, t)[0]]);
  assert.match(sum(original, t)[0], /^Layer 0, .*: delay 200 → 250 ms$/);
  // Double-tap key: both records on one line, counted twice.
  const device = withDoubleTap(200);
  const dt = assignKeyPair(device, device, 2, KEY, { delay: 400 });
  const groups = changeGroups(compareProfiles(device, dt), { reference: device, target: dt });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].lines.length, 1);
  assert.match(groups[0].lines[0], /: delay 200 → 400 ms$/);
  assert.doesNotMatch(texts(changeGroupsView(groups)).join('\n'), /exp\.|experimental/i);
  // Back to 200 from a keyboard at 250: same plain line.
  const slow = withDoubleTap(250);
  const normal = assignKeyPair(slow, slow, 2, KEY, { delay: 200 });
  const lines = sum(slow, normal);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /: delay 250 → 200 ms$/);
  assert.doesNotMatch(lines[0], /experimental/);
  // Delay and tap changed together: the tap line plus the delay line, counts add up.
  const both = assignKeyPicker(device, dt, 2, KEY, applyTile(pickerFromAction(encodeKey({ usage: 4 }), ctx(2)), tile('u-7-6'), 'tap', ctx(2)));
  const g = changeGroups(compareProfiles(device, both), { reference: device, target: both });
  assert.equal(g[0].count, 2);
  assert.equal(g[0].lines.length, 2);
  assert.ok(g[0].lines.some((l) => /delay 200 → 400 ms/.test(l)));
  assert.ok(g[0].lines.some((l) => /: A → C$/.test(l)));
  // A new double tap on a plain key (200 ms): no delay line.
  const fresh = assignKeyPair(original, original, 2, KEY, { double: B });
  assert.equal(sum(original, fresh).some((l) => /delay/.test(l)), false);
  // French.
  setLocale('fr');
  try {
    assert.match(sum(original, t)[0], /^Couche 0, .* : délai 200 → 250 ms$/);
    const frGroups = changeGroups(compareProfiles(device, dt), { reference: device, target: dt });
    assert.match(frGroups[0].lines[0], / : délai 200 → 400 ms$/);
    assert.doesNotMatch(texts(changeGroupsView(frGroups)).join('\n'), /exp\.|expérimental/i);
  } finally {
    setLocale('en');
  }
});

test('change summary: new term fields at a reused non-200 term get a plain « delay 300 ms » line', () => {
  const sum = (ref, tgt) => changeSummary(compareProfiles(ref, tgt), { reference: ref, target: tgt });
  // Read: hold-tap at 300 ms on a key whose layer has the second set. A double tap added: new wrappers at 300.
  const held = withRecord(original, 2, KEY, concatBytes(KEY, encodeHoldTap({ layer: 1, tap: { usage: 4 }, termMs: 300 })));
  const dt = assignKeyPair(held, held, 2, KEY, { double: B });
  assert.deepEqual(keyDelayOf({ reference: held, target: dt, layer: 2, index: KEY }).terms, { wire: 300, hold: 300, shadow: 300 });
  const lines = sum(held, dt);
  assert.ok(lines.some((l) => /^Layer 2, .*: delay 300 ms$/.test(l)), lines.join('\n'));
  assert.ok(lines.every((l) => !/exp\.|experimental/i.test(l)), lines.join('\n'));
  assert.ok(lines.some((l) => /double tap/.test(l)), lines.join('\n'));
  const groups = changeGroups(compareProfiles(held, dt), { reference: held, target: dt });
  assert.equal(groups[0].count, compareProfiles(held, dt).length);
  assert.ok(groups[0].lines.some((l) => /: delay 300 ms$/.test(l)));
  // Read: double tap at 300 ms. Cleared, then a hold added: the hold reuses 300 (a new term field).
  const device = withDoubleTap(300);
  const cleared = assignKeyPair(device, device, 2, KEY, { double: null });
  const p = pickerFromAction(encodeKey({ usage: 0x04 }), ctx(2));
  const reheld = assignKeyPicker(device, cleared, 2, KEY, applyTile(p, tile('l-1'), 'hold', ctx(2)));
  assert.equal(holdTapTermOf(rec(reheld, 2, KEY).raw.slice(1)), 300);
  assert.ok(sum(device, reheld).some((l) => /: delay 300 ms$/.test(l)), sum(device, reheld).join('\n'));
  // Cleared then added again: the read records, nothing to write, nothing listed.
  const again = assignKeyPair(device, cleared, 2, KEY, { double: B });
  assert.deepEqual(compareProfiles(device, again), []);
  // French.
  setLocale('fr');
  try {
    assert.ok(sum(held, dt).some((l) => /^Couche 2, .* : délai 300 ms$/.test(l)));
    assert.ok(sum(held, dt).every((l) => !/exp\.|expérimental/i.test(l)));
  } finally {
    setLocale('en');
  }
});

test('change summary: aligning mismatched read terms is a delay change, not « double tap: B → B »', () => {
  const mismatched = withRecord(withDoubleTap(250), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 5 }), 300)));
  const aligned = assignKeyPair(mismatched, mismatched, 2, KEY, { delay: 250 });
  const lines = changeSummary(compareProfiles(mismatched, aligned), { reference: mismatched, target: aligned });
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /: delay 300 → 250 ms$/);
  assert.doesNotMatch(lines[0], /double tap/);
  // Both fields changed from different read values: « 250/300 ».
  const slower = assignKeyPair(mismatched, mismatched, 2, KEY, { delay: 400 });
  const g = changeGroups(compareProfiles(mismatched, slower), { reference: mismatched, target: slower });
  assert.deepEqual(g[0].lines.length, 1);
  assert.match(g[0].lines[0], /: delay 250\/300 → 400 ms$/);
  assert.equal(g[0].count, 2);
});

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

/** Texts of a node: text, aria-label, title. */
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

function byId(node, id) {
  if (!node || node.tagName === '#text') return null;
  if (node.getAttribute?.('id') === id) return node;
  for (const c of node.children ?? []) {
    const f = byId(c, id);
    if (f) return f;
  }
  return null;
}

const panel = (target, layer, index, extra = {}) => {
  const noop = () => {};
  const action = rec(target, layer, index).raw.slice(1);
  return keyPickerView({
    picker: pickerFromAction(mainActionOf(action), ctx(layer)),
    activeSlot: 'tap',
    layer,
    currentLabel: '',
    modified: false,
    locked: false,
    debug: false,
    onSelectSlot: noop,
    onClearSlot: noop,
    onToggleModifier: noop,
    onSpecial: noop,
    onRevert: noop,
    delay: keyDelayOf({ reference: original, target, layer, index }),
    onDelay: noop,
    ...extra,
  });
};

test('view: delay field, presets, read value; no experimental marking at any value', () => {
  const calls = [];
  const at200 = panel(original, 0, HOLD_KEY, { onDelay: (ms) => calls.push(ms) });
  const input = byId(at200, 'kp-delay');
  assert.ok(input);
  assert.equal(input.value, '200');
  assert.equal(input.getAttribute('min'), '100');
  assert.equal(input.getAttribute('max'), '1000');
  assert.equal(input.getAttribute('step'), '10');
  const all200 = texts(at200).join('\n');
  assert.match(all200, /Delay \(ms\)/);
  assert.match(all200, /how long the key must stay pressed/);
  assert.doesNotMatch(all200, /exp\.|experimental/i);
  for (const ms of [150, 200, 250, 300]) assert.ok(byId(at200, `kp-delay-${ms}`), String(ms));
  assert.equal(byId(at200, 'kp-delay-200').getAttribute('aria-pressed'), 'true');
  // Read value 200 is already a preset: no second « 200 » button.
  assert.equal(byId(at200, 'kp-delay-read'), null);
  // Presets and the field commit through onDelay (on « change », not while typing).
  byId(at200, 'kp-delay-250').listeners.find(([type]) => type === 'click')[1]();
  input.listeners.find(([type]) => type === 'change')[1]({ target: { value: '400' } });
  assert.deepEqual(calls, [250, 400]);
  // Empty or non-numeric entry: back to the current value, nothing committed.
  for (const value of ['', 'abc']) {
    const field = { value };
    input.listeners.find(([type]) => type === 'change')[1]({ target: field });
    assert.equal(field.value, '200');
  }
  assert.deepEqual(calls, [250, 400]);
  assert.equal(input.listeners.some(([type]) => type === 'input'), false);
  // 250 and 1000: no badge, no experimental wording, no tooltip about it.
  for (const ms of [250, 1000]) {
    const node = panel(assignKeyPair(original, original, 0, HOLD_KEY, { delay: ms }), 0, HOLD_KEY);
    assert.doesNotMatch(texts(node).join('\n'), /exp\.|experimental|not been verified/i);
    assert.equal(byId(node, 'kp-delay').value, String(ms));
  }
  // Double tap: its own hint.
  const dt = panel(withDoubleTap(), 2, KEY);
  assert.match(texts(dt).join('\n'), /how long to wait for a second press; a single tap is sent after this delay/);
  // Neither hold nor double tap: no control.
  assert.equal(byId(panel(original, 2, KEY), 'kp-delay'), null);
  // Locked (operation in progress): disabled.
  assert.equal(byId(panel(original, 0, HOLD_KEY, { locked: true }), 'kp-delay').disabled, true);
  // Debug mode: the term fields, and a mismatch explained.
  const mismatched = withRecord(withDoubleTap(250), 2, SECOND, concatBytes(SECOND, encodeDoubleTapWrapper(encodeKey({ usage: 5 }), 300)));
  const dbg = texts(panel(mismatched, 2, KEY, { debug: true, delay: keyDelayOf({ reference: mismatched, target: mismatched, layer: 2, index: KEY }) })).join('\n');
  assert.match(dbg, /Delays read differ: key 250 ms, hold — ms, double tap 300 ms/);
  assert.match(dbg, /Term fields: key wrapper 250 ms/);
});

test('view: « Read » preset only for a writable value that is not a fixed preset; hint for an out-of-range term', () => {
  const heldAt = (ms) => withRecord(original, 0, HOLD_KEY, concatBytes(HOLD_KEY, encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: ms })));
  const view = (device, target = device) => panel(target, 0, HOLD_KEY, { delay: keyDelayOf({ reference: device, target, layer: 0, index: HOLD_KEY }) });
  const at350 = view(heldAt(350));
  assert.equal(byId(at350, 'kp-delay-read').children.map((c) => c.text).join(''), 'Read: 350 ms');
  assert.equal(byId(at350, 'kp-delay-read').getAttribute('aria-pressed'), 'true');
  assert.equal(byId(view(heldAt(250)), 'kp-delay-read'), null);
  assert.equal(byId(view(heldAt(250)), 'kp-delay-250').getAttribute('aria-pressed'), 'true');
  const far = view(heldAt(1500));
  assert.equal(byId(far, 'kp-delay-read'), null);
  assert.ok(!byId(far, 'kp-delay').disabled);
  assert.match(texts(far).join('\n'), /This key’s delay \(1500 ms\) is outside the allowed range: choose a delay between 100 and 1000 ms before editing the key/);
  assert.doesNotMatch(texts(view(heldAt(350))).join('\n'), /outside the allowed range/);
  setLocale('fr');
  try {
    assert.match(texts(view(heldAt(1500))).join('\n'), /Le délai de cette touche \(1500 ms\) est hors de la plage autorisée : choisissez un délai entre 100 et 1000 ms avant de modifier la touche/);
  } finally {
    setLocale('en');
  }
});

test('view: French label, no experimental marking on the delay; no « exp. » badge style left', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  // The tap-hold, the last feature marked « exp. », was verified on 2026-12-01: no badge style left.
  assert.doesNotMatch(css, /\.exp-badge/);
  setLocale('fr');
  try {
    const node = panel(assignKeyPair(original, original, 0, HOLD_KEY, { delay: 250 }), 0, HOLD_KEY);
    const all = texts(node).join('\n');
    assert.match(all, /Délai \(ms\)/);
    assert.doesNotMatch(all, /exp\.|expérimental|n’est pas vérifié/i);
  } finally {
    setLocale('en');
  }
});
