/**
 * @module protocol/hid
 *
 * Noms des usages HID standard (HID Usage Tables, USB-IF). Ce sont des données
 * de la norme HID, pas de Naya : page 0x07 (Keyboard/Keypad) complète de 0x04 à
 * 0xE7, et une sélection de la page 0x0C (Consumer).
 *
 * API publique :
 * - `PAGE` : `{ KEYBOARD: 0x07, CONSUMER: 0x0C }`.
 * - `KEYBOARD_USAGES` : `{ [usage]: nom }` (0x04-0xE7 ; les codes réservés
 *   0xA5-0xAF et 0xDE-0xDF sont absents).
 * - `CONSUMER_USAGES` : `{ [usage]: nom }` (sélection).
 * - `MODIFIER_BITS` : bits du masque de modificateurs `{ LCTRL: 0x01, … RGUI: 0x80 }`.
 * - `usageName(page, usage) → string` : nom, ou « page 0xPP usage 0xUUUU ».
 * - `modifierNames(mask) → string[]`.
 */

export const PAGE = Object.freeze({ KEYBOARD: 0x07, CONSUMER: 0x0c });

/** Bits du masque de modificateurs (même ordre que les usages 0xE0-0xE7). */
export const MODIFIER_BITS = Object.freeze({
  LCTRL: 0x01,
  LSHIFT: 0x02,
  LALT: 0x04,
  LGUI: 0x08,
  RCTRL: 0x10,
  RSHIFT: 0x20,
  RALT: 0x40,
  RGUI: 0x80,
});

function buildKeyboard() {
  const t = {};
  for (let i = 0; i < 26; i++) t[0x04 + i] = String.fromCharCode(65 + i); // A-Z
  for (let i = 0; i < 9; i++) t[0x1e + i] = String(i + 1); // 1-9
  t[0x27] = '0';
  Object.assign(t, {
    0x28: 'ENTER',
    0x29: 'ESCAPE',
    0x2a: 'BACKSPACE',
    0x2b: 'TAB',
    0x2c: 'SPACE',
    0x2d: 'MINUS',
    0x2e: 'EQUAL',
    0x2f: 'LEFT_BRACKET',
    0x30: 'RIGHT_BRACKET',
    0x31: 'BACKSLASH',
    0x32: 'NON_US_HASH',
    0x33: 'SEMICOLON',
    0x34: 'APOSTROPHE',
    0x35: 'GRAVE',
    0x36: 'COMMA',
    0x37: 'PERIOD',
    0x38: 'SLASH',
    0x39: 'CAPS_LOCK',
  });
  for (let i = 0; i < 12; i++) t[0x3a + i] = `F${i + 1}`; // F1-F12
  Object.assign(t, {
    0x46: 'PRINT_SCREEN',
    0x47: 'SCROLL_LOCK',
    0x48: 'PAUSE',
    0x49: 'INSERT',
    0x4a: 'HOME',
    0x4b: 'PAGE_UP',
    0x4c: 'DELETE',
    0x4d: 'END',
    0x4e: 'PAGE_DOWN',
    0x4f: 'RIGHT',
    0x50: 'LEFT',
    0x51: 'DOWN',
    0x52: 'UP',
    0x53: 'NUM_LOCK',
    0x54: 'KP_SLASH',
    0x55: 'KP_ASTERISK',
    0x56: 'KP_MINUS',
    0x57: 'KP_PLUS',
    0x58: 'KP_ENTER',
  });
  for (let i = 0; i < 9; i++) t[0x59 + i] = `KP_${i + 1}`; // KP_1-KP_9
  Object.assign(t, {
    0x62: 'KP_0',
    0x63: 'KP_DOT',
    0x64: 'NON_US_BACKSLASH',
    0x65: 'APPLICATION',
    0x66: 'POWER',
    0x67: 'KP_EQUAL',
  });
  for (let i = 0; i < 12; i++) t[0x68 + i] = `F${i + 13}`; // F13-F24
  Object.assign(t, {
    0x74: 'EXECUTE',
    0x75: 'HELP',
    0x76: 'MENU',
    0x77: 'SELECT',
    0x78: 'STOP',
    0x79: 'AGAIN',
    0x7a: 'UNDO',
    0x7b: 'CUT',
    0x7c: 'COPY',
    0x7d: 'PASTE',
    0x7e: 'FIND',
    0x7f: 'MUTE',
    0x80: 'VOLUME_UP',
    0x81: 'VOLUME_DOWN',
    0x82: 'LOCKING_CAPS_LOCK',
    0x83: 'LOCKING_NUM_LOCK',
    0x84: 'LOCKING_SCROLL_LOCK',
    0x85: 'KP_COMMA',
    0x86: 'KP_EQUAL_AS400',
  });
  for (let i = 0; i < 9; i++) t[0x87 + i] = `INTERNATIONAL${i + 1}`;
  for (let i = 0; i < 9; i++) t[0x90 + i] = `LANG${i + 1}`;
  Object.assign(t, {
    0x99: 'ALTERNATE_ERASE',
    0x9a: 'SYSREQ',
    0x9b: 'CANCEL',
    0x9c: 'CLEAR',
    0x9d: 'PRIOR',
    0x9e: 'RETURN',
    0x9f: 'SEPARATOR',
    0xa0: 'OUT',
    0xa1: 'OPER',
    0xa2: 'CLEAR_AGAIN',
    0xa3: 'CRSEL',
    0xa4: 'EXSEL',
    // 0xA5-0xAF : réservés
    0xb0: 'KP_00',
    0xb1: 'KP_000',
    0xb2: 'THOUSANDS_SEPARATOR',
    0xb3: 'DECIMAL_SEPARATOR',
    0xb4: 'CURRENCY_UNIT',
    0xb5: 'CURRENCY_SUBUNIT',
    0xb6: 'KP_LEFT_PAREN',
    0xb7: 'KP_RIGHT_PAREN',
    0xb8: 'KP_LEFT_BRACE',
    0xb9: 'KP_RIGHT_BRACE',
    0xba: 'KP_TAB',
    0xbb: 'KP_BACKSPACE',
    0xbc: 'KP_A',
    0xbd: 'KP_B',
    0xbe: 'KP_C',
    0xbf: 'KP_D',
    0xc0: 'KP_E',
    0xc1: 'KP_F',
    0xc2: 'KP_XOR',
    0xc3: 'KP_CARET',
    0xc4: 'KP_PERCENT',
    0xc5: 'KP_LESS',
    0xc6: 'KP_GREATER',
    0xc7: 'KP_AMPERSAND',
    0xc8: 'KP_DOUBLE_AMPERSAND',
    0xc9: 'KP_PIPE',
    0xca: 'KP_DOUBLE_PIPE',
    0xcb: 'KP_COLON',
    0xcc: 'KP_HASH',
    0xcd: 'KP_SPACE',
    0xce: 'KP_AT',
    0xcf: 'KP_EXCLAMATION',
    0xd0: 'KP_MEM_STORE',
    0xd1: 'KP_MEM_RECALL',
    0xd2: 'KP_MEM_CLEAR',
    0xd3: 'KP_MEM_ADD',
    0xd4: 'KP_MEM_SUBTRACT',
    0xd5: 'KP_MEM_MULTIPLY',
    0xd6: 'KP_MEM_DIVIDE',
    0xd7: 'KP_PLUS_MINUS',
    0xd8: 'KP_CLEAR',
    0xd9: 'KP_CLEAR_ENTRY',
    0xda: 'KP_BINARY',
    0xdb: 'KP_OCTAL',
    0xdc: 'KP_DECIMAL',
    0xdd: 'KP_HEXADECIMAL',
    // 0xDE-0xDF : réservés
    0xe0: 'LCTRL',
    0xe1: 'LSHIFT',
    0xe2: 'LALT',
    0xe3: 'LGUI',
    0xe4: 'RCTRL',
    0xe5: 'RSHIFT',
    0xe6: 'RALT',
    0xe7: 'RGUI',
  });
  return Object.freeze(t);
}

export const KEYBOARD_USAGES = buildKeyboard();

/** Sélection de la page Consumer (0x0C). */
export const CONSUMER_USAGES = Object.freeze({
  0x30: 'C_POWER',
  0x6f: 'C_BRIGHTNESS_UP',
  0x70: 'C_BRIGHTNESS_DOWN',
  0xb3: 'C_FAST_FORWARD', // vu dans une config de module Tune (capture)
  0xb4: 'C_REWIND', // idem
  0xb5: 'C_NEXT',
  0xb6: 'C_PREV',
  0xb7: 'C_STOP',
  0xcd: 'C_PLAY_PAUSE',
  0xe2: 'C_MUTE',
  0xe9: 'C_VOL_UP',
  0xea: 'C_VOL_DOWN',
});

const hex = (n, w) => n.toString(16).padStart(w, '0');

export function usageName(page, usage) {
  const table = page === PAGE.KEYBOARD ? KEYBOARD_USAGES : page === PAGE.CONSUMER ? CONSUMER_USAGES : null;
  if (table && usage in table) return table[usage];
  return `page 0x${hex(page, 2)} usage 0x${hex(usage, 4)}`;
}

export function modifierNames(mask) {
  return Object.entries(MODIFIER_BITS)
    .filter(([, bit]) => mask & bit)
    .map(([name]) => name);
}
