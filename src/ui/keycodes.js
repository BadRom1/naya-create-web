/**
 * @module ui/keycodes
 *
 * Mode « Trouver une touche », partie sans DOM : conversion de `KeyboardEvent.code`
 * (position physique de la touche, indépendante de la disposition du système)
 * en usage HID de la page 0x07, puis recherche des positions d'une couche qui
 * produisent cet usage. Les correspondances viennent des normes UI Events
 * (« KeyboardEvent code Values », W3C) et HID Usage Tables (USB-IF), pas de Naya.
 *
 * API publique :
 * - `CODE_TO_USAGE` : `{ [code]: usage }` (page 0x07).
 * - `usageForCode(code) → number | null`.
 * - `usagesForCode(code) → number[]` : usages recherchés pour ce code
 *   (« Backslash » couvre aussi #~ ISO, 0x32, comme le prévoit UI Events).
 * - `findKeyPositions(layerRecords, usages) → number[]` : index (0x00-0x49,
 *   triés) dont l'enregistrement est un key_press page 0x07 de l'un de ces
 *   usages, ou un hold-tap dont le tap l'est. Le masque de modificateurs de
 *   l'enregistrement est ignoré (LCTRL+Z produit aussi Z).
 * - `findMessage({ code, usage, positions }, { plain }) → string` : texte du résultat
 *   (`plain` : places sans index hexadécimal, pour le mode normal).
 * - `FIND_EDITABLE_SELECTOR` : éléments où la saisie doit passer (champs, dialogues).
 * - `shouldInterceptFindKey(event, { dialogOpen }) → 'pass' | 'exit' | 'block' | 'find'` :
 *   décision du mode pour un `keydown`/`keyup` (voir la fonction).
 */

import { KEYBOARD_USAGES, PAGE } from '../protocol/hid.js';
import { BEHAVIOUR, actionOf, decodeAction } from '../protocol/records.js';
import { hexIndex, plainUsageName, shortUsageName } from './format.js';
import { describePlace, describePosition } from './layout.js';

function buildTable() {
  const t = {};
  for (let i = 0; i < 26; i++) t[`Key${String.fromCharCode(65 + i)}`] = 0x04 + i; // KeyA-KeyZ
  for (let i = 1; i <= 9; i++) t[`Digit${i}`] = 0x1d + i; // Digit1-Digit9 : 0x1E-0x26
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
  for (let i = 1; i <= 12; i++) t[`F${i}`] = 0x39 + i; // F1-F12 : 0x3A-0x45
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
  for (let i = 1; i <= 9; i++) t[`Numpad${i}`] = 0x58 + i; // Numpad1-Numpad9 : 0x59-0x61
  Object.assign(t, {
    Numpad0: 0x62,
    NumpadDecimal: 0x63,
    IntlBackslash: 0x64,
    ContextMenu: 0x65,
    Power: 0x66,
    NumpadEqual: 0x67,
  });
  for (let i = 13; i <= 24; i++) t[`F${i}`] = 0x5b + i; // F13-F24 : 0x68-0x73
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
    // Anciens noms (navigateurs antérieurs à UI Events final).
    OSLeft: 0xe3,
    OSRight: 0xe7,
  });
  return Object.freeze(t);
}

export const CODE_TO_USAGE = buildTable();

/** Usages équivalents : la touche « Backslash » est \| (US) ou #~ (ISO) selon le clavier. */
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
    // Seules les touches de la grille (0x00-0x49) : ni emplacements de module, ni second jeu.
    if (r.kind !== 'key') continue;
    const d = decodeAction(actionOf(r));
    const direct = keyboardUsageOf(d);
    const tap = d.type === BEHAVIOUR.HOLD_TAP && d.known ? keyboardUsageOf(d.params.tap) : null;
    if (wanted.has(direct) || wanted.has(tap)) out.push(r.index);
  }
  return out.sort((a, b) => a - b);
}

const whereHex = (i) => `${hexIndex(i)} (${describePosition(i)})`;

export function findMessage({ code, usage, positions }, { plain = false } = {}) {
  if (usage === null || usage === undefined) {
    return plain ? `« ${code || '?'} » : touche non reconnue.` : `« ${code || '?'} » : touche non reconnue (pas d’usage HID connu pour ce code).`;
  }
  // Mode normal : place complète (colonne comprise) et nom du plateau (« Maj », « ⌫ »).
  const where = plain ? describePlace : whereHex;
  const raw = KEYBOARD_USAGES[usage] ?? `0x${usage.toString(16)}`;
  const name = plain ? plainUsageName(raw) : shortUsageName(raw);
  if (!positions.length) {
    return `${name} : aucune position trouvée sur la couche 0 (touche de couche, de pouce ou sur une autre couche).`;
  }
  if (positions.length === 1) return `${name} → position ${where(positions[0])}`;
  return `${name} → ${positions.length} positions : ${positions.map(where).join(', ')}`;
}

/** Cibles dont la saisie n'est jamais captée par le mode « Trouver une touche ». */
export const FIND_EDITABLE_SELECTOR = 'dialog, input, select, textarea, [contenteditable]';

const hasModifier = (e) => Boolean(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey);

/**
 * Décide du sort d'une touche pendant le mode « Trouver une touche ».
 * `event` suffit à ressembler à un `KeyboardEvent` (`type`, `key`, `repeat`,
 * modificateurs, `target`). Résultat :
 * - `'pass'` : on ne touche à rien (dialogue ouvert, ou saisie dans un champ) ;
 * - `'exit'` : Échap sans modificateur, enfoncée : sortie du mode ;
 * - `'block'` : effet habituel bloqué, sans recherche (relâchement, répétition) ;
 * - `'find'` : effet habituel bloqué, puis recherche de la touche.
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
