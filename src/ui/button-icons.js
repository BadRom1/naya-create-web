/**
 * @module ui/button-icons
 *
 * Icons of the text buttons (top bar, drawer, dialog, Backup, layer tabs,
 * LED tab, gestures, log) and of the layer LED effects (Solid, Breathe,
 * Spectrum, Swirl), **drawn for this project** (GPL-3.0-or-later): no path
 * is taken from an icon library or from NayaFlow.
 *
 * Same style as `action-icons.js`: 24×24 grid, `currentColor` stroke of 1.75,
 * round caps and joins, shapes and root built with the shared helpers of
 * `icons.js` (`path`, `rect`, `circle`, `strokeIconSpec`, `iconSvg`). Always
 * decorative (`aria-hidden`): the button label stays displayed right of the
 * icon and carries the accessible name.
 *
 * Some icons come from the action set (`revert`, `layers`, `copy`, `clear`):
 * an id unknown here is looked up in `ACTION_ICON_SHAPES`.
 *
 * Public API:
 * - `BUTTON_ICON_SHAPES`: id → shapes `[tag, attributes]`; `BUTTON_ICON_IDS`;
 * - `EFFECT_ICONS`: layer effect value → icon id;
 * - `buttonIconSpec(id, { className? }) → { attrs, shapes } | null` (pure, testable);
 * - `buttonIcon(id, { className? }) → SVGElement | null`;
 * - `withIcon(id, label) → [SVGElement, HTMLSpanElement]`: content of a
 *   `class="with-icon"` button (the icon, then the label in a `<span class="btn-label">`);
 * - `setIconLabel(button, id, label) → boolean`: replaces icon and label only
 *   if they change (true if the content was replaced);
 * - `decorateButtonIcons(root)`: prepends the icon to each
 *   `[data-button-icon]` element of the static HTML (only once: idempotent).
 */

import { h, replace } from './dom.js';
import { DOT, circle, iconSvg, path as p, rect, strokeIconSpec } from './icons.js';
import { ACTION_ICON_SHAPES } from './action-icons.js';

// USB plug: two pins, body rounded at the bottom, cable.
const PLUG = [p('M9 3.5v4M15 3.5v4'), p('M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0Z'), p('M12 16.5v4')];
// Tray (export / import): open at the top.
const TRAY = p('M4 14.5v4A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-4');
// Keyboard seen from the front, at the bottom of the icon (write, simulate).
const keyboardLow = (extra = {}) => [rect(3, 14, 18, 7, 1.5, extra), p('M7 17.5h10')];
// Filled drop (applied color): tip at (cx, top), radius r.
const drop = (cx, top, r) => {
  const n = (k) => +(r * k).toFixed(2);
  return p(`M${cx} ${top}c${n(-0.65)} ${n(0.85)} ${n(-1)} ${n(1.35)} ${n(-1)} ${n(1.75)}a${r} ${r} 0 0 0 ${n(2)} 0c0 ${n(-0.4)} ${n(-0.35)} ${n(-0.9)} ${n(-1)} ${n(-1.75)}Z`, DOT);
};
// Half-tone sector of the color wheel.
const SECTOR = Object.freeze({ fill: 'currentColor', 'fill-opacity': '0.4', stroke: 'none' });

export const BUTTON_ICON_SHAPES = Object.freeze({
  // Top bar
  connect: PLUG,
  // Crossed-out plug: unplugged.
  disconnect: [...PLUG, p('M4 4l16 16')],
  // Demo mode: play triangle in a circle.
  demo: [circle(12, 12, 8.5), p('M10.25 8.75v6.5L15.5 12Z')],
  // Re-read the keyboard: circular arrow around a small keyboard (≠ « Revert », arrow only).
  reread: [p('M20.5 12A8.5 8.5 0 1 1 18 6'), p('M18.4 2.6v3.8h-3.8'), rect(7.5, 9.5, 9, 5.5, 1), p('M10 12.25h4')],
  // Undo / Redo (edit history): hooked arrow turning back to the left, and its mirror image.
  // Open hook with a straight arrow, unlike the closed circle of « Revert » (value read from the keyboard).
  undo: [p('M8.5 13.5 4 9l4.5-4.5'), p('M4.5 9H14a5.5 5.5 0 0 1 0 11h-3.5')],
  redo: [p('M15.5 13.5 20 9l-4.5-4.5'), p('M19.5 9H10a5.5 5.5 0 0 0 0 11h3.5')],
  // Changes: bulleted list.
  changes: [circle(5.5, 7, 1.1, DOT), circle(5.5, 12, 1.1, DOT), circle(5.5, 17, 1.1, DOT), p('M9.5 7h9.5M9.5 12h9.5M9.5 17h6')],
  // Write to the keyboard: arrow into a keyboard.
  write: [p('M12 3v8M8.5 7.5 12 11l3.5-3.5'), ...keyboardLow()],
  // Simulate: an eye (look only, nothing is sent) above a dashed keyboard.
  simulate: [
    p('M4.5 7.5C6.6 4.8 9.1 3.5 12 3.5s5.4 1.3 7.5 4c-2.1 2.7-4.6 4-7.5 4s-5.4-1.3-7.5-4Z'),
    circle(12, 7.5, 1.75, DOT),
    ...keyboardLow({ 'stroke-dasharray': '2.5 2.5' }),
  ],
  // Close / Cancel: a cross (same path as « clear »).
  close: ACTION_ICON_SHAPES.clear,
  // Backup: arrow going down into the tray (export), coming out of it (import).
  export: [TRAY, p('M12 3.5v11M7.5 10 12 14.5 16.5 10')],
  import: [TRAY, p('M12 15V4M7.5 8.5 12 4l4.5 4.5')],
  // Find a key: key (open corner) and magnifier.
  'find-key': [p('M11.5 15H4.5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4'), p('M6 8h4.5'), circle(16.5, 15.5, 3.75), p('M19.2 18.2l2.3 2.3')],
  // LED tab: one layer sheet under a large filled drop (apply to the layer).
  'apply-layer': [drop(12, 1.5, 4), p('M12 13 3 17.25 12 21.5l9-4.25Z')],
  // Three well-spaced layer sheets under the same drop (all layers).
  'apply-all-layers': [drop(12, 0.75, 2.6), p('M12 8 3.5 11.75 12 15.5l8.5-3.75Z'), p('M3.5 15.25 12 19l8.5-3.75'), p('M3.5 18.75 12 22.5l8.5-3.75')],
  // Revert all (layer): the « Revert » arrow, large, around a layer sheet.
  'revert-layer': [...ACTION_ICON_SHAPES.revert, p('M12 8.75 7.75 11.25 12 13.75l4.25-2.5Z'), p('M7.75 14.25 12 16.75l4.25-2.5')],
  // Switch an LED off: light bulb (glass, screw base) crossed out by a slash.
  'led-off': [
    p('M9.5 15.5V14c0-1.5-3.5-3-3.5-6.5a6 6 0 0 1 12 0c0 3.5-3.5 5-3.5 6.5v1.5Z'),
    p('M9.75 18.25h4.5M10.75 21h2.5'),
    p('M3.5 3.5l17 17'),
  ],
  // Gestures: edit (pencil), erase (bin); form: apply (check mark).
  edit: [p('M4.5 19.5l1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5Z'), p('M14 7l3 3')],
  erase: [p('M4.5 6.5h15'), p('M9.5 6.5v-2h5v2'), p('M6.5 6.5l1 12.6A1.5 1.5 0 0 0 9 20.5h6a1.5 1.5 0 0 0 1.5-1.4l1-12.6'), p('M10 10.5v6M14 10.5v6')],
  apply: [p('M5 12.5l4.5 4.5L19 7.5')],
  // Layer LED effects (radio group of `effect-picker.js`).
  // Solid: uniform filled disc.
  solid: [circle(12, 12, 8.25, { fill: 'currentColor' })],
  // Breathe: wave going up and down.
  breathe: [p('M2.5 12c2.4 0 2.4-6.5 4.75-6.5S9.65 18.5 12 18.5s2.4-13 4.75-13S19.1 12 21.5 12')],
  // Spectrum: line-drawn color wheel (hub, six spokes, every other sector half-toned).
  spectrum: [
    p('M12 3.75A8.25 8.25 0 0 1 19.14 7.88L14.6 10.5A3 3 0 0 0 12 9Z', SECTOR),
    p('M19.14 16.13A8.25 8.25 0 0 1 12 20.25V15a3 3 0 0 0 2.6-1.5Z', SECTOR),
    p('M4.86 16.13A8.25 8.25 0 0 1 4.86 7.88L9.4 10.5a3 3 0 0 0 0 3Z', SECTOR),
    circle(12, 12, 8.25),
    circle(12, 12, 3),
    p('M12 3.75V9M12 15v5.25M19.14 7.88 14.6 10.5M9.4 13.5l-4.54 2.63M19.14 16.13 14.6 13.5M9.4 10.5 4.86 7.88'),
  ],
  // Swirl: spiral (half-circles of increasing radius).
  swirl: [p('M10.5 12.75a1.5 1.5 0 0 1 3 0a3 3 0 0 1-6 0a4.5 4.5 0 0 1 9 0a6 6 0 0 1-12 0a7.5 7.5 0 0 1 15 0')],
});

export const BUTTON_ICON_IDS = Object.freeze(Object.keys(BUTTON_ICON_SHAPES));

/** Layer effect value (`LAYER_EFFECTS`) → icon id. */
export const EFFECT_ICONS = Object.freeze({ 0: 'solid', 1: 'breathe', 2: 'spectrum', 3: 'swirl' });

const shapesOf = (id) =>
  Object.hasOwn(BUTTON_ICON_SHAPES, id) ? BUTTON_ICON_SHAPES[id] : Object.hasOwn(ACTION_ICON_SHAPES, id) ? ACTION_ICON_SHAPES[id] : null;

/** Pure SVG description; null if the id is neither a button icon nor an action icon. */
export function buttonIconSpec(id, { className = 'action-icon button-icon' } = {}) {
  const shapes = shapesOf(id);
  return shapes ? strokeIconSpec(id, shapes, className) : null;
}

export function buttonIcon(id, options = {}) {
  const spec = buttonIconSpec(id, options);
  return spec ? iconSvg(spec.attrs, spec.shapes) : null;
}

export function withIcon(id, label) {
  return [buttonIcon(id), h('span', { class: 'btn-label' }, label)];
}

/** For a `with-icon` button whose text changes (e.g. write / simulate). */
export function setIconLabel(button, id, label) {
  const same = button.querySelector('svg')?.getAttribute('data-icon') === id && button.querySelector('.btn-label')?.textContent === label;
  if (!same) replace(button, withIcon(id, label));
  return !same;
}

export function decorateButtonIcons(root = document) {
  for (const el of root.querySelectorAll('[data-button-icon]')) {
    if (el.querySelector('svg.button-icon')) continue;
    const icon = buttonIcon(el.dataset.buttonIcon);
    if (icon) el.prepend(icon);
  }
}
