/**
 * @module ui/keycodes
 *
 * « Find a key » mode, DOM-free part: converts `KeyboardEvent.code` (physical
 * key position, independent of the OS layout) to a HID usage of page 0x07,
 * then finds the positions of a layer that produce this usage. The mapping
 * comes from the UI Events ("KeyboardEvent code Values", W3C) and HID Usage
 * Tables (USB-IF) standards, not from Naya.
 *
 * Public API:
 * - `CODE_TO_USAGE`: `{ [code]: usage }` (page 0x07).
 * - `usageForCode(code) → number | null`.
 * - `usagesForCode(code) → number[]`: usages searched for this code
 *   ("Backslash" also covers ISO #~, 0x32, as UI Events specifies).
 * - `findKeyPositions(layerRecords, usages) → number[]`: indices (0x00-0x49,
 *   sorted) whose record is a page 0x07 key_press of one of these usages, or
 *   a hold-tap whose tap is. The record's modifier mask is ignored (LCTRL+Z
 *   also produces Z).
 * - `findMessage({ code, usage, positions }, { plain }) → string`: result text
 *   (`plain`: places without hex index, for normal mode).
 * - `FIND_EDITABLE_SELECTOR`: elements where typing must pass through (fields, dialogs).
 * - `shouldInterceptFindKey(event, { dialogOpen }) → 'pass' | 'exit' | 'block' | 'find'`:
 *   mode decision for a `keydown`/`keyup` (see the function).
 */

import { KEYBOARD_USAGES, PAGE } from '../protocol/hid.js';
import { BEHAVIOUR, actionOf, decodeAction } from '../protocol/records.js';
import { hexIndex, plainUsageName, shortUsageName } from './format.js';
import { describePlace, describePosition } from './layout.js';
import { t } from '../i18n/index.js';

function buildTable() {
  const t = {};
  for (let i = 0; i < 26; i++) t[`Key${String.fromCharCode(65 + i)}`] = 0x04 + i;
  for (let i = 1; i <= 9; i++) t[`Digit${i}`] = 0x1d + i; // Digit1-Digit9: 0x1E-0x26
  t.Digit0 = 0x27;
  Object.assign(t, {
    Enter: 0x28,
    Escape: 0x29,
    Backspace: 0x2a,
    Tab: 0x2b,
    Space: 0x2c,
    Minus: 0x2d,
    Equal: 0x2e,
    BracketLeft: 0x2f,
    BracketRight: 0x30,
    Backslash: 0x31,
    Semicolon: 0x33,
    Quote: 0x34,
    Backquote: 0x35,
    Comma: 0x36,
    Period: 0x37,
    Slash: 0x38,
    CapsLock: 0x39,
  });
  for (let i = 1; i <= 12; i++) t[`F${i}`] = 0x39 + i; // F1-F12: 0x3A-0x45
  Object.assign(t, {
    PrintScreen: 0x46,
    ScrollLock: 0x47,
    Pause: 0x48,
    Insert: 0x49,
    Home: 0x4a,
    PageUp: 0x4b,
    Delete: 0x4c,
    End: 0x4d,
    PageDown: 0x4e,
    ArrowRight: 0x4f,
    ArrowLeft: 0x50,
    ArrowDown: 0x51,
    ArrowUp: 0x52,
    NumLock: 0x53,
    NumpadDivide: 0x54,
    NumpadMultiply: 0x55,
    NumpadSubtract: 0x56,
    NumpadAdd: 0x57,
    NumpadEnter: 0x58,
  });
  for (let i = 1; i <= 9; i++) t[`Numpad${i}`] = 0x58 + i; // Numpad1-Numpad9: 0x59-0x61
  Object.assign(t, {
    Numpad0: 0x62,
    NumpadDecimal: 0x63,
    IntlBackslash: 0x64,
    ContextMenu: 0x65,
    Power: 0x66,
    NumpadEqual: 0x67,
  });
  for (let i = 13; i <= 24; i++) t[`F${i}`] = 0x5b + i; // F13-F24: 0x68-0x73
  Object.assign(t, {
    Help: 0x75,
    Select: 0x77,
    Again: 0x79,
    Undo: 0x7a,
    Cut: 0x7b,
    Copy: 0x7c,
    Paste: 0x7d,
    Find: 0x7e,
    AudioVolumeMute: 0x7f,
    AudioVolumeUp: 0x80,
    AudioVolumeDown: 0x81,
    NumpadComma: 0x85,
    IntlRo: 0x87,
    KanaMode: 0x88,
    IntlYen: 0x89,
    Convert: 0x8a,
    NonConvert: 0x8b,
    Lang1: 0x90,
    Lang2: 0x91,
    Lang3: 0x92,
    Lang4: 0x93,
    Lang5: 0x94,
    ControlLeft: 0xe0,
    ShiftLeft: 0xe1,
    AltLeft: 0xe2,
    MetaLeft: 0xe3,
    ControlRight: 0xe4,
    ShiftRight: 0xe5,
    AltRight: 0xe6,
    MetaRight: 0xe7,
    // Legacy names (browsers predating the final UI Events spec).
    OSLeft: 0xe3,
    OSRight: 0xe7,
  });
  return Object.freeze(t);
}

export const CODE_TO_USAGE = buildTable();

/** Equivalent usages: the "Backslash" key is \| (US) or #~ (ISO) depending on the keyboard. */
const EQUIVALENT_USAGES = Object.freeze({ 0x31: [0x31, 0x32] });

export function usageForCode(code) {
  return Object.hasOwn(CODE_TO_USAGE, code) ? CODE_TO_USAGE[code] : null;
}

export function usagesForCode(code) {
  const u = usageForCode(code);
  if (u === null) return [];
  return EQUIVALENT_USAGES[u] ?? [u];
}

const keyboardUsageOf = (decoded) =>
  decoded?.type === BEHAVIOUR.KEY_PRESS && decoded.known && decoded.params.page === PAGE.KEYBOARD ? decoded.params.usage : null;

export function findKeyPositions(layerRecords, usages) {
  const wanted = new Set(usages);
  if (!wanted.size) return [];
  const out = [];
  for (const r of layerRecords ?? []) {
    // Grid keys only (0x00-0x49): neither module slots nor the second set.
    if (r.kind !== 'key') continue;
    const read = decodeAction(actionOf(r));
    // Double-tap wrapper: the tap action is what a press sends.
    const d = read.behaviour === 'double_tap' && read.known ? read.params.inner : read;
    const direct = keyboardUsageOf(d);
    const tap = d.type === BEHAVIOUR.HOLD_TAP && d.known ? keyboardUsageOf(d.params.tap) : null;
    if (wanted.has(direct) || wanted.has(tap)) out.push(r.index);
  }
  return out.sort((a, b) => a - b);
}

const whereHex = (i) => `${hexIndex(i)} (${describePosition(i)})`;

export function findMessage({ code, usage, positions }, { plain = false } = {}) {
  if (usage === null || usage === undefined) {
    return t(plain ? 'find.unknownPlain' : 'find.unknown', { code: code || '?' });
  }
  // Normal mode: full place (column included) and keycap name (e.g. « ⌫ »).
  const where = plain ? describePlace : whereHex;
  const raw = KEYBOARD_USAGES[usage] ?? `0x${usage.toString(16)}`;
  const name = plain ? plainUsageName(raw) : shortUsageName(raw);
  if (!positions.length) {
    return t('find.none', { name });
  }
  if (positions.length === 1) return t('find.one', { name, where: where(positions[0]) });
  return t('find.many', { name, count: positions.length, list: positions.map(where).join(', ') });
}

/** Targets whose input is never captured by « Find a key » mode. */
export const FIND_EDITABLE_SELECTOR = 'dialog, input, select, textarea, [contenteditable]';

const hasModifier = (e) => Boolean(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey);

/**
 * Decides what to do with a key during « Find a key » mode.
 * `event` only needs to look like a `KeyboardEvent` (`type`, `key`, `repeat`,
 * modifiers, `target`). Result:
 * - `'pass'`: leave it alone (dialog open, or typing in a field);
 * - `'exit'`: Escape pressed without modifier: leave the mode;
 * - `'block'`: default effect blocked, no search (release, repeat);
 * - `'find'`: default effect blocked, then search for the key.
 */
export function shouldInterceptFindKey(event, { dialogOpen = false } = {}) {
  if (dialogOpen) return 'pass';
  const target = event.target;
  if (typeof target?.closest === 'function' && target.closest(FIND_EDITABLE_SELECTOR)) return 'pass';
  if (event.type === 'keyup') return 'block';
  if (event.key === 'Escape' && !hasModifier(event)) return 'exit';
  if (event.repeat) return 'block';
  return 'find';
}
