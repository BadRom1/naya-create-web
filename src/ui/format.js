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

export { hex2 };
export const hexIndex = (n) => `0x${hex2(n)}`;

// ---------------------------------------------------------------------------
// Sauvegardes
// ---------------------------------------------------------------------------

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** `naya-create-backup-AAAAMMJJ-HHMMSS.json`, en heure locale. */
export function backupFileName(date = new Date(), prefix = 'naya-create-backup') {
  const d = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const t = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${prefix}-${d}-${t}.json`;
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
    if (!storage) return { ok: false, count: 0, error: 'stockage local indisponible' };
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
        if (list.length <= 1) return { ok: false, count: 0, error: e?.message ?? String(e) };
        list = list.slice(1);
      }
    }
  } catch (e) {
    return { ok: false, count: 0, error: e?.message ?? String(e) };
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

export const CATEGORY_NAMES = Object.freeze({
  key: 'touche',
  trans: 'transparente',
  none: 'aucune action',
  holdtap: 'hold-tap',
  layer: 'couche',
  mouse: 'souris',
  bluetooth: 'bluetooth',
  other: 'autre',
  unknown: 'inconnue',
});

/*
 * Libellés des usages HID : nom → [court, simple]. Le court sert au mode debug
 * (plateau d'origine, `shortActionLabel`) ; le simple au mode normal, en
 * français sans jargon. Une seule valeur : la même dans les deux modes ; `null`
 * en court : le nom HID brut en mode debug.
 */
const USAGE_LABELS = {
  ESCAPE: ['Esc'],
  BACKSPACE: ['Bksp', '⌫'],
  ENTER: ['Entrée'],
  SPACE: ['Espace'],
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
  CAPS_LOCK: ['Caps', 'Verr. Maj'],
  PRINT_SCREEN: ['ImpÉc'],
  SCROLL_LOCK: ['ScrLk', 'Arrêt défil.'],
  PAUSE: ['Pause'],
  INSERT: ['Ins', 'Inser'],
  HOME: ['Début'],
  PAGE_UP: ['PgUp', 'Page ↑'],
  DELETE: ['Suppr'],
  END: ['Fin'],
  PAGE_DOWN: ['PgDn', 'Page ↓'],
  RIGHT: ['→'],
  LEFT: ['←'],
  DOWN: ['↓'],
  UP: ['↑'],
  NUM_LOCK: ['NumLk', 'Verr. Num'],
  NON_US_BACKSLASH: ['<>'],
  APPLICATION: ['Menu', 'Menu contextuel'],
  POWER: [null, 'Marche/arrêt'],
  EXECUTE: [null, 'Exécuter'],
  HELP: [null, 'Aide'],
  MENU: [null, 'Menu'],
  SELECT: [null, 'Sélection'],
  STOP: [null, 'Stop'],
  AGAIN: [null, 'Refaire'],
  UNDO: [null, 'Annuler'],
  CUT: [null, 'Couper'],
  COPY: [null, 'Copier'],
  PASTE: [null, 'Coller'],
  FIND: [null, 'Rechercher'],
  MUTE: [null, 'Muet'],
  VOLUME_UP: [null, 'Vol+'],
  VOLUME_DOWN: [null, 'Vol−'],
  LOCKING_CAPS_LOCK: [null, 'Verr. Maj (à bascule)'],
  LOCKING_NUM_LOCK: [null, 'Verr. Num (à bascule)'],
  LOCKING_SCROLL_LOCK: [null, 'Arrêt défil. (à bascule)'],
  ALTERNATE_ERASE: [null, 'Effacement'],
  SYSREQ: [null, 'Syst'],
  CANCEL: [null, 'Abandon'],
  CLEAR: [null, 'Effacer'],
  PRIOR: [null, 'Précédent'],
  RETURN: [null, 'Retour'],
  SEPARATOR: [null, 'Séparateur'],
  OUT: [null, 'Sortie'],
  OPER: [null, 'Opération'],
  CLEAR_AGAIN: [null, 'Effacer encore'],
  CRSEL: [null, 'Sélection curseur'],
  EXSEL: [null, 'Sélection étendue'],
  THOUSANDS_SEPARATOR: [null, 'Séparateur de milliers'],
  DECIMAL_SEPARATOR: [null, 'Séparateur décimal'],
  CURRENCY_UNIT: [null, 'Monnaie'],
  CURRENCY_SUBUNIT: [null, 'Centimes'],
  LCTRL: ['LCtrl', 'Ctrl'],
  LSHIFT: ['LShift', 'Maj'],
  LALT: ['LAlt', 'Alt'],
  LGUI: ['LGui', 'Win'],
  RCTRL: ['RCtrl', 'Ctrl d.'],
  RSHIFT: ['RShift', 'Maj d.'],
  RALT: ['RAlt', 'AltGr'],
  RGUI: ['RGui', 'Win d.'],
  C_POWER: ['Power', 'Marche/arrêt'],
  C_BRIGHTNESS_UP: ['Lum+'],
  C_BRIGHTNESS_DOWN: ['Lum−'],
  C_FAST_FORWARD: [null, 'Avance rapide'],
  C_REWIND: [null, 'Retour rapide'],
  C_NEXT: ['Suiv.'],
  C_PREV: ['Préc.'],
  C_STOP: ['Stop'],
  C_PLAY_PAUSE: ['Lecture'],
  C_MUTE: ['Muet'],
  C_VOL_UP: ['Vol+'],
  C_VOL_DOWN: ['Vol−'],
};

/** Modificateurs d'une combinaison : [court, simple] (« d. » : touche de droite). */
const MOD_LABELS = {
  LCTRL: ['Ctrl', 'Ctrl'],
  LSHIFT: ['Maj', 'Maj'],
  LALT: ['Alt', 'Alt'],
  LGUI: ['Gui', 'Win'],
  RCTRL: ['RCtrl', 'Ctrl d.'],
  RSHIFT: ['RMaj', 'Maj d.'],
  RALT: ['AltGr', 'AltGr'],
  RGUI: ['RGui', 'Win d.'],
};

/** Touches du pavé numérique (« KP_… ») dans le mode normal : « Pavé * ». */
const KEYPAD = {
  ASTERISK: '*', PLUS: '+', MINUS: '−', SLASH: '/', DOT: '.', ENTER: 'Entrée', EQUAL: '=', COMMA: ',', EQUAL_AS400: '=',
  LEFT_PAREN: '(', RIGHT_PAREN: ')', LEFT_BRACE: '{', RIGHT_BRACE: '}', TAB: 'Tab', BACKSPACE: '⌫', XOR: 'XOR', CARET: '^',
  PERCENT: '%', LESS: '<', GREATER: '>', AMPERSAND: '&', DOUBLE_AMPERSAND: '&&', PIPE: '|', DOUBLE_PIPE: '||', COLON: ':',
  HASH: '#', SPACE: 'Espace', AT: '@', EXCLAMATION: '!', MEM_STORE: 'M mémoriser', MEM_RECALL: 'M rappel', MEM_CLEAR: 'M effacer',
  MEM_ADD: 'M+', MEM_SUBTRACT: 'M−', MEM_MULTIPLY: 'M×', MEM_DIVIDE: 'M÷', PLUS_MINUS: '±', CLEAR: 'Effacer',
  CLEAR_ENTRY: 'Effacer l’entrée', BINARY: 'Binaire', OCTAL: 'Octal', DECIMAL: 'Décimal', HEXADECIMAL: 'Hexadécimal',
};

/** Nom court d'un usage HID (« ESCAPE » → « Esc », « KP_1 » → « KP_1 »). */
export function shortUsageName(name) {
  return USAGE_LABELS[name]?.[0] ?? name;
}

/** Nom simple d'un usage HID, pour le mode normal (« KP_7 » → « Pavé 7 », « RSHIFT » → « Maj d. »). */
export function plainUsageName(name) {
  const entry = USAGE_LABELS[name];
  if (entry) return entry[1] ?? entry[0];
  const n = String(name ?? '');
  if (n.startsWith('page 0x')) return 'Touche inconnue';
  if (n.startsWith('KP_')) return `Pavé ${KEYPAD[n.slice(3)] ?? n.slice(3)}`;
  let m = /^INTERNATIONAL(\d)$/.exec(n);
  if (m) return `Touche internationale ${m[1]}`;
  m = /^LANG(\d)$/.exec(n);
  if (m) return `Langue ${m[1]}`;
  return n;
}

function keyLabelWith(params, column) {
  const mods = (params.modifiers ?? []).map((m) => MOD_LABELS[m]?.[column] ?? m);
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
      return { main: shortKeyLabel(p), sub: p.page === PAGE.CONSUMER ? 'média' : '' };
    case 'trans':
      return { main: '▽', sub: 'trans' };
    case 'none':
      return { main: '—', sub: 'aucune' };
    case 'holdtap': {
      const tap = p.tap && actionCategory(p.tap) === 'key' ? shortKeyLabel(p.tap.params) : (p.tap?.label ?? '?');
      const hold = p.hold ? p.hold.label : '?';
      return { main: tap, sub: `maint. ${hold}` };
    }
    case 'layer':
      return { main: decoded.label, sub: 'couche' };
    case 'mouse': {
      if (p.subtype === 3) return { main: p.buttons?.join('+') || '—', sub: 'clic souris' };
      const names = { 0: 'X', 1: 'Y', 4: 'Molette ↕', 6: 'Molette ↔' };
      const v = `${p.value > 0 ? '+' : ''}${p.value}`;
      return { main: `${names[p.subtype] ?? `type ${p.subtype}`} ${v}`, sub: 'souris' };
    }
    case 'bluetooth':
      if (p.name?.startsWith('BT_DEVICE_')) return { main: `BT ${p.name.slice(10)}`, sub: 'bluetooth' };
      if (p.name === 'BT_CLEAR') return { main: 'BT effacer', sub: 'bluetooth' };
      return { main: 'BT ?', sub: 'bluetooth' };
    case 'unknown':
      return { main: '?', sub: 'inconnu' };
    default:
      if (decoded.type === BEHAVIOUR.RGB_UG) return { main: (p.name ?? 'LED').replace(/^LED_/, ''), sub: p.detail ?? 'LED' };
      if (decoded.type === BEHAVIOUR.OUTPUTS) return { main: p.name === 'BT_OUT' ? 'Sortie BT' : p.name === 'USB_DEVICE' ? 'Sortie USB' : 'Sortie ?', sub: 'sortie' };
      if (decoded.type === BEHAVIOUR.NAYA) return { main: p.name === 'MODULE_FORCE_CHARGING' ? 'Charge mod.' : 'Naya ?', sub: 'naya' };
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
  if (typeByte === MODULE_TYPE.EMPTY) return 'vide';
  return moduleTypeInfo(typeByte)?.name.toUpperCase() ?? `type 0x${hex2(typeByte)}`;
}

const MODULE_SLOT_NAMES = {
  0x4a: 'touch (1)',
  0x4b: 'touch (2)',
  0x4c: 'track (1)',
  0x4d: 'track (2)',
  0x4e: 'tune (1)',
  0x4f: 'tune (2)',
  0x50: 'inutilisé',
  0x51: 'inutilisé',
};

export function moduleSlotName(index) {
  return MODULE_SLOT_NAMES[index] ?? '?';
}

/** Valeur d'un emplacement de module : config 1-3, aucun (0) ou non assigné (0x78). */
export function moduleSlotValue(value) {
  if (value === 0) return 'aucun module';
  if (value === 0x78) return 'non assigné (hérite ? hypothèse)';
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
  return bytes.length ? Array.from(bytes, hex2).join(' ') : '(vide)';
}

/** Une ligne de journal : « 12:34:56.789  H>K  aa 00 … » ou « … [warn] message ». */
export function formatLogEntry(entry) {
  const d = new Date(entry.time ?? 0);
  const t = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  if (entry.kind === 'frame') return `${t}  ${entry.dir}  ${entry.hex}`;
  return `${t}  [${entry.level ?? 'info'}] ${entry.message}`;
}

// ---------------------------------------------------------------------------
// Libellés du mode normal (sans jargon) et état de l'appareil
// ---------------------------------------------------------------------------

/** Actions LED (TYPE RGB) du mode normal. */
const PLAIN_LED = {
  LED_EFFECT_ON_OFF: 'LED marche/arrêt',
  LED_BRIGHTNESS_UP: 'LED plus fortes',
  LED_BRIGHTNESS_DOWN: 'LED moins fortes',
  LED_SPEED_UP: 'Effet plus rapide',
  LED_SPEED_DOWN: 'Effet plus lent',
  LED_EFFECT: 'Effet suivant',
  LED_EFFECT_SELECT: 'Effet',
  LED_COLOR: 'Couleur',
};
const PLAIN_LED_DETAIL = { SOLID: 'Solid', BREATHE: 'Breathe', SWIRL: 'Swirl', SPEC: 'Spectrum', WHITE: 'blanc', RED: 'rouge', GREEN: 'vert', BLUE: 'bleu' };

/** Souris, hors boutons : sous-type → [libellé court, phrase]. */
const PLAIN_MOUSE_MOVES = {
  0: ['Souris ↔', 'déplacement horizontal'],
  1: ['Souris ↕', 'déplacement vertical'],
  2: ['Souris', 'position fixe'],
  4: ['Molette ↕', 'molette verticale'],
  5: ['Défilement', 'défilement fixe'],
  6: ['Molette ↔', 'molette horizontale'],
  7: ['Défilement', 'défilement fixe'],
  8: ['Zoom', 'zoom'],
};

const PLAIN_MOUSE_BUTTONS = { M1: 'Clic gauche', M2: 'Clic droit', M3: 'Clic milieu', M4: 'Bouton 4', M5: 'Bouton 5' };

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
      return { main, hold: null, full: p.page === PAGE.CONSUMER ? `${main} (média)` : main };
    }
    case 'trans':
      return { main: '', hold: null, full: 'Transparente : reprend la touche de la couche en dessous' };
    case 'none':
      return { main: '', hold: null, full: 'Aucune action' };
    case 'holdtap': {
      const tap = p.tap ? plainActionLabel(p.tap) : null;
      const hold = p.hold ? plainActionLabel(p.hold) : null;
      const tapMain = tap?.main || tap?.full || '?';
      const holdMain = hold?.main || hold?.full || '?';
      return { main: tapMain, hold: holdMain, full: `Appui court : ${tap?.full ?? '?'} · appui long : ${hold?.full ?? '?'}` };
    }
    case 'layer': {
      const n = p.layer;
      if (decoded.type === BEHAVIOUR.MO) return { main: `Couche ${n}`, hold: null, full: `Couche ${n} tant que la touche est maintenue` };
      if (decoded.type === BEHAVIOUR.STICKY_LAYER) return { main: `Couche ${n} ×1`, hold: null, full: `Couche ${n} pour la touche suivante` };
      if (decoded.type === BEHAVIOUR.TO_LAYER) return { main: `→ Couche ${n}`, hold: null, full: `Passe à la couche ${n}` };
      return { main: `⇄ Couche ${n}`, hold: null, full: `Active ou désactive la couche ${n}` };
    }
    case 'mouse': {
      if (p.subtype === 3) {
        const main = (p.buttons ?? []).map((b) => PLAIN_MOUSE_BUTTONS[b] ?? b).join('+') || 'Souris';
        return { main, hold: null, full: `Souris : ${main.toLowerCase()}` };
      }
      const [short, phrase] = PLAIN_MOUSE_MOVES[p.subtype] ?? ['Souris', 'action souris'];
      const v = `${p.value > 0 ? '+' : ''}${p.value}`;
      return { main: `${short} ${v}`, hold: null, full: `Souris : ${phrase} ${v}` };
    }
    case 'bluetooth':
      if (p.name?.startsWith('BT_DEVICE_')) return { main: `Bluetooth ${p.name.slice(10)}`, hold: null, full: `Bluetooth : appareil ${p.name.slice(10)}` };
      if (p.name === 'BT_CLEAR') return { main: 'Oublier Bluetooth', hold: null, full: 'Bluetooth : oublier l’appareil' };
      return { main: 'Bluetooth', hold: null, full: 'Bluetooth' };
    case 'unknown':
      return { main: '?', hold: null, full: 'Action inconnue' };
    default: {
      if (decoded.type === BEHAVIOUR.RGB_UG && PLAIN_LED[p.name]) {
        const detail = p.detail ? PLAIN_LED_DETAIL[p.detail] ?? null : null;
        const main = detail ? `${PLAIN_LED[p.name]} ${detail}` : PLAIN_LED[p.name];
        return { main, hold: null, full: main.startsWith('LED') ? main : `LED : ${main}` };
      }
      if (decoded.type === BEHAVIOUR.OUTPUTS) {
        if (p.name === 'BT_OUT') return { main: 'Vers Bluetooth', hold: null, full: 'Envoyer les touches en Bluetooth' };
        if (p.name === 'USB_DEVICE') return { main: 'Vers USB', hold: null, full: 'Envoyer les touches par le câble USB' };
        return { main: '?', hold: null, full: 'Sortie non reconnue' };
      }
      if (decoded.type === BEHAVIOUR.NAYA && p.name === 'MODULE_FORCE_CHARGING') {
        return { main: 'Charger modules', hold: null, full: 'Recharge forcée des modules' };
      }
      if (decoded.behaviour === 'empty') return { main: '', hold: null, full: 'Emplacement vide' };
      return { main: '?', hold: null, full: 'Action spéciale non reconnue' };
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
  if (disconnected) return { tone: 'bad', label: 'problème', reasons: ['clavier déconnecté'] };
  if (!session?.profile) return { tone: 'bad', label: 'problème', reasons: ['profil non lu'] };
  if (session.readProblems.length) return { tone: 'bad', label: 'problème', reasons: [...session.readProblems] };
  const blockers = session.writeBlockers();
  if (blockers.length) return { tone: 'warn', label: 'lecture seule', reasons: blockers };
  return { tone: 'ok', label: 'prêt', reasons: [] };
}
