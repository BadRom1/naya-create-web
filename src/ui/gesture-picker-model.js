/**
 * @module ui/gesture-picker-model
 *
 * DOM-free model of the graphical picker for module gestures (Modules tab):
 * the Keymap action library in a « gesture » context. Tested under Node;
 * `gesture-picker-view.js` and `action-picker-view.js` only render.
 *
 * Rules:
 * - the picker only offers what the gesture model writes today
 *   (`GESTURE_KINDS`): key, combination (left modifiers), mouse button M1 to
 *   M4, no action, and on a combinable axis the combined values of
 *   `combinedOptions()` (both halves at once). No layer, no hold, no
 *   transparent: those tabs and tiles are not in the gesture catalogue;
 * - writes only go through the existing model functions
 *   (`applyGestureEdit`, `applyCombinedValue`, `clearGesture`; « Restore »
 *   is `restoreGesture`, called by `app.js`: on a combinable axis it puts
 *   back both halves together when one alone would leave a refused or
 *   half-swapped pair, `half.restoreBoth`): same bytes, same checks, an unmodified slot is never
 *   re-encoded;
 * - a locked gesture or half stays locked; a `combinedOnly` half (Tune 0x14)
 *   only accepts a combined value, as in the old editor;
 * - « Invert direction » switch (combinable axis holding a catalogue value):
 *   rewrites both halves with the actions swapped (NayaFlow's
 *   `module_bindings.invert`), EXPERIMENTAL: an inverted pair has never been
 *   seen written. On the Tune dial (`experimentalCombined`) every combined
 *   value is EXPERIMENTAL, in either direction (never captured there); per-half
 *   keys stay editable alone. Choosing the axis's current value again keeps its direction
 *   (nothing changes); choosing another value writes it in NayaFlow's
 *   direction (switch off).
 *
 * Picker state: `{ supported, tap, mods }` with `tap` =
 * `{ type: 'usage', page, usage }` | `{ type: 'mouse', button }` |
 * `{ type: 'none' }` | null (non-representable action), `mods` = left
 * modifiers (`EDITOR_MODIFIERS`).
 *
 * Context (`gestureContext`): `{ config, slot, gesture, half }`, where
 * `gesture` and `half` come from `gestureModel` (labels, `readonly`,
 * `combinable`, `combinedSelected`, `editable`, `combinedOnly`).
 *
 * Public API:
 * - `GESTURE_PICKER_TABS`: tab keys, in order.
 * - `gesturePickerCatalog() → { tabs, tiles }` (same shape as `pickerCatalog`);
 *   extra tile types: `mouse` (`button`) and `combined` (`value`: catalogue key or `COMBINED_NONE`).
 * - `gesturePickerFromAction(action) → picker`; `gesturePickerToEditorState(picker)`.
 * - `gestureContext({ reference, target, configIndex, slot }) → ctx | null`.
 * - `gestureTileStatus(picker, tile, ctx) → { ok, reason }`; `isCurrentGestureTile(picker, tile, ctx)`.
 * - `gestureModifierStatus(picker, mod, ctx) → { ok, pressed, reason }`.
 * - `gestureClearStatus(ctx)`. Tiles (key, shortcut, mouse) and « Clear » on a
 *   half whose other half holds a movement, scroll or LED action (part of a
 *   combined value, `half.clearsPartner`) stay usable and carry a `note`
 *   (`partnerClearsNote(ctx)`): the other direction is cleared with them.
 * - `gestureInvertStatus(ctx) → { ok, reason, shown, on }`: « Invert direction »
 *   switch (`shown`: the axis holds a catalogue value; `on`: inverted).
 * - `applyGestureInvert(reference, target, configIndex, slot, inverted) → Profile`.
 * - `NO_GESTURE_PICKER`: frozen state with nothing chosen.
 * - `applyGestureTile(reference, target, configIndex, slot, tile) → Profile`.
 * - `toggleGestureModifier(reference, target, configIndex, slot, mod) → Profile`.
 * - `clearGestureSlot(reference, target, configIndex, slot) → Profile`.
 * - `gestureSlotView(picker, ctx, { debug }) → { label, title, empty, iconPicker }`.
 * - `gestureHalfName(ctx)`: "Pinch and spread, pinch (2 fingers)".
 * - `defaultGestureSlot(group)`, `resolveGestureSelection(params)`: gesture selected by default.
 * - `gestureNavigation({ reference, target, configIndex, groupKey, slot }) → { group, selection, focusId } | null`:
 *   a Track button of the drawing that leads to another sub-tab.
 * - `gestureEditStep(params) → { status, next, error, label(), announce() }` (`axis`:
 *   the edit concerns the whole axis, e.g. the invert switch): the
 *   immediate-apply path of `app.js` (selection, displayed group, editable, history
 *   label and announcement), without DOM. When the edit also cleared the other
 *   half (pair-only, `half.clearsPartner`), label and announcement say so.
 * All writing functions throw a readable `RangeError` and return the target
 * itself (same object) when nothing changes.
 */

import { PAGE } from '../protocol/hid.js';
import { actionOf, isNoneAction } from '../protocol/records.js';
import { toHex } from '../protocol/bytes.js';
import { COMBINED_VALUES } from '../model/module-settings.js';
import { EDITOR_MODIFIERS, MOUSE_BUTTONS, editorStateFromAction } from './editor-model.js';
import { pickerCatalog } from './action-picker-model.js';
import { COMBINED_NONE, applyCombinedValue, applyGestureEdit, clearGesture, combinedOptions, gestureModel, setCombinedInverted } from './module-editor-model.js';
import { getLocale, localizedError, t } from '../i18n/index.js';

const tab = (key, labelKey) => ({ key, get label() { return t(labelKey); } });

/** Gesture tabs: the Keymap ones without « Layers », then « Mouse » and « Both directions ». */
export const GESTURE_PICKER_TABS = Object.freeze(['basic', 'extended', 'shortcuts', 'mouse', 'both']);

const MOUSE_KEYS = { 1: 'm1', 2: 'm2', 4: 'm3', 8: 'm4' };

function mouseTile(b) {
  const name = MOUSE_KEYS[b.mask] ?? `mask${b.mask}`;
  return {
    id: `m-${b.mask}`,
    type: 'mouse',
    tab: 'mouse',
    group: 'mouse',
    button: b.mask,
    wide: true,
    raw: `M${Math.log2(b.mask) + 1}`,
    label: t(`gesturePicker.mouse.${name}.label`),
    sub: t(`gesturePicker.mouse.${name}.sub`),
    title: b.label,
    code: `0f 08 03 … ${b.mask.toString(16).padStart(2, '0')}`,
    keywords: t('gesturePicker.mouse.keywords'),
  };
}

function combinedTile(o) {
  const v = o.key === COMBINED_NONE ? null : COMBINED_VALUES[o.key];
  return {
    id: `c-${o.key}`,
    type: 'combined',
    tab: 'both',
    group: 'both',
    value: o.key,
    wide: true,
    raw: v ? v.nayaflow : 'none',
    label: o.label,
    sub: t(v ? 'gesturePicker.combined.sub' : 'gesturePicker.combined.noneSub'),
    title: t(v ? 'gesturePicker.combined.title' : 'gesturePicker.combined.noneTitle', { label: o.label }),
    code: v ? v.nayaflow : '07 00 · 07 00',
    keywords: t('gesturePicker.combined.keywords'),
  };
}

const catalogCache = new Map();

/** Gesture library catalogue (cached per locale: it does not depend on the profile). */
export function gesturePickerCatalog() {
  const locale = getLocale();
  if (catalogCache.has(locale)) return catalogCache.get(locale);
  const base = pickerCatalog({ layerIndices: [] });
  const byKey = new Map(base.tabs.map((tb) => [tb.key, tb]));
  const tabs = GESTURE_PICKER_TABS.map((key) => {
    if (key === 'mouse') return { ...tab('mouse', 'gesturePicker.tabs.mouse'), groups: [{ key: 'mouse', label: t('gesturePicker.groups.mouse'), tiles: MOUSE_BUTTONS.map(mouseTile) }] };
    if (key === 'both') return { ...tab('both', 'gesturePicker.tabs.both'), groups: [{ key: 'both', label: t('gesturePicker.groups.both'), tiles: combinedOptions().map(combinedTile) }] };
    return byKey.get(key);
  });
  const catalog = { tabs, tiles: tabs.flatMap((tb) => tb.groups.flatMap((g) => g.tiles)) };
  catalogCache.set(locale, catalog);
  return catalog;
}

// ---------------------------------------------------------------------------
// Picker state
// ---------------------------------------------------------------------------

/** State with nothing chosen (frozen, shared: never mutated). */
export const NO_GESTURE_PICKER = Object.freeze({ supported: false, tap: null, mods: Object.freeze([]) });
const EMPTY = NO_GESTURE_PICKER;

/** Picker state for a gesture slot's action (through the gesture editor model). */
export function gesturePickerFromAction(action) {
  if (!action) return EMPTY;
  const ed = editorStateFromAction(action, { gesture: true });
  if (!ed.supported || !ed.kind) return EMPTY;
  switch (ed.kind) {
    case 'key':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [] };
    case 'combo':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [...ed.mods] };
    case 'mouse':
      return { supported: true, tap: { type: 'mouse', button: ed.button }, mods: [] };
    case 'none':
      return { supported: true, tap: { type: 'none' }, mods: [] };
    default:
      return EMPTY;
  }
}

/** Gesture editor state (`GESTURE_KINDS`) for a picker state; null if nothing is chosen. */
export function gesturePickerToEditorState(p) {
  const tap = p?.tap;
  switch (tap?.type) {
    case 'usage':
      return p.mods.length
        ? { kind: 'combo', page: tap.page, usage: tap.usage, mods: EDITOR_MODIFIERS.filter((m) => p.mods.includes(m)) }
        : { kind: 'key', page: tap.page, usage: tap.usage, mods: [] };
    case 'mouse':
      return { kind: 'mouse', button: tap.button, mods: [] };
    case 'none':
      return { kind: 'none', mods: [] };
    default:
      return null;
  }
}

const recordOf = (profile, configIndex, slot) => profile?.moduleConfig(configIndex)?.records.find((r) => r.index === slot) ?? null;

/** Picker state of a slot in a profile. */
export function gesturePickerOf(profile, configIndex, slot) {
  const rec = recordOf(profile, configIndex, slot);
  return gesturePickerFromAction(rec ? actionOf(rec) : null);
}

/**
 * Gesture and half displayed for `slot` (from `gestureModel`), or null if the
 * slot is not shown (hidden, or not a gesture of this config).
 */
export function gestureContext({ reference, target, configIndex, slot }) {
  if (!reference || !target || slot === null || slot === undefined) return null;
  for (const group of gestureModel({ reference, target, configIndex }).groups) {
    for (const gesture of group.gestures) {
      const half = gesture.halves.find((x) => x.slot === slot);
      if (half) return { config: configIndex, slot, group, gesture, half };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Compatibility
// ---------------------------------------------------------------------------

const ok = { ok: true, reason: null };
/**
 * Usable, with a `note` (tooltip) when a key, shortcut, mouse button or « No
 * action » on this half also clears the other half (`half.clearsPartner`).
 */
const okClearing = (ctx) => (ctx.half.clearsPartner ? { ok: true, reason: null, note: partnerClearsNote(ctx) } : ok);

/**
 * Text warning that choosing a key, shortcut, mouse button or « No action »
 * on this half clears the other direction (part of a combined value), or null.
 */
export function partnerClearsNote(ctx) {
  const other = ctx?.half?.clearsPartner;
  return other ? t('gesturePicker.view.clearsPartner', { other: other.label }) : null;
}
// Translated reason (displayed text) and code, to throw a translatable error.
const no = (code, params = {}) => ({ ok: false, reason: t(code, params), code, params });
const fail = (s) => localizedError(RangeError, s.code, s.params);

/** Why nothing can be written to this half (or null). */
function lockedStatus(ctx) {
  if (!ctx?.half) return no('gesturePicker.reasons.chooseGesture');
  if (ctx.gesture.readonly || ctx.half.readonly) return no('gesturePicker.reasons.locked');
  return null;
}

/** Can this tile be applied to the selected gesture half? */
export function gestureTileStatus(_p, tile, ctx) {
  const locked = lockedStatus(ctx);
  if (locked) return locked;
  switch (tile?.type) {
    case 'combined':
      return ctx.gesture.combinable ? ok : no('gesturePicker.reasons.notTwoWay');
    case 'usage':
    case 'shortcut':
    case 'mouse':
      if (ctx.half.combinedOnly) return no('gesturePicker.reasons.combinedOnly');
      if (!ctx.half.editable) return no('gesturePicker.reasons.locked');
      return okClearing(ctx);
    case 'layer':
      return no('gesturePicker.reasons.noLayer');
    default:
      return no('picker.reasons.unknownAction');
  }
}

/** The tile is the current action of the half (or, for a combined value, of the whole axis). */
export function isCurrentGestureTile(p, tile, ctx) {
  if (!ctx?.half || !tile) return false;
  if (tile.type === 'combined') return ctx.gesture.combinable && ctx.gesture.combinedSelected === tile.value;
  const tap = p?.tap;
  if (!tap) return false;
  switch (tile.type) {
    case 'usage':
      return tap.type === 'usage' && tap.page === tile.page && tap.usage === tile.usage && p.mods.length === 0;
    case 'shortcut':
      return tap.type === 'usage' && tap.page === tile.page && tap.usage === tile.usage && p.mods.join() === EDITOR_MODIFIERS.filter((m) => tile.mods.includes(m)).join();
    case 'mouse':
      return tap.type === 'mouse' && tap.button === tile.button;
    default:
      return false;
  }
}

/** Modifier chip: pressed, and usable? */
export function gestureModifierStatus(p, mod, ctx) {
  const pressed = Boolean(p?.mods?.includes(mod));
  const locked = lockedStatus(ctx);
  if (locked) return { ...locked, pressed };
  if (ctx.half.combinedOnly) return { ...no('gesturePicker.reasons.combinedOnly'), pressed };
  if (!ctx.half.editable) return { ...no('gesturePicker.reasons.locked'), pressed };
  if (!EDITOR_MODIFIERS.includes(mod)) return { ...no('picker.reasons.modifierNotOffered'), pressed };
  if (p?.tap?.type === 'mouse') return { ...no('gesturePicker.reasons.mouseNoModifiers'), pressed };
  if (p?.tap?.type !== 'usage') return { ...no('gesturePicker.reasons.chooseKeyFirst'), pressed };
  if (p.tap.page !== PAGE.KEYBOARD) return { ...no('picker.reasons.mediaNoModifiers'), pressed };
  return { ok: true, pressed, reason: null };
}

/** « Clear » (no action): offered where the old editor offered « Clear ». */
export function gestureClearStatus(ctx) {
  const locked = lockedStatus(ctx);
  if (locked) return locked;
  if (ctx.half.combinedOnly) return no('gesturePicker.reasons.combinedOnlyClear');
  if (!ctx.half.editable) return no('gesturePicker.reasons.locked');
  return okClearing(ctx);
}

/**
 * « Invert direction » switch: shown on a combinable axis that holds a
 * catalogue value (either direction), `on` when it is inverted. Usable unless
 * the gesture is locked.
 */
export function gestureInvertStatus(ctx) {
  const shown = Boolean(ctx?.gesture?.combinable && ctx.gesture.combined);
  const on = Boolean(shown && ctx.gesture.combined.inverted);
  const locked = lockedStatus(ctx);
  if (locked) return { ...locked, shown, on };
  if (!ctx.gesture.combinable) return { ...no('gesturePicker.reasons.notTwoWay'), shown, on };
  if (!shown) return { ...no('gesturePicker.reasons.invertNeedsValue'), shown, on };
  return { ...ok, shown, on };
}

// ---------------------------------------------------------------------------
// Transformations (through the existing gesture model)
// ---------------------------------------------------------------------------

function requireContext(reference, target, configIndex, slot) {
  const ctx = gestureContext({ reference, target, configIndex, slot });
  if (!ctx) throw localizedError(RangeError, 'modules.errors.slotNotEditable', { slot: Number(slot).toString(16) });
  return ctx;
}

/** Picker state after choosing a (non-combined) tile: a key keeps the modifiers (keyboard page). */
function pickTile(p, tile) {
  switch (tile.type) {
    case 'usage': {
      const mods = tile.page === PAGE.KEYBOARD && p?.tap?.type === 'usage' ? p.mods : [];
      return { supported: true, tap: { type: 'usage', page: tile.page, usage: tile.usage }, mods: [...mods] };
    }
    case 'shortcut':
      return { supported: true, tap: { type: 'usage', page: tile.page, usage: tile.usage }, mods: EDITOR_MODIFIERS.filter((m) => tile.mods.includes(m)) };
    case 'mouse':
      return { supported: true, tap: { type: 'mouse', button: tile.button }, mods: [] };
    default:
      throw localizedError(RangeError, 'picker.errors.unknownTile', { type: tile.type });
  }
}

/**
 * Applies a library tile to gesture slot `slot`. A combined value writes both
 * halves of the axis (`applyCombinedValue`); any other tile writes this half
 * (`applyGestureEdit`). Throws a readable RangeError if the tile is refused.
 */
export function applyGestureTile(reference, target, configIndex, slot, tile) {
  const ctx = requireContext(reference, target, configIndex, slot);
  const p = gesturePickerOf(target, configIndex, slot);
  const s = gestureTileStatus(p, tile, ctx);
  if (!s.ok) throw fail(s);
  if (tile.type === 'combined') {
    // The current value chosen again keeps its direction; another value goes out in NayaFlow's direction.
    const inverted = tile.value === ctx.gesture.combinedSelected && ctx.gesture.combinedInverted;
    return applyCombinedValue(reference, target, configIndex, ctx.gesture.key, tile.value, { inverted });
  }
  return applyGestureEdit(reference, target, configIndex, slot, gesturePickerToEditorState(pickTile(p, tile)));
}

/** Adds or removes a left modifier on the half's key (combination ↔ plain key). */
export function toggleGestureModifier(reference, target, configIndex, slot, mod) {
  const ctx = requireContext(reference, target, configIndex, slot);
  const p = gesturePickerOf(target, configIndex, slot);
  const s = gestureModifierStatus(p, mod, ctx);
  if (!s.ok) throw fail(s);
  const set = new Set(p.mods);
  if (set.has(mod)) set.delete(mod);
  else set.add(mod);
  const next = { ...p, mods: EDITOR_MODIFIERS.filter((m) => set.has(m)) };
  return applyGestureEdit(reference, target, configIndex, slot, gesturePickerToEditorState(next));
}

/** « Invert direction »: both halves of the axis rewritten, actions swapped (`inverted`) or in NayaFlow's direction. */
export function applyGestureInvert(reference, target, configIndex, slot, inverted) {
  const ctx = requireContext(reference, target, configIndex, slot);
  const s = gestureInvertStatus(ctx);
  if (!s.ok) throw fail(s);
  return setCombinedInverted(reference, target, configIndex, ctx.gesture.key, Boolean(inverted));
}

/** « Clear »: no action (`07 00`) on this half, as the old « Clear » button. */
export function clearGestureSlot(reference, target, configIndex, slot) {
  const ctx = requireContext(reference, target, configIndex, slot);
  const s = gestureClearStatus(ctx);
  if (!s.ok) throw fail(s);
  return clearGesture(reference, target, configIndex, slot);
}

/**
 * Content of the « Action » slot: `{ label, title, empty }` (labels from the
 * gesture model, those of the table) and `iconPicker`, the state given to
 * `pickerSlotIcon` (null: no icon).
 */
export function gestureSlotView(p, ctx, { debug = false } = {}) {
  if (!ctx?.half) return { label: '', title: t('gesturePicker.slot.empty'), empty: true, iconPicker: null };
  const label = debug ? ctx.half.action : ctx.half.plainAction;
  return { label, title: label, empty: false, iconPicker: p?.supported ? p : null };
}

/** Full name of a gesture half, e.g. "Pinch and spread, pinch (2 fingers)". */
export function gestureHalfName(ctx) {
  if (!ctx) return '';
  return ctx.half.label
    ? t('gesturePicker.view.halfName', { gesture: ctx.gesture.label, half: ctx.half.label, group: ctx.group.label })
    : t('gesturePicker.view.gestureName', { gesture: ctx.gesture.label, group: ctx.group.label });
}

/**
 * Name and action of a half in `target` (current locale; `tileId`: combined
 * value chosen; `axis`: whole-axis edit), or null. A whole-axis edit names the
 * gesture and its combined value, « direction inverted » when it is.
 */
function nameAndAction(reference, target, configIndex, slot, tileId, axis, debug) {
  const ctx = gestureContext({ reference, target, configIndex, slot });
  if (!ctx) return null;
  const tile = tileId ? gesturePickerCatalog().tiles.find((x) => x.id === tileId) : null;
  if (axis || tile?.type === 'combined') {
    const c = ctx.gesture.combined;
    const action = c ? (c.inverted ? t('gesturePicker.invert.actionInverted', { value: c.label }) : c.label) : (tile?.label ?? ctx.half.plainAction);
    return { name: t('gesturePicker.view.gestureName', { gesture: ctx.gesture.label, group: ctx.group.label }), action };
  }
  return { name: gestureHalfName(ctx), action: debug() ? ctx.half.action : ctx.half.plainAction };
}

/** Other half (`{ slot, label }`) that held a pair-only action in `before` and has "no action" in `after`, or null. */
function clearedPartner(ctx, before, after, config) {
  const other = ctx.half.clearsPartner;
  if (!other) return null;
  const was = recordOf(before, config, other.slot);
  const now = recordOf(after, config, other.slot);
  return was && now && toHex(was.raw) !== toHex(now.raw) && isNoneAction(actionOf(now)) ? other : null;
}

/**
 * One immediate gesture edit, as `app.js` applies it (no DOM):
 * - `selection = { config, slot }`, `displayedGroup`: key of the gestures tab
 *   shown (null: the first); the half must belong to it, else `status: 'skipped'`;
 * - `editable` false (read-only keyboard, operation in progress): `'skipped'`;
 * - `edit(reference, target, config, slot) → Profile` (a model function); a thrown
 *   error gives `'error'` (`error`); the same target, `'unchanged'`; else `'changed'`
 *   with `next`;
 * - `label()`: history label, `announce()`: announcement, both translated when
 *   called (locale changes); `moduleName(config)`, `debug()`: read at that time.
 */
export function gestureEditStep({ reference, target, selection, displayedGroup = null, editable, edit, tileId = null, axis = false, moduleName, debug = () => false }) {
  const skipped = { status: 'skipped', next: target, error: null, label: () => '', announce: () => '' };
  if (!editable || !selection || !reference || !target) return skipped;
  const { config, slot } = selection;
  const ctx = gestureContext({ reference, target, configIndex: config, slot });
  if (!ctx) return skipped;
  const groups = gestureModel({ reference, target, configIndex: config }).groups;
  const shown = groups.find((g) => g.key === displayedGroup) ?? groups[0];
  if (ctx.group.key !== shown?.key) return skipped;
  let next;
  try {
    next = edit(reference, target, config, slot);
  } catch (error) {
    return { status: 'error', next: target, error, label: () => '', announce: () => '' };
  }
  // The other half, part of a combined value, was cleared with this one (`half.clearsPartner`).
  const cleared = next !== target && !axis ? clearedPartner(ctx, target, next, config) : null;
  const text = (key, withModule) => () => {
    const d = nameAndAction(reference, next, config, slot, tileId, axis, debug);
    if (!d) return '';
    // Label of the other half read at call time (locale changes).
    const other = cleared ? gestureContext({ reference, target: next, configIndex: config, slot: cleared.slot })?.half.label : undefined;
    const params = { module: withModule ? moduleName(config) : undefined, name: d.name, action: d.action, other };
    return t(cleared ? `${key}PartnerCleared` : key, params);
  };
  return { status: next === target ? 'unchanged' : 'changed', next, error: null, label: text('gesturePicker.history.label', true), announce: text('gesturePicker.view.announce', false) };
}

/**
 * Navigation from the drawing to another sub-tab (another Track button): the
 * target group, then the selection of its half and the zone to focus, as a
 * click on the tab then on the row. Null if `slot` is not a half of
 * `groupKey` in this config (nothing changes).
 */
export function gestureNavigation({ reference, target, configIndex, groupKey, slot }) {
  const ctx = gestureContext({ reference, target, configIndex, slot });
  if (!ctx || ctx.group.key !== groupKey) return null;
  return { group: groupKey, selection: { config: configIndex, slot }, focusId: `gz-${configIndex}-${slot}` };
}

/** Half selected by default in a gestures group: the first editable one, else the first one (null: none). */
export function defaultGestureSlot(group) {
  const halves = (group?.gestures ?? []).flatMap((g) => g.halves);
  return (halves.find((x) => x.editable) ?? halves[0])?.slot ?? null;
}

/**
 * Selected half of the displayed group: the current selection if it belongs to
 * it, else the one the user had chosen in this group (`remembered`), else
 * `defaultGestureSlot`. `groups` from `gestureModel`, `displayedGroup`: key
 * (null: the first). Returns `{ group, slot }` or null (no gesture).
 */
export function resolveGestureSelection({ groups, displayedGroup = null, config, selection = null, remembered = null }) {
  const shown = groups.find((g) => g.key === displayedGroup) ?? groups[0];
  if (!shown) return null;
  const has = (slot) => slot !== null && slot !== undefined && shown.gestures.some((g) => g.halves.some((x) => x.slot === slot));
  if (selection?.config === config && has(selection.slot)) return { group: shown.key, slot: selection.slot };
  if (has(remembered)) return { group: shown.key, slot: remembered };
  const slot = defaultGestureSlot(shown);
  return slot === null ? null : { group: shown.key, slot };
}
