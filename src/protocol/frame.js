/**
 * @module protocol/frame
 *
 * Cadrage des trames « ProtocolCDC » des claviers Naya Create (PROTOCOL.md §2).
 *
 * ```
 * offset : 0    1    2    3    4     5    6       7       8       9 … LEN+5   LEN+6  LEN+7
 * champ  : AA   SRC  DST  ID   TYPE  LEN  CMD_HI  CMD_LO  STATUS  DATA…       CHK    04
 * ```
 * LEN = 3 + len(DATA) (3 ≤ LEN ≤ 0xF5, donc DATA ≤ 242 octets) ; CMD en
 * big-endian ; CHK = XOR des LEN octets de CMD_HI à la fin de DATA ; une trame
 * fait LEN + 8 octets.
 *
 * API publique :
 * - Constantes : `SOF`, `EOT`, `MAX_DATA` (242), `MAX_LEN` (0xF5), `ADDR`
 *   ({HOST, LEFT, RIGHT}), `TYPE`, `CMD` (par catégorie : `CMD.REMAP.READ_LAYER_DATA`…),
 *   `STATUS`, et les tables de noms `ADDR_NAMES`, `TYPE_NAMES`, `STATUS_NAMES`.
 * - `typeName(type)`, `commandName(type, cmd)`, `statusName(status)` → texte.
 * - `checksum(bytes) → number` : XOR de tous les octets fournis.
 * - `encodeFrame({src, dst, id = 0, type, cmd, status = 0, data = []}) → Uint8Array`.
 *   Ne fait que le cadrage : toute trame à envoyer au clavier doit d'abord
 *   passer par `whitelist.assertAllowed` (c'est ce que fait `Session`).
 * - `decodeFrame(raw) → Frame` : décode une trame complète et valide, lève une
 *   erreur sinon.
 * - `class FrameParser` : réassemblage à flux, octet par octet.
 *   - `new FrameParser({ onFrame?(frame), onDiscard?(bytes, reason) })`
 *   - `push(chunk: Uint8Array) → Frame[]` : trames complètes extraites de ce morceau.
 *   - `stats` : `{ frames, bytesDiscarded, invalidFrames }` ; `resetStats()` ; `reset()`.
 *   Resynchronisation (§2) : sur une trame invalide (LEN hors bornes, EOT ou
 *   CHK faux), on retire le premier octet puis on jette tout jusqu'au prochain
 *   0xAA. Les octets hors trame sont jetés jusqu'au prochain 0xAA.
 *
 * Type `Frame` : `{ src, dst, id, type, len, cmd, status, data: Uint8Array, raw: Uint8Array }`.
 */

import { hex2 } from './bytes.js';
import { localizedError, msg, t } from '../i18n/index.js';

export const SOF = 0xaa;
export const EOT = 0x04;
/** LEN maximal imposé par NayaCore (§2). */
export const MAX_LEN = 0xf5;
/** DATA maximal d'un paquet : MAX_LEN − 3. */
export const MAX_DATA = MAX_LEN - 3;
const MIN_LEN = 3;
const OVERHEAD = 8;

/** Adresses (§3). */
export const ADDR = Object.freeze({ HOST: 0x00, LEFT: 0x50, RIGHT: 0x51 });
export const ADDR_NAMES = Object.freeze({
  get [0x00]() {
    return t('protocol.frame.host');
  },
  0x50: 'Left',
  0x51: 'Right',
});

/** Catégories, octet TYPE (§4). */
export const TYPE = Object.freeze({
  REMAP: 0x30,
  BLE: 0xbe,
  IC_CHARGER: 0xca,
  MODULES: 0xde,
  LED: 0xed,
  POWER: 0xee,
  FIRMWARE: 0xf1,
  SPIFLASH: 0xfa,
  SYSTEM: 0xfe,
});

export const TYPE_NAMES = Object.freeze({
  0x30: 'REMAP',
  0xbe: 'BLE',
  0xca: 'IC CHARGER',
  0xde: 'MODULES',
  0xed: 'LED',
  0xee: 'POWER',
  0xf1: 'FIRMWARE',
  0xfa: 'SPIFLASH',
  0xfe: 'SYSTEM',
});

/** Codes de commande par catégorie (§6). Les noms servent au journal. */
export const CMD = Object.freeze({
  REMAP: Object.freeze({
    READ_LAYER_LIST: 0x1001,
    WRITE_LAYER_LIST: 0x1002,
    READ_LAYER_DATA: 0x1003,
    WRITE_LAYER_DATA: 0x1004,
    READ_MACRO_LIST: 0x1005,
    WRITE_MACRO_LIST: 0x1006,
    READ_MACRO_DATA: 0x1007,
    WRITE_MACRO_DATA: 0x1008,
    READ_MODULE_CONFIG_LIST: 0x1009,
    WRITE_MODULE_CONFIG_LIST: 0x100a,
    READ_MODULE_CONFIG_DATA: 0x100b,
    WRITE_MODULE_CONFIG_DATA: 0x100c,
    READ_LED_MAP_DATA: 0x100d,
    WRITE_LED_MAP_DATA: 0x100e,
    CLEAR_ALL_DATA: 0x10ca,
  }),
  SYSTEM: Object.freeze({
    MEDIA_ID_REQUEST: 0x1001,
    GET_FW_VERSION: 0x1002,
    MODULE_BATTERY_RECOVERY: 0x1003,
    GET_HW_ID_NUMBER: 0x1004,
    SET_HOST_OS: 0x1005,
    GET_KB_BATTERY_LEVEL: 0x1006,
    SET_RELEASE_MODE: 0x1007,
    TOGGLE_KEYSCAN_MODE: 0x1008,
    KEYSCAN_EVENT: 0x1009,
    SET_ACTIVITY_TIMEOUTS: 0x100a,
    GET_ACTIVITY_TIMEOUTS: 0x100b,
  }),
  BLE: Object.freeze({
    SET_PAIR_ADDRESS: 0x1001,
    GET_PAIR_ADDRESS: 0x1002,
    UNPAIR_PAIR_ADDRESS: 0x1003,
    UNPAIR_ALL_PAIRS: 0x1004,
    GET_ALL_PAIRS: 0x1005,
    GET_BLE_NAME: 0x1006,
    SET_BLE_NAME: 0x1007,
    GET_BLE_ADDRESS: 0x1008,
    SELECT_BLE_PROFILE: 0x1009,
    CLEAR_BLE_PROFILE: 0x100a,
    SELECT_BLE_OUT: 0x100b,
    GET_BLE_STATUS: 0x100c,
    GET_DONGLE_ADDR: 0x100d,
    GET_SLOTX_ADDR: 0x100e,
    GET_BLE_FW_VERSION: 0x100f,
    CLEAR_ALL_SPLIT_LINKS: 0x1010,
  }),
  MODULES: Object.freeze({
    SEND_HANDSHAKE: 0x1001,
    MODULE_DETECT: 0x1002,
    CHECK_HANDSHAKE: 0x1003,
    MODULE_FWUP: 0x1005,
    RESET_MODULE: 0x1006,
    GET_ADDRESS: 0x1007,
    GET_MODULE_FW_VERSION: 0x1008,
    GET_BATTERY: 0x1009,
    MODULE_FILE_FW_VERSION: 0x100a,
    GET_PRECISE_BATTERY_LEVEL: 0x100b,
  }),
  SPIFLASH: Object.freeze({
    TEST_FLASH: 0x1001,
    FORMAT_PARTITION: 0x1002,
    ERASE_CHIP: 0x1006,
  }),
  POWER: Object.freeze({
    MCU_BOOT_RESET: 0x10ae,
    DFU_RESET: 0x10be,
    NORMAL_RESET: 0x10ce,
  }),
});

/** Octet STATUS (§5). Les codes ≥ 0x11 sont ceux des réponses REMAP. */
export const STATUS = Object.freeze({
  OK: 0x00,
  CONTINUE: 0x01,
  INVALID_COMMAND: 0x11,
  BUSY: 0x12,
  MEMORY_FULL: 0x13,
  INVALID_FORMAT: 0x14,
  SAVE_FAILED: 0x15,
  LOAD_FAILED: 0x16,
  NVS: 0x17,
  NO_DATA: 0x18,
  INVALID_ID: 0x19,
});

export const STATUS_NAMES = Object.freeze({
  0x00: 'Final Packet/Success',
  0x01: 'Multi Packet/Continue',
  0x11: 'Invalid Command',
  0x12: 'Busy',
  0x13: 'Memory Full',
  0x14: 'Invalid Format',
  0x15: 'Save Failed',
  0x16: 'Load Failed',
  0x17: 'NVS',
  0x18: 'No Data',
  0x19: 'Invalid ID',
});

const TYPE_KEYS = Object.freeze({ 0x30: 'REMAP', 0xfe: 'SYSTEM', 0xbe: 'BLE', 0xde: 'MODULES', 0xfa: 'SPIFLASH', 0xee: 'POWER' });

const hex4 = (n) => n.toString(16).padStart(4, '0');

export function typeName(type) {
  return TYPE_NAMES[type] ?? `TYPE 0x${hex2(type)}`;
}

export function commandName(type, cmd) {
  const table = CMD[TYPE_KEYS[type]];
  if (table) {
    for (const [name, code] of Object.entries(table)) {
      if (code === cmd) return name.replace(/_/g, ' ');
    }
  }
  return `CMD 0x${hex4(cmd)}`;
}

export function statusName(status) {
  return STATUS_NAMES[status] ?? `STATUS 0x${hex2(status)}`;
}

/** XOR de tous les octets fournis (à appliquer de CMD_HI à la fin de DATA). */
export function checksum(bytes) {
  let c = 0;
  for (const b of bytes) c ^= b;
  return c;
}

function checkByte(name, v) {
  if (!Number.isInteger(v) || v < 0 || v > 0xff) throw localizedError(RangeError, 'errors.frame.invalidField', { name, value: String(v) });
}

/**
 * Construit une trame complète. `data` : Uint8Array ou tableau d'octets.
 * Ne vérifie que le cadrage, pas la liste blanche.
 */
export function encodeFrame({ src, dst, id = 0, type, cmd, status = 0, data = new Uint8Array(0) }) {
  checkByte('SRC', src);
  checkByte('DST', dst);
  checkByte('ID', id);
  checkByte('TYPE', type);
  checkByte('STATUS', status);
  if (!Number.isInteger(cmd) || cmd < 0 || cmd > 0xffff) throw localizedError(RangeError, 'errors.frame.invalidField', { name: 'CMD', value: String(cmd) });
  const payload = data instanceof Uint8Array ? data : Uint8Array.from(data);
  for (const b of payload) checkByte('DATA', b);
  if (payload.length > MAX_DATA) {
    throw localizedError(RangeError, 'errors.frame.dataTooLong', { count: payload.length, max: MAX_DATA });
  }
  const len = MIN_LEN + payload.length;
  const raw = new Uint8Array(len + OVERHEAD);
  raw[0] = SOF;
  raw[1] = src;
  raw[2] = dst;
  raw[3] = id;
  raw[4] = type;
  raw[5] = len;
  raw[6] = cmd >> 8;
  raw[7] = cmd & 0xff;
  raw[8] = status;
  raw.set(payload, 9);
  raw[len + 6] = checksum(raw.subarray(6, 6 + len));
  raw[len + 7] = EOT;
  return raw;
}

/** Problème de cadrage d'une trame complète, ou null si elle est valide. */
function frameProblem(raw) {
  if (raw.length < MIN_LEN + OVERHEAD) return msg('protocol.frame.tooShort');
  if (raw[0] !== SOF) return msg('protocol.frame.noSof');
  const len = raw[5];
  if (len < MIN_LEN || len > MAX_LEN) return msg('protocol.frame.lenOutOfRange', { len: hex2(len) });
  if (raw.length !== len + OVERHEAD) return msg('protocol.frame.lengthMismatch');
  if (raw[len + 7] !== EOT) return msg('protocol.frame.badEot');
  if (raw[len + 6] !== checksum(raw.subarray(6, 6 + len))) return msg('protocol.frame.badChecksum');
  return null;
}

function frameFromRaw(raw) {
  const len = raw[5];
  return {
    src: raw[1],
    dst: raw[2],
    id: raw[3],
    type: raw[4],
    len,
    cmd: (raw[6] << 8) | raw[7],
    status: raw[8],
    data: raw.slice(9, 6 + len),
    raw: raw.slice(),
  };
}

/** Décode une trame complète ; lève une erreur si elle est invalide. */
export function decodeFrame(raw) {
  const bytes = raw instanceof Uint8Array ? raw : Uint8Array.from(raw);
  const problem = frameProblem(bytes);
  if (problem) throw localizedError(Error, 'errors.frame.decode', { problem });
  return frameFromRaw(bytes);
}

/**
 * Réassemblage à flux. Les octets arrivent en morceaux quelconques ; chaque
 * trame complète et valide est rendue (et passée à `onFrame`).
 */
export class FrameParser {
  constructor({ onFrame, onDiscard } = {}) {
    this.onFrame = onFrame;
    this.onDiscard = onDiscard;
    this.buf = new Uint8Array(0);
    this.resetStats();
  }

  resetStats() {
    this.stats = { frames: 0, bytesDiscarded: 0, invalidFrames: 0 };
  }

  /** Vide le tampon (sans toucher aux compteurs). */
  reset() {
    this.buf = new Uint8Array(0);
  }

  /** Octets en attente d'une trame complète. */
  get pending() {
    return this.buf.length;
  }

  _discard(n, reason) {
    if (n <= 0) return;
    const dropped = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    this.stats.bytesDiscarded += n;
    if (this.onDiscard) this.onDiscard(dropped, reason);
  }

  /** Jette le premier octet puis tout jusqu'au prochain 0xAA (§2, point 4). */
  _resync(reason) {
    this.stats.invalidFrames++;
    let next = this.buf.indexOf(SOF, 1);
    if (next < 0) next = this.buf.length;
    this._discard(next, reason);
  }

  push(chunk) {
    const bytes = chunk instanceof Uint8Array ? chunk : Uint8Array.from(chunk);
    if (bytes.length) {
      const merged = new Uint8Array(this.buf.length + bytes.length);
      merged.set(this.buf, 0);
      merged.set(bytes, this.buf.length);
      this.buf = merged;
    }
    const out = [];
    for (;;) {
      if (this.buf.length === 0) break;
      if (this.buf[0] !== SOF) {
        let next = this.buf.indexOf(SOF);
        if (next < 0) next = this.buf.length;
        this._discard(next, msg('protocol.frame.outsideFrame'));
        continue;
      }
      if (this.buf.length < 6) break;
      const len = this.buf[5];
      // LEN vérifié dès l'en-tête : un 0xAA parasite suivi d'un LEN énorme ne
      // doit pas bloquer la trame suivante.
      if (len < MIN_LEN || len > MAX_LEN) {
        this._resync(msg('protocol.frame.lenOutOfRange', { len: hex2(len) }));
        continue;
      }
      const total = len + OVERHEAD;
      if (this.buf.length < total) break;
      const raw = this.buf.slice(0, total);
      const problem = frameProblem(raw);
      if (problem) {
        this._resync(problem);
        continue;
      }
      this.buf = this.buf.slice(total);
      const frame = frameFromRaw(raw);
      this.stats.frames++;
      out.push(frame);
      if (this.onFrame) this.onFrame(frame);
    }
    return out;
  }
}
