/**
 * @module ui/action-icons
 *
 * Action icons (library, key panel, Keymap and LED keyboard views), **drawn
 * for this project** (GPL-3.0-or-later): no path is taken from an icon
 * library or from NayaFlow. Module and setting icons live in `icons.js`.
 *
 * Shared style: 24×24 grid, `currentColor` stroke of 1.75, round caps and
 * joins, no fill (except a small solid detail, in `currentColor`). No color
 * is written here: the icon takes the text color, which keeps it compatible
 * with a light theme.
 *
 * Icons are decorative (`aria-hidden="true"`, `focusable="false"`): the
 * accessible name stays the text (label, `aria-label`, tooltip).
 *
 * The action → icon mapping derives from identifiers (raw HID name, shortcut
 * key, layer number), never from translated labels.
 *
 * Debug mode: no icon replaces a text (square tiles, slots, Keymap and LED
 * keyboard views keep their label); only icons placed next to a text remain
 * (shortcut tiles, panel buttons).
 *
 * Icon info: `{ id, layer, shortcut }`; `layer` = layer number (or null),
 * `shortcut` = recognised `SHORTCUTS` entry (or null), whose name goes into
 * the tooltip and the accessible name (e.g. "Copy (Ctrl+C)"); plus `side`
 * (right-hand tag) only for a right-hand modifier hold.
 *
 * Public API:
 * - `ACTION_ICON_SHAPES`: id → shapes `[tag, attributes]`; `ACTION_ICON_IDS`.
 * - `USAGE_ICONS` (raw HID name → id), `SHORTCUT_ICONS` (shortcut key → id),
 *   `SPECIAL_ICONS` (transparent, no action, revert, clear), `MOUSE_ICONS`
 *   (mouse button mask → id) and `COMBINED_ICONS` (combined value key of a
 *   module gesture → id).
 * - `usageIconId(hidName) → id | null`.
 * - `shortcutFor(page, usage, modifiers) → shortcut | null`: combination
 *   exactly equal to a shortcut (same usage, same modifiers).
 * - `tileIcon(tile, { debug }) → info | null`: library tile (keys, shortcuts,
 *   layers; mouse buttons and combined values of the gesture library).
 * - `actionIconInfo(decoded, { debug }) → info | null`: decoded action
 *   (`decodeAction`); plain key, exact shortcut, layer action (MO, and the
 *   one-shot / switch to layer, toggle layer), or the tap of a hold-tap.
 * - `LAYER_ACTION_ICONS` (layer action kind → id), `RIGHT_MODIFIER_ICONS`
 *   (right modifier → the left one's id, drawn with a side tag).
 * - `holdIconInfo(decoded, { debug }) → info | null`: hold of a hold-tap (layer,
 *   the modifier of a mod-tap, with `side` for a right-hand one, or the key of an
 *   key hold: plain key icon or exact shortcut, else null).
 * - `pickerSlotIcon(picker, slot, { debug }) → info | null`: panel slot (a
 *   gesture's mouse button included).
 * - `actionIconSpec(id, { className? }) → { attrs, shapes } | null`: pure SVG description.
 * - `actionIcon(id, { className? }) → SVGElement | null`.
 * - `actionIconContent({ id, layer }) → Node`: the icon, followed by the number for a layer.
 * - `MODIFIER_ICONS`, `comboParts(page, usage, modifiers) → parts`, `comboView(parts) → Node`:
 *   combination rendering (modifier icons + key icon or text, or a shortcut's icon).
 */

import { PAGE, usageName } from '../protocol/hid.js';
import { BEHAVIOUR, isModTapAction } from '../protocol/records.js';
import { h } from './dom.js';
import { DOT, REVERT_SHAPES, circle, iconSvg, path as p, rect, strokeIconSpec } from './icons.js';
import { SHORTCUTS } from './action-picker-model.js';
import { KEY_MODIFIERS, LAYER_KINDS } from './editor-model.js';
import { plainUsageName } from './format.js';
import { t } from '../i18n/index.js';


// Speaker (volume, mute) and tab window, reused.
const SPEAKER = p('M4 9.5h3.2L11.5 6v12l-4.3-3.5H4Z');
const TAB_WINDOW = [rect(3, 5, 18, 14, 2), p('M3 9h18M9 5v4')];
// Mouse body (mouse buttons, pointer movements) and the divider between its buttons.
const MOUSE_BODY = p('M12 3.5a5.5 5.5 0 0 0-5.5 5.5v6a5.5 5.5 0 0 0 11 0V9A5.5 5.5 0 0 0 12 3.5Z');
const MOUSE_SPLIT = p('M6.5 10h11M12 3.5V10');
// Pointer arrow, top left (pointer movements).
const POINTER = p('M4.5 3.5v11l2.9-2.7 1.9 4.3 1.8-.8-1.9-4.2H13Z');
// LED: the diode with its two legs (LED combined values).
const LED = [p('M8.5 13.5V10a3.5 3.5 0 0 1 7 0v3.5Z'), p('M7 13.5h10M10.5 13.5v6M13.5 13.5v4.5')];
// Flat two-layer stack (layer actions with an arrow above).
const FLAT_LAYERS = [p('M12 12 3 15.5l9 3.5 9-3.5Z'), p('M3 19l9 3.5 9-3.5')];
// Brightness sun, offset to the top left to leave room for the + or −.
const SUN = { x: 9.5, y: 10 };
const SUN_CORE = circle(SUN.x, SUN.y, 3);
const SUN_DIRECTIONS = [
  [0, -1], [0.7071, -0.7071], [1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071],
];
const sunRays = (from, to) =>
  p(
    SUN_DIRECTIONS.map(([x, y]) => `M${(SUN.x + x * from).toFixed(2)} ${(SUN.y + y * from).toFixed(2)}L${(SUN.x + x * to).toFixed(2)} ${(SUN.y + y * to).toFixed(2)}`).join(''),
  );

export const ACTION_ICON_SHAPES = Object.freeze({
  // Editing
  copy: [rect(8.5, 8.5, 11.5, 11.5, 2), p('M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5')],
  paste: [p('M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2'), rect(9, 3, 6, 4, 1), p('M9 12h6M9 16h4')],
  cut: [circle(6.5, 17.5, 2.5), circle(17.5, 17.5, 2.5), p('M8.4 15.8 17 4M15.6 15.8 7 4')],
  undo: [p('M4.5 9.5h10a5 5 0 0 1 0 10H10'), p('M8.5 5.5l-4 4 4 4')],
  redo: [p('M19.5 9.5h-10a5 5 0 0 0 0 10H14'), p('M15.5 5.5l4 4-4 4')],
  'select-all': [rect(3.5, 3.5, 17, 17, 2, { 'stroke-dasharray': '2.5 3' }), rect(8, 8, 8, 8, 1)],
  save: [p('M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z'), p('M8 4v4h7V4M8 20v-6h8v6')],
  find: [circle(10.5, 10.5, 6), p('M15 15l5 5')],
  print: [p('M7 9V4h10v5'), p('M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2'), rect(7, 14, 10, 6, 1)],
  // Windows, tabs, session
  'switch-window': [rect(3, 8, 13, 11, 1.5), p('M3 11h13'), p('M8 8V6.5A1.5 1.5 0 0 1 9.5 5h10A1.5 1.5 0 0 1 21 6.5v8a1.5 1.5 0 0 1-1.5 1.5H16')],
  'close-tab': [...TAB_WINDOW, p('M10 11.5l4 4M14 11.5l-4 4')],
  'new-tab': [...TAB_WINDOW, p('M12 10.5v6M9 13.5h6')],
  'reopen-tab': [...TAB_WINDOW, p('M9.5 14a2.5 2.5 0 1 0 .9-1.9'), p('M9.6 10.6v1.7h1.7')],
  'next-tab': [...TAB_WINDOW, p('M8.5 14h7M13 11.5l2.5 2.5-2.5 2.5')],
  'lock-session': [rect(5, 11, 14, 9.5, 2), p('M8 11V8a4 4 0 0 1 8 0v3'), circle(12, 15.75, 1.25, DOT)],
  desktop: [rect(3, 4, 18, 12, 1.5), p('M9 20h6M12 16v4')],
  // Media and system
  'play-pause': [p('M4 6.5v11l7.5-5.5Z'), p('M15.5 6.5v11M19.5 6.5v11')],
  stop: [rect(6, 6, 12, 12, 1.5)],
  'next-track': [p('M5 6v12l9-6Z'), p('M18 6v12')],
  'prev-track': [p('M19 6v12l-9-6Z'), p('M6 6v12')],
  'fast-forward': [p('M3 7v10l7.5-5Z'), p('M12.5 7v10l7.5-5Z')],
  rewind: [p('M21 7v10l-7.5-5Z'), p('M11.5 7v10L4 12Z')],
  'volume-up': [SPEAKER, p('M15.5 12h5M18 9.5v5')],
  'volume-down': [SPEAKER, p('M15.5 12h5')],
  mute: [SPEAKER, p('M15.5 9.5l5 5M20.5 9.5l-5 5')],
  'brightness-up': [SUN_CORE, sunRays(5, 7.2), p('M16.5 19h5M19 16.5v5')],
  'brightness-down': [SUN_CORE, sunRays(5, 6), p('M16.5 19h5')],
  power: [p('M12 3.5v8'), p('M7.2 6.5a7.5 7.5 0 1 0 9.6 0')],
  // Navigation
  'arrow-left': [p('M19 12H5M11 6l-6 6 6 6')],
  'arrow-right': [p('M5 12h14M13 6l6 6-6 6')],
  'arrow-up': [p('M12 19V5M6 11l6-6 6 6')],
  'arrow-down': [p('M12 5v14M6 13l6 6 6-6')],
  // Home / End: double chevron against a bar (« |« », « »| »), distinct from Tab (single arrow).
  home: [p('M5 5v14'), p('M13 7l-5 5 5 5M19 7l-5 5 5 5')],
  end: [p('M19 5v14'), p('M11 7l5 5-5 5M5 7l5 5-5 5')],
  'page-up': [rect(5, 3, 14, 18, 2), p('M12 16.5v-9M8.5 11 12 7.5l3.5 3.5')],
  'page-down': [rect(5, 3, 14, 18, 2), p('M12 7.5v9M8.5 13l3.5 3.5 3.5-3.5')],
  // Control keys
  backspace: [p('M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7Z'), p('M12 9.5l5 5M17 9.5l-5 5')],
  enter: [p('M19.5 5v7a2 2 0 0 1-2 2H5'), p('M9 10l-4 4 4 4')],
  // Tab: an arrow stopping against a vertical bar.
  tab: [p('M3.5 12h13M12.5 8l4 4-4 4'), p('M20 6v12')],
  // Left modifiers (combinations): Ctrl ⌃ in a keycap, Shift ⇧ (hollow arrow), Alt ⌥, and for
  // Win / Super a neutral diamond (no brand logo).
  'mod-ctrl': [rect(3.5, 3.5, 17, 17, 3), p('M8 13.5l4-4.5 4 4.5')],
  'mod-shift': [p('M12 3.5l8 8.5h-4.5v8h-7v-8H4Z')],
  'mod-alt': [p('M3.5 7h5.5l6 10h5.5M14.5 7h6')],
  'mod-win': [p('M12 3.5 20.5 12 12 20.5 3.5 12Z'), p('M12 8.5 15.5 12 12 15.5 8.5 12Z')],
  // Mouse buttons (module gestures): the pressed button is filled.
  'mouse-left': [MOUSE_BODY, MOUSE_SPLIT, p('M11.1 4.5A4.6 4.6 0 0 0 7.4 9v.1h3.7Z', DOT)],
  'mouse-right': [MOUSE_BODY, MOUSE_SPLIT, p('M12.9 4.5A4.6 4.6 0 0 1 16.6 9v.1h-3.7Z', DOT)],
  'mouse-middle': [MOUSE_BODY, p('M6.5 10h11'), rect(10.75, 5, 2.5, 4, 1.25, DOT)],
  'mouse-side': [MOUSE_BODY, MOUSE_SPLIT, rect(3, 12, 2, 4.5, 1, DOT)],
  // Combined values of a two-way gesture (both directions at once).
  'scroll-vertical': [rect(6, 3.5, 12, 17, 2), p('M12 7.5v9M9.5 10 12 7.5l2.5 2.5M9.5 14l2.5 2.5 2.5-2.5')],
  'scroll-horizontal': [rect(3.5, 6, 17, 12, 2), p('M7.5 12h9M10 9.5 7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5')],
  'pointer-vertical': [POINTER, p('M18.5 5v14M16.5 7l2-2 2 2M16.5 17l2 2 2-2')],
  'pointer-horizontal': [POINTER, p('M4 20h16M6 18l-2 2 2 2M18 18l2 2-2 2')],
  'volume-both': [SPEAKER, p('M15.5 8.5h5M18 6v5M15.5 16h5')],
  'brightness-both': [SUN_CORE, sunRays(5, 6.5), p('M15.5 16.5h5M18 14v5M15.5 21h5')],
  'arrows-vertical': [p('M12 3.5v17M7 8.5l5-5 5 5M7 15.5l5 5 5-5')],
  'arrows-horizontal': [p('M3.5 12h17M8.5 7l-5 5 5 5M15.5 7l5 5-5 5')],
  'led-brightness': [...LED, p('M12 2.5V4M5.6 5.1l1.1 1.1M18.4 5.1l-1.1 1.1M3.5 10.5H5M19 10.5h1.5')],
  'led-speed': [...LED, p('M2.5 8h3M2 11h3.5M2.5 14h3M18.5 8h3M18.5 11h3.5M18.5 14h3')],
  // Layers: momentary (MO), then the other layer actions, drawn on a
  // flatter two-layer stack so an arrow fits above it.
  layers: [p('M12 3.5 3 8l9 4.5L21 8Z'), p('M3 12l9 4.5 9-4.5'), p('M3 16l9 4.5 9-4.5')],
  // One-shot layer: the top layer is dashed (active for the next key only).
  'layer-sticky': [p('M12 3.5 3 8l9 4.5L21 8Z', { 'stroke-dasharray': '2.5 2.5' }), p('M3 12l9 4.5 9-4.5'), p('M3 16l9 4.5 9-4.5')],
  // Switch to layer: an arrow going down onto the stack.
  'layer-to': [...FLAT_LAYERS, p('M12 2.5V10M8.5 6.5 12 10l3.5-3.5')],
  // Toggle layer: two opposite arrows (on / off) above the stack.
  'layer-toggle': [...FLAT_LAYERS, p('M5 4h12.5M15 1.5 17.5 4 15 6.5'), p('M19 9H6.5M9 6.5 6.5 9 9 11.5')],
  // Key panel buttons
  transparent: [rect(3.5, 3.5, 17, 11, 2, { 'stroke-dasharray': '2.5 3' }), p('M12 7.5v12M8.5 16l3.5 3.5 3.5-3.5')],
  // Double tap: a tap point with two pairs of ripples, one per press.
  'double-tap': [circle(12, 12, 2, DOT), p('M8.1 8.1a5.5 5.5 0 0 0 0 7.8M15.9 8.1a5.5 5.5 0 0 1 0 7.8'), p('M5 5a9.9 9.9 0 0 0 0 14M19 5a9.9 9.9 0 0 1 0 14')],
  // Tap-hold: a tap point with one ripple (the first press), then a held press (rounded bar) with its duration arrow.
  'tap-hold': [circle(6, 9, 2, DOT), p('M3.2 6.2a4 4 0 0 0 0 5.6M8.8 6.2a4 4 0 0 1 0 5.6'), rect(12.5, 7, 8.5, 4, 2), p('M12.5 17.5h8M18.5 15l2.5 2.5-2.5 2.5')],
  'no-action': [circle(12, 12, 8), p('M6.4 17.6 17.6 6.4')],
  revert: REVERT_SHAPES,
  clear: [p('M6.5 6.5l11 11M17.5 6.5l-11 11')],
  // Slot card help: a circled « i » (explanation in a popover) and a warning triangle with « ! ».
  info: [circle(12, 12, 8.5), p('M12 11v5.5'), circle(12, 7.6, 1.15, DOT)],
  warning: [p('M12 3.8 21.2 19.6H2.8Z'), p('M12 9.5v4.6'), circle(12, 16.9, 1.15, DOT)],
});

export const ACTION_ICON_IDS = Object.freeze(Object.keys(ACTION_ICON_SHAPES));

/**
 * Keys (raw HID name, keyboard or consumer page) that read better as a
 * picture. Escape, Delete, Space, letters and modifiers keep their text,
 * clearer than an icon.
 */
export const USAGE_ICONS = Object.freeze({
  LEFT: 'arrow-left',
  RIGHT: 'arrow-right',
  UP: 'arrow-up',
  DOWN: 'arrow-down',
  HOME: 'home',
  END: 'end',
  PAGE_UP: 'page-up',
  PAGE_DOWN: 'page-down',
  BACKSPACE: 'backspace',
  ENTER: 'enter',
  TAB: 'tab',
  COPY: 'copy',
  PASTE: 'paste',
  CUT: 'cut',
  UNDO: 'undo',
  FIND: 'find',
  MUTE: 'mute',
  VOLUME_UP: 'volume-up',
  VOLUME_DOWN: 'volume-down',
  POWER: 'power',
  C_POWER: 'power',
  C_PLAY_PAUSE: 'play-pause',
  C_STOP: 'stop',
  C_NEXT: 'next-track',
  C_PREV: 'prev-track',
  C_FAST_FORWARD: 'fast-forward',
  C_REWIND: 'rewind',
  C_MUTE: 'mute',
  C_VOL_UP: 'volume-up',
  C_VOL_DOWN: 'volume-down',
  C_BRIGHTNESS_UP: 'brightness-up',
  C_BRIGHTNESS_DOWN: 'brightness-down',
});

/** Ready-made shortcuts (`SHORTCUTS[].key` of `action-picker-model.js`). */
export const SHORTCUT_ICONS = Object.freeze({
  copy: 'copy',
  paste: 'paste',
  cut: 'cut',
  undo: 'undo',
  redo: 'redo',
  'select-all': 'select-all',
  save: 'save',
  find: 'find',
  'switch-window': 'switch-window',
  'close-tab': 'close-tab',
  'new-tab': 'new-tab',
  'reopen-tab': 'reopen-tab',
  'next-tab': 'next-tab',
  print: 'print',
  'lock-session': 'lock-session',
  desktop: 'desktop',
});

/** Key panel buttons and the slots' ✕. */
export const SPECIAL_ICONS = Object.freeze({
  trans: 'transparent',
  none: 'no-action',
  revert: 'revert',
  clear: 'clear',
});

/** Left modifiers (`EDITOR_MODIFIERS` names) → icon. */
export const MODIFIER_ICONS = Object.freeze({ LCTRL: 'mod-ctrl', LSHIFT: 'mod-shift', LALT: 'mod-alt', LGUI: 'mod-win' });
/**
 * Right modifiers (`RIGHT_MODIFIERS`) → the same icon as the
 * left one; `comboParts` adds the side tag (« R », translated) next to it.
 */
export const RIGHT_MODIFIER_ICONS = Object.freeze({ RCTRL: 'mod-ctrl', RSHIFT: 'mod-shift', RALT: 'mod-alt', RGUI: 'mod-win' });
const MODIFIER_ORDER = KEY_MODIFIERS;
const modifierPart = (m) => (Object.hasOwn(MODIFIER_ICONS, m) ? { icon: MODIFIER_ICONS[m] } : { icon: RIGHT_MODIFIER_ICONS[m], side: t('keys.mod.rightTag') });

/** Layer actions (`LAYER_KINDS` of `editor-model.js`) → icon. */
export const LAYER_ACTION_ICONS = Object.freeze({ mo: 'layers', sticky: 'layer-sticky', to: 'layer-to', toggle: 'layer-toggle' });
/** Layer action TYPE (`LAYER_KINDS[kind].type`) → icon. */
const LAYER_ICON_BY_TYPE = Object.freeze(Object.fromEntries(Object.entries(LAYER_KINDS).map(([kind, { type }]) => [type, LAYER_ACTION_ICONS[kind]])));

/**
 * Parts of a key or combination, for `comboView`: a recognised shortcut gives
 * its own icon (`[{ icon, shortcut }]`); otherwise one icon per modifier
 * (Ctrl, Shift, Alt, Win order), then the key icon, or its short text
 * (`{ text }`) when it has none. No debug rule here: callers decide.
 */
export function comboParts(page, usage, modifiers = []) {
  const s = shortcutFor(page, usage, modifiers);
  if (s && SHORTCUT_ICONS[s.key]) return [{ icon: SHORTCUT_ICONS[s.key], shortcut: s }];
  // Left then right modifiers (a right one: same icon plus the side tag, `side`).
  const parts = MODIFIER_ORDER.filter((m) => modifiers.includes(m)).map(modifierPart);
  for (const m of modifiers.filter((x) => !MODIFIER_ORDER.includes(x))) parts.push({ text: plainUsageName(m) });
  const name = usageName(page, usage);
  const id = usageIconId(name);
  parts.push(id ? { icon: id } : { text: plainUsageName(name) });
  return parts;
}

/**
 * Parts of a decoded action (`decodeAction`) for `comboView`, or null (text
 * only): key or combination, momentary layer, tap of a hold-tap, transparent,
 * no action, mouse button.
 */
export function actionParts(decoded) {
  if (!decoded?.known) return null;
  // Double-tap wrapper: parts of the tap action.
  if (decoded.behaviour === 'double_tap') return actionParts(decoded.params.inner);
  const params = decoded.params ?? {};
  switch (decoded.type) {
    case BEHAVIOUR.KEY_PRESS:
      if (params.page !== PAGE.KEYBOARD && params.page !== PAGE.CONSUMER) return null;
      return comboParts(params.page, params.usage, params.modifiers ?? []);
    case BEHAVIOUR.MO:
    case BEHAVIOUR.STICKY_LAYER:
    case BEHAVIOUR.TO_LAYER:
    case BEHAVIOUR.TOGGLE_LAYER:
      return [{ icon: LAYER_ICON_BY_TYPE[decoded.type], layer: params.layer ?? null }];
    case BEHAVIOUR.HOLD_TAP:
      return params.tap ? actionParts(params.tap) : null;
    case BEHAVIOUR.TRANS:
      return [{ icon: SPECIAL_ICONS.trans }];
    case BEHAVIOUR.NONE:
      return [{ icon: SPECIAL_ICONS.none }];
    case BEHAVIOUR.MOUSE:
      return params.subtype === 3 && Object.hasOwn(MOUSE_ICONS, params.value) ? [{ icon: MOUSE_ICONS[params.value] }] : null;
    default:
      return null;
  }
}

/**
 * Combination rendering (decorative, `aria-hidden`: the text label stays next
 * to it or in the accessible name): icons of the modifiers, then the key icon
 * or its short text, separated by thin « + ». Shared by the Keymap panel and
 * slot, and by every view of a module gesture.
 */
export function comboView(parts, { className = '' } = {}) {
  // Nothing to draw for a lone key without an icon: its text already follows.
  if (!parts?.length || (parts.length === 1 && !parts[0].icon)) return null;
  const nodes = [];
  parts.forEach((part, i) => {
    if (i) nodes.push(h('span', { class: 'combo-plus' }, '+'));
    nodes.push(
      part.icon
        ? h('span', { class: 'combo-key combo-icon', 'data-part': part.icon, 'data-side': part.side ?? null }, actionIconContent({ id: part.icon, layer: part.layer ?? null, side: part.side ?? null }))
        : h('span', { class: 'combo-key combo-text' }, part.text),
    );
  });
  return h('span', { class: `combo${className ? ` ${className}` : ''}`, 'aria-hidden': 'true' }, nodes);
}

/** Mouse buttons of a gesture (`MOUSE_BUTTONS` masks of `editor-model.js`). */
export const MOUSE_ICONS = Object.freeze({ 1: 'mouse-left', 2: 'mouse-right', 4: 'mouse-middle', 8: 'mouse-side' });

/** Combined values of a gesture (`COMBINED_VALUES` keys, plus `none` = no action on both directions). */
export const COMBINED_ICONS = Object.freeze({
  none: 'no-action',
  scroll_vertical: 'scroll-vertical',
  scroll_horizontal: 'scroll-horizontal',
  pointer_vertical: 'pointer-vertical',
  pointer_horizontal: 'pointer-horizontal',
  volume: 'volume-both',
  brightness: 'brightness-both',
  arrows_vertical: 'arrows-vertical',
  arrows_horizontal: 'arrows-horizontal',
  led_brightness: 'led-brightness',
  led_speed: 'led-speed',
});

export const usageIconId = (name) => USAGE_ICONS[name] ?? null;
const ownIcon = (table, key) => (Object.hasOwn(table, key) ? table[key] : null);

const LAYER_ICON = 'layers';
const info = (id, layer = null, shortcut = null) => (id ? { id, layer, shortcut } : null);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** `SHORTCUTS` entry exactly equal to this combination (keyboard page, same usage, same modifiers), or null. */
export function shortcutFor(page, usage, modifiers = []) {
  if (page !== PAGE.KEYBOARD || !modifiers.length) return null;
  return SHORTCUTS.find((s) => s.usage === usage && sameSet(s.mods, modifiers)) ?? null;
}

/** Icon info of a key (page, usage, modifier names): plain key, or exact shortcut. */
function keyIcon(page, usage, modifiers = []) {
  if (!modifiers.length) return info(usageIconId(usageName(page, usage)));
  const s = shortcutFor(page, usage, modifiers);
  return s ? info(SHORTCUT_ICONS[s.key] ?? null, null, s) : null;
}

/**
 * Icon of a library tile (`pickerCatalog`), or null (the text stays). In
 * debug mode, only shortcuts (icon next to the text) have one.
 */
export function tileIcon(tile, { debug = false } = {}) {
  if (tile?.type === 'shortcut') return info(SHORTCUT_ICONS[tile.key] ?? null);
  // Wide gesture tiles: icon next to the text, kept in debug mode as for shortcuts.
  if (tile?.type === 'mouse') return info(ownIcon(MOUSE_ICONS, tile.button));
  if (tile?.type === 'combined') return info(ownIcon(COMBINED_ICONS, tile.value));
  if (debug) return null;
  switch (tile?.type) {
    case 'usage':
      return info(usageIconId(tile.raw));
    case 'layer':
      return info(LAYER_ACTION_ICONS[tile.action ?? 'mo'] ?? LAYER_ICON, tile.layer);
    default:
      return null;
  }
}

/**
 * Icon of a decoded action, for the keyboard views: plain key, exact
 * shortcut, momentary layer, or the tap of a hold-tap; null otherwise, and
 * always null in debug mode (the label stays).
 */
export function actionIconInfo(decoded, { debug = false } = {}) {
  if (debug || !decoded?.known) return null;
  if (decoded.behaviour === 'double_tap') return actionIconInfo(decoded.params.inner);
  switch (decoded.type) {
    case BEHAVIOUR.KEY_PRESS:
      return keyIcon(decoded.params?.page, decoded.params?.usage, decoded.params?.modifiers ?? []);
    case BEHAVIOUR.MO:
    case BEHAVIOUR.STICKY_LAYER:
    case BEHAVIOUR.TO_LAYER:
    case BEHAVIOUR.TOGGLE_LAYER:
      return info(LAYER_ICON_BY_TYPE[decoded.type], decoded.params?.layer ?? null);
    case BEHAVIOUR.HOLD_TAP:
      return decoded.params?.tap ? actionIconInfo(decoded.params.tap) : null;
    default:
      return null;
  }
}

/** Icon info of a modifier key name held (mod-tap): the modifier icon, `side` tag for a right-hand one. */
function holdModifierIcon(name) {
  const part = Object.hasOwn(MODIFIER_ICONS, name) || Object.hasOwn(RIGHT_MODIFIER_ICONS, name) ? modifierPart(name) : null;
  if (!part) return null;
  return part.side ? { ...info(part.icon), side: part.side } : info(part.icon);
}

/**
 * Icon of a hold-tap's hold: a layer (MO), the modifier of a mod-tap, or a key
 * hold (a plain key with an icon or an exact shortcut); null
 * otherwise (the text stays), and in debug mode.
 */
export function holdIconInfo(decoded, { debug = false } = {}) {
  if (!debug && decoded?.known && decoded.behaviour === 'double_tap') return holdIconInfo(decoded.params.inner, { debug });
  if (debug || !decoded?.known || decoded.type !== BEHAVIOUR.HOLD_TAP) return null;
  const hold = decoded.params?.hold;
  if (isModTapAction(decoded)) return holdModifierIcon(usageName(PAGE.KEYBOARD, hold.params.usage));
  if (hold?.known && hold.type === BEHAVIOUR.KEY_PRESS) return keyIcon(hold.params.page, hold.params.usage, hold.params.modifiers ?? []);
  return hold?.known && hold.type === BEHAVIOUR.MO ? info(LAYER_ICON, hold.params.layer) : null;
}

/**
 * Icon of a panel slot (picker state, `action-picker-model.js`): same rules
 * as the keyboard view; null in debug mode.
 */
export function pickerSlotIcon(picker, slot, { debug = false } = {}) {
  if (debug) return null;
  if (slot === 'hold') {
    if (picker?.hold === null || picker?.hold === undefined) return null;
    if (typeof picker.hold === 'string') return holdModifierIcon(picker.hold);
    // Key hold: plain key icon or exact shortcut (else the combination is drawn by the caller).
    if (typeof picker.hold === 'object') return keyIcon(picker.hold.page, picker.hold.usage, picker.hold.mods ?? []);
    return info(LAYER_ICON, picker.hold);
  }
  const tap = picker?.tap;
  switch (tap?.type) {
    case 'usage':
      return keyIcon(tap.page, tap.usage, picker.mods ?? []);
    case 'layer':
      return info(LAYER_ACTION_ICONS[tap.action ?? 'mo'] ?? LAYER_ICON, tap.layer);
    case 'trans':
      return info(SPECIAL_ICONS.trans);
    case 'none':
      return info(SPECIAL_ICONS.none);
    case 'mouse':
      return info(ownIcon(MOUSE_ICONS, tap.button));
    default:
      return null;
  }
}

/** Pure SVG description (root attributes and shapes); null if the id is unknown. */
export function actionIconSpec(id, { className = 'action-icon' } = {}) {
  const shapes = Object.hasOwn(ACTION_ICON_SHAPES, id) ? ACTION_ICON_SHAPES[id] : null;
  if (!shapes) return null;
  return strokeIconSpec(id, shapes, className);
}

/** Null if the id is unknown (builder shared with `icons.js`). */
export function actionIcon(id, options = {}) {
  const spec = actionIconSpec(id, options);
  return spec ? iconSvg(spec.attrs, spec.shapes) : null;
}

/**
 * Graphic content of an action: the icon alone, for a layer the icon
 * followed by its number (`<span class="ai-layer">`), for a right modifier the
 * icon followed by its side tag (`side`, `<span class="ai-side">`).
 * Decorative: the parent element carries the accessible name.
 */
export function actionIconContent({ id, layer = null, side = null }, options = {}) {
  const el = actionIcon(id, options);
  if (side) return h('span', { class: 'ai-side', 'aria-hidden': 'true' }, el, h('span', { class: 'ai-side-tag' }, side));
  if (layer === null || layer === undefined) return el;
  return h('span', { class: 'ai-layer', 'aria-hidden': 'true' }, el, h('span', { class: 'ai-layer-n' }, String(layer)));
}
