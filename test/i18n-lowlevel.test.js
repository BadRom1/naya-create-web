// Traduction des couches basses (src/model, src/protocol, src/device) : erreurs
// codées, libellés des tables, problèmes et journal, en anglais et en français.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import { errorMessage, hasKey, msg, render, setLocale } from '../src/i18n/index.js';
import { decodeAction, encodeHoldTap, encodeKey, encodeTrans, writableKeyActionProblems } from '../src/protocol/records.js';
import { fromHex } from '../src/protocol/bytes.js';
import { ADDR_NAMES } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import {
  COMBINED_VALUES,
  MODULE_TYPE,
  gestureGroups,
  gestureWriteProblems,
  moduleTypeInfo,
  settingDef,
  settingDefs,
  settingWriteProblems,
} from '../src/model/module-settings.js';
import { LAYER_EFFECTS } from '../src/model/layer-effects.js';
import { LED_BARS, ledValueProblems } from '../src/model/led-colors.js';
import { PlanError, diffToWritePlan, setKey, setModuleSetting } from '../src/model/profile.js';
import { FOLLOW_UP_DESCRIPTION, Session, SessionError } from '../src/device/session.js';
import { readEpisodes } from './helpers/fixtures.js';

const original = readEpisodes('lecture')[0].profile;
const FRENCH = /[éèàùâêîôûçœ«»]|\s:\s/;

test('toutes les clés citées dans src/model, src/protocol et src/device existent en anglais et en français', () => {
  const root = new URL('../src/', import.meta.url);
  const keys = new Set();
  for (const dir of ['model', 'protocol', 'device']) {
    for (const name of readdirSync(new URL(`${dir}/`, root))) {
      const text = readFileSync(new URL(`${dir}/${name}`, root), 'utf8');
      for (const m of text.matchAll(/'((?:errors|model|protocol|device)\.[\w.]+)'/g)) keys.add(m[1]);
    }
  }
  assert.ok(keys.size > 300, `${keys.size} clés`);
  for (const k of keys) {
    assert.ok(hasKey(k, 'en'), `en : ${k}`);
    assert.ok(hasKey(k, 'fr'), `fr : ${k}`);
  }
});

test('erreur codée : message anglais, texte français par errorMessage', () => {
  setLocale('en');
  const e = (() => {
    try {
      setModuleSetting(original, 1, 0x00, 0);
    } catch (err) {
      return err;
    }
    return null;
  })();
  assert.ok(e instanceof RangeError);
  assert.equal(e.code, 'errors.profile.settingRefused');
  assert.equal(e.message, 'setting refused: config 1, record 0x00 (Pointer speed): 0 is outside the NayaFlow range 1-100');
  assert.equal(
    errorMessage(e, 'fr'),
    "réglage refusé : config 1, enregistrement 0x00 (Vitesse du pointeur) : 0 hors des bornes 1-100 de l'interface NayaFlow",
  );
  assert.equal(errorMessage(e), e.message);

  // Classes du projet : type conservé, message anglais, texte français.
  const plan = (() => {
    try {
      diffToWritePlan({ ...original, fw: null }, original);
    } catch (err) {
      return err;
    }
    return null;
  })();
  assert.ok(plan instanceof PlanError);
  assert.match(plan.message, /^write plan refused: different firmware \(device null, target /);
  assert.match(errorMessage(plan, 'fr'), /^plan d'écriture refusé : firmware différent \(appareil null, cible /);
  assert.match(String(plan.errors[0]), /^different firmware/);

  const wl = (() => {
    try {
      assertAllowed({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x1004, status: 0, data: Uint8Array.of(1) });
    } catch (err) {
      return err;
    }
    return null;
  })();
  assert.ok(wl instanceof WhitelistError);
  assert.equal(wl.message, 'frame refused by the whitelist: REMAP WRITE LAYER DATA: writing not enabled');
  assert.equal(errorMessage(wl, 'fr'), 'trame refusée par la liste blanche : REMAP WRITE LAYER DATA : écriture non activée');

  const se = new SessionError('timeout', 'errors.session.timeout', { command: 'GET FW VERSION' });
  assert.equal(se.kind, 'timeout');
  assert.equal(se.message, 'response timeout (GET FW VERSION)');
  assert.equal(errorMessage(se, 'fr'), 'délai de réponse dépassé (GET FW VERSION)');
});

test('libellé de réglage : suit setLocale, sans rechargement', () => {
  const def = settingDef(MODULE_TYPE.TUNE, 0x05);
  setLocale('fr');
  assert.deepEqual([def.label, def.unit, moduleTypeInfo(MODULE_TYPE.TUNE).title], ['Crans par tour', 'crans', 'Réglages du Tune']);
  setLocale('en');
  assert.deepEqual([def.label, def.unit, moduleTypeInfo(MODULE_TYPE.TUNE).title], ['Ticks per rotation', 'ticks', 'Tune settings']);
  const tap = gestureGroups(MODULE_TYPE.TOUCH)[0].gestures[2];
  assert.equal(tap.label, 'Tap');
  setLocale('fr');
  assert.equal(tap.label, 'Appui');
  assert.equal(COMBINED_VALUES.volume.label, 'Volume');
  assert.equal(COMBINED_VALUES.brightness.label, 'Luminosité de l’écran');
  setLocale('en');
  assert.equal(COMBINED_VALUES.brightness.label, 'Screen brightness');
  assert.equal(ADDR_NAMES[0x00], 'host');
});

test('problème : message différé, rendu dans la langue courante', () => {
  const [p] = settingWriteProblems({ configIndex: 3, typeByte: MODULE_TYPE.TUNE, index: 0x05, value: 61 });
  setLocale('fr');
  assert.equal(String(p), 'config 3, enregistrement 0x05 (Crans par tour) : angle 61° inatteignable depuis 5-170 crans');
  assert.equal(render(p, 'en'), 'config 3, record 0x05 (Ticks per rotation): angle 61° cannot be reached from 5-170 ticks');
  setLocale('en');
  assert.equal(`${p}`, 'config 3, record 0x05 (Ticks per rotation): angle 61° cannot be reached from 5-170 ticks');
  assert.equal([p, msg('model.problems.unnamed')].join(' | '), `${p} | unnamed`);

  const [g] = gestureWriteProblems({ configIndex: 1, typeByte: MODULE_TYPE.TOUCH, index: 0x05, action: Uint8Array.of(7, 0) });
  assert.equal(String(g), 'config 1, record 0x05 (TAP_1): read-only (locked in NayaFlow, handled by the firmware (the keyboard holds 07 00))');
  assert.equal(render(g, 'fr'), 'config 1, enregistrement 0x05 (TAP_1) : en lecture seule (verrouillé dans NayaFlow, géré par le firmware (le clavier contient 07 00))');
});

test('anglais : libellés, problèmes et journal sans français', async () => {
  setLocale('en');
  const texts = [];
  for (const h of ['07 00', '0e 00', '0f 08 04 00 00 00 ff ff ff ff', '0f 08 03 00 00 00 00 00 00 00', '08 04 01 00 00 00', '09 08 0d 00 00 00 09 00 00 00', '00 00', '07']) {
    texts.push(decodeAction(fromHex(h)).label);
  }
  const ht = decodeAction(encodeHoldTap({ layer: 1, tap: { usage: 0x28 } }));
  assert.equal(ht.label, 'Hold: MO(1) / Tap: ENTER (200 ms, hold-preferred)');
  texts.push(...writableKeyActionProblems(encodeTrans(), { layer: 0, layerIndices: [0] }).map(String));
  for (const t of [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE]) {
    for (const d of settingDefs(t)) texts.push(d.label, d.description, d.unit);
    for (const group of gestureGroups(t)) {
      texts.push(group.label);
      for (const g of group.gestures) texts.push(g.label, g.readonly ?? '', g.nayaflow ?? '', ...g.halves.flatMap((h) => [h.label, h.readonly ?? '']));
    }
    for (let i = 0; i < 0x28; i++) {
      texts.push(...settingWriteProblems({ configIndex: 1, typeByte: t, index: i, value: 0x90 }).map(String));
      texts.push(...gestureWriteProblems({ configIndex: 1, typeByte: t, index: i, action: fromHex('0f 08 04 00 00 00 01 00 00 00') }).map(String));
    }
  }
  texts.push(...Object.values(COMBINED_VALUES).map((v) => v.label), ...LAYER_EFFECTS.map((e) => e.help), ...LED_BARS.map((b) => b.label));
  texts.push(...ledValueProblems(Uint8Array.of(0xff, 0xff, 0xff)).map(String), String(FOLLOW_UP_DESCRIPTION));
  const target = setKey(original, 1, 5, encodeKey({ usage: 0x04 }));
  texts.push(...diffToWritePlan(original, target).map((c) => c.description));

  // Session sans clavier : raisons d'interdiction d'écrire et entrées du journal.
  const log = [];
  const transport = { write: async () => {}, setOnData: () => {}, close: async () => {} };
  const session = new Session(transport, { onLog: (e) => log.push(e), timing: { responseTimeoutMs: 5, drainMs: 0, preWriteMs: 0, interCommandMs: 0 } });
  texts.push(...session.writeBlockers().map(String), ...session.readProblems.map(String));
  await assert.rejects(session.detect(), (e) => e instanceof SessionError && e.kind === 'not-detected' && !FRENCH.test(errorMessage(e)));
  texts.push(...log.filter((e) => e.kind === 'event').map((e) => render(e.message)));
  assert.ok(log.some((e) => e.kind === 'event' && typeof e.message === 'object'), 'message différé');
  await session.close();

  const french = texts.filter((s) => FRENCH.test(s));
  assert.deepEqual(french, []);
  assert.ok(texts.length > 300);
});
