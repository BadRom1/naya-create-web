// 7. Liste blanche : ce qui passe et une batterie de trames refusées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import { fromHex } from '../src/protocol/bytes.js';
import { decodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { loadFixture } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const TIMEOUTS = fromHex('90 5f 01 00 e0 93 04 00 30 75 00 00');
// Types des configs lus dans la liste des captures : 1 TOUCH, 2 TRACK, 3 TUNE, 0 vide.
const TYPES = new Map([[0, 0x80], [1, 0x00], [2, 0x01], [3, 0x02]]);
const CTX = { writeEnabled: true, activityTimeouts: TIMEOUTS, moduleConfigTypes: TYPES };

const frame = (type, cmd, data = [], extra = {}) => ({
  src: 0x00,
  dst: 0x50,
  id: 0,
  type,
  cmd,
  status: 0,
  data: Uint8Array.from(data),
  ...extra,
});

const isBattery = (f) => f.type === 0xfe && f.cmd === 0x1006;

test('toutes les trames H>K des captures passent la liste blanche, sauf GET KB BATTERY LEVEL (jamais émis)', () => {
  let n = 0;
  let battery = 0;
  for (const name of ['lecture', 'ecriture', 'retour']) {
    for (const f of loadFixture(name)) {
      if (f.dir !== 'H>K') continue;
      if (isBattery(f.frame)) {
        assert.throws(() => assertAllowed(f.frame, CTX), WhitelistError);
        battery++;
        continue;
      }
      assertAllowed(f.frame, CTX);
      n++;
    }
  }
  assert.ok(n > 150, `${n} trames autorisées`);
  assert.ok(battery > 0);
  assert.ok(n + battery > 300);
});

test('écritures REMAP refusées sans writeEnabled', () => {
  const w = frame(0x30, 0x1004, [2, 0x10, 0x07, 0x00]);
  assertAllowed(w, CTX);
  assert.throws(() => assertAllowed(w, { activityTimeouts: TIMEOUTS }), WhitelistError);
  assert.throws(() => assertAllowed(w), fr(/écriture non activée/));
});

const REFUSED = [
  ['DST 0x51 (Right)', frame(0xfe, 0x1001, [], { dst: 0x51 })],
  ['DST 0x00', frame(0xfe, 0x1001, [], { dst: 0x00 })],
  ['SRC 0x50', frame(0xfe, 0x1001, [], { src: 0x50 })],
  // Contenu contrôlé contre la liste lue (absente de CTX) : voir test/layer-effects.test.js.
  ['WRITE LAYER LIST sans liste des couches lue', frame(0x30, 0x1002, [0, 0, 0, 0, 0])],
  ['WRITE MODULE CONFIG LIST', frame(0x30, 0x100a, [0])],
  ['CLEAR ALL DATA', frame(0x30, 0x10ca, [0])],
  ['READ MACRO LIST', frame(0x30, 0x1005, [0])],
  ['WRITE MACRO LIST', frame(0x30, 0x1006, [0])],
  ['READ MACRO DATA', frame(0x30, 0x1007, [0])],
  ['WRITE MACRO DATA', frame(0x30, 0x1008, [0])],
  ['BLE GET BLE ADDRESS', frame(0xbe, 0x1008)],
  ['BLE SET BLE NAME', frame(0xbe, 0x1007, [1, 0x41])],
  ['MODULES SEND HANDSHAKE', frame(0xde, 0x1001)],
  ['LED LEDs ON', frame(0xed, 0x1003)],
  ['POWER NORMAL RESET', frame(0xee, 0x10ce)],
  ['SPIFLASH TEST FLASH', frame(0xfa, 0x1001)],
  ['SPIFLASH ERASE CHIP', frame(0xfa, 0x1006)],
  ['FIRMWARE', frame(0xf1, 0x1001)],
  ['IC CHARGER', frame(0xca, 0x1001)],
  ['SYSTEM SET HOST OS', frame(0xfe, 0x1005, [1])],
  ['SYSTEM TOGGLE KEYSCAN MODE', frame(0xfe, 0x1008)],
  ['SYSTEM SET RELEASE MODE', frame(0xfe, 0x1007)],
  ['écriture multi-paquet (ID 1)', frame(0x30, 0x1004, [2, 0x10, 0x07, 0x00], { id: 1 })],
  ['écriture STATUS 01', frame(0x30, 0x1004, [2, 0x10, 0x07, 0x00], { status: 1 })],
  ['écriture DATA vide', frame(0x30, 0x100e, [])],
  ['écriture DATA de 243 octets', frame(0x30, 0x1004, new Uint8Array(243))],
  ['SET ACTIVITY TIMEOUTS avec d’autres octets', frame(0xfe, 0x100a, fromHex('90 5f 01 00 e0 93 04 00 30 75 00 01'))],
  ['SET ACTIVITY TIMEOUTS de 11 octets', frame(0xfe, 0x100a, TIMEOUTS.subarray(0, 11))],
  ['GET FW VERSION avec DATA', frame(0xfe, 0x1002, [0])],
  ['GET KB BATTERY LEVEL (jamais émis par la session)', frame(0xfe, 0x1006)],
  ['MEDIA ID avec STATUS 01', frame(0xfe, 0x1001, [], { status: 1 })],
  ['lecture REMAP sans index', frame(0x30, 0x1003, [])],
  ['lecture REMAP avec 2 octets', frame(0x30, 0x1003, [0, 0])],
  ['lecture REMAP STATUS 02', frame(0x30, 0x1003, [0], { status: 2 })],
  ['lecture REMAP ID 1', frame(0x30, 0x1003, [0], { id: 1 })],
  ['READ LAYER LIST index 01', frame(0x30, 0x1001, [1])],
  ['DATA qui n’est pas un Uint8Array', { ...frame(0x30, 0x1003), data: [0] }],
];

for (const [name, f] of REFUSED) {
  test(`refusée : ${name}`, () => {
    assert.throws(() => assertAllowed(f, CTX), WhitelistError);
  });
}

test('SET ACTIVITY TIMEOUTS refusé tant qu’aucun délai n’a été lu', () => {
  assert.throws(() => assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { writeEnabled: true }), fr(/aucun délai/));
  assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { writeEnabled: true, activityTimeouts: TIMEOUTS });
});

test('I4 : SET ACTIVITY TIMEOUTS exige writeEnabled', () => {
  assert.throws(() => assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { activityTimeouts: TIMEOUTS }), fr(/écriture non activée/));
  assert.throws(() => assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { writeEnabled: false, activityTimeouts: TIMEOUTS }), WhitelistError);
});

test('lectures et requêtes SYSTEM autorisées', () => {
  for (const hex of [
    'aa 00 50 00 fe 03 10 01 00 11 04',
    'aa 00 50 00 fe 03 10 02 00 12 04',
    'aa 00 50 00 fe 03 10 0b 00 1b 04',
    'aa 00 50 00 30 04 10 03 01 02 10 04',
    'aa 00 50 00 30 04 10 09 00 00 19 04',
  ]) {
    assertAllowed(decodeFrame(fromHex(hex)), {});
  }
});

test('aucun repli texte ni API Node dans src/', () => {
  const root = new URL('../src/', import.meta.url);
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const u = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
      if (e.isDirectory()) walk(u);
      else if (e.name.endsWith('.js')) files.push(u);
    }
  };
  walk(root);
  assert.ok(files.length >= 8);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const banned of ['fwvchk', 'keyboard_mode', 'node:', 'Buffer', 'process.', 'require(']) {
      assert.ok(!text.includes(banned), `${f.pathname} contient « ${banned} »`);
    }
  }
});
