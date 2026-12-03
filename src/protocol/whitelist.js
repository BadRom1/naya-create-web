/**
 * @module protocol/whitelist
 *
 * Single checkpoint for every outgoing frame (host → keyboard). Anything not
 * explicitly listed here is refused. Rule: nothing written to the keyboard may
 * rely on a hypothesis (H) of PROTOCOL.md, with two documented exceptions:
 * the inverted combined pair of a combinable module axis (both actions of a
 * catalogue value swapped; each half is individually a catalogue action (G),
 * and the pair equals what NayaFlow writes with `module_bindings.invert = 1`,
 * but an inverted pair has never been captured), and any combined value on
 * the Tune dial (0x22/0x23, `experimentalCombined`: never captured there, its
 * orientation is our convention). The UI marks both experimental until they
 * are verified on the keyboard. The switched-off LED value
 * `00 00 96` (NayaFlow 1.25 "LED OFF", G) is the only accepted out-of-range LED
 * value; it is confirmed on the keyboard (C, 2026-11-30: LED switched off,
 * read back `00 00 96`).
 * Key actions beyond the captured shapes, on keys only and checked by
 * `writableKeyActionProblems` (records.js) when the plan is built (this module
 * checks the size of WRITE LAYER DATA, not its content): sticky_layer,
 * to_layer and toggle_layer (`0b`/`0c`/`0d 04 [existing layer u32 LE]`, G)
 * and right-hand modifier bits on a plain key (H, standard HID layout), all
 * verified on the keyboard on 2026-11-30. Module gestures (checked here) still
 * refuse right-hand modifiers. Also verified on the keyboard on 2026-11-30:
 * the double-tap wrapper (TYPE 0x10, G+C) on key k and on its second-set record
 * 0x52+k, checked by `writableKeyActionProblems` /
 * `writableSecondSlotActionProblems` and the pair consistency of the plan;
 * nothing changes here (a layer write is still one frame of at most 242 bytes).
 *
 * Allowed:
 * - SRC = 0x00 (host), DST = 0x50 (Left) only;
 * - SYSTEM (0xFE) MEDIA ID REQUEST 0x1001, GET FW VERSION 0x1002,
 *   GET ACTIVITY TIMEOUTS 0x100B: ID 00, STATUS 00, empty DATA;
 * - SYSTEM SET ACTIVITY TIMEOUTS 0x100A: ID 00, STATUS 00, DATA = exactly the
 *   12 bytes read by GET ACTIVITY TIMEOUTS in this session (`ctx.activityTimeouts`),
 *   and only if `ctx.writeEnabled` is true (it is a write);
 * - REMAP (0x30) reads 0x1001, 0x1003, 0x1009, 0x100B, 0x100D: ID 00,
 *   STATUS 00 or 01, DATA = 1 byte (index; 00 for both lists);
 * - REMAP READ MACRO LIST 0x1005 and READ MACRO DATA 0x1007, for the
 *   read-only macro probe only: ID 00, STATUS 00 or 01, DATA = exactly `00`
 *   (list, and the data of macro index 0), the same shape as READ LAYER LIST;
 * - REMAP writes 0x1002, 0x1004, 0x100C, 0x100E: ID 00, STATUS 00,
 *   1 ≤ len(DATA) ≤ 242, and only if `ctx.writeEnabled` is true;
 * - for WRITE MODULE CONFIG DATA (0x100C), the content too: DATA =
 *   `[config]` + at least one record, strictly increasing indexes; a setting
 *   `[i] 01 01 [v]` accepted by `settingWriteProblems`, a gesture accepted by
 *   `gestureWriteProblems` (table in `model/module-settings`), based on the
 *   config type read from the list (`ctx.moduleConfigTypes`,
 *   `Map<config, type>`, mandatory). Refused in particular: config 0, unknown
 *   type, MODE (0x04), hidden or read-only gesture, disallowed action shape,
 *   lone half, same direction twice or halves of two values of a combined
 *   value, out-of-range value;
 * - for WRITE LED MAP DATA (0x100E), the content too: DATA = `[map]`
 *   + k ≥ 1 records of 4 bytes `[LED][H lo][H hi][S]`, LED numbers ≤ 0x87
 *   strictly increasing, hue ≤ 359 and saturation ≤ 100, or exactly the
 *   switched-off value `00 00 96` and no other out-of-range value
 *   (`ledValueProblems` in `model/led-colors`);
 * - for WRITE LAYER LIST (0x1002), the content too: DATA = `00` + at least
 *   one entry `[index][order_id][effect][len][name × len]`, each identical,
 *   except for the effect, to the entry with the same index in the layer list
 *   read in this session (`ctx.layerListEntries`, mandatory: same order_id,
 *   same len, same name), effect 0..3 (`layerEffectProblems`), no duplicate
 *   index. Deleting (`[i] 00 00 00`), adding or renaming a layer is therefore
 *   refused.
 *
 * Refused in particular: WRITE MODULE CONFIG LIST, CLEAR ALL DATA, the macro
 * writes (WRITE MACRO LIST 0x1006, WRITE MACRO DATA 0x1008) and any macro read
 * other than index 00,
 * the BLE / MODULES / LED / POWER / SPIFLASH / FIRMWARE categories, any
 * multi-packet write (ID ≠ 00) and any address other than the Left.
 *
 * Public API:
 * - `class WhitelistError extends Error`.
 * - `assertAllowed(frame, ctx = {})`: `frame = { src, dst, id, type, cmd, status, data }`,
 *   `ctx = { writeEnabled?: boolean, activityTimeouts?: Uint8Array, moduleConfigTypes?: Map<number, number>,
 *   layerListEntries?: [{ index, b1, b2, name }] }` (entries of the layer list read). Throws
 *   `WhitelistError` if the frame is not allowed.
 */

import { bytesEqual } from './bytes.js';
import { ADDR, CMD, MAX_DATA, TYPE, commandName, typeName } from './frame.js';
import { combinedPairProblems, gestureWriteProblems, isGestureSlot, settingWriteProblems } from '../model/module-settings.js';
import { LED_LAST, ledValueProblems } from '../model/led-colors.js';
import { layerEffectProblems } from '../model/layer-effects.js';
import { localize, msg, render } from '../i18n/index.js';
import { joinMsgs } from './messages.js';

/**
 * English `message`; as thrown by `assertAllowed`, also `code`
 * ('errors.whitelist.refused', i18n key) and `params` (`{ detail }`, a deferred
 * message).
 */
export class WhitelistError extends Error {
  constructor(message) {
    super(`frame refused by the whitelist: ${message}`);
    this.name = 'WhitelistError';
  }
}

/** Translatable `WhitelistError`: `detail` is a deferred message. */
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
/** Read-only macro probe: list and data of index 00 only (never 0x1006 / 0x1008). */
const MACRO_PROBE_READS = new Set([R.READ_MACRO_LIST, R.READ_MACRO_DATA]);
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
    if (MACRO_PROBE_READS.has(cmd)) {
      if (status !== 0 && status !== 1) deny('errors.whitelist.status0001', { what });
      if (data.length !== 1) deny('errors.whitelist.dataOneByte', { what });
      if (data[0] !== 0) deny('errors.whitelist.index00', { what });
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
 * Layer list write content: `00` then at least one entry
 * `[index][order_id][effect][len][name × len]`. Each entry must repeat
 * verbatim the entry with the same index read from the keyboard (`read`),
 * except for the effect, which must be defined (0..3); no duplicate index.
 * Returns the reason for a refusal, or null.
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
 * LED map write content: `[map]` then records `[LED][H lo][H hi][S]`, LED
 * numbers ≤ 0x87 strictly increasing, values within the bounds of
 * `ledValueProblems` (in range, or exactly `00 00 96`, LED switched off). Returns the reason for a refusal, or null.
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
 * Module config write content: `[config]` then records
 * `[index][TYPE][LEN][data]`, strictly increasing index: allowed settings
 * `[i] 01 01 [v]`, or gestures allowed by `gestureWriteProblems`; a movement
 * or scroll is only accepted as a complete combined value (NayaFlow's
 * direction or inverted) present in the same frame (`combinedPairProblems`).
 * Returns the reason for a refusal, or null.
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
    // Setting: slot first (config, type, MODE), then shape, then value.
    const place = settingWriteProblems({ configIndex: config, typeByte, index });
    if (place.length) return joinMsgs(place);
    if (type !== 0x01 || len !== 0x01) return msg('protocol.whitelist.settingShape', { index: index.toString(16) });
    const problems = settingWriteProblems({ configIndex: config, typeByte, index, value: data[o + 3] });
    if (problems.length) return joinMsgs(problems);
    o += 3 + len;
  }
  // Movement or scroll: only as a complete combined value present in this frame.
  const pairs = combinedPairProblems(typeByte, records, new Set(records.map((r) => r.index)));
  return pairs.length ? joinMsgs(pairs.map((p) => msg('model.plan.configPrefix', { config, problem: p }))) : null;
}
