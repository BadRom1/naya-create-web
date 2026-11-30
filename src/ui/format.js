/**
 * @module ui/format
 *
 * UI formatting, DOM-free: short key labels, action categories, LED map
 * grouping, module names, backup file name, local copy of backups, stored settings.
 * Everything is pure (or takes the storage as a parameter): tested under Node.
 */

import { hex2, readU32le } from '../protocol/bytes.js';
import { PAGE } from '../protocol/hid.js';
import { BEHAVIOUR } from '../protocol/records.js';
import { MODULE_TYPE, moduleRecordName as moduleRecordNameFromTable, moduleTypeInfo } from '../model/module-settings.js';
import { isLedOff, ledValueToHex } from '../model/led-colors.js';
import { errorMessage, hasKey, msg, normalizeLocale, render, t } from '../i18n/index.js';

/** Error translated at display time (`String(x)`, `${x}`). */
const errorLabel = (e) => ({ toString: () => errorMessage(e) });

export { hex2 };
export const hexIndex = (n) => `0x${hex2(n)}`;

// ---------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** `naya-create-backup-YYYYMMDD-HHMMSS.json`, local time. */
export function backupFileName(date = new Date(), prefix = 'naya-create-backup') {
  const d = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const hms = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${prefix}-${d}-${hms}.json`;
}

export const LOCAL_BACKUPS_KEY = 'naya-create-web:backups-before-flash';
export const LOCAL_BACKUPS_MAX = 5;

/**
 * Keeps a dated copy of a backup in `storage` (localStorage), retaining only
 * the `max` most recent ones. Returns `{ ok, count, error? }`: never throws
 * (storage full, denied or missing).
 */
export function storeLocalBackup(storage, backup, date = new Date(), max = LOCAL_BACKUPS_MAX) {
  try {
    if (!storage) return { ok: false, count: 0, error: msg('format.storageUnavailable') };
    let list = [];
    try {
      const prev = JSON.parse(storage.getItem(LOCAL_BACKUPS_KEY) ?? '[]');
      if (Array.isArray(prev)) list = prev;
    } catch {
      list = [];
    }
    list.push({ savedAt: date.toISOString(), backup });
    list = list.slice(-max);
    for (;;) {
      try {
        storage.setItem(LOCAL_BACKUPS_KEY, JSON.stringify(list));
        return { ok: true, count: list.length };
      } catch (e) {
        // Quota exceeded: drop the oldest one as long as another one remains.
        if (list.length <= 1) return { ok: false, count: 0, error: errorLabel(e) };
        list = list.slice(1);
      }
    }
  } catch (e) {
    return { ok: false, count: 0, error: errorLabel(e) };
  }
}

// ---------------------------------------------------------------------------
// Boolean settings stored in local storage (debug mode, backup before flash)
// ---------------------------------------------------------------------------

export const DEBUG_SETTING_KEY = 'naya-create-web:debug';
export const AUTO_BACKUP_SETTING_KEY = 'naya-create-web:auto-backup';

/** Stored boolean setting? False by default, and when the storage is missing or denies the read. */
export function loadBoolSetting(storage, key) {
  try {
    return storage?.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** Stores a boolean setting (`'1'`, or key removed). Returns false when the storage is missing or denies the write. */
export function saveBoolSetting(storage, key, on) {
  try {
    if (!storage) return false;
    if (on) storage.setItem(key, '1');
    else storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export const loadDebugSetting = (storage) => loadBoolSetting(storage, DEBUG_SETTING_KEY);
export const saveDebugSetting = (storage, on) => saveBoolSetting(storage, DEBUG_SETTING_KEY, on);

/** Stored "download a backup before writing" option (off by default). */
export const loadAutoBackupSetting = (storage) => loadBoolSetting(storage, AUTO_BACKUP_SETTING_KEY);
export const saveAutoBackupSetting = (storage, on) => saveBoolSetting(storage, AUTO_BACKUP_SETTING_KEY, on);

// ---------------------------------------------------------------------------
// Theme: `system` (follows prefers-color-scheme), `light` or `dark`
// ---------------------------------------------------------------------------

/**
 * Stored theme key. The small inline script in the <head> of index.html also
 * reads it, before rendering, to avoid a flash: both must stay in sync
 * (checked by test/theme.test.js).
 */
export const THEME_SETTING_KEY = 'naya-create-web:theme';
export const THEME_CHOICES = Object.freeze(['system', 'light', 'dark']);

/** Stored theme; `system` by default, for an unknown value, or when the storage is missing or denies the read. */
export function loadThemeSetting(storage) {
  try {
    const v = storage?.getItem(THEME_SETTING_KEY);
    return THEME_CHOICES.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Stores the theme (`system` removes the key). Returns false for an unknown
 * value (nothing is written) or when the storage is missing or denies the write.
 */
export function saveThemeSetting(storage, choice) {
  if (!THEME_CHOICES.includes(choice)) return false;
  try {
    if (!storage) return false;
    if (choice === 'system') storage.removeItem(THEME_SETTING_KEY);
    else storage.setItem(THEME_SETTING_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// UI locale (`en` or `fr`); without a setting: the browser languages
// ---------------------------------------------------------------------------

export const LOCALE_SETTING_KEY = 'naya-create-web:locale';

/** Stored locale, or null (none, unknown, or storage missing or denying the read). */
export function loadLocaleSetting(storage) {
  try {
    return normalizeLocale(storage?.getItem(LOCALE_SETTING_KEY) ?? null);
  } catch {
    return null;
  }
}

/** Stores the locale. Returns false for an unknown or non-normalised locale, or when the storage is missing or denies the write. */
export function saveLocaleSetting(storage, locale) {
  const l = normalizeLocale(locale);
  if (!l || l !== locale) return false;
  try {
    if (!storage) return false;
    storage.setItem(LOCALE_SETTING_KEY, l);
    return true;
  } catch {
    return false;
  }
}

/** Value of the `data-theme` attribute of <html>: `light`, `dark`, or null (no attribute: system theme). */
export function themeAttribute(choice) {
  return choice === 'light' || choice === 'dark' ? choice : null;
}

/**
 * Only in debug mode with the box checked: outside debug mode the box is
 * hidden and a simulation must never stay active.
 */
export const simulationActive = ({ debug, checked }) => Boolean(debug && checked);

/**
 * State of the write options after a page event:
 * - `{ type: 'init', storedAutoBackup }`: simulation unchecked, backup per the
 *   stored setting (the browser may have restored other values);
 * - `{ type: 'debug', debug }`: leaving debug mode unchecks the simulation;
 *   the backup does not change;
 * - `{ type: 'open-dialog' }`: nothing is reset; the « Options » block opens
 *   if the backup is checked, so that the download is visible.
 * `current`: `{ simulate, autoBackup }` (current checkboxes). Returns
 * `{ simulate, autoBackup, optionsOpen }` (`optionsOpen`: null = unchanged).
 */
export function nextFlashOptions(current, event) {
  const simulate = Boolean(current.simulate);
  const autoBackup = Boolean(current.autoBackup);
  switch (event.type) {
    case 'init':
      return { simulate: false, autoBackup: Boolean(event.storedAutoBackup), optionsOpen: null };
    case 'debug':
      return { simulate: event.debug ? simulate : false, autoBackup, optionsOpen: null };
    case 'open-dialog':
      return { simulate, autoBackup, optionsOpen: autoBackup };
    default:
      return { simulate, autoBackup, optionsOpen: null };
  }
}

// ---------------------------------------------------------------------------
// Actions: category and short label
// ---------------------------------------------------------------------------

/** Display category of a decoded action (`decodeAction`). */
export function actionCategory(decoded) {
  if (!decoded || decoded.behaviour === 'unknown' || !decoded.known) return 'unknown';
  // Double-tap wrapper: the key is shown as its tap action.
  if (decoded.behaviour === 'double_tap') return actionCategory(decoded.params.inner);
  switch (decoded.type) {
    case BEHAVIOUR.KEY_PRESS:
      return 'key';
    case BEHAVIOUR.TRANS:
      return 'trans';
    case BEHAVIOUR.NONE:
      return 'none';
    case BEHAVIOUR.HOLD_TAP:
      return 'holdtap';
    case BEHAVIOUR.MO:
    case BEHAVIOUR.STICKY_LAYER:
    case BEHAVIOUR.TO_LAYER:
    case BEHAVIOUR.TOGGLE_LAYER:
      return 'layer';
    case BEHAVIOUR.MOUSE:
      return 'mouse';
    case BEHAVIOUR.BLUETOOTH:
      return decoded.behaviour === 'empty' ? 'other' : 'bluetooth';
    default:
      return 'other';
  }
}

const CATEGORY_KEYS = ['key', 'trans', 'none', 'holdtap', 'layer', 'mouse', 'bluetooth', 'other', 'unknown'];

export const CATEGORY_NAMES = Object.freeze(
  Object.defineProperties(
    {},
    Object.fromEntries(CATEGORY_KEYS.map((k) => [k, { enumerable: true, get: () => t(`format.category.${k}`) }])),
  ),
);

/*
 * Language-independent HID usage labels: name → [short, plain]. Short is for
 * debug mode (original board, `shortActionLabel`); plain for normal mode,
 * jargon-free. A single value: the same in both modes; `null` as short: the
 * raw HID name in debug mode.
 */
const USAGE_LABELS = {
  ESCAPE: ['Esc'],
  BACKSPACE: ['Bksp', '⌫'],
  TAB: ['Tab'],
  MINUS: ['-'],
  EQUAL: ['='],
  LEFT_BRACKET: ['['],
  RIGHT_BRACKET: [']'],
  BACKSLASH: ['\\'],
  NON_US_HASH: ['#~'],
  SEMICOLON: [';'],
  APOSTROPHE: ["'"],
  GRAVE: ['`'],
  COMMA: [','],
  PERIOD: ['.'],
  SLASH: ['/'],
  PAUSE: ['Pause'],
  RIGHT: ['→'],
  LEFT: ['←'],
  DOWN: ['↓'],
  UP: ['↑'],
  NON_US_BACKSLASH: ['<>'],
  STOP: [null, 'Stop'],
  VOLUME_UP: [null, 'Vol+'],
  VOLUME_DOWN: [null, 'Vol−'],
  LCTRL: ['LCtrl', 'Ctrl'],
  LALT: ['LAlt', 'Alt'],
  LGUI: ['LGui', 'Win'],
  RALT: ['RAlt', 'AltGr'],
  C_STOP: ['Stop'],
  C_VOL_UP: ['Vol+'],
  C_VOL_DOWN: ['Vol−'],
};
// Other labels depend on the locale: i18n keys.short.* and keys.plain.*.


/** Modifiers of a combination: [short, plain]; the others come from i18n `keys.mod.*`. */
const MOD_LABELS = {
  LCTRL: ['Ctrl', 'Ctrl'],
  LALT: ['Alt', 'Alt'],
  LGUI: ['Gui', 'Win'],
  RALT: ['AltGr', 'AltGr'],
};
const MOD_KEYS = ['keys.mod.short', 'keys.mod.plain'];

/** Keypad keys (`KP_…`) in normal mode; the others come from i18n `keys.keypad.*`. */
const KEYPAD = {
  ASTERISK: '*', PLUS: '+', MINUS: '−', SLASH: '/', DOT: '.', EQUAL: '=', COMMA: ',', EQUAL_AS400: '=',
  LEFT_PAREN: '(', RIGHT_PAREN: ')', LEFT_BRACE: '{', RIGHT_BRACE: '}', TAB: 'Tab', BACKSPACE: '⌫', XOR: 'XOR', CARET: '^',
  PERCENT: '%', LESS: '<', GREATER: '>', AMPERSAND: '&', DOUBLE_AMPERSAND: '&&', PIPE: '|', DOUBLE_PIPE: '||', COLON: ':',
  HASH: '#', AT: '@', EXCLAMATION: '!', MEM_ADD: 'M+', MEM_SUBTRACT: 'M−', MEM_MULTIPLY: 'M×', MEM_DIVIDE: 'M÷', PLUS_MINUS: '±',
};

// Translated label if it exists (English is complete: it is the reference), otherwise null.
const tOrNull = (key) => (hasKey(key, 'en') ? t(key) : null);

function keypadName(k) {
  return KEYPAD[k] ?? tOrNull(`keys.keypad.${k}`) ?? k;
}

/** Short name of a HID usage (`ESCAPE` → `Esc`, `KP_1` → `KP_1`). */
export function shortUsageName(name) {
  const entry = USAGE_LABELS[name];
  if (entry) return entry[0] ?? name;
  return tOrNull(`keys.short.${name}`) ?? name;
}

/** Plain name of a HID usage, for normal mode (e.g. `KP_7` → keypad 7, `RSHIFT` → right Shift, translated). */
export function plainUsageName(name) {
  const entry = USAGE_LABELS[name];
  if (entry) return entry[1] ?? entry[0];
  const n = String(name ?? '');
  const plain = /^[A-Z][A-Z0-9_]*$/.test(n) ? tOrNull(`keys.plain.${n}`) : null;
  if (plain) return plain;
  if (n.startsWith('page 0x')) return t('keys.unknown');
  if (n.startsWith('KP_')) return t('keys.keypad.label', { key: keypadName(n.slice(3)) });
  let m = /^INTERNATIONAL(\d)$/.exec(n);
  if (m) return t('keys.international', { n: m[1] });
  m = /^LANG(\d)$/.exec(n);
  if (m) return t('keys.lang', { n: m[1] });
  return n;
}

function keyLabelWith(params, column) {
  const mods = (params.modifiers ?? []).map((m) => MOD_LABELS[m]?.[column] ?? tOrNull(`${MOD_KEYS[column]}.${m}`) ?? m);
  return [...mods, column ? plainUsageName(params.name) : shortUsageName(params.name)].join('+');
}

/** Short label of a decoded HID key (TYPE 0x01). */
export function shortKeyLabel(params) {
  return keyLabelWith(params, 0);
}

/** Label of a decoded HID key, for normal mode (e.g. `Ctrl+Shift+K`, `⌫`). */
export function plainKeyLabel(params) {
  return keyLabelWith(params, 1);
}

/**
 * Board label: `{ main, sub }` (sub may be empty). The full label remains
 * `decoded.label`.
 */
export function shortActionLabel(decoded) {
  if (decoded?.known && decoded.behaviour === 'double_tap') {
    // Tap action of a key that has a double tap, marked in the sub-line.
    const inner = shortActionLabel(decoded.params.inner);
    const mark = t('format.short.doubleTap');
    return { main: inner.main, sub: inner.sub ? `${inner.sub} · ${mark}` : mark };
  }
  const cat = actionCategory(decoded);
  const p = decoded?.params ?? {};
  switch (cat) {
    case 'key':
      return { main: shortKeyLabel(p), sub: p.page === PAGE.CONSUMER ? t('format.short.media') : '' };
    case 'trans':
      return { main: '▽', sub: 'trans' };
    case 'none':
      return { main: '—', sub: t('format.short.none') };
    case 'holdtap': {
      const tap = p.tap && actionCategory(p.tap) === 'key' ? shortKeyLabel(p.tap.params) : (p.tap?.label ?? '?');
      const hold = p.hold ? p.hold.label : '?';
      return { main: tap, sub: t('format.short.hold', { hold }) };
    }
    case 'layer':
      return { main: decoded.label, sub: t('format.short.layer') };
    case 'mouse': {
      if (p.subtype === 3) return { main: p.buttons?.join('+') || '—', sub: t('format.short.mouseClick') };
      const names = { 0: 'X', 1: 'Y', 4: t('format.short.wheelV'), 6: t('format.short.wheelH') };
      const v = `${p.value > 0 ? '+' : ''}${p.value}`;
      return { main: `${names[p.subtype] ?? t('format.short.mouseType', { subtype: p.subtype })} ${v}`, sub: t('format.short.mouse') };
    }
    case 'bluetooth':
      if (p.name?.startsWith('BT_DEVICE_')) return { main: `BT ${p.name.slice(10)}`, sub: 'bluetooth' };
      if (p.name === 'BT_CLEAR') return { main: t('format.short.btClear'), sub: 'bluetooth' };
      return { main: 'BT ?', sub: 'bluetooth' };
    case 'unknown':
      return { main: '?', sub: t('format.short.unknown') };
    default:
      if (decoded.type === BEHAVIOUR.RGB_UG) return { main: (p.name ?? 'LED').replace(/^LED_/, ''), sub: p.detail ?? 'LED' };
      if (decoded.type === BEHAVIOUR.OUTPUTS) return { main: t(p.name === 'BT_OUT' ? 'format.short.outputBt' : p.name === 'USB_DEVICE' ? 'format.short.outputUsb' : 'format.short.outputUnknown'), sub: t('format.short.output') };
      if (decoded.type === BEHAVIOUR.NAYA) return { main: p.name === 'MODULE_FORCE_CHARGING' ? t('format.short.moduleCharge') : 'Naya ?', sub: 'naya' };
      return { main: decoded.label, sub: '' };
  }
}

/**
 * Changed records per area index, from `compareProfiles(reference, target)`:
 * `Map<areaIndex, Set<recordIndex>>`.
 */
export function changedRecordsByArea(differences, area) {
  const out = new Map();
  for (const d of differences) {
    if (d.area !== area || d.record === null) continue;
    if (!out.has(d.index)) out.set(d.index, new Set());
    out.get(d.index).add(d.record);
  }
  return out;
}

/** Index ranges: `0x00-0x0f, 0x11, 0x1f-0x87`. */
export function formatRanges(indices) {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? hexIndex(sorted[i]) : `${hexIndex(sorted[i])}-${hexIndex(sorted[j])}`);
    i = j + 1;
  }
  return parts.join(', ');
}

// ---------------------------------------------------------------------------
// LED: [hue u16 LE][saturation] (model/led-colors)
// ---------------------------------------------------------------------------

/**
 * Groups the records of an LED map by 3-byte value, largest group first.
 * `hue` = bytes 1-2 as u16 LE (degrees), `saturation` = byte 3 (0-100),
 * `hex` = colour shown at full brightness (brightness is not transmitted),
 * null with `off` true for a switched-off LED (`00 00 96`).
 */
export function ledGroups(records) {
  const groups = new Map();
  for (const r of records) {
    const key = Array.from(r.value, hex2).join(' ');
    if (!groups.has(key)) {
      groups.set(key, {
        value: key,
        hue: r.value[0] | (r.value[1] << 8),
        saturation: r.value[2],
        hex: ledValueToHex(r.value),
        off: isLedOff(r.value),
        indices: [],
      });
    }
    groups.get(key).indices.push(r.index);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, count: g.indices.length, ranges: formatRanges(g.indices) }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

// ---------------------------------------------------------------------------
// Modules (§9.2, §9.4, §9.5)
// ---------------------------------------------------------------------------

/** Config type from the 3rd byte of the list entry (confirmed by the settings capture). */
export function moduleTypeName(typeByte) {
  if (typeByte === MODULE_TYPE.EMPTY) return t('format.module.empty');
  return moduleTypeInfo(typeByte)?.name.toUpperCase() ?? `type 0x${hex2(typeByte)}`;
}

const MODULE_SLOT_NAMES = {
  0x4a: 'touch (1)',
  0x4b: 'touch (2)',
  0x4c: 'track (1)',
  0x4d: 'track (2)',
  0x4e: 'tune (1)',
  0x4f: 'tune (2)',
  0x50: null,
  0x51: null,
};

export function moduleSlotName(index) {
  if (MODULE_SLOT_NAMES[index] === null) return t('format.module.unused');
  return MODULE_SLOT_NAMES[index] ?? '?';
}

/** Module slot value: config 1-3, none (0) or unassigned (0x78). */
export function moduleSlotValue(value) {
  if (value === 0) return t('format.module.noModule');
  if (value === 0x78) return t('format.module.unassigned');
  return `config ${value}`;
}

/**
 * NayaCore name of a config record (setting or gesture), from the
 * `model/module-settings` table.
 */
export function moduleRecordName(typeByte, index) {
  return moduleRecordNameFromTable(typeByte, index);
}

// ---------------------------------------------------------------------------
// Activity timeouts (hypothesis H: three u32 LE in milliseconds)
// ---------------------------------------------------------------------------

export function activityTimeoutsMs(bytes) {
  if (!bytes || bytes.length !== 12) return null;
  return [0, 4, 8].map((o) => readU32le(bytes, o));
}

export function formatMs(ms) {
  if (ms % 60000 === 0) return `${ms / 60000} min`;
  if (ms % 1000 === 0) return `${ms / 1000} s`;
  return `${ms} ms`;
}

/** List entry name: UUID if 16 bytes, hexadecimal otherwise. */
export function formatListName(bytes) {
  const h = Array.from(bytes, hex2).join('');
  if (bytes.length === 16) return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return bytes.length ? Array.from(bytes, hex2).join(' ') : t('format.listEmpty');
}

/** A log line: `12:34:56.789  H>K  aa 00 …` or `… [warn] message`. */
export function formatLogEntry(entry) {
  const d = new Date(entry.time ?? 0);
  const stamp = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  if (entry.kind === 'frame') return `${stamp}  ${entry.dir}  ${entry.hex}`;
  return `${stamp}  [${entry.level ?? 'info'}] ${render(entry.message)}`;
}

// ---------------------------------------------------------------------------
// Normal-mode labels (jargon-free) and device state
// ---------------------------------------------------------------------------

/** LED actions (TYPE RGB) with a normal-mode label. */
const PLAIN_LED = new Set([
  'LED_EFFECT_ON_OFF',
  'LED_BRIGHTNESS_UP',
  'LED_BRIGHTNESS_DOWN',
  'LED_SPEED_UP',
  'LED_SPEED_DOWN',
  'LED_EFFECT',
  'LED_EFFECT_SELECT',
  'LED_COLOR',
]);
const PLAIN_LED_DETAIL = { SOLID: 'Solid', BREATHE: 'Breathe', SWIRL: 'Swirl', SPEC: 'Spectrum' };
const PLAIN_LED_COLORS = new Set(['WHITE', 'RED', 'GREEN', 'BLUE']);

/** Mouse, buttons excluded: known subtypes (translated short label and phrase). */
const PLAIN_MOUSE_MOVES = new Set([0, 1, 2, 4, 5, 6, 7, 8]);

const PLAIN_MOUSE_BUTTONS = new Set(['M1', 'M2', 'M3', 'M4', 'M5']);

/**
 * Readable label of a decoded action, for normal mode: `{ main, hold, full }`.
 * `main`: key text (empty for a transparent key or no action); `hold`: long
 * press action of a dual-action key (null otherwise); `full`: full sentence
 * (tooltip, details). No index, byte or command name.
 */
export function plainActionLabel(decoded) {
  // Double-tap wrapper: the tap action; the double tap itself is shown apart.
  if (decoded?.known && decoded.behaviour === 'double_tap') return plainActionLabel(decoded.params.inner);
  const cat = actionCategory(decoded);
  const p = decoded?.params ?? {};
  switch (cat) {
    case 'key': {
      const main = plainKeyLabel(p);
      return { main, hold: null, full: p.page === PAGE.CONSUMER ? t('format.plain.media', { main }) : main };
    }
    case 'trans':
      return { main: '', hold: null, full: t('format.plain.trans') };
    case 'none':
      return { main: '', hold: null, full: t('format.plain.none') };
    case 'holdtap': {
      const tap = p.tap ? plainActionLabel(p.tap) : null;
      const hold = p.hold ? plainActionLabel(p.hold) : null;
      const tapMain = tap?.main || tap?.full || '?';
      const holdMain = hold?.main || hold?.full || '?';
      return { main: tapMain, hold: holdMain, full: t('format.plain.holdTap', { tap: tap?.full ?? '?', hold: hold?.full ?? '?' }) };
    }
    case 'layer': {
      const layer = p.layer;
      const L = (k) => t(`format.plain.layer.${k}`, { layer });
      if (decoded.type === BEHAVIOUR.MO) return { main: L('mo'), hold: null, full: L('moFull') };
      if (decoded.type === BEHAVIOUR.STICKY_LAYER) return { main: L('sticky'), hold: null, full: L('stickyFull') };
      if (decoded.type === BEHAVIOUR.TO_LAYER) return { main: L('to'), hold: null, full: L('toFull') };
      return { main: L('toggle'), hold: null, full: L('toggleFull') };
    }
    case 'mouse': {
      if (p.subtype === 3) {
        const main =
          (p.buttons ?? []).map((b) => (PLAIN_MOUSE_BUTTONS.has(b) ? t(`format.plain.mouse.button.${b}`) : b)).join('+') ||
          t('format.plain.mouse.name');
        return { main, hold: null, full: t('format.plain.mouse.buttons', { buttons: main.toLowerCase() }) };
      }
      const known = PLAIN_MOUSE_MOVES.has(p.subtype);
      const short = known ? t(`format.plain.mouse.short.${p.subtype}`) : t('format.plain.mouse.name');
      const phrase = known ? t(`format.plain.mouse.phrase.${p.subtype}`) : t('format.plain.mouse.otherPhrase');
      const v = `${p.value > 0 ? '+' : ''}${p.value}`;
      return { main: `${short} ${v}`, hold: null, full: t('format.plain.mouse.move', { phrase, value: v }) };
    }
    case 'bluetooth':
      if (p.name?.startsWith('BT_DEVICE_')) return { main: `Bluetooth ${p.name.slice(10)}`, hold: null, full: t('format.plain.bluetooth.deviceFull', { n: p.name.slice(10) }) };
      if (p.name === 'BT_CLEAR') return { main: t('format.plain.bluetooth.clear'), hold: null, full: t('format.plain.bluetooth.clearFull') };
      return { main: 'Bluetooth', hold: null, full: 'Bluetooth' };
    case 'unknown':
      return { main: '?', hold: null, full: t('format.plain.unknown') };
    default: {
      if (decoded.type === BEHAVIOUR.RGB_UG && PLAIN_LED.has(p.name)) {
        const action = t(`format.plain.led.${p.name}`);
        const detail = !p.detail
          ? null
          : PLAIN_LED_COLORS.has(p.detail)
            ? t(`format.plain.led.detail.${p.detail}`)
            : (PLAIN_LED_DETAIL[p.detail] ?? null);
        const main = detail ? `${action} ${detail}` : action;
        return { main, hold: null, full: main.startsWith('LED') ? main : t('format.plain.led.full', { action: main }) };
      }
      if (decoded.type === BEHAVIOUR.OUTPUTS) {
        if (p.name === 'BT_OUT') return { main: t('format.plain.output.bt'), hold: null, full: t('format.plain.output.btFull') };
        if (p.name === 'USB_DEVICE') return { main: t('format.plain.output.usb'), hold: null, full: t('format.plain.output.usbFull') };
        return { main: '?', hold: null, full: t('format.plain.output.unknownFull') };
      }
      if (decoded.type === BEHAVIOUR.NAYA && p.name === 'MODULE_FORCE_CHARGING') {
        return { main: t('format.plain.moduleCharge'), hold: null, full: t('format.plain.moduleChargeFull') };
      }
      if (decoded.behaviour === 'empty') return { main: '', hold: null, full: t('format.plain.empty') };
      return { main: '?', hold: null, full: t('format.plain.special') };
    }
  }
}

/**
 * Device state in one word, for the top bar in normal mode:
 * `{ tone: 'ok'|'warn'|'bad', label, reasons }`. "problem" if the keyboard is
 * disconnected, not read, or the read is unsound; otherwise "read-only" if
 * writing is blocked; otherwise "ready".
 */
export function deviceHealth({ session, disconnected = false }) {
  const problem = () => t('format.health.problem');
  if (disconnected) return { tone: 'bad', label: problem(), reasons: [t('format.health.disconnected')] };
  if (!session?.profile) return { tone: 'bad', label: problem(), reasons: [t('format.health.notRead')] };
  if (session.readProblems.length) return { tone: 'bad', label: problem(), reasons: session.readProblems.map((m) => render(m)) };
  const blockers = session.writeBlockers();
  if (blockers.length) return { tone: 'warn', label: t('format.health.readOnly'), reasons: blockers.map((m) => render(m)) };
  return { tone: 'ok', label: t('format.health.ready'), reasons: [] };
}
