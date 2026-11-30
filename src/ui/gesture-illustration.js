/**
 * @module ui/gesture-illustration
 *
 * Clickable illustration of a module's gestures (Modules tab, Gestures),
 * above the gesture table: one drawing per module and per gestures sub-tab,
 * **drawn for this project** (GPL-3.0-or-later), in the stroke style of the
 * project icons (`icons.js`: `currentColor`, round caps and joins, no colour
 * here: CSS gives the palette).
 *
 * - Touch, 1 to 4 fingers: the pad, the fingers in its centre (tap), an arrow
 *   per direction, pinch (arrows towards each other) and spread (apart).
 * - Tune, 1 to 3 fingers: the same gestures on the round touch surface of the
 *   dial; Tune dial: the knob with its notch, and a curved arrow per direction.
 * - Track, axes: the ball in its cup, an arrow per direction, a curved arrow
 *   per rotation direction. Track, button n: the rounded housing, the ball,
 *   and the four buttons as ring segments on the right and the bottom
 *   (`TRACK_BUTTON_ARCS`, numbering provisional); button n alone is a zone
 *   (its tap; the hold has no slot).
 *
 * The zones derive from `gestureModel` (gesture key and half order: up/down,
 * left/right, pinch/spread, clockwise/counterclockwise, as declared in
 * `model/module-settings.js`): a hidden gesture has no zone, a locked one is
 * drawn greyed (still selectable, like its table row).
 *
 * Public API:
 * - `gestureIllustrationSpec({ typeByte, group }) → { viewBox, layout, base, zones }`:
 *   pure description; `base` and each zone's `shapes` are `[tag, attributes]`;
 *   zone = `{ slot, gestureKey, kind, direction, hit: [x, y, w, h], anchor: [x, y], label, locked,
 *   modified, mark, nav?, hitPath?, sector? }`; `hitPath`: click target of a Track
 *   button (the segment itself, `hit` is then its bounding box; `sector`: its
 *   ring sector); `mark`: place of the « modified » marker; `anchor`: end of the label leader on the zone;
 *   `label = { side, x, y, max }`: place of its label (legend), outside `extent`;
 *   with `groups` (every group of the module), the Track buttons of the other
 *   sub-tabs are zones too, with `nav` = their group key (dashed, they lead there).
 * - `gestureIllustrationView({ cfg, spec, selected, onSelect(zone), label(zone), ariaLabel, labelOf(zone) }) → SVGElement`:
 *   `labelOf(zone) → { parts, text, title } | null`: content of the zone label;
 * - `labelLayout(content, max)`, `labelBox(place, layout)`, `LABEL`, `VIEW`: label geometry (tests);
 *   zones `g.gz[role=button]` (`gz-<cfg>-<slot>`), roving tabindex, arrows to
 *   the neighbouring zone in that direction, Enter / Space to select.
 * - `nextZoneSlot(zones, fromSlot, key)`: spatial arrow navigation (pure).
 * - `restoreGestureHover(root)`: hover / focus mark again after a render.
 * - `linkGestureHover(nodes)`: hover or focus on an element with
 *   `data-gslot` (table row, zone) marks every element of the same slot
 *   (`data-hot`).
 * - `ILLUSTRATION_LAYOUTS`: the drawn layouts.
 */

import { svg } from './dom.js';
import { DOT, STROKE, circle, path as p, rect } from './icons.js';
import { actionIconSpec } from './action-icons.js';
import { MODULE_TYPE } from '../model/module-settings.js';

export const ILLUSTRATION_LAYOUTS = Object.freeze(['surface-pad', 'surface-dial', 'track-axes', 'track-button', 'tune-dial']);

/** Drawing area: the module in the centre, the labels (legend) around it. */
export const VIEW = Object.freeze({ w: 420, h: 240, cx: 210, cy: 120 });
const fmt = (n) => String(Math.round(n * 100) / 100);

/** Straight arrow from (x1, y1) to (x2, y2), head at the end. */
function arrow(x1, y1, x2, y2, head = 6) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const h1 = [x2 - head * Math.cos(a - Math.PI / 5), y2 - head * Math.sin(a - Math.PI / 5)];
  const h2 = [x2 - head * Math.cos(a + Math.PI / 5), y2 - head * Math.sin(a + Math.PI / 5)];
  return p(`M${fmt(x1)} ${fmt(y1)}L${fmt(x2)} ${fmt(y2)}M${fmt(h1[0])} ${fmt(h1[1])}L${fmt(x2)} ${fmt(y2)}L${fmt(h2[0])} ${fmt(h2[1])}`);
}

/** Arc of radius `r` around (cx, cy) from angle `from` to `to` (degrees, 0 = right, clockwise), head at `to`. */
function arcArrow(cx, cy, r, from, to, head = 6) {
  const pt = (deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
  const [x1, y1] = pt(from);
  const [x2, y2] = pt(to);
  const sweep = to > from ? 1 : 0;
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  // Tangent at the end, in the direction of travel.
  const t = ((to * Math.PI) / 180) + (sweep ? Math.PI / 2 : -Math.PI / 2);
  const h1 = [x2 - head * Math.cos(t - Math.PI / 5), y2 - head * Math.sin(t - Math.PI / 5)];
  const h2 = [x2 - head * Math.cos(t + Math.PI / 5), y2 - head * Math.sin(t + Math.PI / 5)];
  return p(`M${fmt(x1)} ${fmt(y1)}A${r} ${r} 0 ${large} ${sweep} ${fmt(x2)} ${fmt(y2)}M${fmt(h1[0])} ${fmt(h1[1])}L${fmt(x2)} ${fmt(y2)}L${fmt(h2[0])} ${fmt(h2[1])}`);
}

/** Finger contact points (tap) around (cx, cy). */
function fingers(n, cx, cy) {
  const gap = 9;
  const x0 = cx - ((n - 1) * gap) / 2;
  return Array.from({ length: n }, (_, i) => circle(fmt(x0 + i * gap), cy, 3, DOT));
}



/** Zones of the « surface » layouts (Touch pad, Tune touch surface): centre (cx, cy). */
const SURFACE = {
  up: { shapes: (c) => [arrow(c.x, c.y - 22, c.x, c.y - 46)], hit: (c) => [c.x - 14, c.y - 50, 28, 28], anchor: (c) => [c.x, c.y - 34] },
  down: { shapes: (c) => [arrow(c.x, c.y + 16, c.x, c.y + 44)], hit: (c) => [c.x - 14, c.y + 14, 28, 36], anchor: (c) => [c.x, c.y + 30] },
  left: { shapes: (c) => [arrow(c.x - 26, c.y, c.x - 56, c.y)], hit: (c) => [c.x - 62, c.y - 14, 38, 28], anchor: (c) => [c.x - 41, c.y] },
  right: { shapes: (c) => [arrow(c.x + 26, c.y, c.x + 56, c.y)], hit: (c) => [c.x + 24, c.y - 14, 38, 28], anchor: (c) => [c.x + 41, c.y] },
  // Pinch (bottom left): two fingers moving towards each other, around (c.x − d, c.y + d);
  // spread (bottom right): moving apart, around (c.x + d, c.y + d). `c.arm`: arrow length.
  pinch: {
    shapes: (c) => [arrow(c.x - c.d - c.arm, c.y + c.d - c.arm, c.x - c.d - 3, c.y + c.d - 3, 5), arrow(c.x - c.d + c.arm, c.y + c.d + c.arm, c.x - c.d + 3, c.y + c.d + 3, 5)],
    hit: (c) => [c.x - c.d - c.arm, c.y + c.d - c.arm, 2 * c.arm, 2 * c.arm],
    anchor: (c) => [c.x - c.d, c.y + c.d],
  },
  spread: {
    shapes: (c) => [arrow(c.x + c.d - 3, c.y + c.d - 3, c.x + c.d - c.arm, c.y + c.d - c.arm, 5), arrow(c.x + c.d + 3, c.y + c.d + 3, c.x + c.d + c.arm, c.y + c.d + c.arm, 5)],
    hit: (c) => [c.x + c.d - c.arm, c.y + c.d - c.arm, 2 * c.arm, 2 * c.arm],
    anchor: (c) => [c.x + c.d, c.y + c.d],
  },
};

/** Zones of the Track axes layout: ball centre (cx, cy), radius r. */
const BALL = {
  up: { shapes: (c) => [arrow(c.x, c.y - c.r - 8, c.x, c.y - c.r - 32)], hit: (c) => [c.x - 12, c.y - c.r - 38, 24, 34], anchor: (c) => [c.x, c.y - c.r - 20] },
  down: { shapes: (c) => [arrow(c.x, c.y + c.r + 16, c.x, c.y + c.r + 40)], hit: (c) => [c.x - 14, c.y + c.r + 10, 28, 36], anchor: (c) => [c.x, c.y + c.r + 28] },
  left: { shapes: (c) => [arrow(c.x - c.r - 10, c.y, c.x - c.r - 38, c.y)], hit: (c) => [c.x - c.r - 44, c.y - 14, 38, 28], anchor: (c) => [c.x - c.r - 24, c.y] },
  right: { shapes: (c) => [arrow(c.x + c.r + 10, c.y, c.x + c.r + 38, c.y)], hit: (c) => [c.x + c.r + 6, c.y - 14, 38, 28], anchor: (c) => [c.x + c.r + 24, c.y] },
  cw: { shapes: (c) => [arcArrow(c.x, c.y, c.r + 14, -70, -25)], hit: (c) => [c.x + 14, c.y - 44, 30, 30], anchor: (c) => [c.x + 30, c.y - 32] },
  ccw: { shapes: (c) => [arcArrow(c.x, c.y, c.r + 14, -110, -155)], hit: (c) => [c.x - 44, c.y - 44, 30, 30], anchor: (c) => [c.x - 30, c.y - 32] },
};

/** Zones of the Tune dial layout: knob centre (cx, cy), radius r. */
const DIAL = {
  cw: { shapes: (c) => [arcArrow(c.x, c.y, c.r + 16, -35, 35)], hit: (c) => [c.x + c.r + 2, c.y - 40, 34, 80], anchor: (c) => [c.x + c.r + 16, c.y] },
  ccw: { shapes: (c) => [arcArrow(c.x, c.y, c.r + 16, 215, 145)], hit: (c) => [c.x - c.r - 36, c.y - 40, 34, 80], anchor: (c) => [c.x - c.r - 16, c.y] },
};

/** Direction of each half, in the half order of the model (`module-settings.js`). */
const HALF_DIRECTIONS = {
  vertical: ['up', 'down'],
  horizontal: ['left', 'right'],
  'pinch&spread': ['pinch', 'spread'],
  rotate: ['cw', 'ccw'],
  tap: ['tap'],
  hold: [],
};

const kindOf = (gestureKey) => gestureKey.split(':')[0];
const fingerCount = (groupKey) => Number(/^(\d)_finger/.exec(groupKey)?.[1] ?? 0);

function layoutOf(typeByte, groupKey) {
  if (typeByte === MODULE_TYPE.TOUCH) return 'surface-pad';
  if (typeByte === MODULE_TYPE.TRACK) return groupKey === 'axes' ? 'track-axes' : 'track-button';
  if (typeByte === MODULE_TYPE.TUNE) return groupKey === 'dial' ? 'tune-dial' : 'surface-dial';
  return null;
}

/**
 * Track buttons: four arc segments of the ring around the ball, grouped on
 * the right and the bottom of the ring (about 1 o'clock to 7 o'clock; top and
 * left are smooth), after a photo of the module. Angles in degrees, 0 = right,
 * clockwise (SVG), small gaps between segments.
 *
 * PROVISIONAL: the physical numbering of the buttons is unknown. Until it is
 * confirmed, numbered clockwise from the top right: 1 = top right, 2 = right,
 * 3 = bottom right, 4 = bottom left. Change only this table.
 */
export const TRACK_BUTTON_ARCS = Object.freeze({ 1: [-58, -17], 2: [-13, 28], 3: [32, 73], 4: [77, 118] });
/** Track housing and ring radii (ball radius: 30). */
const TRACK_RING = { inner: 38, outer: 60 };

/** Annular sector (ring segment) between angles a0 and a1, and its hit box (≥ 24 units, 3 of margin). */
function ringSegment(cx, cy, [a0, a1], extra = {}) {
  const { inner, outer } = TRACK_RING;
  const pt = (r, deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
  const [o0, o1, i1, i0] = [pt(outer, a0), pt(outer, a1), pt(inner, a1), pt(inner, a0)];
  const d = `M${fmt(o0[0])} ${fmt(o0[1])}A${outer} ${outer} 0 0 1 ${fmt(o1[0])} ${fmt(o1[1])}L${fmt(i1[0])} ${fmt(i1[1])}A${inner} ${inner} 0 0 0 ${fmt(i0[0])} ${fmt(i0[1])}Z`;
  const samples = [];
  for (let k = 0; k <= 8; k++) {
    const deg = a0 + ((a1 - a0) * k) / 8;
    samples.push(pt(outer, deg), pt(inner, deg));
  }
  const xs = samples.map(([x]) => x);
  const ys = samples.map(([, y]) => y);
  const [x0, y0] = [Math.min(...xs) - 3, Math.min(...ys) - 3];
  const hit = [Math.round(x0), Math.round(y0), Math.round(Math.max(...xs) + 3 - x0), Math.round(Math.max(...ys) + 3 - y0)];
  const round = (v) => Math.round(v * 10) / 10;
  // The label leader ends on the outer edge of the segment, in its middle.
  const anchor = pt(outer, (a0 + a1) / 2).map(round);
  // « Modified » marker on the segment itself, near the end of its arc.
  const mark = pt((inner + outer) / 2, a1 - 5).map(round);
  return { shape: p(d, extra), hit, anchor, mark, hitPath: d, sector: { cx, cy, inner, outer, a0, a1 } };
}

/** Drawing box of each layout `[left, top, right, bottom]`: the labels go outside it. */
const EXTENTS = {
  'surface-pad': (c) => [c.x - 82, c.y - 66, c.x + 82, c.y + 72],
  'surface-dial': (c) => [c.x - 74, c.y - 74, c.x + 74, c.y + 74],
  'track-axes': (c) => [c.x - c.r - 44, c.y - c.r - 38, c.x + c.r + 44, c.y + c.r + 46],
  'track-button': (c) => [c.x - 72, c.y - 72, c.x + 72, c.y + 78],
  'tune-dial': (c) => [c.x - c.r - 36, c.y - c.r - 8, c.x + c.r + 36, c.y + c.r + 8],
};

/** Side and vertical offset of each label (legend): outside the drawing, one per place. */
const LABEL_SIDES = {
  up: ['top', 0],
  down: ['bottom', 0],
  left: ['left', 0],
  right: ['right', 0],
  tap: ['left', -46],
  pinch: ['left', 46],
  spread: ['right', 46],
  cw: ['right', -46],
  ccw: ['left', -46],
};
/** Track buttons (provisional numbering, `TRACK_BUTTON_ARCS`): labels on the right, button 4 bottom left. */
const BUTTON_LABEL_SIDES = { 1: ['right', -52], 2: ['right', 0], 3: ['right', 52], 4: ['left', 52] };

/**
 * Place of a zone label: `{ side, x, y, max }`. Left: (x, y) = middle of its
 * right edge; right: middle of its left edge; top: middle of its bottom edge;
 * bottom: middle of its top edge. `max`: available width.
 */
function labelPlace(layout, direction, c, button) {
  let [side, dy] = layout === 'track-button' ? BUTTON_LABEL_SIDES[button] ?? ['right', 0] : LABEL_SIDES[direction] ?? ['right', 0];
  if (layout === 'tune-dial') dy = 0;
  const [l, t, r, b] = EXTENTS[layout](c);
  const gap = 10;
  const centred = 2 * Math.min(c.x - (l - gap), r + gap - c.x) - 8;
  switch (side) {
    case 'left':
      return { side, x: l - gap, y: c.y + dy, max: l - gap - 4 };
    case 'right':
      return { side, x: r + gap, y: c.y + dy, max: VIEW.w - r - gap - 4 };
    case 'top':
      return { side, x: c.x, y: t - 6, max: centred };
    default:
      return { side, x: c.x, y: b + 6, max: centred };
  }
}

/** Label metrics (view units): icon size, « + » width, padding, row heights, character widths. */
export const LABEL = Object.freeze({ icon: 13, plus: 8, pad: 4, row1: 15, row2: 12, char: 5.6, keyChar: 6 });

/**
 * Layout of a label: `content = { parts, text }` (`parts` as `comboView`:
 * modifier icons + key icon or text; `text`: short label). Returns
 * `{ items, comboWidth, text, w, h }`: `items` of the first row
 * (`{ type: 'icon'|'plus'|'key', x, id?, text? }`), `text` cut with « … » only
 * when it does not fit in `max` (the full label stays in the tooltip).
 */
export function labelLayout(content, max = 200) {
  const items = [];
  let x = 0;
  (content?.parts ?? []).forEach((part, i) => {
    if (i) {
      items.push({ type: 'plus', x });
      x += LABEL.plus;
    }
    if (part.icon) {
      items.push({ type: 'icon', id: part.icon, x });
      x += LABEL.icon;
    } else {
      items.push({ type: 'key', text: String(part.text), x });
      x += [...String(part.text)].length * LABEL.keyChar;
    }
  });
  const room = Math.max(4 * LABEL.char, max - 2 * LABEL.pad);
  // Rendering wider than the room (many modifiers, long key text): no icon row, the text names the combination.
  if (x > room) {
    items.length = 0;
    x = 0;
  }
  let text = String(content?.text ?? '');
  if ([...text].length * LABEL.char > room) text = `${[...text].slice(0, Math.max(1, Math.floor(room / LABEL.char) - 1)).join('')}…`;
  const w = Math.max(x, [...text].length * LABEL.char) + 2 * LABEL.pad;
  const h = (items.length ? LABEL.row1 : 0) + (text ? LABEL.row2 : 0) + 2 * LABEL.pad;
  return { items, comboWidth: x, text, w, h };
}

/** Box `[x, y, w, h]` of a label laid out (`labelLayout`) at `place` (`zone.label`). */
export function labelBox(place, layout) {
  const { w, h } = layout;
  switch (place.side) {
    case 'left':
      return [place.x - w, place.y - h / 2, w, h];
    case 'right':
      return [place.x, place.y - h / 2, w, h];
    case 'top':
      return [place.x - w / 2, place.y - h, w, h];
    default:
      return [place.x - w / 2, place.y, w, h];
  }
}

/** Pure description of the illustration of a gestures group (null if the module has none). */
export function gestureIllustrationSpec({ typeByte, group, groups = null }) {
  const layout = layoutOf(typeByte, group?.key ?? '');
  if (!layout) return null;
  const c = { x: VIEW.cx, y: VIEW.cy, r: 30, d: 42, arm: 16 };
  const base = [];
  let table = SURFACE;
  const tapAt = { x: c.x, y: c.y };
  switch (layout) {
    case 'surface-pad':
      base.push(rect(c.x - 82, c.y - 66, 164, 138, 16));
      break;
    case 'surface-dial':
      // Pinch and spread stay inside the round surface.
      c.d = 28;
      c.arm = 12;
      base.push(circle(c.x, c.y, 68), circle(c.x, c.y, 72, { 'stroke-dasharray': '1 6', 'stroke-width': '2.5' }));
      break;
    case 'track-axes':
      table = BALL;
      base.push(circle(c.x, c.y, c.r), p(`M${c.x - c.r - 6} ${c.y + 6}a${c.r + 6} ${c.r + 6} 0 0 0 ${2 * c.r + 12} 0`), circle(c.x - 10, c.y - 10, 4, DOT));
      break;
    case 'track-button':
      // Rounded, almost round housing, slightly drop-shaped towards the bottom; the ball in the centre.
      table = {};
      base.push(
        p(`M${c.x} ${c.y - 70}C${c.x + 42} ${c.y - 70} ${c.x + 70} ${c.y - 40} ${c.x + 70} ${c.y}C${c.x + 70} ${c.y + 44} ${c.x + 38} ${c.y + 74} ${c.x} ${c.y + 76}C${c.x - 40} ${c.y + 74} ${c.x - 70} ${c.y + 44} ${c.x - 70} ${c.y}C${c.x - 70} ${c.y - 40} ${c.x - 42} ${c.y - 70} ${c.x} ${c.y - 70}Z`),
        circle(c.x, c.y, c.r),
        circle(c.x - 10, c.y - 11, 4, DOT),
      );
      break;
    case 'tune-dial':
      c.r = 46;
      table = DIAL;
      base.push(circle(c.x, c.y, c.r), circle(c.x, c.y, c.r - 10), p(`M${c.x} ${c.y - c.r + 4}v8`));
      break;
    default:
      break;
  }
  const button = layout === 'track-button' ? Number(/^button_(\d)$/.exec(group.key)?.[1] ?? 0) : 0;
  const zones = [];
  // Track buttons: the other buttons, dashed; with `groups`, each one leads to its sub-tab (its tap).
  const navZones = [];
  if (layout === 'track-button') {
    for (const [n, arc] of Object.entries(TRACK_BUTTON_ARCS)) {
      if (Number(n) === button) continue;
      const seg = ringSegment(c.x, c.y, arc, { 'stroke-dasharray': '3 4' });
      const other = groups?.find((g) => g.key === `button_${n}`);
      const tap = other?.gestures.find((g) => kindOf(g.key) === 'tap');
      const half = tap?.halves[0];
      if (!half) {
        base.push(seg.shape);
        continue;
      }
      navZones.push({
        slot: half.slot,
        gestureKey: tap.key,
        kind: 'tap',
        direction: 'tap',
        nav: other.key,
        shapes: [seg.shape],
        hit: seg.hit,
        hitPath: seg.hitPath,
        sector: seg.sector,
        mark: seg.mark,
        anchor: seg.anchor,
        label: labelPlace(layout, 'tap', c, Number(n)),
        locked: Boolean(tap.readonly || half.readonly),
        modified: Boolean(half.modified),
      });
    }
  }
  for (const g of group.gestures) {
    const kind = kindOf(g.key);
    const directions = HALF_DIRECTIONS[kind] ?? [];
    g.halves.forEach((half, i) => {
      const direction = directions[i];
      if (!direction) return;
      let shapes;
      let hit;
      let anchor;
      let hitPath = null;
      let sector = null;
      let mark = null;
      if (direction === 'tap' && layout === 'track-button') {
        const arc = TRACK_BUTTON_ARCS[button];
        if (!arc) return;
        const seg = ringSegment(c.x, c.y, arc);
        shapes = [seg.shape];
        hit = seg.hit;
        hitPath = seg.hitPath;
        sector = seg.sector;
        mark = seg.mark;
        anchor = seg.anchor;
      } else if (direction === 'tap') {
        shapes = fingers(Math.max(1, fingerCount(group.key)), tapAt.x, tapAt.y);
        hit = [tapAt.x - 22, tapAt.y - 15, 44, 28];
        anchor = [tapAt.x - 16, tapAt.y];
      } else {
        const def = table[direction];
        if (!def) return;
        shapes = def.shapes(c);
        hit = def.hit(c);
        anchor = def.anchor(c);
      }
      zones.push({
        slot: half.slot,
        gestureKey: g.key,
        kind,
        direction,
        shapes,
        hit,
        ...(hitPath ? { hitPath, sector } : {}),
        mark: mark ?? [hit[0] + hit[2] - 3, hit[1] + 3],
        anchor,
        label: labelPlace(layout, direction, c, button),
        locked: Boolean(g.readonly || half.readonly),
        modified: Boolean(half.modified),
      });
    });
  }
  // Segments of the other buttons: after the current one, in the order of the buttons.
  zones.push(...navZones);
  // View box cut to the drawing and its legend (top and bottom labels): no empty band.
  const extent = EXTENTS[layout](c);
  const top = Math.max(0, extent[1] - 48);
  const bottom = Math.min(VIEW.h, extent[3] + 48);
  return { viewBox: `0 ${top} ${VIEW.w} ${bottom - top}`, box: [0, top, VIEW.w, bottom - top], layout, base, zones, extent };
}

const shapeNodes = (shapes) => shapes.map(([tag, a]) => svg(tag, a));

const centreOf = (z) => [z.hit[0] + z.hit[2] / 2, z.hit[1] + z.hit[3] / 2];

/**
 * Zone reached from zone `fromSlot` by a key, from the zone centres: an arrow
 * goes to the nearest zone in that direction (distance along the arrow, plus
 * twice the side offset), none if there is none; Home and End go to the first
 * and last zone. Returns a slot, or null.
 */
export function nextZoneSlot(zones, fromSlot, key) {
  if (!zones.length) return null;
  if (key === 'Home') return zones[0].slot;
  if (key === 'End') return zones[zones.length - 1].slot;
  const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[key];
  const from = zones.find((z) => z.slot === fromSlot);
  if (!dir || !from) return null;
  const [fx, fy] = centreOf(from);
  let best = null;
  for (const z of zones) {
    if (z === from) continue;
    const [x, y] = centreOf(z);
    const along = (x - fx) * dir[0] + (y - fy) * dir[1];
    const side = Math.abs((x - fx) * dir[1] - (y - fy) * dir[0]);
    if (along <= 0 || side > along * 2) continue;
    const score = along + 2 * side;
    if (!best || score < best.score) best = { slot: z.slot, score };
  }
  return best?.slot ?? null;
}

/** Keyboard on the zones (roving tabindex): spatial arrows, Home, End; Enter / Space select. */
function onZonesKeydown(e, spec, onSelect) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = e.target?.closest?.('.gz');
  if (!from) return;
  const slot = Number(from.getAttribute('data-gslot'));
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const zone = spec.zones.find((z) => z.slot === slot);
    if (zone) onSelect(zone);
    return;
  }
  if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const next = nextZoneSlot(spec.zones, slot, e.key);
  if (next === null) return;
  const zones = [...e.currentTarget.querySelectorAll('.gz')];
  const target = zones.find((z) => z.getAttribute('data-gslot') === String(next));
  for (const z of zones) z.setAttribute('tabindex', z === target ? '0' : '-1');
  target?.focus?.();
}

/**
 * After a render, marks again the zone and row under the pointer or holding
 * the focus (`data-hot`): the hover link survives the redraw.
 */
export function restoreGestureHover(root) {
  const nodes = [...root.querySelectorAll('[data-gslot]')];
  const active = root.ownerDocument?.activeElement ?? null;
  const hot = nodes.find((n) => n.matches?.(':hover')) ?? nodes.find((n) => active && n.contains?.(active));
  if (!hot) return;
  const slot = hot.getAttribute('data-gslot');
  for (const n of nodes) if (n.getAttribute('data-gslot') === slot) n.setAttribute('data-hot', 'true');
}

/** Clickable SVG illustration (see the module comment). */
export function gestureIllustrationView({ cfg, spec, selected = null, onSelect, label, ariaLabel, labelOf = () => null }) {
  const tabStop = spec.zones.find((z) => z.slot === selected && !z.nav) ?? spec.zones[0];
  const zones = spec.zones.map((z) => {
    const [x, y, w, hh] = z.hit;
    const isSelected = !z.nav && z.slot === selected;
    const g = svg(
      'g',
      {
        class: `gz gz-${z.direction}${z.nav ? ' nav' : ''}${z.locked ? ' locked' : ''}${isSelected ? ' selected' : ''}`,
        id: `gz-${cfg}-${z.slot}`,
        role: 'button',
        tabindex: z === tabStop ? '0' : '-1',
        // A « go to this button » zone is not a toggle: no aria-pressed.
        'aria-pressed': z.nav ? null : String(isSelected),
        'aria-label': label(z),
        'data-gslot': String(z.slot),
      },
      svg('title', {}, label(z)),
      // Click target: the segment itself for a Track button (adjacent segments), else a rectangle.
      z.hitPath
        ? svg('path', { class: 'gz-hit', d: z.hitPath, fill: 'currentColor', 'fill-opacity': '0', stroke: 'none' })
        : svg('rect', { class: 'gz-hit', x, y, width: w, height: hh, rx: 6, fill: 'currentColor', 'fill-opacity': '0', stroke: 'none' }),
      shapeNodes(z.shapes),
      labelView(z, labelOf(z)),
      z.modified ? svg('circle', { class: 'gz-mod', cx: z.mark[0], cy: z.mark[1], r: 3.5, stroke: 'none' }) : null,
    );
    g.addEventListener('click', () => onSelect(z));
    return g;
  });
  const root = svg(
    'svg',
    { class: `gesture-art-svg layout-${spec.layout}`, viewBox: spec.viewBox, role: 'group', 'aria-label': ariaLabel, ...STROKE, focusable: 'false' },
    svg('g', { class: 'gesture-art-base', 'aria-hidden': 'true' }, shapeNodes(spec.base)),
    zones,
  );
  root.addEventListener('keydown', (e) => onZonesKeydown(e, spec, onSelect));
  return root;
}

/**
 * Label of a zone (legend outside the drawing, decorative: the zone name
 * carries the action): the combination rendering (modifier icons + key icon or
 * text, a shortcut's icon, mouse, no action…) on the first row, the short text
 * on the second, and a thin leader to the zone. Part of the zone: a click
 * selects the gesture. `content = { parts, text, title }` (`title`: tooltip,
 * full label; with the bytes in debug mode, where the labels keep their icons).
 */
function labelView(zone, content) {
  if (!zone.label || !content) return null;
  const lay = labelLayout(content, zone.label.max);
  const [x, y, w, h] = labelBox(zone.label, lay);
  const edge = { left: [x + w, y + h / 2], right: [x, y + h / 2], top: [x + w / 2, y + h], bottom: [x + w / 2, y] }[zone.label.side];
  const ox = x + (w - lay.comboWidth) / 2;
  const oy = y + LABEL.pad;
  const row = lay.items.map((it) => {
    if (it.type === 'icon') {
      const spec = actionIconSpec(it.id);
      return spec ? svg('svg', { x: fmt(ox + it.x), y: fmt(oy + 1), width: LABEL.icon, height: LABEL.icon, viewBox: '0 0 24 24', 'stroke-width': '2', 'data-icon': it.id }, shapeNodes(spec.shapes)) : null;
    }
    if (it.type === 'plus') return svg('text', { class: 'gz-label-plus', x: fmt(ox + it.x + LABEL.plus / 2), y: fmt(oy + 11), 'text-anchor': 'middle', stroke: 'none' }, '+');
    return svg('text', { class: 'gz-label-key', x: fmt(ox + it.x), y: fmt(oy + 11), stroke: 'none' }, it.text);
  });
  return svg(
    'g',
    { class: 'gz-label', 'aria-hidden': 'true' },
    content.title ? svg('title', {}, content.title) : null,
    svg('path', { class: 'gz-leader', d: `M${fmt(edge[0])} ${fmt(edge[1])}L${fmt(zone.anchor[0])} ${fmt(zone.anchor[1])}`, fill: 'none' }),
    svg('rect', { class: 'gz-label-bg', x: fmt(x), y: fmt(y), width: fmt(w), height: fmt(h), rx: 5 }),
    row,
    lay.text ? svg('text', { class: 'gz-label-text', x: fmt(x + w / 2), y: fmt(y + h - LABEL.pad - 2), 'text-anchor': 'middle', stroke: 'none' }, lay.text) : null,
  );
}

/**
 * Hover / focus link between the elements carrying the same `data-gslot`
 * (table rows and illustration zones): the counterpart gets `data-hot`.
 */
export function linkGestureHover(nodes) {
  const bySlot = new Map();
  for (const n of nodes) {
    const slot = n.getAttribute('data-gslot');
    if (slot === null) continue;
    if (!bySlot.has(slot)) bySlot.set(slot, []);
    bySlot.get(slot).push(n);
  }
  for (const list of bySlot.values()) {
    const on = () => {
      for (const n of list) n.setAttribute('data-hot', 'true');
    };
    const off = () => {
      for (const n of list) n.removeAttribute('data-hot');
    };
    for (const n of list) {
      n.addEventListener('mouseenter', on);
      n.addEventListener('mouseleave', off);
      n.addEventListener('focusin', on);
      n.addEventListener('focusout', off);
    }
  }
}
