import { test } from 'node:test';
import assert from 'node:assert/strict';

import { KEY_COUNT, KEY_FIRST, KEY_LAST } from '../src/protocol/records.js';
import { KEY_ROWS, describePosition, keyPosition } from '../src/ui/layout.js';

test('disposition : chaque index 0x00-0x49 apparaît exactement une fois', () => {
  const all = KEY_ROWS.flatMap((r) => [...r.left, ...r.right]);
  assert.equal(all.length, KEY_COUNT);
  assert.deepEqual(
    [...all].sort((a, b) => a - b),
    Array.from({ length: KEY_COUNT }, (_, i) => KEY_FIRST + i),
  );
  assert.equal(new Set(all).size, KEY_COUNT);
  assert.equal(Math.max(...all), KEY_LAST);
});

test('disposition : rangées et moitiés de la table', () => {
  assert.deepEqual(KEY_ROWS.map((r) => r.row), [1, 2, 3, 4, 5]);
  assert.deepEqual(KEY_ROWS.map((r) => [r.left.length, r.right.length]), [[8, 8], [7, 7], [8, 8], [8, 8], [6, 6]]);
  assert.deepEqual(keyPosition(0x00), { row: 1, side: 'left' });
  assert.deepEqual(keyPosition(0x08), { row: 1, side: 'right' });
  assert.deepEqual(keyPosition(0x16), { row: 2, side: 'left' });
  assert.deepEqual(keyPosition(0x17), { row: 2, side: 'right' });
  assert.deepEqual(keyPosition(0x3e), { row: 5, side: 'left' });
  assert.deepEqual(keyPosition(0x49), { row: 5, side: 'right' });
  assert.equal(keyPosition(0x4a), null);
  assert.equal(describePosition(0x1b), 'rangée 2, droite');
  assert.equal(describePosition(0x4a), 'hors grille');
});
