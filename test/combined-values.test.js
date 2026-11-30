// Valeurs combinées des gestes : catalogue de NayaFlow, sélection sur chaque axe
// combinable, refus, rejeu des captures strace-gestes2.txt (fixture `gestes2`,
// 3 flashs) et strace-led.txt (fixture `led`, 1 flash), flashs réels depuis la
// page web (15:07, 18:02) et flash réel de couleurs LED depuis l'onglet LED
// (26/11, 19:51 : trames du journal de la page).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, fromHex, toHex } from '../src/protocol/bytes.js';
import { decodeFrame, encodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { GESTURE_LED_OPERATIONS, encodeKey, encodeMouse, encodeNone, encodeRgb, joinPackets } from '../src/protocol/records.js';
import { PlanError, Profile, diffToWritePlan, setModuleGesture } from '../src/model/profile.js';
import { COMBINED_VALUES, MODULE_TYPE, combinedActions, combinedValueOf, gestureGroups, moduleConfigTypes } from '../src/model/module-settings.js';
import { LED_BARS, ledValueToHex } from '../src/model/led-colors.js';
import { applyLedColor } from '../src/ui/led-editor-model.js';
import { planToFrames } from '../src/device/session.js';
import {
  COMBINED_NONE,
  applyCombinedValue,
  applyGestureEdit,
  applySetting,
  clearGesture,
  combinedOptions,
  gestureModel,
} from '../src/ui/module-editor-model.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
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
const G2 = load('gestes2');
const L = load('led');
const C = load('couleurs');
const frames = (plan, device) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));
const key = (usage, page = 0x07) => ({ kind: 'key', page, usage, mods: [] });
const ackOf = (config) => toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(config) }));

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

function refuses(device, target, pattern) {
  assert.throws(
    () => diffToWritePlan(device, target),
    (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'fr')),
  );
}

function whitelist(device) {
  const ctx = { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(device) };
  const frame = (data) => ({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.from(data) });
  return {
    ok: (data) => assertAllowed(frame(data), ctx),
    deny: (data, pattern) => assert.throws(() => assertAllowed(frame(data), ctx), (e) => e instanceof WhitelistError && pattern.test(errorMessage(e, 'fr'))),
  };
}

// --- Catalogue ---------------------------------------------------------------

test('catalogue : les opérations LED du catalogue sont toutes admises dans un geste (GESTURE_LED_OPERATIONS)', () => {
  const leds = Object.values(COMBINED_VALUES).flatMap((v) => [v.first, v.second]).filter((a) => a.led !== undefined).map((a) => a.led);
  assert.deepEqual([...new Set(leds)].sort((x, y) => x - y), [...GESTURE_LED_OPERATIONS].sort((x, y) => x - y));
});

test('catalogue : les 10 valeurs combinées de NayaFlow, encodage de chaque moitié (1re action = octet bas)', () => {
  const expected = {
    scroll_vertical: ['V_SCROLL_VERTICAL', '0f 08 04 00 00 00 01 00 00 00', '0f 08 04 00 00 00 ff ff ff ff'],
    scroll_horizontal: ['V_SCROLL_HORIZONTAL', '0f 08 06 00 00 00 ff ff ff ff', '0f 08 06 00 00 00 01 00 00 00'],
    pointer_vertical: ['V_MOUSE_VERTICAL', '0f 08 01 00 00 00 01 00 00 00', '0f 08 01 00 00 00 ff ff ff ff'],
    pointer_horizontal: ['V_MOUSE_HORIZONTAL', '0f 08 00 00 00 00 ff ff ff ff', '0f 08 00 00 00 00 01 00 00 00'],
    volume: ['V_VOLUME', '01 04 ea 00 0c 00', '01 04 e9 00 0c 00'],
    brightness: ['V_BRIGHTNESS', '01 04 70 00 0c 00', '01 04 6f 00 0c 00'],
    arrows_vertical: ['V_VERTICAL', '01 04 51 00 07 00', '01 04 52 00 07 00'],
    arrows_horizontal: ['V_HORIZONTAL', '01 04 50 00 07 00', '01 04 4f 00 07 00'],
    led_brightness: ['V_LED_BRIGHTNESS', '09 08 08 00 00 00 00 00 00 00', '09 08 07 00 00 00 00 00 00 00'],
    led_speed: ['V_LED_SPEED', '09 08 09 00 00 00 00 00 00 00', '09 08 0a 00 00 00 00 00 00 00'],
  };
  assert.deepEqual(Object.keys(COMBINED_VALUES), Object.keys(expected));
  for (const [k, [nayaflow, first, second]] of Object.entries(expected)) {
    assert.equal(COMBINED_VALUES[k].nayaflow, nayaflow);
    const a = combinedActions(k);
    assert.deepEqual([toHex(a.first), toHex(a.second)], [first, second], k);
    assert.deepEqual(combinedValueOf(a.first, a.second), { key: k, inverted: false, label: COMBINED_VALUES[k].label });
    assert.deepEqual(combinedValueOf(a.second, a.first), { key: k, inverted: true, label: COMBINED_VALUES[k].label });
  }
  assert.equal(COMBINED_VALUES.led_brightness.label, 'Luminosité des LED');
  assert.equal(COMBINED_VALUES.led_speed.label, 'Vitesse d’animation des LED');
  assert.deepEqual(combinedOptions().map((o) => o.key), [COMBINED_NONE, ...Object.keys(expected)]);
  // Deux « aucune action » ne sont pas une valeur combinée (le badge ne s'affiche pas sur un axe vide).
  assert.equal(combinedValueOf(encodeNone(), encodeNone()), null);
  assert.throws(() => combinedActions('constructor'), fr(/inconnue/));
});

// --- Axes combinables ---------------------------------------------------------

const COMBINABLE = {
  [MODULE_TYPE.TOUCH]: [['vertical:touch:2_fingers', 0x0e, 0x0d], ['horizontal:touch:2_fingers', 0x0f, 0x10], ['pinch&spread:touch:2_fingers', 0x11, 0x12]],
  [MODULE_TYPE.TRACK]: [['vertical:track', 0x06, 0x05], ['horizontal:track', 0x07, 0x08], ['rotate:track', 0x09, 0x0a]],
  [MODULE_TYPE.TUNE]: [
    ['vertical:tune:1_finger', 0x0b, 0x0a],
    ['horizontal:tune:1_finger', 0x0c, 0x0d],
    ['vertical:tune:2_fingers', 0x11, 0x10],
    ['pinch&spread:tune:2_fingers', 0x14, 0x15],
  ],
};
const CONFIG_OF_TYPE = { [MODULE_TYPE.TOUCH]: 1, [MODULE_TYPE.TRACK]: 2, [MODULE_TYPE.TUNE]: 3 };

test('axes combinables : les 8 d’avant plus les deux pincer/écarter, jamais les axes lockedToSplit', () => {
  for (const type of [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE]) {
    const axes = gestureGroups(type)
      .flatMap((g) => g.gestures)
      .filter((g) => g.combinable)
      .map((g) => [g.key, g.first, g.second]);
    assert.deepEqual(axes, COMBINABLE[type]);
  }
});

test('sélection : chaque valeur du catalogue et « aucune action » sur chaque axe combinable → plan et liste blanche cohérents', () => {
  const r = G2.reads[0];
  const { ok } = whitelist(r);
  let n = 0;
  for (const [type, axes] of Object.entries(COMBINABLE)) {
    const cfg = CONFIG_OF_TYPE[type];
    for (const [gestureKey, first, second] of axes) {
      for (const { key: value } of combinedOptions()) {
        const t = applyCombinedValue(r, r, cfg, gestureKey, value);
        const g = gestureModel({ reference: r, target: t, configIndex: cfg })
          .groups.flatMap((x) => x.gestures)
          .find((x) => x.key === gestureKey);
        assert.equal(g.combinedSelected, value, `${gestureKey} ← ${value}`);
        assert.deepEqual(g.problems, []);
        const plan = diffToWritePlan(r, t);
        const actions = value === COMBINED_NONE ? { first: encodeNone(), second: encodeNone() } : combinedActions(value);
        const halves = [
          [first, actions.first],
          [second, actions.second],
        ].sort((a, b) => a[0] - b[0]);
        const before = (slot) => toHex(r.moduleConfig(cfg).records.find((x) => x.index === slot).raw.subarray(1));
        const unchanged = halves.every(([slot, bytes]) => before(slot) === toHex(bytes));
        if (unchanged) {
          assert.deepEqual(plan, [], `${gestureKey} ← ${value} déjà en place`);
          continue;
        }
        assert.equal(plan.length, 1);
        // Les octets écrits sont ceux du catalogue ; une moitié inchangée ne part que si la valeur doit partir entière.
        for (const [slot, bytes] of halves) {
          const rec = toHex(concatBytes(slot, bytes));
          if (before(slot) !== toHex(bytes)) assert.ok(toHex(plan[0].data).includes(rec), `${gestureKey} ← ${value} : ${rec}`);
        }
        ok(plan[0].data);
        n++;
      }
    }
  }
  assert.ok(n > 90, `${n} sélections écrites`);
});

test('sélection : la moitié inchangée part aussi pour un mouvement, une LED ou le pincer Tune (0x14)', () => {
  const r = G2.reads[1]; // après le flash 1 : Touch pincer/écarter sans action, Tune pincer/écarter = Volume
  const pinch = (cfg, key, value) => toHex(diffToWritePlan(r, applyCombinedValue(r, r, cfg, key, value))[0].data);
  // Touch : aucune action → Luminosité de l'écran, les deux moitiés changent.
  assert.equal(pinch(1, 'pinch&spread:touch:2_fingers', 'brightness'), '01 11 01 04 70 00 0c 00 12 01 04 6f 00 0c 00');
  // Tune : 0x15 déjà C_VOL_UP, seul 0x14 change (vide → C_VOL_DOWN) ; 0x15 part quand même (0x14 jamais seul).
  const noneFirst = withRecord(r, 3, 0x14, concatBytes(0x14, encodeNone())); // appareil : 0x14 vide, 0x15 = C_VOL_UP
  assert.equal(
    toHex(diffToWritePlan(noneFirst, applyCombinedValue(noneFirst, noneFirst, 3, 'pinch&spread:tune:2_fingers', 'volume'))[0].data),
    '03 14 01 04 ea 00 0c 00 15 01 04 e9 00 0c 00',
  );
  // Mouvement : Track rotation, 0x0a déjà MOUSE_RIGHT, seul 0x09 change → les deux partent, trame admise.
  const right = withRecord(r, 2, 0x09, concatBytes(0x09, encodeNone()));
  const rot = diffToWritePlan(right, applyCombinedValue(right, right, 2, 'rotate:track', 'pointer_horizontal'));
  assert.equal(toHex(rot[0].data), '02 09 0f 08 00 00 00 00 ff ff ff ff 0a 0f 08 00 00 00 00 01 00 00 00');
  whitelist(right).ok(rot[0].data);
  // 0x15 modifié seul n'entraîne pas 0x14 (capture gestes : 0x15 ← F17 seul) ; l'interface n'y voit aucun problème.
  const problems = (ref, t) => gestureModel({ reference: ref, target: t, configIndex: 3 }).groups.flatMap((g) => g.gestures).find((g) => g.key === 'pinch&spread:tune:2_fingers').problems;
  for (const ref of [r, G.reads[2]]) {
    const spread = applyGestureEdit(ref, ref, 3, 0x15, key(0x6c));
    assert.equal(toHex(diffToWritePlan(ref, spread)[0].data).split(' ').slice(0, 2).join(' '), '03 15');
    assert.deepEqual(problems(ref, spread), []);
  }
  assert.equal(toHex(diffToWritePlan(r, applyGestureEdit(r, r, 3, 0x15, key(0x6c)))[0].data), '03 15 01 04 6c 00 07 00');
  // 0x14 modifié seul (setter) : problème signalé sur le geste, comme le refus du plan.
  assert.match(problems(r, setModuleGesture(r, 3, 0x14, encodeKey({ usage: 0x68 }))).join(), /0x14 \(PINCH_IN_2\) ne s'écrit qu'en valeur combinée/);
});

// --- Refus ------------------------------------------------------------------------

test('refus : moitié isolée d’un mouvement ou d’une LED, Tune 0x14 seul, action LED simple', () => {
  const r = G2.reads[0];
  const { ok, deny } = whitelist(r);
  // Mouvement ou LED : seulement en paire complète du catalogue, dans le sens de NayaFlow.
  refuses(r, setModuleGesture(r, 2, 0x09, encodeMouse(0, -1)), /Rotation \(0x09\/0x0a\) : un déplacement, un défilement ou une action LED ne s'écrit qu'en valeur combinée complète/);
  refuses(r, setModuleGesture(r, 1, 0x11, encodeRgb(8)), /Pincer et écarter \(0x11\/0x12\) : .*valeur combinée complète/);
  const { first, second } = combinedActions('led_brightness');
  refuses(r, setModuleGesture(setModuleGesture(r, 1, 0x11, second), 1, 0x12, first), /valeur combinée complète/); // sens inversé
  deny([1, 0x11, ...encodeRgb(8)], /valeur combinée complète/);
  deny([1, 0x11, ...encodeRgb(8), 0x12, ...encodeRgb(8)], /valeur combinée complète/);
  deny([1, 0x11, ...encodeRgb(8), 0x12, ...encodeKey({ usage: 0xe9, page: 0x0c })], /valeur combinée complète/);
  ok([1, 0x11, ...encodeRgb(8), 0x12, ...encodeRgb(7)]);
  // Une LED hors des opérations d'une valeur combinée, ou hors d'un axe combinable : refusée.
  deny([1, 0x11, ...encodeRgb(0x0b), 0x12, ...encodeRgb(7)], /seules les LED d'une valeur combinée/);
  assert.throws(() => setModuleGesture(r, 1, 0x13, encodeRgb(7)), fr(/LED : seulement en valeur combinée/));
  assert.throws(() => setModuleGesture(r, 3, 0x22, encodeRgb(9)), fr(/LED : seulement en valeur combinée/)); // molette Tune
  assert.throws(() => setModuleGesture(r, 1, 0x11, encodeRgb(7, 1)), fr(/seules les LED d'une valeur combinée/));
  // Action LED simple de NayaFlow (touche nulle) : jamais écrite, jamais proposée.
  assert.throws(() => setModuleGesture(r, 3, 0x18, Uint8Array.of(0x01, 4, 0, 0, 0, 0)), fr(/page HID 0x00/));
  deny([3, 0x18, 0x01, 0x04, 0, 0, 0, 0], /page HID 0x00/);
  // Tune 0x14 : seulement avec 0x15, en valeur du catalogue ou deux « aucune action ».
  refuses(r, setModuleGesture(r, 3, 0x14, encodeKey({ usage: 0x68 })), /0x14 \(PINCH_IN_2\) ne s'écrit qu'en valeur combinée/);
  refuses(r, setModuleGesture(r, 3, 0x14, encodeKey({ usage: 0xea, page: 0x0c })), /0x14 \(PINCH_IN_2\)/); // 0x15 sans action : pas Volume
  deny([3, 0x14, ...encodeKey({ usage: 0xea, page: 0x0c })], /0x14 \(PINCH_IN_2\) ne s'écrit qu'en valeur combinée/);
  deny([3, 0x14, ...encodeKey({ usage: 0x68 }), 0x15, ...encodeKey({ usage: 0x69 })], /0x14 \(PINCH_IN_2\)/);
  ok([3, 0x14, ...encodeKey({ usage: 0xea, page: 0x0c }), 0x15, ...encodeKey({ usage: 0xe9, page: 0x0c })]);
  ok([3, 0x14, ...encodeNone(), 0x15, ...encodeNone()]);
  ok([3, 0x15, ...encodeKey({ usage: 0x6c })]); // 0x15 seul : admis (capture gestes)
  // Chemin de l'interface : 0x14 n'est pas modifiable seul.
  const model = gestureModel({ reference: r, target: r, configIndex: 3 });
  const tunePinch = model.groups.flatMap((g) => g.gestures).find((g) => g.key === 'pinch&spread:tune:2_fingers');
  assert.deepEqual(tunePinch.halves.map((x) => [x.slot, x.editable, x.combinedOnly]), [[0x14, false, true], [0x15, true, false]]);
  assert.throws(() => applyGestureEdit(r, r, 3, 0x14, key(0x68)), fr(/modifiable seulement par la valeur combinée/));
  assert.equal(clearGesture(r, r, 3, 0x14), r); // déjà sans action : rien
  assert.throws(() => clearGesture(G2.reads[1], G2.reads[1], 3, 0x14), fr(/modifiable seulement par la valeur combinée/));
});

// --- Capture strace-gestes2.txt ---------------------------------------------------

test('fixture gestes2 : 4 lectures, 3 flashs, 8 écritures accusées', () => {
  assert.equal(G2.reads.length, 4);
  assert.deepEqual(G2.flashes.map((f) => f.frames.map((x) => x.frame.data[0])), [[1, 2, 3], [1, 2], [1, 2, 3]]);
  for (const f of G2.flashes.flatMap((x) => x.frames)) assert.equal(f.ack, ackOf(f.frame.data[0]));
});

/** Flash 3 de gestes2 sans l'écriture LED simple de Tune 0x18 (touche nulle, refusée). */
const flash3WithoutLed = () => {
  const [a, b, c] = G2.flashes[2].frames;
  assert.equal(toHex(c.frame.data), '03 14 07 00 15 07 00 18 01 04 00 00 00 00');
  return [toHex(a.frame.data), toHex(b.frame.data), '03 14 07 00 15 07 00'];
};

test('gestes2 : flashs 1 et 2 reproduits à l’octet près par le plan ; flash 3 sans l’action LED simple de 0x18', () => {
  for (const i of [0, 1]) {
    assert.deepEqual(frames(diffToWritePlan(G2.reads[i], G2.reads[i + 1]), G2.reads[i]), G2.flashes[i].frames.map((f) => f.hex), `flash ${i + 1}`);
  }
  // Flash 3 : NayaFlow écrit LED_BRIGHTNESS_UP sur Tune 0x18 en touche nulle 01 04 00 00 00 00 ;
  // cette action n'a pas de sens au clavier et n'est jamais écrite : le plan refuse 0x18, et seulement lui.
  const [before, after] = [G2.reads[2], G2.reads[3]];
  assert.throws(
    () => diffToWritePlan(before, after),
    (e) => e instanceof PlanError && e.errors.length === 1 && /config 3, enregistrement 0x18 \(UP_3\) : page HID 0x00/.test(e.errors[0]),
  );
  const kept = withRecord(after, 3, 0x18, before.moduleConfig(3).records.find((x) => x.index === 0x18).raw);
  const plan = diffToWritePlan(before, kept);
  assert.deepEqual(plan.map((c) => toHex(c.data)), flash3WithoutLed());
  assert.deepEqual(frames(plan, before).slice(0, 2), G2.flashes[2].frames.slice(0, 2).map((f) => f.hex));
});

test('gestes2 : flashs reproduits par l’interface (sélecteur de valeur combinée)', () => {
  const play = (i, ops) => {
    const ref = G2.reads[i];
    let t = ref;
    for (const op of ops) t = op(ref, t);
    return diffToWritePlan(ref, t);
  };
  // 14:23 : Touch appui 4 doigts ← TAB ; Track défilement 10 ; Tune pincer/écarter = Volume, 3 doigts haut ← C_VOLUME_UP.
  let plan = play(0, [
    (r, t) => applyGestureEdit(r, t, 1, 0x19, key(0x2b)),
    (r, t) => applySetting(r, t, 2, 0x01, 10),
    (r, t) => applyCombinedValue(r, t, 3, 'pinch&spread:tune:2_fingers', 'volume'),
    (r, t) => applyGestureEdit(r, t, 3, 0x18, key(0xe9, 0x0c)),
  ]);
  assert.deepEqual(frames(plan, G2.reads[0]), G2.flashes[0].frames.map((f) => f.hex));
  // 14:25 : Touch pincer/écarter = Volume ; Track rotation = déplacement horizontal du pointeur.
  plan = play(1, [
    (r, t) => applyCombinedValue(r, t, 1, 'pinch&spread:touch:2_fingers', 'volume'),
    (r, t) => applyCombinedValue(r, t, 2, 'rotate:track', 'pointer_horizontal'),
  ]);
  assert.deepEqual(frames(plan, G2.reads[1]), G2.flashes[1].frames.map((f) => f.hex));
  // 14:27 : pincer/écarter Touch et Tune sans action ; Track rotation = déplacement vertical ;
  // Tune 3 doigts haut = action LED simple, non proposée par l'interface (laissée telle quelle).
  plan = play(2, [
    (r, t) => applyCombinedValue(r, t, 1, 'pinch&spread:touch:2_fingers', COMBINED_NONE),
    (r, t) => applyCombinedValue(r, t, 2, 'rotate:track', 'pointer_vertical'),
    (r, t) => applyCombinedValue(r, t, 3, 'pinch&spread:tune:2_fingers', COMBINED_NONE),
  ]);
  assert.deepEqual(plan.map((c) => toHex(c.data)), flash3WithoutLed());
  // Les valeurs lues après chaque flash sont présélectionnées dans le sélecteur.
  const selected = (read, cfg, k) => gestureModel({ reference: read, target: read, configIndex: cfg }).groups.flatMap((g) => g.gestures).find((g) => g.key === k).combinedSelected;
  assert.equal(selected(G2.reads[1], 3, 'pinch&spread:tune:2_fingers'), 'volume');
  assert.equal(selected(G2.reads[2], 2, 'rotate:track'), 'pointer_horizontal');
  assert.equal(selected(G2.reads[3], 1, 'pinch&spread:touch:2_fingers'), COMBINED_NONE);
  assert.equal(selected(G2.reads[3], 2, 'rotate:track'), 'pointer_vertical');
});

// Flash réel depuis la page web (26/11/2026, 15:07, relecture identique) : Touch appui
// 4 doigts ← LGUI+TAB, Track vitesse de défilement 10 → 33, Track rotation ← Défilement vertical.
// Lecture avant = dernière lecture de strace-gestes2.
const REAL_COMBINED_FLASH = {
  writes: [
    'aa 00 50 00 30 0b 10 0c 00 01 19 01 04 2b 00 07 08 25 04',
    'aa 00 50 00 30 1e 10 0c 00 02 01 01 01 21 09 0f 08 04 00 00 00 01 00 00 00 0a 0f 08 04 00 00 00 ff ff ff ff 3c 04',
  ],
  acks: ['aa 50 00 00 30 04 10 0c 00 01 1d 04', 'aa 50 00 00 30 04 10 0c 00 02 1e 04'],
};

test('flash réel de valeur combinée depuis la page (15:07) : trames écrites et accusés', () => {
  const ref = G2.reads.at(-1);
  let t = applyGestureEdit(ref, ref, 1, 0x19, { kind: 'combo', page: 0x07, usage: 0x2b, mods: ['LGUI'] });
  t = applySetting(ref, t, 2, 0x01, 33);
  t = applyCombinedValue(ref, t, 2, 'rotate:track', 'scroll_vertical');
  assert.deepEqual(frames(diffToWritePlan(ref, t), ref), REAL_COMBINED_FLASH.writes);
  REAL_COMBINED_FLASH.writes.forEach((w, i) => assert.equal(ackOf(parseInt(w.split(' ')[9], 16)), REAL_COMBINED_FLASH.acks[i]));
  // La capture LED (15:13) commence par l'état laissé par ce flash : configs 1 et 2 identiques.
  const streams = (p) => Object.fromEntries(p.streams().moduleConfigs.map((c) => [c.index, toHex(c.stream)]));
  const [mine, next] = [streams(t), streams(L.reads[0])];
  assert.equal(mine[1], next[1]);
  assert.equal(mine[2], next[2]);
});

// --- Capture strace-led.txt -----------------------------------------------------------

test('fixture led : 2 lectures, 1 flash, 3 écritures accusées', () => {
  assert.equal(L.reads.length, 2);
  assert.deepEqual(L.flashes.map((f) => f.frames.map((x) => x.frame.data[0])), [[1, 2, 3]]);
  for (const f of L.flashes[0].frames) assert.equal(f.ack, ackOf(f.frame.data[0]));
});

test('led : flash reproduit à l’octet près par le plan et par l’interface (valeurs combinées LED en rgb_ug)', () => {
  const [ref, after] = L.reads;
  const expected = L.flashes[0].frames.map((f) => f.hex);
  assert.deepEqual(frames(diffToWritePlan(ref, after), ref), expected);
  let t = applyCombinedValue(ref, ref, 1, 'pinch&spread:touch:2_fingers', 'led_brightness');
  t = applyGestureEdit(ref, t, 1, 0x19, key(0x2b));
  t = applySetting(ref, t, 2, 0x01, 10);
  t = applyCombinedValue(ref, t, 2, 'rotate:track', 'pointer_vertical');
  t = applyCombinedValue(ref, t, 3, 'pinch&spread:tune:2_fingers', 'led_speed');
  assert.deepEqual(frames(diffToWritePlan(ref, t), ref), expected);
  assert.deepEqual(diffToWritePlan(after, t), []); // cible = relecture
  const model = (cfg) => gestureModel({ reference: after, target: after, configIndex: cfg }).groups.flatMap((g) => g.gestures);
  assert.equal(model(1).find((g) => g.key === 'pinch&spread:touch:2_fingers').combinedSelected, 'led_brightness');
  assert.equal(model(3).find((g) => g.key === 'pinch&spread:tune:2_fingers').combinedSelected, 'led_speed');
});

// --- Flash réel depuis la page (18:02) : sélecteur de valeur combinée ------------------

// Journal de la page : relecture 0x100B avant (18:01:41) et après (18:02:42) le flash, configs 2 et 3.
const REAL_PICKER_FLASH = {
  before: {
    2: '00 01 01 0a 01 01 01 0a 02 01 01 32 03 01 01 01 04 01 01 00 05 0f 08 01 00 00 00 ff ff ff ff 06 0f 08 01 00 00 00 01 00 00 00 07 0f 08 00 00 00 00 ff ff ff ff 08 0f 08 00 00 00 00 01 00 00 00 09 0f 08 01 00 00 00 01 00 00 00 0a 0f 08 01 00 00 00 ff ff ff ff 0b 0f 08 03 00 00 00 01 00 00 00 0c 0f 08 03 00 00 00 04 00 00 00 0d 0f 08 03 00 00 00 02 00 00 00 0e 0f 08 03 00 00 00 08 00 00 00 0f 07 00 10 0f 08 04 00 00 00 ff ff ff ff 11 0f 08 04 00 00 00 01 00 00 00 12 0f 08 06 00 00 00 ff ff ff ff 13 0f 08 06 00 00 00 01 00 00 00 14 07 00 15 07 00 16 07 00 17 07 00 18 07 00 19 07 00 1a 07 00 1b 07 00 1c 07 00 1d 07 00 1e 07 00 1f 07 00 20 07 00 21 07 00 22 07 00 23 07 00 24 00 00 25 00 00 26 00 00 27 00 00',
    3: '00 01 01 0a 01 01 01 01 02 01 01 32 03 01 01 01 04 01 01 00 05 01 01 0e 06 01 01 64 07 01 01 01 08 01 04 2c 00 07 01 09 07 00 0a 0f 08 04 00 00 00 ff ff ff ff 0b 0f 08 04 00 00 00 01 00 00 00 0c 0f 08 06 00 00 00 ff ff ff ff 0d 0f 08 06 00 00 00 01 00 00 00 0e 01 04 cd 00 0c 00 0f 07 00 10 01 04 6f 00 0c 00 11 01 04 70 00 0c 00 12 01 04 b4 00 0c 00 13 01 04 b3 00 0c 00 14 09 08 09 00 00 00 00 00 00 00 15 09 08 0a 00 00 00 00 00 00 00 16 01 04 e2 00 0c 00 17 07 00 18 01 04 00 00 00 00 19 01 04 00 00 00 00 1a 01 04 b6 00 0c 00 1b 01 04 b5 00 0c 00 1c 07 00 1d 07 00 1e 07 00 1f 07 00 20 07 00 21 07 00 22 01 04 2b 00 07 00 23 01 04 2b 00 07 02 24 00 00 25 00 00 26 00 00 27 00 00',
  },
  writes: [
    'aa 00 50 00 30 1a 10 0c 00 02 09 0f 08 04 00 00 00 01 00 00 00 0a 0f 08 04 00 00 00 ff ff ff ff 1c 04',
    'aa 00 50 00 30 12 10 0c 00 03 14 01 04 ea 00 0c 00 15 01 04 e9 00 0c 00 1d 04',
  ],
  acks: ['aa 50 00 00 30 04 10 0c 00 02 1e 04', 'aa 50 00 00 30 04 10 0c 00 03 1f 04'],
  after: {
    2: '00 01 01 0a 01 01 01 0a 02 01 01 32 03 01 01 01 04 01 01 00 05 0f 08 01 00 00 00 ff ff ff ff 06 0f 08 01 00 00 00 01 00 00 00 07 0f 08 00 00 00 00 ff ff ff ff 08 0f 08 00 00 00 00 01 00 00 00 09 0f 08 04 00 00 00 01 00 00 00 0a 0f 08 04 00 00 00 ff ff ff ff 0b 0f 08 03 00 00 00 01 00 00 00 0c 0f 08 03 00 00 00 04 00 00 00 0d 0f 08 03 00 00 00 02 00 00 00 0e 0f 08 03 00 00 00 08 00 00 00 0f 07 00 10 0f 08 04 00 00 00 ff ff ff ff 11 0f 08 04 00 00 00 01 00 00 00 12 0f 08 06 00 00 00 ff ff ff ff 13 0f 08 06 00 00 00 01 00 00 00 14 07 00 15 07 00 16 07 00 17 07 00 18 07 00 19 07 00 1a 07 00 1b 07 00 1c 07 00 1d 07 00 1e 07 00 1f 07 00 20 07 00 21 07 00 22 07 00 23 07 00 24 00 00 25 00 00 26 00 00 27 00 00',
    3: '00 01 01 0a 01 01 01 01 02 01 01 32 03 01 01 01 04 01 01 00 05 01 01 0e 06 01 01 64 07 01 01 01 08 01 04 2c 00 07 01 09 07 00 0a 0f 08 04 00 00 00 ff ff ff ff 0b 0f 08 04 00 00 00 01 00 00 00 0c 0f 08 06 00 00 00 ff ff ff ff 0d 0f 08 06 00 00 00 01 00 00 00 0e 01 04 cd 00 0c 00 0f 07 00 10 01 04 6f 00 0c 00 11 01 04 70 00 0c 00 12 01 04 b4 00 0c 00 13 01 04 b3 00 0c 00 14 01 04 ea 00 0c 00 15 01 04 e9 00 0c 00 16 01 04 e2 00 0c 00 17 07 00 18 01 04 00 00 00 00 19 01 04 00 00 00 00 1a 01 04 b6 00 0c 00 1b 01 04 b5 00 0c 00 1c 07 00 1d 07 00 1e 07 00 1f 07 00 20 07 00 21 07 00 22 01 04 2b 00 07 00 23 01 04 2b 00 07 02 24 00 00 25 00 00 26 00 00 27 00 00',
  },
};

test('flash réel depuis le sélecteur (18:02) : Track rotation → défilement vertical, Tune pincer → volume', () => {
  const ref = L.reads.at(-1);
  const streams = (p) => Object.fromEntries(p.streams().moduleConfigs.map((c) => [c.index, toHex(c.stream)]));
  // Le clavier est parti de l'état laissé par la capture LED.
  assert.equal(streams(ref)[2], REAL_PICKER_FLASH.before[2]);
  assert.equal(streams(ref)[3], REAL_PICKER_FLASH.before[3]);
  let t = applyCombinedValue(ref, ref, 2, 'rotate:track', 'scroll_vertical');
  t = applyCombinedValue(ref, t, 3, 'pinch&spread:tune:2_fingers', 'volume');
  assert.deepEqual(frames(diffToWritePlan(ref, t), ref), REAL_PICKER_FLASH.writes);
  REAL_PICKER_FLASH.writes.forEach((w, i) => assert.equal(ackOf(parseInt(w.split(' ')[9], 16)), REAL_PICKER_FLASH.acks[i]));
  assert.equal(streams(t)[2], REAL_PICKER_FLASH.after[2]);
  assert.equal(streams(t)[3], REAL_PICKER_FLASH.after[3]);
  const model = (cfg) => gestureModel({ reference: t, target: t, configIndex: cfg }).groups.flatMap((g) => g.gestures);
  assert.equal(model(2).find((g) => g.key === 'rotate:track').combinedSelected, 'scroll_vertical');
  assert.equal(model(3).find((g) => g.key === 'pinch&spread:tune:2_fingers').combinedSelected, 'volume');
});

// --- Flash réel de couleurs depuis l'onglet LED (26/11, 19:51) -------------------------

// Journal de la page (firmware Left 0.3.41.0) : READ LED MAP DATA (0x100D) de la carte 2
// avant (19:49:06) et après (19:51:36) le flash, WRITE LED MAP DATA (0x100E) envoyée par
// la page (couche 2 : LED 0x45 → #00FF00, Barre lumineuse 1 → #0000FF) et son accusé.
const REAL_LED_FLASH = {
  before: [
    'aa 50 00 02 30 f5 10 0d 01 02 00 26 00 64 01 26 00 64 02 26 00 64 03 26 00 64 04 26 00 64 05 26 00 64 06 26 00 64 07 26 00 64 08 26 00 64 09 26 00 64 0a 26 00 64 0b 26 00 64 0c 26 00 64 0d 26 00 64 0e 26 00 64 0f 26 00 64 10 26 00 64 11 26 00 64 12 26 00 64 13 26 00 64 14 26 00 64 15 26 00 64 16 26 00 64 17 26 00 64 18 26 00 64 19 26 00 64 1a 26 00 64 1b 26 00 64 1c 26 00 64 1d 26 00 64 1e 26 00 64 1f 26 00 64 20 26 00 64 21 26 00 64 22 26 00 64 23 26 00 64 24 26 00 64 25 26 00 64 26 26 00 64 27 26 00 64 28 26 00 64 29 26 00 64 2a 26 00 64 2b 26 00 64 2c 26 00 64 2d 26 00 64 2e 26 00 64 2f 26 00 64 30 26 00 64 31 26 00 64 32 26 00 64 33 26 00 64 34 26 00 64 35 26 00 64 36 26 00 64 37 26 00 64 38 26 00 64 39 26 00 64 3a 26 00 64 3b 26 00 64 3c 22 04',
    'aa 50 00 01 30 f5 10 0d 01 02 26 00 64 3d 26 00 64 3e 26 00 64 3f 26 00 64 40 26 00 64 41 26 00 64 42 26 00 64 43 26 00 64 44 26 00 64 45 0e 01 64 46 00 00 31 47 00 00 64 48 26 00 64 49 26 00 64 4a 26 00 64 4b 26 00 64 4c 26 00 64 4d 26 00 64 4e 26 00 64 4f 26 00 64 50 26 00 64 51 26 00 64 52 26 00 64 53 26 00 64 54 26 00 64 55 26 00 64 56 26 00 64 57 26 00 64 58 26 00 64 59 26 00 64 5a 26 00 64 5b 26 00 64 5c 26 00 64 5d 26 00 64 5e 26 00 64 5f 26 00 64 60 26 00 64 61 26 00 64 62 26 00 64 63 26 00 64 64 26 00 64 65 26 00 64 66 26 00 64 67 26 00 64 68 26 00 64 69 26 00 64 6a 26 00 64 6b 26 00 64 6c 26 00 64 6d 26 00 64 6e 26 00 64 6f 26 00 64 70 26 00 64 71 26 00 64 72 26 00 64 73 26 00 64 74 26 00 64 75 26 00 64 76 26 00 64 77 26 00 64 78 26 00 04',
    'aa 50 00 00 30 42 10 0d 00 02 00 64 79 26 00 64 7a 26 00 64 7b 26 00 64 7c 26 00 64 7d 26 00 64 7e 26 00 64 7f 26 00 64 80 26 00 64 81 26 00 64 82 26 00 64 83 26 00 64 84 26 00 64 85 26 00 64 86 26 00 64 87 26 00 64 41 04',
  ],
  write: 'aa 00 50 00 30 68 10 0e 00 02 45 78 00 64 58 f0 00 64 59 f0 00 64 5a f0 00 64 5b f0 00 64 5c f0 00 64 5d f0 00 64 5e f0 00 64 5f f0 00 64 60 f0 00 64 61 f0 00 64 62 f0 00 64 63 f0 00 64 64 f0 00 64 65 f0 00 64 66 f0 00 64 67 f0 00 64 68 f0 00 64 69 f0 00 64 6a f0 00 64 6b f0 00 64 6c f0 00 64 6d f0 00 64 6e f0 00 64 6f f0 00 64 45 04',
  ack: 'aa 50 00 00 30 04 10 0e 00 02 1c 04',
  after: [
    'aa 50 00 02 30 f5 10 0d 01 02 00 26 00 64 01 26 00 64 02 26 00 64 03 26 00 64 04 26 00 64 05 26 00 64 06 26 00 64 07 26 00 64 08 26 00 64 09 26 00 64 0a 26 00 64 0b 26 00 64 0c 26 00 64 0d 26 00 64 0e 26 00 64 0f 26 00 64 10 26 00 64 11 26 00 64 12 26 00 64 13 26 00 64 14 26 00 64 15 26 00 64 16 26 00 64 17 26 00 64 18 26 00 64 19 26 00 64 1a 26 00 64 1b 26 00 64 1c 26 00 64 1d 26 00 64 1e 26 00 64 1f 26 00 64 20 26 00 64 21 26 00 64 22 26 00 64 23 26 00 64 24 26 00 64 25 26 00 64 26 26 00 64 27 26 00 64 28 26 00 64 29 26 00 64 2a 26 00 64 2b 26 00 64 2c 26 00 64 2d 26 00 64 2e 26 00 64 2f 26 00 64 30 26 00 64 31 26 00 64 32 26 00 64 33 26 00 64 34 26 00 64 35 26 00 64 36 26 00 64 37 26 00 64 38 26 00 64 39 26 00 64 3a 26 00 64 3b 26 00 64 3c 22 04',
    'aa 50 00 01 30 f5 10 0d 01 02 26 00 64 3d 26 00 64 3e 26 00 64 3f 26 00 64 40 26 00 64 41 26 00 64 42 26 00 64 43 26 00 64 44 26 00 64 45 78 00 64 46 00 00 31 47 00 00 64 48 26 00 64 49 26 00 64 4a 26 00 64 4b 26 00 64 4c 26 00 64 4d 26 00 64 4e 26 00 64 4f 26 00 64 50 26 00 64 51 26 00 64 52 26 00 64 53 26 00 64 54 26 00 64 55 26 00 64 56 26 00 64 57 26 00 64 58 f0 00 64 59 f0 00 64 5a f0 00 64 5b f0 00 64 5c f0 00 64 5d f0 00 64 5e f0 00 64 5f f0 00 64 60 f0 00 64 61 f0 00 64 62 f0 00 64 63 f0 00 64 64 f0 00 64 65 f0 00 64 66 f0 00 64 67 f0 00 64 68 f0 00 64 69 f0 00 64 6a f0 00 64 6b f0 00 64 6c f0 00 64 6d f0 00 64 6e f0 00 64 6f f0 00 64 70 26 00 64 71 26 00 64 72 26 00 64 73 26 00 64 74 26 00 64 75 26 00 64 76 26 00 64 77 26 00 64 78 26 77 04',
    'aa 50 00 00 30 42 10 0d 00 02 00 64 79 26 00 64 7a 26 00 64 7b 26 00 64 7c 26 00 64 7d 26 00 64 7e 26 00 64 7f 26 00 64 80 26 00 64 81 26 00 64 82 26 00 64 83 26 00 64 84 26 00 64 85 26 00 64 86 26 00 64 87 26 00 64 41 04',
  ],
};

/** Flux de la carte LED réassemblé à partir des paquets K>H d'une lecture 0x100D. */
function ledMapStream(hexFrames, mapIndex) {
  const packets = hexFrames.map((x) => decodeFrame(fromHex(x)));
  for (const f of packets) assert.equal(f.cmd, 0x100d);
  const j = joinPackets(packets.map((f) => ({ id: f.id, status: f.status, data: f.data })), mapIndex);
  assert.deepEqual(j.problems, []);
  return j.stream;
}

test('flash réel depuis l’onglet LED (19:51) : LED 0x45 → #00FF00, barre 1 → #0000FF, trame et relecture identiques', () => {
  const ref = C.reads.at(-1);
  const ledStream = (p, i) => toHex(p.streams().ledMaps.find((m) => m.index === i).stream);
  // Le clavier est parti de l'état laissé par la capture des couleurs (fixture `couleurs`, lecture finale).
  assert.equal(toHex(ledMapStream(REAL_LED_FLASH.before, 2)), ledStream(ref, 2));
  let t = applyLedColor(ref, ref, 2, [0x45], '#00FF00');
  t = applyLedColor(ref, t, 2, LED_BARS[0].indices, '#0000FF');
  const plan = diffToWritePlan(ref, t);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].data.length, 1 + 25 * 4);
  assert.deepEqual(frames(plan, ref), [REAL_LED_FLASH.write]);
  assertAllowed(decodeFrame(fromHex(REAL_LED_FLASH.write)), { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(ref) });
  assert.equal(toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100e, status: 0, data: Uint8Array.of(2) })), REAL_LED_FLASH.ack);
  // Relecture : la carte 2 du clavier est exactement la cible, les autres cartes n'ont pas bougé.
  const reread = ledMapStream(REAL_LED_FLASH.after, 2);
  assert.equal(toHex(reread), ledStream(t, 2));
  const after = Profile.fromStreams({ ...ref.streams(), ledMaps: ref.streams().ledMaps.map((m) => (m.index === 2 ? { index: 2, stream: reread } : m)) });
  assert.deepEqual(diffToWritePlan(after, t), []);
  const shown = (i) => ledValueToHex(after.ledMap(2).records.find((r) => r.index === i).value);
  assert.equal(shown(0x45), '#00ff00');
  assert.deepEqual(LED_BARS[0].indices.map(shown), Array(24).fill('#0000ff'));
});
