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

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const area = (r) => r.w * r.h;
function overlap(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

test('géométrie : chaque index 0x00-0x49 apparaît exactement une fois, trié', () => {
  assert.equal(KEY_LAYOUT.length, KEY_COUNT);
  assert.deepEqual(
    KEY_LAYOUT.map((k) => k.index),
    Array.from({ length: KEY_COUNT }, (_, i) => KEY_FIRST + i),
  );
  assert.equal(KEY_LAYOUT.at(-1).index, KEY_LAST);
});

test('géométrie : touches dans le plateau, contours dans leur boîte', () => {
  for (const k of KEY_LAYOUT) {
    assert.ok(k.x >= 0 && k.y >= 0 && k.x + k.w <= BOARD.width && k.y + k.h <= BOARD.height, `0x${k.index.toString(16)}`);
    assert.ok(k.outline.length >= 4);
    for (const [x, y] of k.outline) assert.ok(x >= 0 && x <= k.w && y >= 0 && y <= k.h, `contour 0x${k.index.toString(16)}`);
    assert.ok(k.labelY > 0.3 && k.labelY < 0.7);
  }
});

test('géométrie : pas de chevauchement grossier entre boîtes englobantes', () => {
  // Les biseaux (B/N sous les barres d'espace, Entrée/Suppr contre G/H) font
  // se recouvrir quelques boîtes englobantes alors que les contours ne se
  // touchent pas : on tolère un recouvrement de moins de 15 % de la plus
  // petite boîte, qui suffit à détecter une touche mal placée.
  const all = [...KEY_LAYOUT, ...MODULE_SLOTS, ...MODULE_ROWS];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      const ratio = overlap(a, b) / Math.min(area(a), area(b));
      assert.ok(ratio < 0.15, `${a.index ?? a.module} / ${b.index ?? b.module} : ${(ratio * 100).toFixed(1)} %`);
    }
  }
});

test('géométrie : moitiés gauche et droite symétriques', () => {
  const left = KEY_LAYOUT.filter((k) => k.side === 'left');
  const right = KEY_LAYOUT.filter((k) => k.side === 'right');
  assert.equal(left.length, 37);
  assert.equal(right.length, 37);
  for (const k of left) assert.ok(k.x + k.w / 2 < BOARD.width / 2, `0x${k.index.toString(16)} à gauche`);
  for (const k of right) assert.ok(k.x + k.w / 2 > BOARD.width / 2, `0x${k.index.toString(16)} à droite`);
  // Bloc principal : pendant en miroir à même colonne et même rangée.
  for (const k of left.filter((l) => l.cluster === 'main')) {
    const twin = right.find((r) => r.cluster === 'main' && r.column === k.column && r.row === k.row);
    assert.ok(twin, `pendant de 0x${k.index.toString(16)}`);
    assert.equal(twin.w, k.w);
    assert.equal(twin.h, k.h);
    assert.ok(Math.abs(twin.y - k.y) < 0.5);
    assert.ok(Math.abs(BOARD.width - (twin.x + twin.w) - k.x) < 2, `miroir de 0x${k.index.toString(16)}`);
  }
  // Pouces : on compare les emplacements, pas les index (l'ordre des pouces
  // est testé à part, voir THUMB_ORDER). NayaFlow centre les pouces
  // sur sa colonne centrale, décalée de ~3 unités par rapport à l'axe des deux
  // blocs principaux : tolérance plus large.
  const slots = (side) =>
    KEY_LAYOUT.filter((k) => k.cluster === 'thumb' && k.side === side)
      .map((k) => (side === 'left' ? BOARD.width - (k.x + k.w) : k.x))
      .sort((a, b) => a - b);
  const [l, r] = [slots('left'), slots('right')];
  assert.equal(l.length, 3);
  assert.equal(r.length, 3);
  l.forEach((x, n) => assert.ok(Math.abs(x - r[n]) < 6, `pouce ${n + 1} : ${x} / ${r[n]}`));
  for (const k of KEY_LAYOUT.filter((t) => t.cluster === 'thumb')) assert.deepEqual([k.w, k.h, k.y], [44, 58, 236]);
});

test('géométrie : attributions relevées dans NayaFlow', () => {
  const at = (i) => keyPosition(i);
  // Rangée des chiffres : 0x00-0x07 à gauche (0x07 = Entrée, haute), 0x08-0x0F à droite (0x08 = Suppr).
  for (let i = 0x00; i <= 0x07; i++) assert.equal(at(i).side, 'left');
  for (let i = 0x08; i <= 0x0f; i++) assert.equal(at(i).side, 'right');
  assert.ok(at(0x07).h > 90 && at(0x08).h > 90);
  assert.equal(at(0x1b).side, 'right');
  assert.equal(at(0x1b).row, 2);
  // Pouces : trois de chaque côté (l'ordre est ancré dans un test à part).
  for (const i of [0x25, 0x35, 0x43]) assert.deepEqual([at(i).side, at(i).cluster], ['left', 'thumb']);
  for (const i of [0x26, 0x36, 0x44]) assert.deepEqual([at(i).side, at(i).cluster], ['right', 'thumb']);
  // Grandes barres d'espace : 0x42 et 0x45, en bas des colonnes 5.
  assert.ok(at(0x42).w > 100 && at(0x45).w > 100);
  assert.deepEqual([at(0x42).side, at(0x42).row, at(0x42).column], ['left', 5, 5]);
  assert.deepEqual([at(0x45).side, at(0x45).row, at(0x45).column], ['right', 5, 5]);
  // Rangée 5 : 0x3E-0x42 à gauche, 0x45-0x49 à droite.
  for (const i of [0x3e, 0x3f, 0x40, 0x41, 0x42]) assert.deepEqual([at(i).side, at(i).row], ['left', 5]);
  for (const i of [0x45, 0x46, 0x47, 0x48, 0x49]) assert.deepEqual([at(i).side, at(i).row], ['right', 5]);
  assert.equal(keyPosition(0x4a), null);
});

test('géométrie : emplacements de modules 0x4A-0x51 au centre', () => {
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

test('describePosition : moitié et rangée, ou pouce', () => {
  assert.equal(describePosition(0x1b), 'moitié droite, rangée 2');
  assert.equal(describePosition(0x10), 'moitié gauche, rangée 2');
  assert.equal(describePosition(0x07), 'moitié gauche, rangée 1');
  assert.equal(describePosition(0x42), 'moitié gauche, rangée 5');
  assert.equal(describePosition(0x25), 'pouce gauche, extérieur');
  assert.equal(describePosition(0x43), 'pouce gauche, intérieur');
  assert.equal(describePosition(0x44), 'pouce droit, intérieur');
  assert.equal(describePosition(0x4a), 'hors grille');
  // G / H, B / N et les grandes barres d'espace.
  assert.equal(describePosition(0x24), 'moitié gauche, rangée 3');
  assert.equal(describePosition(0x27), 'moitié droite, rangée 3');
  assert.equal(describePosition(0x34), 'moitié gauche, rangée 4');
  assert.equal(describePosition(0x37), 'moitié droite, rangée 4');
  assert.equal(describePosition(0x42), 'moitié gauche, rangée 5');
  assert.equal(describePosition(0x45), 'moitié droite, rangée 5');
});

test('pouces : ordre actuel (intérieur → extérieur), défini par THUMB_ORDER seul', () => {
  // Confirmé sur un vrai clavier (25/11/2026) : à droite, Retour arrière (0x26)
  // est voisin de la grande barre d'espace, Espace (0x36) au milieu, couche 1
  // (0x44) du côté des modules.
  assert.deepEqual([...THUMB_ORDER.left], [0x43, 0x35, 0x25]);
  assert.deepEqual([...THUMB_ORDER.right], [0x44, 0x36, 0x26]);
  const thumbs = KEY_LAYOUT.filter((k) => k.cluster === 'thumb').sort((a, b) => a.x - b.x);
  assert.deepEqual(thumbs.map((k) => k.index), [0x25, 0x35, 0x43, 0x44, 0x36, 0x26]);
  assert.equal(describePosition(0x36), 'pouce droit, milieu');
  assert.equal(describePosition(0x26), 'pouce droit, extérieur');
  // Les colonnes et abscisses découlent de l'ordre : intérieur = plus près du centre.
  for (const side of ['left', 'right']) {
    const dist = THUMB_ORDER[side].map((i) => Math.abs(keyPosition(i).x + 22 - BOARD.width / 2));
    assert.ok(dist[0] < dist[1] && dist[1] < dist[2], side);
    THUMB_ORDER[side].forEach((i, c) => assert.equal(keyPosition(i).column, c + 1));
  }
});

test('neighborKey : voisines d’après la géométrie', () => {
  assert.equal(neighborKey(0x12, 'right'), 0x13); // Q → W
  assert.equal(neighborKey(0x13, 'left'), 0x12);
  assert.equal(neighborKey(0x12, 'down'), 0x20); // Q → A
  assert.equal(neighborKey(0x20, 'up'), 0x12);
  assert.equal(neighborKey(0x07, 'right'), 0x08); // Entrée → Suppr
  assert.equal(neighborKey(0x35, 'right'), 0x43);
  assert.equal(neighborKey(0x0f, 'right'), null);
  assert.equal(neighborKey(0x3e, 'down'), null);
  assert.equal(neighborKey(0x4a, 'down'), null);
});

test('neighborKey : pouces et touches hautes', () => {
  // Des pouces vers le haut : on remonte vers le bloc principal ou les autres pouces, jamais rien.
  for (const i of [...THUMB_ORDER.left, ...THUMB_ORDER.right]) {
    const up = neighborKey(i, 'up');
    assert.notEqual(up, null, `0x${i.toString(16)} haut`);
    assert.ok(keyPosition(up).y < keyPosition(i).y);
    assert.equal(keyPosition(up).side, keyPosition(i).side);
  }
  // Les pouces sont en bas du plateau.
  for (const i of [...THUMB_ORDER.left, ...THUMB_ORDER.right]) assert.equal(neighborKey(i, 'down'), null, `0x${i.toString(16)} bas`);
  // Entrée / Suppr (hautes) : vers le bas, une touche de la même moitié, plus bas.
  for (const i of [0x07, 0x08]) {
    const down = neighborKey(i, 'down');
    assert.notEqual(down, null);
    assert.equal(keyPosition(down).side, keyPosition(i).side);
    assert.ok(keyPosition(down).y > keyPosition(i).y);
  }
});

test('géométrie : ancrages indépendants de la table', () => {
  const cx = (i) => keyPosition(i).x + keyPosition(i).w / 2;
  const cy = (i) => keyPosition(i).y + keyPosition(i).h / 2;
  // Rangée 2 lue de gauche à droite sur le profil de démonstration (couche 0) :
  // Tab, Tab, Q, W, E, R, T | Y, U, I, O, P, [, ].
  const demo = fromBackup(readFileSync(new URL('../demo/demo-profile.json', import.meta.url), 'utf8'));
  const labels = new Map(demo.layer(0).records.filter((r) => r.index <= KEY_LAST).map((r) => [r.index, shortActionLabel(decodeAction(actionOf(r))).main]));
  const row2 = KEY_LAYOUT.filter((k) => k.cluster === 'main' && k.row === 2).sort((a, b) => a.x - b.x);
  assert.deepEqual(
    row2.map((k) => labels.get(k.index)),
    ['Tab', 'Tab', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']'],
  );
  // Entrée (0x07) plus haute que ses voisines de rangée 1 et 2.
  for (const i of [0x06, 0x16]) assert.ok(keyPosition(0x07).h > keyPosition(i).h);
  assert.ok(keyPosition(0x07).y + keyPosition(0x07).h > keyPosition(0x16).y + keyPosition(0x16).h);
  // G (0x24) à droite de F (0x23), à la même hauteur ou presque.
  assert.ok(cx(0x24) > cx(0x23));
  assert.ok(Math.abs(cy(0x24) - cy(0x23)) < 10);
});

test('géométrie : tracé pré-calculé pour chaque touche', () => {
  for (const k of KEY_LAYOUT) assert.equal(k.path, roundedOutlinePath(k.outline), `0x${k.index.toString(16)}`);
});

test('neighborKey : toutes les touches sont atteignables aux flèches depuis 0x00', () => {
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

test('roundedOutlinePath : tracé fermé, un coin par sommet', () => {
  const d = roundedOutlinePath([[0, 0], [10, 0], [10, 10], [0, 10]], 2);
  assert.match(d, /^M.*Z$/);
  assert.equal((d.match(/Q/g) ?? []).length, 4);
  assert.ok(d.startsWith('M0 2Q0 0 2 0'));
});

test('describePlace : rangée et colonne depuis le bord, toutes les touches distinctes', async () => {
  const { describePlace, KEY_LAYOUT: keys } = await import('../src/ui/layout.js');
  assert.equal(describePlace(0x10), 'moitié gauche, rangée 2, colonne 1 depuis le bord');
  assert.equal(describePlace(0x1b), 'moitié droite, rangée 2, colonne 3 depuis le bord');
  assert.equal(describePlace(0x25), 'pouce gauche, extérieur');
  assert.equal(new Set(keys.map((k) => describePlace(k.index))).size, keys.length);
});
