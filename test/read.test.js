// 2. Lecture : rejouer strace-lecture et reconstruire le profil.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { KEY_COUNT, actionOf, decodeAction, serializeRecords } from '../src/protocol/records.js';
import { checkCleanRead } from '../src/model/profile.js';
import { Session } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { cleanStats, loadFixture, readEpisodes } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB, ReplayTransport } from './helpers/replay-transport.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const [lecture] = readEpisodes('lecture');
const profile = lecture.profile;

test('profil de strace-lecture : 3 couches × 74 touches, 4 configs, 3 cartes LED', () => {
  assert.equal(profile.fw, '0.3.41.0');
  assert.deepEqual(profile.layerIndices, [0, 1, 2]);
  for (const l of profile.layers) assert.equal(l.records.filter((r) => r.kind === 'key').length, KEY_COUNT);
  assert.deepEqual(
    profile.layers.map((l) => serializeRecords(l.records).length),
    [576, 458, 696],
  );
  assert.deepEqual(
    profile.moduleConfigs.map((c) => [c.index, serializeRecords(c.records).length]),
    [
      [0, 120],
      [1, 201],
      [2, 237],
      [3, 212],
    ],
  );
  assert.deepEqual(
    profile.ledMaps.map((m) => [m.index, m.records.length]),
    [
      [0, 136],
      [1, 136],
      [2, 136],
    ],
  );
  assert.deepEqual(checkCleanRead(profile, cleanStats(lecture)), []);
});

test('listes anonymisées (§9.1, §9.4)', () => {
  assert.deepEqual(
    profile.layerList.entries.map((e) => [e.index, e.b1, e.b2, toHex(e.name, '')]),
    [
      [0, 0, 0, '00000000000040008000000000000001'],
      [1, 1, 0, '00000000000040008000000000000002'],
      [2, 2, 0, '00000000000040008000000000000003'],
    ],
  );
  assert.deepEqual(
    profile.moduleConfigList.entries.map((e) => [e.index, e.b1, e.b2, toHex(e.name, '')]),
    [
      [0, 0, 0x80, '0000000000'],
      [1, 1, 0, '00000000000040008000000000000004'],
      [2, 2, 1, '00000000000040008000000000000005'],
      [3, 3, 2, '00000000000040008000000000000006'],
    ],
  );
});

const key = (layer, index) => profile.layer(layer).records.find((r) => r.index === index);

test('décodages ponctuels de PROTOCOL.md', () => {
  // Touche 7, couche 0 : hold-tap MO 2 / RETURN, 200 ms (§9.3).
  const k7 = key(0, 7);
  assert.equal(toHex(k7.raw), '07 03 15 05 01 00 c8 00 02 00 00 00 00 00 00 00 28 00 07 00 00 00 00 00');
  const d = decodeAction(actionOf(k7));
  assert.equal(d.behaviour, 'hold_tap');
  assert.equal(d.params.termMs, 200);
  assert.equal(d.params.flavour, 0);
  assert.equal(d.params.hold.behaviour, 'mo');
  assert.equal(d.params.hold.params.layer, 2);
  assert.equal(d.params.tap.params.usage, 0x28);
  assert.equal(d.params.tap.params.name, 'ENTER');
  // Touche 0, couche 1 : LALT + F4 ; touche 16 : LCTRL + LSHIFT + TAB ; 28 : « ( ».
  assert.equal(decodeAction(actionOf(key(1, 0))).label, 'LALT+F4');
  assert.equal(decodeAction(actionOf(key(1, 16))).label, 'LCTRL+LSHIFT+TAB');
  assert.equal(decodeAction(actionOf(key(1, 28))).label, 'LSHIFT+9');
  assert.equal(decodeAction(actionOf(key(1, 30))).label, 'LCTRL+LGUI+LEFT');
  // Couche 2 : bluetooth, LED, naya, outputs, none.
  assert.equal(decodeAction(actionOf(key(2, 2))).params.name, 'BT_DEVICE_1');
  assert.equal(decodeAction(actionOf(key(2, 6))).params.name, 'BT_CLEAR');
  assert.equal(decodeAction(actionOf(key(2, 9))).label, 'LED : LED_EFFECT_SELECT SOLID');
  assert.equal(decodeAction(actionOf(key(2, 58))).label, 'LED : LED_COLOR BLUE');
  assert.equal(decodeAction(actionOf(key(2, 46))).params.name, 'MODULE_FORCE_CHARGING');
  assert.equal(decodeAction(actionOf(key(2, 48))).params.name, 'USB_DEVICE');
  assert.equal(decodeAction(actionOf(key(2, 47))).params.name, 'BT_OUT');
  assert.equal(toHex(key(2, 16).raw), '10 07 00');
  assert.equal(toHex(key(2, 30).raw), '1e 07 00');
  // Emplacements de modules (3 octets, pas du TLV) : couche 0, puis 0x78 ailleurs.
  const slots = (l) => profile.layer(l).records.filter((r) => r.kind === 'module-slot').map((r) => r.value);
  assert.deepEqual(slots(0), [1, 1, 2, 2, 3, 3, 0, 0]);
  assert.deepEqual(slots(1), Array(8).fill(0x78));
  // Second jeu d'emplacements : couche 2 seulement, tous none.
  assert.equal(profile.layer(2).records.filter((r) => r.kind === 'second').length, 74);
  assert.equal(profile.layer(0).records.filter((r) => r.kind === 'second').length, 0);
  // LED : 136 enregistrements `26 00 64` par couche.
  for (const m of profile.ledMaps) assert.ok(m.records.every((r) => toHex(r.value) === '26 00 64'));
  // Config 1 (Touch) : réglage 0x01 = 30 ; Touch 0x0D = molette -1.
  const c1 = profile.moduleConfig(1).records;
  assert.equal(c1.find((r) => r.index === 1).value, 30);
  assert.equal(decodeAction(actionOf(c1.find((r) => r.index === 0x0d))).label, 'Souris : molette verticale -1');
  // Config 0 : 40 enregistrements vides.
  assert.ok(profile.moduleConfig(0).records.every((r) => toHex(r.raw.subarray(1)) === '00 00'));
  assert.equal(profile.moduleConfig(0).records.length, 40);
});

test('la session rejoue strace-lecture : mêmes requêtes, même profil, lecture propre', async () => {
  const transport = new ReplayTransport(loadFixture('lecture'));
  const s = new Session(transport, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  assert.deepEqual(await s.detect(), { side: 'left', fw: '0.3.41.0' });
  const p = await s.readProfile();
  assert.deepEqual(p.streams(), profile.streams());
  assert.deepEqual(s.readProblems, []);
  assert.equal(toHex(s.activityTimeouts), '90 5f 01 00 e0 93 04 00 30 75 00 00');
  assert.equal(s.canWrite(), true);
  await s.close();
  assert.equal(transport.closed, true);
});

test('sans PID USB confirmé ou avec un autre firmware : lecture seule', async () => {
  const s = new Session(new ReplayTransport(loadFixture('lecture')), { timing: FAST_TIMING });
  await s.detect();
  await s.readProfile();
  assert.equal(s.canWrite(), false);
  assert.ok(s.writeBlockers().some((b) => String(b).includes('PID')));

  const fake = new FakeKeyboard({ profile, fw: '0.3.42.0' });
  const s2 = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s2.detect();
  await s2.readProfile();
  assert.deepEqual(s2.readProblems, []);
  assert.equal(s2.canWrite(), false);
  assert.ok(s2.writeBlockers().some((b) => String(b).includes('0.3.42.0')));
});

test('le faux clavier répond octet pour octet comme le clavier capturé', async () => {
  const fake = new FakeKeyboard({ profile, seed: 3 });
  const got = [];
  const s = new Session(fake, {
    usbInfo: LEFT_USB,
    timing: FAST_TIMING,
    onLog: (e) => e.kind === 'frame' && got.push(`${e.dir} ${e.hex}`),
  });
  await s.detect();
  await s.readProfile();
  const isBattery = (h) => h.includes(' fe 03 10 06 ') || h.includes(' fe 05 10 06 ');
  const expected = loadFixture('lecture')
    .map((f) => `${f.dir} ${f.hex}`)
    .filter((h) => !isBattery(h));
  assert.deepEqual(got, expected);
});

test('octets parasites pendant la lecture : lecture impropre, écriture interdite', async () => {
  const fake = new FakeKeyboard({ profile, seed: 5 });
  const s = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s.detect();
  fake.injectFault({ kind: 'garbage', cmd: 0x1003, data: [0x13, 0x37, 0xaa, 0x00] });
  await s.readProfile();
  assert.ok(s.stats.bytesDiscarded > 0);
  assert.ok(s.readProblems.some((p) => String(p).includes('jeté')));
  assert.equal(s.canWrite(), false);
});

test('Busy en lecture : nouvel essai, lecture propre', async () => {
  const fake = new FakeKeyboard({ profile, seed: 9 });
  const s = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s.detect();
  fake.injectFault({ kind: 'status', cmd: 0x100d, status: 0x12, times: 2 });
  const p = await s.readProfile();
  assert.equal(s.stats.busyResponses, 2);
  assert.deepEqual(p.streams(), profile.streams());
  assert.deepEqual(s.readProblems, []);
});

test('erreur de lecture (STATUS ≠ 00/01/12) : échec', async () => {
  const fake = new FakeKeyboard({ profile });
  const s = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s.detect();
  fake.injectFault({ kind: 'status', cmd: 0x1003, status: 0x16 });
  await assert.rejects(s.readProfile(), fr(/Load Failed/));
  assert.equal(s.canWrite(), false);
});

test('détection : écho MEDIA ID exigé, 3 essais', async () => {
  const fake = new FakeKeyboard({ profile });
  const sent = [];
  const s = new Session(fake, { timing: { ...FAST_TIMING, responseTimeoutMs: 30 }, onLog: (e) => e.dir === 'H>K' && sent.push(e.hex) });
  fake.injectFault({ kind: 'no-response', cmd: 0x1001, type: 0xfe, times: 2 });
  await s.detect();
  assert.equal(sent.filter((h) => h === 'aa 00 50 00 fe 03 10 01 00 11 04').length, 3);

  const fake2 = new FakeKeyboard({ profile });
  const s2 = new Session(fake2, { timing: { ...FAST_TIMING, responseTimeoutMs: 30 } });
  fake2.injectFault({ kind: 'wrong-src', type: 0xfe, cmd: 0x1001, times: 3 });
  await assert.rejects(s2.detect(), fr(/MEDIA ID/));
});
