// Couleurs des LED : encodage [H lo][H hi][S] (teinte et saturation tronquées,
// luminosité jamais transmise), rejeu de la capture strace-couleurs.txt
// (fixture `couleurs`, 26/11/2026 18:19 : LED 0x45-0x47 de la carte 2 changées
// dans NayaFlow, qui a aussi réécrit les configs 2 et 3), modèle de l'onglet LED
// (jamais de réécriture d'une LED non modifiée), flash bout en bout sur le faux clavier.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fromHex, toHex } from '../src/protocol/bytes.js';
import { MAX_DATA, decodeFrame, encodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { LED_PER_COMMAND, Profile, diffToWritePlan, setLedValues } from '../src/model/profile.js';
import { moduleConfigTypes } from '../src/model/module-settings.js';
import {
  LED_BARS,
  LED_LAST,
  decodeLedValue,
  encodeLedColor,
  ledValueProblems,
  ledValueToHex,
  normalizeHexColor,
} from '../src/model/led-colors.js';
import { allLedIndices, applyLedColor, applyLedColorToAllMaps, ledMapModel, resetLeds } from '../src/ui/led-editor-model.js';
import { ledGroups } from '../src/ui/format.js';
import { Session, planToFrames } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { loadFixture, moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
const eps = moduleEpisodes('couleurs');
const [BEFORE, AFTER] = eps.filter((e) => e.kind === 'read').map((r) => withModuleRead(base, r));
const FLASHES = eps.filter((e) => e.kind === 'write');
const frames = (plan, device = BEFORE) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));
const ackOf = (cmd, index) => toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd, status: 0, data: Uint8Array.of(index) }));
const hx = (u) => toHex(u);
const LED_COUNT = LED_LAST + 1;

// Trame capturée (18:19:52) : WRITE LED MAP DATA, carte 2, LED 0x45 = #8000FF, 0x46 = #FF8080, 0x47 = #FF0000.
const CAPTURED_LED_WRITE = 'aa 00 50 00 30 10 10 0e 00 02 45 0e 01 64 46 00 00 31 47 00 00 64 66 04';
const CAPTURED_LED_DATA = '02 45 0e 01 64 46 00 00 31 47 00 00 64';

/** `BEFORE` avec seulement les cartes LED de `AFTER` (les configs restent celles d'avant). */
const ledOnly = (before, after) => Profile.fromStreams({ ...before.streams(), ledMaps: after.streams().ledMaps });

// --- Fixture --------------------------------------------------------------------

test('fixture couleurs : 2 lectures (3 cartes LED de 136 LED), 1 flash de 3 écritures accusées', () => {
  assert.deepEqual(eps.map((e) => e.kind), ['read', 'write', 'read']);
  for (const r of [BEFORE, AFTER]) {
    assert.deepEqual(r.ledMaps.map((m) => [m.index, m.records.length]), [[0, LED_COUNT], [1, LED_COUNT], [2, LED_COUNT]]);
    for (const m of r.ledMaps) assert.deepEqual(m.records.map((x) => x.index), Array.from({ length: LED_COUNT }, (_, i) => i));
  }
  const [flash] = FLASHES;
  assert.deepEqual(flash.frames.map((f) => [f.frame.cmd, f.frame.data[0]]), [[0x100c, 2], [0x100c, 3], [0x100e, 2]]);
  for (const f of flash.frames) assert.equal(f.ack, ackOf(f.frame.cmd, f.frame.data[0]));
  assert.equal(flash.frames[2].hex, CAPTURED_LED_WRITE);
  assert.equal(flash.frames[2].ack, 'aa 50 00 00 30 04 10 0e 00 02 1c 04');
  // Avant : toutes les LED à 26 00 64 ; après : seules 0x45-0x47 de la carte 2 ont changé.
  for (const m of BEFORE.ledMaps) assert.deepEqual(ledGroups(m.records).map((g) => [g.value, g.count]), [['26 00 64', LED_COUNT]]);
  const changed = AFTER.ledMaps.flatMap((m) => m.records.filter((r) => hx(r.value) !== '26 00 64').map((r) => [m.index, r.index, hx(r.value)]));
  assert.deepEqual(changed, [[2, 0x45, '0e 01 64'], [2, 0x46, '00 00 31'], [2, 0x47, '00 00 64']]);
});

test('fixture couleurs : toutes les trames H>K passent la liste blanche', () => {
  const ctx = { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(BEFORE) };
  let n = 0;
  for (const f of loadFixture('couleurs')) {
    if (f.dir !== 'H>K') continue;
    assertAllowed(f.frame, ctx);
    n++;
  }
  assert.equal(n, 31);
});

// --- Plan --------------------------------------------------------------------------

test('couleurs : le plan (lecture avant → relecture après) reproduit le flash de NayaFlow à l’octet près', () => {
  assert.deepEqual(frames(diffToWritePlan(BEFORE, AFTER)), FLASHES[0].frames.map((f) => f.hex));
  // Cartes LED seules : une seule commande 0x100E, trame capturée.
  const plan = diffToWritePlan(BEFORE, ledOnly(BEFORE, AFTER));
  assert.equal(plan.length, 1);
  assert.equal(plan[0].cmd, 0x100e);
  assert.equal(hx(plan[0].data), CAPTURED_LED_DATA);
  assert.deepEqual(frames(plan), [CAPTURED_LED_WRITE]);
  assert.deepEqual(diffToWritePlan(AFTER, AFTER.clone()), []);
});

test('couleurs : la même trame depuis le modèle de l’onglet LED (#8000FF, #FF8080, #FF0000 sur 0x45-0x47, carte 2)', () => {
  let t = applyLedColor(BEFORE, BEFORE, 2, [0x45], '#8000FF');
  t = applyLedColor(BEFORE, t, 2, [0x46], '#FF8080');
  t = applyLedColor(BEFORE, t, 2, [0x47], '#ff0000');
  assert.deepEqual(frames(diffToWritePlan(BEFORE, t)), [CAPTURED_LED_WRITE]);
  assert.equal(toHex(t.ledMap(2).records.map((r) => r.raw).reduce((a, b) => new Uint8Array([...a, ...b]))), toHex(AFTER.ledMap(2).records.map((r) => r.raw).reduce((a, b) => new Uint8Array([...a, ...b]))));
  assert.deepEqual(diffToWritePlan(ledOnly(BEFORE, AFTER), t), []);
  // La lecture n'est pas modifiée par l'édition.
  assert.equal(hx(BEFORE.ledMap(2).records[0x45].value), '26 00 64');
  // Modèle : LED modifiées, couleurs affichées à pleine luminosité.
  const m = ledMapModel({ reference: BEFORE, target: t, mapIndex: 2 });
  const row = (i) => m.keys.find((r) => r.index === i);
  assert.deepEqual([0x44, 0x45, 0x46, 0x47].map((i) => [row(i).hex, row(i).bytes, row(i).modified]), [
    ['#ffa200', '26 00 64', false],
    ['#8000ff', '0e 01 64', true],
    ['#ff8282', '00 00 31', true],
    ['#ff0000', '00 00 64', true],
  ]);
});

// --- Encodage ----------------------------------------------------------------------

test('encodage : vecteurs de la capture et de la formule (troncatures, gris, casse)', () => {
  const vectors = [
    // Capture 18:19:52.
    ['#8000FF', '0e 01 64'], // H = 270,1 → 270
    ['#FF8080', '00 00 31'], // S = 49,8 → 49
    ['#FF0000', '00 00 64'],
    // Formule (luminosité ignorée, gris à 00 00 00).
    ['#800000', '00 00 64'],
    ['#808080', '00 00 00'],
    ['#FFFFFF', '00 00 00'],
    ['#000000', '00 00 00'],
    // Troncatures de la teinte.
    ['#FF8000', '1e 00 64'], // 30,1 → 30
    ['#00FF80', '96 00 64'], // 150,1 → 150
    ['#FF0001', '67 01 64'], // −0,24 + 360 = 359,76 → 359
    ['#26a2ff', 'cd 00 55'], // H 205,6 → 205, S 85,1 → 85
    // Presque gris : la teinte est calculée, la saturation tronquée à 0.
    ['#fffeff', '2c 01 00'], // H 300, S 0,39 → 0
    // Saturation en flottants, dans l'ordre (max − min) / max × 100 : 29/100 × 100 = 28,999… → 28.
    ['#644747', '00 00 1c'],
    ['#ff0000'.toUpperCase(), '00 00 64'],
    ['ff8080', '00 00 31'],
  ];
  for (const [color, bytes] of vectors) assert.equal(hx(encodeLedColor(color)), bytes, color);
  assert.deepEqual(decodeLedValue(Uint8Array.of(0x0e, 0x01, 0x64)), { hue: 270, saturation: 100 });
  assert.equal(normalizeHexColor(' #AbCdEf '), '#abcdef');
  for (const bad of ['', '#fff', '#gggggg', null, '#1234567']) assert.throws(() => encodeLedColor(bad), RangeError);
});

test('affichage : HSV(H, S, 100 %), et réencodage identique de toute valeur atteignable', () => {
  assert.equal(ledValueToHex(Uint8Array.of(0x0e, 0x01, 0x64)), '#8000ff');
  assert.equal(ledValueToHex(Uint8Array.of(0, 0, 0x64)), '#ff0000');
  assert.equal(ledValueToHex(Uint8Array.of(0, 0, 0)), '#ffffff');
  assert.equal(ledValueToHex(Uint8Array.of(0x26, 0, 0x64)), '#ffa200');
  // Toutes les couleurs dont le canal maximal vaut 255 : la valeur affichée se réencode à l'identique.
  const seen = new Map();
  const h2 = (n) => n.toString(16).padStart(2, '0');
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      for (const [r, g, bl] of [[255, a, b], [a, 255, b], [a, b, 255]]) {
        const v = encodeLedColor(`#${h2(r)}${h2(g)}${h2(bl)}`);
        seen.set(hx(v), v);
      }
    }
  }
  assert.ok(seen.size > 30000, `${seen.size} valeurs`);
  for (const [k, v] of seen) {
    assert.deepEqual(ledValueProblems(v), [], k);
    assert.equal(hx(encodeLedColor(ledValueToHex(v))), k);
  }
});

test('valeurs inscriptibles : teinte 0..359, saturation 0..100, gris = 00 00 00', () => {
  assert.deepEqual(ledValueProblems(Uint8Array.of(0x67, 0x01, 0x64)), []);
  assert.match(ledValueProblems(Uint8Array.of(0x68, 0x01, 0x64)).join(), /teinte 360° hors 0\.\.359/);
  assert.match(ledValueProblems(Uint8Array.of(0, 0, 101)).join(), /saturation 101 hors 0\.\.100/);
  assert.match(ledValueProblems(Uint8Array.of(0, 0)).join(), /3 octets/);
  assert.throws(() => setLedValues(BEFORE, 2, [0x45], [0xff, 0xff, 0xff]), fr(/couleur de LED refusée/));
  assert.throws(() => setLedValues(BEFORE, 7, [0x45], [0, 0, 0x64]), fr(/carte LED 7 inexistante/));
  assert.throws(() => setLedValues(BEFORE, 2, [0x88], [0, 0, 0x64]), fr(/absent/));
});

// --- Modèle de l'onglet LED : jamais de réécriture d'une LED non modifiée ---------------

test('ouvrir l’onglet et réappliquer chaque couleur affichée (touches, autres LED, barres) → plan vide, sur chaque lecture', () => {
  // Lectures des captures et une carte riche en couleurs peu saturées (dont des valeurs non atteignables à pleine luminosité).
  const odd = setLedValues(setLedValues(BEFORE, 1, [0x00, 0x01, 0x58], [0x05, 0x00, 0x01]), 1, [0x02, 0x70], [0x2d, 0x01, 0x02]);
  const reads = [base, BEFORE, AFTER, ...readEpisodes('retour').map((e) => e.profile), odd];
  let n = 0;
  for (const read of reads) {
    for (const { index } of read.ledMaps) {
      const m = ledMapModel({ reference: read, target: read, mapIndex: index });
      assert.equal(m.keys.length, 74);
      assert.equal(m.others.length, 14);
      let t = read;
      for (const r of [...m.keys, ...m.others]) {
        assert.equal(r.modified, false);
        t = applyLedColor(read, t, index, [r.index], r.hex);
        n++;
      }
      // Barre uniforme : réappliquer sa couleur ne change rien (une barre « mixte » prendrait la couleur partout).
      for (const b of m.bars) if (!b.mixed) t = applyLedColor(read, t, index, b.indices, b.hex);
      assert.equal(t, read, `carte ${index}`);
      assert.deepEqual(diffToWritePlan(read, t), []);
      assert.equal(resetLeds(read, read, index, [0, 1, 0x58]), read);
    }
  }
  assert.ok(n > 1000);
  // Valeur non atteignable à pleine luminosité : réappliquer la couleur affichée ne la réencode pas.
  assert.notEqual(hx(encodeLedColor(ledValueToHex(Uint8Array.of(0x05, 0, 0x01)))), '05 00 01');
  const shown = ledMapModel({ reference: odd, target: odd, mapIndex: 1 }).keys[0].hex;
  assert.equal(applyLedColor(odd, odd, 1, [0x00], shown), odd);
});

test('barre lumineuse : une couleur pour les 24 LED, une seule commande, LED déjà à cette couleur non réécrites', () => {
  assert.deepEqual(LED_BARS.map((b) => [b.first, b.last, b.indices.length, b.position]), [[0x58, 0x6f, 24, 88], [0x70, 0x87, 24, 89]]);
  // Les deux barres couvrent exactement 0x58..0x87 (fin de la carte), sans recouvrement.
  assert.equal(LED_COUNT, 136);
  assert.deepEqual(LED_BARS.flatMap((b) => b.indices), Array.from({ length: LED_LAST - 0x57 }, (_, i) => 0x58 + i));
  const [bar1, bar2] = LED_BARS;
  let t = applyLedColor(AFTER, AFTER, 0, bar1.indices, '#00FF80');
  let plan = diffToWritePlan(AFTER, t);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].cmd, 0x100e);
  assert.equal(plan[0].data.length, 1 + 24 * 4);
  assert.deepEqual([...plan[0].data].filter((_, i) => i % 4 === 1), bar1.indices);
  assert.equal(hx(plan[0].data.subarray(0, 5)), '00 58 96 00 64');
  const m = ledMapModel({ reference: AFTER, target: t, mapIndex: 0 });
  assert.deepEqual([m.bars[0].hex, m.bars[0].mixed, m.bars[0].modified, m.bars[1].modified], ['#00ff80', false, true, false]);
  // Les deux barres : 48 enregistrements dans une même commande (193 octets ≤ 242).
  t = applyLedColor(AFTER, t, 0, bar2.indices, '#8000ff');
  plan = diffToWritePlan(AFTER, t);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].data.length, 1 + 48 * 4);
  // Une LED remise à sa couleur lue sort du plan ; la barre devient « mixte ».
  t = applyLedColor(AFTER, t, 0, [0x60], '#ffa200');
  assert.equal(hx(t.ledMap(0).records[0x60].raw), hx(AFTER.ledMap(0).records[0x60].raw), 'enregistrement lu repris tel quel');
  plan = diffToWritePlan(AFTER, t);
  assert.equal(plan[0].data.length, 1 + 47 * 4);
  assert.equal(ledMapModel({ reference: AFTER, target: t, mapIndex: 0 }).bars[0].mixed, true);
  // Réappliquer la couleur de la barre : seule 0x60 change, les 23 autres ne sont pas réécrites.
  const again = applyLedColor(AFTER, t, 0, bar1.indices, '#00ff80');
  const recs = (p) => p.ledMap(0).records;
  for (const i of bar1.indices) if (i !== 0x60) assert.equal(hx(recs(again)[i].raw), hx(recs(t)[i].raw));
  assert.equal(diffToWritePlan(t, again).length, 1);
  assert.equal(hx(diffToWritePlan(t, again)[0].data), '00 60 96 00 64', 'seule 0x60 est réécrite');
  assert.equal(diffToWritePlan(AFTER, again)[0].data.length, 1 + 48 * 4);
  // Rétablir la barre 1 puis la barre 2 : plan vide.
  t = resetLeds(AFTER, again, 0, bar1.indices);
  t = resetLeds(AFTER, t, 0, bar2.indices);
  assert.deepEqual(diffToWritePlan(AFTER, t), []);
});

test('plus de 60 LED modifiées sur une carte : plusieurs commandes 0x100E pour la même carte, ordre croissant global', () => {
  assert.equal(LED_PER_COMMAND, 60);
  const ctx = { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(AFTER) };
  const records = (plan) => plan.flatMap((c) => Array.from({ length: (c.data.length - 1) / 4 }, (_, k) => hx(c.data.subarray(1 + 4 * k, 5 + 4 * k))));
  const check = (plan, map) => {
    for (const c of plan) {
      assert.equal(c.cmd, 0x100e);
      assert.equal(c.index, map);
      assert.equal(c.data[0], map);
      assert.ok(c.data.length <= 242, `${c.data.length} octets`);
    }
    for (const f of planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(AFTER) })) assertAllowed(decodeFrame(f), ctx);
  };
  // 61 LED → 60 + 1.
  const t61 = applyLedColor(AFTER, AFTER, 1, Array.from({ length: 61 }, (_, i) => i), '#0000ff');
  const p61 = diffToWritePlan(AFTER, t61);
  check(p61, 1);
  assert.deepEqual(p61.map((c) => (c.data.length - 1) / 4), [60, 1]);
  assert.deepEqual(records(p61), Array.from({ length: 61 }, (_, i) => `${hx(Uint8Array.of(i))} f0 00 64`));
  assert.match(p61[0].description, /WRITE LED MAP DATA couche 1 \(partie 1\/2\) : 60 enregistrement/);
  // Couche entière (toutes les LED 0x00..0x87 changées) → 3 commandes (60 + 60 + 16).
  const all = Array.from({ length: LED_COUNT }, (_, i) => i);
  const tAll = applyLedColor(AFTER, AFTER, 2, all, '#00ff80');
  const pAll = diffToWritePlan(AFTER, tAll);
  check(pAll, 2);
  assert.deepEqual(pAll.map((c) => (c.data.length - 1) / 4), [60, 60, 16]);
  assert.deepEqual(records(pAll), all.map((i) => `${hx(Uint8Array.of(i))} 96 00 64`));
  // Avec d'autres cartes : les commandes restent groupées par carte croissante.
  const both = applyLedColor(AFTER, tAll, 0, [0x05], '#ff0000');
  assert.deepEqual(diffToWritePlan(AFTER, both).map((c) => c.index), [0, 2, 2, 2]);
  assert.throws(() => applyLedColor(AFTER, AFTER, 1, [0x88], '#0000ff'), fr(/LED 0x88 absente/));
  assert.throws(() => applyLedColor(AFTER, AFTER, 9, [0], '#0000ff'), fr(/carte LED 9 inexistante/));
  assert.throws(() => applyLedColor(AFTER, AFTER, 1, [0], 'rouge'), RangeError);
});

// --- « Tout le clavier » : une couleur pour toute la carte, ou pour toutes les cartes ---------

/** Commandes 0x100E d'un plan : carte, LED de chaque commande ; chaque trame passe la liste blanche. */
function ledCommands(plan, device) {
  const ctx = { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(device) };
  for (const f of planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) })) assertAllowed(decodeFrame(f), ctx);
  return plan.map((c) => {
    assert.equal(c.cmd, 0x100e);
    assert.equal(c.data[0], c.index);
    assert.ok(c.data.length <= MAX_DATA, `${c.data.length} octets > ${MAX_DATA}`);
    const leds = Array.from({ length: (c.data.length - 1) / 4 }, (_, k) => c.data[1 + 4 * k]);
    assert.ok(leds.length <= LED_PER_COMMAND);
    return { map: c.index, leds };
  });
}

test('tout le clavier : liste des LED d’une carte (0x00-0x87, touches, hors touches et barres)', () => {
  const all = Array.from({ length: LED_COUNT }, (_, i) => i);
  for (const { index } of AFTER.ledMaps) assert.deepEqual(allLedIndices(AFTER, index), all);
  assert.throws(() => allLedIndices(AFTER, 9), fr(/carte LED 9 inexistante/));
});

test('tout le clavier, « Appliquer à la couche » (carte 2 réelle) : 3 commandes de LED croissantes, LED déjà de la couleur exclues', () => {
  const all = allLedIndices(AFTER, 2);
  // Couleur absente de la carte : 136 LED, 60 + 60 + 16, dans l'ordre global des LED.
  const t = applyLedColor(AFTER, AFTER, 2, all, '#00ff80');
  const cmds = ledCommands(diffToWritePlan(AFTER, t), AFTER);
  assert.deepEqual(cmds.map((c) => [c.map, c.leds.length]), [[2, 60], [2, 60], [2, 16]]);
  assert.deepEqual(cmds.flatMap((c) => c.leds), all);
  assert.deepEqual(diffToWritePlan(AFTER, t).map((c) => c.data.length), [241, 241, 65]);
  assert.match(diffToWritePlan(AFTER, t)[2].description, /WRITE LED MAP DATA couche 2 \(partie 3\/3\) : 16 enregistrement/);
  assert.equal(ledMapModel({ reference: AFTER, target: t, mapIndex: 2 }).modified, true);
  assert.equal(ledMapModel({ reference: AFTER, target: t, mapIndex: 1 }).modified, false);
  // Rouge : 0x47 l'est déjà (00 00 64), elle n'est pas réécrite → 135 LED.
  const red = applyLedColor(AFTER, AFTER, 2, all, '#ff0000');
  const rc = ledCommands(diffToWritePlan(AFTER, red), AFTER);
  assert.deepEqual(rc.map((c) => c.leds.length), [60, 60, 15]);
  assert.deepEqual(rc.flatMap((c) => c.leds), all.filter((i) => i !== 0x47));
  assert.equal(hx(red.ledMap(2).records[0x47].raw), hx(AFTER.ledMap(2).records[0x47].raw), 'enregistrement non touché');
  // Couleur affichée de la plupart des LED (#ffa200 = 26 00 64) : seules 0x45-0x47 changent.
  const orange = applyLedColor(AFTER, AFTER, 2, all, '#ffa200');
  assert.deepEqual(ledCommands(diffToWritePlan(AFTER, orange), AFTER).map((c) => c.leds), [[0x45, 0x46, 0x47]]);
  // Réappliquer la même couleur : même objet, plan vide.
  assert.equal(applyLedColor(AFTER, t, 2, all, '#00ff80'), t);
  assert.equal(applyLedColor(AFTER, t, 2, all, '#00FF80'), t);
  assert.deepEqual(diffToWritePlan(t, applyLedColor(AFTER, t, 2, all, '#00ff80')), []);
  // Revenir à la couleur lue : les enregistrements lus sont repris tels quels, plan vide.
  const read = BEFORE;
  const back = applyLedColor(read, applyLedColor(read, read, 2, all, '#00ff80'), 2, all, '#ffa200');
  for (const r of back.ledMap(2).records) assert.equal(hx(r.raw), hx(read.ledMap(2).records[r.index].raw));
  assert.deepEqual(diffToWritePlan(read, back), []);
  assert.equal(ledMapModel({ reference: read, target: back, mapIndex: 2 }).modified, false);
});

test('tout le clavier, « Appliquer à toutes les couches » : chaque carte, 9 commandes', () => {
  const t = applyLedColorToAllMaps(BEFORE, BEFORE, '#8000ff');
  const cmds = ledCommands(diffToWritePlan(BEFORE, t), BEFORE);
  assert.deepEqual(cmds.map((c) => [c.map, c.leds.length]), [[0, 60], [0, 60], [0, 16], [1, 60], [1, 60], [1, 16], [2, 60], [2, 60], [2, 16]]);
  for (const map of [0, 1, 2]) assert.deepEqual(cmds.filter((c) => c.map === map).flatMap((c) => c.leds), allLedIndices(BEFORE, map));
  for (const m of t.ledMaps) assert.deepEqual(ledGroups(m.records).map((g) => [g.value, g.count]), [['0e 01 64', LED_COUNT]]);
  // Sur la lecture réelle d'après : 0x47 de la carte 2 est déjà rouge.
  const red = applyLedColorToAllMaps(AFTER, AFTER, '#ff0000');
  assert.deepEqual(ledCommands(diffToWritePlan(AFTER, red), AFTER).map((c) => c.leds.length), [60, 60, 16, 60, 60, 16, 60, 60, 15]);
  // Réappliquer : même objet, plan vide ; couleur invalide refusée.
  assert.equal(applyLedColorToAllMaps(BEFORE, t, '#8000FF'), t);
  assert.throws(() => applyLedColorToAllMaps(BEFORE, BEFORE, 'violet'), RangeError);
  // Carte 1 déjà entièrement violette et LED 0x10 de la carte 0 aussi : seules les cartes 0 et 2
  // sont écrites, et 0x10 n'est pas réécrite.
  let partly = applyLedColor(BEFORE, BEFORE, 1, allLedIndices(BEFORE, 1), '#8000ff');
  partly = applyLedColor(BEFORE, partly, 0, [0x10], '#8000ff');
  const rest = ledCommands(diffToWritePlan(partly, applyLedColorToAllMaps(BEFORE, partly, '#8000ff')), BEFORE);
  assert.deepEqual(rest.map((c) => [c.map, c.leds.length]), [[0, 60], [0, 60], [0, 15], [2, 60], [2, 60], [2, 16]]);
  const map0 = rest.filter((c) => c.map === 0).flatMap((c) => c.leds);
  assert.deepEqual(map0, allLedIndices(BEFORE, 0).filter((i) => i !== 0x10));
});

test('tout le clavier, « Toutes les couches » : une carte absente de la lecture est sautée', () => {
  const s = BEFORE.streams();
  const ref = Profile.fromStreams({ ...s, ledMaps: s.ledMaps.filter((m) => m.index !== 1) });
  const t = applyLedColorToAllMaps(ref, BEFORE, '#8000ff');
  assert.deepEqual([...new Set(diffToWritePlan(BEFORE, t).map((c) => c.index))], [0, 2]);
  assert.equal(toHex(t.streams().ledMaps[1].stream), toHex(s.ledMaps[1].stream));
});

test('tout le clavier, « Tout rétablir (couche) » : toute la carte revient à la lecture, plan vide', () => {
  let t = applyLedColorToAllMaps(AFTER, AFTER, '#0000ff');
  // Une carte rétablie : seules les deux autres restent dans le plan.
  t = resetLeds(AFTER, t, 1, allLedIndices(t, 1));
  assert.equal(ledMapModel({ reference: AFTER, target: t, mapIndex: 1 }).modified, false);
  assert.deepEqual([...new Set(diffToWritePlan(AFTER, t).map((c) => c.index))], [0, 2]);
  for (const r of t.ledMap(1).records) assert.equal(hx(r.raw), hx(AFTER.ledMap(1).records[r.index].raw));
  // Rien à rétablir : même objet.
  assert.equal(resetLeds(AFTER, t, 1, allLedIndices(t, 1)), t);
  t = resetLeds(AFTER, t, 0, allLedIndices(t, 0));
  t = resetLeds(AFTER, t, 2, allLedIndices(t, 2));
  assert.deepEqual(diffToWritePlan(AFTER, t), []);
  for (const { index } of t.ledMaps) assert.equal(ledMapModel({ reference: AFTER, target: t, mapIndex: index }).modified, false);
  // Une LED modifiée suffit pour que la carte le soit.
  assert.equal(ledMapModel({ reference: AFTER, target: applyLedColor(AFTER, AFTER, 0, [0x80], '#ff0000'), mapIndex: 0 }).modified, true);
});

test('liste blanche : contenu de WRITE LED MAP DATA (0x100E)', () => {
  const ctx = { writeEnabled: true };
  const led = (data) => ({ src: 0x00, dst: 0x50, id: 0, type: 0x30, cmd: 0x100e, status: 0, data: Uint8Array.from(data) });
  // Trame réelle de NayaFlow et bornes incluses.
  assertAllowed(decodeFrame(fromHex(CAPTURED_LED_WRITE)), ctx);
  assertAllowed(led([0, 0x00, 0x67, 0x01, 0x64, 0x87, 0x00, 0x00, 0x00]), ctx);
  const deny = (data, pattern) => assert.throws(() => assertAllowed(led(data), ctx), (e) => e instanceof WhitelistError && pattern.test(errorMessage(e, 'fr')));
  deny([2, 0x45, 0xff, 0xff, 0xff], /LED 0x45 : teinte 65535° hors 0\.\.359 ; saturation 255 hors 0\.\.100/);
  deny([2, 0x88, 0x00, 0x00, 0x64], /LED 0x88 hors 0x00-0x87/);
  deny([2, 0x46, 0x00, 0x00, 0x64, 0x45, 0x00, 0x00, 0x64], /LED 0x45 : n° de LED non strictement croissants/);
  deny([2, 0x45, 0x00, 0x00, 0x64, 0x45, 0x00, 0x00, 0x64], /LED 0x45 : n° de LED non strictement croissants/);
  deny([2, 0x45, 0x00, 0x00, 0x64, 0x46], /DATA de 6 octets : \[carte\] \+ enregistrements de 4 octets attendus/);
  deny([2], /DATA de 1 octets/);
  deny([2, 0x45, 0x68, 0x01, 0x64], /LED 0x45 : teinte 360° hors 0\.\.359/);
  deny([2, 0x45, 0x00, 0x00, 0x65], /LED 0x45 : saturation 101 hors 0\.\.100/);
  assert.throws(() => assertAllowed(decodeFrame(fromHex(CAPTURED_LED_WRITE)), {}), fr(/écriture non activée/));
});

// --- Bout en bout : faux clavier ----------------------------------------------------

test('flash des couleurs sur le faux clavier : trame 0x100E capturée, relecture identique', async () => {
  const fake = new FakeKeyboard({ profile: BEFORE, seed: 3 });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  let t = applyLedColor(session.profile, session.profile, 2, [0x45], '#8000FF');
  t = applyLedColor(session.profile, t, 2, [0x46], '#FF8080');
  t = applyLedColor(session.profile, t, 2, [0x47], '#FF0000');
  const plan = diffToWritePlan(session.profile, t);
  const before = fake.received.length;
  const report = await session.flash(plan, { target: t });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  const writes = fake.received.slice(before).filter((f) => f.type === 0x30 && f.cmd === 0x100e).map((f) => toHex(f.raw));
  assert.deepEqual(writes, [CAPTURED_LED_WRITE]);
  assert.equal(hx(session.profile.ledMap(2).records[0x46].value), '00 00 31');
});

test('flash d’une couche entière sur le faux clavier : 3 commandes 0x100E, relecture identique', async () => {
  const fake = new FakeKeyboard({ profile: BEFORE, seed: 5 });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();
  const t = applyLedColor(session.profile, session.profile, 1, Array.from({ length: LED_COUNT }, (_, i) => i), '#8000ff');
  const plan = diffToWritePlan(session.profile, t);
  assert.equal(plan.length, 3);
  const report = await session.flash(plan, { target: t });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(ledGroups(session.profile.ledMap(1).records).map((g) => [g.value, g.count]), [['0e 01 64', LED_COUNT]]);
});
