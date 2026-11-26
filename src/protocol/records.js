/**
 * @module protocol/records
 *
 * Formats des données REMAP (PROTOCOL.md §6.1, §9) : réassemblage des lectures
 * multi-paquets, découpage des flux en enregistrements, décodage lisible des
 * actions, et encodeurs limités à ce que l'éditeur v1 sait écrire.
 *
 * Conventions :
 * - Un **flux** (stream) est la concaténation des DATA des paquets d'une
 *   lecture, **octet d'index retiré de chaque paquet** (§6.1). Pour une liste
 *   (couches ou configs), l'octet statique `00` est donc retiré lui aussi : le
 *   flux d'une liste commence directement par la première entrée.
 * - Un **enregistrement** garde toujours ses octets bruts (`raw`), index
 *   compris ; le flux se reconstitue en concaténant les `raw` dans l'ordre.
 * - Une **action** est `[TYPE][LEN][données]`, c'est-à-dire un enregistrement
 *   TLV sans son octet d'index.
 *
 * API publique :
 * - Plages : `KEY_FIRST` (0x00), `KEY_LAST` (0x49), `KEY_COUNT` (74),
 *   `MODULE_SLOT_FIRST` (0x4A), `MODULE_SLOT_LAST` (0x51), `SECOND_SET_FIRST`
 *   (0x52), `SECOND_SET_LAST` (0x9B), `LED_RECORD_SIZE` (4).
 * - `BEHAVIOUR` (codes TYPE §9.3), `BEHAVIOUR_NAMES`, `EMITTED_LEN` (LEN de
 *   chaque TYPE émis par NayaCore).
 * - `class MalformedStreamError extends Error`.
 * - `joinPackets(packets, expectedIndex?) → { index, stream, ids, statuses, indexes, problems }`
 *   où `packets = [{ id, status, data }]` (data = DATA du paquet, index compris).
 * - `parseList(stream) → [{ index, b1, b2, name, raw }]` (§9.1, §9.4).
 * - `parseLayerStream(stream) → Record[]` (§9.2) : `kind` = `'key'`
 *   (0x00-0x49, TLV), `'module-slot'` (0x4A-0x51, 3 octets fixes
 *   `[index][valeur][00]`, champ `value`), `'second'` (0x52-0x9B, TLV) ou
 *   `'other'` (TLV au-delà).
 * - `parseModuleConfigStream(stream) → Record[]` (§9.5) : `kind` = `'setting'`
 *   (TYPE 01 LEN 1, champ `value`) ou `'binding'`.
 * - `parseLedStream(stream) → Record[]` (§9.6) : `kind` = `'led'`, champ `value`
 *   (les 3 octets bruts).
 * - `serializeRecords(records) → Uint8Array`.
 * - `actionOf(record) → Uint8Array` : `[TYPE][LEN][données]` d'un enregistrement TLV.
 * - `decodeAction(action) → { type, behaviour, known, params, label }`.
 * - Encodeurs (renvoient une action) : `encodeKey({usage, page = 0x07, mods = 0})`,
 *   `encodeMo(layer)`, `encodeTrans()`, `encodeNone()`, `encodeMouse(p1, p2)`,
 *   `encodeRgb(opération, argument = 0)` (LED rgb_ug, `09 08 [p1 u32 LE][p2 u32 LE]`),
 *   `encodeHoldTap({layer, tap: {usage, page, mods}, termMs = 200, flavour = 0})`.
 * - `HOLD_TAP_FLAVOUR` (0), `HOLD_TAP_TERM_MS` (200) : seule forme de hold-tap inscriptible.
 * - `writableKeyActionProblems(action, { layer, layerIndices }) → string[]` :
 *   vide si l'action peut être écrite sur une touche (formes et valeurs
 *   observées en capture, ou connues par le décompilé ; jamais d'hypothèse).
 * - `writableGestureActionProblems(action, { movement = false }) → string[]` :
 *   vide si l'action peut être écrite dans un emplacement de geste de module :
 *   aucune action (`07 00`), touche HID (mêmes contrôles que sur une touche),
 *   bouton de souris M1-M4 (`0f 08 03 00 00 00 [1|2|4|8] 00 00 00`) et, si
 *   `movement` (axe combinable : seulement en valeur combinée, contrôlée par le
 *   modèle), déplacement ou défilement d'un cran (`0f 08 [0|1|4|6] 00 00 00 [±1]`)
 *   et LED rgb_ug LED_BRIGHTNESS_UP/DOWN, LED_SPEED_UP/DOWN (`09 08 [07-0a] 00 00 00 00 00 00 00`).
 * - `GESTURE_LED_OPERATIONS` : opérations rgb_ug admises dans un geste (valeurs combinées LED ;
 *   un test vérifie que les LED du catalogue `COMBINED_VALUES` en font partie).
 * - `isNoneAction(action)` : vrai pour « aucune action » (`07 00`).
 * - `MOUSE_BUTTON_MASKS` (M1-M4), `MOUSE_MOVEMENT` : sous-types de souris (p1) des déplacements et défilements
 *   vus dans les configs de modules : X 0, Y 1, molette verticale 4, horizontale 6.
 *
 * Type `Record` : `{ index, kind, raw: Uint8Array, type?, len?, data?, value? }`.
 */

import { concatBytes, hex2, readU16le, readU32le, readI32le, toHex, u16le, u32le } from './bytes.js';
import { KEYBOARD_USAGES, CONSUMER_USAGES, PAGE, usageName, modifierNames } from './hid.js';

export const KEY_FIRST = 0x00;
export const KEY_LAST = 0x49;
export const KEY_COUNT = KEY_LAST - KEY_FIRST + 1;
export const MODULE_SLOT_FIRST = 0x4a;
export const MODULE_SLOT_LAST = 0x51;
export const SECOND_SET_FIRST = 0x52;
export const SECOND_SET_LAST = 0x9b;
export const LED_RECORD_SIZE = 4;

/** Codes TYPE des actions (« behaviours » ZMK de NayaCore, §9.3). */
export const BEHAVIOUR = Object.freeze({
  BLUETOOTH: 0x00,
  KEY_PRESS: 0x01,
  MACRO: 0x02,
  HOLD_TAP: 0x03,
  GRAVE_ESCAPE: 0x04,
  MO: 0x05,
  NAYA: 0x06,
  NONE: 0x07,
  OUTPUTS: 0x08,
  RGB_UG: 0x09,
  STICKY_KEY: 0x0a,
  STICKY_LAYER: 0x0b,
  TO_LAYER: 0x0c,
  TOGGLE_LAYER: 0x0d,
  TRANS: 0x0e,
  MOUSE: 0x0f,
});

export const BEHAVIOUR_NAMES = Object.freeze({
  0x00: 'bluetooth',
  0x01: 'key_press',
  0x02: 'macro',
  0x03: 'hold_tap',
  0x04: 'grave_escape',
  0x05: 'mo',
  0x06: 'naya',
  0x07: 'none',
  0x08: 'outputs',
  0x09: 'rgb_ug',
  0x0a: 'sticky_key',
  0x0b: 'sticky_layer',
  0x0c: 'to_layer',
  0x0d: 'toggle_layer',
  0x0e: 'trans',
  0x0f: 'mouse',
});

/** LEN des TYPE réellement émis (macro, grave_escape et sticky_key ne le sont jamais). */
export const EMITTED_LEN = Object.freeze({
  0x00: 8,
  0x01: 4,
  0x03: 21,
  0x05: 4,
  0x06: 4,
  0x07: 0,
  0x08: 4,
  0x09: 8,
  0x0b: 4,
  0x0c: 4,
  0x0d: 4,
  0x0e: 0,
  0x0f: 8,
});

export class MalformedStreamError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MalformedStreamError';
  }
}

// ---------------------------------------------------------------------------
// Réassemblage des lectures multi-paquets (§6.1)
// ---------------------------------------------------------------------------

/**
 * Réassemble les paquets de réponse d'une lecture REMAP. Fonction pure,
 * partagée par `Session` et par les tests qui rejouent les captures.
 *
 * Lecture propre : chaque paquet commence par le même octet d'index (égal à
 * `expectedIndex` s'il est fourni), les ID valent N-1, N-2, …, 0 (pas de 1
 * exactement), le STATUS vaut 01 sauf sur le dernier paquet (00).
 */
export function joinPackets(packets, expectedIndex) {
  const problems = [];
  const ids = packets.map((p) => p.id);
  const statuses = packets.map((p) => p.status);
  const indexes = packets.map((p) => (p.data.length ? p.data[0] : null));
  const parts = [];
  if (packets.length === 0) problems.push('aucun paquet');
  const index = expectedIndex ?? indexes[0];
  packets.forEach((p, i) => {
    if (p.data.length === 0) {
      problems.push(`paquet ${i} sans octet d'index`);
      return;
    }
    if (p.data[0] !== index) problems.push(`paquet ${i} : index 0x${hex2(p.data[0])} au lieu de 0x${hex2(index)}`);
    parts.push(p.data.subarray(1));
    const last = i === packets.length - 1;
    const expectedId = packets.length - 1 - i;
    if (p.id !== expectedId) problems.push(`paquet ${i} : ID 0x${hex2(p.id)} au lieu de 0x${hex2(expectedId)}`);
    if (last && p.status !== 0x00) problems.push(`dernier paquet : STATUS 0x${hex2(p.status)} au lieu de 00`);
    if (!last && p.status !== 0x01) problems.push(`paquet ${i} : STATUS 0x${hex2(p.status)} au lieu de 01`);
  });
  return { index, stream: concatBytes(...parts), ids, statuses, indexes, problems };
}

// ---------------------------------------------------------------------------
// Découpage des flux
// ---------------------------------------------------------------------------

/** Liste des couches ou des configs : entrées `[index][b1][b2][lenNom][nom]`. */
export function parseList(stream) {
  const entries = [];
  let i = 0;
  while (i < stream.length) {
    if (i + 4 > stream.length) throw new MalformedStreamError(`liste : reste non découpé (${toHex(stream.subarray(i))})`);
    const n = stream[i + 3];
    if (i + 4 + n > stream.length) throw new MalformedStreamError(`liste : entrée ${stream[i]} tronquée`);
    entries.push({
      index: stream[i],
      b1: stream[i + 1],
      b2: stream[i + 2],
      name: stream.slice(i + 4, i + 4 + n),
      raw: stream.slice(i, i + 4 + n),
    });
    i += 4 + n;
  }
  return entries;
}

function tlvAt(stream, i, what) {
  if (i + 3 > stream.length) {
    throw new MalformedStreamError(`${what} : reste non découpé à l'offset ${i} (${toHex(stream.subarray(i))})`);
  }
  const len = stream[i + 2];
  if (i + 3 + len > stream.length) {
    throw new MalformedStreamError(`${what} : enregistrement 0x${hex2(stream[i])} tronqué (LEN ${len})`);
  }
  return {
    index: stream[i],
    type: stream[i + 1],
    len,
    data: stream.slice(i + 3, i + 3 + len),
    raw: stream.slice(i, i + 3 + len),
  };
}

/** Flux d'une couche (§9.2). Les emplacements 0x4A-0x51 ne sont pas du TLV. */
export function parseLayerStream(stream) {
  const records = [];
  let i = 0;
  while (i < stream.length) {
    const k = stream[i];
    if (k >= MODULE_SLOT_FIRST && k <= MODULE_SLOT_LAST) {
      if (i + 3 > stream.length) throw new MalformedStreamError(`couche : emplacement de module 0x${hex2(k)} tronqué`);
      records.push({ index: k, kind: 'module-slot', value: stream[i + 1], raw: stream.slice(i, i + 3) });
      i += 3;
      continue;
    }
    const r = tlvAt(stream, i, 'couche');
    r.kind = k <= KEY_LAST ? 'key' : k >= SECOND_SET_FIRST && k <= SECOND_SET_LAST ? 'second' : 'other';
    records.push(r);
    i += r.raw.length;
  }
  return records;
}

/** Flux d'une config de module (§9.5) : TLV ; TYPE 01 LEN 1 = réglage. */
export function parseModuleConfigStream(stream) {
  const records = [];
  let i = 0;
  while (i < stream.length) {
    const r = tlvAt(stream, i, 'config de module');
    if (r.type === 0x01 && r.len === 1) {
      r.kind = 'setting';
      r.value = r.data[0];
    } else {
      r.kind = 'binding';
    }
    records.push(r);
    i += r.raw.length;
  }
  return records;
}

/** Carte LED (§9.6) : enregistrements fixes `[LED][3 octets]`. */
export function parseLedStream(stream) {
  if (stream.length % LED_RECORD_SIZE !== 0) {
    throw new MalformedStreamError(`carte LED : longueur ${stream.length} non multiple de 4`);
  }
  const records = [];
  for (let i = 0; i < stream.length; i += LED_RECORD_SIZE) {
    records.push({ index: stream[i], kind: 'led', value: stream.slice(i + 1, i + 4), raw: stream.slice(i, i + 4) });
  }
  return records;
}

export function serializeRecords(records) {
  return concatBytes(...records.map((r) => r.raw));
}

/** Action `[TYPE][LEN][données]` d'un enregistrement TLV. */
export function actionOf(record) {
  if (record.kind === 'module-slot' || record.kind === 'led') {
    throw new TypeError(`actionOf : un enregistrement ${record.kind} n'est pas une action`);
  }
  return record.raw.slice(1);
}

// ---------------------------------------------------------------------------
// Décodage lisible des actions (§9.3)
// ---------------------------------------------------------------------------

const FLAVOURS = ['hold-preferred', 'balanced', 'tap-preferred', 'tap-unless-interrupted'];

const RGB_OPS = {
  0x00: 'LED_EFFECT_ON_OFF',
  0x07: 'LED_BRIGHTNESS_UP',
  0x08: 'LED_BRIGHTNESS_DOWN',
  0x09: 'LED_SPEED_UP',
  0x0a: 'LED_SPEED_DOWN',
  0x0b: 'LED_EFFECT',
  0x0d: 'LED_EFFECT_SELECT',
  0x0f: 'LED_COLOR',
};
const RGB_EFFECTS = ['SOLID', 'BREATHE', 'SWIRL', 'SPEC'];
/** Valeurs de p2 observées pour LED_COLOR (C+B) : WHITE, RED, GREEN, BLUE. */
const RGB_COLORS = { 0x00000064: 'WHITE', 0x00006464: 'RED', 0x00786464: 'GREEN', 0x00f06464: 'BLUE' };

const MOUSE_SUBTYPES = {
  0: 'déplacement X',
  1: 'déplacement Y',
  2: 'position statique',
  3: 'boutons',
  4: 'molette verticale',
  5: 'défilement statique',
  6: 'molette horizontale',
  7: 'défilement statique',
  8: 'zoom',
};

function keyLabel(usage, page, mods) {
  return [...modifierNames(mods), usageName(page, usage)].join('+');
}

/** Paramètres p1/p2 d'une action hold ou tap d'un hold-tap → action autonome. */
function subAction(type, p) {
  const len = EMITTED_LEN[type];
  if (len === undefined) return null;
  return concatBytes(type, len, p.subarray(0, len));
}

/**
 * Décode une action `[TYPE][LEN][données]`. Ne lève jamais d'exception : une
 * action inconnue ou mal formée donne `behaviour: 'unknown'`.
 */
export function decodeAction(action) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const unknown = (why) => ({
    type: bytes[0],
    behaviour: 'unknown',
    known: false,
    params: { hex: toHex(bytes) },
    label: `inconnu (${toHex(bytes)}${why ? ` ; ${why}` : ''})`,
  });
  if (bytes.length < 2) return unknown('trop court');
  const type = bytes[0];
  const len = bytes[1];
  const data = bytes.subarray(2);
  if (data.length !== len) return unknown('LEN incohérent');
  if (type === BEHAVIOUR.BLUETOOTH && len === 0) {
    return { type, behaviour: 'empty', known: true, params: {}, label: '(vide)' };
  }
  const behaviour = BEHAVIOUR_NAMES[type];
  if (behaviour === undefined) return unknown('TYPE inconnu');
  if (EMITTED_LEN[type] === undefined) {
    return { type, behaviour, known: false, params: { hex: toHex(data) }, label: `${behaviour} (jamais émis par NayaCore)` };
  }
  if (EMITTED_LEN[type] !== len) return unknown(`LEN ${len} au lieu de ${EMITTED_LEN[type]}`);
  const p1 = len >= 4 ? readU32le(data, 0) : 0;
  const p2 = len >= 8 ? readU32le(data, 4) : 0;
  const ok = (params, label) => ({ type, behaviour, known: true, params, label });
  switch (type) {
    case BEHAVIOUR.BLUETOOTH: {
      let name = null;
      if (p1 === 3 && p2 >= 1 && p2 <= 4) name = `BT_DEVICE_${p2}`;
      else if (p1 === 0 && p2 === 0) name = 'BT_CLEAR';
      return ok({ command: p1, argument: p2, name }, name ? `Bluetooth : ${name}` : `Bluetooth p1=${p1} p2=${p2}`);
    }
    case BEHAVIOUR.KEY_PRESS: {
      const usage = readU16le(data, 0);
      const page = data[2];
      const mods = data[3];
      return ok(
        { usage, page, mods, modifiers: modifierNames(mods), name: usageName(page, usage) },
        keyLabel(usage, page, mods),
      );
    }
    case BEHAVIOUR.HOLD_TAP: {
      const holdType = data[0];
      const tapType = data[1];
      const flavour = data[2];
      const termMs = readU16le(data, 3);
      const holdBytes = subAction(holdType, data.subarray(5, 13));
      const tapBytes = subAction(tapType, data.subarray(13, 21));
      const hold = holdBytes ? decodeAction(holdBytes) : null;
      const tap = tapBytes ? decodeAction(tapBytes) : null;
      const flavourName = FLAVOURS[flavour] ?? `flavour ${flavour}`;
      return ok(
        {
          holdType,
          tapType,
          flavour,
          flavourName,
          termMs,
          holdParams: data.slice(5, 13),
          tapParams: data.slice(13, 21),
          hold,
          tap,
        },
        `Maintien : ${hold ? hold.label : `TYPE 0x${hex2(holdType)}`} / Tap : ${tap ? tap.label : `TYPE 0x${hex2(tapType)}`} (${termMs} ms, ${flavourName})`,
      );
    }
    case BEHAVIOUR.MO:
      return ok({ layer: p1 }, `MO(${p1})`);
    case BEHAVIOUR.NAYA: {
      const name = p1 === 0x191 ? 'MODULE_FORCE_CHARGING' : null;
      return ok({ code: p1, name }, name ? `Naya : ${name}` : `Naya 0x${p1.toString(16)}`);
    }
    case BEHAVIOUR.NONE:
      return ok({}, 'Aucune action');
    case BEHAVIOUR.OUTPUTS: {
      const name = { 1: 'USB_DEVICE', 2: 'BT_OUT' }[p1] ?? null;
      return ok({ output: p1, name }, name ? `Sortie : ${name}` : `Sortie ${p1}`);
    }
    case BEHAVIOUR.RGB_UG: {
      const op = RGB_OPS[p1] ?? null;
      let label = op ? `LED : ${op}` : `LED p1=${p1}`;
      let detail = null;
      if (p1 === 0x0d) detail = RGB_EFFECTS[p2] ?? `effet ${p2}`;
      else if (p1 === 0x0f) detail = RGB_COLORS[p2] ?? `octets ${toHex(data.subarray(4, 8))}`;
      else if (p2 !== 0) detail = `p2=${p2}`;
      if (detail) label += ` ${detail}`;
      return ok({ operation: p1, name: op, argument: p2, detail }, label);
    }
    case BEHAVIOUR.STICKY_LAYER:
      return ok({ layer: p1 }, `OSL(${p1})`);
    case BEHAVIOUR.TO_LAYER:
      return ok({ layer: p1 }, `TO(${p1})`);
    case BEHAVIOUR.TOGGLE_LAYER:
      return ok({ layer: p1 }, `TG(${p1})`);
    case BEHAVIOUR.TRANS:
      return ok({}, 'Transparente');
    case BEHAVIOUR.MOUSE: {
      const value = readI32le(data, 4);
      const subtype = MOUSE_SUBTYPES[p1] ?? null;
      let label = `Souris : ${subtype ?? `sous-type ${p1}`}`;
      const buttons = [];
      if (p1 === 3) {
        for (let b = 0; b < 5; b++) if (value & (1 << b)) buttons.push(`M${b + 1}`);
        label += ` ${buttons.join('+') || '(aucun)'}`;
      } else {
        label += ` ${value > 0 ? '+' : ''}${value}`;
      }
      return ok({ subtype: p1, subtypeName: subtype, value, buttons: p1 === 3 ? buttons : undefined }, label);
    }
    default:
      return unknown();
  }
}

// ---------------------------------------------------------------------------
// Encodeurs de l'éditeur v1
// ---------------------------------------------------------------------------

/** Hold-tap : flavour (hold-preferred) et tapping term de la seule forme capturée (§9.3). */
export const HOLD_TAP_FLAVOUR = 0;
export const HOLD_TAP_TERM_MS = 200;

/** Masque de modificateurs autorisé : LCTRL, LSHIFT, LALT, LGUI. Bits droits = (H). */
export const ALLOWED_MODS_MASK = 0x0f;

function checkKey({ usage, page, mods }) {
  if (page !== PAGE.KEYBOARD && page !== PAGE.CONSUMER) {
    throw new RangeError(`page HID 0x${hex2(page)} non prise en charge (0x07 ou 0x0C)`);
  }
  if (!Number.isInteger(mods) || mods < 0 || mods > 0xff) throw new RangeError(`masque de modificateurs invalide : ${mods}`);
  if (mods & ~ALLOWED_MODS_MASK) {
    throw new RangeError(`modificateurs droits (0x${hex2(mods & 0xf0)}) refusés : leur encodage n'est pas confirmé`);
  }
  if (page === PAGE.KEYBOARD && !(usage in KEYBOARD_USAGES)) {
    throw new RangeError(`usage clavier 0x${usage?.toString(16)} inconnu`);
  }
  if (page === PAGE.CONSUMER) {
    if (!(usage in CONSUMER_USAGES)) throw new RangeError(`usage consumer 0x${usage?.toString(16)} hors sélection`);
    if (mods !== 0) throw new RangeError('modificateurs sur un usage consumer : jamais observé');
  }
}

/** Touche HID (TYPE 0x01) : `01 04 [usage LE16] [page] [mods]`. */
export function encodeKey({ usage, page = PAGE.KEYBOARD, mods = 0 }) {
  checkKey({ usage, page, mods });
  return concatBytes(BEHAVIOUR.KEY_PRESS, 4, u16le(usage), page, mods);
}

function checkLayer(layer) {
  if (!Number.isInteger(layer) || layer < 0 || layer > 0x1d) throw new RangeError(`index de couche invalide : ${layer}`);
}

/** MO(couche) (TYPE 0x05) : `05 04 [couche u32 LE]`. */
export function encodeMo(layer) {
  checkLayer(layer);
  return concatBytes(BEHAVIOUR.MO, 4, u32le(layer));
}

/** Transparente (TYPE 0x0E) : `0e 00`. */
export function encodeTrans() {
  return new Uint8Array([BEHAVIOUR.TRANS, 0]);
}

/**
 * Souris (TYPE 0x0F, LEN 8) : `0f 08 [p1 u32 LE] [p2 i32 LE]`. p1 = 3 : boutons
 * (p2 = masque) ; p1 = 0, 1, 4, 6 : déplacement X, Y, molette verticale,
 * horizontale (p2 = pas signé).
 */
export function encodeMouse(subtype, value) {
  if (!Number.isInteger(subtype) || subtype < 0 || subtype > 8) throw new RangeError(`souris : sous-type ${subtype} invalide`);
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) throw new RangeError(`souris : valeur ${value} invalide`);
  return concatBytes(BEHAVIOUR.MOUSE, 8, u32le(subtype), u32le(value >>> 0));
}

/** LED (TYPE 0x09, LEN 8) : `09 08 [opération u32 LE] [argument u32 LE]`. */
export function encodeRgb(operation, argument = 0) {
  if (!Number.isInteger(operation) || operation < 0 || operation > 0xff) throw new RangeError(`LED : opération ${operation} invalide`);
  if (!Number.isInteger(argument) || argument < 0 || argument > 0xffffffff) throw new RangeError(`LED : argument ${argument} invalide`);
  return concatBytes(BEHAVIOUR.RGB_UG, 8, u32le(operation), u32le(argument));
}

/** Vrai si `action` (`[TYPE][LEN][données]`) est « aucune action » (`07 00`). */
export function isNoneAction(action) {
  return action.length === 2 && action[0] === BEHAVIOUR.NONE && action[1] === 0x00;
}

/** Aucune action (TYPE 0x07) : `07 00`. */
export function encodeNone() {
  return new Uint8Array([BEHAVIOUR.NONE, 0]);
}

/**
 * Hold-tap (TYPE 0x03, LEN 21) avec hold = MO(couche) et tap = touche HID,
 * seule combinaison observée en capture. L'encodeur accepte d'autres flavours
 * et délais (décodage, tests) ; `writableKeyActionProblems` n'admet à l'écriture
 * que flavour 0, 200 ms et un tap sans modificateur.
 */
export function encodeHoldTap({ layer, tap, termMs = HOLD_TAP_TERM_MS, flavour = HOLD_TAP_FLAVOUR }) {
  checkLayer(layer);
  if (!tap) throw new TypeError('encodeHoldTap : tap manquant');
  const tapKey = { usage: tap.usage, page: tap.page ?? PAGE.KEYBOARD, mods: tap.mods ?? 0 };
  checkKey(tapKey);
  if (!Number.isInteger(flavour) || flavour < 0 || flavour > 3) throw new RangeError(`flavour invalide : ${flavour}`);
  if (!Number.isInteger(termMs) || termMs < 1 || termMs > 0xffff) throw new RangeError(`tapping term invalide : ${termMs}`);
  return concatBytes(
    BEHAVIOUR.HOLD_TAP,
    21,
    BEHAVIOUR.MO,
    BEHAVIOUR.KEY_PRESS,
    flavour,
    u16le(termMs),
    u32le(layer),
    u32le(0),
    u16le(tapKey.usage),
    tapKey.page,
    tapKey.mods,
    u32le(0),
  );
}

// ---------------------------------------------------------------------------
// Ce qui peut être écrit sur une touche
// ---------------------------------------------------------------------------

/** Sous-types de souris (p1) de déplacement et de défilement vus dans les configs de modules (C). */
export const MOUSE_MOVEMENT = Object.freeze({ X: 0, Y: 1, SCROLL_V: 4, SCROLL_H: 6 });
/**
 * Opérations LED (rgb_ug, argument 0) vues dans un geste de module, seulement en
 * valeur combinée (capture strace-led.txt) : LED_BRIGHTNESS_UP 7, _DOWN 8,
 * LED_SPEED_UP 9, _DOWN 10.
 */
export const GESTURE_LED_OPERATIONS = Object.freeze([0x07, 0x08, 0x09, 0x0a]);
/** Masques des boutons de souris admis dans un geste : M1 à M4 (vus en capture). */
export const MOUSE_BUTTON_MASKS = Object.freeze([1, 2, 4, 8]);

/**
 * Problèmes qui interdisent d'écrire `action` dans un emplacement de geste de
 * module. Seules les formes vues en capture dans les configs de modules sont
 * admises ; les déplacements et défilements (`movement`) seulement là où le
 * modèle le permet (valeur combinée d'un axe).
 */
export function writableGestureActionProblems(action, { movement = false } = {}) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const d = decodeAction(bytes);
  if (!d.known || d.behaviour === 'empty') return [`action non inscriptible dans un geste : ${d.label}`];
  switch (d.type) {
    case BEHAVIOUR.NONE:
      return [];
    case BEHAVIOUR.KEY_PRESS:
      return keyPressProblems(d.params.usage, d.params.page, d.params.mods);
    case BEHAVIOUR.MOUSE: {
      const { subtype, value } = d.params;
      if (subtype === 3) return MOUSE_BUTTON_MASKS.includes(value) ? [] : [`souris : masque de boutons ${value} non admis (M1 à M4)`];
      if (!Object.values(MOUSE_MOVEMENT).includes(subtype)) return [`souris : sous-type ${subtype} non admis dans un geste`];
      if (value !== 1 && value !== -1) return [`souris : pas de ${value} non admis (±1)`];
      if (!movement) return ['déplacement ou défilement : seulement en valeur combinée sur un axe (deux moitiés)'];
      return [];
    }
    case BEHAVIOUR.RGB_UG: {
      const { operation, argument } = d.params;
      if (!GESTURE_LED_OPERATIONS.includes(operation) || argument !== 0) {
        return [`action non inscriptible dans un geste : ${d.label} (seules les LED d'une valeur combinée)`];
      }
      if (!movement) return ['LED : seulement en valeur combinée sur un axe (deux moitiés)'];
      return [];
    }
    default:
      return [`action non inscriptible dans un geste : ${d.label} (seuls aucune action, touche et souris)`];
  }
}

function keyPressProblems(usage, page, mods) {
  try {
    checkKey({ usage, page, mods });
    return [];
  } catch (e) {
    return [e.message];
  }
}

/**
 * Problèmes qui interdisent d'écrire `action` sur une touche de la couche
 * `layer`. Seules les formes et les valeurs observées en capture (C) sont
 * admises, plus les changements de couche connus par le décompilé (G) ; les
 * modificateurs droits, les sous-codes jamais vus, la souris autre qu'un bouton
 * (sous-type 3) et tout hold-tap autre que MO + touche, flavour 0, 200 ms, tap
 * sans modificateur sont refusés. Interdits aussi : trans sur la couche 0,
 * et toute référence à une couche absente de `layerIndices`.
 */
export function writableKeyActionProblems(action, { layer, layerIndices }) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const d = decodeAction(bytes);
  const problems = [];
  const layers = new Set(layerIndices);
  const needLayer = (l) => {
    if (!layers.has(l)) problems.push(`couche ${l} inexistante`);
  };
  if (!d.known || d.behaviour === 'empty') return [`action non inscriptible : ${d.label}`];
  const data = bytes.subarray(2);
  switch (d.type) {
    case BEHAVIOUR.KEY_PRESS:
      problems.push(...keyPressProblems(d.params.usage, d.params.page, d.params.mods));
      break;
    case BEHAVIOUR.HOLD_TAP: {
      const p = d.params;
      if (p.holdType !== BEHAVIOUR.MO || p.tapType !== BEHAVIOUR.KEY_PRESS) {
        problems.push('hold-tap : seule la forme maintien = MO, tap = touche est prise en charge');
        break;
      }
      // Seule forme capturée (C) : `05 01 00 c8 00 …` = flavour 0, 200 ms, tap sans modificateur.
      if (p.flavour !== HOLD_TAP_FLAVOUR) problems.push(`hold-tap : flavour ${p.flavour} jamais observée (seule ${HOLD_TAP_FLAVOUR} l'est)`);
      if (p.termMs !== HOLD_TAP_TERM_MS) problems.push(`hold-tap : tapping term ${p.termMs} ms jamais observé (seul ${HOLD_TAP_TERM_MS} ms l'est)`);
      if (readU32le(p.holdParams, 4) !== 0 || readU32le(p.tapParams, 4) !== 0) problems.push('hold-tap : p2 non nul');
      needLayer(readU32le(p.holdParams, 0));
      if (p.tapParams[3] !== 0) problems.push('hold-tap : modificateurs sur le tap jamais observés');
      problems.push(...keyPressProblems(readU16le(p.tapParams, 0), p.tapParams[2], p.tapParams[3]));
      break;
    }
    case BEHAVIOUR.MO:
    case BEHAVIOUR.STICKY_LAYER:
    case BEHAVIOUR.TO_LAYER:
    case BEHAVIOUR.TOGGLE_LAYER:
      needLayer(d.params.layer);
      break;
    case BEHAVIOUR.TRANS:
      if (layer === 0) problems.push('transparente interdite sur la couche 0 (couche de base)');
      break;
    case BEHAVIOUR.NONE:
      break;
    case BEHAVIOUR.BLUETOOTH:
      if (!d.params.name) problems.push(`bluetooth : sous-code jamais observé (${toHex(data)})`);
      break;
    case BEHAVIOUR.OUTPUTS:
      if (!d.params.name) problems.push(`outputs : valeur jamais observée (${d.params.output})`);
      break;
    case BEHAVIOUR.NAYA:
      if (!d.params.name) problems.push(`naya : code jamais observé (0x${d.params.code.toString(16)})`);
      break;
    case BEHAVIOUR.RGB_UG: {
      const { operation: op, argument: arg } = d.params;
      const simple = [0x00, 0x07, 0x08, 0x09, 0x0a, 0x0b].includes(op) && arg === 0;
      const effect = op === 0x0d && arg <= 3;
      const color = op === 0x0f && arg in RGB_COLORS;
      if (!simple && !effect && !color) problems.push(`LED : sous-code jamais observé (${toHex(data)})`);
      break;
    }
    case BEHAVIOUR.MOUSE: {
      // Sur une touche, seul un bouton (sous-type 3, un bit) a été écrit en capture (C+J, M2).
      // Les sous-types 0, 1, 4 et 6 n'ont été vus que dans des configs de modules.
      const { subtype, value } = d.params;
      if (subtype !== 3) problems.push(`souris : sous-type ${subtype} jamais écrit sur une touche (seuls les boutons le sont)`);
      else if (![1, 2, 4, 8, 0x10].includes(value)) problems.push(`souris : masque de boutons ${value} jamais observé`);
      break;
    }
    default:
      problems.push(`action non inscriptible : ${d.label}`);
  }
  return problems;
}
