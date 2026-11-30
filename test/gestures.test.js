// Gestes des modules : rejeu des trames réelles de strace-gestes.txt (fixture
// `gestes`) et du geste Tune 0x08 de strace-modules.txt, refus, valeurs
// combinées, modèle de l'interface (jamais de réencodage d'un geste non modifié).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, toHex } from '../src/protocol/bytes.js';
import { encodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { encodeHoldTap, encodeKey, encodeMo, encodeMouse, encodeNone, encodeTrans, writableKeyActionProblems } from '../src/protocol/records.js';
import { PlanError, Profile, diffToWritePlan, setModuleGesture } from '../src/model/profile.js';
import {
  MODULE_TYPE,
  combinedActions,
  combinedValueOf,
  gestureGroups,
  gestureOfSlot,
  moduleConfigTypes,
} from '../src/model/module-settings.js';
import { Session, planToFrames } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { GESTURE_KINDS, buildAction, editorStateFromAction } from '../src/ui/editor-model.js';
import {
  applyCombinedValue,
  applyGestureEdit,
  applyGestureEditor,
  applySetting,
  clearGesture,
  gestureEditorState,
  gestureModel,
  openGestureEditor,
  resetRecord,
} from '../src/ui/module-editor-model.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
const load = (name) => {
  const eps = moduleEpisodes(name);
  return {
    reads: eps.filter((e) => e.kind === 'read').map((r) => withModuleRead(base, r)),
    flashes: eps.filter((e) => e.kind === 'write'),
  };
};
const G = load('gestes');
const M = load('modules');
const G2 = load('gestes2');
const L = load('led');
const C = load('couleurs');
const frames = (plan, device) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));
const key = (usage, page = 0x07) => ({ kind: 'key', page, usage, mods: [] });

/** Copie d'un profil dont un enregistrement de config est remplacé par `raw` (sans contrôle). */
function withRecord(profile, config, index, raw) {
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

/** Octets réels des configs de modules d'un profil (un hex par config). */
const configBytes = (p) => p.streams().moduleConfigs.map((c) => toHex(c.stream));

function refuses(device, target, pattern) {
  assert.throws(
    () => diffToWritePlan(device, target),
    (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'fr')),
  );
}

// --- Capture ---------------------------------------------------------------

test('fixture gestes : 5 lectures, 4 flashs, 7 écritures accusées', () => {
  assert.equal(G.reads.length, 5);
  assert.deepEqual(G.flashes.map((f) => f.frames.map((x) => x.frame.data[0])), [[1, 2], [2], [3], [1, 2, 3]]);
  for (const f of G.flashes.flatMap((x) => x.frames)) {
    assert.equal(f.ack, toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(f.frame.data[0]) })));
  }
  // La longueur d'un flux change quand un geste passe de 07 00 à une touche (relu à l'identique).
  assert.equal(G.reads[1].streams().moduleConfigs.find((c) => c.index === 1).stream.length, 205);
});

test('chaque flash de la capture gestes est reproduit à l’octet près (lecture avant → lecture après)', () => {
  for (let i = 0; i < G.flashes.length; i++) {
    const plan = diffToWritePlan(G.reads[i], G.reads[i + 1]);
    assert.deepEqual(frames(plan, G.reads[i]), G.flashes[i].frames.map((f) => f.hex), `flash ${i + 1}`);
  }
});

test('flashs reproduits par l’interface : mêmes opérations que dans NayaFlow, mêmes trames', () => {
  const play = (i, ops) => {
    const ref = G.reads[i];
    let t = ref;
    for (const op of ops) t = op(ref, t);
    assert.deepEqual(frames(diffToWritePlan(ref, t), ref), G.flashes[i].frames.map((f) => f.hex), `flash ${i + 1}`);
  };
  // 12:30 : Touch pincer ← F13, écarter ← F14, appui 4 doigts effacé ; Track : défilement remis à 10.
  play(0, [
    (r, t) => applyGestureEdit(r, t, 1, 0x11, key(0x68)),
    (r, t) => applyGestureEdit(r, t, 1, 0x12, key(0x69)),
    (r, t) => clearGesture(r, t, 1, 0x19),
    (r, t) => applySetting(r, t, 2, 0x01, 10),
  ]);
  // 12:31 : NayaFlow a écrit « maintien du bouton 1 → F15 » sur l'appui : reproduit comme « appui bouton 1 ← F15 ».
  play(1, [(r, t) => applyGestureEdit(r, t, 2, 0x0b, key(0x6a))]);
  // 12:33 : Tune 2 doigts vertical = défilement vertical (valeur combinée), écarter ← F17.
  play(2, [
    (r, t) => applyCombinedValue(r, t, 3, 'vertical:tune:2_fingers', 'scroll_vertical'),
    (r, t) => applyGestureEdit(r, t, 3, 0x15, key(0x6c)),
  ]);
  // 12:36 : retour (configs 1, 2, 3 ; page consumer 0x0C pour la luminosité).
  play(3, [
    (r, t) => clearGesture(r, t, 1, 0x11),
    (r, t) => clearGesture(r, t, 1, 0x12),
    (r, t) => applyGestureEdit(r, t, 1, 0x19, key(0x2b)),
    (r, t) => applyGestureEdit(r, t, 2, 0x0b, { kind: 'mouse', button: 1 }),
    (r, t) => applyGestureEdit(r, t, 3, 0x10, key(0x6f, 0x0c)),
    (r, t) => applyGestureEdit(r, t, 3, 0x11, key(0x70, 0x0c)),
    (r, t) => clearGesture(r, t, 3, 0x15),
  ]);
  assert.equal(G.flashes[2].frames[0].hex.includes('10 0f 08 04 00 00 00 ff ff ff ff 11 0f 08 04 00 00 00 01 00 00 00'), true);
});

test('strace-modules, flash 5 : Tune appui 1 doigt ← F13 par l’interface, même trame que NayaFlow', () => {
  const ref = M.reads[4];
  let t = applySetting(ref, ref, 3, 0x07, 0);
  t = applyGestureEdit(ref, t, 3, 0x08, key(0x68));
  assert.deepEqual(frames(diffToWritePlan(ref, t), ref), M.flashes[4].frames.map((f) => f.hex));
});

// Flash réel depuis la page web (26/11/2026, 14:14) : Touch appui 4 doigts ← LGUI+TAB,
// Track vitesse de défilement 10 → 33. Lecture avant = dernière lecture de strace-gestes.
const REAL_GESTURE_FLASH = {
  writes: [
    'aa 00 50 00 30 0b 10 0c 00 01 19 01 04 2b 00 07 08 25 04',
    'aa 00 50 00 30 08 10 0c 00 02 01 01 01 21 3e 04',
  ],
  acks: ['aa 50 00 00 30 04 10 0c 00 01 1d 04', 'aa 50 00 00 30 04 10 0c 00 02 1e 04'],
  // Relecture 0x100B après le flash (configs 1 et 2), identique à la cible.
  after: {
    1: '00 01 01 01 01 01 01 1e 02 01 01 32 03 01 01 01 04 01 01 00 05 07 00 06 07 00 07 07 00 08 07 00 09 07 00 0a 07 00 0b 07 00 0c 07 00 0d 0f 08 04 00 00 00 ff ff ff ff 0e 0f 08 04 00 00 00 01 00 00 00 0f 0f 08 06 00 00 00 ff ff ff ff 10 0f 08 06 00 00 00 01 00 00 00 11 07 00 12 07 00 13 0f 08 03 00 00 00 04 00 00 00 14 07 00 15 01 04 29 00 07 06 16 01 04 29 00 07 04 17 01 04 2b 00 07 03 18 01 04 2b 00 07 01 19 01 04 2b 00 07 08 1a 07 00 1b 01 04 4b 00 07 04 1c 01 04 4e 00 07 04 1d 01 04 50 00 07 09 1e 01 04 4f 00 07 09 1f 00 00 20 00 00 21 00 00 22 00 00 23 00 00 24 00 00 25 00 00 26 00 00 27 00 00',
    2: '00 01 01 0a 01 01 01 21 02 01 01 32 03 01 01 01 04 01 01 00 05 0f 08 01 00 00 00 ff ff ff ff 06 0f 08 01 00 00 00 01 00 00 00 07 0f 08 00 00 00 00 ff ff ff ff 08 0f 08 00 00 00 00 01 00 00 00 09 0f 08 04 00 00 00 01 00 00 00 0a 0f 08 04 00 00 00 ff ff ff ff 0b 0f 08 03 00 00 00 01 00 00 00 0c 0f 08 03 00 00 00 04 00 00 00 0d 0f 08 03 00 00 00 02 00 00 00 0e 0f 08 03 00 00 00 08 00 00 00 0f 07 00 10 0f 08 04 00 00 00 ff ff ff ff 11 0f 08 04 00 00 00 01 00 00 00 12 0f 08 06 00 00 00 ff ff ff ff 13 0f 08 06 00 00 00 01 00 00 00 14 07 00 15 07 00 16 07 00 17 07 00 18 07 00 19 07 00 1a 07 00 1b 07 00 1c 07 00 1d 07 00 1e 07 00 1f 07 00 20 07 00 21 07 00 22 07 00 23 07 00 24 00 00 25 00 00 26 00 00 27 00 00',
  },
};

test('flash réel de geste depuis la page : trames écrites, accusés et relecture du vrai clavier', () => {
  const ref = G.reads.at(-1);
  let t = applyGestureEdit(ref, ref, 1, 0x19, { kind: 'combo', page: 0x07, usage: 0x2b, mods: ['LGUI'] });
  t = applySetting(ref, t, 2, 0x01, 33);
  assert.deepEqual(frames(diffToWritePlan(ref, t), ref), REAL_GESTURE_FLASH.writes);
  REAL_GESTURE_FLASH.writes.forEach((w, i) => {
    const config = parseInt(w.split(' ')[9], 16);
    const ack = toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(config) }));
    assert.equal(ack, REAL_GESTURE_FLASH.acks[i]);
  });
  const after = Object.fromEntries(t.streams().moduleConfigs.map((c) => [c.index, toHex(c.stream)]));
  assert.equal(after[1], REAL_GESTURE_FLASH.after[1]);
  assert.equal(after[2], REAL_GESTURE_FLASH.after[2]);
});

// --- Règle critique : jamais de réencodage --------------------------------------

test('ouvrir les gestes sans rien changer, sur chaque lecture des deux captures → plan vide', () => {
  let slots = 0;
  let unsupported = 0;
  for (const read of [...M.reads, ...G.reads, ...G2.reads, ...L.reads, ...C.reads]) {
    const before = configBytes(read);
    for (const cfg of [1, 2, 3]) {
      const model = gestureModel({ reference: read, target: read, configIndex: cfg });
      let t = read;
      for (const half of model.groups.flatMap((g) => g.gestures.flatMap((x) => x.halves))) {
        if (!half.editable) continue;
        const state = gestureEditorState(t, cfg, half.slot);
        if (!state.supported) {
          unsupported++; // ex. une moitié d'une valeur combinée : signalée, jamais réappliquée telle quelle
          continue;
        }
        const next = applyGestureEdit(read, t, cfg, half.slot, { ...state });
        assert.equal(next, t, `config ${cfg}, 0x${half.slot.toString(16)} : aucune modification`);
        slots++;
      }
      // Valeur présélectionnée dans le sélecteur (catalogue ou aucune action) : la réappliquer ne change rien non plus.
      for (const g of model.groups.flatMap((x) => x.gestures)) {
        if (g.combinable && g.combinedSelected) t = applyCombinedValue(read, t, cfg, g.key, g.combinedSelected);
      }
      assert.equal(t, read);
      assert.deepEqual(diffToWritePlan(read, t), []);
    }
    assert.deepEqual(configBytes(read), before, 'le modèle ne modifie pas la lecture');
  }
  assert.ok(slots > 100, `${slots} emplacements`);
  assert.ok(unsupported > 0);
});

test('les valeurs combinées lues sont reconnues (règle octet bas = 1re action, signes des captures)', () => {
  const r = G.reads[0];
  const combined = (cfg) =>
    Object.fromEntries(
      gestureModel({ reference: r, target: r, configIndex: cfg })
        .groups.flatMap((g) => g.gestures)
        .filter((g) => g.combined)
        .map((g) => [g.key, `${g.combined.key}${g.combined.inverted ? ' inversé' : ''}`]),
    );
  assert.deepEqual(combined(1), { 'vertical:touch:2_fingers': 'scroll_vertical', 'horizontal:touch:2_fingers': 'scroll_horizontal' });
  assert.deepEqual(combined(2), { 'vertical:track': 'pointer_vertical', 'horizontal:track': 'pointer_horizontal', 'rotate:track': 'scroll_vertical' });
  // Tune 2 doigts vertical lu = C_BRIGHTNESS_DEC (0x11) / C_BRIGHTNESS_INC (0x10) : valeur « Luminosité de l’écran » du catalogue.
  assert.deepEqual(combined(3), { 'vertical:tune:1_finger': 'scroll_vertical', 'horizontal:tune:1_finger': 'scroll_horizontal', 'vertical:tune:2_fingers': 'brightness' });
  // Octets exacts des lectures : Touch 0x0f = SCROLL_LEFT (6, −1), 0x10 = SCROLL_RIGHT (6, +1).
  const { first, second } = combinedActions('scroll_horizontal');
  assert.equal(toHex(first), '0f 08 06 00 00 00 ff ff ff ff');
  assert.equal(toHex(second), '0f 08 06 00 00 00 01 00 00 00');
  assert.deepEqual(combinedValueOf(second, first), { key: 'scroll_horizontal', inverted: true, label: 'Défilement horizontal' });
  // Un sens inversé lu est reconnu et affiché ; il n'est jamais écrit.
  const inv = withRecord(withRecord(r, 1, 0x0f, concatBytes(0x0f, second)), 1, 0x10, concatBytes(0x10, first));
  const g = gestureModel({ reference: inv, target: inv, configIndex: 1 }).groups[1].gestures[1];
  assert.deepEqual([g.combined.key, g.combined.inverted, g.problems], ['scroll_horizontal', true, []]);
  assert.deepEqual(diffToWritePlan(inv, inv.clone()), []); // non touchée : rien n'est réécrit
  refuses(r, inv, /Horizontal \(0x0f\/0x10\) : un déplacement, un défilement ou une action LED ne s'écrit qu'en valeur combinée complète/);
  // Le remettre dans le sens observé : les deux moitiés.
  assert.equal(toHex(diffToWritePlan(inv, applyCombinedValue(inv, inv, 1, 'horizontal:touch:2_fingers', 'scroll_horizontal'))[0].data), '01 0f 0f 08 06 00 00 00 ff ff ff ff 10 0f 08 06 00 00 00 01 00 00 00');
  // Tout le catalogue sur tout axe combinable ; aucun ailleurs (axes jamais combinés, lockedToSplit de NayaFlow).
  assert.equal(toHex(diffToWritePlan(r, applyCombinedValue(r, r, 1, 'vertical:touch:2_fingers', 'pointer_vertical'))[0].data), '01 0d 0f 08 01 00 00 00 ff ff ff ff 0e 0f 08 01 00 00 00 01 00 00 00');
  assert.throws(() => applyCombinedValue(r, r, 1, 'vertical:touch:2_fingers'), fr(/valeur combinée « undefined » inconnue/));
  assert.throws(() => applyCombinedValue(r, r, 1, 'vertical:touch:2_fingers', 'toString'), fr(/inconnue/));
  for (const k of ['rotate:tune:dial', 'horizontal:tune:2_fingers', 'horizontal:tune:3_fingers', 'vertical:tune:3_fingers', 'vertical:touch:3_fingers', 'horizontal:touch:4_fingers', 'vertical:touch:1_finger']) {
    assert.throws(() => applyCombinedValue(r, r, k.includes('touch') ? 1 : 3, k, 'volume'), fr(/valeur combinée non proposée/), k);
  }
  // Paire souris écrite à la main dans le sens de NayaFlow : c'est une valeur du catalogue, admise.
  const manual = withRecord(withRecord(r, 1, 0x0d, concatBytes(0x0d, encodeMouse(1, -1))), 1, 0x0e, concatBytes(0x0e, encodeMouse(1, 1)));
  assert.equal(diffToWritePlan(r, manual).length, 1);
  refuses(r, withRecord(withRecord(r, 1, 0x0d, concatBytes(0x0d, encodeMouse(1, 1))), 1, 0x0e, concatBytes(0x0e, encodeMouse(1, -1))), /valeur combinée complète/);
});

test('Reset d’un geste : octets lus, même si la longueur a changé', () => {
  const r = G.reads[0];
  const t = applyGestureEdit(r, r, 1, 0x11, key(0x68)); // 07 00 → 01 04 68 00 07 00
  assert.equal(diffToWritePlan(r, t).length, 1);
  assert.deepEqual(diffToWritePlan(r, resetRecord(r, t, 1, 0x11)), []);
});

// --- Refus -----------------------------------------------------------------------

test('refus : gestes verrouillés, non confirmés ou en lecture seule (NayaFlow)', () => {
  const r = G.reads[0];
  const F13 = encodeKey({ usage: 0x68 });
  for (const [cfg, slot, name] of [
    [1, 0x05, 'TAP_1'],
    [1, 0x07, 'UP_1'],
    [1, 0x0a, 'RIGHT_1'],
    [1, 0x0b, 'TAP_2'],
    [3, 0x19, 'DOWN_3'],
  ]) {
    assert.throws(() => setModuleGesture(r, cfg, slot, F13), fr(new RegExp(`0x${slot.toString(16).padStart(2, '0')} \\(${name}\\) : en lecture seule`)));
  }
  // Le maintien d'un bouton du Track n'a pas d'emplacement : affiché en lecture seule, sans moitié.
  const hold = gestureGroups(MODULE_TYPE.TRACK)[1].gestures.find((g) => g.key === 'hold:track:button_1');
  assert.deepEqual(hold.halves, []);
  assert.match(hold.readonly, /non représentable/);
  // Tune 3 doigts vertical : la touche nulle lue (action LED simple) n'est jamais « réparée » ;
  // 0x18 accepte une touche (NayaFlow, gestes2), 0x19 reste en lecture seule (jamais vu écrit autrement).
  assert.equal(toHex(r.moduleConfig(3).records[0x18].raw), '18 01 04 00 00 00 00');
  assert.equal(gestureOfSlot(MODULE_TYPE.TUNE, 0x18).half.readonly, null);
  assert.equal(gestureOfSlot(MODULE_TYPE.TUNE, 0x19).half.readonly !== null, true);
  // Touche nulle : non représentable, l'éditeur s'ouvre sans type ; appliquer tel quel n'écrit rien.
  const led = openGestureEditor(r, 3, 0x18);
  assert.deepEqual([led.ed.kind, led.ed.supported], [null, false]);
  assert.deepEqual(applyGestureEditor(r, r, led), { target: r, changed: false });
  assert.throws(() => setModuleGesture(r, 3, 0x18, Uint8Array.of(0x01, 4, 0, 0, 0, 0)), fr(/page HID 0x00/)); // jamais écrite
});

test('refus : emplacements masqués dans NayaFlow', () => {
  const r = G.reads[0];
  for (const [cfg, slot] of [[1, 0x06], [1, 0x0c], [1, 0x14], [1, 0x1f], [2, 0x0f], [2, 0x10], [2, 0x13], [3, 0x09], [3, 0x1c], [3, 0x21], [3, 0x24]]) {
    assert.equal(gestureOfSlot(moduleConfigTypes(r).get(cfg), slot), null);
    assert.throws(() => setModuleGesture(r, cfg, slot, encodeNone()), fr(/emplacement masqué dans NayaFlow|pas un emplacement de geste/));
  }
  assert.throws(() => setModuleGesture(r, 1, 0x04, encodeNone()), fr(/pas un emplacement de geste/)); // MODE
  assert.throws(() => setModuleGesture(r, 1, 0x01, encodeNone()), fr(/pas un emplacement de geste/)); // réglage
});

test('refus : formes d’action non admises dans un geste', () => {
  const r = G.reads[0];
  const bad = [
    [encodeTrans(), /Transparente/],
    [encodeMo(1), /MO\(1\)/],
    [encodeHoldTap({ layer: 1, tap: { usage: 0x28 } }), /Maintien/],
    [Uint8Array.of(0x09, 8, 0x07, 0, 0, 0, 0, 0, 0, 0), /LED/],
    [Uint8Array.of(0x00, 8, 3, 0, 0, 0, 1, 0, 0, 0), /Bluetooth/],
    [Uint8Array.of(0x00, 0x00), /\(vide\)/],
    [Uint8Array.of(0x01, 4, 0x04, 0x00, 0x07, 0x10), /modificateurs droits/],
    [Uint8Array.of(0x01, 4, 0x01, 0x00, 0x0c, 0x00), /usage consumer 0x1 hors sélection/],
    [Uint8Array.of(0x01, 4, 0x00, 0x00, 0x00, 0x00), /page HID 0x00/],
    [encodeMouse(2, 1), /sous-type 2 non admis/],
    [encodeMouse(5, 1), /sous-type 5 non admis/],
    [encodeMouse(8, 1), /sous-type 8 non admis/],
    [encodeMouse(3, 3), /masque de boutons 3/],
    [encodeMouse(3, 0x10), /masque de boutons 16/],
  ];
  for (const [action, pattern] of bad) {
    assert.throws(() => setModuleGesture(r, 1, 0x13, action), fr(pattern), toHex(action));
  }
  // Déplacement ou défilement : jamais dans un appui, ni sur un axe toujours scindé (Touch 3 doigts)…
  assert.throws(() => setModuleGesture(r, 1, 0x13, encodeMouse(4, 1)), fr(/seulement en valeur combinée/));
  assert.throws(() => setModuleGesture(r, 1, 0x15, encodeMouse(4, 1)), fr(/seulement en valeur combinée/));
  assert.throws(() => setModuleGesture(r, 3, 0x10, encodeMouse(4, 2)), fr(/pas de 2 non admis/));
  // … ni sur un axe sans valeur combinée vue en capture (molette Tune, Tune 2 doigts horizontal).
  assert.throws(() => setModuleGesture(r, 3, 0x22, encodeMouse(4, 1)), fr(/seulement en valeur combinée/));
  assert.throws(() => setModuleGesture(r, 3, 0x12, encodeMouse(6, -1)), fr(/seulement en valeur combinée/));
  // … et sur un axe combinable, seulement en paire complète (contrôlé par le plan).
  const half = setModuleGesture(r, 3, 0x10, encodeMouse(4, -1));
  refuses(r, half, /Vertical \(0x11\/0x10\) : un déplacement, un défilement ou une action LED ne s'écrit qu'en valeur combinée/);
  const twice = setModuleGesture(half, 3, 0x11, encodeMouse(4, -1)); // même sens deux fois : pas une valeur combinée
  refuses(r, twice, /valeur combinée/);
  // Sur une touche, la souris reste limitée aux boutons (comportement existant).
  assert.match(writableKeyActionProblems(encodeMouse(4, 1), { layer: 1, layerIndices: [0, 1, 2] }).join(), /sous-type 4 jamais écrit sur une touche/);
});

test('refus : le type vient de la liste des configs (type incohérent, inconnu, config 0)', () => {
  const r = G.reads[0];
  // Liste fabriquée : la config 3 (données du Tune) déclarée TOUCH → 0x08 y est DOWN_1, verrouillé.
  const raw = r.moduleConfigList.raw.slice();
  const entry = r.moduleConfigList.entries.find((e) => e.index === 3);
  const at = raw.findIndex((_, i) => entry.raw.every((b, k) => raw[i + k] === b));
  raw[at + 2] = MODULE_TYPE.TOUCH;
  const mislabelled = Profile.fromStreams({ ...r.streams(), moduleConfigList: raw });
  assert.throws(() => setModuleGesture(mislabelled, 3, 0x08, encodeKey({ usage: 0x68 })), fr(/0x08 \(DOWN_1\) : en lecture seule/));
  refuses(mislabelled, withRecord(mislabelled, 3, 0x08, concatBytes(0x08, encodeKey({ usage: 0x68 }))), /^plan d'écriture refusé : config 3, enregistrement 0x08 \(DOWN_1\) : en lecture seule \(verrouillé dans NayaFlow/);
  raw[at + 2] = 0x05;
  const odd = Profile.fromStreams({ ...r.streams(), moduleConfigList: raw });
  assert.throws(() => setModuleGesture(odd, 3, 0x08, encodeNone()), fr(/type 0x05 sans geste connu/));
  assert.throws(() => setModuleGesture(r, 0, 0x08, encodeNone()), fr(/config 0 n'est jamais écrite/));
  assert.deepEqual(gestureModel({ reference: odd, target: odd, configIndex: 3 }), { groups: [], hidden: [] });
});

// --- Liste blanche ----------------------------------------------------------------

test('liste blanche : contenu des gestes dans WRITE MODULE CONFIG DATA', () => {
  const ctx = { writeEnabled: true, moduleConfigTypes: new Map([[0, 0x80], [1, 0x00], [2, 0x01], [3, 0x02]]) };
  const frame = (data) => ({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.from(data) });
  const ok = (data) => assertAllowed(frame(data), ctx);
  const deny = (data, pattern) => assert.throws(() => assertAllowed(frame(data), ctx), (e) => e instanceof WhitelistError && pattern.test(errorMessage(e, 'fr')));
  ok([2, 0x0b, ...encodeMouse(3, 8)]);
  ok([3, 0x10, ...encodeMouse(4, -1), 0x11, ...encodeMouse(4, 1)]);
  ok([2, 0x05, ...encodeMouse(1, -1), 0x06, ...encodeMouse(1, 1)]);
  // Valeur combinée : paire complète, dans le sens observé, valeur admise pour l'axe, dans la même trame.
  deny([3, 0x10, ...encodeMouse(4, -1)], /Vertical \(0x11\/0x10\) : un déplacement, un défilement ou une action LED ne s'écrit qu'en valeur combinée/); // demi-paire
  deny([3, 0x11, ...encodeMouse(4, 1)], /valeur combinée/); // autre demi-paire
  deny([3, 0x10, ...encodeMouse(4, -1), 0x11, ...encodeMouse(4, -1)], /valeur combinée/); // même sens deux fois
  deny([3, 0x10, ...encodeMouse(4, 1), 0x11, ...encodeMouse(4, -1)], /valeur combinée/); // paire inversée
  ok([3, 0x10, ...encodeMouse(1, -1), 0x11, ...encodeMouse(1, 1)]); // autre valeur du catalogue sur le même axe
  deny([3, 0x10, ...encodeMouse(1, -1), 0x11, ...encodeMouse(4, 1)], /valeur combinée complète/); // deux moitiés de valeurs différentes
  deny([3, 0x10, ...encodeMouse(4, -1), 0x11, ...encodeKey({ usage: 0x04 })], /valeur combinée/);
  deny([3, 0x22, ...encodeMouse(4, -1), 0x23, ...encodeMouse(4, 1)], /seulement en valeur combinée/); // molette Tune : pas de valeur combinée
  ok([1, 0x01, 1, 1, 30, 0x13, 0x07, 0x00]); // réglage puis geste dans la même commande
  deny([1, 0x13, ...encodeMouse(4, 1)], /seulement en valeur combinée/);
  deny([1, 0x13, ...encodeTrans()], /Transparente/);
  deny([1, 0x0b, ...encodeNone()], /0x0b \(TAP_2\) : en lecture seule/);
  deny([2, 0x10, ...encodeNone()], /masqué/);
  deny([3, 0x14, ...encodeKey({ usage: 0x6b })], /0x14 \(PINCH_IN_2\) ne s'écrit qu'en valeur combinée/);
  deny([1, 0x13, 0x01, 0x04, 0x04, 0x00], /tronqué/);
});

// --- Faux clavier et éditeur ---------------------------------------------------------

test('faux clavier : gestes modifiés (longueurs différentes), flash, relecture identique', async () => {
  const fake = new FakeKeyboard({ profile: G.reads[0], seed: 9 });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();
  const ref = session.profile;
  let t = applyGestureEdit(ref, ref, 1, 0x11, key(0x68));
  t = clearGesture(ref, t, 1, 0x19);
  t = applyGestureEdit(ref, t, 2, 0x0e, { kind: 'mouse', button: 2 });
  t = applyCombinedValue(ref, t, 3, 'vertical:tune:2_fingers', 'scroll_vertical');
  t = applyGestureEdit(ref, t, 3, 0x16, { kind: 'combo', page: 0x07, usage: 0x2b, mods: ['LCTRL', 'LSHIFT'] });
  const plan = diffToWritePlan(ref, t);
  assert.deepEqual(plan.map((c) => toHex(c.data)), [
    '01 11 01 04 68 00 07 00 19 07 00',
    '02 0e 0f 08 03 00 00 00 02 00 00 00',
    '03 10 0f 08 04 00 00 00 ff ff ff ff 11 0f 08 04 00 00 00 01 00 00 00 16 01 04 2b 00 07 03',
  ]);
  const report = await session.flash(plan, { target: t });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(fake.currentProfile().streams().moduleConfigs, t.streams().moduleConfigs);
  await session.close();
});

test('éditeur d’action pour les gestes : touche, combinaison, bouton de souris, aucune action', () => {
  assert.deepEqual(GESTURE_KINDS.map((k) => k.kind), ['key', 'combo', 'mouse', 'none']);
  const m3 = encodeMouse(3, 4);
  assert.deepEqual(editorStateFromAction(m3, { gesture: true }).button, 4);
  assert.equal(editorStateFromAction(m3, { gesture: true }).kind, 'mouse');
  assert.equal(editorStateFromAction(m3, { layer: 0, layerIndices: [0, 1, 2] }).supported, false); // touche : pas de souris dans l'éditeur
  assert.equal(toHex(buildAction({ kind: 'mouse', button: 4 }, { gesture: true })), toHex(m3));
  assert.throws(() => buildAction({ kind: 'mouse', button: 4 }, { layer: 0, layerIndices: [0] }), fr(/seulement pour les gestes/));
  assert.throws(() => buildAction({ kind: 'mouse', button: 16 }, { gesture: true }), fr(/M1 à M4/));
  assert.throws(() => buildAction({ kind: 'mo', layer: 1 }, { gesture: true }), fr(/non proposé pour un geste/));
  // Une moitié d'axe en défilement n'est pas représentable dans l'éditeur : signalée, pas réécrite.
  assert.equal(gestureEditorState(G.reads[0], 1, 0x0d).supported, false);
  assert.equal(toHex(concatBytes(0x0d, encodeMouse(4, -1))), toHex(G.reads[0].moduleConfig(1).records[0x0d].raw));
});

test('ouvrir l’éditeur d’une moitié non représentable et appliquer sans rien changer : rien n’est écrit', () => {
  let n = 0;
  for (const read of [...M.reads, ...G.reads, ...G2.reads, ...L.reads, ...C.reads]) {
    for (const cfg of [1, 2, 3]) {
      for (const half of gestureModel({ reference: read, target: read, configIndex: cfg }).groups.flatMap((g) => g.gestures.flatMap((x) => x.halves))) {
        if (!half.editable) continue;
        const opened = gestureEditorState(read, cfg, half.slot);
        if (opened.supported) continue;
        const initial = { ...opened, mods: [...opened.mods] };
        const next = applyGestureEdit(read, read, cfg, half.slot, { ...opened }, { initial });
        assert.equal(next, read, `config ${cfg}, 0x${half.slot.toString(16)}`);
        n++;
      }
    }
  }
  assert.ok(n > 20, `${n} moitiés non représentables`);
  // Un vrai changement dans le formulaire, lui, s'écrit (ici : moitié seule → refusée par le plan, problème montré sur le geste).
  const r = G.reads[0];
  const opened = gestureEditorState(r, 1, 0x0d);
  const t = applyGestureEdit(r, r, 1, 0x0d, { ...opened, kind: 'none' }, { initial: { ...opened, mods: [] } });
  assert.notEqual(t, r);
  const g = gestureModel({ reference: r, target: t, configIndex: 1 }).groups[1].gestures[0];
  assert.match(g.problems.join(), /valeur combinée complète \(.*\), sur les deux emplacements/);
  refuses(r, t, /valeur combinée/);
});

test('une valeur combinée part entière : l’autre moitié est écrite même inchangée', () => {
  const r = G.reads[0];
  // Touch 2 doigts vertical : moitié 0x0e mise sur une touche, puis valeur combinée remise.
  const keyed = withRecord(withRecord(r, 1, 0x0d, concatBytes(0x0d, encodeKey({ usage: 0x04 }))), 1, 0x0e, concatBytes(0x0e, encodeMouse(4, 1)));
  // Appareil : 0x0d = A, 0x0e = SCROLL_UP (moitié isolée lue telle quelle) ; cible : défilement complet.
  const target = applyCombinedValue(keyed, keyed, 1, 'vertical:touch:2_fingers', 'scroll_vertical');
  const plan = diffToWritePlan(keyed, target);
  assert.equal(toHex(plan[0].data), '01 0d 0f 08 04 00 00 00 ff ff ff ff 0e 0f 08 04 00 00 00 01 00 00 00');
  assertAllowed({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: plan[0].data }, { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(r) });
});

test('chemin de l’interface : ouvrir l’éditeur (état initial), appliquer sans changement → rien ; « aucune sélection » sur une action non représentable', () => {
  const r = G.reads[0];
  // Moitié d'une valeur combinée : non représentable, aucun type sélectionné.
  const edit = openGestureEditor(r, 1, 0x0d);
  assert.equal(edit.ed.kind, null);
  assert.equal(edit.ed.supported, false);
  assert.throws(() => buildAction(edit.ed, { gesture: true }), fr(/non proposé/));
  assert.deepEqual(applyGestureEditor(r, r, edit), { target: r, changed: false });
  // Touche représentable : appliquer tel quel ne change rien non plus.
  const tap = openGestureEditor(r, 3, 0x08);
  assert.deepEqual([tap.ed.kind, tap.ed.usage, tap.ed.mods], ['combo', 0x2c, ['LCTRL']]);
  assert.deepEqual(applyGestureEditor(r, r, tap), { target: r, changed: false });
  // Choisir un type puis une touche : écrit.
  Object.assign(tap.ed, { kind: 'key', usage: 0x68, mods: [] });
  const res = applyGestureEditor(r, r, tap);
  assert.equal(res.changed, true);
  assert.equal(toHex(diffToWritePlan(r, res.target)[0].data), '03 08 01 04 68 00 07 00');
});

