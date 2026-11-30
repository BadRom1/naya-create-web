// 3. Restauration, 4. Flash 4, reproduction de toutes les écritures capturées,
// 8. Refus du plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, toHex } from '../src/protocol/bytes.js';
import { encodeHoldTap, encodeKey, encodeMo, encodeNone, encodeTrans } from '../src/protocol/records.js';
import { PlanError, Profile, diffToWritePlan, setKey, setModuleSetting } from '../src/model/profile.js';
import { moduleConfigTypes } from '../src/model/module-settings.js';
import { planToFrames } from '../src/device/session.js';
import { episodes, readEpisodes } from './helpers/fixtures.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
// Types des configs lus dans la liste (identiques dans toutes les captures : 1 TOUCH, 2 TRACK, 3 TUNE).
const frames = (plan, device = original) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));

test('3. restauration : début de strace-retour → profil de strace-lecture', () => {
  const [start] = readEpisodes('retour');
  const plan = diffToWritePlan(start.profile, original);
  const captured = episodes('retour').find((e) => e.kind === 'write').frames.map((f) => f.hex);
  assert.deepEqual(frames(plan), captured);
  assert.deepEqual(
    plan.map((c) => toHex(c.data.subarray(1))),
    ['10 07 00 1e 07 00', '01 01 01 1e', '10 26 00 64 1e 26 00 64'],
  );
  assert.deepEqual(
    plan.map((c) => [c.cmd, c.index]),
    [
      [0x1004, 2],
      [0x100c, 1],
      [0x100e, 2],
    ],
  );
});

test('4. flash 4 : touche 16 = K + LCTRL + LSHIFT, touche 30 = trans (couche 2)', () => {
  const reads = readEpisodes('ecriture');
  const afterFlash3 = reads[3].profile; // lecture initiale, puis relectures des flashs 1, 2, 3
  let target = setKey(afterFlash3, 2, 16, encodeKey({ usage: 0x0e, page: 0x07, mods: 0x01 | 0x02 }));
  target = setKey(target, 2, 30, encodeTrans());
  const plan = diffToWritePlan(afterFlash3, target);
  assert.equal(plan.length, 1);
  assert.deepEqual(frames(plan), ['aa 00 50 00 30 0e 10 04 00 02 10 01 04 0e 00 07 03 1e 0e 00 19 04']);
  // Le profil de départ n'est pas modifié par l'édition.
  assert.equal(toHex(afterFlash3.layer(2).records.find((r) => r.index === 16).raw), '10 07 00');
});

test('chaque écriture capturée est reproduite par diffToWritePlan (lecture avant → relecture après), couleur LED comprise', () => {
  let checked = 0;
  for (const name of ['ecriture', 'retour']) {
    const eps = episodes(name);
    for (let i = 1; i < eps.length - 1; i++) {
      if (eps[i].kind !== 'write') continue;
      const before = eps[i - 1];
      const after = eps[i + 1];
      assert.equal(before.kind, 'read');
      assert.equal(after.kind, 'read');
      // Flash 3 de strace-ecriture : première apparition de la couleur 00 00 64
      // (rouge), absente de la lecture qui précède : écrite depuis que l'encodage
      // des couleurs est établi (model/led-colors).
      const plan = diffToWritePlan(before.profile, after.profile);
      assert.deepEqual(
        frames(plan),
        eps[i].frames.map((f) => f.hex),
        `${name}, écriture n° ${i}`,
      );
      checked += eps[i].frames.length;
    }
  }
  assert.equal(checked, 5 + 3);
});

test('aucune différence → plan vide', () => {
  assert.deepEqual(diffToWritePlan(original, original.clone()), []);
});

// --- 8. Refus -------------------------------------------------------------

function refuses(device, target, pattern) {
  assert.throws(
    () => diffToWritePlan(device, target),
    (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'fr')),
  );
}

/** Copie du profil avec un flux remplacé. */
function withStreams(profile, patch) {
  return Profile.fromStreams({ ...profile.streams(), ...patch(profile.streams()) });
}

function replaceRaw(profile, area, index, recordIndex, raw) {
  return withStreams(profile, (s) => ({
    [area]: s[area].map((it) => {
      if (it.index !== index) return it;
      const p = Profile.fromStreams({ ...s, [area]: [it] })[area][0];
      const recs = p.records.map((r) => (r.index === recordIndex ? { raw } : r));
      return { index, stream: concatBytes(...recs.map((r) => r.raw)) };
    }),
  }));
}

test('refus : firmware différent', () => {
  const t = original.clone();
  t.fw = '0.3.42.0';
  refuses(original, t, /firmware différent/);
});

test('refus : listes de couches ou de configs différentes', () => {
  const t1 = withStreams(original, (s) => {
    const l = s.layerList.slice();
    l[l.length - 1] = 0x09;
    return { layerList: l };
  });
  refuses(original, t1, /liste des couches/);
  const t2 = withStreams(original, (s) => {
    const l = s.moduleConfigList.slice();
    l[l.length - 1] = 0x09;
    return { moduleConfigList: l };
  });
  refuses(original, t2, /liste des configs/);
});

test('refus : emplacement de module ou second jeu modifié (0x4A-0x9B)', () => {
  refuses(original, replaceRaw(original, 'layers', 0, 0x4a, new Uint8Array([0x4a, 0x02, 0x00])), /hors des touches/);
  refuses(original, replaceRaw(original, 'layers', 2, 0x60, new Uint8Array([0x60, 0x0e, 0x00])), /hors des touches/);
});

test('refus : geste de module modifié hors des formes admises', () => {
  // Une moitié de valeur combinée effacée seule : le défilement doit rester en paire.
  const t = replaceRaw(original, 'moduleConfigs', 1, 0x0d, concatBytes(0x0d, encodeNone()));
  refuses(original, t, /config 1, Vertical \(0x0e\/0x0d\) : un déplacement, un défilement ou une action LED ne s'écrit qu'en valeur combinée complète/);
  // Geste verrouillé dans NayaFlow (Touch, appui 1 doigt).
  refuses(original, replaceRaw(original, 'moduleConfigs', 1, 0x05, concatBytes(0x05, encodeTrans())), /0x05 \(TAP_1\) : en lecture seule/);
  // Un réglage, lui, passe.
  const ok = setModuleSetting(original, 1, 0x01, 35);
  assert.deepEqual(frames(diffToWritePlan(original, ok)), ['aa 00 50 00 30 08 10 0c 00 01 01 01 01 23 3f 04']);
});

test('refus : plus de 242 octets dans une commande', () => {
  let t = original;
  for (let k = 0; k < 12; k++) {
    t = setKey(t, 1, 0x30 + k, encodeHoldTap({ layer: 2, tap: { usage: 0x04 + k, page: 7, mods: 0 } }));
  }
  refuses(original, t, /flashez en plusieurs fois/);
});

test('refus : ajout ou suppression d’enregistrement', () => {
  const t = withStreams(original, (s) => ({
    ledMaps: s.ledMaps.map((m) => (m.index === 0 ? { index: 0, stream: m.stream.slice(0, -4) } : m)),
  }));
  refuses(original, t, /ensemble d'enregistrements différent/);
});

test('refus : trans sur la couche 0 et modificateurs droits (plan comme édition)', () => {
  refuses(original, replaceRaw(original, 'layers', 0, 5, concatBytes(5, encodeTrans())), /couche 0/);
  assert.throws(() => setKey(original, 0, 5, encodeTrans()), fr(/couche 0/));
  const rctrl = concatBytes(5, [0x01, 0x04, 0x04, 0x00, 0x07, 0x10]);
  refuses(original, replaceRaw(original, 'layers', 1, 5, rctrl), /modificateurs droits/);
  assert.throws(() => encodeKey({ usage: 0x04, mods: 0x10 }), fr(/modificateurs droits/));
});

test('refus : MO ou hold-tap vers une couche inexistante', () => {
  assert.throws(() => setKey(original, 1, 5, encodeMo(3)), fr(/couche 3 inexistante/));
  assert.throws(() => setKey(original, 1, 5, encodeHoldTap({ layer: 7, tap: { usage: 0x28 } })), fr(/couche 7 inexistante/));
  refuses(original, replaceRaw(original, 'layers', 1, 5, concatBytes(5, encodeMo(4))), /couche 4 inexistante/);
});

test('setKey refuse un index hors des touches', () => {
  assert.throws(() => setKey(original, 1, 0x4a, encodeNone()), fr(/hors 0x00-0x49/));
});

// --- I1 : réglages de modules et couleurs LED -----------------------------

test('I1 : réglages inscriptibles selon le type lu dans la liste (Touch 0x00-0x03, Tune 0x00-0x03 et 0x05-0x07)', () => {
  // Config 1 = type 0 (TOUCH), config 3 = type 2 (TUNE) dans la liste des configs.
  assert.equal(original.moduleConfigList.entries.find((e) => e.index === 1).b2, 0x00);
  assert.equal(original.moduleConfigList.entries.find((e) => e.index === 3).b2, 0x02);
  for (const [cfg, idx, v] of [[1, 0x00, 2], [1, 0x01, 40], [1, 0x02, 21], [1, 0x03, 0], [2, 0x00, 99], [3, 0x01, 2], [3, 0x05, 3], [3, 0x06, 0], [3, 0x07, 0]]) {
    assert.equal(diffToWritePlan(original, setModuleSetting(original, cfg, idx, v)).length, 1, `config ${cfg}, 0x${idx.toString(16)}`);
  }
  // MODE (0x04) et emplacements de gestes : refusés, à l'édition comme au plan.
  assert.throws(() => setModuleSetting(original, 1, 0x04, 1), fr(/MODE \(0x04\) n'est jamais écrit/));
  refuses(original, replaceRaw(original, 'moduleConfigs', 1, 0x04, Uint8Array.from([0x04, 1, 1, 1])), /MODE \(0x04\)/);
  refuses(original, replaceRaw(original, 'moduleConfigs', 1, 0x05, Uint8Array.from([0x05, 1, 1, 1])), /0x05 \(TAP_1\) : en lecture seule/);
  refuses(original, replaceRaw(original, 'moduleConfigs', 3, 0x08, Uint8Array.from([0x08, 1, 1, 1])), /0x08 \(TAP_1\) : action non inscriptible dans un geste/);
});

function withLed(profile, layer, led, value) {
  return replaceRaw(profile, 'ledMaps', layer, led, concatBytes(led, value));
}

test('I1 : une couleur LED n’est inscriptible que si l’encodage établi la produit (teinte 0..359, saturation 0..100)', () => {
  const ledValues = new Set(original.ledMaps.flatMap((m) => m.records.map((r) => toHex(r.value))));
  assert.deepEqual([...ledValues], ['26 00 64']);
  // Valeurs que l'encodage ne produit jamais : refusées, quelle que soit la couche.
  refuses(original, withLed(original, 0, 0x05, [0xff, 0xff, 0xff]), /carte LED 0, LED 0x05 : couleur ff ff ff non inscriptible \(teinte 65535° hors 0\.\.359\)/);
  refuses(original, withLed(original, 1, 0x05, [0x68, 0x01, 0x64]), /LED 0x05 : couleur 68 01 64 non inscriptible \(teinte 360° hors 0\.\.359\)/);
  refuses(original, withLed(original, 1, 0x06, [0x00, 0x00, 0x65]), /LED 0x06 : couleur 00 00 65 non inscriptible \(saturation 101 hors 0\.\.100\)/);
  // Couleur jamais lue sur ce clavier mais produite par l'encodage : écrite.
  const red = diffToWritePlan(original, withLed(original, 2, 0x10, [0x00, 0x00, 0x64]));
  assert.deepEqual(frames(red).length, 1);
  assert.equal(toHex(red[0].data), '02 10 00 00 64');
  // Bornes incluses : 359°, saturation 100 ; gris 00 00 00.
  assert.equal(toHex(diffToWritePlan(original, withLed(original, 0, 0x05, [0x67, 0x01, 0x64]))[0].data), '00 05 67 01 64');
  assert.equal(toHex(diffToWritePlan(original, withLed(original, 0, 0x05, [0x00, 0x00, 0x00]))[0].data), '00 05 00 00 00');
  // Couleur lue sur une autre couche ou une autre LED : rejouée telle quelle.
  const [start] = readEpisodes('retour'); // porte 00 00 64 sur les LED 0x10 et 0x1e de la couche 2
  const t = withLed(start.profile, 0, 0x05, [0x00, 0x00, 0x64]);
  assert.deepEqual(frames(diffToWritePlan(start.profile, t)).length, 1);
  assert.equal(toHex(diffToWritePlan(start.profile, t)[0].data), '00 05 00 00 64');
});

test('M2 : un ordre d’enregistrements différent de celui de l’appareil est refusé', () => {
  const swap = (area, index) =>
    withStreams(original, (s) => ({
      [area]: s[area].map((it) => {
        if (it.index !== index) return it;
        const recs = Profile.fromStreams({ ...s, [area]: [it] })[area][0].records.slice();
        [recs[3], recs[4]] = [recs[4], recs[3]];
        return { index, stream: concatBytes(...recs.map((r) => r.raw)) };
      }),
    }));
  refuses(original, swap('layers', 1), /couche 1 : ordre des enregistrements différent/);
  refuses(original, swap('moduleConfigs', 2), /config 2 : ordre des enregistrements différent/);
  refuses(original, swap('ledMaps', 0), /carte LED 0 : ordre des enregistrements différent/);
});

// --- M1 : formes d'actions inscriptibles sur une touche ---------------------

test('M1 : souris limitée aux boutons, hold-tap limité à la forme capturée', () => {
  const mouse = (subtype, value) => concatBytes(0x0f, 8, [subtype, 0, 0, 0], [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff]);
  const onKey = (action) => replaceRaw(original, 'layers', 1, 5, concatBytes(5, action));
  for (const b of [1, 2, 4, 8, 0x10]) assert.equal(diffToWritePlan(original, onKey(mouse(3, b))).length, 1);
  refuses(original, onKey(mouse(3, 3)), /masque de boutons 3/);
  for (const st of [0, 1, 4, 6]) refuses(original, onKey(mouse(st, 1)), new RegExp(`sous-type ${st} jamais écrit sur une touche`));

  // Forme capturée : 05 01 00 c8 00 (MO, touche, flavour 0, 200 ms), tap sans modificateur.
  const ok = encodeHoldTap({ layer: 2, tap: { usage: 0x28 } });
  assert.equal(toHex(ok.subarray(0, 7)), '03 15 05 01 00 c8 00');
  assert.equal(diffToWritePlan(original, setKey(original, 1, 5, ok)).length, 1);
  refuses(original, onKey(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 250 })), /tapping term 250 ms jamais observé/);
  refuses(original, onKey(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, flavour: 1 })), /flavour 1 jamais observée/);
  refuses(original, onKey(encodeHoldTap({ layer: 2, tap: { usage: 0x28, mods: 0x02 } })), /modificateurs sur le tap/);
  assert.throws(() => setKey(original, 1, 5, encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 150 })), fr(/tapping term 150/));
});
