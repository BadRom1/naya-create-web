// 1. Cadrage : exemples de §2, checksum de toutes les trames des fixtures,
// réassemblage octet par octet et par morceaux, resynchronisation.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, fromHex, toHex } from '../src/protocol/bytes.js';
import { FrameParser, checksum, decodeFrame, encodeFrame } from '../src/protocol/frame.js';
import { loadFixture } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const ALL = ['lecture', 'ecriture', 'retour', 'couleurs'].flatMap((n) => loadFixture(n));

test('§2 : MEDIA ID REQUEST vers le Right', () => {
  const raw = encodeFrame({ src: 0x00, dst: 0x51, id: 0, type: 0xfe, cmd: 0x1001, status: 0 });
  assert.equal(toHex(raw), 'aa 00 51 00 fe 03 10 01 00 11 04');
  assert.equal(checksum([0x10, 0x01, 0x00]), 0x11);
});

test('§2 : réponse du Right à GET FW VERSION', () => {
  const raw = fromHex('aa 51 00 00 fe 07 10 02 00 00 03 29 00 38 04');
  const f = decodeFrame(raw);
  assert.deepEqual(
    { src: f.src, dst: f.dst, id: f.id, type: f.type, len: f.len, cmd: f.cmd, status: f.status },
    { src: 0x51, dst: 0x00, id: 0, type: 0xfe, len: 7, cmd: 0x1002, status: 0 },
  );
  assert.equal(toHex(f.data), '00 03 29 00');
  assert.equal(toHex(encodeFrame(f)), toHex(raw));
});

test('checksum et réencodage de toutes les trames des fixtures', () => {
  assert.ok(ALL.length > 600);
  for (const { raw, frame } of ALL) {
    assert.equal(raw[raw.length - 2], checksum(raw.subarray(6, 6 + raw[5])));
    assert.equal(raw[raw.length - 1], 0x04);
    assert.deepEqual(encodeFrame(frame), raw);
  }
});

function streamOf(dir) {
  return concatBytes(...ALL.filter((f) => f.dir === dir).map((f) => f.raw));
}

test('parseur alimenté octet par octet', () => {
  for (const dir of ['H>K', 'K>H']) {
    const expected = ALL.filter((f) => f.dir === dir).map((f) => f.hex);
    const p = new FrameParser();
    const got = [];
    for (const b of streamOf(dir)) got.push(...p.push(new Uint8Array([b])).map((f) => toHex(f.raw)));
    assert.deepEqual(got, expected);
    assert.deepEqual(p.stats, { frames: expected.length, bytesDiscarded: 0, invalidFrames: 0 });
  }
});

test('parseur alimenté par morceaux aléatoires', () => {
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  for (const dir of ['H>K', 'K>H']) {
    const bytes = streamOf(dir);
    const expected = ALL.filter((f) => f.dir === dir).map((f) => f.hex);
    for (let round = 0; round < 5; round++) {
      const p = new FrameParser();
      const got = [];
      for (let i = 0; i < bytes.length; ) {
        const n = 1 + Math.floor(rand() * 300);
        got.push(...p.push(bytes.slice(i, i + n)).map((f) => toHex(f.raw)));
        i += n;
      }
      assert.deepEqual(got, expected);
    }
  }
});

test('resynchronisation sur octets parasites et trames invalides', () => {
  const a = encodeFrame({ src: 0x50, dst: 0, type: 0xfe, cmd: 0x1001 });
  const b = encodeFrame({ src: 0x50, dst: 0, type: 0xfe, cmd: 0x1002, data: [0, 3, 41, 0] });
  const badChk = a.slice();
  badChk[9] ^= 0xff;
  const badEot = b.slice();
  badEot[badEot.length - 1] = 0x05;
  const strayBigLen = new Uint8Array([0xaa, 0x50, 0x00, 0x00, 0xfe, 0xff]); // LEN > 0xF5
  const stream = concatBytes([0x01, 0x02, 0x03], a, [0x99], badChk, b, strayBigLen, badEot, [0xaa, 0x00], a, b);
  const p = new FrameParser();
  const got = [];
  for (const byte of stream) got.push(...p.push([byte]));
  assert.deepEqual(
    got.map((f) => toHex(f.raw)),
    [a, b, a, b].map((x) => toHex(x)),
  );
  // 3 octets de tête + 1 + trame à CHK faux (11) + AA parasite (6) + trame à EOT faux (15) + 2
  assert.equal(p.stats.bytesDiscarded, 3 + 1 + 11 + 6 + 15 + 2);
  assert.ok(p.stats.invalidFrames >= 3);
});

test('un AA parasite suivi d’un LEN énorme ne bloque pas la trame suivante', () => {
  const a = encodeFrame({ src: 0x50, dst: 0, type: 0xfe, cmd: 0x1001 });
  const p = new FrameParser();
  assert.deepEqual(p.push([0xaa, 0x50, 0x00, 0x00, 0x30, 0xf6]), []);
  const got = p.push(a);
  assert.equal(got.length, 1);
  assert.equal(p.pending, 0);
});

test('encodeFrame refuse une DATA de plus de 242 octets', () => {
  assert.throws(() => encodeFrame({ src: 0, dst: 0x50, type: 0x30, cmd: 0x1004, data: new Uint8Array(243) }), RangeError);
  assert.equal(encodeFrame({ src: 0, dst: 0x50, type: 0x30, cmd: 0x1004, data: new Uint8Array(242) }).length, 253);
});
