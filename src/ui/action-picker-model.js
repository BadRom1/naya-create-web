/**
 * @module ui/action-picker-model
 *
 * DOM-free model of the graphical action picker (Keymap view): library tile
 * catalogue, search, tile / slot compatibility and the
 * "tile + slot + modifiers → action" transformation. Tested under Node;
 * `action-picker-view.js` only renders.
 *
 * Rules:
 * - the picker only offers what `editor-model.js` can write: key, combination
 *   (left and right modifiers), momentary layer (MO),
 *   one-shot / switch to layer, toggle layer, hold = MO layer with
 *   tap = key (hold-tap), transparent and no action; the action is always
 *   built by `buildAction` (core encoders);
 * - key tiles derive from the HID tables (`usageOptions()`), labels from
 *   `format.js` (those of the keyboard view); only groups, a few keywords and
 *   the shortcuts are written here;
 * - right modifiers (RCTRL, RSHIFT, RALT, RGUI) are offered as chips (standard
 *   HID bits, on a key only); the right Ctrl, right Shift, AltGr and right Win
 *   keys also stay standalone tiles;
 * - the hold accepts a momentary layer (MO) or one modifier key
 *   (mod-tap) (the « Basic »
 *   modifier tiles, 0xE0..0xE7); only on a key tap without modifier;
 * - the hold also accepts any other key tile (keyboard page, media key) and
 *   any shortcut tile, with its own modifier chips (keyboard page only:
 *   `holdModifierStatus`, `toggleHoldModifier`) (key hold: a letter and a
 *   shortcut verified on the keyboard on 2026-12-01);
 * - reassigning the read value reuses the read record as is (empty plan).
 *
 * Picker state: `{ supported, tap, mods, hold }` with
 * `tap` = `{ type: 'usage', page, usage }` | `{ type: 'layer', layer, action }` |
 * `{ type: 'trans' }` | `{ type: 'none' }` | null (non-representable action),
 * `action` = `'mo'` | `'sticky'` | `'to'` | `'toggle'` (`LAYER_KINDS`),
 * `mods` = modifiers (`KEY_MODIFIERS`), `hold` = hold layer (MO, a number), hold
 * modifier (mod-tap, a `KEY_MODIFIERS` name such as `'LSHIFT'`), hold key
 * (key hold, `{ page, usage, mods }`) or null. A hold key that is
 * a bare modifier key (keyboard page, 0xE0..0xE7, no modifier) is always
 * normalised to the modifier name (the mod-tap).
 *
 * Public API:
 * - `PICKER_TABS`: tabs `[{ key, label }]`.
 * - `pickerCatalog({ layerIndices }) → { tabs: [{ key, label, groups: [{ key, label, tiles }] }], tiles }`.
 *   Tile: `{ id, type: 'usage'|'layer'|'shortcut', tab, group, label, title, raw, keywords,
 *   page?, usage?, mods?, layer?, action?, key? }` (`key`: shortcut key in
 *   `SHORTCUTS`; `action`: layer action of a layer tile).
 * - `searchTiles(catalog, query) → tile[]`: across all tabs, case- and accent-insensitive.
 * - `pickerFromAction(action, ctx) → picker`; `pickerToEditorState(picker)`;
 *   `pickerAction(picker, ctx) → Uint8Array` (via `buildAction`).
 * - `tileStatus(picker, tile, slot, ctx) → { ok, reason }`; `applyTile(picker, tile, slot, ctx) → picker`.
 * - `holdAvailable(picker)`: the « Hold » slot is offered; `isModTapPicker(picker)`:
 *   the hold is a modifier (mod-tap); `isKeyHoldPicker(picker)`: the hold is a
 *   key or shortcut (key hold).
 * - `holdChipsOffered(picker)`: the hold holds a key or a modifier (its chips are drawn);
 *   `holdModifierStatus(picker, mod)`, `toggleHoldModifier(picker, mod) → picker`:
 *   modifier chips of the « Hold » slot (a key hold of the keyboard page, a
 *   modifier hold included; never a layer, a media key or an empty hold).
 * - `modifierStatus(picker, mod) → { ok, pressed, reason }`; `toggleModifier(picker, mod) → picker`.
 * - `clearSlot(picker, slot) → picker`; `specialStatus(kind, ctx)`; `setSpecial(picker, kind, ctx) → picker`.
 * - `slotView(picker, slot, { debug }) → { label, title, empty }`: displayed content of a slot.
 * - `assignKeyPicker(reference, target, layer, index, picker) → Profile`: target unchanged
 *   (same object) if nothing changes; read record reused as is when it matches.
 * - `tileDropStatus({ target, layer, index, tile, editable }) → { ok, reason }`: can a
 *   library tile be dropped on board key `index` (main « Tap » slot of layer `layer`)?
 *
 * Double tap (« Double tap » slot, TYPE 0x10 wrapper). It is a separate picker derived from the
 * key's second-set record 0x52+k (its `tap` = the double tap, its `hold` = the
 * tap-hold, see below); the main picker is derived from the unwrapped wire
 * record:
 * - `keyRecords(profile, layer, index) → { wire, shadow }` (records or null);
 * - `mainActionOf(wireAction)`: the wire action without its 0x10 wrapper;
 * - `doubleTapOf({ reference, target, layer, index }) → { status, picker, reason }`
 *   with `status` = `'unavailable'` (no 0x52+k record on the layer read from
 *   the keyboard, or in the target), `'locked'` (the main action cannot be
 *   edited here), `'unsupported'` (read-only content: anything the second-set
 *   gate `writableSecondSlotActionProblems` refuses, judged with the default
 *   term: transparent, a tap-hold outside the writable form, unknown),
 *   `'empty'` (`07 00`) or `'set'` (`picker` = double-tap picker);
 * - `doubleTapAvailable(dt)`: the slot can be edited (`empty` or `set`);
 * - `doubleTileStatus(dt, tile, ctx)`, `applyDoubleTile(dt, tile, ctx) → picker`,
 *   `doubleModifierStatus(dt, mod)`, `toggleDoubleModifier(dt, mod) → picker`;
 * - `assignKeyPair(reference, target, layer, index, { main, mainAction, double })`: writes
 *   the key (`main` picker, or `mainAction` bytes from the detailed editor;
 *   both null = unchanged) and its double tap (`double`:
 *   undefined = unchanged, null = cleared, picker = set) through `setKeyPair`.
 *   The wire is wrapped exactly when the second-set record is. Clearing the
 *   double tap (`double: null`) clears its tap-hold too: a tap-hold is never
 *   written without a double tap.
 *
 * Tap-hold (« Tap-hold » slot; verified on the keyboard on 2026-12-01). Tap
 * once, then press again and hold: the tap-hold action is active while held
 * (observed: triggered at release of the second press). It is the `hold`
 * of the double-tap picker: the second-set record becomes a 0x10 wrapper of a
 * hold-tap whose hold side is the tap-hold and whose tap side is the double
 * tap (§9.2: pair (double_tap, tap_hold)), with the key's term. A plain
 * tap-hold alone would serialise like a double tap, so a tap-hold needs a
 * double tap that is a key without modifier (same rules as « Hold »: MO layer,
 * one modifier key or any key or shortcut with its chips;
 * same tap rules as a hold-tap):
 * - `tapHoldAvailable(dt)`: the slot is offered (the double tap is editable);
 * - `tapHoldTileStatus(dt, tile, ctx)`, `applyTapHoldTile(dt, tile, ctx) → picker`
 *   (the new double-tap picker, for `assignKeyPair(…, { double })`);
 * - `tapHoldDoubleBlocker(dt) → null | 'missing' | 'notKey' | 'media' | 'modifiers'`:
 *   why the double tap keeps any tap-hold out (no double tap, a layer, a media
 *   key, modifiers), for the panel notice; null when the slot is not offered
 *   or the double tap allows a tap-hold (tile-independent, same tests as
 *   `tapHoldTileStatus`);
 * - `tapHoldModifierStatus(dt, mod)`, `toggleTapHoldModifier(dt, mod) → picker`:
 *   modifier chips of the « Tap-hold » slot (same rules as `holdModifierStatus`);
 * - `clearTapHold(dt) → picker`: the double tap without its tap-hold.
 *
 * Delay (per-key tapping term, 200 ms by default):
 * - `keyDelayOf({ reference, target, layer, index }) → { available, value,
 *   readValue, hold, double, terms: { wire, hold, shadow }, consistent,
 *   editable, reason, outOfRange }`: `available` when the key has a hold
 *   and/or a double tap; `value` = the wire's term (wrapper, else hold-tap),
 *   else the second set's; `terms` = each term field read in the target (null
 *   when absent); `consistent` = they all agree; `outOfRange` = a term field
 *   lies outside 100..1000 ms (the key's picker stays unsupported until a new
 *   delay is chosen; the delay itself stays editable when the content is
 *   otherwise editable).
 * - `assignKeyPair(…, { delay })` sets `delay` (integer, 100..1000 ms) in every
 *   term field of the key: hold-tap term (bare or inside the 0x10 wrapper),
 *   wire wrapper term and second-set wrapper term. Without `delay`, every
 *   edit uses the key's current term (wire first, then second set, then the
 *   read key's when it is within 100..1000), 200 ms when there is none: the
 *   fields end up aligned.
 */

import { PAGE } from '../protocol/hid.js';
import {
  BEHAVIOUR,
  DEFAULT_TAPPING_TERM_MS,
  TAPPING_TERM_MAX,
  TAPPING_TERM_MIN,
  actionOf,
  decodeAction,
  doubleTapTermOf,
  encodeDoubleTapWrapper,
  encodeNone,
  holdTapTermOf,
  isDoubleTapWrapper,
  isHoldRefusedUsage,
  isNoneAction,
  isWritableTerm,
  unwrapDoubleTap,
  withTappingTerm,
  writableSecondSlotActionProblems,
} from '../protocol/records.js';
import { bytesEqual } from '../protocol/bytes.js';
import { secondSlotIndex, setKeyPair } from '../model/profile.js';
import {
  KEY_MODIFIERS,
  LAYER_KINDS,
  buildAction,
  editorStateFromAction,
  isLayerKind,
  modifierOfUsage,
  sameEditorState,
  usageOfModifier,
  usageOptions,
} from './editor-model.js';
import { plainUsageName } from './format.js';
import { KEY_LAYOUT } from './layout.js';
import { getLocale, hasKey, localizedError, t } from '../i18n/index.js';

// Labels translated when read (getters): the locale can change without reloading.
const tab = (key) => ({ key, get label() { return t(`picker.tabs.${key}`); } });
export const PICKER_TABS = Object.freeze([tab('basic'), tab('extended'), tab('layers'), tab('shortcuts')]);

export const SLOT_NAMES = Object.freeze({
  get tap() {
    return t('picker.slots.tap');
  },
  get hold() {
    return t('picker.slots.hold');
  },
  get double() {
    return t('picker.slots.double');
  },
  get tapHold() {
    return t('picker.slots.tapHold');
  },
});

/** Modifier names (chips): those of the keyboard view. */
export const MODIFIER_LABELS = Object.freeze(Object.defineProperties({}, Object.fromEntries(KEY_MODIFIERS.map((m) => [m, { enumerable: true, get: () => plainUsageName(m) }]))));


/*
 * Keyboard page groups, in display order. `order`: imposed order (else usage
 * order); `match`: membership rule. The last group (System) gets everything
 * else: no usage is lost.
 */
const CONTROL_ORDER = [0x29, 0x2b, 0x28, 0x2a, 0x4c, 0x2c, 0x49]; // Esc, Tab, Enter, ⌫, Delete, Space, Insert
const NAVIGATION_ORDER = [0x50, 0x52, 0x51, 0x4f, 0x4a, 0x4d, 0x4b, 0x4e, 0x65]; // ← ↑ ↓ →, Home, End, Page ↑/↓, Menu
const LOCK_ORDER = [0x39, 0x53, 0x47, 0x48, 0x82, 0x83, 0x84];

const KEYBOARD_GROUPS = [
  { tab: 'basic', key: 'letters', match: (u) => u >= 0x04 && u <= 0x1d },
  { tab: 'basic', key: 'digits', match: (u) => u >= 0x1e && u <= 0x27 },
  { tab: 'basic', key: 'modifiers', match: (u) => u >= 0xe0 && u <= 0xe7 },
  { tab: 'basic', key: 'control', order: CONTROL_ORDER },
  { tab: 'basic', key: 'symbols', match: (u) => (u >= 0x2d && u <= 0x38) || u === 0x64 },
  { tab: 'extended', key: 'navigation', order: NAVIGATION_ORDER },
  { tab: 'extended', key: 'function', match: (_u, n) => /^F\d+$/.test(n) },
  { tab: 'extended', key: 'keypad', match: (_u, n) => n.startsWith('KP_') },
  { tab: 'extended', key: 'media', consumer: true },
  { tab: 'extended', key: 'locks', order: LOCK_ORDER },
  { tab: 'extended', key: 'international', match: (_u, n) => /^(INTERNATIONAL|LANG)\d$/.test(n) },
  { tab: 'extended', key: 'system', rest: true },
];

/*
 * Usages whose short label does not say it all: they get search keywords and
 * a full name (tooltip) from the dictionary (`picker.usages.<HID name>`).
 */
const HINTED_USAGES = new Set([
  'ESCAPE', 'BACKSPACE', 'ENTER', 'DELETE', 'INSERT', 'SPACE',
  'TAB', 'LEFT', 'RIGHT', 'UP', 'DOWN', 'HOME',
  'END', 'PAGE_UP', 'PAGE_DOWN', 'APPLICATION', 'PRINT_SCREEN', 'MINUS',
  'EQUAL', 'LEFT_BRACKET', 'RIGHT_BRACKET', 'BACKSLASH', 'NON_US_HASH', 'SEMICOLON',
  'APOSTROPHE', 'GRAVE', 'COMMA', 'PERIOD', 'SLASH', 'NON_US_BACKSLASH',
  'LCTRL', 'LSHIFT', 'LALT', 'LGUI', 'RCTRL', 'RSHIFT',
  'RALT', 'RGUI', 'MUTE', 'VOLUME_UP', 'VOLUME_DOWN', 'C_MUTE',
  'C_VOL_UP', 'C_VOL_DOWN', 'C_PLAY_PAUSE', 'C_NEXT', 'C_PREV', 'C_STOP',
  'C_FAST_FORWARD', 'C_REWIND', 'C_BRIGHTNESS_UP', 'C_BRIGHTNESS_DOWN', 'C_POWER', 'POWER',
  'CAPS_LOCK', 'NUM_LOCK', 'SCROLL_LOCK',
]);

/** `[full name or null, keywords]` of a usage, in the current locale. */
function usageHint(name) {
  if (!HINTED_USAGES.has(name)) return [null, ''];
  const title = hasKey(`picker.usages.${name}.title`) ? t(`picker.usages.${name}.title`) : null;
  return [title, t(`picker.usages.${name}.keywords`)];
}

/*
 * Ready-made shortcuts, with Ctrl (Windows and Linux); QWERTY layout
 * positions, like the letter tiles (the letter sent depends on the layout
 * chosen in the OS).
 */
const shortcut = (key, mods, usage) => {
  const k = key.replace(/-(\w)/g, (_m, c) => c.toUpperCase());
  return {
    key,
    get label() {
      return t(`picker.shortcuts.${k}.label`);
    },
    mods,
    usage,
    get keywords() {
      return t(`picker.shortcuts.${k}.keywords`);
    },
  };
};

export const SHORTCUTS = Object.freeze([
  shortcut('copy', ['LCTRL'], 0x06),
  shortcut('paste', ['LCTRL'], 0x19),
  shortcut('cut', ['LCTRL'], 0x1b),
  shortcut('undo', ['LCTRL'], 0x1d),
  shortcut('redo', ['LCTRL'], 0x1c),
  shortcut('select-all', ['LCTRL'], 0x04),
  shortcut('save', ['LCTRL'], 0x16),
  shortcut('find', ['LCTRL'], 0x09),
  shortcut('switch-window', ['LALT'], 0x2b),
  shortcut('close-tab', ['LCTRL'], 0x1a),
  shortcut('new-tab', ['LCTRL'], 0x17),
  shortcut('reopen-tab', ['LCTRL', 'LSHIFT'], 0x17),
  shortcut('next-tab', ['LCTRL'], 0x2b),
  shortcut('print', ['LCTRL'], 0x13),
  shortcut('lock-session', ['LGUI'], 0x0f),
  shortcut('desktop', ['LGUI'], 0x07),
]);

/** Search normalisation: lower case, no accents, `_` and apostrophes → space. */
export function normalizeSearch(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Combination label (e.g. "Ctrl+Shift+T"), as on the keyboard view. */
export function comboLabel(mods, usageName) {
  return [...KEY_MODIFIERS.filter((m) => mods.includes(m)).map((m) => MODIFIER_LABELS[m]), plainUsageName(usageName)].join('+');
}

const USAGE_NAME_BY_KEY = new Map(usageOptions().map((o) => [`${o.page}:${o.usage}`, o.name]));
const usageNameOf = (page, usage) => USAGE_NAME_BY_KEY.get(`${page}:${usage}`) ?? `0x${usage.toString(16)}`;

function usageTile(o, group) {
  const [full, keywords] = usageHint(o.name);
  const media = o.page === PAGE.CONSUMER;
  const name = full ?? o.plain;
  return {
    id: `u-${o.page.toString(16)}-${o.usage.toString(16)}`,
    type: 'usage',
    tab: group.tab,
    group: group.key,
    page: o.page,
    usage: o.usage,
    raw: o.name,
    label: o.plain,
    title: media ? t('picker.mediaTitle', { name }) : name,
    code: `${o.page.toString(16).padStart(2, '0')}:${o.usage.toString(16).padStart(2, '0')}`,
    keywords: `${keywords}${media ? ' media multimedia' : ''}`,
  };
}

function keyboardGroupOf(usage, name) {
  for (const g of KEYBOARD_GROUPS) {
    if (g.consumer || g.rest) continue;
    if (g.order ? g.order.includes(usage) : g.match(usage, name)) return g;
  }
  return KEYBOARD_GROUPS.find((g) => g.rest);
}

const usageGroupsCache = new Map();

/** Key tile groups (cached per locale: they do not depend on the profile). */
function usageGroups() {
  const locale = getLocale();
  if (usageGroupsCache.has(locale)) return usageGroupsCache.get(locale);
  const byGroup = new Map(KEYBOARD_GROUPS.map((g) => [g.key, []]));
  for (const o of usageOptions()) {
    const g = o.page === PAGE.CONSUMER ? KEYBOARD_GROUPS.find((x) => x.consumer) : keyboardGroupOf(o.usage, o.name);
    byGroup.get(g.key).push(usageTile(o, g));
  }
  for (const g of KEYBOARD_GROUPS) {
    if (g.order) byGroup.get(g.key).sort((a, b) => g.order.indexOf(a.usage) - g.order.indexOf(b.usage));
  }
  const groups = KEYBOARD_GROUPS.map((g) => ({ tab: g.tab, key: g.key, label: t(`picker.groups.${g.key}`), tiles: Object.freeze(byGroup.get(g.key)) }));
  usageGroupsCache.set(locale, groups);
  return groups;
}

/** Debug code of a layer action (as `decodeAction` labels it). */
const LAYER_CODES = Object.freeze({ mo: 'MO', sticky: 'OSL', to: 'TO', toggle: 'TG' });
/** Library group of each layer action (MO keeps the historical `layers` group). */
const LAYER_GROUPS = Object.freeze({ mo: 'layers', sticky: 'sticky', to: 'to', toggle: 'toggle' });

/** Short label of a layer action (`Layer 1`, `Toggle layer 1`…). */
export function layerActionLabel(action, layer) {
  return action === 'mo' || !action ? t('picker.layerTile.label', { layer }) : t(`picker.layerActions.${action}.label`, { layer });
}

/** Full description of a layer action (tooltip, slot title). */
export function layerActionTitle(action, layer) {
  return action === 'mo' || !action ? t('picker.slot.layerTitle', { layer }) : t(`picker.layerActions.${action}.title`, { layer });
}

function layerTile(layer, action = 'mo') {
  const code = `${LAYER_CODES[action]}(${layer})`;
  return {
    id: action === 'mo' ? `l-${layer}` : `l-${action}-${layer}`,
    type: 'layer',
    tab: 'layers',
    group: LAYER_GROUPS[action],
    layer,
    action,
    raw: code,
    label: layerActionLabel(action, layer),
    title: action === 'mo' ? t('picker.layerTile.label', { layer }) : layerActionTitle(action, layer),
    code,
    keywords: action === 'mo' ? t('picker.layerTile.keywords', { layer }) : t(`picker.layerActions.${action}.keywords`, { layer }),
  };
}

function shortcutTile(s) {
  const name = usageNameOf(PAGE.KEYBOARD, s.usage);
  const combo = comboLabel(s.mods, name);
  return {
    id: `s-${s.key}`,
    key: s.key,
    type: 'shortcut',
    tab: 'shortcuts',
    group: 'shortcuts',
    page: PAGE.KEYBOARD,
    usage: s.usage,
    mods: [...s.mods],
    raw: [...s.mods, name].join('+'),
    label: s.label,
    sub: combo,
    title: t('picker.shortcutTile.title', { label: s.label, combo }),
    code: [...s.mods, name].join(' + '),
    keywords: t('picker.shortcutTile.keywords', { keywords: s.keywords, combo: combo.replace(/\+/g, ' ') }),
  };
}

/** Library catalogue for a profile (the layers depend on it). */
export function pickerCatalog({ layerIndices = [] } = {}) {
  const groups = usageGroups();
  const tabs = PICKER_TABS.map((tb) => {
    if (tb.key === 'layers') {
      const sorted = [...layerIndices].sort((a, b) => a - b);
      return {
        ...tb,
        groups: Object.keys(LAYER_KINDS).map((action) => ({
          key: LAYER_GROUPS[action],
          label: t(`picker.groups.${LAYER_GROUPS[action]}`),
          tiles: sorted.map((l) => layerTile(l, action)),
        })),
      };
    }
    if (tb.key === 'shortcuts') return { ...tb, groups: [{ key: 'shortcuts', label: t('picker.groups.shortcuts'), tiles: SHORTCUTS.map(shortcutTile) }] };
    return { ...tb, groups: groups.filter((g) => g.tab === tb.key).map(({ key, label, tiles }) => ({ key, label, tiles })) };
  });
  const tiles = tabs.flatMap((tb) => tb.groups.flatMap((g) => g.tiles));
  return { tabs, tiles };
}

/**
 * Tiles containing every word of the query (simple name, raw name, full name,
 * keywords), across all tabs; exact label first, then label starting with the
 * query. "0x29": usage code.
 */
export function searchTiles(catalog, query) {
  const q = normalizeSearch(query);
  if (!q) return [];
  const words = q.split(' ');
  const hex = /^0x([0-9a-f]{1,4})$/.exec(q);
  const scored = [];
  for (const t of catalog.tiles) {
    const label = normalizeSearch(t.label);
    if (hex) {
      if (t.type === 'usage' && t.usage === parseInt(hex[1], 16)) scored.push([0, t]);
      continue;
    }
    const hay = normalizeSearch([t.label, t.title, t.raw, t.sub, t.keywords].filter(Boolean).join(' '));
    if (!words.every((w) => hay.includes(w))) continue;
    const rank = label === q ? 0 : label.startsWith(q) ? 1 : normalizeSearch(t.raw) === q ? 1 : 2;
    scored.push([rank, t]);
  }
  return scored.sort((a, b) => a[0] - b[0]).map(([, t]) => t);
}

// ---------------------------------------------------------------------------
// Picker state and transformations
// ---------------------------------------------------------------------------

const EMPTY = Object.freeze({ supported: false, tap: null, mods: [], hold: null });

/** Picker state for an existing action (`ctx` = `{ layer, layerIndices }`). */
export function pickerFromAction(action, ctx) {
  const ed = editorStateFromAction(action, ctx);
  // Non-representable action: the editor's base state (key A) is not the read action.
  if (!ed.supported) return { ...EMPTY };
  switch (ed.kind) {
    case 'key':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [], hold: null };
    case 'combo':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [...ed.mods], hold: null };
    case 'mo':
    case 'sticky':
    case 'to':
    case 'toggle':
      return { supported: true, tap: { type: 'layer', layer: ed.layer, action: ed.kind }, mods: [], hold: null };
    case 'holdtap':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [], hold: ed.layer };
    case 'modtap':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [], hold: ed.holdMod };
    case 'keyhold':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [], hold: normalizeHold({ ...ed.holdKey }) };
    case 'trans':
      return { supported: true, tap: { type: 'trans' }, mods: [], hold: null };
    case 'none':
      return { supported: true, tap: { type: 'none' }, mods: [], hold: null };
    default:
      return { ...EMPTY };
  }
}

/** Matching editor state (`editor-model.js`); null if nothing is chosen. */
export function pickerToEditorState(p) {
  const tap = p?.tap;
  if (!tap) return null;
  switch (tap.type) {
    case 'usage':
      if (isModTapPicker(p)) return { kind: 'modtap', page: tap.page, usage: tap.usage, mods: [], holdMod: p.hold };
      if (isKeyHoldPicker(p)) {
        const hold = p.hold;
        return { kind: 'keyhold', page: tap.page, usage: tap.usage, mods: [], holdKey: { page: hold.page, usage: hold.usage, mods: KEY_MODIFIERS.filter((m) => hold.mods.includes(m)) } };
      }
      if (p.hold !== null && p.hold !== undefined) return { kind: 'holdtap', page: tap.page, usage: tap.usage, mods: [], layer: p.hold };
      if (p.mods.length) return { kind: 'combo', page: tap.page, usage: tap.usage, mods: KEY_MODIFIERS.filter((m) => p.mods.includes(m)) };
      return { kind: 'key', page: tap.page, usage: tap.usage, mods: [] };
    case 'layer':
      return { kind: isLayerKind(tap.action) ? tap.action : 'mo', layer: tap.layer, mods: [] };
    case 'trans':
      return { kind: 'trans', mods: [] };
    case 'none':
      return { kind: 'none', mods: [] };
    default:
      return null;
  }
}

/** Picker action `[TYPE][LEN][data]`, via the core encoders (`buildAction`). */
export function pickerAction(p, ctx) {
  const ed = pickerToEditorState(p);
  if (!ed) throw localizedError(RangeError, 'picker.errors.noAction');
  return buildAction(ed, ctx);
}

/** The « Hold » slot is offered when the tap is a key. */
export const holdAvailable = (p) => p?.tap?.type === 'usage';

const hasHold = (p) => p?.hold !== null && p?.hold !== undefined;

/** The hold is a modifier (mod-tap), not a layer. */
export const isModTapPicker = (p) => typeof p?.hold === 'string';

/** A hold key (`{ page, usage, mods }`): any key or shortcut, the key hold. */
const isHoldKey = (hold) => typeof hold === 'object' && hold !== null;

/** The hold is a key or shortcut other than a bare modifier key (key hold). */
export const isKeyHoldPicker = (p) => isHoldKey(p?.hold);

/**
 * A hold key that is a bare modifier key (keyboard page, 0xE0..0xE7, no
 * modifier) becomes the modifier name (verified mod-tap form); anything else
 * is returned as is (modifiers in `KEY_MODIFIERS` order).
 */
function normalizeHold(hold) {
  if (!isHoldKey(hold)) return hold;
  const mods = KEY_MODIFIERS.filter((m) => (hold.mods ?? []).includes(m));
  const modifier = mods.length === 0 ? modifierOfUsage(hold.page, hold.usage) : null;
  return modifier ?? { page: hold.page, usage: hold.usage, mods };
}

/** Hold key (`{ page, usage, mods }`) of a hold: a key hold, or the modifier key of a mod-tap; else null. */
function holdKeyOf(hold) {
  if (isHoldKey(hold)) return hold;
  if (typeof hold === 'string') {
    const usage = usageOfModifier(hold);
    return usage === null ? null : { page: PAGE.KEYBOARD, usage, mods: [] };
  }
  return null;
}

/**
 * Hold for a library tile (key or shortcut), normalised: a key keeps the
 * modifier chips of the current key hold (keyboard page only, like the tap).
 */
function holdFromTile(tile, current) {
  if (tile.type === 'layer') return tile.layer;
  if (tile.type === 'shortcut') return normalizeHold({ page: tile.page, usage: tile.usage, mods: [...tile.mods] });
  const mods = tile.page === PAGE.KEYBOARD && isHoldKey(current) ? current.mods : [];
  return normalizeHold({ page: tile.page, usage: tile.usage, mods: [...mods] });
}

/** Tile types the hold side accepts: a layer (MO), a key, a shortcut. */
const HOLD_TILE_TYPES = new Set(['layer', 'usage', 'shortcut']);

const ok = { ok: true, reason: null };
// Translated reason (displayed text) and code, to throw a translatable error.
const no = (code, params = {}) => ({ ok: false, reason: t(code, params), code, params });
const fail = (s) => localizedError(RangeError, s.code, s.params);

/** Can a tile fill this slot? `{ ok, reason }` (readable reason otherwise). */
export function tileStatus(p, tile, slot, ctx = {}) {
  if (tile.type === 'layer' && ctx.layerIndices && !ctx.layerIndices.includes(tile.layer)) return no('picker.reasons.layerMissing', { layer: tile.layer });
  if (slot === 'hold') {
    if (!holdAvailable(p)) return no('picker.reasons.chooseTapFirst');
    // Hold: MO, a single modifier key (mod-tap) or any key or shortcut (key hold: a letter and a shortcut verified).
    if (!HOLD_TILE_TYPES.has(tile.type)) return no('picker.reasons.holdLayerOnly');
    if (tile.type === 'layer' && (tile.action ?? 'mo') !== 'mo') return no('picker.reasons.holdMoOnly');
    if (tile.type !== 'layer' && isHoldRefusedUsage(tile.page, tile.usage)) return no('picker.reasons.holdPower');
    if (p.mods.length) return no('picker.reasons.holdNoModifiers');
    return ok;
  }
  if (slot !== 'tap') return no('picker.reasons.unknownSlot');
  if (hasHold(p) && tile.type !== 'usage') {
    return no(tile.type === 'layer' ? 'picker.reasons.layerWithHold' : 'picker.reasons.shortcutWithHold');
  }
  return ok;
}

/** New state after choosing `tile` for `slot` (throws RangeError if incompatible). */
export function applyTile(p, tile, slot, ctx = {}) {
  const s = tileStatus(p, tile, slot, ctx);
  if (!s.ok) throw fail(s);
  const base = p?.supported ? p : { ...EMPTY };
  if (slot === 'hold') return { ...base, supported: true, hold: holdFromTile(tile, base.hold) };
  switch (tile.type) {
    case 'usage': {
      // Keep the modifiers (keyboard page) and the hold: only the key changes.
      const mods = tile.page === PAGE.KEYBOARD && base.tap?.type === 'usage' ? base.mods : [];
      const hold = base.tap?.type === 'usage' ? base.hold : null;
      return { supported: true, tap: { type: 'usage', page: tile.page, usage: tile.usage }, mods: [...mods], hold };
    }
    case 'shortcut':
      return { supported: true, tap: { type: 'usage', page: tile.page, usage: tile.usage }, mods: [...tile.mods], hold: null };
    case 'layer':
      return { supported: true, tap: { type: 'layer', layer: tile.layer, action: tile.action ?? 'mo' }, mods: [], hold: null };
    default:
      throw localizedError(RangeError, 'picker.errors.unknownTile', { type: tile.type });
  }
}

/** Modifier chip: pressed, and usable? */
export function modifierStatus(p, mod) {
  const pressed = Boolean(p?.mods?.includes(mod));
  if (!KEY_MODIFIERS.includes(mod)) return { ...no('picker.reasons.modifierNotOffered'), pressed };
  if (p?.tap?.type !== 'usage') return { ...no('picker.reasons.chooseTapFirst'), pressed };
  if (p.tap.page !== PAGE.KEYBOARD) return { ...no('picker.reasons.mediaNoModifiers'), pressed };
  if (hasHold(p)) return { ...no('picker.reasons.holdTakesNoModifier'), pressed };
  return { ok: true, pressed, reason: null };
}

/**
 * Modifier chip of a hold side (« Hold », or « Tap-hold » on the double-tap
 * picker): usable on a key hold of the keyboard page, a modifier hold included
 * (the chip turns it into a key hold). Never on an empty hold,
 * a layer or a media key.
 */
export function holdModifierStatus(p, mod) {
  const key = holdKeyOf(p?.hold);
  const pressed = Boolean(isHoldKey(p?.hold) && p.hold.mods.includes(mod));
  if (!KEY_MODIFIERS.includes(mod)) return { ...no('picker.reasons.modifierNotOffered'), pressed };
  if (!hasHold(p)) return { ...no('picker.reasons.chooseHoldFirst'), pressed };
  if (!key) return { ...no('picker.reasons.holdLayerNoModifiers'), pressed };
  if (key.page !== PAGE.KEYBOARD) return { ...no('picker.reasons.mediaNoModifiers'), pressed };
  return { ok: true, pressed, reason: null };
}

/** The hold side shows its modifier chips: it holds a key or a modifier (not empty, not a layer). */
export const holdChipsOffered = (p) => holdKeyOf(p?.hold) !== null;

/** Throws RangeError if the chip is disabled; the hold is normalised (no modifier left on a modifier key: mod-tap again). */
export function toggleHoldModifier(p, mod) {
  const s = holdModifierStatus(p, mod);
  if (!s.ok) throw fail(s);
  const key = holdKeyOf(p.hold);
  const set = new Set(key.mods);
  if (set.has(mod)) set.delete(mod);
  else set.add(mod);
  return { ...p, hold: normalizeHold({ ...key, mods: KEY_MODIFIERS.filter((m) => set.has(m)) }) };
}

/** Throws RangeError if the chip is disabled. */
export function toggleModifier(p, mod) {
  const s = modifierStatus(p, mod);
  if (!s.ok) throw fail(s);
  const set = new Set(p.mods);
  if (set.has(mod)) set.delete(mod);
  else set.add(mod);
  return { ...p, mods: KEY_MODIFIERS.filter((m) => set.has(m)) };
}

/** Slot ✕: clearing the tap gives "no action"; clearing the hold makes it a plain key (a double tap is kept: `assignKeyPair`). */
export function clearSlot(p, slot) {
  if (slot === 'hold') return { ...p, hold: null };
  return { supported: true, tap: { type: 'none' }, mods: [], hold: null };
}

/** « Transparent » or « No action »: possible here? */
export function specialStatus(kind, ctx = {}) {
  if (kind === 'trans' && ctx.layer === 0) return no('picker.reasons.transOnBaseLayer');
  if (kind !== 'trans' && kind !== 'none') return no('picker.reasons.unknownAction');
  return ok;
}

export function setSpecial(_p, kind, ctx = {}) {
  const s = specialStatus(kind, ctx);
  if (!s.ok) throw fail(s);
  return { supported: true, tap: { type: kind }, mods: [], hold: null };
}

/** Slot content: `{ label, title, empty }` (keyboard view labels). */
export function slotView(p, slot, { debug = false } = {}) {
  if (slot === 'hold') {
    if (!hasHold(p)) return { label: '', title: t('picker.slot.holdEmpty'), empty: true };
    if (isKeyHoldPicker(p)) {
      const { page, usage, mods } = p.hold;
      const name = usageNameOf(page, usage);
      const label = comboLabel(mods, name);
      const shown = page === PAGE.CONSUMER ? t('picker.mediaTitle', { name: usageHint(name)[0] ?? label }) : label;
      return { label: debug ? [...mods, name].join('+') : label, title: t('picker.slot.keyHoldTitle', { key: shown }), empty: false };
    }
    if (isModTapPicker(p)) {
      const label = plainUsageName(p.hold);
      return { label: debug ? p.hold : label, title: t('picker.slot.modTitle', { mod: label }), empty: false };
    }
    return { label: t('picker.layerTile.label', { layer: p.hold }), title: t('picker.slot.layerTitle', { layer: p.hold }), empty: false };
  }
  const tap = p?.tap;
  if (!tap) return { label: '', title: t('picker.slot.empty'), empty: true };
  switch (tap.type) {
    case 'usage': {
      const name = usageNameOf(tap.page, tap.usage);
      const label = plainUsageName(name);
      const hint = usageHint(name)[0] ?? label;
      const shown = tap.page === PAGE.CONSUMER ? t('picker.mediaTitle', { name: hint }) : hint;
      return { label: debug ? name : label, title: `${shown}${debug ? ` · ${tap.page.toString(16).padStart(2, '0')}:${tap.usage.toString(16).padStart(2, '0')}` : ''}`, empty: false };
    }
    case 'layer':
      return { label: layerActionLabel(tap.action, tap.layer), title: layerActionTitle(tap.action, tap.layer), empty: false };
    case 'trans':
      return { label: t('picker.slot.transLabel'), title: t('picker.slot.transTitle'), empty: false };
    case 'none':
      return { label: '—', title: t('picker.slot.noneTitle'), empty: false };
    default:
      return { label: '', title: t('picker.slot.empty'), empty: true };
  }
}

/**
 * Writes the picker state to key `index` of layer `layer` (main action; an
 * existing double tap is kept, see `assignKeyPair`).
 * Same action as the target: target unchanged (same object). Same action as
 * the read: the read bytes are reused as is (never re-encoded).
 * Otherwise `setKeyPair` (whitelist). Throws a readable RangeError.
 */
export function assignKeyPicker(reference, target, layer, index, p) {
  return assignKeyPair(reference, target, layer, index, { main: p });
}

// ---------------------------------------------------------------------------
// Double tap (TYPE 0x10 wrapper)
// ---------------------------------------------------------------------------

/** Wire record (key `index`) and second-set record (0x52 + index) of a layer, or null. */
export function keyRecords(profile, layer, index) {
  const records = profile?.layer(layer)?.records ?? [];
  const find = (i) => records.find((r) => r.index === i) ?? null;
  return { wire: find(index), shadow: find(secondSlotIndex(index)) };
}

/** Wire action without its double-tap wrapper (the action itself otherwise). */
export function mainActionOf(action) {
  return unwrapDoubleTap(action) ?? action;
}

/** Double-tap slot state of key `index` (see the module header). */
export function doubleTapOf({ reference, target, layer, index }) {
  const ctx = { layer, layerIndices: target?.layerIndices ?? [] };
  const mk = (status, reason = null, picker = null) => ({ status, picker, reason });
  const { wire, shadow } = keyRecords(target, layer, index);
  // Only where the keyboard itself holds the second set: the plan never adds records.
  if (!wire || !shadow || !keyRecords(reference, layer, index).shadow) {
    const layers = (reference?.layers ?? []).filter((l) => l.records.some((r) => r.kind === 'second')).map((l) => l.index);
    return mk('unavailable', layers.length ? t('picker.reasons.doubleUnavailable', { layers: layers.join(', ') }) : t('picker.reasons.doubleUnavailableNowhere'));
  }
  const sh = actionOf(shadow);
  if (isNoneAction(sh)) {
    return pickerFromAction(mainActionOf(actionOf(wire)), ctx).supported ? mk('empty') : mk('locked', t('picker.reasons.doubleMainUnsupported'));
  }
  const d = decodeAction(sh);
  // Editable exactly when writable: the second-set gate, judged with the default term (a term
  // out of range only blocks until a new delay is chosen, see `keyDelayOf`). A hold-tap inner is
  // the double tap (tap side) with its tap-hold (hold side).
  const normalized = d.behaviour === 'double_tap' && d.known ? withTappingTerm(sh, DEFAULT_TAPPING_TERM_MS) : null;
  const inner = normalized && writableSecondSlotActionProblems(normalized, ctx).length === 0 ? unwrapDoubleTap(normalized) : null;
  const picker = inner && inner[0] !== BEHAVIOUR.TRANS ? pickerFromAction(inner, ctx) : null;
  if (!picker?.supported) return mk('unsupported', t('picker.reasons.doubleUnsupported'));
  if (!pickerFromAction(mainActionOf(actionOf(wire)), ctx).supported) return mk('locked', t('picker.reasons.doubleMainUnsupported'), picker);
  return mk('set', null, picker);
}

export const doubleTapAvailable = (dt) => dt?.status === 'empty' || dt?.status === 'set';

/**
 * Can a tile fill the « Double tap » slot? Same tiles as a plain tap; with a
 * tap-hold, only a key of the keyboard page (no media key: the second-set
 * gate refuses a consumer tap side).
 */
export function doubleTileStatus(dt, tile, ctx = {}) {
  if (!doubleTapAvailable(dt)) return { ok: false, reason: dt?.reason ?? t('picker.reasons.doubleUnavailableNowhere') };
  if (hasHold(dt.picker) && tile.type !== 'usage') {
    if (tile.type === 'layer' && ctx.layerIndices && !ctx.layerIndices.includes(tile.layer)) return no('picker.reasons.layerMissing', { layer: tile.layer });
    return no(tile.type === 'layer' ? 'picker.reasons.layerWithTapHold' : 'picker.reasons.shortcutWithTapHold');
  }
  if (hasHold(dt.picker) && tile.page !== PAGE.KEYBOARD) return no('picker.reasons.mediaWithTapHold');
  return tileStatus(dt.picker ?? { ...EMPTY }, tile, 'tap', ctx);
}

/** New double-tap picker after choosing `tile` (throws RangeError if refused). */
export function applyDoubleTile(dt, tile, ctx = {}) {
  const s = doubleTileStatus(dt, tile, ctx);
  if (!s.ok) throw s.code ? fail(s) : localizedError(RangeError, 'picker.reasons.doubleUnavailableNowhere');
  return applyTile(dt.picker ?? { ...EMPTY }, tile, 'tap', ctx);
}

/** Modifier chip of the « Double tap » slot. */
export function doubleModifierStatus(dt, mod) {
  const pressed = Boolean(dt?.picker?.mods?.includes(mod));
  if (!doubleTapAvailable(dt)) return { ok: false, pressed, reason: dt?.reason ?? t('picker.reasons.doubleUnavailableNowhere') };
  if (dt.picker?.tap?.type !== 'usage') return { ...no('picker.reasons.chooseDoubleFirst'), pressed };
  if (hasHold(dt.picker) && KEY_MODIFIERS.includes(mod)) return { ...no('picker.reasons.tapHoldTakesNoModifier'), pressed };
  return modifierStatus(dt.picker, mod);
}

export function toggleDoubleModifier(dt, mod) {
  const s = doubleModifierStatus(dt, mod);
  if (!s.ok) throw s.code ? fail(s) : localizedError(RangeError, 'picker.reasons.doubleUnavailableNowhere');
  return toggleModifier(dt.picker, mod);
}

// ---------------------------------------------------------------------------
// Tap-hold (hold side of the second-set pair, see the module header)
// ---------------------------------------------------------------------------

/** The « Tap-hold » slot is offered with an editable « Double tap » slot. */
export const tapHoldAvailable = (dt) => doubleTapAvailable(dt);

/** Can a tile fill the « Tap-hold » slot? Same tiles as « Hold » (MO layer, one modifier key, key or shortcut). */
export function tapHoldTileStatus(dt, tile, ctx = {}) {
  if (!tapHoldAvailable(dt)) return { ok: false, reason: dt?.reason ?? t('picker.reasons.doubleUnavailableNowhere') };
  const tap = dt.picker?.tap;
  // No double tap: a tap-hold alone would be written like a double tap (§9.2), never invented here.
  if (!tap || tap.type === 'none') return no('picker.reasons.tapHoldNeedsDouble');
  if (tap.type !== 'usage') return no('picker.reasons.tapHoldNeedsKey');
  if (tap.page !== PAGE.KEYBOARD) return no('picker.reasons.tapHoldNeedsKeyboardKey');
  if (tile.type === 'layer' && ctx.layerIndices && !ctx.layerIndices.includes(tile.layer)) return no('picker.reasons.layerMissing', { layer: tile.layer });
  if (!HOLD_TILE_TYPES.has(tile.type)) return no('picker.reasons.tapHoldLayerOnly');
  if (tile.type === 'layer' && (tile.action ?? 'mo') !== 'mo') return no('picker.reasons.tapHoldMoOnly');
  if (tile.type !== 'layer' && isHoldRefusedUsage(tile.page, tile.usage)) return no('picker.reasons.tapHoldPower');
  if (dt.picker.mods.length) return no('picker.reasons.tapHoldNoModifiers');
  return ok;
}

/**
 * Why the double tap keeps any tap-hold out, whatever the tile: 'missing' (no
 * double tap), 'notKey' (a layer), 'media' (not a keyboard key), 'modifiers'
 * (combined with modifiers); null when the slot is not offered or the double
 * tap allows a tap-hold. Same tests as `tapHoldTileStatus` (which checks the
 * modifiers after the tile itself, so its tooltips are unchanged).
 */
export function tapHoldDoubleBlocker(dt) {
  if (!tapHoldAvailable(dt)) return null;
  const tap = dt.picker?.tap;
  if (!tap || tap.type === 'none') return 'missing';
  if (tap.type !== 'usage') return 'notKey';
  if (tap.page !== PAGE.KEYBOARD) return 'media';
  if (dt.picker.mods?.length) return 'modifiers';
  return null;
}

/** New double-tap picker with `tile` as its tap-hold (throws RangeError if refused). */
export function applyTapHoldTile(dt, tile, ctx = {}) {
  const s = tapHoldTileStatus(dt, tile, ctx);
  if (!s.ok) throw s.code ? fail(s) : localizedError(RangeError, 'picker.reasons.doubleUnavailableNowhere');
  return { ...dt.picker, supported: true, hold: holdFromTile(tile, dt.picker.hold) };
}

/** Modifier chip of the « Tap-hold » slot (same rules as `holdModifierStatus`). */
export function tapHoldModifierStatus(dt, mod) {
  const pressed = Boolean(isHoldKey(dt?.picker?.hold) && dt.picker.hold.mods.includes(mod));
  if (!tapHoldAvailable(dt)) return { ok: false, pressed, reason: dt?.reason ?? t('picker.reasons.doubleUnavailableNowhere') };
  if (!hasHold(dt.picker)) return { ...no('picker.reasons.chooseTapHoldFirst'), pressed };
  return holdModifierStatus(dt.picker, mod);
}

/** New double-tap picker with the chip toggled on its tap-hold (throws RangeError if disabled). */
export function toggleTapHoldModifier(dt, mod) {
  const s = tapHoldModifierStatus(dt, mod);
  if (!s.ok) throw s.code ? fail(s) : localizedError(RangeError, 'picker.reasons.doubleUnavailableNowhere');
  return toggleHoldModifier(dt.picker, mod);
}

/** The double-tap picker without its tap-hold (the second set goes back to the wrapped plain double tap). */
export function clearTapHold(dt) {
  if (!tapHoldAvailable(dt) || !dt.picker) throw localizedError(RangeError, 'picker.reasons.doubleUnavailableNowhere');
  return { ...dt.picker, hold: null };
}

/**
 * Inner action bytes for a picker: the bytes of `candidates` (current target,
 * then read) whose editor state is the same, else a fresh encoding.
 */
function innerBytes(picker, ctx, candidates) {
  const ed = pickerToEditorState(picker);
  if (!ed) throw localizedError(RangeError, 'picker.errors.noAction');
  for (const c of candidates) {
    if (!c) continue;
    const cur = editorStateFromAction(c.action, c.ctx);
    if (cur.supported && sameEditorState(cur, ed)) return c.action;
  }
  return buildAction(ed, ctx);
}

// ---------------------------------------------------------------------------
// Delay (per-key tapping term)
// ---------------------------------------------------------------------------

/** Term fields of a key's records: wire wrapper, hold-tap (bare or wrapped), second-set wrapper; null when absent. */
function termsOf(wire, shadow) {
  const w = wire ? actionOf(wire) : null;
  const sh = shadow ? actionOf(shadow) : null;
  return { wire: w ? doubleTapTermOf(w) : null, hold: w ? holdTapTermOf(w) : null, shadow: sh ? doubleTapTermOf(sh) : null };
}

/** Term of the hold-tap inside the second-set wrapper (double tap + tap-hold), or null. */
const shadowHoldTermOf = (shadow) => (shadow ? holdTapTermOf(actionOf(shadow)) : null);

/** Term shown for a key: the wire's (wrapper, else hold-tap), else the second set's; null if none. */
const termValue = (terms) => terms.wire ?? terms.hold ?? terms.shadow;

/**
 * Profile on which the editability of key `index`'s delay is judged: `target`
 * itself when every term field is writable, else `target` with the key's term
 * fields set to the default (a term read outside 100..1000 ms only blocks
 * until a new delay is chosen), or null when even that is refused.
 */
function delayProbe(target, layer, index) {
  const { wire, shadow } = keyRecords(target, layer, index);
  const terms = termsOf(wire, shadow);
  if ([terms.wire, terms.hold, terms.shadow, shadowHoldTermOf(shadow)].every((x) => x === null || isWritableTerm(x))) return target;
  try {
    const sh = shadow ? actionOf(shadow) : null;
    return setKeyPair(target, layer, index, {
      wire: withTappingTerm(actionOf(wire), DEFAULT_TAPPING_TERM_MS),
      shadow: sh && isDoubleTapWrapper(sh) ? withTappingTerm(sh, DEFAULT_TAPPING_TERM_MS) : null,
    });
  } catch {
    return null;
  }
}

/** Delay of key `index` (see the module header). */
export function keyDelayOf({ reference, target, layer, index }) {
  const { wire, shadow } = keyRecords(target, layer, index);
  const terms = termsOf(wire, shadow);
  const value = termValue(terms);
  const ref = keyRecords(reference, layer, index);
  const readValue = termValue(termsOf(ref.wire, ref.shadow));
  // The tap-hold's hold-tap term (inside the second set) counts too: it must equal the others.
  const present = [terms.wire, terms.hold, terms.shadow, shadowHoldTermOf(shadow)].filter((x) => x !== null);
  const base = {
    available: value !== null,
    value,
    readValue,
    hold: terms.hold !== null,
    double: terms.wire !== null || terms.shadow !== null,
    terms,
    consistent: new Set(present).size <= 1,
    outOfRange: present.some((x) => !isWritableTerm(x)),
  };
  if (!base.available) return { ...base, editable: false, reason: t('picker.reasons.delayNoHold') };
  const ctx = { layer, layerIndices: target?.layerIndices ?? [] };
  // Read-only content (unknown wire, unsupported hold-tap, tap-hold double tap): never re-termed.
  // An out-of-range term alone does not block: judged with the default term (`delayProbe`).
  const probe = delayProbe(target, layer, index);
  if (!probe) return { ...base, editable: false, reason: t('picker.reasons.delayReadOnly') };
  const probeWire = actionOf(keyRecords(probe, layer, index).wire);
  const mainOk = pickerFromAction(mainActionOf(probeWire), ctx).supported && (!isDoubleTapWrapper(probeWire) || decodeAction(probeWire).known);
  const dt = base.double ? doubleTapOf({ reference, target: probe, layer, index }).status : 'set';
  if (!mainOk || dt !== 'set') return { ...base, editable: false, reason: t('picker.reasons.delayReadOnly') };
  return { ...base, editable: true, reason: null };
}

/** Writes key `index` and its double tap (see the module header). */
export function assignKeyPair(reference, target, layer, index, { main = null, mainAction = null, double = undefined, delay = undefined }) {
  if (delay !== undefined && !isWritableTerm(delay)) {
    // Not a number: no value in the message; a decimal: « not a whole number »; else out of range.
    const key = !Number.isFinite(delay) ? 'delayInvalid' : Number.isInteger(delay) ? 'delayRange' : 'delayWhole';
    throw localizedError(RangeError, `picker.errors.${key}`, { value: String(delay), min: TAPPING_TERM_MIN, max: TAPPING_TERM_MAX });
  }
  const ctx = { layer, layerIndices: target.layerIndices };
  const refCtx = { layer, layerIndices: reference?.layerIndices ?? [] };
  const cur = keyRecords(target, layer, index);
  const ref = keyRecords(reference, layer, index);
  if (!cur.wire) throw localizedError(RangeError, 'errors.profile.recordMissing', { index: index.toString(16).padStart(2, '0') });
  const curWire = actionOf(cur.wire);
  const refWire = ref.wire ? actionOf(ref.wire) : null;
  // A malformed or unknown 0x10 wire cannot be re-wrapped: refuse with a clear reason.
  if (isDoubleTapWrapper(curWire) && !decodeAction(curWire).known && (main || mainAction || double !== undefined || delay !== undefined)) {
    throw localizedError(RangeError, 'picker.reasons.doubleMainUnsupported');
  }
  // One term for every term field of the key: the new delay, else the current one (see the module header).
  // The read key's term only when writable: an out-of-range read value never comes back on a new hold or double tap.
  const readTerm = termValue(termsOf(ref.wire, ref.shadow));
  const term = delay ?? termValue(termsOf(cur.wire, cur.shadow)) ?? (isWritableTerm(readTerm) ? readTerm : null) ?? DEFAULT_TAPPING_TERM_MS;
  const option = (action, c) => (action ? { action: mainActionOf(action), ctx: c } : null);
  const mainInner = withTappingTerm(mainAction ?? (main ? innerBytes(main, ctx, [option(curWire, ctx), option(refWire, refCtx)]) : mainActionOf(curWire)), term);
  const curShadow = cur.shadow ? actionOf(cur.shadow) : null;
  const refShadow = ref.shadow ? actionOf(ref.shadow) : null;
  let shadow = curShadow;
  if (double === null) {
    // Only an editable double tap is cleared (its tap-hold with it): read-only or unknown content is never overwritten.
    const status = doubleTapOf({ reference, target, layer, index }).status;
    if (status !== 'set' && status !== 'empty') throw localizedError(RangeError, 'picker.reasons.doubleUnsupported');
    shadow = curShadow && !isNoneAction(curShadow) ? encodeNone() : curShadow;
  } else if (double !== undefined) {
    if (!cur.shadow || !ref.shadow) throw localizedError(RangeError, 'picker.reasons.doubleUnavailableNowhere');
    const dtOption = (action, c) => (action && isDoubleTapWrapper(action) ? { action: unwrapDoubleTap(action), ctx: c } : null);
    // A `hold` on the double-tap picker is the tap-hold: hold-tap inner, its term set to the key's.
    const inner = innerBytes(double, ctx, [dtOption(curShadow, ctx), dtOption(refShadow, refCtx)]);
    shadow = withTappingTerm(encodeDoubleTapWrapper(inner, term), term);
  } else if (curShadow && doubleTapTermOf(curShadow) !== null && [doubleTapTermOf(curShadow), holdTapTermOf(curShadow)].some((x) => x !== null && x !== term)) {
    // Unchanged double tap: only its terms (wrapper, and the hold-tap of a tap-hold) follow the key's, and only when it is editable here
    // (judged with the default term when the current one is out of range, see `delayProbe`).
    const probe = delayProbe(target, layer, index);
    if (probe && doubleTapOf({ reference, target: probe, layer, index }).status === 'set') shadow = withTappingTerm(curShadow, term);
  }
  // NayaCore wraps both outputs of a key with a double tap, never one alone.
  const wrapped = Boolean(shadow) && isDoubleTapWrapper(shadow);
  const wire = wrapped ? encodeDoubleTapWrapper(mainInner, term) : mainInner;
  const same = (a, b) => Boolean(a) === Boolean(b) && (!a || bytesEqual(a, b));
  if (same(wire, curWire) && same(shadow, curShadow)) return target;
  // Back to the read state: the read records themselves (nothing to write).
  if (same(wire, refWire) && same(shadow, refShadow)) {
    const next = target.clone();
    const l = next.layer(layer);
    l.records = l.records.map((r) => (r.index === index ? ref.wire : cur.shadow && r.index === cur.shadow.index ? ref.shadow : r));
    return next;
  }
  return setKeyPair(target, layer, index, { wire, shadow: same(shadow, curShadow) ? null : shadow });
}

// ---------------------------------------------------------------------------
// Drag and drop of a library tile onto a board key
// ---------------------------------------------------------------------------

const KEY_INDICES = new Set(KEY_LAYOUT.map((k) => k.index));
const REFUSED = Object.freeze({ ok: false, reason: null });

/**
 * Can `tile` be dropped on key `index` of layer `layer`? Same rule as a click
 * on the tile once the key is selected: the « Tap » slot of the key's picker
 * (`tileStatus`). Refused without a reason when nothing can be edited, when
 * `index` is not a board key (module slots are read-only) or when the record
 * is missing from the layer.
 */
export function tileDropStatus({ target, layer, index, tile, editable = true }) {
  if (!editable || !target || !tile || !KEY_INDICES.has(index)) return REFUSED;
  const rec = target.layer(layer)?.records.find((r) => r.index === index);
  if (!rec) return REFUSED;
  const ctx = { layer, layerIndices: target.layerIndices };
  return tileStatus(pickerFromAction(mainActionOf(actionOf(rec)), ctx), tile, 'tap', ctx);
}
