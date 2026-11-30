// 3. Restore, 4. Flash 4, reproduction of every captured write,
// 8. Plan refusals.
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

// Expected texts are in French (the UI's original language).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
// Config types read from the list (identical in every capture: 1 TOUCH, 2 TRACK, 3 TUNE).
const frames = (plan, device = original) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));

test('3. restore: start of strace-retour → strace-lecture profile', () => {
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

test('4. flash 4: key 16 = K + LCTRL + LSHIFT, key 30 = trans (layer 2)', () => {
  const reads = readEpisodes('ecriture');
  const afterFlash3 = reads[3].profile; // initial read, then readbacks of flashes 1, 2, 3
  let target = setKey(afterFlash3, 2, 16, encodeKey({ usage: 0x0e, page: 0x07, mods: 0x01 | 0x02 }));
  target = setKey(target, 2, 30, encodeTrans());
  const plan = diffToWritePlan(afterFlash3, target);
  assert.equal(plan.length, 1);
  assert.deepEqual(frames(plan), ['aa 00 50 00 30 0e 10 04 00 02 10 01 04 0e 00 07 03 1e 0e 00 19 04']);
  // Editing does not modify the starting profile.
  assert.equal(toHex(afterFlash3.layer(2).records.find((r) => r.index === 16).raw), '10 07 00');
});

test('every captured write is reproduced by diffToWritePlan (read before → readback after), LED colour included', () => {
  let checked = 0;
  for (const name of ['ecriture', 'retour']) {
    const eps = episodes(name);
    for (let i = 1; i < eps.length - 1; i++) {
      if (eps[i].kind !== 'write') continue;
      const before = eps[i - 1];
      const after = eps[i + 1];
      assert.equal(before.kind, 'read');
      assert.equal(after.kind, 'read');
      // Flash 3 of strace-ecriture: first appearance of colour 00 00 64 (red),
      // absent from the preceding read: written since the colour encoding has
      // been established (model/led-colors).
      const plan = diffToWritePlan(before.profile, after.profile);
      assert.deepEqual(
        frames(plan),
        eps[i].frames.map((f) => f.hex),
        `${name}, write #${i}`,
      );
      checked += eps[i].frames.length;
    }
  }
  assert.equal(checked, 5 + 3);
});

test('no difference → empty plan', () => {
  assert.deepEqual(diffToWritePlan(original, original.clone()), []);
});

// --- 8. Refusals ----------------------------------------------------------

function refuses(device, target, pattern) {
  assert.throws(
    () => diffToWritePlan(device, target),
    (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'fr')),
  );
}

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

test('refusal: different firmware', () => {
  const t = original.clone();
  t.fw = '0.3.42.0';
  refuses(original, t, /firmware différent/);
});

test('refusal: different layer or config lists', () => {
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

test('refusal: module slot or second set modified (0x4A-0x9B)', () => {
  refuses(original, replaceRaw(original, 'layers', 0, 0x4a, new Uint8Array([0x4a, 0x02, 0x00])), /hors des touches/);
  // Second set: only a double tap (0x10 wrapper) or 07 00 is ever written.
  refuses(original, replaceRaw(original, 'layers', 2, 0x60, new Uint8Array([0x60, 0x0e, 0x00])), /enveloppe 0x10 s’écrivent dans le second jeu/);
});

test('refusal: module gesture modified outside the allowed forms', () => {
  // One half of a combined value cleared alone: scrolling must stay paired.
  const t = replaceRaw(original, 'moduleConfigs', 1, 0x0d, concatBytes(0x0d, encodeNone()));
  refuses(original, t, /config 1, Vertical \(0x0e\/0x0d\) : un déplacement, un défilement ou une action LED ne s'écrit qu'en valeur combinée complète/);
  // Gesture locked in NayaFlow (Touch, 1-finger tap).
  refuses(original, replaceRaw(original, 'moduleConfigs', 1, 0x05, concatBytes(0x05, encodeTrans())), /0x05 \(TAP_1\) : en lecture seule/);
  // A setting, on the other hand, passes.
  const ok = setModuleSetting(original, 1, 0x01, 35);
  assert.deepEqual(frames(diffToWritePlan(original, ok)), ['aa 00 50 00 30 08 10 0c 00 01 01 01 01 23 3f 04']);
});

test('refusal: more than 242 bytes in one command', () => {
  let t = original;
  for (let k = 0; k < 12; k++) {
    t = setKey(t, 1, 0x30 + k, encodeHoldTap({ layer: 2, tap: { usage: 0x04 + k, page: 7, mods: 0 } }));
  }
  refuses(original, t, /flashez en plusieurs fois/);
});

test('refusal: record added or removed', () => {
  const t = withStreams(original, (s) => ({
    ledMaps: s.ledMaps.map((m) => (m.index === 0 ? { index: 0, stream: m.stream.slice(0, -4) } : m)),
  }));
  refuses(original, t, /ensemble d'enregistrements différent/);
});

test('refusal: trans on layer 0; right modifiers only on a plain key, never in a hold-tap tap', () => {
  refuses(original, replaceRaw(original, 'layers', 0, 5, concatBytes(5, encodeTrans())), /couche 0/);
  assert.throws(() => setKey(original, 0, 5, encodeTrans()), fr(/couche 0/));
  // Plain key + RCTRL (0x10): accepted by the plan and by editing.
  const rctrl = [0x01, 0x04, 0x04, 0x00, 0x07, 0x10];
  const planned = diffToWritePlan(original, replaceRaw(original, 'layers', 1, 5, concatBytes(5, rctrl)));
  assert.equal(planned.length, 1);
  assert.equal(toHex(setKey(original, 1, 5, Uint8Array.from(rctrl)).layer(1).records.find((r) => r.index === 5).raw), '05 01 04 04 00 07 10');
  // Hold-tap whose tap carries a right modifier: still refused.
  const ht = encodeHoldTap({ layer: 1, tap: { usage: 0x04 } });
  ht[18] = 0x10;
  refuses(original, replaceRaw(original, 'layers', 1, 5, concatBytes(5, ht)), /modificateurs droits|modificateur/);
});

test('refusal: MO or hold-tap to a non-existent layer', () => {
  assert.throws(() => setKey(original, 1, 5, encodeMo(3)), fr(/couche 3 inexistante/));
  assert.throws(() => setKey(original, 1, 5, encodeHoldTap({ layer: 7, tap: { usage: 0x28 } })), fr(/couche 7 inexistante/));
  refuses(original, replaceRaw(original, 'layers', 1, 5, concatBytes(5, encodeMo(4))), /couche 4 inexistante/);
});

test('setKey refuses an index outside the keys', () => {
  assert.throws(() => setKey(original, 1, 0x4a, encodeNone()), fr(/hors 0x00-0x49/));
});

// --- I1: module settings and LED colours ----------------------------------

test('I1: writable settings depend on the type read from the list (Touch 0x00-0x03, Tune 0x00-0x03 and 0x05-0x07)', () => {
  // Config 1 = type 0 (TOUCH), config 3 = type 2 (TUNE) in the config list.
  assert.equal(original.moduleConfigList.entries.find((e) => e.index === 1).b2, 0x00);
  assert.equal(original.moduleConfigList.entries.find((e) => e.index === 3).b2, 0x02);
  for (const [cfg, idx, v] of [[1, 0x00, 2], [1, 0x01, 40], [1, 0x02, 21], [1, 0x03, 0], [2, 0x00, 99], [3, 0x01, 2], [3, 0x05, 3], [3, 0x06, 0], [3, 0x07, 0]]) {
    assert.equal(diffToWritePlan(original, setModuleSetting(original, cfg, idx, v)).length, 1, `config ${cfg}, 0x${idx.toString(16)}`);
  }
  // MODE (0x04) and gesture slots: refused, at editing as well as at plan time.
  assert.throws(() => setModuleSetting(original, 1, 0x04, 1), fr(/MODE \(0x04\) n'est jamais écrit/));
  refuses(original, replaceRaw(original, 'moduleConfigs', 1, 0x04, Uint8Array.from([0x04, 1, 1, 1])), /MODE \(0x04\)/);
  refuses(original, replaceRaw(original, 'moduleConfigs', 1, 0x05, Uint8Array.from([0x05, 1, 1, 1])), /0x05 \(TAP_1\) : en lecture seule/);
  refuses(original, replaceRaw(original, 'moduleConfigs', 3, 0x08, Uint8Array.from([0x08, 1, 1, 1])), /0x08 \(TAP_1\) : action non inscriptible dans un geste/);
});

function withLed(profile, layer, led, value) {
  return replaceRaw(profile, 'ledMaps', layer, led, concatBytes(led, value));
}

test('I1: an LED colour is writable only if the established encoding produces it (hue 0..359, saturation 0..100)', () => {
  const ledValues = new Set(original.ledMaps.flatMap((m) => m.records.map((r) => toHex(r.value))));
  assert.deepEqual([...ledValues], ['26 00 64']);
  // Values the encoding never produces: refused, whatever the layer.
  refuses(original, withLed(original, 0, 0x05, [0xff, 0xff, 0xff]), /carte LED 0, LED 0x05 : couleur ff ff ff non inscriptible \(teinte 65535° hors 0\.\.359\)/);
  refuses(original, withLed(original, 1, 0x05, [0x68, 0x01, 0x64]), /LED 0x05 : couleur 68 01 64 non inscriptible \(teinte 360° hors 0\.\.359\)/);
  refuses(original, withLed(original, 1, 0x06, [0x00, 0x00, 0x65]), /LED 0x06 : couleur 00 00 65 non inscriptible \(saturation 101 hors 0\.\.100\)/);
  // Colour never read on this keyboard but produced by the encoding: written.
  const red = diffToWritePlan(original, withLed(original, 2, 0x10, [0x00, 0x00, 0x64]));
  assert.deepEqual(frames(red).length, 1);
  assert.equal(toHex(red[0].data), '02 10 00 00 64');
  // Inclusive bounds: 359°, saturation 100; grey 00 00 00.
  assert.equal(toHex(diffToWritePlan(original, withLed(original, 0, 0x05, [0x67, 0x01, 0x64]))[0].data), '00 05 67 01 64');
  assert.equal(toHex(diffToWritePlan(original, withLed(original, 0, 0x05, [0x00, 0x00, 0x00]))[0].data), '00 05 00 00 00');
  // Colour read on another layer or another LED: replayed as is.
  const [start] = readEpisodes('retour'); // carries 00 00 64 on LEDs 0x10 and 0x1e of layer 2
  const t = withLed(start.profile, 0, 0x05, [0x00, 0x00, 0x64]);
  assert.deepEqual(frames(diffToWritePlan(start.profile, t)).length, 1);
  assert.equal(toHex(diffToWritePlan(start.profile, t)[0].data), '00 05 00 00 64');
});

test('M2: a record order different from the device order is refused', () => {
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

// --- M1: action forms writable on a key ------------------------------------

test('M1: mouse limited to buttons, hold-tap limited to the captured form', () => {
  const mouse = (subtype, value) => concatBytes(0x0f, 8, [subtype, 0, 0, 0], [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff]);
  const onKey = (action) => replaceRaw(original, 'layers', 1, 5, concatBytes(5, action));
  for (const b of [1, 2, 4, 8, 0x10]) assert.equal(diffToWritePlan(original, onKey(mouse(3, b))).length, 1);
  refuses(original, onKey(mouse(3, 3)), /masque de boutons 3/);
  for (const st of [0, 1, 4, 6]) refuses(original, onKey(mouse(st, 1)), new RegExp(`sous-type ${st} jamais écrit sur une touche`));

  // Captured form: 05 01 00 c8 00 (MO, key, flavour 0, 200 ms), tap without modifier.
  const ok = encodeHoldTap({ layer: 2, tap: { usage: 0x28 } });
  assert.equal(toHex(ok.subarray(0, 7)), '03 15 05 01 00 c8 00');
  assert.equal(diffToWritePlan(original, setKey(original, 1, 5, ok)).length, 1);
  // Per-key delay: 100..1000 ms accepted (200 by default), outside refused.
  for (const termMs of [100, 150, 250, 1000]) assert.equal(diffToWritePlan(original, onKey(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs }))).length, 1, String(termMs));
  for (const termMs of [0, 99, 1001]) refuses(original, onKey(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: termMs || 1 }).map((x, i) => (i === 5 ? termMs & 0xff : i === 6 ? termMs >> 8 : x))), new RegExp(`délai \\(tapping term\\) de ${termMs} ms hors de 100\\.\\.1000 ms`));
  refuses(original, onKey(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, flavour: 1 })), /flavour 1 jamais observée/);
  refuses(original, onKey(encodeHoldTap({ layer: 2, tap: { usage: 0x28, mods: 0x02 } })), /modificateurs sur le tap/);
  assert.throws(() => setKey(original, 1, 5, encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 1001 })), fr(/tapping term\) de 1001/));
});
