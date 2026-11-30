/**
 * @module ui/layout
 *
 * Physical layout of the 74 keys of the Naya Create (index 0x00-0x49 =
 * `position_id`) and of the central module area, following the layout of the
 * NayaFlow application (Key Mapping tab).
 *
 * Origin: geometry measured on the NayaFlow 1.25.1 UI (positions and sizes
 * measured on screen, outlines simplified to polygons); no NayaFlow file,
 * code, icon or path is reused. Values are rounded to the half unit and the
 * rounded corners are recomputed here (`roundedOutlinePath`).
 *
 * Units: 1 unit = 1 NayaFlow CSS px at scale 1; the board measures
 * `BOARD.width` × `BOARD.height`, origin at the top left of key 0x00.
 *
 * Still approximate:
 * - module area: slot positions measured on a screenshot (±5 units), size
 *   assumed;
 * - 0x50 / 0x51 placed on NayaFlow's greyed-out "float" row: deduction
 *   (PROTOCOL.md §9.2 says they are unused);
 * - outlines are simplified (rounded polygons), not the original curves.
 *
 * Public API (pure, DOM-free):
 * - `BOARD`: `{ width, height }`.
 * - `THUMB_ORDER`: `{ left, right }`, thumb key indices from inner to outer.
 * - `KEY_LAYOUT`: `[{ index, x, y, w, h, outline, path, labelY, side, cluster, column, row }]`
 *   sorted by index; `outline` = `[x, y]` vertices relative to the key's box;
 *   `path` = SVG path (`d` attribute) of the rounded outline, computed once;
 *   `labelY` = label y position (fraction of `h`); `cluster` is `'main'` or
 *   `'thumb'`; in the main block, `column` goes from 1 (outer) to 8 (inner)
 *   and `row` from 1 (number row) to 5; for thumb keys, `column` goes from 1
 *   (inner) to 3 (outer) and `row` = null.
 * - `MODULE_SLOTS`: `[{ index, module, side, x, y, w, h, hypothesis }]` (0x4A-0x51).
 * - `MODULE_ROWS`: `[{ module, name, x, y, w, h, inactive }]`, labels of the central column.
 * - `SIDE_NAMES`: `{ left, right }`, translated side names.
 * - `keyPosition(index) → KEY_LAYOUT entry | null`.
 * - `describePosition(index) → string`: "right half, row 2",
 *   "right thumb, outer", or "off grid" (translated).
 * - `describePlace(index) → string`: same with the column (normal mode).
 * - `neighborKey(index, direction) → index | null`: neighbouring key in the
 *   direction (`'left' | 'right' | 'up' | 'down'`), based on centres.
 * - `roundedOutlinePath(outline, radius) → string`: SVG `d` attribute.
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
 * Left-half outlines: [width, height, label y, vertices].
 * The right half uses the horizontal mirror (NayaFlow draws symmetric
 * outlines, to within half a unit).
 */
const SHAPES = {
  square: [44, 44, 0.5, [[1, 1], [43, 1], [43, 43], [1, 43]]],
  thumb: [44, 58, 0.52, [[1, 1], [43, 1], [43, 56.5], [1, 56.5]]],
  // Row 1: slanted top edge, flatter towards the centre.
  r1c1: [44, 54, 0.5, [[1, 8], [1, 53], [43, 53], [43, 1]]],
  r1c2: [44, 56, 0.53, [[1, 6.5], [1, 55], [43, 55], [43, 1]]],
  r1c3: [44, 59, 0.52, [[1, 5.5], [1, 58], [43, 58], [43, 1]]],
  r1c4: [45, 48, 0.51, [[1, 3.5], [1, 46.5], [43, 46.5], [43, 1]]],
  r1c5: [44, 45, 0.52, [[1, 2.5], [1, 43.5], [43, 43.5], [43, 1.5]]],
  r1c6: [44, 48, 0.5, [[1, 1], [1, 47], [43, 47], [43, 2]]],
  r1c7: [45, 50, 0.5, [[2, 1], [2, 48.5], [44, 48.5], [44, 3]]],
  // Enter / Delete: tall, bottom bevelled towards the centre.
  tall: [45, 100, 0.45, [[1, 1], [6, 98], [27.5, 80], [43.5, 68], [43, 5]]],
  // G / H: inner bottom corner cut off.
  bevelSide: [53, 45, 0.51, [[2, 1.5], [2, 43.5], [42.5, 43.5], [52, 10], [43.5, 1.5]]],
  // B / N: pointed bottom.
  bevelBottom: [45, 59, 0.4, [[2, 1.5], [2, 43], [19, 58], [44, 43], [44, 1.5]]],
  // Row 5: slanted bottom edge.
  r5c1: [44, 50, 0.5, [[1, 2], [1, 49], [43, 44], [43, 2]]],
  r5c2: [44, 49, 0.48, [[1, 1], [1, 48], [43, 42], [43, 1]]],
  r5c3: [44, 45, 0.47, [[1, 1], [1, 44], [43, 40], [43, 1]]],
  r5c4: [45, 55, 0.49, [[1, 1.5], [1, 54], [43, 51.5], [43, 1.5]]],
  // Large space bar, inner end bevelled.
  spaceBar: [112, 53, 0.5, [[1, 2], [1, 51.5], [98, 50.5], [111, 18.5], [95, 2]]],
};

/*
 * Main block: [index, outline, x, y], values measured on screen in NayaFlow,
 * rounded to the half unit. Thumb keys are placed separately (see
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
 * Main block columns, from outer (1) to centre (8), each top to bottom: the
 * position within the column gives the row.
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
 * Thumb key order, from inner (next to the modules) to outer. This is the only
 * place that defines it: screen position (`THUMB_X`), column and
 * `describePosition` derive from it. On screen, left to right:
 * 0x25 0x35 0x43 | 0x44 0x36 0x26.
 *
 * Right half confirmed on a real keyboard (2026-11-25): Backspace (0x26) is
 * the thumb key next to the large space bar, Space (0x36) the middle one, and
 * the layer 1 key (0x44) the one on the modules side. The NayaFlow capture
 * (Hold, ←, ␣) had been misread: do not change this order.
 */
export const THUMB_ORDER = Object.freeze({
  left: Object.freeze([0x43, 0x35, 0x25]),
  right: Object.freeze([0x44, 0x36, 0x26]),
});

// x of the three thumb keys on each side, from inner to outer (measured in NayaFlow).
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
 * Central area: three columns (left slots, labels, right slots) over four
 * rows touch / track / tune / float, as in NayaFlow. Positions approximated
 * from the screenshot (see the header).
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
        // 0x50 / 0x51: NayaFlow's greyed-out "float" row, slots said to be unused.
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

/** Geometry and place of a key (0x00-0x49), or `null` off grid. */
export function keyPosition(index) {
  return BY_INDEX.get(index) ?? null;
}

const THUMB_PLACES = ['inner', 'middle', 'outer'];

/** "right half, row 2", "left thumb, outer"; "off grid" otherwise (translated). */
export function describePosition(index) {
  const k = keyPosition(index);
  if (!k) return t('layout.offGrid');
  if (k.cluster === 'thumb') {
    return t('layout.thumb', { side: t(`layout.thumbSide.${k.side}`), place: t(`layout.thumbPlace.${THUMB_PLACES[k.column - 1]}`) });
  }
  return t('layout.half', { side: SIDE_NAMES[k.side], row: k.row });
}

/**
 * Full place, for normal mode: row and column, the column counted from the
 * outer edge ("left half, row 2, column 3 from the edge"); thumb keys as in
 * `describePosition`. It identifies a key unambiguously.
 */
export function describePlace(index) {
  const k = keyPosition(index);
  if (!k || k.cluster === 'thumb') return describePosition(index);
  return t('layout.place', { side: SIDE_NAMES[k.side], row: k.row, column: k.column });
}

const center = (k) => [k.x + k.w / 2, k.y + k.h / 2];
const DIRECTIONS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/**
 * Neighbouring key: among the keys whose centre lies in the requested
 * direction (more than 8 units away) and not too far off-axis (lateral offset
 * at most 2 × distance + 30), the one minimising distance + 2 × offset.
 * `null` at the edge.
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
 * Closed SVG path of a polygon with rounded corners (radius capped at half
 * of the adjacent sides).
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
