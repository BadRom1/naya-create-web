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
 * - REMAP écritures 0x1002, 0x1004, 0x100C, 0x100E : ID 00, STATUS 00,
 *   1 ≤ len(DATA) ≤ 242, et seulement si `ctx.writeEnabled` est vrai ;
 * - pour WRITE MODULE CONFIG DATA (0x100C), en plus, le contenu : DATA =
 *   `[config]` + au moins un enregistrement, index strictement croissants ;
 *   un réglage `[i] 01 01 [v]` accepté par `settingWriteProblems`, un geste
 *   accepté par `gestureWriteProblems` (table de `model/module-settings`),
 *   d'après le type de la config lu dans la liste (`ctx.moduleConfigTypes`,
 *   `Map<config, type>`, obligatoire). Refusés notamment : config 0, type
 *   inconnu, MODE (0x04), geste masqué ou en lecture seule, forme d'action non
 *   admise, moitié isolée ou paire inversée d'une valeur combinée, valeur hors bornes ;
 * - pour WRITE LED MAP DATA (0x100E), en plus, le contenu : DATA = `[carte]`
 *   + k ≥ 1 enregistrements de 4 octets `[LED][H lo][H hi][S]`, n° de LED
 *   ≤ 0x87 strictement croissants, teinte ≤ 359 et saturation ≤ 100
 *   (`ledValueProblems` de `model/led-colors`) ;
 * - pour WRITE LAYER LIST (0x1002), en plus, le contenu : DATA = `00` + au
 *   moins une entrée `[index][order_id][effet][len][nom × len]`, chacune
 *   identique, sauf l'effet, à l'entrée de même index de la liste des couches
 *   lue dans la session (`ctx.layerListEntries`, obligatoire : même order_id,
 *   même len, même nom), effet 0..3 (`layerEffectProblems`), pas d'index en
 *   double. Une suppression (`[i] 00 00 00`), un ajout ou un renommage de
 *   couche sont donc refusés.
 *
 * Refusé notamment : WRITE MODULE CONFIG LIST, CLEAR ALL DATA,
 * les macros, les catégories BLE / MODULES / LED / POWER / SPIFLASH / FIRMWARE,
 * toute écriture en plusieurs paquets (ID ≠ 00) et toute adresse autre que le Left.
 *
 * API publique :
 * - `class WhitelistError extends Error`.
 * - `assertAllowed(frame, ctx = {})` : `frame = { src, dst, id, type, cmd, status, data }`,
 *   `ctx = { writeEnabled?: boolean, activityTimeouts?: Uint8Array, moduleConfigTypes?: Map<number, number>,
 *   layerListEntries?: [{ index, b1, b2, name }] }` (entrées de la liste des couches lue). Lève
 *   `WhitelistError` si la trame n'est pas autorisée.
 */

import { bytesEqual } from './bytes.js';
import { ADDR, CMD, MAX_DATA, TYPE, commandName, typeName } from './frame.js';
import { combinedPairProblems, gestureWriteProblems, isGestureSlot, settingWriteProblems } from '../model/module-settings.js';
import { LED_LAST, ledValueProblems } from '../model/led-colors.js';
import { layerEffectProblems } from '../model/layer-effects.js';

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
const REMAP_WRITES = new Set([R.WRITE_LAYER_LIST, R.WRITE_LAYER_DATA, R.WRITE_MODULE_CONFIG_DATA, R.WRITE_LED_MAP_DATA]);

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
      if (cmd === R.WRITE_MODULE_CONFIG_DATA) {
        const why = moduleConfigWriteProblem(data, ctx.moduleConfigTypes);
        if (why) deny(`${what} : ${why}`);
      }
      if (cmd === R.WRITE_LED_MAP_DATA) {
        const why = ledMapWriteProblem(data);
        if (why) deny(`${what} : ${why}`);
      }
      if (cmd === R.WRITE_LAYER_LIST) {
        const why = layerListWriteProblem(data, ctx.layerListEntries);
        if (why) deny(`${what} : ${why}`);
      }
      return;
    }
    deny(`${what} non autorisée`);
  }

  deny(`catégorie ${typeName(type)} non autorisée`);
}

/**
 * Contenu d'une écriture de la liste des couches : `00` puis au moins une
 * entrée `[index][order_id][effet][len][nom × len]`. Chaque entrée doit
 * reprendre telle quelle l'entrée de même index lue sur le clavier (`read`),
 * sauf l'effet, qui doit être défini (0..3) ; pas d'index en double. Renvoie
 * la raison d'un refus, ou null.
 */
function layerListWriteProblem(data, read) {
  if (!Array.isArray(read)) return 'liste des couches non lue dans cette session';
  if (data[0] !== 0x00) return `DATA[0] = 0x${data[0].toString(16)} au lieu de 00`;
  if (data.length < 5) return 'DATA sans entrée : 00 + au moins une entrée attendue';
  const seen = new Set();
  for (let o = 1; o < data.length; ) {
    if (o + 4 > data.length) return 'entrée tronquée en fin de DATA';
    const [index, orderId, effect, len] = data.subarray(o, o + 4);
    if (o + 4 + len > data.length) return `entrée de la couche ${index} tronquée (len ${len})`;
    if (seen.has(index)) return `couche ${index} en double`;
    seen.add(index);
    const matches = read.filter((e) => e.index === index);
    if (matches.length !== 1) return matches.length ? `couche ${index} présente plusieurs fois dans la liste lue` : `couche ${index} absente de la liste lue`;
    const [ref] = matches;
    if (orderId !== ref.b1) return `couche ${index} : order_id ${orderId} au lieu de ${ref.b1} (lu)`;
    if (len !== ref.name.length) return `couche ${index} : len ${len} au lieu de ${ref.name.length} (lu)`;
    if (!bytesEqual(data.subarray(o + 4, o + 4 + len), ref.name)) return `couche ${index} : nom différent de celui lu`;
    const problems = layerEffectProblems(effect);
    if (problems.length) return `couche ${index} : ${problems.join(' ; ')}`;
    o += 4 + len;
  }
  return null;
}

/**
 * Contenu d'une écriture de carte LED : `[carte]` puis des enregistrements
 * `[LED][H lo][H hi][S]`, n° de LED ≤ 0x87 strictement croissants, valeurs
 * dans les bornes de `ledValueProblems`. Renvoie la raison d'un refus, ou null.
 */
function ledMapWriteProblem(data) {
  if (data.length < 5 || (data.length - 1) % 4 !== 0) {
    return `DATA de ${data.length} octets : [carte] + enregistrements de 4 octets attendus`;
  }
  let last = -1;
  for (let i = 1; i < data.length; i += 4) {
    const led = data[i];
    if (led > LED_LAST) return `LED 0x${led.toString(16)} hors 0x00-0x${LED_LAST.toString(16)}`;
    if (led <= last) return `LED 0x${led.toString(16)} : n° de LED non strictement croissants`;
    last = led;
    const problems = ledValueProblems(data.subarray(i + 1, i + 4));
    if (problems.length) return `LED 0x${led.toString(16)} : ${problems.join(' ; ')}`;
  }
  return null;
}

/**
 * Contenu d'une écriture de config de module : `[config]` puis des
 * enregistrements `[index][TYPE][LEN][données]`, par index strictement
 * croissant : réglages `[i] 01 01 [v]` autorisés, ou gestes autorisés par
 * `gestureWriteProblems` ; un déplacement ou défilement n'est admis qu'en valeur
 * combinée complète et correctement orientée, présente dans la même trame
 * (`combinedPairProblems`).
 * Renvoie la raison d'un refus, ou null.
 */
function moduleConfigWriteProblem(data, types) {
  if (!(types instanceof Map)) return 'types des configs non lus (liste des configs requise)';
  const config = data[0];
  const typeByte = types.get(config);
  if (data.length < 2) return 'DATA sans enregistrement : [config] + au moins un réglage attendu';
  let last = -1;
  const records = [];
  for (let o = 1; o < data.length; ) {
    if (o + 3 > data.length) return 'enregistrement tronqué en fin de DATA';
    const [index, type, len] = data.subarray(o, o + 3);
    if (o + 3 + len > data.length) return `enregistrement 0x${index.toString(16)} tronqué (LEN ${len})`;
    if (index <= last) return 'index des enregistrements non strictement croissants';
    last = index;
    if (isGestureSlot(typeByte, index)) {
      const problems = gestureWriteProblems({ configIndex: config, typeByte, index, action: data.subarray(o + 1, o + 3 + len) });
      if (problems.length) return problems.join(' ; ');
      records.push({ index, raw: data.subarray(o, o + 3 + len) });
      o += 3 + len;
      continue;
    }
    // Réglage : emplacement d'abord (config, type, MODE), puis forme, puis valeur.
    const place = settingWriteProblems({ configIndex: config, typeByte, index });
    if (place.length) return place.join(' ; ');
    if (type !== 0x01 || len !== 0x01) return `enregistrement 0x${index.toString(16)} : réglage [index] 01 01 [valeur] attendu`;
    const problems = settingWriteProblems({ configIndex: config, typeByte, index, value: data[o + 3] });
    if (problems.length) return problems.join(' ; ');
    o += 3 + len;
  }
  // Déplacement ou défilement : seulement en valeur combinée complète, présente dans cette trame.
  const pairs = combinedPairProblems(typeByte, records, new Set(records.map((r) => r.index)));
  return pairs.length ? pairs.map((p) => `config ${config}, ${p}`).join(' ; ') : null;
}
