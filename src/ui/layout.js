/**
 * @module ui/layout
 *
 * Disposition physique des 74 touches du Naya Create (index 0x00-0x49 =
 * `position_id`) et de la zone centrale des modules, dans la mise en page de
 * l'application NayaFlow (onglet Key Mapping).
 *
 * Provenance : géométrie relevée sur l'interface de NayaFlow 1.25.1 (positions
 * et tailles mesurées à l'écran, contours simplifiés en polygones) ; aucun
 * fichier, code, icône ni tracé de NayaFlow n'est repris. Les valeurs sont
 * arrondies à la demi-unité et les coins arrondis sont recalculés ici
 * (`roundedOutlinePath`).
 *
 * Unités : 1 unité = 1 px CSS de NayaFlow à l'échelle 1 ; le plateau mesure
 * `BOARD.width` × `BOARD.height`, origine en haut à gauche de la touche 0x00.
 *
 * Ce qui reste approché :
 * - zone des modules : position des emplacements relevée sur une capture
 *   d'écran (±5 unités), taille supposée ;
 * - 0x50 / 0x51 placés sur la rangée « float » grisée de NayaFlow : déduction
 *   (PROTOCOL.md §9.2 les dit inutilisés) ;
 * - les contours sont simplifiés (polygones arrondis), pas les courbes d'origine.
 *
 * API publique (pure, sans DOM) :
 * - `BOARD` : `{ width, height }`.
 * - `THUMB_ORDER` : `{ left, right }`, index des pouces de l'intérieur vers l'extérieur.
 * - `KEY_LAYOUT` : `[{ index, x, y, w, h, outline, path, labelY, side, cluster, column, row }]`
 *   trié par index ; `outline` = sommets `[x, y]` relatifs à la boîte de la
 *   touche ; `path` = tracé SVG (attribut `d`) du contour arrondi, calculé une
 *   fois ; `labelY` = ordonnée du libellé (fraction de `h`) ; `cluster` vaut
 *   `'main'` ou `'thumb'` ; pour le bloc principal, `column` va de 1
 *   (extérieur) à 8 (intérieur) et `row` de 1 (rangée des chiffres) à 5 ; pour
 *   les pouces, `column` va de 1 (intérieur) à 3 (extérieur) et `row` = null.
 * - `MODULE_SLOTS` : `[{ index, module, side, x, y, w, h, hypothesis }]` (0x4A-0x51).
 * - `MODULE_ROWS` : `[{ module, name, x, y, w, h, inactive }]`, libellés de la colonne centrale.
 * - `SIDE_NAMES` : `{ left: 'gauche', right: 'droite' }`.
 * - `keyPosition(index) → objet de KEY_LAYOUT | null`.
 * - `describePosition(index) → string` : « moitié droite, rangée 2 »,
 *   « pouce droit, extérieur », ou « hors grille ».
 * - `describePlace(index) → string` : idem avec la colonne (mode normal).
 * - `neighborKey(index, direction) → index | null` : touche voisine dans la
 *   direction (`'left' | 'right' | 'up' | 'down'`), d'après les centres.
 * - `roundedOutlinePath(outline, radius) → string` : attribut `d` SVG.
 */

import { t } from '../i18n/index.js';

export const BOARD = Object.freeze({ width: 988, height: 294 });

export const SIDE_NAMES = Object.freeze({
  get left() {
    return t('layout.side.left');
  },
  get right() {
    return t('layout.side.right');
  },
});

/*
 * Contours de la moitié gauche : [largeur, hauteur, ordonnée du libellé, sommets].
 * La moitié droite utilise le miroir horizontal (NayaFlow dessine des contours
 * symétriques, à une demi-unité près).
 */
const SHAPES = {
  square: [44, 44, 0.5, [[1, 1], [43, 1], [43, 43], [1, 43]]],
  thumb: [44, 58, 0.52, [[1, 1], [43, 1], [43, 56.5], [1, 56.5]]],
  // Rangée 1 : bord supérieur incliné, de plus en plus plat vers le centre.
  r1c1: [44, 54, 0.5, [[1, 8], [1, 53], [43, 53], [43, 1]]],
  r1c2: [44, 56, 0.53, [[1, 6.5], [1, 55], [43, 55], [43, 1]]],
  r1c3: [44, 59, 0.52, [[1, 5.5], [1, 58], [43, 58], [43, 1]]],
  r1c4: [45, 48, 0.51, [[1, 3.5], [1, 46.5], [43, 46.5], [43, 1]]],
  r1c5: [44, 45, 0.52, [[1, 2.5], [1, 43.5], [43, 43.5], [43, 1.5]]],
  r1c6: [44, 48, 0.5, [[1, 1], [1, 47], [43, 47], [43, 2]]],
  r1c7: [45, 50, 0.5, [[2, 1], [2, 48.5], [44, 48.5], [44, 3]]],
  // Entrée / Suppr : haute, au bas biseauté vers le centre.
  tall: [45, 100, 0.45, [[1, 1], [6, 98], [27.5, 80], [43.5, 68], [43, 5]]],
  // G / H : coin inférieur intérieur coupé.
  bevelSide: [53, 45, 0.51, [[2, 1.5], [2, 43.5], [42.5, 43.5], [52, 10], [43.5, 1.5]]],
  // B / N : bas en pointe.
  bevelBottom: [45, 59, 0.4, [[2, 1.5], [2, 43], [19, 58], [44, 43], [44, 1.5]]],
  // Rangée 5 : bord inférieur incliné.
  r5c1: [44, 50, 0.5, [[1, 2], [1, 49], [43, 44], [43, 2]]],
  r5c2: [44, 49, 0.48, [[1, 1], [1, 48], [43, 42], [43, 1]]],
  r5c3: [44, 45, 0.47, [[1, 1], [1, 44], [43, 40], [43, 1]]],
  r5c4: [45, 55, 0.49, [[1, 1.5], [1, 54], [43, 51.5], [43, 1.5]]],
  // Grande barre d'espace, extrémité intérieure biseautée.
  spaceBar: [112, 53, 0.5, [[1, 2], [1, 51.5], [98, 50.5], [111, 18.5], [95, 2]]],
};

/*
 * Bloc principal : [index, contour, x, y], valeurs relevées à l'écran dans
 * NayaFlow, arrondies à la demi-unité. Les pouces sont placés à part (voir
 * THUMB_ORDER).
 */
const KEYS = [
  [0x00, 'r1c1', 0, 24], [0x01, 'r1c2', 48, 16], [0x02, 'r1c3', 97.5, 8], [0x03, 'r1c4', 145, 3],
  [0x04, 'r1c5', 193.5, 0], [0x05, 'r1c6', 241.5, 0], [0x06, 'r1c7', 289, 2.5], [0x07, 'tall', 337, 5],
  [0x08, 'tall', 606, 5], [0x09, 'r1c7', 654, 2.5], [0x0a, 'r1c6', 702.5, 0], [0x0b, 'r1c5', 750.5, 0],
  [0x0c, 'r1c4', 798, 3], [0x0d, 'r1c3', 846.5, 8], [0x0e, 'r1c2', 896, 16], [0x0f, 'r1c1', 944, 24],
  [0x10, 'square', 0, 79.5], [0x11, 'square', 48, 73.5], [0x12, 'square', 97.5, 68.5], [0x13, 'square', 145.5, 53],
  [0x14, 'square', 193.5, 46.5], [0x15, 'square', 241.5, 49.5], [0x16, 'square', 289.5, 54],
  [0x17, 'square', 654.5, 54], [0x18, 'square', 702.5, 49.5], [0x19, 'square', 750.5, 46.5], [0x1a, 'square', 798.5, 53],
  [0x1b, 'square', 846.5, 68.5], [0x1c, 'square', 896, 73.5], [0x1d, 'square', 944, 79.5],
  [0x1e, 'square', 0, 125], [0x1f, 'square', 48, 119], [0x20, 'square', 97.5, 114], [0x21, 'square', 145.5, 98.5],
  [0x22, 'square', 193.5, 92], [0x23, 'square', 241.5, 95], [0x24, 'bevelSide', 288.5, 99.5],
  [0x27, 'bevelSide', 645, 99.5], [0x28, 'square', 702.5, 95], [0x29, 'square', 750.5, 92], [0x2a, 'square', 798.5, 98.5],
  [0x2b, 'square', 846.5, 114], [0x2c, 'square', 896, 119], [0x2d, 'square', 944, 125],
  [0x2e, 'square', 0, 171], [0x2f, 'square', 48, 165], [0x30, 'square', 97.5, 160], [0x31, 'square', 145.5, 144],
  [0x32, 'square', 193, 139.5], [0x33, 'square', 241.5, 141], [0x34, 'bevelBottom', 289, 146],
  [0x37, 'bevelBottom', 654, 146], [0x38, 'square', 702.5, 141], [0x39, 'square', 750, 139.5], [0x3a, 'square', 798.5, 144],
  [0x3b, 'square', 846.5, 160], [0x3c, 'square', 896, 165], [0x3d, 'square', 944, 171],
  [0x3e, 'r5c1', 0, 216.5], [0x3f, 'r5c2', 48, 210.5], [0x40, 'r5c3', 97.5, 205.5], [0x41, 'r5c4', 145, 189.5],
  [0x42, 'spaceBar', 191.5, 186.5], [0x45, 'spaceBar', 684.5, 186.5],
  [0x46, 'r5c4', 798, 189.5], [0x47, 'r5c3', 846.5, 205.5], [0x48, 'r5c2', 896, 210.5], [0x49, 'r5c1', 944, 216.5],
];

/*
 * Colonnes du bloc principal, de l'extérieur (1) vers le centre (8), chacune de
 * haut en bas : le rang dans la colonne donne la rangée.
 */
const COLUMNS = {
  left: [
    [0x00, 0x10, 0x1e, 0x2e, 0x3e],
    [0x01, 0x11, 0x1f, 0x2f, 0x3f],
    [0x02, 0x12, 0x20, 0x30, 0x40],
    [0x03, 0x13, 0x21, 0x31, 0x41],
    [0x04, 0x14, 0x22, 0x32, 0x42],
    [0x05, 0x15, 0x23, 0x33],
    [0x06, 0x16, 0x24, 0x34],
    [0x07],
  ],
  right: [
    [0x0f, 0x1d, 0x2d, 0x3d, 0x49],
    [0x0e, 0x1c, 0x2c, 0x3c, 0x48],
    [0x0d, 0x1b, 0x2b, 0x3b, 0x47],
    [0x0c, 0x1a, 0x2a, 0x3a, 0x46],
    [0x0b, 0x19, 0x29, 0x39, 0x45],
    [0x0a, 0x18, 0x28, 0x38],
    [0x09, 0x17, 0x27, 0x37],
    [0x08],
  ],
};

/**
 * Ordre des pouces, de l'intérieur (près des modules) vers l'extérieur. C'est
 * le seul endroit qui le fixe : position à l'écran (`THUMB_X`), colonne et
 * `describePosition` en découlent. À l'écran, de gauche à droite :
 * 0x25 0x35 0x43 | 0x44 0x36 0x26.
 *
 * Moitié droite confirmée sur un vrai clavier (25/11/2026) : Retour arrière
 * (0x26) est le pouce voisin de la grande barre d'espace, Espace (0x36) celui du
 * milieu, et la touche de couche 1 (0x44) celui du côté des modules. La capture
 * de NayaFlow (Hold, ←, ␣) se lisait donc mal : ne pas changer cet ordre.
 */
export const THUMB_ORDER = Object.freeze({
  left: Object.freeze([0x43, 0x35, 0x25]),
  right: Object.freeze([0x44, 0x36, 0x26]),
});

// Abscisses des trois pouces de chaque côté, de l'intérieur vers l'extérieur (relevées dans NayaFlow).
const THUMB_X = { left: [426, 378, 330], right: [523, 571, 619] };
const THUMB_Y = 236;

const mirror = (outline, w) => outline.map(([x, y]) => [Math.round((w - x) * 10) / 10, y]);

function buildLayout() {
  const where = new Map();
  const rows = KEYS.map(([index, shape, x, y]) => ({ index, shape, x, y }));
  for (const side of ['left', 'right']) {
    COLUMNS[side].forEach((col, c) => col.forEach((i, r) => where.set(i, { side, cluster: 'main', column: c + 1, row: r + 1 })));
    THUMB_ORDER[side].forEach((i, c) => {
      where.set(i, { side, cluster: 'thumb', column: c + 1, row: null });
      rows.push({ index: i, shape: 'thumb', x: THUMB_X[side][c], y: THUMB_Y });
    });
  }
  return rows
    .map(({ index, shape, x, y }) => {
      const [w, h, labelY, outline] = SHAPES[shape];
      const pos = where.get(index);
      const points = pos.side === 'right' ? mirror(outline, w) : outline.map((p) => [...p]);
      return Object.freeze({
        index,
        x,
        y,
        w,
        h,
        outline: Object.freeze(points.map((p) => Object.freeze(p))),
        path: roundedOutlinePath(points),
        labelY,
        ...pos,
      });
    })
    .sort((a, b) => a.index - b.index);
}

export const KEY_LAYOUT = Object.freeze(buildLayout());

const BY_INDEX = new Map(KEY_LAYOUT.map((k) => [k.index, k]));

/*
 * Zone centrale : trois colonnes (emplacements gauches, libellés, emplacements
 * droits) sur quatre rangées touch / track / tune / float, comme dans NayaFlow.
 * Positions approchées d'après la capture (voir l'en-tête).
 */
const MODULE_NAMES = [
  ['touch', 'Touch'],
  ['track', 'Track'],
  ['tune', 'Tune'],
  ['float', 'Float'],
];
const SLOT = { w: 42, h: 42, leftX: 422, rightX: 524, top: 2, pitch: 46 };

export const MODULE_SLOTS = Object.freeze(
  MODULE_NAMES.flatMap(([module], r) =>
    ['left', 'right'].map((side, s) =>
      Object.freeze({
        index: 0x4a + r * 2 + s,
        module,
        side,
        x: side === 'left' ? SLOT.leftX : SLOT.rightX,
        y: SLOT.top + r * SLOT.pitch,
        w: SLOT.w,
        h: SLOT.h,
        // 0x50 / 0x51 : rangée « float » grisée de NayaFlow, emplacements dits inutilisés.
        hypothesis: module === 'float',
      }),
    ),
  ),
);

export const MODULE_ROWS = Object.freeze(
  MODULE_NAMES.map(([module, name], r) =>
    Object.freeze({ module, name, x: 466, y: SLOT.top + r * SLOT.pitch, w: 56, h: SLOT.h, inactive: module === 'float' }),
  ),
);

/** Géométrie et place d'une touche (0x00-0x49), ou `null` hors grille. */
export function keyPosition(index) {
  return BY_INDEX.get(index) ?? null;
}

const THUMB_PLACES = ['inner', 'middle', 'outer'];

/** « moitié droite, rangée 2 », « pouce gauche, extérieur » ; « hors grille » sinon. */
export function describePosition(index) {
  const k = keyPosition(index);
  if (!k) return t('layout.offGrid');
  if (k.cluster === 'thumb') {
    return t('layout.thumb', { side: t(`layout.thumbSide.${k.side}`), place: t(`layout.thumbPlace.${THUMB_PLACES[k.column - 1]}`) });
  }
  return t('layout.half', { side: SIDE_NAMES[k.side], row: k.row });
}

/**
 * Place complète, pour le mode normal : rangée et colonne, la colonne comptée
 * depuis le bord extérieur (« moitié gauche, rangée 2, colonne 3 depuis le bord ») ;
 * pouces comme `describePosition`. Une touche y est identifiée sans ambiguïté.
 */
export function describePlace(index) {
  const k = keyPosition(index);
  if (!k || k.cluster === 'thumb') return describePosition(index);
  return t('layout.place', { side: SIDE_NAMES[k.side], row: k.row, column: k.column });
}

const center = (k) => [k.x + k.w / 2, k.y + k.h / 2];
const DIRECTIONS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/**
 * Touche voisine : parmi les touches dont le centre est dans la direction
 * demandée (à plus de 8 unités) et pas trop de biais (écart latéral au plus
 * 2 × distance + 30), celle qui minimise distance + 2 × écart. `null` au bord.
 */
export function neighborKey(index, direction) {
  const from = keyPosition(index);
  const dir = DIRECTIONS[direction];
  if (!from || !dir) return null;
  const [cx, cy] = center(from);
  let best = null;
  let bestCost = Infinity;
  for (const k of KEY_LAYOUT) {
    if (k === from) continue;
    const [x, y] = center(k);
    const along = (x - cx) * dir[0] + (y - cy) * dir[1];
    if (along <= 8) continue;
    const across = Math.abs((x - cx) * dir[1] + (y - cy) * dir[0]);
    if (across > 2 * along + 30) continue;
    const cost = along + 2 * across;
    if (cost < bestCost) {
      bestCost = cost;
      best = k.index;
    }
  }
  return best;
}

/**
 * Tracé SVG fermé d'un polygone aux coins arrondis (rayon borné par la moitié
 * des côtés adjacents).
 */
export function roundedOutlinePath(outline, radius = 7) {
  const n = outline.length;
  const f = (v) => Math.round(v * 100) / 100;
  const parts = [];
  for (let i = 0; i < n; i++) {
    const p = outline[i];
    const toward = (q) => {
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const len = Math.hypot(dx, dy) || 1;
      const r = Math.min(radius, len / 2);
      return [p[0] + (dx / len) * r, p[1] + (dy / len) * r];
    };
    const a = toward(outline[(i + n - 1) % n]);
    const b = toward(outline[(i + 1) % n]);
    parts.push(`${i === 0 ? 'M' : 'L'}${f(a[0])} ${f(a[1])}Q${f(p[0])} ${f(p[1])} ${f(b[0])} ${f(b[1])}`);
  }
  return `${parts.join('')}Z`;
}
