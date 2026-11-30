// Second slot set added by the keyboard (§9.2). Observed on firmware 0.3.41.0
// on 2026-11-30: after WRITE LAYER DATA `49 0d 04 01 00 00 00` on layer 0
// (toggle_layer 1), the read-back of layer 0 also held records 0x52-0x9B, all
// `07 00`, absent before. The post-write verification accepts exactly that
// addition; importing an older backup (without those records) treats them as
// equal on both sides.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, toHex } from '../src/protocol/bytes.js';
import { encodeKey, encodeToggleLayer, parseLayerStream, serializeRecords } from '../src/protocol/records.js';
import { Profile, adoptDeviceSecondSlots, compareProfiles, diffToWritePlan, secondSlotAdditions, setKey, verifyReadback } from '../src/model/profile.js';
import { Session } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { readEpisodes } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { setLocale, translate } from '../src/i18n/index.js';

setLocale('fr');

// Layers 0 and 1 stop at 0x51; layer 2 already holds 0x52-0x9B (all none).
const original = readEpisodes('lecture')[0].profile;
const SECOND = Array.from({ length: 0x9b - 0x52 + 1 }, (_, k) => 0x52 + k);

/** Copy of `profile` whose layer `layer` gets `extra` records appended (raw bytes each). */
function withAppended(profile, layer, extra) {
  const streams = profile.streams();
  const l = streams.layers.find((x) => x.index === layer);
  l.stream = concatBytes(l.stream, ...extra);
  return Profile.fromStreams(streams);
}
const noneSlots = (indices) => indices.map((k) => Uint8Array.of(k, 0x07, 0x00));

/** Copy of `profile` whose layer `layer` records are transformed by `f(records)`. */
function withLayer(profile, layer, f) {
  const streams = profile.streams();
  const l = streams.layers.find((x) => x.index === layer);
  l.stream = serializeRecords(f(parseLayerStream(l.stream)));
  return Profile.fromStreams(streams);
}

/** Accepted by the post-write verification the session runs (`verifyReadback`). */
function accepted(target, readback) {
  const v = verifyReadback(target, readback);
  if (v.differences.length) assert.deepEqual(v.addedSecondSlots, [], 'refused: nothing reported as tolerated');
  return v.differences.length === 0;
}

const target = setKey(original, 0, 0x49, encodeToggleLayer(1));

test('fixture: layers 0 and 1 stop at 0x51, layer 2 holds the second slot set', () => {
  assert.equal(original.layer(0).records.at(-1).index, 0x51);
  assert.equal(original.layer(1).records.at(-1).index, 0x51);
  assert.deepEqual(original.layer(2).records.filter((r) => r.index >= 0x52).map((r) => r.index), SECOND);
});

test('verification: the observed case (second slot set added, all none) is accepted', () => {
  const readback = withAppended(target, 0, noneSlots(SECOND));
  assert.ok(compareProfiles(target, readback).length > 0, 'strict comparison differs');
  const added = secondSlotAdditions(target, readback);
  assert.deepEqual(added.layers, [{ layer: 0, indices: SECOND }]);
  assert.deepEqual(compareProfiles(target, added.profile), []);
  // The read-back itself is untouched (it becomes the new reference, extras included).
  assert.equal(readback.layer(0).records.at(-1).index, 0x9b);
  assert.equal(accepted(target, readback), true);
  assert.deepEqual(verifyReadback(target, readback), { differences: [], addedSecondSlots: [{ layer: 0, indices: SECOND }] });
  // Identical read-back: nothing tolerated.
  assert.deepEqual(verifyReadback(target, target.clone()), { differences: [], addedSecondSlots: [] });
  // A partial addition within the range is accepted too.
  assert.equal(accepted(target, withAppended(target, 0, noneSlots([0x52, 0x53]))), true);
});

test('verification: an extra record outside 0x52-0x9B is refused', () => {
  assert.equal(accepted(target, withAppended(target, 0, noneSlots([...SECOND, 0x9c]))), false);
  // 0x9C alone: nothing tolerated.
  assert.equal(secondSlotAdditions(target, withAppended(target, 0, noneSlots([0x9c]))), null);
});

test('verification: an extra record in range but not none is refused', () => {
  const extra = [...noneSlots(SECOND.slice(0, -1)), concatBytes(0x9b, encodeKey({ usage: 0x04 }))];
  assert.equal(accepted(target, withAppended(target, 0, extra)), false);
  // Trans (`0e 00`) is not none either.
  assert.equal(accepted(target, withAppended(target, 0, [Uint8Array.of(0x52, 0x0e, 0x00)])), false);
});

test('verification: a target record changed or missing is refused, even with the addition', () => {
  const changed = setKey(target, 0, 0x10, encodeKey({ usage: 0x05 }));
  assert.equal(accepted(target, withAppended(changed, 0, noneSlots(SECOND))), false);
  // The written key not applied.
  assert.equal(accepted(target, withAppended(original, 0, noneSlots(SECOND))), false);
  // A target record missing from the read-back.
  const missing = withLayer(withAppended(target, 0, noneSlots(SECOND)), 0, (rs) => rs.filter((r) => r.index !== 0x20));
  assert.equal(accepted(target, missing), false);
  // A change in another layer.
  const other = setKey(withAppended(target, 0, noneSlots(SECOND)), 1, 0x10, encodeKey({ usage: 0x05 }));
  assert.equal(accepted(target, other), false);
});

test('verification: a reordered read-back is refused, even with the addition', () => {
  const swapped = withLayer(withAppended(target, 0, noneSlots(SECOND)), 0, (rs) => [rs[1], rs[0], ...rs.slice(2)]);
  assert.equal(accepted(target, swapped), false);
});

test('verification: a second slot the target already has (none) is not tolerated if it changes', () => {
  // Layer 2 already has 0x52-0x9B: they are compared strictly.
  const readback = withLayer(target, 2, (rs) => rs.filter((r) => r.index !== 0x60));
  assert.equal(accepted(target, readback), false);
  assert.equal(secondSlotAdditions(target, target), null);
});

/** Fake keyboard that, like firmware 0.3.41.0, adds the second slot set (plus `extra`) to a written layer. */
function addingKeyboard(extra = []) {
  return class extends FakeKeyboard {
    _write(f, reply, tgt, parse, accept) {
      const out = super._write(f, reply, tgt, parse, accept);
      if (parse === parseLayerStream && tgt && !tgt.records.some((r) => r.index >= 0x52)) {
        tgt.records = [...tgt.records, ...parseLayerStream(concatBytes(...noneSlots(SECOND), ...extra))];
      }
      return out;
    }
  };
}
const AddingKeyboard = addingKeyboard();

async function connected(Keyboard) {
  const fake = new Keyboard({ profile: original, seed: 3 });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  const log = [];
  session.onLog = (e) => e.kind === 'event' && log.push(e);
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  return { fake, session, log };
}

test('session: the keyboard adds the second slot set after the write → success, read-back is the new reference, info logged', async () => {
  const { session, log } = await connected(AddingKeyboard);
  const tgt = setKey(session.profile, 0, 0x49, encodeToggleLayer(1));
  const plan = diffToWritePlan(session.profile, tgt);
  assert.equal(plan.length, 1);
  assert.equal(toHex(plan[0].data), '00 49 0d 04 01 00 00 00');
  const report = await session.flash(plan, { target: tgt });
  assert.equal(report.ok, true, JSON.stringify(report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(report.verification.differences, []);
  assert.deepEqual(report.verification.addedSecondSlots, [{ layer: 0, indices: SECOND }]);
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  assert.equal(session.profile, report.profile);
  assert.equal(session.profile.layer(0).records.at(-1).index, 0x9b);
  const info = log.filter((e) => e.level === 'info').map((e) => String(e.message));
  assert.ok(info.some((m) => /couche 0 : le clavier a ajouté le second jeu d'emplacements, 74 enregistrement\(s\) \(0x52–0x9b/.test(m)), info.join('\n'));
  assert.match(translate('en', 'device.session.events.secondSlotsAdded', { layer: 0, count: 74, from: '0x52', to: '0x9b' }), /layer 0: the keyboard added the second slot set, 74 records \(0x52–0x9b, all none\)/);
  // Next edit: device and target both hold the extras, the plan is the edited key only.
  const next = setKey(session.profile.clone(), 0, 0x49, encodeKey({ usage: 0x04 }));
  const plan2 = diffToWritePlan(session.profile, next);
  assert.equal(plan2.length, 1);
  assert.equal(toHex(plan2[0].data), '00 49 01 04 04 00 07 00');
});

test('session: an addition beyond the observed case (0x9C, or a non-none slot) still locks writing', async () => {
  for (const extra of [[Uint8Array.of(0x9c, 0x07, 0x00)]]) {
    const { session, log } = await connected(addingKeyboard(extra));
    const tgt = setKey(session.profile, 0, 0x49, encodeToggleLayer(1));
    const report = await session.flash(diffToWritePlan(session.profile, tgt), { target: tgt });
    assert.equal(report.ok, false);
    assert.equal(report.verification.identical, false);
    assert.ok(report.verification.differences.length > 0);
    assert.deepEqual(report.verification.addedSecondSlots, []);
    assert.equal(session.canWrite(), false);
    assert.ok(log.some((e) => e.level === 'error' && /la relecture ne correspond pas au profil visé/.test(String(e.message))));
  }
  // Non-none in range: the keyboard writes a key into 0x9B instead of none.
  class NonNone extends FakeKeyboard {
    _write(f, reply, tgt, parse, accept) {
      const out = super._write(f, reply, tgt, parse, accept);
      if (parse === parseLayerStream && tgt && !tgt.records.some((r) => r.index >= 0x52)) {
        tgt.records = [...tgt.records, ...parseLayerStream(concatBytes(...noneSlots(SECOND.slice(0, -1)), concatBytes(0x9b, encodeKey({ usage: 0x04 }))))];
      }
      return out;
    }
  }
  const { session } = await connected(NonNone);
  const tgt = setKey(session.profile, 0, 0x49, encodeToggleLayer(1));
  const report = await session.flash(diffToWritePlan(session.profile, tgt), { target: tgt });
  assert.equal(report.ok, false);
  assert.equal(session.canWrite(), false);
});

test('session: without the addition nothing changes (plain fake keyboard)', async () => {
  const { session } = await connected(FakeKeyboard);
  const tgt = setKey(session.profile, 0, 0x49, encodeToggleLayer(1));
  const report = await session.flash(diffToWritePlan(session.profile, tgt), { target: tgt });
  assert.equal(report.ok, true);
  assert.deepEqual(report.verification.addedSecondSlots, []);
});

test('import of an older backup (no 0x52+) onto a device that now has them: equal, not written', () => {
  const device = withAppended(target, 0, noneSlots(SECOND)); // after the toggle write
  const oldBackup = original.clone(); // made before: layer 0 stops at 0x51, key 0x49 as before
  // Raw, the record sets differ and the plan is refused.
  assert.throws(() => diffToWritePlan(device, oldBackup), /different set of records/);
  const imported = adoptDeviceSecondSlots(device, oldBackup);
  assert.deepEqual(imported.layer(0).records.filter((r) => r.index >= 0x52).map((r) => r.index), SECOND);
  // Only the key 0x49 differs; the plan writes it alone, never the second slots.
  const diffs = compareProfiles(device, imported);
  assert.deepEqual(diffs.map((d) => [d.area, d.index, d.record]), [['layer', 0, 0x49]]);
  const plan = diffToWritePlan(device, imported);
  assert.equal(plan.length, 1);
  assert.equal(toHex(plan[0].data), toHex(concatBytes(0, original.layer(0).records.find((r) => r.index === 0x49).raw)));
  // The same backup imported unchanged: no difference at all.
  assert.deepEqual(compareProfiles(device, adoptDeviceSecondSlots(device, device.clone())), []);
  // Nothing to adopt: the imported profile itself.
  assert.equal(adoptDeviceSecondSlots(original, oldBackup), oldBackup);
});

test('import: a device second slot that is not none is not adopted (refusal kept)', () => {
  const device = withAppended(target, 0, [...noneSlots(SECOND.slice(0, -1)), concatBytes(0x9b, encodeKey({ usage: 0x04 }))]);
  const imported = adoptDeviceSecondSlots(device, original);
  assert.equal(imported, original);
  assert.throws(() => diffToWritePlan(device, imported), /different set of records/);
});

test('import: a backup with records the device lacks is left as imported (refusal kept)', () => {
  // The backup has the second slot set on layer 0, the device does not.
  const backup = withAppended(original, 0, noneSlots(SECOND));
  assert.equal(adoptDeviceSecondSlots(original, backup), backup);
  assert.throws(() => diffToWritePlan(original, backup), /different set of records/);
});
