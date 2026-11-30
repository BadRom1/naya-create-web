/**
 * @module ui/icons
 *
 * Icons of the modules screen. The colour follows the text (`currentColor`).
 *
 * - touch (touchpad and its contact point), track (trackball in its socket),
 *   tune (dial with its notch and detents) and reset: **drawn for this
 *   project** (GPL-3.0-or-later), stroke style below. `reset` restores the
 *   value read from the keyboard: same meaning as the `revert` action icon,
 *   so both use `REVERT_SHAPES`.
 * - speed, trending_up, trending_flat, rotate_right, fitness_center,
 *   vibration: path data from Material Icons ("outlined" style) by Google,
 *   Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0); see
 *   THIRD_PARTY_NOTICES.md. Filled with `currentColor`.
 *
 * Public API: `icon(name, { label?, className? }) → SVGElement | null`
 * (decorative, `aria-hidden`, unless `label` is given); `iconSpec(name,
 * { label?, className? }) → { attrs, shapes } | null`, its pure description;
 * `ICON_IDS`; `iconRootAttrs` and `iconSvg`, builder shared with the action
 * icons (`action-icons.js`).
 *
 * Stroke icons drawn for the project (actions, buttons, effects, theme):
 * - `STROKE`: root attributes (1.75 `currentColor` stroke, round caps and
 *   joins, no fill); `DOT`: small filled detail;
 * - `path(d, extra?)`, `rect(x, y, w, h, rx, extra?)`, `circle(cx, cy, r, extra?)`:
 *   `[tag, attributes]` shapes;
 * - `strokeIconSpec(id, shapes, className) → { attrs, shapes }`: pure SVG
 *   description (decorative 24×24 root, `data-icon`, `STROKE`).
 */

import { svg } from './dom.js';

const MATERIAL_PATHS = {
  speed: [
    { d: 'M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44z' },
    { d: 'M10.59 15.41a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z' },
  ],
  trending_up: [{ d: 'M16 6l2.29 2.29-4.88 4.88-4-4L2 16.59 3.41 18l6-6 4 4 6.3-6.29L22 12V6h-6z' }],
  trending_flat: [{ d: 'M22 12l-4-4v3H3v2h15v3l4-4z' }],
  rotate_right: [
    {
      d: 'M15.55 5.55L11 1v3.07C7.06 4.56 4 7.92 4 12s3.05 7.44 7 7.93v-2.02c-2.84-.48-5-2.94-5-5.91s2.16-5.43 5-5.91V10l4.55-4.45zM19.93 11c-.17-1.39-.72-2.73-1.62-3.89l-1.42 1.42c.54.75.88 1.6 1.02 2.47h2.02zM13 17.9v2.02c1.39-.17 2.74-.71 3.9-1.61l-1.44-1.44c-.75.54-1.59.89-2.46 1.03zm3.89-2.42l1.42 1.41c.9-1.16 1.45-2.5 1.62-3.89h-2.02c-.14.87-.48 1.72-1.02 2.48z',
    },
  ],
  fitness_center: [
    {
      d: 'M20.57 14.86L22 13.43 20.57 12 17 15.57 8.43 7 12 3.43 10.57 2 9.14 3.43 7.71 2 5.57 4.14 4.14 2.71 2.71 4.14l1.43 1.43L2 7.71l1.43 1.43L2 10.57 3.43 12 7 8.43 15.57 17 12 20.57 13.43 22l1.43-1.43L16.29 22l2.14-2.14 1.43 1.43 1.43-1.43-1.43-1.43L22 16.29l-1.43-1.43z',
    },
  ],
  vibration: [
    {
      d: 'M0 15h2V9H0v6zm3 2h2V7H3v10zm19-8v6h2V9h-2zm-3 8h2V7h-2v10zM16.5 3h-9C6.67 3 6 3.67 6 4.5v15c0 .83.67 1.5 1.5 1.5h9c.83 0 1.5-.67 1.5-1.5v-15c0-.83-.67-1.5-1.5-1.5zM16 19H8V5h8v14z',
    },
  ],
};

/**
 * Root attributes of a 24×24 icon: decorative (`aria-hidden`), or a named
 * image when `label` is given. Shared with `action-icons.js`.
 */
export function iconRootAttrs({ className = 'icon', label = null } = {}) {
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' };
  return { class: className, viewBox: '0 0 24 24', width: '24', height: '24', focusable: 'false', ...a11y };
}

/** Builds an icon's SVG: `shapes` = `[[tag, attributes], …]`. Shared with `action-icons.js`. */
export function iconSvg(attrs, shapes) {
  return svg('svg', attrs, shapes.map(([tag, a]) => svg(tag, a)));
}

export const STROKE = Object.freeze({
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.75',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
});

/** Small filled detail (dot, keyhole, drop). */
export const DOT = Object.freeze({ fill: 'currentColor', stroke: 'none' });

export const path = (d, extra = {}) => ['path', { d, ...extra }];
export const rect = (x, y, width, height, rx, extra = {}) => ['rect', { x, y, width, height, rx, ...extra }];
export const circle = (cx, cy, r, extra = {}) => ['circle', { cx, cy, r, ...extra }];

export function strokeIconSpec(id, shapes, className) {
  return { attrs: { ...iconRootAttrs({ className }), 'data-icon': id, ...STROKE }, shapes };
}

/** Circular arrow turning back: "restore the value read from the keyboard". */
export const REVERT_SHAPES = Object.freeze([path('M4.5 12a7.5 7.5 0 1 0 2.2-5.3'), path('M4.5 3.5v4h4')]);

/** Module and reset icons drawn for the project (stroke style). */
const STROKE_ICON_SHAPES = Object.freeze({
  // Touchpad: the pad, its two click zones, and a finger's contact point with a ripple.
  touch: [rect(3, 4, 18, 16, 3), path('M3 15.5h18M12 15.5V20'), circle(12, 11.25, 1.3, DOT), path('M8.54 9.25a4 4 0 0 1 6.92 0')],
  // Trackball: the ball resting in its cup, with a round highlight.
  track: [circle(12, 11, 6.25), path('M3.75 12.5a8.25 8.25 0 0 0 16.5 0'), circle(9.8, 8.8, 1.4, DOT)],
  // Dial: the knob, its notch turned to the right, and a dotted ring of detents (open at the bottom).
  tune: [
    circle(12, 12, 5),
    path('M12.88 11.12l1.17-1.17'),
    // 9 detents: round dots 2.25 wide, 5.448 apart along the 270° arc (r 9.25, length 43.59).
    path('M5.46 18.54A9.25 9.25 0 1 1 18.54 18.54', { 'stroke-dasharray': '0 5.448', 'stroke-width': '2.25' }),
  ],
  reset: REVERT_SHAPES,
});

export const ICON_IDS = Object.freeze([...Object.keys(STROKE_ICON_SHAPES), ...Object.keys(MATERIAL_PATHS)]);

/** Pure SVG description of an icon, or null for an unknown name. */
export function iconSpec(name, { label = null, className = 'icon' } = {}) {
  const root = { ...iconRootAttrs({ className, label }), 'data-icon': name };
  if (Object.hasOwn(STROKE_ICON_SHAPES, name)) return { attrs: { ...root, ...STROKE }, shapes: STROKE_ICON_SHAPES[name] };
  if (Object.hasOwn(MATERIAL_PATHS, name)) {
    return { attrs: root, shapes: MATERIAL_PATHS[name].map((p) => ['path', { fill: 'currentColor', ...p }]) };
  }
  return null;
}

export function icon(name, options = {}) {
  const spec = iconSpec(name, options);
  return spec ? iconSvg(spec.attrs, spec.shapes) : null;
}
