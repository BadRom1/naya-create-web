/**
 * @module ui/format
 *
 * Mise en forme pour l'interface, sans DOM : libellés courts des touches,
 * catégories d'actions, regroupement des cartes LED, noms (hypothétiques) des
 * modules, nom du fichier de sauvegarde, copie locale des sauvegardes.
 * Tout est pur (ou prend le stockage en paramètre) : testé sous Node.
 */

import { hex2, readU32le } from '../protocol/bytes.js';
import { PAGE } from '../protocol/hid.js';
import { BEHAVIOUR, KEY_COUNT, KEY_FIRST } from '../protocol/records.js';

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

const SHORT_USAGES = {
  ESCAPE: 'Esc',
  BACKSPACE: 'Bksp',
  ENTER: 'Entrée',
  SPACE: 'Espace',
  TAB: 'Tab',
  MINUS: '-',
  EQUAL: '=',
  LEFT_BRACKET: '[',
  RIGHT_BRACKET: ']',
  BACKSLASH: '\\',
  NON_US_HASH: '#~',
  SEMICOLON: ';',
  APOSTROPHE: "'",
  GRAVE: '`',
  COMMA: ',',
  PERIOD: '.',
  SLASH: '/',
  CAPS_LOCK: 'Caps',
  PRINT_SCREEN: 'ImpÉc',
  SCROLL_LOCK: 'ScrLk',
  PAUSE: 'Pause',
  INSERT: 'Ins',
  HOME: 'Début',
  PAGE_UP: 'PgUp',
  DELETE: 'Suppr',
  END: 'Fin',
  PAGE_DOWN: 'PgDn',
  RIGHT: '→',
  LEFT: '←',
  DOWN: '↓',
  UP: '↑',
  NUM_LOCK: 'NumLk',
  NON_US_BACKSLASH: '<>',
  APPLICATION: 'Menu',
  LCTRL: 'LCtrl',
  LSHIFT: 'LShift',
  LALT: 'LAlt',
  LGUI: 'LGui',
  RCTRL: 'RCtrl',
  RSHIFT: 'RShift',
  RALT: 'RAlt',
  RGUI: 'RGui',
  C_POWER: 'Power',
  C_BRIGHTNESS_UP: 'Lum+',
  C_BRIGHTNESS_DOWN: 'Lum−',
  C_NEXT: 'Suiv.',
  C_PREV: 'Préc.',
  C_STOP: 'Stop',
  C_PLAY_PAUSE: 'Lecture',
  C_MUTE: 'Muet',
  C_VOL_UP: 'Vol+',
  C_VOL_DOWN: 'Vol−',
};

const SHORT_MODS = { LCTRL: 'Ctrl', LSHIFT: 'Maj', LALT: 'Alt', LGUI: 'Gui', RCTRL: 'RCtrl', RSHIFT: 'RMaj', RALT: 'AltGr', RGUI: 'RGui' };

/** Nom court d'un usage HID (« ESCAPE » → « Esc », « KP_1 » → « KP_1 »). */
export function shortUsageName(name) {
  return SHORT_USAGES[name] ?? name;
}

/** Libellé court d'une touche HID décodée (TYPE 0x01). */
export function shortKeyLabel(params) {
  const mods = (params.modifiers ?? []).map((m) => SHORT_MODS[m] ?? m);
  return [...mods, shortUsageName(params.name)].join('+');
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
// Grille et différences
// ---------------------------------------------------------------------------

/** Deux blocs de 37 index de touche (0x00-0x24 et 0x25-0x49). */
export function keyBlocks() {
  const half = KEY_COUNT / 2;
  const all = Array.from({ length: KEY_COUNT }, (_, i) => KEY_FIRST + i);
  return [all.slice(0, half), all.slice(half)];
}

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
// LED (hypothèse H : [teinte u16 LE][octet 3])
// ---------------------------------------------------------------------------

/**
 * Regroupe les enregistrements d'une carte LED par valeur de 3 octets, du
 * groupe le plus grand au plus petit. Teinte supposée = octets 1-2 en u16 LE
 * (PROTOCOL.md §9.6, hypothèse).
 */
export function ledGroups(records) {
  const groups = new Map();
  for (const r of records) {
    const key = Array.from(r.value, hex2).join(' ');
    if (!groups.has(key)) {
      groups.set(key, { value: key, hue: r.value[0] | (r.value[1] << 8), byte3: r.value[2], indices: [] });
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

/** Type d'une config d'après le 3e octet de l'entrée de liste (hypothèse H). */
export function moduleTypeName(typeByte) {
  return { 0x00: 'TOUCH', 0x01: 'TRACK', 0x02: 'TUNE', 0x80: 'vide' }[typeByte] ?? `type 0x${hex2(typeByte)}`;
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

const range = (first, names) => Object.fromEntries(names.map((n, i) => [first + i, n]));

/** Noms d'index de config relevés dans le journal NayaCore (J), par type. */
const MODULE_RECORD_NAMES = {
  0x00: {
    0x00: 'POINTER_SPEED',
    0x01: 'SCROLL_SPEED',
    0x02: 'POINTER_ACCELERATION',
    ...range(0x0d, ['UP_2', 'DOWN_2', 'LEFT_2', 'RIGHT_2']),
    0x13: 'TAP_3',
    ...range(0x15, ['UP_3', 'DOWN_3', 'LEFT_3', 'RIGHT_3']),
    0x19: 'TAP_4',
    ...range(0x1b, ['UP_4', 'DOWN_4', 'LEFT_4', 'RIGHT_4']),
  },
  0x01: {
    ...range(0x05, ['UP', 'DOWN', 'LEFT', 'RIGHT', 'ROTATE_CW', 'ROTATE_CCW', 'BUTTON_1', 'BUTTON_2', 'BUTTON_3', 'BUTTON_4']),
  },
  0x02: {
    0x01: 'SCROLL_SPEED',
    0x05: 'TICK_ANGLE',
    0x06: 'TICK_CURRENT',
    0x08: 'TAP_1',
    ...range(0x0a, ['UP_1', 'DOWN_1', 'LEFT_1', 'RIGHT_1', 'TAP_2']),
    ...range(0x10, ['UP_2', 'DOWN_2', 'LEFT_2', 'RIGHT_2']),
    0x16: 'TAP_3',
    ...range(0x18, ['UP_3', 'DOWN_3', 'LEFT_3', 'RIGHT_3']),
    0x22: 'CLOCKWISE_ROTATE',
    0x23: 'COUNTER_CLOCKWISE_ROTATE',
  },
};

export function moduleRecordName(typeByte, index) {
  return MODULE_RECORD_NAMES[typeByte]?.[index] ?? null;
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
