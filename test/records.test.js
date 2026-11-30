// v1 editor encoders, decoding of every TYPE of §9.3, HID usages, strict
// stream splitting.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fromHex, toHex } from '../src/protocol/bytes.js';
import { CONSUMER_USAGES, KEYBOARD_USAGES, usageName } from '../src/protocol/hid.js';
import {
  MalformedStreamError,
  decodeAction,
  encodeHoldTap,
  encodeKey,
  encodeMo,
  encodeNone,
  encodeTrans,
  joinPackets,
  parseLayerStream,
  parseLedStream,
  parseList,
  parseModuleConfigStream,
  writableKeyActionProblems,
} from '../src/protocol/records.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const d = (hex) => decodeAction(fromHex(hex));

test('encoders: exact formats of §9.3 and §10.5', () => {
  assert.equal(toHex(encodeKey({ usage: 0x0e, page: 0x07, mods: 0x03 })), '01 04 0e 00 07 03');
  assert.equal(toHex(encodeKey({ usage: 0x29 })), '01 04 29 00 07 00');
  assert.equal(toHex(encodeKey({ usage: 0xe9, page: 0x0c })), '01 04 e9 00 0c 00');
  assert.equal(toHex(encodeKey({ usage: 0xe5 })), '01 04 e5 00 07 00', 'standalone RSHIFT usage allowed');
  assert.equal(toHex(encodeMo(2)), '05 04 02 00 00 00');
  assert.equal(toHex(encodeTrans()), '0e 00');
  assert.equal(toHex(encodeNone()), '07 00');
  assert.equal(
    toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x28, page: 0x07, mods: 0 } })),
    '03 15 05 01 00 c8 00 02 00 00 00 00 00 00 00 28 00 07 00 00 00 00 00',
  );
  assert.equal(
    toHex(encodeHoldTap({ layer: 1, tap: { usage: 0x04, mods: 0x08 }, termMs: 0x0123, flavour: 2 })),
    '03 15 05 01 02 23 01 01 00 00 00 00 00 00 00 04 00 07 08 00 00 00 00',
  );
});

test('encoders: refusals', () => {
  // Right-hand modifiers: encodable (keys only); refused in a hold-tap's tap.
  for (const mods of [0x10, 0x20, 0x40, 0x80, 0x11]) assert.equal(encodeKey({ usage: 4, mods })[5], mods);
  assert.throws(() => encodeKey({ usage: 0xe9, page: 0x0c, mods: 0x20 }), fr(/modificateur/));
  assert.throws(() => encodeKey({ usage: 4, page: 0x01 }), fr(/page/));
  assert.throws(() => encodeKey({ usage: 0xa5 }), fr(/inconnu/));
  assert.throws(() => encodeKey({ usage: 0x31, page: 0x0c }), fr(/sélection/));
  assert.throws(() => encodeHoldTap({ layer: 2, tap: { usage: 4, mods: 0x20 } }), fr(/droits/));
  assert.throws(() => encodeHoldTap({ layer: 2, tap: { usage: 4 }, flavour: 4 }), fr(/flavour/));
  assert.throws(() => encodeMo(-1), RangeError);
});

test('decodeAction: every TYPE of §9.3', () => {
  assert.equal(d('00 08 03 00 00 00 02 00 00 00').label, 'Bluetooth : BT_DEVICE_2');
  assert.equal(d('00 08 00 00 00 00 00 00 00 00').params.name, 'BT_CLEAR');
  assert.equal(d('00 00').behaviour, 'empty');
  assert.equal(d('01 04 3d 00 07 04').label, 'LALT+F4');
  assert.equal(d('01 04 50 00 07 09').label, 'LCTRL+LGUI+LEFT');
  assert.equal(d('01 04 30 00 0c 00').label, 'C_POWER');
  assert.deepEqual(d('01 04 e1 00 07 00').params.modifiers, []);
  assert.equal(d('02 00').behaviour, 'macro');
  assert.equal(d('02 00').known, false);
  const ht = d('03 15 05 01 03 2c 01 01 00 00 00 00 00 00 00 2c 00 07 01 00 00 00 00');
  assert.equal(ht.behaviour, 'hold_tap');
  assert.equal(ht.params.flavourName, 'tap-unless-interrupted');
  assert.equal(ht.params.termMs, 300);
  assert.equal(ht.label, 'Maintien : MO(1) / Tap : LCTRL+SPACE (300 ms, tap-unless-interrupted)');
  assert.equal(d('04 00').behaviour, 'grave_escape');
  assert.equal(d('05 04 02 00 00 00').label, 'MO(2)');
  assert.equal(d('06 04 91 01 00 00').label, 'Naya : MODULE_FORCE_CHARGING');
  assert.equal(d('07 00').label, 'Aucune action');
  assert.equal(d('08 04 01 00 00 00').label, 'Sortie : USB_DEVICE');
  assert.equal(d('08 04 02 00 00 00').label, 'Sortie : BT_OUT');
  assert.equal(d('09 08 07 00 00 00 00 00 00 00').label, 'LED : LED_BRIGHTNESS_UP');
  assert.equal(d('09 08 0d 00 00 00 03 00 00 00').label, 'LED : LED_EFFECT_SELECT SPEC');
  assert.equal(d('09 08 0f 00 00 00 64 64 00 00').label, 'LED : LED_COLOR RED');
  assert.equal(d('0a 00').behaviour, 'sticky_key');
  assert.equal(d('0b 04 01 00 00 00').label, 'OSL(1)');
  assert.equal(d('0c 04 01 00 00 00').label, 'TO(1)');
  assert.equal(d('0d 04 02 00 00 00').label, 'TG(2)');
  assert.equal(d('0e 00').label, 'Transparente');
  assert.equal(d('0f 08 03 00 00 00 02 00 00 00').label, 'Souris : boutons M2');
  assert.equal(d('0f 08 00 00 00 00 ff ff ff ff').label, 'Souris : déplacement X -1');
  assert.equal(d('0f 08 01 00 00 00 01 00 00 00').label, 'Souris : déplacement Y +1');
  assert.equal(d('0f 08 06 00 00 00 01 00 00 00').label, 'Souris : molette horizontale +1');
  assert.equal(d('0f 08 08 00 00 00 01 00 00 00').params.subtypeName, 'zoom');
});

test('decodeAction: unknown without crashing', () => {
  for (const hex of ['10 00', '01 03 00 00 00', '05 02 00 00', '01', '', 'ff 01 00']) {
    const r = d(hex);
    assert.equal(r.behaviour, 'unknown');
    assert.match(r.label, /^inconnu/);
  }
});

test('writableKeyActionProblems: observed values only', () => {
  const ctx = { layer: 2, layerIndices: [0, 1, 2] };
  const ok = (hex) => assert.deepEqual(writableKeyActionProblems(fromHex(hex), ctx), [], hex);
  const ko = (hex) => assert.notDeepEqual(writableKeyActionProblems(fromHex(hex), ctx), [], hex);
  ok('0f 08 03 00 00 00 02 00 00 00'); // M2 (flash 1)
  ok('00 08 03 00 00 00 04 00 00 00');
  ok('09 08 0f 00 00 00 64 64 f0 00');
  ok('06 04 91 01 00 00');
  ko('0f 08 03 00 00 00 03 00 00 00'); // button mask never seen
  ko('0f 08 08 00 00 00 01 00 00 00'); // zoom: never seen
  ko('00 08 03 00 00 00 05 00 00 00');
  ko('09 08 0f 00 00 00 64 32 10 01'); // colour never seen
  ko('08 04 03 00 00 00');
  ko('02 00');
  ko('03 15 0c 01 00 c8 00 02 00 00 00 00 00 00 00 28 00 07 00 00 00 00 00'); // hold = TO
});

test('writableKeyActionProblems: layer actions other than MO (verified on the keyboard)', () => {
  const ctx = { layer: 2, layerIndices: [0, 1, 2] };
  const ok = (hex) => assert.deepEqual(writableKeyActionProblems(fromHex(hex), ctx), [], hex);
  const ko = (hex) => assert.notDeepEqual(writableKeyActionProblems(fromHex(hex), ctx), [], hex);
  ok('0d 04 01 00 00 00'); // toggle layer 1
  ko('0c 04 05 00 00 00'); // non-existent layer
});

test('streams: exact split or error', () => {
  assert.deepEqual(
    parseLayerStream(fromHex('00 07 00 4a 01 00 52 0e 00')).map((r) => [r.index, r.kind]),
    [
      [0, 'key'],
      [0x4a, 'module-slot'],
      [0x52, 'second'],
    ],
  );
  assert.throws(() => parseLayerStream(fromHex('00 01 04 29 00 07')), MalformedStreamError);
  assert.throws(() => parseLayerStream(fromHex('4a 01')), MalformedStreamError);
  assert.throws(() => parseLayerStream(fromHex('00 07')), MalformedStreamError);
  assert.equal(parseModuleConfigStream(fromHex('01 01 01 1e 0d 07 00'))[0].value, 30);
  assert.equal(parseModuleConfigStream(fromHex('01 01 01 1e 0d 07 00'))[1].kind, 'binding');
  assert.throws(() => parseModuleConfigStream(fromHex('01 01 02 1e')), MalformedStreamError);
  assert.equal(parseLedStream(fromHex('10 26 00 64 1e 00 00 64')).length, 2);
  assert.throws(() => parseLedStream(fromHex('10 26 00 64 1e')), MalformedStreamError);
  assert.equal(parseList(fromHex('00 00 80 05 00 00 00 00 00'))[0].b2, 0x80);
  assert.throws(() => parseList(fromHex('00 00 80 05 00 00')), MalformedStreamError);
});

test('joinPackets: ID N-1…0, repeated index, STATUS 01 then 00', () => {
  const pk = (id, status, ...data) => ({ id, status, data: Uint8Array.from(data) });
  const good = joinPackets([pk(2, 1, 5, 1, 2), pk(1, 1, 5, 3), pk(0, 0, 5, 4)], 5);
  assert.deepEqual(good.problems, []);
  assert.equal(toHex(good.stream), '01 02 03 04');
  assert.ok(joinPackets([pk(2, 1, 5, 1), pk(0, 0, 5, 4)], 5).problems.length > 0, 'lost packet');
  assert.ok(joinPackets([pk(1, 1, 5, 1), pk(0, 0, 6, 4)], 5).problems.length > 0, 'different index');
  assert.ok(joinPackets([pk(1, 0, 5, 1), pk(0, 0, 5, 4)], 5).problems.length > 0, 'STATUS');
  assert.ok(joinPackets([], 5).problems.length > 0);
});

test('HID: complete keyboard page 0x04-0xE7 (reserved excluded), consumer selection', () => {
  for (let u = 0x04; u <= 0xe7; u++) {
    const reserved = (u >= 0xa5 && u <= 0xaf) || u === 0xde || u === 0xdf;
    assert.equal(u in KEYBOARD_USAGES, !reserved, `usage 0x${u.toString(16)}`);
  }
  assert.equal(usageName(7, 0x04), 'A');
  assert.equal(usageName(7, 0x27), '0');
  assert.equal(usageName(7, 0x45), 'F12');
  assert.equal(usageName(7, 0x73), 'F24');
  assert.equal(usageName(7, 0x62), 'KP_0');
  assert.equal(usageName(7, 0xe7), 'RGUI');
  assert.deepEqual(
    Object.keys(CONSUMER_USAGES).map(Number).sort((a, b) => a - b),
    // 0xB3 and 0xB4: seen in the Tune config of the captures (fast forward and rewind).
    [0x30, 0x6f, 0x70, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xcd, 0xe2, 0xe9, 0xea],
  );
  assert.equal(usageName(0x0c, 0x01), 'page 0x0c usage 0x0001');
});
