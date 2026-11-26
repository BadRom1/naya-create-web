// Réglages des modules (Touch, Track, Tune) : rejeu des trames réelles de
// strace-modules.txt (fixture `modules`), refus, conversions crans ↔ angle,
// liste blanche, faux clavier et modèle de l'interface.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, toHex } from '../src/protocol/bytes.js';
import { STATUS, decodeFrame, encodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { PlanError, Profile, diffToWritePlan, setModuleSetting } from '../src/model/profile.js';
import {
  MODULE_TYPE,
  TICK_ANGLES,
  angleToTicks,
  decodeSetting,
  encodeSetting,
  gestureSlotLabel,
  gestureSlotName,
  moduleConfigTypes,
  moduleRecordName,
  settingDefs,
  settingWriteProblems,
  ticksToAngle,
} from '../src/model/module-settings.js';
import { Session, planToFrames } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { applySetting, defaultModuleConfig, gestureRows, moduleConfigEntries, resetSetting, settingRows } from '../src/ui/module-editor-model.js';
import { loadFixture, moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';

const base = readEpisodes('lecture')[0].profile; // firmware 0.3.41.0, couches et LED de la capture de lecture
const eps = moduleEpisodes();
const reads = eps.filter((e) => e.kind === 'read').map((r) => withModuleRead(base, r));
const flashes = eps.filter((e) => e.kind === 'write');
const frames = (plan, device) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));
const TYPES = new Map([[0, 0x80], [1, 0x00], [2, 0x01], [3, 0x02]]);

function refuses(device, target, pattern) {
  assert.throws(
    () => diffToWritePlan(device, target),
    (e) => e instanceof PlanError && pattern.test(e.message),
  );
}

/** Copie d'un profil dont un enregistrement de config est remplacé par `raw` (sans contrôle). */
function withConfigRecord(profile, config, index, raw) {
  const s = profile.streams();
  return Profile.fromStreams({
    ...s,
    moduleConfigs: s.moduleConfigs.map((c) => {
      if (c.index !== config) return c;
      const recs = Profile.fromStreams({ ...s, moduleConfigs: [c] }).moduleConfigs[0].records;
      return { index: config, stream: concatBytes(...recs.map((r) => (r.index === index ? raw : r.raw))) };
    }),
  });
}

/** Copie d'un profil dont la liste des configs donne d'autres types (3e octet des entrées). */
function withListTypes(profile, types) {
  const raw = profile.moduleConfigList.raw.slice();
  for (const e of profile.moduleConfigList.entries) {
    const at = raw.findIndex((_, i) => raw.subarray(i, i + e.raw.length).every((b, k) => b === e.raw[k]));
    if (e.index in types) raw[at + 2] = types[e.index];
  }
  return Profile.fromStreams({ ...profile.streams(), moduleConfigList: raw });
}

// --- La capture -------------------------------------------------------------

test('fixture modules : 7 lectures, 6 flashs, 8 écritures accusées (même CMD, STATUS 00, DATA = [config])', () => {
  assert.equal(reads.length, 7);
  assert.equal(flashes.length, 6);
  assert.deepEqual(flashes.map((f) => f.frames.length), [1, 1, 1, 1, 1, 3]);
  for (const f of flashes.flatMap((x) => x.frames)) {
    const cfg = f.frame.data[0];
    assert.equal(f.frame.id, 0);
    assert.equal(f.frame.status, 0);
    assert.equal(f.ack, toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(cfg) })));
  }
  // Ordre des lectures et des écritures dans la capture : lecture, flash, lecture, …
  assert.deepEqual(eps.map((e) => e.kind).join(' '), 'read write read write read write read write read write read write read');
});

test('liste des configs : type lu dans l’entrée (1 TOUCH, 2 TRACK, 3 TUNE, 0 vide), 40 enregistrements par config', () => {
  for (const p of reads) {
    assert.deepEqual([...moduleConfigTypes(p)], [[0, 0x80], [1, 0x00], [2, 0x01], [3, 0x02]]);
    for (const c of p.moduleConfigs) {
      assert.deepEqual(c.records.map((r) => r.index), Array.from({ length: 40 }, (_, i) => i));
    }
  }
  // Réglages lus avant tout flash.
  const settings = (p, cfg, n) => p.moduleConfig(cfg).records.slice(0, n).map((r) => r.value);
  assert.deepEqual(settings(reads[0], 1, 5), [1, 30, 20, 1, 0]);
  assert.deepEqual(settings(reads[0], 2, 5), [10, 10, 50, 1, 0]);
  assert.deepEqual(settings(reads[0], 3, 8), [10, 1, 50, 1, 0, 10, 100, 1]);
});

test('flashs 1 à 4 : diffToWritePlan(lecture avant, lecture après) reproduit les trames à l’octet près, checksum compris', () => {
  for (let i = 0; i < 4; i++) {
    const plan = diffToWritePlan(reads[i], reads[i + 1]);
    assert.deepEqual(frames(plan, reads[i]), flashes[i].frames.map((f) => f.hex), `flash ${i + 1}`);
  }
  // Flash 2 : Touch, accélération du pointeur désactivée. CHK = XOR de CMD_HI à la fin de DATA.
  const body = [0x10, 0x0c, 0x00, 0x01, 0x03, 0x01, 0x01, 0x00];
  const chk = body.reduce((a, b) => a ^ b, 0);
  assert.equal(chk, 0x1e);
  const expected = toHex(Uint8Array.from([0xaa, 0x00, 0x50, 0x00, 0x30, 0x08, ...body, chk, 0x04]));
  assert.equal(expected, 'aa 00 50 00 30 08 10 0c 00 01 03 01 01 00 1e 04');
  assert.deepEqual(frames(diffToWritePlan(reads[1], reads[2]), reads[1]), [expected]);
});

test('flashs 5 et 6 : NayaFlow écrit aussi le geste Tune 0x08 ; le plan est refusé (gestes en lecture seule)', () => {
  // Flash 5 : 07 01 01 00 (crans désactivés) et 08 01 04 68 00 07 00 (geste TAP_1 → F13).
  assert.equal(flashes[4].frames[0].hex, 'aa 00 50 00 30 0f 10 0c 00 03 07 01 01 00 08 01 04 68 00 07 00 7a 04');
  refuses(reads[4], reads[5], /config 3, enregistrement 0x08 : emplacement de geste d'un module Tune, en lecture seule/);
  refuses(reads[5], reads[6], /config 3, enregistrement 0x08 : emplacement de geste/);
});

test('flashs 5 et 6, geste 0x08 laissé tel quel : mêmes trames de réglages, configs 1, 2 puis 3', () => {
  const keepGesture = (before, after) => withConfigRecord(after, 3, 0x08, before.moduleConfig(3).records.find((r) => r.index === 0x08).raw);
  const withoutGesture = (hex) => {
    // DATA capturé sans l'enregistrement 0x08 (7 octets), CHK recalculé par encodeFrame.
    const f = flashes.flatMap((x) => x.frames).find((x) => x.hex === hex).frame;
    const data = f.data;
    const at = data.findIndex((b, i) => i > 0 && (i - 1) % 4 === 0 && b === 0x08 && data[i + 1] === 0x01 && data[i + 2] === 0x04);
    assert.ok(at > 0);
    return toHex(encodeFrame({ ...f, data: concatBytes(data.subarray(0, at), data.subarray(at + 7)) }));
  };

  const plan5 = diffToWritePlan(reads[4], keepGesture(reads[4], reads[5]));
  assert.deepEqual(frames(plan5, reads[4]), [withoutGesture(flashes[4].frames[0].hex)]);
  assert.equal(toHex(plan5[0].data), '03 07 01 01 00');

  const plan6 = diffToWritePlan(reads[5], keepGesture(reads[5], reads[6]));
  assert.deepEqual(plan6.map((c) => c.index), [1, 2, 3]);
  const got = frames(plan6, reads[5]);
  const captured = flashes[5].frames.map((f) => f.hex);
  assert.equal(got[0], captured[0], 'config 1 identique à la capture');
  assert.equal(got[1], captured[1], 'config 2 identique à la capture');
  assert.equal(got[2], withoutGesture(captured[2]), 'config 3 = capture sans le geste 0x08');
});

test('les octets écrits sont ceux de la table : crans 100 → 3, 25 → 14, 36 → 10 ; toggles 1/0', () => {
  assert.equal(encodeSetting(MODULE_TYPE.TUNE, 0x05, 100), 3); // flash 4
  assert.equal(encodeSetting(MODULE_TYPE.TUNE, 0x05, 25), 14); // flash 6
  assert.equal(encodeSetting(MODULE_TYPE.TUNE, 0x05, 36), 10); // base NayaFlow → clavier
  assert.equal(reads[4].moduleConfig(3).records[5].value, 3);
  assert.equal(reads[6].moduleConfig(3).records[5].value, 14);
  // Rejouer les valeurs de l'interface donne les mêmes plans que la capture (flash 4 : Tune).
  let t = reads[3];
  for (const [i, v] of [[0x00, 41], [0x01, 19], [0x02, 47], [0x03, 0], [0x05, 100], [0x06, 61]]) t = applySetting(reads[3], t, 3, i, v);
  assert.deepEqual(frames(diffToWritePlan(reads[3], t), reads[3]), flashes[3].frames.map((f) => f.hex));
});

// --- Conversions crans ↔ angle ------------------------------------------------

test('crans ↔ angle : troncature à l’écriture, plancher à l’affichage', () => {
  assert.deepEqual([100, 25, 36, 72, 170, 5, 7].map(ticksToAngle), [3, 14, 10, 5, 2, 72, 51]);
  assert.deepEqual([10, 14, 3, 72, 3].map(angleToTicks), [36, 25, 120, 5, 120]);
  // Affichage borné aux limites du curseur (5-170) : l'angle 2 (170 crans) donnerait 180.
  assert.equal(angleToTicks(2), 170);
  assert.equal(ticksToAngle(angleToTicks(2)), 2);
  assert.equal(angleToTicks(1), 170);
  assert.equal(angleToTicks(100), 5);
  for (const a of TICK_ANGLES) {
    const t = angleToTicks(a);
    assert.ok(t >= 5 && t <= 170, `angle ${a}`);
    assert.equal(ticksToAngle(t), a, `angle ${a} → ${t} crans → même angle`);
  }
  assert.equal(angleToTicks(0), null);
  assert.equal(decodeSetting(MODULE_TYPE.TUNE, 0x05, 10), 36);
  assert.equal(decodeSetting(MODULE_TYPE.TUNE, 0x06, 10), 10);
  assert.ok(TICK_ANGLES.has(72) && TICK_ANGLES.has(2) && !TICK_ANGLES.has(61) && !TICK_ANGLES.has(71) && !TICK_ANGLES.has(1));
  for (const a of TICK_ANGLES) assert.ok(a < 0x80);
});

test('crans qui ne changent pas l’angle : aucune écriture', () => {
  const dev = reads[4]; // après le flash 4, Tune : angle 3 (100 crans)
  for (const ticks of [100, 101, 110, 120]) {
    assert.equal(ticksToAngle(ticks), 3);
    assert.deepEqual(diffToWritePlan(dev, applySetting(dev, dev, 3, 0x05, ticks)), [], `${ticks} crans`);
  }
  assert.equal(diffToWritePlan(dev, applySetting(dev, dev, 3, 0x05, 90)).length, 1); // angle 4
});

// --- Refus ---------------------------------------------------------------------

test('refus : hors bornes, non entier, octet ≥ 0x80, angle inatteignable', () => {
  const p = reads[0];
  assert.throws(() => setModuleSetting(p, 1, 0x00, 0), /hors des bornes 1-100/);
  assert.throws(() => setModuleSetting(p, 1, 0x01, 101), /hors des bornes 1-100/);
  assert.throws(() => setModuleSetting(p, 3, 0x06, 101), /hors des bornes 0-100/);
  assert.equal(diffToWritePlan(p, setModuleSetting(p, 3, 0x06, 0)).length, 1); // force des crans : 0 permis
  assert.throws(() => setModuleSetting(p, 1, 0x03, 2), /hors des bornes 0-1/);
  assert.throws(() => setModuleSetting(p, 1, 0x00, 1.5), /octet 1.5 invalide/);
  assert.throws(() => setModuleSetting(p, 1, 0x00, 0x90), /≥ 0x80/);
  assert.throws(() => setModuleSetting(p, 3, 0x05, 61), /angle 61° inatteignable/);
  assert.throws(() => encodeSetting(MODULE_TYPE.TUNE, 0x05, 4), /hors des bornes 5-170/);
  assert.throws(() => encodeSetting(MODULE_TYPE.TUNE, 0x05, 171), /hors des bornes/);
  assert.throws(() => encodeSetting(MODULE_TYPE.TOUCH, 0x00, 2.5), /non entière/);
  assert.throws(() => applySetting(p, p, 1, 0x00, Number.NaN), /non entière/);
  // Mêmes refus au plan quand la cible est fabriquée sans passer par l'édition.
  refuses(p, withConfigRecord(p, 1, 0x00, Uint8Array.of(0x00, 1, 1, 0)), /config 1, enregistrement 0x00 \(Vitesse du pointeur\) : 0 hors des bornes/);
  refuses(p, withConfigRecord(p, 3, 0x05, Uint8Array.of(0x05, 1, 1, 61)), /angle 61°/);
  refuses(p, withConfigRecord(p, 1, 0x01, Uint8Array.of(0x01, 1, 1, 0xc8)), /≥ 0x80/);
});

test('refus : MODE (0x04), emplacements de gestes, config 0', () => {
  const p = reads[0];
  for (const cfg of [1, 2, 3]) {
    assert.throws(() => setModuleSetting(p, cfg, 0x04, 0), /MODE \(0x04\) n'est jamais écrit/);
    refuses(p, withConfigRecord(p, cfg, 0x04, Uint8Array.of(0x04, 1, 1, 1)), /MODE \(0x04\)/);
  }
  refuses(p, withConfigRecord(p, 1, 0x05, Uint8Array.of(0x05, 0x0e, 0x00)), /0x05 : emplacement de geste d'un module Touch/);
  refuses(p, withConfigRecord(p, 2, 0x05, Uint8Array.of(0x05, 0x07, 0x00)), /0x05 : emplacement de geste d'un module Track/);
  refuses(p, withConfigRecord(p, 3, 0x08, Uint8Array.of(0x08, 0x07, 0x00)), /0x08 : emplacement de geste d'un module Tune/);
  refuses(p, withConfigRecord(p, 0, 0x00, Uint8Array.of(0x00, 1, 1, 5)), /config 0 n'est jamais écrite/);
  assert.throws(() => setModuleSetting(p, 0, 0x00, 5), /config 0 n'est jamais écrite/);
});

test('refus : le type vient de la liste, jamais de l’index de la config', () => {
  // Profil fabriqué : la config 1 porte les données du Tune et la liste la dit TUNE ;
  // la config 3 porte celles du Touch et la liste la dit TOUCH.
  const s = reads[0].streams();
  const stream = (i) => s.moduleConfigs.find((c) => c.index === i).stream;
  const swapped = withListTypes(
    Profile.fromStreams({
      ...s,
      moduleConfigs: s.moduleConfigs.map((c) => (c.index === 1 ? { index: 1, stream: stream(3) } : c.index === 3 ? { index: 3, stream: stream(1) } : c)),
    }),
    { 1: MODULE_TYPE.TUNE, 3: MODULE_TYPE.TOUCH },
  );
  assert.deepEqual([...moduleConfigTypes(swapped)], [[0, 0x80], [1, 0x02], [2, 0x01], [3, 0x00]]);
  // 0x05 (crans) est un réglage de la config 1, désormais Tune…
  const plan = diffToWritePlan(swapped, applySetting(swapped, swapped, 1, 0x05, 25));
  assert.deepEqual(frames(plan, swapped), [toHex(encodeFrame({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(1, 5, 1, 1, 14) }))]);
  // … et un emplacement de geste de la config 3, désormais Touch.
  refuses(swapped, withConfigRecord(swapped, 3, 0x05, Uint8Array.of(0x05, 1, 1, 10)), /config 3, enregistrement 0x05 : emplacement de geste d'un module Touch/);
  assert.throws(() => setModuleSetting(swapped, 3, 0x06, 10), /emplacement de geste d'un module Touch/);
  // La liste blanche suit les mêmes types.
  assert.throws(() => planToFrames(plan, { moduleConfigTypes: TYPES }), /config 1, enregistrement 0x05 : emplacement de geste d'un module Touch/);
  // Type inconnu dans la liste : rien n'est écrit.
  const odd = withListTypes(reads[0], { 2: 0x05 });
  assert.throws(() => setModuleSetting(odd, 2, 0x00, 5), /type 0x05 sans réglage connu/);
  refuses(odd, withConfigRecord(odd, 2, 0x00, Uint8Array.of(0x00, 1, 1, 5)), /type 0x05 sans réglage connu/);
});

test('refus : un enregistrement existant qui n’est pas 01 01', () => {
  // Réglage 0x01 de la config 1 lu sous une autre forme (TYPE 01 LEN 2, fabriqué).
  const odd = withConfigRecord(reads[0], 1, 0x01, Uint8Array.of(0x01, 0x01, 0x02, 0x1e, 0x00));
  assert.throws(() => setModuleSetting(odd, 1, 0x01, 40), /un réglage doit être \[index\] 01 01 \[valeur\]/);
  refuses(odd, withConfigRecord(odd, 1, 0x01, Uint8Array.of(0x01, 1, 1, 40)), /seuls les réglages \(\[index\] 01 01 \[valeur\]\) sont inscriptibles/);
});

// --- Liste blanche ---------------------------------------------------------------

const writeFrame = (data) => ({ src: 0x00, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.from(data) });
const CTX = { writeEnabled: true, moduleConfigTypes: TYPES };

test('liste blanche : trames de la capture modules, sauf les deux qui écrivent le geste Tune 0x08', () => {
  let ok = 0;
  const refused = [];
  for (const f of loadFixture('modules')) {
    if (f.dir !== 'H>K') continue;
    try {
      assertAllowed(f.frame, CTX);
      ok++;
    } catch (e) {
      assert.ok(e instanceof WhitelistError);
      assert.match(e.message, /0x08 : emplacement de geste d'un module Tune/);
      refused.push(f.hex);
    }
  }
  assert.equal(ok, 7 + 28 + 6);
  assert.deepEqual(refused, [flashes[4].frames[0].hex, flashes[5].frames[2].hex]);
});

test('liste blanche : contenu de WRITE MODULE CONFIG DATA', () => {
  assertAllowed(writeFrame([1, 0x03, 1, 1, 0x00]), CTX);
  assertAllowed(writeFrame([3, 0x05, 1, 1, 14, 0x07, 1, 1, 1]), CTX);
  const deny = (data, pattern, ctx = CTX) => assert.throws(() => assertAllowed(writeFrame(data), ctx), (e) => e instanceof WhitelistError && pattern.test(e.message));
  deny([1, 0x03, 1, 1, 0x00], /types des configs non lus/, { writeEnabled: true });
  deny([0, 0x00, 1, 1, 5], /config 0 n'est jamais écrite/);
  deny([4, 0x00, 1, 1, 5], /absent de la liste des configs/);
  deny([1, 0x04, 1, 1, 0], /MODE/);
  deny([1, 0x05, 1, 1, 1], /emplacement de geste/);
  deny([2, 0x00, 1, 1, 101], /hors des bornes/);
  deny([3, 0x05, 1, 1, 61], /inatteignable/);
  deny([1, 0x02, 1, 1, 5, 0x01, 1, 1, 5], /strictement croissants/);
  deny([1, 0x02, 1, 1, 5, 0x02, 1, 1, 6], /strictement croissants/);
  deny([1], /au moins un réglage/);
  deny([1, 0x00, 1, 1], /tronqué/);
  deny([1, 0x00, 1], /tronqué/);
  deny([1, 0x00, 0x07, 0x00], /réglage \[index\] 01 01 \[valeur\] attendu/);
  deny([1, 0x01, 0x01, 0x02, 30, 0], /réglage \[index\] 01 01 \[valeur\] attendu/);
  deny([1, 0x00, 1, 1, 5], /écriture non activée/, { moduleConfigTypes: TYPES });
});

// --- Faux clavier : flash de bout en bout ----------------------------------------

test('faux clavier : flash des trois modules (configs 1, 2 puis 3), relecture identique', async () => {
  const fake = new FakeKeyboard({ profile: reads[0], seed: 5 });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  let target = session.profile;
  const ref = session.profile;
  target = applySetting(ref, target, 3, 0x05, 25);
  target = applySetting(ref, target, 1, 0x03, 0);
  target = applySetting(ref, target, 2, 0x01, 31);
  target = applySetting(ref, target, 3, 0x07, 0);
  const plan = diffToWritePlan(session.profile, target);
  assert.deepEqual(plan.map((c) => [c.cmd, c.index, toHex(c.data)]), [
    [0x100c, 1, '01 03 01 01 00'],
    [0x100c, 2, '02 01 01 01 1f'],
    [0x100c, 3, '03 05 01 01 0e 07 01 01 00'],
  ]);
  const report = await session.flash(plan, { target });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(fake.currentProfile().streams().moduleConfigs, target.streams().moduleConfigs);
  await session.close();
});

test('faux clavier : écriture de config refusée au-delà de l’index 0x27', async () => {
  const fake = new FakeKeyboard({ profile: reads[0] });
  const replies = [];
  fake.setOnData((c) => replies.push(...c));
  await fake.write(encodeFrame(writeFrame([1, 0x28, 1, 1, 5])));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(toHex(Uint8Array.from(replies)), toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100c, status: STATUS.INVALID_FORMAT, data: Uint8Array.of(1) })));
  assert.equal(fake.currentProfile().moduleConfig(1).records.length, 40);
});

// --- Table et noms ---------------------------------------------------------------

test('table des réglages : ordre NayaFlow, bornes et défauts de l’interface, MODE en lecture seule', () => {
  const summary = (t) => settingDefs(t).map((d) => `${d.index}:${d.control}:${d.min}-${d.max}:${d.defaultValue}`);
  assert.deepEqual(summary(MODULE_TYPE.TOUCH), ['1:slider:1-100:50', '0:slider:1-100:10', '2:slider:1-100:50', '3:toggle:0-1:1', '4:readonly:null-null:null']);
  assert.deepEqual(summary(MODULE_TYPE.TRACK), ['1:slider:1-100:10', '0:slider:1-100:10', '2:slider:1-100:50', '3:toggle:0-1:1', '4:readonly:null-null:null']);
  assert.deepEqual(summary(MODULE_TYPE.TUNE), [
    '1:slider:1-100:10',
    '0:slider:1-100:10',
    '2:slider:1-100:50',
    '3:toggle:0-1:1',
    '5:slider:5-170:72',
    '6:slider:0-100:75',
    '7:toggle:0-1:1',
    '4:readonly:null-null:null',
  ]);
  assert.deepEqual(settingDefs(MODULE_TYPE.EMPTY), []);
  assert.deepEqual(settingWriteProblems({ configIndex: 1, typeByte: 0, index: 0x01, value: 50 }), []);
});

test('noms des emplacements de gestes, par type', () => {
  assert.equal(gestureSlotName(MODULE_TYPE.TOUCH, 0x05), 'TAP_1');
  assert.equal(gestureSlotName(MODULE_TYPE.TOUCH, 0x1e), 'RIGHT_4');
  assert.equal(gestureSlotName(MODULE_TYPE.TOUCH, 0x1f), null);
  assert.equal(gestureSlotLabel(MODULE_TYPE.TOUCH, 0x11), 'Pincer, 2 doigts');
  assert.equal(gestureSlotLabel(MODULE_TYPE.TOUCH, 0x0d), 'Balayage vers le haut, 2 doigts');
  assert.equal(gestureSlotName(MODULE_TYPE.TRACK, 0x05), 'UP');
  assert.equal(gestureSlotName(MODULE_TYPE.TRACK, 0x0e), 'BUTTON_4');
  assert.equal(gestureSlotName(MODULE_TYPE.TRACK, 0x10), null);
  assert.equal(gestureSlotLabel(MODULE_TYPE.TRACK, 0x12), 'sans nom (rôle inconnu)');
  assert.equal(gestureSlotName(MODULE_TYPE.TUNE, 0x08), 'TAP_1');
  assert.equal(gestureSlotName(MODULE_TYPE.TUNE, 0x14), 'PINCH_IN_2');
  assert.equal(gestureSlotName(MODULE_TYPE.TUNE, 0x23), 'COUNTER_CLOCKWISE_ROTATE');
  assert.equal(gestureSlotLabel(MODULE_TYPE.TUNE, 0x22), 'Molette, sens horaire');
  assert.equal(moduleRecordName(MODULE_TYPE.TUNE, 0x05), 'TICK_ANGLE');
  assert.equal(moduleRecordName(MODULE_TYPE.TOUCH, 0x04), 'MODE');
  assert.equal(moduleRecordName(MODULE_TYPE.TOUCH, 0x05), 'TAP_1');
});

// --- Modèle de l'interface ---------------------------------------------------------

test('interface : liste des configs Touch, Track, Tune puis vide ; config par défaut = Touch', () => {
  const entries = moduleConfigEntries(reads[0]);
  assert.deepEqual(entries.map((e) => e.label), ['Touch — config 1', 'Track — config 2', 'Tune — config 3', 'Config 0 — vide']);
  assert.equal(defaultModuleConfig(reads[0]), 1);
  // Types fabriqués : l'ordre suit le type, pas l'index.
  assert.deepEqual(moduleConfigEntries(withListTypes(reads[0], { 1: 2, 3: 0 })).map((e) => e.index), [3, 2, 1, 0]);
});

test('interface : lignes de réglages (valeur, lue, modifiée, angle), Reset = valeur lue', () => {
  const ref = reads[0];
  let target = applySetting(ref, ref, 3, 0x05, 100);
  target = applySetting(ref, target, 3, 0x07, 0);
  const rows = settingRows({ reference: ref, target, configIndex: 3, chosenTicks: 100 });
  const byIndex = new Map(rows.map((r) => [r.index, r]));
  assert.deepEqual(rows.map((r) => r.index), [1, 0, 2, 3, 5, 6, 7, 4]);
  const ticks = byIndex.get(5);
  assert.deepEqual([ticks.value, ticks.angle, ticks.readValue, ticks.readAngle, ticks.modified], [100, 3, 36, 10, true]);
  // Sans le nombre choisi (ou s'il ne correspond plus à l'angle) : affichage depuis l'angle.
  assert.equal(settingRows({ reference: ref, target, configIndex: 3 }).find((r) => r.index === 5).value, 120);
  assert.equal(settingRows({ reference: ref, target, configIndex: 3, chosenTicks: 90 }).find((r) => r.index === 5).value, 120);
  assert.deepEqual([byIndex.get(7).byte, byIndex.get(7).readByte, byIndex.get(7).modified], [0, 1, true]);
  assert.equal(byIndex.get(4).control, 'readonly');
  assert.equal(byIndex.get(4).editable, false);
  assert.equal(byIndex.get(1).modified, false);

  // Reset : recopie la lecture, même hors des bornes de NayaFlow.
  const reset = resetSetting(ref, target, 3, 0x05);
  assert.equal(reset.moduleConfig(3).records[5].value, 10);
  assert.deepEqual(diffToWritePlan(ref, resetSetting(ref, reset, 3, 0x07)), []);
  const weird = withConfigRecord(ref, 1, 0x00, Uint8Array.of(0x00, 1, 1, 0)); // 0 : hors bornes 1-100
  const row = settingRows({ reference: weird, target: weird, configIndex: 1 }).find((r) => r.index === 0);
  assert.match(row.warning, /hors des bornes 1-100/);
  const moved = applySetting(weird, weird, 1, 0x00, 40);
  assert.deepEqual(diffToWritePlan(weird, resetSetting(weird, moved, 1, 0x00)), []);
});

test('interface : gestes en lecture seule, nommés, emplacements vides à part', () => {
  const rows = gestureRows({ reference: reads[0], target: reads[0], configIndex: 3 });
  assert.equal(rows[0].index, 0x08);
  assert.equal(rows[0].name, 'TAP_1');
  assert.equal(rows[0].label, 'Appui, 1 doigt');
  assert.equal(rows[0].action, 'LCTRL+SPACE');
  const empty = rows.filter((r) => r.empty);
  assert.deepEqual(empty.map((r) => r.index), [0x24, 0x25, 0x26, 0x27]);
  assert.ok(empty.every((r) => r.action === 'emplacement vide'));
  assert.ok(!rows.some((r) => /bluetooth/i.test(r.action)));
  const track = gestureRows({ reference: reads[0], target: reads[0], configIndex: 2 });
  assert.equal(track.find((r) => r.index === 0x0b).label, 'Bouton 1');
  assert.match(track.find((r) => r.index === 0x05).action, /^Souris : déplacement Y -1$/);
  assert.equal(gestureRows({ reference: reads[0], target: reads[0], configIndex: 0 }).length, 0);
});

test('interface : le nombre de crans choisi n’est plus affiché une fois écrit (l’octet lu fait foi)', () => {
  const ref = reads[0]; // Tune : angle 10 (36 crans)
  const target = applySetting(ref, ref, 3, 0x05, 100); // angle 3
  const ticks = (reference, t, chosen) => settingRows({ reference, target: t, configIndex: 3, chosenTicks: chosen }).find((r) => r.index === 5);
  assert.equal(ticks(ref, target, 100).value, 100); // modifié, non écrit : le choix est affiché
  // Après un flash réussi, la relecture devient la référence et la cible : plus de modification.
  const readback = target.clone();
  const row = ticks(readback, readback, 100);
  assert.equal(row.modified, false);
  assert.equal(row.value, 120); // Math.floor(360 / 3)
  // Choisir 110 crans (même angle 3) sur cette lecture n'écrit rien et affiche la lecture.
  const same = applySetting(readback, readback, 3, 0x05, 110);
  assert.deepEqual(diffToWritePlan(readback, same), []);
  assert.equal(ticks(readback, same, 110).value, 120);
});

test('interface : 170 crans → angle 2 → relu, affiché 170 (dans les bornes du curseur)', () => {
  const ref = reads[0];
  const target = applySetting(ref, ref, 3, 0x05, 170);
  assert.equal(target.moduleConfig(3).records[5].value, 2);
  const row = settingRows({ reference: target, target, configIndex: 3 }).find((r) => r.index === 5);
  assert.deepEqual([row.value, row.angle, row.warning], [170, 2, null]);
  assert.ok(row.value <= row.def.max && row.value >= row.def.min);
});


// Non-régression sur le premier flash réel de réglage fait avec cet outil
// (26/11/2026, Create Left, firmware 0.3.41.0) : vitesse du pointeur Touch
// (config 1, index 0x00) passée de 1 à 2, puis remise à 1. Trames d'écriture et
// accusés repris du journal de la page ; ils ne contiennent aucun UUID.
const REAL_SETTING_FLASH = {
  write: 'aa 00 50 00 30 08 10 0c 00 01 00 01 01 02 1f 04',
  restore: 'aa 00 50 00 30 08 10 0c 00 01 00 01 01 01 1c 04',
  ack: 'aa 50 00 00 30 04 10 0c 00 01 1d 04',
};

test('flash réel de réglage : le plan reproduit les trames écrites sur le vrai clavier', () => {
  const two = setModuleSetting(base, 1, 0x00, 2);
  assert.deepEqual(frames(diffToWritePlan(base, two), base), [REAL_SETTING_FLASH.write]);
  assert.deepEqual(frames(diffToWritePlan(two, base), two), [REAL_SETTING_FLASH.restore]);
  const ack = decodeFrame(Uint8Array.from(REAL_SETTING_FLASH.ack.split(' '), (h) => parseInt(h, 16)));
  assert.deepEqual(
    { src: ack.src, id: ack.id, cmd: ack.cmd, status: ack.status, data: toHex(ack.data) },
    { src: 0x50, id: 0, cmd: 0x100c, status: 0, data: '01' },
  );
});
