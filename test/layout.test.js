import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { fromBackup } from '../src/model/profile.js';
import { KEY_COUNT, KEY_FIRST, KEY_LAST, actionOf, decodeAction } from '../src/protocol/records.js';
import { shortActionLabel } from '../src/ui/format.js';
import {
  BOARD,
  KEY_LAYOUT,
  MODULE_ROWS,
  MODULE_SLOTS,
  THUMB_ORDER,
  describePosition,
  keyPosition,
  neighborKey,
  roundedOutlinePath,
} from '../src/ui/layout.js';
import { setLocale } from '../src/i18n/index.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const area = (r) => r.w * r.h;
function overlap(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

test('geometry: each index 0x00-0x49 appears exactly once, sorted', () => {
  assert.equal(KEY_LAYOUT.length, KEY_COUNT);
  assert.deepEqual(
    KEY_LAYOUT.map((k) => k.index),
    Array.from({ length: KEY_COUNT }, (_, i) => KEY_FIRST + i),
  );
  assert.equal(KEY_LAYOUT.at(-1).index, KEY_LAST);
});

test('geometry: keys inside the board, outlines inside their box', () => {
  for (const k of KEY_LAYOUT) {
    assert.ok(k.x >= 0 && k.y >= 0 && k.x + k.w <= BOARD.width && k.y + k.h <= BOARD.height, `0x${k.index.toString(16)}`);
    assert.ok(k.outline.length >= 4);
    for (const [x, y] of k.outline) assert.ok(x >= 0 && x <= k.w && y >= 0 && y <= k.h, `outline 0x${k.index.toString(16)}`);
    assert.ok(k.labelY > 0.3 && k.labelY < 0.7);
  }
});

test('geometry: no gross overlap between bounding boxes', () => {
  // The bevels (B/N under the space bars, Enter/Del against G/H) make a few
  // bounding boxes overlap although the outlines do not touch: tolerate an
  // overlap below 15 % of the smaller box, which is enough to catch a
  // misplaced key.
  const all = [...KEY_LAYOUT, ...MODULE_SLOTS, ...MODULE_ROWS];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      const ratio = overlap(a, b) / Math.min(area(a), area(b));
      assert.ok(ratio < 0.15, `${a.index ?? a.module} / ${b.index ?? b.module}: ${(ratio * 100).toFixed(1)} %`);
    }
  }
});

test('geometry: left and right halves symmetric', () => {
  const left = KEY_LAYOUT.filter((k) => k.side === 'left');
  const right = KEY_LAYOUT.filter((k) => k.side === 'right');
  assert.equal(left.length, 37);
  assert.equal(right.length, 37);
  for (const k of left) assert.ok(k.x + k.w / 2 < BOARD.width / 2, `0x${k.index.toString(16)} on the left`);
  for (const k of right) assert.ok(k.x + k.w / 2 > BOARD.width / 2, `0x${k.index.toString(16)} on the right`);
  // Main block: mirrored twin at the same column and row.
  for (const k of left.filter((l) => l.cluster === 'main')) {
    const twin = right.find((r) => r.cluster === 'main' && r.column === k.column && r.row === k.row);
    assert.ok(twin, `twin of 0x${k.index.toString(16)}`);
    assert.equal(twin.w, k.w);
    assert.equal(twin.h, k.h);
    assert.ok(Math.abs(twin.y - k.y) < 0.5);
    assert.ok(Math.abs(BOARD.width - (twin.x + twin.w) - k.x) < 2, `mirror of 0x${k.index.toString(16)}`);
  }
  // Thumbs: compare slots, not indices (thumb order is tested separately, see
  // THUMB_ORDER). NayaFlow centres the thumbs on its central column, offset by
  // ~3 units from the axis of the two main blocks: wider tolerance.
  const slots = (side) =>
    KEY_LAYOUT.filter((k) => k.cluster === 'thumb' && k.side === side)
      .map((k) => (side === 'left' ? BOARD.width - (k.x + k.w) : k.x))
      .sort((a, b) => a - b);
  const [l, r] = [slots('left'), slots('right')];
  assert.equal(l.length, 3);
  assert.equal(r.length, 3);
  l.forEach((x, n) => assert.ok(Math.abs(x - r[n]) < 6, `thumb ${n + 1}: ${x} / ${r[n]}`));
  for (const k of KEY_LAYOUT.filter((t) => t.cluster === 'thumb')) assert.deepEqual([k.w, k.h, k.y], [44, 58, 236]);
});

test('geometry: assignments observed in NayaFlow', () => {
  const at = (i) => keyPosition(i);
  // Digit row: 0x00-0x07 on the left (0x07 = Enter, tall), 0x08-0x0F on the right (0x08 = Del).
  for (let i = 0x00; i <= 0x07; i++) assert.equal(at(i).side, 'left');
  for (let i = 0x08; i <= 0x0f; i++) assert.equal(at(i).side, 'right');
  assert.ok(at(0x07).h > 90 && at(0x08).h > 90);
  assert.equal(at(0x1b).side, 'right');
  assert.equal(at(0x1b).row, 2);
  // Thumbs: three on each side (the order is pinned in a separate test).
  for (const i of [0x25, 0x35, 0x43]) assert.deepEqual([at(i).side, at(i).cluster], ['left', 'thumb']);
  for (const i of [0x26, 0x36, 0x44]) assert.deepEqual([at(i).side, at(i).cluster], ['right', 'thumb']);
  // Large space bars: 0x42 and 0x45, at the bottom of columns 5.
  assert.ok(at(0x42).w > 100 && at(0x45).w > 100);
  assert.deepEqual([at(0x42).side, at(0x42).row, at(0x42).column], ['left', 5, 5]);
  assert.deepEqual([at(0x45).side, at(0x45).row, at(0x45).column], ['right', 5, 5]);
  // Row 5: 0x3E-0x42 on the left, 0x45-0x49 on the right.
  for (const i of [0x3e, 0x3f, 0x40, 0x41, 0x42]) assert.deepEqual([at(i).side, at(i).row], ['left', 5]);
  for (const i of [0x45, 0x46, 0x47, 0x48, 0x49]) assert.deepEqual([at(i).side, at(i).row], ['right', 5]);
  assert.equal(keyPosition(0x4a), null);
});

test('geometry: module slots 0x4A-0x51 in the centre', () => {
  assert.deepEqual(
    MODULE_SLOTS.map((m) => m.index),
    Array.from({ length: 8 }, (_, i) => 0x4a + i),
  );
  assert.deepEqual(
    MODULE_SLOTS.map((m) => `${m.module}:${m.side}`),
    ['touch:left', 'touch:right', 'track:left', 'track:right', 'tune:left', 'tune:right', 'float:left', 'float:right'],
  );
  assert.deepEqual(MODULE_SLOTS.filter((m) => m.hypothesis).map((m) => m.index), [0x50, 0x51]);
  const keysLeft = Math.max(...KEY_LAYOUT.filter((k) => k.side === 'left' && k.cluster === 'main').map((k) => k.x + k.w));
  const keysRight = Math.min(...KEY_LAYOUT.filter((k) => k.side === 'right' && k.cluster === 'main').map((k) => k.x));
  for (const m of MODULE_SLOTS) assert.ok(m.x > keysLeft && m.x + m.w < keysRight);
});

test('describePosition: half and row, or thumb', () => {
  assert.equal(describePosition(0x1b), 'moitié droite, rangée 2');
  assert.equal(describePosition(0x10), 'moitié gauche, rangée 2');
  assert.equal(describePosition(0x07), 'moitié gauche, rangée 1');
  assert.equal(describePosition(0x42), 'moitié gauche, rangée 5');
  assert.equal(describePosition(0x25), 'pouce gauche, extérieur');
  assert.equal(describePosition(0x43), 'pouce gauche, intérieur');
  assert.equal(describePosition(0x44), 'pouce droit, intérieur');
  assert.equal(describePosition(0x4a), 'hors grille');
  // G / H, B / N and the large space bars.
  assert.equal(describePosition(0x24), 'moitié gauche, rangée 3');
  assert.equal(describePosition(0x27), 'moitié droite, rangée 3');
  assert.equal(describePosition(0x34), 'moitié gauche, rangée 4');
  assert.equal(describePosition(0x37), 'moitié droite, rangée 4');
  assert.equal(describePosition(0x42), 'moitié gauche, rangée 5');
  assert.equal(describePosition(0x45), 'moitié droite, rangée 5');
});

test('thumbs: current order (inner → outer), defined by THUMB_ORDER alone', () => {
  // Confirmed on a real keyboard (25/11/2026): on the right, Backspace (0x26)
  // is next to the large space bar, Space (0x36) in the middle, layer 1 (0x44)
  // on the modules side.
  assert.deepEqual([...THUMB_ORDER.left], [0x43, 0x35, 0x25]);
  assert.deepEqual([...THUMB_ORDER.right], [0x44, 0x36, 0x26]);
  const thumbs = KEY_LAYOUT.filter((k) => k.cluster === 'thumb').sort((a, b) => a.x - b.x);
  assert.deepEqual(thumbs.map((k) => k.index), [0x25, 0x35, 0x43, 0x44, 0x36, 0x26]);
  assert.equal(describePosition(0x36), 'pouce droit, milieu');
  assert.equal(describePosition(0x26), 'pouce droit, extérieur');
  // Columns and x positions follow from the order: inner = closer to the centre.
  for (const side of ['left', 'right']) {
    const dist = THUMB_ORDER[side].map((i) => Math.abs(keyPosition(i).x + 22 - BOARD.width / 2));
    assert.ok(dist[0] < dist[1] && dist[1] < dist[2], side);
    THUMB_ORDER[side].forEach((i, c) => assert.equal(keyPosition(i).column, c + 1));
  }
});

test('neighborKey: neighbours from the geometry', () => {
  assert.equal(neighborKey(0x12, 'right'), 0x13); // Q → W
  assert.equal(neighborKey(0x13, 'left'), 0x12);
  assert.equal(neighborKey(0x12, 'down'), 0x20); // Q → A
  assert.equal(neighborKey(0x20, 'up'), 0x12);
  assert.equal(neighborKey(0x07, 'right'), 0x08); // Enter → Del
  assert.equal(neighborKey(0x35, 'right'), 0x43);
  assert.equal(neighborKey(0x0f, 'right'), null);
  assert.equal(neighborKey(0x3e, 'down'), null);
  assert.equal(neighborKey(0x4a, 'down'), null);
});

test('neighborKey: thumbs and tall keys', () => {
  // Up from a thumb: goes to the main block or the other thumbs, never nothing.
  for (const i of [...THUMB_ORDER.left, ...THUMB_ORDER.right]) {
    const up = neighborKey(i, 'up');
    assert.notEqual(up, null, `0x${i.toString(16)} up`);
    assert.ok(keyPosition(up).y < keyPosition(i).y);
    assert.equal(keyPosition(up).side, keyPosition(i).side);
  }
  // The thumbs are at the bottom of the board.
  for (const i of [...THUMB_ORDER.left, ...THUMB_ORDER.right]) assert.equal(neighborKey(i, 'down'), null, `0x${i.toString(16)} down`);
  // Enter / Del (tall): down leads to a lower key on the same half.
  for (const i of [0x07, 0x08]) {
    const down = neighborKey(i, 'down');
    assert.notEqual(down, null);
    assert.equal(keyPosition(down).side, keyPosition(i).side);
    assert.ok(keyPosition(down).y > keyPosition(i).y);
  }
});

test('geometry: anchors independent of the table', () => {
  const cx = (i) => keyPosition(i).x + keyPosition(i).w / 2;
  const cy = (i) => keyPosition(i).y + keyPosition(i).h / 2;
  // Row 2 read left to right on the demo profile (layer 0):
  // Tab, Tab, Q, W, E, R, T | Y, U, I, O, P, [, ].
  const demo = fromBackup(readFileSync(new URL('../demo/demo-profile.json', import.meta.url), 'utf8'));
  const labels = new Map(demo.layer(0).records.filter((r) => r.index <= KEY_LAST).map((r) => [r.index, shortActionLabel(decodeAction(actionOf(r))).main]));
  const row2 = KEY_LAYOUT.filter((k) => k.cluster === 'main' && k.row === 2).sort((a, b) => a.x - b.x);
  assert.deepEqual(
    row2.map((k) => labels.get(k.index)),
    ['Tab', 'Tab', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']'],
  );
  // Enter (0x07) taller than its row 1 and row 2 neighbours.
  for (const i of [0x06, 0x16]) assert.ok(keyPosition(0x07).h > keyPosition(i).h);
  assert.ok(keyPosition(0x07).y + keyPosition(0x07).h > keyPosition(0x16).y + keyPosition(0x16).h);
  // G (0x24) to the right of F (0x23), at (almost) the same height.
  assert.ok(cx(0x24) > cx(0x23));
  assert.ok(Math.abs(cy(0x24) - cy(0x23)) < 10);
});

test('geometry: precomputed path for every key', () => {
  for (const k of KEY_LAYOUT) assert.equal(k.path, roundedOutlinePath(k.outline), `0x${k.index.toString(16)}`);
});

test('neighborKey: every key is reachable with the arrows from 0x00', () => {
  const seen = new Set([0x00]);
  const queue = [0x00];
  while (queue.length) {
    const i = queue.shift();
    for (const d of ['left', 'right', 'up', 'down']) {
      const n = neighborKey(i, d);
      if (n !== null && !seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  assert.equal(seen.size, KEY_LAYOUT.length);
});

test('roundedOutlinePath: closed path, one corner per vertex', () => {
  const d = roundedOutlinePath([[0, 0], [10, 0], [10, 10], [0, 10]], 2);
  assert.match(d, /^M.*Z$/);
  assert.equal((d.match(/Q/g) ?? []).length, 4);
  assert.ok(d.startsWith('M0 2Q0 0 2 0'));
});

test('describePlace: row and column from the edge, all keys distinct', async () => {
  const { describePlace, KEY_LAYOUT: keys } = await import('../src/ui/layout.js');
  assert.equal(describePlace(0x10), 'moitié gauche, rangée 2, colonne 1 depuis le bord');
  assert.equal(describePlace(0x1b), 'moitié droite, rangée 2, colonne 3 depuis le bord');
  assert.equal(describePlace(0x25), 'pouce gauche, extérieur');
  assert.equal(new Set(keys.map((k) => describePlace(k.index))).size, keys.length);
});
