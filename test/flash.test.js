// 5. Acks, 6. End to end with the fake keyboard, and replay of the captured flashes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { encodeHoldTap, encodeKey, encodeTrans } from '../src/protocol/records.js';
import { diffToWritePlan, setKey, setModuleSetting } from '../src/model/profile.js';
import { Session } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { loadFixture, readEpisodes } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB, ReplayTransport } from './helpers/replay-transport.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const WRITE_CMDS = [0x1004, 0x100c, 0x100e];
const isWrite = (f) => (f.type === 0x30 && WRITE_CMDS.includes(f.cmd)) || (f.type === 0xfe && f.cmd === 0x100a);

async function connected(seed = 1, timing = FAST_TIMING) {
  const fake = new FakeKeyboard({ profile: original, seed });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  return { fake, session };
}

function twoCommandTarget(profile) {
  let t = setKey(profile, 2, 16, encodeKey({ usage: 0x0e, mods: 0x03 }));
  t = setModuleSetting(t, 1, 0x01, 35);
  return t;
}

test('6. end to end: detect → read → edit → plan → flash → readback → timeouts', async () => {
  const { fake, session } = await connected(11);
  let target = twoCommandTarget(session.profile);
  target = setKey(target, 1, 8, encodeHoldTap({ layer: 2, tap: { usage: 0x2a } }));
  target = setKey(target, 2, 30, encodeTrans());
  const plan = diffToWritePlan(session.profile, target);
  assert.equal(plan.length, 3);

  const before = fake.received.length;
  const sim = await session.flash(plan, { simulate: true });
  assert.equal(fake.received.length, before, 'the simulation sends nothing');
  assert.equal(sim.simulated, true);

  const report = await session.flash(plan, { target });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(report.activityTimeouts, { set: true, readBack: '90 5f 01 00 e0 93 04 00 30 75 00 00', unchanged: true });

  const sent = fake.received.slice(before);
  const writes = sent.filter(isWrite).map((f) => toHex(f.raw));
  assert.deepEqual(writes.slice(0, 3), sim.frames, 'the simulation gives the frames actually sent');
  assert.equal(writes[3], 'aa 00 50 00 fe 0f 10 0a 00 90 5f 01 00 e0 93 04 00 30 75 00 00 e6 04');
  // I3: the simulation also announces the end-of-flash SET ACTIVITY TIMEOUTS frame.
  assert.equal(sim.followUp.frame, writes[3]);
  assert.match(String(sim.followUp.description), /après relecture identique/);
  assert.equal(writes.length, 4);
  // Order: writes, full readback, SET then GET ACTIVITY TIMEOUTS.
  const kinds = sent.map((f) => `${f.type.toString(16)}:${f.cmd.toString(16)}`);
  assert.deepEqual(kinds.slice(0, 4), ['30:1004', '30:1004', '30:100c', '30:1001'], 'writes then readback');
  assert.deepEqual(
    plan.map((c) => [c.cmd, c.index]),
    [
      [0x1004, 1],
      [0x1004, 2],
      [0x100c, 1],
    ],
  );
  assert.deepEqual(kinds.slice(-2), ['fe:100a', 'fe:100b']);

  assert.deepEqual(fake.currentProfile().streams().layers, target.streams().layers);
  assert.deepEqual(session.profile.streams().moduleConfigs, target.streams().moduleConfigs);
  assert.equal(session.canWrite(), true);
  await session.close();
  assert.equal(fake.closed, true);
});

const FAULTS = [
  ['ID ≠ 00', { kind: 'wrong-id' }, /ID 0x1/],
  ['STATUS Busy', { kind: 'status', status: 0x12 }, /Busy/],
  ['STATUS Save Failed', { kind: 'status', status: 0x15 }, /Save Failed/],
  ['DATA with one extra byte', { kind: 'bad-ack-data', data: [2, 0] }, /DATA 02 00/],
  ['DATA of another index', { kind: 'bad-ack-data', data: [1] }, /DATA 01/],
  ['different CMD', { kind: 'wrong-cmd', respondCmd: 0x1003 }, /inattendue/],
  ['different SRC', { kind: 'wrong-src' }, /inattendue/],
  ['no response', { kind: 'no-response' }, /délai/],
];

for (const [name, fault, reason] of FAULTS) {
  test(`5. ack rejected (${name}): immediate stop, no further write, readback`, async () => {
    const { fake, session } = await connected(21, { ...FAST_TIMING, responseTimeoutMs: 60 });
    const target = twoCommandTarget(session.profile);
    const plan = diffToWritePlan(session.profile, target);
    assert.deepEqual(
      plan.map((c) => c.cmd),
      [0x1004, 0x100c],
    );
    fake.injectFault({ ...fault, type: 0x30, cmd: 0x1004 });
    const before = fake.received.length;
    const report = await session.flash(plan, { target });

    assert.equal(report.ok, false);
    assert.equal(report.failure.command, 0);
    assert.match(String(report.failure.reason), reason);
    const sent = fake.received.slice(before);
    assert.equal(sent.filter(isWrite).length, 1, 'a single write sent');
    assert.ok(sent.slice(1).some((f) => f.type === 0x30 && f.cmd === 0x1001), 'readback done');
    assert.ok(!sent.some((f) => f.type === 0xfe && f.cmd === 0x100a), 'no SET ACTIVITY TIMEOUTS');
    // The write was not applied: the readback differs from the target.
    assert.ok(report.readback.differences.length >= 2);
    assert.equal(session.writeLocked, true);
    assert.equal(session.canWrite(), false);
    await assert.rejects(session.flash(plan, { target }), fr(/écriture interdite/));
  });
}

test('readback differs from target after correct acks: no SET, write lock', async () => {
  const { fake, session } = await connected(31);
  const target = twoCommandTarget(session.profile);
  const plan = diffToWritePlan(session.profile, target);
  // The fake keyboard acks the config without applying it.
  fake.injectFault({ kind: 'status', type: 0x30, cmd: 0x100c, status: 0x00 });
  const before = fake.received.length;
  const report = await session.flash(plan, { target });
  assert.equal(report.ok, false);
  assert.equal(report.failure, null);
  assert.equal(report.verification.identical, false);
  assert.deepEqual(
    report.verification.differences.map((d) => [d.area, d.index, d.record]),
    [['moduleConfig', 1, 1]],
  );
  assert.ok(!fake.received.slice(before).some((f) => f.type === 0xfe && f.cmd === 0x100a));
  assert.equal(session.canWrite(), false);
});

test('real flash rejected: no target, stale plan, read-only', async () => {
  const { session } = await connected(41);
  const target = twoCommandTarget(session.profile);
  const plan = diffToWritePlan(session.profile, target);
  await assert.rejects(session.flash(plan), fr(/cible/));
  const other = setKey(session.profile, 2, 16, encodeKey({ usage: 0x0f }));
  await assert.rejects(session.flash(plan, { target: other }), fr(/ne correspond pas/));

  const ro = new Session(new FakeKeyboard({ profile: original }), { timing: FAST_TIMING });
  await ro.detect();
  await ro.readProfile();
  await assert.rejects(ro.flash(plan, { target }), fr(/PID USB/));
  // Simulation is still allowed in read-only mode.
  assert.equal((await ro.flash(plan, { simulate: true })).frames.length, 2);
});

test('close() waits for the running operation to end; busy meanwhile', async () => {
  const fake = new FakeKeyboard({ profile: original });
  const s = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s.detect();
  const reading = s.readProfile();
  assert.equal(s.busy, true);
  await s.close();
  assert.equal(s.busy, false);
  assert.ok((await reading).layers.length === 3);
  assert.equal(fake.closed, true);
  await assert.rejects(s.readProfile(), fr(/fermée/));
});

for (const name of ['ecriture', 'retour']) {
  test(`replay of strace-${name}: the session sends exactly NayaFlow's frames`, async () => {
    const frames = loadFixture(name);
    const transport = new ReplayTransport(frames);
    const session = new Session(transport, { usbInfo: LEFT_USB, timing: FAST_TIMING });
    await session.detect();
    await session.readProfile();
    const reads = readEpisodes(name);
    const targets = name === 'retour' ? [original] : reads.slice(1).map((r) => r.profile);
    // Flash 3 of strace-ecriture: colour 00 00 64, never read before, is written
    // now that the colour encoding is established, so the whole capture is replayed.
    for (const target of targets) {
      const plan = diffToWritePlan(session.profile, target);
      const report = await session.flash(plan, { target });
      assert.equal(report.ok, true, JSON.stringify(report));
    }
    const rest = frames.slice(transport.cursor).filter((f) => f.dir === 'H>K' && !(f.frame.type === 0xfe && f.frame.cmd === 0x1006));
    // Only battery requests (not sent by the session) remain in the capture.
    assert.equal(rest.length, 0);
    assert.equal(session.canWrite(), true);
  });
}
