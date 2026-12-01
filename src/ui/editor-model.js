/**
 * @module ui/editor-model
 *
 * DOM-free action editor model: what the editor can offer, the form state
 * derived from an existing action, and building the action with the core
 * encoders (which are authoritative). Used for keys and for module gestures
 * (`GESTURE_KINDS`, context `{ gesture: true }`).
 *
 * Offered kinds:
 * - `key`: plain key (keyboard or consumer page, no modifier);
 * - `combo`: keyboard key + LCTRL/LSHIFT/LALT/LGUI, and on a key of a layer
 *   also RCTRL/RSHIFT/RALT/RGUI (`KEY_MODIFIERS`);
 * - `mo`: MO(layer), existing layers;
 * - `sticky`, `to`, `toggle` (keys only): one-shot layer (sticky_layer),
 *   switch to layer (to_layer), toggle layer (toggle_layer), existing layers,
 *   same rules as `mo`;
 * - `holdtap`: hold = MO(layer), tap = key without modifier;
 *   fixed flavour 0 (only captured form); term `termMs` (100..1000 ms, 200 by
 *   default; other values set per key by the key panel's delay control, see
 *   `assignKeyPair`);
 * - `modtap` (keys only): hold = one modifier key (`holdMod`,
 *   a `KEY_MODIFIERS` name), tap = key without modifier; same flavour and term
 *   (`encodeModTap`, verified on the keyboard);
 * - `keyhold` (keys only, verified on the keyboard on 2026-12-01): hold =
 *   any key or shortcut (`holdKey` = `{ page, usage, mods }`, keyboard page
 *   with any `KEY_MODIFIERS`, consumer page without modifier), tap = key
 *   without modifier; same flavour and term (`encodeKeyHold`). A bare
 *   modifier key hold is `modtap`, never `keyhold`. Not offered in the kind
 *   list (`EDITOR_KINDS`): it is edited in the picker; `KEY_HOLD_KIND` gives
 *   its label for the detailed editor, which shows it read-only;
 * - `trans`: transparent (never on layer 0);
 * - `none`: no action;
 * - `mouse` (module gestures only): mouse button M1 to M4.
 */

import { CONSUMER_USAGES, KEYBOARD_USAGES, MODIFIER_BITS, PAGE, usageName } from '../protocol/hid.js';
import {
  BEHAVIOUR,
  HOLD_TAP_FLAVOUR,
  MOUSE_BUTTON_MASKS,
  DEFAULT_TAPPING_TERM_MS,
  decodeAction,
  encodeHoldTap,
  encodeKey,
  encodeKeyHold,
  encodeModTap,
  encodeMo,
  isModTapAction,
  encodeMouse,
  encodeNone,
  encodeStickyLayer,
  encodeToLayer,
  encodeToggleLayer,
  encodeTrans,
  isWritableTerm,
  writableKeyActionProblems,
} from '../protocol/records.js';
import { plainUsageName } from './format.js';
import { localizedError, t } from '../i18n/index.js';

// Label translated when read.
const kindEntry = (kind, key = kind) => ({ kind, get label() { return t(`editor.kinds.${key}`); } });

/**
 * Layer actions (target = an existing layer): kind → TYPE and encoder. `mo`
 * is captured; `sticky`, `to` and `toggle` (encodings from the NayaFlow binary
 * analysis) were verified on the keyboard on 2026-11-30.
 */
export const LAYER_KINDS = Object.freeze({
  mo: Object.freeze({ type: BEHAVIOUR.MO, encode: encodeMo }),
  sticky: Object.freeze({ type: BEHAVIOUR.STICKY_LAYER, encode: encodeStickyLayer }),
  to: Object.freeze({ type: BEHAVIOUR.TO_LAYER, encode: encodeToLayer }),
  toggle: Object.freeze({ type: BEHAVIOUR.TOGGLE_LAYER, encode: encodeToggleLayer }),
});
const LAYER_KIND_BY_TYPE = new Map(Object.entries(LAYER_KINDS).map(([kind, k]) => [k.type, kind]));
export const isLayerKind = (kind) => Object.hasOwn(LAYER_KINDS, kind ?? '');

export const EDITOR_KINDS = Object.freeze([
  kindEntry('key'),
  kindEntry('combo'),
  kindEntry('mo'),
  kindEntry('sticky'),
  kindEntry('to'),
  kindEntry('toggle'),
  kindEntry('holdtap'),
  kindEntry('modtap'),
  kindEntry('trans'),
  kindEntry('none'),
]);

/** Key hold (`keyhold`): not offered in the kind list, edited in the picker. */
export const KEY_HOLD_KIND = kindEntry('keyhold');

/** Kinds offered for a module gesture: forms seen in captured configs. */
export const GESTURE_KINDS = Object.freeze([kindEntry('key'), kindEntry('combo'), kindEntry('mouse'), kindEntry('none', 'noneGesture')]);

const MOUSE_BUTTON_KEYS = { 1: 'm1', 2: 'm2', 4: 'm3', 8: 'm4' };
/** Mouse buttons offered in a gesture (masks from `MOUSE_BUTTON_MASKS`). */
export const MOUSE_BUTTONS = Object.freeze(
  MOUSE_BUTTON_MASKS.map((mask) => ({
    mask,
    get label() {
      return MOUSE_BUTTON_KEYS[mask] ? t(`editor.mouseButtons.${MOUSE_BUTTON_KEYS[mask]}`) : t('editor.mouseButtons.mask', { mask });
    },
  })),
);

/** Left modifiers (confirmed): the only ones offered for a module gesture. */
export const EDITOR_MODIFIERS = Object.freeze(['LCTRL', 'LSHIFT', 'LALT', 'LGUI']);
/** Right modifiers (standard HID bits, verified on the keyboard), keys only. */
export const RIGHT_MODIFIERS = Object.freeze(['RCTRL', 'RSHIFT', 'RALT', 'RGUI']);
/** Modifiers offered on a key of a layer: left, then right. */
export const KEY_MODIFIERS = Object.freeze([...EDITOR_MODIFIERS, ...RIGHT_MODIFIERS]);
/** Modifiers offered in a context (`gesture`: left only). */
export const modifiersFor = ({ gesture = false } = {}) => (gesture ? EDITOR_MODIFIERS : KEY_MODIFIERS);

export { HOLD_TAP_FLAVOUR, DEFAULT_TAPPING_TERM_MS };

/** Modifier name (`KEY_MODIFIERS`) of a modifier key usage (0xE0..0xE7), or null. */
export function modifierOfUsage(page, usage) {
  if (page !== PAGE.KEYBOARD) return null;
  const name = usageName(PAGE.KEYBOARD, usage);
  return KEY_MODIFIERS.includes(name) ? name : null;
}

/** Modifier key usage (0xE0..0xE7) of a modifier name, or null. */
export function usageOfModifier(name) {
  const entry = Object.entries(KEYBOARD_USAGES).find(([, n]) => n === name && KEY_MODIFIERS.includes(n));
  return entry ? Number(entry[0]) : null;
}

/** No transparent on layer 0. */
export function kindsForLayer(layer) {
  return EDITOR_KINDS.filter((k) => !(k.kind === 'trans' && layer === 0));
}

/**
 * Offered usages: keyboard page (0x07) then consumer (0x0C).
 * `plain`: localized simple name for normal mode.
 */
function usageOption(page, u, name, prefix, groupKey) {
  return {
    page,
    usage: Number(u),
    name,
    // Labels read in the current locale.
    get plain() {
      return plainUsageName(name);
    },
    value: `${prefix}:${Number(u).toString(16)}`,
    groupKey,
    get group() {
      return t(`editor.usageGroups.${groupKey}`);
    },
  };
}

export function usageOptions() {
  const opts = [];
  for (const [u, name] of Object.entries(KEYBOARD_USAGES)) {
    opts.push(usageOption(PAGE.KEYBOARD, u, name, '07', 'keyboard'));
  }
  for (const [u, name] of Object.entries(CONSUMER_USAGES)) {
    opts.push(usageOption(PAGE.CONSUMER, u, name, '0c', 'consumer'));
  }
  return opts;
}

/** Case-insensitive filter on the HID name, the simple name (`plain`) or the hex code ("0x29", "29"). */
export function filterUsages(options, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return options;
  const qHex = q.replace(/^0x/, '');
  return options.filter((o) => {
    const name = o.name.toLowerCase();
    if (name.includes(q) || name.replace(/_/g, ' ').includes(q)) return true;
    if (o.plain && o.plain.toLowerCase().includes(q)) return true;
    return /^[0-9a-f]{1,4}$/.test(qHex) && o.usage === parseInt(qHex, 16);
  });
}

export function parseUsageValue(value) {
  const m = /^([0-9a-f]{2}):([0-9a-f]{1,4})$/.exec(value ?? '');
  if (!m) return null;
  return { page: parseInt(m[1], 16), usage: parseInt(m[2], 16) };
}

export function usageValue(page, usage) {
  return `${page.toString(16).padStart(2, '0')}:${usage.toString(16)}`;
}

function modsToList(mask) {
  return KEY_MODIFIERS.filter((m) => mask & MODIFIER_BITS[m]);
}

/**
 * Initial form state for an existing action.
 * `{ kind, page, usage, mods: string[], layer, button, holdMod, termMs, supported }`
 * (`termMs`: hold-tap term, 200 unless read otherwise); `supported`
 * is false if the current action cannot be represented in the v1 editor. For a
 * gesture (`gesture`), a non-representable action gives `kind: null` (no
 * selection): the form cannot be applied as is.
 */
export function editorStateFromAction(action, { layer = 0, layerIndices = [], gesture = false }) {
  const s = stateFromAction(action, { layer, layerIndices, gesture });
  return gesture && !s.supported ? { ...s, kind: null } : s;
}

function stateFromAction(action, { layer, layerIndices, gesture }) {
  const d = decodeAction(action);
  const otherLayer = layerIndices.find((l) => l !== layer) ?? layerIndices[0] ?? 0;
  const base = { kind: 'key', page: PAGE.KEYBOARD, usage: 0x04, mods: [], layer: otherLayer, button: 1, holdMod: 'LCTRL', termMs: DEFAULT_TAPPING_TERM_MS, supported: true };
  if (!d.known) return { ...base, supported: false };
  switch (d.type) {
    case BEHAVIOUR.KEY_PRESS: {
      const { usage, page, mods } = d.params;
      // Right modifiers: representable on a key, not in a gesture.
      const modsOk = gesture ? (mods & ~0x0f) === 0 : true;
      return {
        ...base,
        kind: mods ? 'combo' : 'key',
        page,
        usage,
        mods: modsToList(mods),
        // Page other than keyboard/consumer (e.g. null key 01 04 00 00 00 00 of a simple LED action): not representable.
        supported: modsOk && (page === PAGE.KEYBOARD || page === PAGE.CONSUMER),
      };
    }
    case BEHAVIOUR.MO:
      return { ...base, kind: 'mo', layer: d.params.layer };
    case BEHAVIOUR.STICKY_LAYER:
    case BEHAVIOUR.TO_LAYER:
    case BEHAVIOUR.TOGGLE_LAYER:
      // Layer actions other than MO: keys only (never offered in a gesture).
      return gesture ? { ...base, supported: false } : { ...base, kind: LAYER_KIND_BY_TYPE.get(d.type), layer: d.params.layer };
    case BEHAVIOUR.HOLD_TAP: {
      const p = d.params;
      if (isModTapAction(d)) {
        // Mod-tap (keys only): same flavour, term and tap rules as `holdtap`.
        return {
          ...base,
          kind: 'modtap',
          holdMod: modifierOfUsage(PAGE.KEYBOARD, p.hold.params.usage),
          page: p.tap.params.page,
          usage: p.tap.params.usage,
          mods: [],
          termMs: p.termMs,
          supported: !gesture && p.flavour === HOLD_TAP_FLAVOUR && isWritableTerm(p.termMs) && p.tap.params.mods === 0,
        };
      }
      if (p.holdType === BEHAVIOUR.KEY_PRESS && p.tapType === BEHAVIOUR.KEY_PRESS) {
        // Key hold (keys only): representable exactly when the key gate accepts it
        // (any key a plain key accepts, p2 = 0; same flavour, term and tap rules).
        const hold = p.hold.params;
        return {
          ...base,
          kind: 'keyhold',
          holdKey: { page: hold.page, usage: hold.usage, mods: modsToList(hold.mods) },
          page: p.tap.params.page,
          usage: p.tap.params.usage,
          mods: [],
          termMs: p.termMs,
          supported: !gesture && writableKeyActionProblems(action, { layer, layerIndices }).length === 0,
        };
      }
      if (p.holdType !== BEHAVIOUR.MO || p.tapType !== BEHAVIOUR.KEY_PRESS) return { ...base, kind: 'holdtap', supported: false };
      return {
        ...base,
        kind: 'holdtap',
        layer: p.hold.params.layer,
        page: p.tap.params.page,
        usage: p.tap.params.usage,
        mods: [],
        termMs: p.termMs,
        // Fixed flavour; per-key term 100..1000 ms; tap without modifier.
        supported: p.flavour === HOLD_TAP_FLAVOUR && isWritableTerm(p.termMs) && p.tap.params.mods === 0,
      };
    }
    case BEHAVIOUR.TRANS:
      return { ...base, kind: 'trans' };
    case BEHAVIOUR.NONE:
      return { ...base, kind: 'none' };
    case BEHAVIOUR.MOUSE:
      if (gesture && d.params.subtype === 3 && MOUSE_BUTTONS.some((b) => b.mask === d.params.value)) {
        return { ...base, kind: 'mouse', button: d.params.value };
      }
      return { ...base, supported: false };
    default:
      return { ...base, supported: false };
  }
}

/**
 * Same form: applying it would change nothing (used to never re-encode an
 * unmodified byte). The hold-tap term is not compared: it is a per-key
 * setting applied by `assignKeyPair`.
 */
export function sameEditorState(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'key':
      return a.page === b.page && a.usage === b.usage;
    case 'combo':
      return a.page === b.page && a.usage === b.usage && [...a.mods].sort().join() === [...b.mods].sort().join();
    case 'mouse':
      return a.button === b.button;
    case 'mo':
    case 'sticky':
    case 'to':
    case 'toggle':
      return a.layer === b.layer;
    case 'holdtap':
      return a.layer === b.layer && a.page === b.page && a.usage === b.usage;
    case 'modtap':
      return a.holdMod === b.holdMod && a.page === b.page && a.usage === b.usage;
    case 'keyhold':
      return (
        a.page === b.page &&
        a.usage === b.usage &&
        a.holdKey?.page === b.holdKey?.page &&
        a.holdKey?.usage === b.holdKey?.usage &&
        [...(a.holdKey?.mods ?? [])].sort().join() === [...(b.holdKey?.mods ?? [])].sort().join()
      );
    default:
      return true;
  }
}

function modsMask(mods, offered) {
  let m = 0;
  for (const name of mods ?? []) {
    if (!offered.includes(name)) throw localizedError(RangeError, 'editor.errors.modifierNotOffered', { name });
    m |= MODIFIER_BITS[name];
  }
  return m;
}

/**
 * Action `[TYPE][LEN][data]` for the form state. Throws a readable error
 * (the core encoder's one where applicable).
 */
export function buildAction(state, { layer = 0, layerIndices = [], gesture = false }) {
  if (gesture && !GESTURE_KINDS.some((k) => k.kind === state.kind)) throw localizedError(RangeError, 'editor.errors.kindNotForGesture', { kind: state.kind });
  switch (state.kind) {
    case 'key':
      return encodeKey({ usage: state.usage, page: state.page, mods: 0 });
    case 'combo': {
      if (state.page !== PAGE.KEYBOARD) throw localizedError(RangeError, 'editor.errors.comboKeyboardOnly');
      const mods = modsMask(state.mods, modifiersFor({ gesture }));
      if (!mods) throw localizedError(RangeError, 'editor.errors.comboNoModifier');
      return encodeKey({ usage: state.usage, page: state.page, mods });
    }
    case 'mo':
    case 'sticky':
    case 'to':
    case 'toggle':
      if (!layerIndices.includes(state.layer)) throw localizedError(RangeError, 'editor.errors.layerMissing', { layer: state.layer });
      return LAYER_KINDS[state.kind].encode(state.layer);
    case 'holdtap':
      if (!layerIndices.includes(state.layer)) throw localizedError(RangeError, 'editor.errors.layerMissing', { layer: state.layer });
      return encodeHoldTap({
        layer: state.layer,
        tap: { usage: state.usage, page: state.page, mods: 0 },
        termMs: state.termMs ?? DEFAULT_TAPPING_TERM_MS,
        flavour: HOLD_TAP_FLAVOUR,
      });
    case 'modtap': {
      const modifier = KEY_MODIFIERS.includes(state.holdMod) ? usageOfModifier(state.holdMod) : null;
      if (modifier === null) throw localizedError(RangeError, 'editor.errors.holdModNotOffered', { name: String(state.holdMod) });
      return encodeModTap({ modifier, tap: { usage: state.usage, page: state.page, mods: 0 }, termMs: state.termMs ?? DEFAULT_TAPPING_TERM_MS, flavour: HOLD_TAP_FLAVOUR });
    }
    case 'keyhold': {
      if (gesture) throw localizedError(RangeError, 'editor.errors.kindNotForGesture', { kind: state.kind });
      const hold = state.holdKey;
      if (!hold) throw localizedError(RangeError, 'editor.errors.holdKeyMissing');
      if (hold.page !== PAGE.KEYBOARD && hold.mods?.length) throw localizedError(RangeError, 'editor.errors.comboKeyboardOnly');
      const mods = modsMask(hold.mods, KEY_MODIFIERS);
      return encodeKeyHold({
        hold: { usage: hold.usage, page: hold.page, mods },
        tap: { usage: state.usage, page: state.page, mods: 0 },
        termMs: state.termMs ?? DEFAULT_TAPPING_TERM_MS,
        flavour: HOLD_TAP_FLAVOUR,
      });
    }
    case 'trans':
      if (layer === 0) throw localizedError(RangeError, 'editor.errors.transOnBaseLayer');
      return encodeTrans();
    case 'none':
      return encodeNone();
    case 'mouse':
      if (!gesture) throw localizedError(RangeError, 'editor.errors.mouseGestureOnly');
      if (!MOUSE_BUTTONS.some((b) => b.mask === state.button)) throw localizedError(RangeError, 'editor.errors.mouseButtonNotOffered', { button: state.button });
      return encodeMouse(3, state.button);
    default:
      throw localizedError(RangeError, 'editor.errors.kindNotOffered', { kind: state.kind });
  }
}
