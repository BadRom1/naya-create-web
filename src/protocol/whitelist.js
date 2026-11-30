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
import { localize, msg, render } from '../i18n/index.js';
import { joinMsgs } from './messages.js';

export class WhitelistError extends Error {
  constructor(message) {
    super(`frame refused by the whitelist: ${message}`);
    this.name = 'WhitelistError';
  }
}

/** `WhitelistError` traduisible : `detail` est un message différé. */
function refused(detail) {
  return localize(new WhitelistError(render(detail, 'en')), 'errors.whitelist.refused', { detail });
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
  const deny = (key, params) => {
    throw refused(msg(key, params));
  };
  if (!frame || typeof frame !== 'object') deny('errors.whitelist.noFrame');
  const { src, dst, id, type, cmd, status, data } = frame;
  if (!(data instanceof Uint8Array)) deny('errors.whitelist.dataType');
  for (const [name, v] of [
    ['SRC', src],
    ['DST', dst],
    ['ID', id],
    ['TYPE', type],
    ['STATUS', status],
  ]) {
    if (!isByte(v)) deny('errors.whitelist.fieldInvalid', { name });
  }
  if (!Number.isInteger(cmd) || cmd < 0 || cmd > 0xffff) deny('errors.whitelist.fieldInvalid', { name: 'CMD' });
  if (src !== ADDR.HOST) deny('errors.whitelist.src', { value: src.toString(16) });
  if (dst !== ADDR.LEFT) deny('errors.whitelist.dst', { value: dst.toString(16) });
  if (id !== 0) deny('errors.whitelist.id', { value: id.toString(16) });
  const what = `${typeName(type)} ${commandName(type, cmd)}`;

  if (type === TYPE.SYSTEM) {
    if (SYSTEM_GETS.has(cmd)) {
      if (status !== 0) deny('errors.whitelist.status00', { what });
      if (data.length !== 0) deny('errors.whitelist.dataEmpty', { what });
      return;
    }
    if (cmd === S.SET_ACTIVITY_TIMEOUTS) {
      if (!ctx.writeEnabled) deny('errors.whitelist.writeDisabled', { what });
      if (status !== 0) deny('errors.whitelist.status00', { what });
      const ref = ctx.activityTimeouts;
      if (!(ref instanceof Uint8Array) || ref.length !== 12) deny('errors.whitelist.noTimeouts', { what });
      if (!bytesEqual(data, ref)) deny('errors.whitelist.timeoutsDiffer', { what });
      return;
    }
    deny('errors.whitelist.notAllowed', { what });
  }

  if (type === TYPE.REMAP) {
    if (REMAP_READS.has(cmd)) {
      if (status !== 0 && status !== 1) deny('errors.whitelist.status0001', { what });
      if (data.length !== 1) deny('errors.whitelist.dataOneByte', { what });
      if (REMAP_LIST_READS.has(cmd) && data[0] !== 0) deny('errors.whitelist.index00', { what });
      return;
    }
    if (REMAP_WRITES.has(cmd)) {
      if (!ctx.writeEnabled) deny('errors.whitelist.writeDisabled', { what });
      if (status !== 0) deny('errors.whitelist.status00', { what });
      if (data.length < 1 || data.length > MAX_DATA) deny('errors.whitelist.dataSize', { what, count: data.length, max: MAX_DATA });
      if (cmd === R.WRITE_MODULE_CONFIG_DATA) {
        const why = moduleConfigWriteProblem(data, ctx.moduleConfigTypes);
        if (why) deny('errors.whitelist.content', { what, problem: why });
      }
      if (cmd === R.WRITE_LED_MAP_DATA) {
        const why = ledMapWriteProblem(data);
        if (why) deny('errors.whitelist.content', { what, problem: why });
      }
      if (cmd === R.WRITE_LAYER_LIST) {
        const why = layerListWriteProblem(data, ctx.layerListEntries);
        if (why) deny('errors.whitelist.content', { what, problem: why });
      }
      return;
    }
    deny('errors.whitelist.notAllowed', { what });
  }

  deny('errors.whitelist.category', { type: typeName(type) });
}

/**
 * Contenu d'une écriture de la liste des couches : `00` puis au moins une
 * entrée `[index][order_id][effet][len][nom × len]`. Chaque entrée doit
 * reprendre telle quelle l'entrée de même index lue sur le clavier (`read`),
 * sauf l'effet, qui doit être défini (0..3) ; pas d'index en double. Renvoie
 * la raison d'un refus, ou null.
 */
function layerListWriteProblem(data, read) {
  if (!Array.isArray(read)) return msg('protocol.whitelist.layerListNotRead');
  if (data[0] !== 0x00) return msg('protocol.whitelist.data0', { value: data[0].toString(16) });
  if (data.length < 5) return msg('protocol.whitelist.noEntry');
  const seen = new Set();
  for (let o = 1; o < data.length; ) {
    if (o + 4 > data.length) return msg('protocol.whitelist.entryTruncatedEnd');
    const [index, orderId, effect, len] = data.subarray(o, o + 4);
    if (o + 4 + len > data.length) return msg('protocol.whitelist.entryTruncated', { layer: index, len });
    if (seen.has(index)) return msg('protocol.whitelist.layerDuplicate', { layer: index });
    seen.add(index);
    const matches = read.filter((e) => e.index === index);
    if (matches.length !== 1) return msg(matches.length ? 'protocol.whitelist.layerSeveral' : 'protocol.whitelist.layerAbsent', { layer: index });
    const [ref] = matches;
    if (orderId !== ref.b1) return msg('protocol.whitelist.orderId', { layer: index, got: orderId, expected: ref.b1 });
    if (len !== ref.name.length) return msg('protocol.whitelist.len', { layer: index, got: len, expected: ref.name.length });
    if (!bytesEqual(data.subarray(o + 4, o + 4 + len), ref.name)) return msg('protocol.whitelist.name', { layer: index });
    const problems = layerEffectProblems(effect);
    if (problems.length) return msg('protocol.whitelist.layerProblems', { layer: index, problems: joinMsgs(problems) });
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
    return msg('protocol.whitelist.ledDataSize', { count: data.length });
  }
  let last = -1;
  for (let i = 1; i < data.length; i += 4) {
    const led = data[i];
    if (led > LED_LAST) return msg('protocol.whitelist.ledRange', { led: led.toString(16), last: LED_LAST.toString(16) });
    if (led <= last) return msg('protocol.whitelist.ledOrder', { led: led.toString(16) });
    last = led;
    const problems = ledValueProblems(data.subarray(i + 1, i + 4));
    if (problems.length) return msg('protocol.whitelist.ledProblems', { led: led.toString(16), problems: joinMsgs(problems) });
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
  if (!(types instanceof Map)) return msg('protocol.whitelist.typesNotRead');
  const config = data[0];
  const typeByte = types.get(config);
  if (data.length < 2) return msg('protocol.whitelist.noRecord');
  let last = -1;
  const records = [];
  for (let o = 1; o < data.length; ) {
    if (o + 3 > data.length) return msg('protocol.whitelist.recordTruncatedEnd');
    const [index, type, len] = data.subarray(o, o + 3);
    if (o + 3 + len > data.length) return msg('protocol.whitelist.recordTruncated', { index: index.toString(16), len });
    if (index <= last) return msg('protocol.whitelist.recordOrder');
    last = index;
    if (isGestureSlot(typeByte, index)) {
      const problems = gestureWriteProblems({ configIndex: config, typeByte, index, action: data.subarray(o + 1, o + 3 + len) });
      if (problems.length) return joinMsgs(problems);
      records.push({ index, raw: data.subarray(o, o + 3 + len) });
      o += 3 + len;
      continue;
    }
    // Réglage : emplacement d'abord (config, type, MODE), puis forme, puis valeur.
    const place = settingWriteProblems({ configIndex: config, typeByte, index });
    if (place.length) return joinMsgs(place);
    if (type !== 0x01 || len !== 0x01) return msg('protocol.whitelist.settingShape', { index: index.toString(16) });
    const problems = settingWriteProblems({ configIndex: config, typeByte, index, value: data[o + 3] });
    if (problems.length) return joinMsgs(problems);
    o += 3 + len;
  }
  // Déplacement ou défilement : seulement en valeur combinée complète, présente dans cette trame.
  const pairs = combinedPairProblems(typeByte, records, new Set(records.map((r) => r.index)));
  return pairs.length ? joinMsgs(pairs.map((p) => msg('model.plan.configPrefix', { config, problem: p }))) : null;
}
