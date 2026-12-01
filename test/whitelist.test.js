// 7. Whitelist: what passes and a battery of refused frames.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import { fromHex } from '../src/protocol/bytes.js';
import { decodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { loadFixture } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const TIMEOUTS = fromHex('90 5f 01 00 e0 93 04 00 30 75 00 00');
// Config types read from the captures' list: 1 TOUCH, 2 TRACK, 3 TUNE, 0 empty.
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

test('every H>K frame of the captures passes the whitelist, except GET KB BATTERY LEVEL (never sent)', () => {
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
  assert.ok(n > 150, `${n} frames allowed`);
  assert.ok(battery > 0);
  assert.ok(n + battery > 300);
});

test('REMAP writes refused without writeEnabled', () => {
  const w = frame(0x30, 0x1004, [2, 0x10, 0x07, 0x00]);
  assertAllowed(w, CTX);
  assert.throws(() => assertAllowed(w, { activityTimeouts: TIMEOUTS }), WhitelistError);
  assert.throws(() => assertAllowed(w), fr(/écriture non activée/));
});

const REFUSED = [
  ['DST 0x51 (Right)', frame(0xfe, 0x1001, [], { dst: 0x51 })],
  ['DST 0x00', frame(0xfe, 0x1001, [], { dst: 0x00 })],
  ['SRC 0x50', frame(0xfe, 0x1001, [], { src: 0x50 })],
  // Content checked against the read list (absent from CTX): see test/layer-effects.test.js.
  ['WRITE LAYER LIST without a read layer list', frame(0x30, 0x1002, [0, 0, 0, 0, 0])],
  ['WRITE MODULE CONFIG LIST', frame(0x30, 0x100a, [0])],
  ['CLEAR ALL DATA', frame(0x30, 0x10ca, [0])],
  // Macros: only the read-only probe shape (DATA 00) is allowed; writes never.
  ['WRITE MACRO LIST', frame(0x30, 0x1006, [0])],
  ['WRITE MACRO DATA', frame(0x30, 0x1008, [0])],
  ['WRITE MACRO LIST with STATUS 01', frame(0x30, 0x1006, [0], { status: 1 })],
  ['WRITE MACRO DATA with a record', frame(0x30, 0x1008, [0, 0x07, 0x02, 0x04, 0x00])],
  ['READ MACRO LIST index 01', frame(0x30, 0x1005, [1])],
  ['READ MACRO LIST without DATA', frame(0x30, 0x1005, [])],
  ['READ MACRO LIST with 2 bytes', frame(0x30, 0x1005, [0, 0])],
  ['READ MACRO LIST with STATUS 02', frame(0x30, 0x1005, [0], { status: 2 })],
  ['READ MACRO LIST with ID 1', frame(0x30, 0x1005, [0], { id: 1 })],
  ['READ MACRO DATA index 01', frame(0x30, 0x1007, [1])],
  ['READ MACRO DATA index ff', frame(0x30, 0x1007, [0xff])],
  ['READ MACRO DATA without DATA', frame(0x30, 0x1007, [])],
  ['READ MACRO DATA with 2 bytes', frame(0x30, 0x1007, [0, 0])],
  ['READ MACRO DATA with STATUS 02', frame(0x30, 0x1007, [0], { status: 2 })],
  ['READ MACRO DATA with ID 1', frame(0x30, 0x1007, [0], { id: 1 })],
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
  ['multi-packet write (ID 1)', frame(0x30, 0x1004, [2, 0x10, 0x07, 0x00], { id: 1 })],
  ['write with STATUS 01', frame(0x30, 0x1004, [2, 0x10, 0x07, 0x00], { status: 1 })],
  ['write with empty DATA', frame(0x30, 0x100e, [])],
  ['write with 243-byte DATA', frame(0x30, 0x1004, new Uint8Array(243))],
  ['SET ACTIVITY TIMEOUTS with other bytes', frame(0xfe, 0x100a, fromHex('90 5f 01 00 e0 93 04 00 30 75 00 01'))],
  ['SET ACTIVITY TIMEOUTS with 11 bytes', frame(0xfe, 0x100a, TIMEOUTS.subarray(0, 11))],
  ['GET FW VERSION with DATA', frame(0xfe, 0x1002, [0])],
  ['GET KB BATTERY LEVEL (never sent by the session)', frame(0xfe, 0x1006)],
  ['MEDIA ID with STATUS 01', frame(0xfe, 0x1001, [], { status: 1 })],
  ['REMAP read without index', frame(0x30, 0x1003, [])],
  ['REMAP read with 2 bytes', frame(0x30, 0x1003, [0, 0])],
  ['REMAP read with STATUS 02', frame(0x30, 0x1003, [0], { status: 2 })],
  ['REMAP read with ID 1', frame(0x30, 0x1003, [0], { id: 1 })],
  ['READ LAYER LIST index 01', frame(0x30, 0x1001, [1])],
  ['DATA that is not a Uint8Array', { ...frame(0x30, 0x1003), data: [0] }],
];

for (const [name, f] of REFUSED) {
  test(`refused: ${name}`, () => {
    assert.throws(() => assertAllowed(f, CTX), WhitelistError);
  });
}

test('macro writes refused even with writing enabled', () => {
  for (const cmd of [0x1006, 0x1008]) {
    for (const ctx of [{}, CTX, { writeEnabled: true }]) {
      assert.throws(() => assertAllowed(frame(0x30, cmd, [0]), ctx), WhitelistError);
      assert.throws(() => assertAllowed(frame(0x30, cmd, [0, 0x00, 0x00, 0x00, 0x00]), ctx), WhitelistError);
    }
  }
});

test('macro probe reads allowed: READ MACRO LIST / READ MACRO DATA index 00, STATUS 00 or 01, without writing enabled', () => {
  for (const hex of [
    'aa 00 50 00 30 04 10 05 00 00 15 04',
    'aa 00 50 00 30 04 10 05 01 00 14 04',
    'aa 00 50 00 30 04 10 07 00 00 17 04',
    'aa 00 50 00 30 04 10 07 01 00 16 04',
  ]) {
    assertAllowed(decodeFrame(fromHex(hex)), {});
  }
});

test('SET ACTIVITY TIMEOUTS refused until timeouts have been read', () => {
  assert.throws(() => assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { writeEnabled: true }), fr(/aucun délai/));
  assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { writeEnabled: true, activityTimeouts: TIMEOUTS });
});

test('I4: SET ACTIVITY TIMEOUTS requires writeEnabled', () => {
  assert.throws(() => assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { activityTimeouts: TIMEOUTS }), fr(/écriture non activée/));
  assert.throws(() => assertAllowed(frame(0xfe, 0x100a, TIMEOUTS), { writeEnabled: false, activityTimeouts: TIMEOUTS }), WhitelistError);
});

test('reads and SYSTEM requests allowed', () => {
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

test('no text fallback and no Node API in src/', () => {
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
      assert.ok(!text.includes(banned), `${f.pathname} contains "${banned}"`);
    }
  }
});
