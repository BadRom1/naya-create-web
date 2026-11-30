// Non-régression sur le premier flash réel fait avec cet outil (25/11/2026, Create
// Left, firmware 0.3.41.0) : touche 0x1b de la couche 2 passée de none à Mute
// (usage HID 0x7F), puis retour à l'état d'origine. Seules les trames d'écriture,
// leurs accusés et SET ACTIVITY TIMEOUTS sont repris du journal : ils ne contiennent
// aucun UUID de couche ni de config.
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

// Textes attendus en français (langue d'origine de l'interface).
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

test('flash réel : le plan reproduit la trame écrite sur le vrai clavier', () => {
  assert.deepEqual(frames(diffToWritePlan(original, mute())), [REAL.write]);
});

test('flash réel : le retour reproduit la trame de restauration', () => {
  const target = mute();
  assert.deepEqual(frames(diffToWritePlan(target, original)), [REAL.restore]);
  // Le retour équivaut à remettre none à la main.
  assert.deepEqual(frames(diffToWritePlan(target, setKey(target, 2, 0x1b, encodeNone()))), [REAL.restore]);
});

test('flash réel : contrôle de format des réponses réelles (accusé d’écriture et de SET ACTIVITY TIMEOUTS)', () => {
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
 * Journal chronologique des trames des deux sens : `write` du faux clavier pour
 * hôte → clavier, son callback `setOnData` (enveloppé avant la création de la
 * session, qui l'installe dans son constructeur) pour clavier → hôte.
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

/** Première réponse reçue après l'envoi de `hex` (à partir de `from`). */
function replyAfter(log, hex, from = 0) {
  const i = log.findIndex((e, k) => k >= from && e.dir === 'out' && e.hex === hex);
  assert.notEqual(i, -1, `trame non envoyée : ${hex}`);
  return log.slice(i + 1).find((e) => e.dir === 'in')?.hex;
}

test('flash réel : la session envoie exactement les trames du journal, aller et retour, et le faux clavier y répond comme le vrai', async () => {
  // Les 12 octets d'ACTIVITY TIMEOUTS de la fixture anonymisée sont ceux du clavier
  // réel (seuls les UUID ont été remplacés) : la trame SET envoyée doit donc être
  // identique, octet pour octet, à celle du journal réel.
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
    // Sens clavier → hôte : l'accusé reçu juste après chaque écriture, puis après SET.
    assert.equal(replyAfter(traffic, expected, from), REAL.ack);
    assert.equal(replyAfter(traffic, REAL.setTimeouts, from), REAL.setTimeoutsAck);
  }
  assert.deepEqual(session.profile.streams(), original.streams());
});
