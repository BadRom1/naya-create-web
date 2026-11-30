// Effet LED de chaque couche (octet d'effet de la liste des couches) : rejeu
// de la capture strace-effets.txt (fixture `effets`, 30/11/2026 09:27-09:31 :
// couche 2 passée en Breathe, Spectrum, Swirl puis Solid dans NayaFlow, chaque
// WRITE LAYER LIST suivie d'une relecture), plan, liste blanche, flash bout en
// bout sur le faux clavier et modèle de l'onglet LED.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, fromHex, toHex } from '../src/protocol/bytes.js';
import { encodeFrame } from '../src/protocol/frame.js';
import { decodeAction, encodeKey, encodeRgb } from '../src/protocol/records.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { PlanError, compareProfiles, diffToWritePlan, setKey, setLayerEffect, setLedValues } from '../src/model/profile.js';
import { LAYER_EFFECTS, layerEffectName, layerEffectProblems } from '../src/model/layer-effects.js';
import { applyLayerEffect, layerEffectModel, resetLayerEffect } from '../src/ui/led-editor-model.js';
import { Session, planToFrames, writeContext } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { layerListEpisodes, loadFixture, readEpisodes, withLayerList } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
const eps = layerListEpisodes('effets');
const READS = eps.filter((e) => e.kind === 'read').map((e) => withLayerList(base, e.listStream));
const WRITES = eps.filter((e) => e.kind === 'write');
const frames = (plan, device) => planToFrames(plan, writeContext(device)).map((f) => toHex(f));
const effects = (p) => p.layerList.entries.map((e) => e.effect);
// Accusé capturé (identique pour les 4 écritures) : DATA = 00.
const CAPTURED_ACK = 'aa 50 00 00 30 04 10 02 00 00 12 04';
// Début de la trame capturée jusqu'au nom (l'UUID, anonymisé dans la fixture, suit).
const writeHead = (effect) => `aa 00 50 00 30 18 10 02 00 00 02 02 0${effect} 10`;

/** Contexte de liste blanche d'une écriture calculée depuis `device`. */
const ctxOf = (device) => ({ writeEnabled: true, ...writeContext(device) });
const listWrite = (data) => ({ src: 0x00, dst: 0x50, id: 0, type: 0x30, cmd: 0x1002, status: 0, data: Uint8Array.from(data) });

// --- Fixture et décodage ----------------------------------------------------------

test('fixture effets : 6 lectures et 4 écritures accusées, en alternance', () => {
  assert.deepEqual(eps.map((e) => e.kind), ['read', 'read', 'write', 'read', 'write', 'read', 'write', 'read', 'write', 'read']);
  for (const w of WRITES) assert.equal(w.ack, CAPTURED_ACK);
  assert.equal(toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x1002, status: 0, data: Uint8Array.of(0) })), CAPTURED_ACK);
});

test('décodage de la liste réelle : index, order_id, effet et nom de 16 octets', () => {
  const [first] = READS;
  assert.deepEqual(
    first.layerList.entries.map((e) => [e.index, e.orderId, e.effect, e.name.length]),
    [[0, 0, 0, 16], [1, 1, 0, 16], [2, 2, 0, 16]],
  );
  // `orderId` et `effect` sont les octets b1 et b2 de l'entrée.
  for (const e of first.layerList.entries) assert.deepEqual([e.orderId, e.effect], [e.b1, e.b2]);
  // Couche 2 : Solid → Breathe → Spectrum → Swirl → Solid ; couches 0 et 1 jamais touchées.
  assert.deepEqual(READS.map(effects), [[0, 0, 0], [0, 0, 0], [0, 0, 1], [0, 0, 2], [0, 0, 3], [0, 0, 0]]);
});

test('table des effets : 0 Solid, 1 Breathe, 2 Spectrum, 3 Swirl (≠ ordre de LED_EFFECT_SELECT)', () => {
  assert.deepEqual(LAYER_EFFECTS.map((e) => [e.value, e.name]), [[0, 'Solid'], [1, 'Breathe'], [2, 'Spectrum'], [3, 'Swirl']]);
  // L'action LED_EFFECT_SELECT range les effets autrement : les deux tables ne se confondent pas.
  assert.equal(decodeAction(encodeRgb(0x0d, 2)).label, 'LED : LED_EFFECT_SELECT SWIRL');
  assert.equal(decodeAction(encodeRgb(0x0d, 3)).label, 'LED : LED_EFFECT_SELECT SPEC');
  assert.equal(layerEffectName(2), 'Spectrum');
  assert.equal(layerEffectName(7), 'inconnu (7)');
  for (const v of [0, 1, 2, 3]) assert.deepEqual(layerEffectProblems(v), []);
  for (const v of [4, -1, 1.5, 255, null]) assert.equal(layerEffectProblems(v).length, 1);
});

// --- Plan ---------------------------------------------------------------------------

// Portée : les trames de la fixture portent un UUID anonymisé et un CHK recalculé
// par encodeFrame. Ce test prouve l'en-tête, l'index, l'order_id, l'effet, le
// len et le nom (fictif) écrits par NayaFlow, pas le CHK réel de la capture ;
// seul l'accusé est comparé aux octets réels.
test('les 4 écritures de NayaFlow reproduites (UUID anonymisé, CHK recalculé) depuis la lecture qui précède', () => {
  const wanted = [1, 2, 3, 0];
  WRITES.forEach((w, i) => {
    const before = READS[i + 1];
    const after = READS[i + 2];
    const target = setLayerEffect(before, 2, wanted[i]);
    const plan = diffToWritePlan(before, target);
    assert.equal(plan.length, 1);
    assert.deepEqual([plan[0].cmd, plan[0].index], [0x1002, 0]);
    assert.deepEqual(frames(plan, before), [w.hex]);
    assert.ok(w.hex.startsWith(writeHead(wanted[i])), w.hex);
    assert.match(plan[0].description, new RegExp(`couche 2 ${layerEffectName(effects(before)[2])} → ${layerEffectName(wanted[i])}`));
    // La relecture capturée est égale à la cible.
    assert.deepEqual(compareProfiles(target, after), []);
    // Et la lecture d'avant en diffère sur la liste des couches seulement.
    assert.deepEqual(compareProfiles(target, before).map((d) => d.area), ['layerList']);
  });
});

test('plan vide si l’effet réappliqué est celui lu', () => {
  for (const r of READS) {
    for (const e of r.layerList.entries) assert.deepEqual(diffToWritePlan(r, setLayerEffect(r, e.index, e.effect)), []);
  }
  const before = READS[1];
  assert.equal(applyLayerEffect(before, before, 2, 0), before);
  const changed = applyLayerEffect(before, before, 2, 3);
  assert.deepEqual(diffToWritePlan(before, applyLayerEffect(before, changed, 2, 0)), []);
  assert.deepEqual(diffToWritePlan(before, resetLayerEffect(before, changed, 2)), []);
});

test('ordre du plan : WRITE LAYER LIST en premier, puis couches, configs et cartes LED', () => {
  const before = READS[1];
  let t = setLedValues(before, 0, [0x05], [0x0e, 0x01, 0x64]);
  t = setKey(t, 1, 0x04, encodeKey({ usage: 0x05 }));
  t = setLayerEffect(t, 2, 1);
  t = setLayerEffect(t, 0, 3);
  const plan = diffToWritePlan(before, t);
  assert.deepEqual(plan.map((c) => [c.cmd, c.index]), [[0x1002, 0], [0x1004, 1], [0x100e, 0]]);
  // Une seule commande pour deux couches, entrées dans l'ordre de la liste.
  const list = plan[0].data;
  assert.equal(list.length, 1 + 2 * 20);
  assert.deepEqual([list[0], list[1], list[3], list[21], list[23]], [0, 0, 3, 2, 1]);
  assert.equal(frames(plan, before).length, 3);
});

test('plan refusé : effet non défini, order_id ou nom changé, couche ajoutée ou supprimée', () => {
  const before = READS[1];
  const raw = before.layerList.raw;
  const patched = (fn) => {
    const l = raw.slice();
    fn(l);
    return withLayerList(before, l);
  };
  const refuses = (t, re) => assert.throws(() => diffToWritePlan(before, t), (e) => e instanceof PlanError && re.test(errorMessage(e, 'fr')));
  refuses(patched((l) => (l[40 + 2] = 4)), /couche 2 : effet 4 non défini/);
  refuses(patched((l) => (l[20 + 1] = 2)), /seul l'effet est inscriptible/);
  refuses(patched((l) => (l[59] ^= 1)), /seul l'effet est inscriptible/);
  refuses(withLayerList(before, raw.slice(0, 40)), /ajout ou suppression de couche/);
  refuses(withLayerList(before, concatBytes(raw.slice(0, 40), [2, 0, 0, 0])), /seul l'effet est inscriptible/);
});

test('valeur d’effet inconnue lue : affichée, jamais écrite, sans bloquer les autres couches', () => {
  const l = READS[1].layerList.raw.slice();
  l[42] = 7; // couche 2 : effet 7 lu sur le clavier
  const device = withLayerList(base, l);
  const m = layerEffectModel({ reference: device, target: device, layer: 2 });
  assert.deepEqual([m.value, m.label, m.known, m.modified, m.readLabel], [7, 'inconnu (7)', false, false, 'inconnu (7)']);
  assert.throws(() => setLayerEffect(device, 2, 7), RangeError);
  // Une autre couche change : seule son entrée part.
  const t = applyLayerEffect(device, device, 0, 1);
  const plan = diffToWritePlan(device, t);
  assert.deepEqual(toHex(plan[0].data.subarray(0, 5)), '00 00 00 01 10');
  assert.equal(plan[0].data.length, 21);
  assert.doesNotThrow(() => frames(plan, device));
  // Couche 2 passée en Solid puis rétablie : la valeur lue (7) revient, plan vide.
  const solid = applyLayerEffect(device, device, 2, 0);
  assert.equal(layerEffectModel({ reference: device, target: solid, layer: 2 }).modified, true);
  const back = resetLayerEffect(device, solid, 2);
  assert.equal(layerEffectModel({ reference: device, target: back, layer: 2 }).value, 7);
  assert.deepEqual(diffToWritePlan(device, back), []);
});

test('setLayerEffect refuse un effet hors 0..3 et une couche absente de la liste', () => {
  const p = READS[1];
  for (const v of [4, -1, 1.5, '1']) assert.throws(() => setLayerEffect(p, 2, v), fr(/effet de couche refusé/));
  assert.throws(() => setLayerEffect(p, 5, 1), fr(/couche 5 absente/));
  // order_id et nom gardés tels que lus.
  const t = setLayerEffect(p, 1, 2);
  const [a, b] = [p.layerList.entries[1], t.layerList.entries[1]];
  assert.deepEqual([b.index, b.orderId, toHex(b.name), b.effect], [a.index, a.orderId, toHex(a.name), 2]);
});

// --- Modèle de l'onglet LED -----------------------------------------------------------

test('modèle de l’onglet LED : effet, valeur lue, modification et options', () => {
  const ref = READS[1];
  const m0 = layerEffectModel({ reference: ref, target: ref, layer: 2 });
  assert.deepEqual([m0.value, m0.label, m0.known, m0.modified, m0.readValue], [0, 'Solid', true, false, 0]);
  assert.deepEqual(m0.options.map((o) => o.name), ['Solid', 'Breathe', 'Spectrum', 'Swirl']);
  const t = applyLayerEffect(ref, ref, 2, 3);
  const m1 = layerEffectModel({ reference: ref, target: t, layer: 2 });
  assert.deepEqual([m1.value, m1.label, m1.modified, m1.readLabel], [3, 'Swirl', true, 'Solid']);
  assert.equal(layerEffectModel({ reference: ref, target: t, layer: 0 }).modified, false);
  assert.equal(layerEffectModel({ reference: ref, target: ref, layer: 9 }), null);
  assert.throws(() => applyLayerEffect(ref, ref, 2, 4), RangeError);
  assert.equal(resetLayerEffect(ref, ref, 2), ref);
});

// --- Liste blanche ----------------------------------------------------------------------

test('fixture effets : toutes les trames H>K passent la liste blanche avec la lecture qui précède', () => {
  let device = null;
  let reads = 0;
  let n = 0;
  for (const f of loadFixture('effets')) {
    if (f.dir === 'K>H' && f.frame.cmd === 0x1001) device = READS[reads++];
    if (f.dir !== 'H>K') continue;
    assertAllowed(f.frame, device ? ctxOf(device) : {});
    n++;
  }
  assert.equal(n, 10);
});

test('liste blanche : WRITE LAYER LIST refusée hors des entrées lues ou avec un effet indéfini', () => {
  const device = READS[1];
  const ctx = ctxOf(device);
  const entry = (i) => device.layerList.entries[i].raw;
  const withEffect = (i, effect) => {
    const r = entry(i).slice();
    r[2] = effect;
    return r;
  };
  const ok = concatBytes(0, withEffect(2, 1));
  assertAllowed(listWrite(ok), ctx);
  assertAllowed(listWrite(concatBytes(0, withEffect(0, 3), withEffect(2, 2))), ctx);
  const deny = (data, re, c = ctx) => assert.throws(() => assertAllowed(listWrite(data), c), (e) => e instanceof WhitelistError && re.test(errorMessage(e, 'fr')));
  deny(concatBytes(0, withEffect(2, 4)), /effet 4 non défini/);
  const unknown = withEffect(2, 1);
  unknown[0] = 5;
  deny(concatBytes(0, unknown), /couche 5 absente de la liste lue/);
  const renamed = withEffect(2, 1);
  renamed[19] ^= 0xff;
  deny(concatBytes(0, renamed), /nom différent/);
  const reordered = withEffect(2, 1);
  reordered[1] = 0;
  deny(concatBytes(0, reordered), /order_id/);
  deny([0], /DATA sans entrée/);
  deny(concatBytes(0, withEffect(2, 1), withEffect(2, 2)), /couche 2 en double/);
  deny(concatBytes(0, withEffect(2, 1).subarray(0, 12)), /tronquée/);
  deny(concatBytes(1, withEffect(2, 1)), /DATA\[0\]/);
  // Suppression d'une couche ([i] 00 00 00) : longueur différente de celle lue.
  deny([0, 0, 0, 0, 0], /len 0 au lieu de 16/);
  deny(ok, /liste des couches non lue/, { writeEnabled: true });
  deny(ok, /écriture non activée/, { ...ctx, writeEnabled: false });
});

// --- Flash bout en bout ------------------------------------------------------------------

test('flash de l’effet sur le faux clavier : trame capturée, accusé 00, relecture identique', async () => {
  const fake = new FakeKeyboard({ profile: READS[1], seed: 11 });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  const t = applyLayerEffect(session.profile, session.profile, 2, 1);
  const plan = diffToWritePlan(session.profile, t);
  const sim = await session.flash(plan, { simulate: true });
  assert.deepEqual(sim.frames, [WRITES[0].hex]);
  const before = fake.received.length;
  const report = await session.flash(plan, { target: t });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(report.written.map((w) => [w.frame, w.ack]), [[WRITES[0].hex, CAPTURED_ACK]]);
  const sent = fake.received.slice(before);
  assert.equal(toHex(sent[0].raw), WRITES[0].hex);
  assert.ok(sent.slice(1).some((f) => f.type === 0x30 && f.cmd === 0x1001), 'liste des couches relue');
  assert.deepEqual(effects(session.profile), [0, 0, 1]);
  assert.deepEqual(effects(fake.currentProfile()), [0, 0, 1]);
});

test('flash : une relecture qui n’a pas le nouvel effet est un échec (l’effet est comparé)', async () => {
  const fake = new FakeKeyboard({ profile: READS[1], seed: 12 });
  // Le faux clavier accuse sans appliquer : la relecture garde Solid.
  fake.injectFault({ kind: 'bad-ack-data', type: 0x30, cmd: 0x1002, data: [0] });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();
  const t = setLayerEffect(session.profile, 2, 2);
  const report = await session.flash(diffToWritePlan(session.profile, t), { target: t });
  assert.equal(report.ok, false);
  assert.equal(report.verification.identical, false);
  assert.deepEqual(report.verification.differences.map((d) => d.area), ['layerList']);
  assert.equal(session.canWrite(), false);
});

test('faux clavier : WRITE LAYER LIST avec un effet 9 refusée (INVALID FORMAT), rien n’est appliqué', async () => {
  // La liste blanche de Session ne peut pas être contournée proprement : on parle au faux clavier directement.
  const fake = new FakeKeyboard({ profile: READS[1], seed: 14 });
  const replies = [];
  fake.setOnData((c) => replies.push(...c));
  const r = READS[1].layerList.entries[2].raw.slice();
  r[2] = 9;
  await fake.write(encodeFrame(listWrite(concatBytes(0, r))));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(replies[8], 0x14, toHex(Uint8Array.from(replies))); // STATUS INVALID FORMAT
  assert.deepEqual(effects(fake.currentProfile()), [0, 0, 0]);
});

test('faux clavier : WRITE LAYER LIST qui renomme une couche refusée (INVALID FORMAT)', async () => {
  const fake = new FakeKeyboard({ profile: READS[1], seed: 13 });
  const replies = [];
  fake.setOnData((c) => replies.push(...c));
  const r = READS[1].layerList.entries[2].raw.slice();
  r[2] = 1;
  r[19] ^= 0xff;
  await fake.write(encodeFrame(listWrite(concatBytes(0, r))));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(replies[8], 0x14, toHex(Uint8Array.from(replies))); // STATUS INVALID FORMAT
  assert.deepEqual(effects(fake.currentProfile()), [0, 0, 0]);
});

test('fixture : trame d’écriture cohérente avec sa lecture (UUID anonymisé, CHK recalculé, pas le CHK réel)', () => {
  // Contrôle indépendant du plan : même DATA que la fixture, cadrée par encodeFrame.
  // Le CHK comparé est celui recalculé par l'extracteur, pas celui de la capture.
  const w = WRITES[0];
  const data = concatBytes(0, READS[1].layerList.entries[2].raw.slice(0, 2), 1, READS[1].layerList.entries[2].raw.slice(3));
  assert.equal(toHex(encodeFrame(listWrite(data))), w.hex);
  assert.deepEqual(fromHex(w.hex).length, 32);
});
