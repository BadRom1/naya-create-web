// Session robustness: failed final readback (B1), frames received before
// sending (I2), SET ACTIVITY TIMEOUTS with write armed (I4), never-ending serial
// write (I5), late MEDIA ID echo (M3), USB VID and double close (M8).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bytesEqual, toHex } from '../src/protocol/bytes.js';
import { encodeFrame } from '../src/protocol/frame.js';
import { encodeKey } from '../src/protocol/records.js';
import { diffToWritePlan, setKey, setModuleSetting } from '../src/model/profile.js';
import { FOLLOW_UP_DESCRIPTION, MEDIA_ID_ECHO, Session } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { readEpisodes } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const isSet = (f) => f.type === 0xfe && f.cmd === 0x100a;
const isRemapWrite = (f) => f.type === 0x30 && [0x1004, 0x100c, 0x100e].includes(f.cmd);
const MEDIA_ID_REQUEST = 'aa 00 50 00 fe 03 10 01 00 11 04';

async function connected({ timing = FAST_TIMING, seed = 3, sleep } = {}) {
  const fake = new FakeKeyboard({ profile: original, seed });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing, ...(sleep ? { sleep } : {}) });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  return { fake, session };
}

function twoCommandTarget(profile) {
  return setModuleSetting(setKey(profile, 2, 16, encodeKey({ usage: 0x0e, mods: 0x03 })), 1, 0x01, 35);
}

// --- B1 ---------------------------------------------------------------------

const READBACK_FAULTS = [
  ['no response to READ LAYER LIST', { kind: 'no-response', type: 0x30, cmd: 0x1001 }, /délai/],
  ['error STATUS on READ LAYER DATA', { kind: 'status', type: 0x30, cmd: 0x1003, status: 0x15 }, /Save Failed/],
];

for (const [name, fault, reason] of READBACK_FAULTS) {
  test(`B1: failed final readback (${name}) → failure report, profile dropped, write-locked`, async () => {
    const { fake, session } = await connected({ timing: { ...FAST_TIMING, responseTimeoutMs: 60 } });
    const target = twoCommandTarget(session.profile);
    const plan = diffToWritePlan(session.profile, target);
    fake.injectFault(fault);
    const before = fake.received.length;

    const report = await session.flash(plan, { target }); // does not throw
    assert.equal(report.ok, false);
    assert.equal(report.failure, null);
    assert.equal(report.written.length, 2, 'both writes were acknowledged');
    assert.equal(report.verification.identical, false);
    assert.equal(report.verification.differences, null);
    assert.match(String(report.verification.error), reason);
    assert.match(String(report.verification.problems[0]), /état du clavier inconnu/);
    assert.equal(report.activityTimeouts, null);
    assert.ok(!fake.received.slice(before).some(isSet), 'no SET ACTIVITY TIMEOUTS');

    assert.equal(session.profile, null);
    assert.equal(session.writeLocked, true);
    assert.equal(session.canWrite(), false);
    assert.ok(session.writeBlockers().some((b) => /aucune lecture complète/.test(b)));
    assert.ok(session.writeBlockers().some((b) => /état du clavier inconnu/.test(b)));
    await assert.rejects(session.flash(plan, { target }), fr(/écriture interdite/));
    await session.close();
  });
}

// --- I2 ---------------------------------------------------------------------

test('I2: a frame with the same TYPE/CMD received before sending is not taken as the reply', async () => {
  const fake = new FakeKeyboard({ profile: original });
  const stale = encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0xfe, cmd: 0x1002, status: 0, data: Uint8Array.of(0, 0, 0, 1) });
  let calls = 0;
  // The 2nd pre-write delay is GET FW VERSION's: the stale frame arrives during
  // that delay, before sending.
  const sleep = async () => {
    if (++calls === 2) fake._onData(stale);
  };
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: { ...FAST_TIMING, preWriteMs: 1 }, sleep });
  const { fw } = await session.detect();
  assert.equal(fw, '0.3.41.0', 'the real reply is kept, not the stale 0.0.0.1 frame');
  assert.equal(session.stats.unexpectedFrames, 1);
  await session.readProfile();
  assert.equal(session.canWrite(), false, 'an incident before sending makes the session unfit for writing');
  await session.close();
});

test('I2: during a flash, a strict frame received before sending stops everything without writing', async () => {
  let armed = false;
  let fake;
  const sleep = async () => {
    if (armed) {
      armed = false;
      fake._onData(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x1004, status: 0, data: Uint8Array.of(2) }));
    }
  };
  const c = await connected({ timing: { ...FAST_TIMING, preWriteMs: 1 }, sleep });
  fake = c.fake;
  const { session } = c;
  const target = twoCommandTarget(session.profile);
  const plan = diffToWritePlan(session.profile, target);
  const before = fake.received.length;
  armed = true;
  const report = await session.flash(plan, { target });
  assert.equal(report.ok, false);
  assert.equal(report.failure.command, 0);
  assert.match(String(report.failure.reason), /avant l'envoi/);
  assert.equal(fake.received.slice(before).filter(isRemapWrite).length, 0, 'no write sent');
  assert.equal(session.writeLocked, true);
  await session.close();
});

// --- I3, I4 -----------------------------------------------------------------

test('I3/I4: the simulation announces SET ACTIVITY TIMEOUTS; the flash sends it with write armed, then disarms', async () => {
  const { fake, session } = await connected();
  const target = twoCommandTarget(session.profile);
  const plan = diffToWritePlan(session.profile, target);
  const sim = await session.flash(plan, { simulate: true });
  assert.equal(sim.followUp.description, FOLLOW_UP_DESCRIPTION);
  assert.equal(sim.followUp.frame, 'aa 00 50 00 fe 0f 10 0a 00 90 5f 01 00 e0 93 04 00 30 75 00 00 e6 04');
  assert.equal((await session.flash([], { simulate: true })).followUp, null, 'empty plan: nothing after');

  const before = fake.received.length;
  const report = await session.flash(plan, { target });
  assert.equal(report.ok, true);
  const set = fake.received.slice(before).filter(isSet);
  assert.equal(set.length, 1);
  assert.equal(toHex(set[0].raw), sim.followUp.frame);
  assert.equal(session._writeEnabled, false, 'write disarmed after the flash');
  await session.close();
});

test('I3: simulation without read timeouts → frame announced but unavailable', async () => {
  const session = new Session(new FakeKeyboard({ profile: original }), { timing: FAST_TIMING });
  // Plan without a module config: without a read, the whitelist does not know
  // the config types and would refuse writing them.
  const plan = diffToWritePlan(original, setKey(original, 2, 16, encodeKey({ usage: 0x0e, mods: 0x03 })));
  const sim = await session.flash(plan, { simulate: true });
  assert.equal(sim.followUp.frame, null);
  assert.match(String(sim.followUp.description), /non lus/);
});

// --- I5 ---------------------------------------------------------------------

test('I5: never-ending transport.write → unreliable session, write-locked, close() completes', async () => {
  let closed = false;
  const transport = {
    write: () => new Promise(() => {}),
    setOnData() {},
    close: async () => {
      closed = true;
    },
  };
  const session = new Session(transport, { usbInfo: LEFT_USB, timing: { ...FAST_TIMING, writeTimeoutMs: 40 } });
  await assert.rejects(session.detect(), fr(/écriture série sans fin/));
  assert.equal(session.unreliable, true);
  assert.equal(session.writeLocked, true);
  assert.ok(session.writeBlockers().some((b) => /non fiable/.test(b)));
  await session.close();
  assert.equal(closed, true);
});

test('I5: close() completes even if transport.close never finishes', async () => {
  const transport = { write: () => new Promise(() => {}), setOnData() {}, close: () => new Promise(() => {}) };
  const session = new Session(transport, { timing: { ...FAST_TIMING, writeTimeoutMs: 30 } });
  await assert.rejects(session.detect(), fr(/sans fin/));
  await session.close();
});

test('I5: write stuck during a flash → failure, no readback, profile dropped', async () => {
  const { fake, session } = await connected({ timing: { ...FAST_TIMING, writeTimeoutMs: 40 } });
  const target = twoCommandTarget(session.profile);
  const plan = diffToWritePlan(session.profile, target);
  const write = fake.write.bind(fake);
  fake.write = (raw) => (raw[4] === 0x30 && raw[6] === 0x10 && raw[7] === 0x04 ? new Promise(() => {}) : write(raw));
  const before = fake.received.length;
  const report = await session.flash(plan, { target });
  assert.equal(report.ok, false);
  assert.match(String(report.failure.reason), /sans fin/);
  assert.match(String(report.readback.error), /non fiable/);
  assert.equal(fake.received.length, before, 'nothing more is sent');
  assert.equal(session.profile, null);
  assert.equal(session.canWrite(), false);
  await session.close();
});

// --- M3 ---------------------------------------------------------------------

test('M3: late MEDIA ID echo discarded by the drain before the retry', async () => {
  const timing = { ...FAST_TIMING, responseTimeoutMs: 40, drainMs: 60 };
  const fake = new FakeKeyboard({ profile: original });
  let cb = null;
  let media = 0;
  const transport = {
    setOnData(c) {
      cb = c;
      fake.setOnData(c);
    },
    close: () => fake.close(),
    async write(raw) {
      if (toHex(raw) === MEDIA_ID_REQUEST && ++media === 1) {
        // The first echo arrives after the response timeout, during the drain.
        setTimeout(() => cb(MEDIA_ID_ECHO), timing.responseTimeoutMs + 10);
        return;
      }
      await fake.write(raw);
    },
  };
  const session = new Session(transport, { usbInfo: LEFT_USB, timing });
  await session.detect();
  assert.equal(media, 2);
  assert.ok(session.stats.drainedBytes >= MEDIA_ID_ECHO.length);
  await session.readProfile();
  assert.equal(session.stats.unexpectedFrames, 0);
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  assert.ok(bytesEqual(session.activityTimeouts, original.activityTimeouts));
  await session.close();
});

// --- M8 ---------------------------------------------------------------------

test('M8: USB VID checked when usbInfo provides it', async () => {
  const run = async (usbInfo) => {
    const s = new Session(new FakeKeyboard({ profile: original }), { usbInfo, timing: FAST_TIMING });
    await s.detect();
    await s.readProfile();
    return s;
  };
  const bad = await run({ usbVendorId: 0x1234, usbProductId: 0x0064 });
  assert.ok(bad.writeBlockers().some((b) => /VID USB 0x1234/.test(b)));
  const good = await run({ usbVendorId: 0x37d1, usbProductId: 0x0064 });
  assert.deepEqual(good.writeBlockers(), []);
});

test('M8: two concurrent close() calls return the same promise', async () => {
  const fake = new FakeKeyboard({ profile: original });
  let n = 0;
  const close = fake.close.bind(fake);
  fake.close = async () => {
    n++;
    return close();
  };
  const s = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s.detect();
  const a = s.close();
  const b = s.close();
  assert.equal(a, b);
  await Promise.all([a, b]);
  assert.equal(n, 1);
});
