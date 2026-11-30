/**
 * @module ui/format
 *
 * Mise en forme pour l'interface, sans DOM : libellés courts des touches,
 * catégories d'actions, regroupement des cartes LED, noms des modules, nom du fichier de sauvegarde, copie locale des sauvegardes.
 * Tout est pur (ou prend le stockage en paramètre) : testé sous Node.
 */

import { hex2, readU32le } from '../protocol/bytes.js';
import { PAGE } from '../protocol/hid.js';
import { BEHAVIOUR } from '../protocol/records.js';
import { MODULE_TYPE, moduleRecordName as moduleRecordNameFromTable, moduleTypeInfo } from '../model/module-settings.js';
import { ledValueToHex } from '../model/led-colors.js';
import { errorMessage, hasKey, msg, normalizeLocale, render, t } from '../i18n/index.js';

/** Erreur traduite au moment de l'affichage (`String(x)`, `${x}`). */
const errorLabel = (e) => ({ toString: () => errorMessage(e) });

export { hex2 };
export const hexIndex = (n) => `0x${hex2(n)}`;

// ---------------------------------------------------------------------------
// Sauvegardes
// ---------------------------------------------------------------------------

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** `naya-create-backup-AAAAMMJJ-HHMMSS.json`, en heure locale. */
export function backupFileName(date = new Date(), prefix = 'naya-create-backup') {
  const d = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const hms = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${prefix}-${d}-${hms}.json`;
}

export const LOCAL_BACKUPS_KEY = 'naya-create-web:backups-before-flash';
export const LOCAL_BACKUPS_MAX = 5;

/**
 * Garde une copie d'une sauvegarde dans `storage` (localStorage), datée, en
 * ne conservant que les `max` plus récentes. Renvoie `{ ok, count, error? }` :
 * ne lève jamais (stockage plein, refusé ou absent).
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
        // Quota dépassé : on retire la plus ancienne tant qu'il en reste une autre.
        if (list.length <= 1) return { ok: false, count: 0, error: errorLabel(e) };
        list = list.slice(1);
      }
    }
  } catch (e) {
    return { ok: false, count: 0, error: errorLabel(e) };
  }
}

// ---------------------------------------------------------------------------
// Réglages booléens mémorisés dans le stockage local (mode debug, sauvegarde avant flash)
// ---------------------------------------------------------------------------

export const DEBUG_SETTING_KEY = 'naya-create-web:debug';
export const AUTO_BACKUP_SETTING_KEY = 'naya-create-web:auto-backup';

/** Réglage booléen mémorisé ? Faux par défaut, et si le stockage est absent ou refuse la lecture. */
export function loadBoolSetting(storage, key) {
  try {
    return storage?.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** Mémorise un réglage booléen (« 1 », ou clé retirée). Renvoie false si le stockage est absent ou refuse l'écriture. */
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

/** Mode debug mémorisé (désactivé par défaut). */
export const loadDebugSetting = (storage) => loadBoolSetting(storage, DEBUG_SETTING_KEY);
export const saveDebugSetting = (storage, on) => saveBoolSetting(storage, DEBUG_SETTING_KEY, on);

/** Option « Télécharger une sauvegarde avant d'écrire » mémorisée (désactivée par défaut). */
export const loadAutoBackupSetting = (storage) => loadBoolSetting(storage, AUTO_BACKUP_SETTING_KEY);
export const saveAutoBackupSetting = (storage, on) => saveBoolSetting(storage, AUTO_BACKUP_SETTING_KEY, on);

// ---------------------------------------------------------------------------
// Thème : « system » (suit prefers-color-scheme), « light » ou « dark »
// ---------------------------------------------------------------------------

/**
 * Clé du thème mémorisé. Le petit script en ligne du <head> d'index.html la
 * lit aussi, avant le rendu, pour éviter un flash : les deux doivent rester
 * d'accord (vérifié par test/theme.test.js).
 */
export const THEME_SETTING_KEY = 'naya-create-web:theme';
export const THEME_CHOICES = Object.freeze(['system', 'light', 'dark']);

/** Thème mémorisé ; « system » par défaut, pour une valeur inconnue, ou si le stockage est absent ou refuse la lecture. */
export function loadThemeSetting(storage) {
  try {
    const v = storage?.getItem(THEME_SETTING_KEY);
    return THEME_CHOICES.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Mémorise le thème (« system » retire la clé). Renvoie false pour une valeur
 * inconnue (rien n'est écrit) ou si le stockage est absent ou refuse l'écriture.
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
// Langue de l'interface (« en » ou « fr ») ; sans réglage : langues du navigateur
// ---------------------------------------------------------------------------

export const LOCALE_SETTING_KEY = 'naya-create-web:locale';

/** Langue mémorisée, ou null (aucune, inconnue, ou stockage absent ou refusant la lecture). */
export function loadLocaleSetting(storage) {
  try {
    return normalizeLocale(storage?.getItem(LOCALE_SETTING_KEY) ?? null);
  } catch {
    return null;
  }
}

/** Mémorise la langue. Renvoie false pour une langue inconnue, ou si le stockage est absent ou refuse l'écriture. */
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

/** Valeur de l'attribut `data-theme` de <html> : « light », « dark », ou null (attribut absent : thème du système). */
export function themeAttribute(choice) {
  return choice === 'light' || choice === 'dark' ? choice : null;
}

/**
 * Simulation active ? Seulement en mode debug, case cochée : hors du mode
 * debug, la case est cachée et une simulation ne doit jamais rester active.
 */
export const simulationActive = ({ debug, checked }) => Boolean(debug && checked);

/**
 * État des options d'écriture après un événement de la page :
 * - `{ type: 'init', storedAutoBackup }` : simulation décochée, sauvegarde
 *   selon le réglage mémorisé (le navigateur a pu restaurer d'autres valeurs) ;
 * - `{ type: 'debug', debug }` : en quittant le mode debug, la simulation se
 *   décoche ; la sauvegarde ne change pas ;
 * - `{ type: 'open-dialog' }` : rien n'est réinitialisé ; le bloc « Options »
 *   s'ouvre si la sauvegarde est cochée, pour que le téléchargement soit visible.
 * `current` : `{ simulate, autoBackup }` (cases actuelles). Renvoie
 * `{ simulate, autoBackup, optionsOpen }` (`optionsOpen` : null = inchangé).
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
// Actions : catégorie et libellé court
// ---------------------------------------------------------------------------

/** Catégorie d'affichage d'une action décodée (`decodeAction`). */
export function actionCategory(decoded) {
  if (!decoded || decoded.behaviour === 'unknown' || !decoded.known) return 'unknown';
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
 * Libellés des usages HID : nom → [court, simple]. Le court sert au mode debug
 * (plateau d'origine, `shortActionLabel`) ; le simple au mode normal, en
 * français sans jargon. Une seule valeur : la même dans les deux modes ; `null`
 * en court : le nom HID brut en mode debug.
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
// Les autres libellés dépendent de la langue : i18n keys.short.* et keys.plain.*.


/** Modificateurs d'une combinaison : [court, simple] (« d. » : touche de droite). */
const MOD_LABELS = {
  LCTRL: ['Ctrl', 'Ctrl'],
  LALT: ['Alt', 'Alt'],
  LGUI: ['Gui', 'Win'],
  RALT: ['AltGr', 'AltGr'],
};
const MOD_KEYS = ['keys.mod.short', 'keys.mod.plain'];

/** Touches du pavé numérique (« KP_… ») dans le mode normal : « Pavé * ». */
const KEYPAD = {
  ASTERISK: '*', PLUS: '+', MINUS: '−', SLASH: '/', DOT: '.', EQUAL: '=', COMMA: ',', EQUAL_AS400: '=',
  LEFT_PAREN: '(', RIGHT_PAREN: ')', LEFT_BRACE: '{', RIGHT_BRACE: '}', TAB: 'Tab', BACKSPACE: '⌫', XOR: 'XOR', CARET: '^',
  PERCENT: '%', LESS: '<', GREATER: '>', AMPERSAND: '&', DOUBLE_AMPERSAND: '&&', PIPE: '|', DOUBLE_PIPE: '||', COLON: ':',
  HASH: '#', AT: '@', EXCLAMATION: '!', MEM_ADD: 'M+', MEM_SUBTRACT: 'M−', MEM_MULTIPLY: 'M×', MEM_DIVIDE: 'M÷', PLUS_MINUS: '±',
};

// Libellé traduit s'il existe (anglais complet : il sert de référence), sinon null.
const tOrNull = (key) => (hasKey(key, 'en') ? t(key) : null);

function keypadName(k) {
  return KEYPAD[k] ?? tOrNull(`keys.keypad.${k}`) ?? k;
}

/** Nom court d'un usage HID (« ESCAPE » → « Esc », « KP_1 » → « KP_1 »). */
export function shortUsageName(name) {
  const entry = USAGE_LABELS[name];
  if (entry) return entry[0] ?? name;
  return tOrNull(`keys.short.${name}`) ?? name;
}

/** Nom simple d'un usage HID, pour le mode normal (« KP_7 » → « Pavé 7 », « RSHIFT » → « Maj d. »). */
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

/** Libellé court d'une touche HID décodée (TYPE 0x01). */
export function shortKeyLabel(params) {
  return keyLabelWith(params, 0);
}

/** Libellé d'une touche HID décodée, pour le mode normal (« Ctrl+Maj+K », « Maj d. », « ⌫ »). */
export function plainKeyLabel(params) {
  return keyLabelWith(params, 1);
}

/**
 * Libellé de la grille : `{ main, sub }` (sub peut être vide). Le libellé
 * complet reste `decoded.label`.
 */
export function shortActionLabel(decoded) {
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

// ---------------------------------------------------------------------------
// Différences
// ---------------------------------------------------------------------------

/**
 * Enregistrements modifiés par couche, d'après `compareProfiles(reference, cible)` :
 * `Map<indexCouche, Set<indexEnregistrement>>`.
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

/** Plages d'index : « 0x00-0x0f, 0x11, 0x1f-0x87 ». */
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
// LED : [teinte u16 LE][saturation] (model/led-colors)
// ---------------------------------------------------------------------------

/**
 * Regroupe les enregistrements d'une carte LED par valeur de 3 octets, du
 * groupe le plus grand au plus petit. `hue` = octets 1-2 en u16 LE (degrés),
 * `saturation` = octet 3 (0-100), `hex` = couleur affichée à
 * pleine luminosité (la luminosité n'est pas transmise).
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

/** Type d'une config d'après le 3e octet de l'entrée de liste (confirmé par la capture des réglages). */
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

/** Valeur d'un emplacement de module : config 1-3, aucun (0) ou non assigné (0x78). */
export function moduleSlotValue(value) {
  if (value === 0) return t('format.module.noModule');
  if (value === 0x78) return t('format.module.unassigned');
  return `config ${value}`;
}

/**
 * Nom NayaCore d'un enregistrement de config (réglage ou geste), d'après la
 * table de `model/module-settings`.
 */
export function moduleRecordName(typeByte, index) {
  return moduleRecordNameFromTable(typeByte, index);
}

// ---------------------------------------------------------------------------
// Délais d'activité (hypothèse H : trois u32 LE en millisecondes)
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

// ---------------------------------------------------------------------------
// Divers
// ---------------------------------------------------------------------------

/** Nom d'une entrée de liste : UUID si 16 octets, sinon hexadécimal. */
export function formatListName(bytes) {
  const h = Array.from(bytes, hex2).join('');
  if (bytes.length === 16) return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return bytes.length ? Array.from(bytes, hex2).join(' ') : t('format.listEmpty');
}

/** Une ligne de journal : « 12:34:56.789  H>K  aa 00 … » ou « … [warn] message ». */
export function formatLogEntry(entry) {
  const d = new Date(entry.time ?? 0);
  const stamp = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  if (entry.kind === 'frame') return `${stamp}  ${entry.dir}  ${entry.hex}`;
  return `${stamp}  [${entry.level ?? 'info'}] ${render(entry.message)}`;
}

// ---------------------------------------------------------------------------
// Libellés du mode normal (sans jargon) et état de l'appareil
// ---------------------------------------------------------------------------

/** Actions LED (TYPE RGB) du mode normal. */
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

/** Souris, hors boutons : sous-types connus (libellé court et phrase traduits). */
const PLAIN_MOUSE_MOVES = new Set([0, 1, 2, 4, 5, 6, 7, 8]);

const PLAIN_MOUSE_BUTTONS = new Set(['M1', 'M2', 'M3', 'M4', 'M5']);

/**
 * Libellé lisible d'une action décodée, pour le mode normal :
 * `{ main, hold, full }`. `main` : texte de la touche (vide pour une touche
 * transparente ou sans action) ; `hold` : action de l'appui long d'une touche
 * à double action (sinon null) ; `full` : phrase complète (infobulle, détails).
 * Aucun index, octet ni nom de commande.
 */
export function plainActionLabel(decoded) {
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
 * État de l'appareil en un mot, pour la barre du haut en mode normal :
 * `{ tone: 'ok'|'warn'|'bad', label, reasons }`. « problème » si le clavier
 * est déconnecté ou si la lecture est impropre ; sinon « lecture seule » si
 * l'écriture est bloquée ; sinon « prêt ».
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
