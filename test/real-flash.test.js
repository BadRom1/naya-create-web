// Regression test for the first real flash done with this tool (25/11/2026,
// Create Left, firmware 0.3.41.0): key 0x1b of layer 2 changed from none to Mute
// (HID usage 0x7F), then back to the original state. Only the write frames, their
// acks and SET ACTIVITY TIMEOUTS are copied from the log: they contain no layer
// or config UUID.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { FrameParser, decodeFrame } from '../src/protocol/frame.js';
import { encodeKey, encodeNone } from '../src/protocol/records.js';
import { diffToWritePlan, setKey } from '../src/model/profile.js';
import { Session, planToFrames } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { readEpisodes } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { setLocale } from '../src/i18n/index.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const REAL = {
  write: 'aa 00 50 00 30 0b 10 04 00 02 1b 01 04 7f 00 07 00 70 04',
  restore: 'aa 00 50 00 30 07 10 04 00 02 1b 07 00 0a 04',
  ack: 'aa 50 00 00 30 04 10 04 00 02 16 04',
  setTimeouts: 'aa 00 50 00 fe 0f 10 0a 00 90 5f 01 00 e0 93 04 00 30 75 00 00 e6 04',
  setTimeoutsAck: 'aa 50 00 00 fe 03 10 0a 00 1a 04',
};

const original = readEpisodes('lecture')[0].profile;
const mute = () => setKey(original, 2, 0x1b, encodeKey({ usage: 0x7f, page: 0x07, mods: 0 }));
const frames = (plan) => planToFrames(plan).map((f) => toHex(f));

test('real flash: the plan reproduces the frame written to the real keyboard', () => {
  assert.deepEqual(frames(diffToWritePlan(original, mute())), [REAL.write]);
});

test('real flash: going back reproduces the restore frame', () => {
  const target = mute();
  assert.deepEqual(frames(diffToWritePlan(target, original)), [REAL.restore]);
  // Going back is equivalent to setting none by hand.
  assert.deepEqual(frames(diffToWritePlan(target, setKey(target, 2, 0x1b, encodeNone()))), [REAL.restore]);
});

test('real flash: format check of the real replies (write ack and SET ACTIVITY TIMEOUTS ack)', () => {
  const ack = decodeFrame(Uint8Array.from(REAL.ack.split(' '), (h) => parseInt(h, 16)));
  assert.deepEqual(
    { src: ack.src, dst: ack.dst, id: ack.id, type: ack.type, cmd: ack.cmd, status: ack.status, data: toHex(ack.data) },
    { src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x1004, status: 0, data: '02' },
  );
  const setAck = decodeFrame(Uint8Array.from(REAL.setTimeoutsAck.split(' '), (h) => parseInt(h, 16)));
  assert.equal(setAck.cmd, 0x100a);
  assert.equal(setAck.data.length, 0);
});

/**
 * Chronological log of frames in both directions: the fake keyboard's `write`
 * for host → keyboard, its `setOnData` callback (wrapped before the session is
 * created, since the session installs it in its constructor) for keyboard → host.
 */
function recordTraffic(fake) {
  const log = [];
  const write = fake.write.bind(fake);
  fake.write = (bytes) => {
    log.push({ dir: 'out', hex: toHex(bytes) });
    return write(bytes);
  };
  const parser = new FrameParser({ onFrame: (f) => log.push({ dir: 'in', hex: toHex(f.raw) }) });
  const setOnData = fake.setOnData.bind(fake);
  fake.setOnData = (cb) =>
    setOnData((chunk) => {
      parser.push(chunk);
      cb(chunk);
    });
  return log;
}

/** First reply received after `hex` was sent (starting at `from`). */
function replyAfter(log, hex, from = 0) {
  const i = log.findIndex((e, k) => k >= from && e.dir === 'out' && e.hex === hex);
  assert.notEqual(i, -1, `frame not sent: ${hex}`);
  return log.slice(i + 1).find((e) => e.dir === 'in')?.hex;
}

test('real flash: the session sends exactly the logged frames, there and back, and the fake keyboard answers like the real one', async () => {
  // The 12 ACTIVITY TIMEOUTS bytes of the anonymised fixture are those of the real
  // keyboard (only the UUIDs were replaced): the SET frame sent must therefore be
  // identical, byte for byte, to the one in the real log.
  const fake = new FakeKeyboard({ profile: original, seed: 7 });
  const traffic = recordTraffic(fake);
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();

  for (const [target, expected] of [
    [mute(), REAL.write],
    [original, REAL.restore],
  ]) {
    const before = fake.received.length;
    const from = traffic.length;
    const report = await session.flash(diffToWritePlan(session.profile, target), { target });
    assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
    const sent = fake.received.slice(before).map((f) => toHex(f.raw));
    assert.equal(sent[0], expected);
    assert.equal(sent.at(-2), REAL.setTimeouts);
    // Keyboard → host direction: the ack received right after each write, then after SET.
    assert.equal(replyAfter(traffic, expected, from), REAL.ack);
    assert.equal(replyAfter(traffic, REAL.setTimeouts, from), REAL.setTimeoutsAck);
  }
  assert.deepEqual(session.profile.streams(), original.streams());
});
