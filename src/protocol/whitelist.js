/**
 * @module protocol/whitelist
 *
 * Point de passage unique de toute trame sortante (hôte → clavier). Tout ce qui
 * n'est pas explicitement listé ici est refusé. Règle : rien de ce qui est
 * écrit vers le clavier ne repose sur une hypothèse (H) de PROTOCOL.md.
 *
 * Autorisé :
 * - SRC = 0x00 (hôte), DST = 0x50 (Left) uniquement ;
 * - SYSTEM (0xFE) MEDIA ID REQUEST 0x1001, GET FW VERSION 0x1002,
 *   GET ACTIVITY TIMEOUTS 0x100B : ID 00, STATUS 00, DATA vide ;
 * - SYSTEM SET ACTIVITY TIMEOUTS 0x100A : ID 00, STATUS 00, DATA = exactement
 *   les 12 octets lus par GET ACTIVITY TIMEOUTS dans la session (`ctx.activityTimeouts`),
 *   et seulement si `ctx.writeEnabled` est vrai (c'est une écriture) ;
 * - REMAP (0x30) lectures 0x1001, 0x1003, 0x1009, 0x100B, 0x100D : ID 00,
 *   STATUS 00 ou 01, DATA = 1 octet (index ; 00 pour les deux listes) ;
 * - REMAP écritures 0x1004, 0x100C, 0x100E : ID 00, STATUS 00,
 *   1 ≤ len(DATA) ≤ 242, et seulement si `ctx.writeEnabled` est vrai.
 *
 * Refusé notamment : WRITE LAYER LIST, WRITE MODULE CONFIG LIST, CLEAR ALL DATA,
 * les macros, les catégories BLE / MODULES / LED / POWER / SPIFLASH / FIRMWARE,
 * toute écriture en plusieurs paquets (ID ≠ 00) et toute adresse autre que le Left.
 *
 * API publique :
 * - `class WhitelistError extends Error`.
 * - `assertAllowed(frame, ctx = {})` : `frame = { src, dst, id, type, cmd, status, data }`,
 *   `ctx = { writeEnabled?: boolean, activityTimeouts?: Uint8Array }`. Lève
 *   `WhitelistError` si la trame n'est pas autorisée.
 */

import { bytesEqual } from './bytes.js';
import { ADDR, CMD, MAX_DATA, TYPE, commandName, typeName } from './frame.js';

export class WhitelistError extends Error {
  constructor(message) {
    super(`trame refusée par la liste blanche : ${message}`);
    this.name = 'WhitelistError';
  }
}

const S = CMD.SYSTEM;
const R = CMD.REMAP;

const SYSTEM_GETS = new Set([S.MEDIA_ID_REQUEST, S.GET_FW_VERSION, S.GET_ACTIVITY_TIMEOUTS]);
const REMAP_READS = new Set([
  R.READ_LAYER_LIST,
  R.READ_LAYER_DATA,
  R.READ_MODULE_CONFIG_LIST,
  R.READ_MODULE_CONFIG_DATA,
  R.READ_LED_MAP_DATA,
]);
const REMAP_LIST_READS = new Set([R.READ_LAYER_LIST, R.READ_MODULE_CONFIG_LIST]);
const REMAP_WRITES = new Set([R.WRITE_LAYER_DATA, R.WRITE_MODULE_CONFIG_DATA, R.WRITE_LED_MAP_DATA]);

function isByte(v) {
  return Number.isInteger(v) && v >= 0 && v <= 0xff;
}

export function assertAllowed(frame, ctx = {}) {
  const deny = (why) => {
    throw new WhitelistError(why);
  };
  if (!frame || typeof frame !== 'object') deny('trame absente');
  const { src, dst, id, type, cmd, status, data } = frame;
  if (!(data instanceof Uint8Array)) deny('DATA doit être un Uint8Array');
  for (const [name, v] of [
    ['SRC', src],
    ['DST', dst],
    ['ID', id],
    ['TYPE', type],
    ['STATUS', status],
  ]) {
    if (!isByte(v)) deny(`${name} invalide`);
  }
  if (!Number.isInteger(cmd) || cmd < 0 || cmd > 0xffff) deny('CMD invalide');
  if (src !== ADDR.HOST) deny(`SRC 0x${src.toString(16)} (seul 0x00 est permis)`);
  if (dst !== ADDR.LEFT) deny(`DST 0x${dst.toString(16)} (seul le Left, 0x50, est permis)`);
  if (id !== 0) deny(`ID 0x${id.toString(16)} (paquet unique seulement)`);
  const what = `${typeName(type)} ${commandName(type, cmd)}`;

  if (type === TYPE.SYSTEM) {
    if (SYSTEM_GETS.has(cmd)) {
      if (status !== 0) deny(`${what} : STATUS doit valoir 00`);
      if (data.length !== 0) deny(`${what} : DATA doit être vide`);
      return;
    }
    if (cmd === S.SET_ACTIVITY_TIMEOUTS) {
      if (!ctx.writeEnabled) deny(`${what} : écriture non activée`);
      if (status !== 0) deny(`${what} : STATUS doit valoir 00`);
      const ref = ctx.activityTimeouts;
      if (!(ref instanceof Uint8Array) || ref.length !== 12) deny(`${what} : aucun délai lu dans cette session`);
      if (!bytesEqual(data, ref)) deny(`${what} : DATA différent des 12 octets lus par GET ACTIVITY TIMEOUTS`);
      return;
    }
    deny(`${what} non autorisée`);
  }

  if (type === TYPE.REMAP) {
    if (REMAP_READS.has(cmd)) {
      if (status !== 0 && status !== 1) deny(`${what} : STATUS doit valoir 00 ou 01`);
      if (data.length !== 1) deny(`${what} : DATA doit faire 1 octet`);
      if (REMAP_LIST_READS.has(cmd) && data[0] !== 0) deny(`${what} : index 00 attendu`);
      return;
    }
    if (REMAP_WRITES.has(cmd)) {
      if (!ctx.writeEnabled) deny(`${what} : écriture non activée`);
      if (status !== 0) deny(`${what} : STATUS doit valoir 00`);
      if (data.length < 1 || data.length > MAX_DATA) deny(`${what} : DATA de ${data.length} octets (1 à ${MAX_DATA})`);
      return;
    }
    deny(`${what} non autorisée`);
  }

  deny(`catégorie ${typeName(type)} non autorisée`);
}
