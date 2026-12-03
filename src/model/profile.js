/**
 * @module model/profile
 *
 * Profile of a Naya Create keyboard (Left): what is read, edited, compared and
 * backed up. No I/O here: everything is pure.
 *
 * `msg[]` below = deferred i18n messages (`msg()` of `i18n/index.js`). Errors
 * are localized: English `message`, plus `code` (dictionary key) and `params`.
 *
 * Public API:
 * - `class Profile`
 *   - `Profile.fromStreams({ fw, layerList, layers, moduleConfigList, moduleConfigs, ledMaps, activityTimeouts })`
 *     where `layerList` / `moduleConfigList` are streams (`00` byte removed),
 *     `layers` / `moduleConfigs` / `ledMaps` arrays `[{ index, stream }]`
 *     and `activityTimeouts` 12 bytes (or null). Throws `MalformedStreamError`
 *     if a stream does not split exactly.
 *   - fields: `fw` ("a.b.c.d" or null), `layerList` `{ raw, entries }`
 *     (`parseList` entries, plus `orderId` = `b1` and `effect` = `b2`, the
 *     layer's LED effect, see `model/layer-effects`),
 *     `layers` `[{ index, records }]`, `moduleConfigList` `{ raw, entries }`,
 *     `moduleConfigs` `[{ index, records }]`, `ledMaps` `[{ index, records }]`,
 *     `activityTimeouts` (Uint8Array(12) or null).
 *   - `layerIndices`, `layer(i)`, `moduleConfig(i)`, `ledMap(i)`, `streams()`, `clone()`.
 *   This module never mutates a Profile: edit functions return a copy.
 * - `fwToString(bytes4) → 'a.b.c.d'`.
 * - `profileFromReadBlocks({ fw, blocks, activityTimeouts }) → Profile`:
 *   builds a profile from raw REMAP reads (see `checkCleanRead` for the shape
 *   of `blocks`).
 * - `structuralProblems(profile) → msg[]`: 3 layers of 74 keys, 4 configs,
 *   one LED map per layer, unique indices, 12-byte timeouts…
 * - `checkCleanRead(profile, stats) → msg[]`: empty if the read is clean.
 *   `stats = { bytesDiscarded, invalidFrames, unexpectedFrames, blocks }` with
 *   `blocks = [{ cmd, index, packets: [{ id, status, data }] }]` (one entry per
 *   REMAP read).
 * - `setKey(profile, layer, keyIndex, action) → Profile` (action = `[TYPE][LEN][data]`).
 * - Double tap (TYPE 0x10 wrapper, §9.2-9.3):
 *   `secondSlotIndex(keyIndex)` (0x52 + k); `setKeyPair(profile, layer, keyIndex, { wire, shadow })`
 *   replaces key k and its second-set record 0x52+k in one copy (`shadow`
 *   omitted: unchanged); throws `RangeError` if a gate refuses an action, the
 *   pair is inconsistent (one wrapped, the other not) or 0x52+k is missing
 *   from the layer while needed. `doubleTapPairProblems(records, keyIndex) → msg[]`
 *   (also: every term of a wrapped pair is equal, see below).
 * - `setModuleGesture(profile, configIndex, index, action) → Profile`: module
 *   gesture action `[TYPE][LEN][data]`; throws `RangeError` if
 *   `gestureWriteProblems` refuses it.
 * - `setModuleSetting(profile, configIndex, settingIndex, value) → Profile`:
 *   `value` is the stored byte (see `model/module-settings` for the encoding);
 *   throws `RangeError` if `settingWriteProblems` refuses it.
 * - `layerListEntry(profile, layer) → entry | null`: the layer's entry in the
 *   layer list.
 * - `replaceLayerListEntry(profile, layer, raw) → Profile`: replaces the entry
 *   (raw bytes `[index][order_id][effect][len][name]`) of layer `layer`;
 *   throws `RangeError` if the layer is missing from the list or listed twice.
 * - `setLayerEffect(profile, layer, effect) → Profile`: changes the LED effect
 *   (0 Solid, 1 Breathe, 2 Spectrum, 3 Swirl) of entry `layer` of the layer
 *   list; order_id and name stay as read. Throws `RangeError` if the effect is
 *   undefined or the layer is missing from the list.
 * - `setLedValues(profile, mapIndex, ledIndices, value) → Profile`: gives value
 *   `value` (3 bytes `[H lo][H hi][S]`, see `model/led-colors`) to LEDs
 *   `ledIndices` of LED map `mapIndex`; throws `RangeError` if
 *   `ledValueProblems` refuses it or an LED is missing from the map.
 * - `compareProfiles(expected, actual) → Difference[]`: differences in REMAP
 *   data (lists, layers, configs, LED maps), record by record.
 * - `secondSlotAdditions(target, readback) → { profile, layers } | null`: the
 *   read-back without the second-slot records (0x52-0x9B) the keyboard added
 *   on its own (absent from the target, all `07 00`), and per layer what was
 *   removed (`[{ layer, indices }]`); null if nothing qualifies.
 * - `verifyReadback(target, readback) → { differences, addedSecondSlots }`:
 *   post-write verification: `compareProfiles`, except that the none second
 *   slots added by the keyboard (`secondSlotAdditions`) are accepted when,
 *   without them, the read-back equals the target exactly.
 * - `adoptDeviceSecondSlots(device, imported) → Profile`: an imported profile
 *   completed with the device's none second-slot records it lacks (older
 *   backup), in the device's record order.
 * - `diffToWritePlan(deviceProfile, targetProfile) → WriteCommand[]`; throws
 *   `PlanError` (field `errors`: msg[]) instead of producing a partial plan.
 *   `WriteCommand = { type: 0x30, cmd, index, data: Uint8Array, description }`.
 * - `LED_PER_COMMAND` (60): LEDs per WRITE LED MAP DATA command.
 * - `toBackup(profile, meta?) → object` / `fromBackup(json) → Profile`; throws
 *   `BackupError`. `BACKUP_FORMAT`, `BACKUP_VERSION`.
 */

import { bytesEqual, concatBytes, fromHex, hex2, readU32le, toHex } from '../protocol/bytes.js';
import { CMD, MAX_DATA } from '../protocol/frame.js';
import {
  combinedPairProblems,
  combinedPartnerSlots,
  gestureWriteProblems,
  isGestureSlot,
  settingRecordShapeProblems,
  settingWriteProblems,
} from './module-settings.js';
import { ledValueProblems } from './led-colors.js';
import { layerEffectNameMsg, layerEffectProblems } from './layer-effects.js';
import { localize, localizedError, msg, render, translate } from '../i18n/index.js';
import { codedError, errText, joinMsgs } from '../protocol/messages.js';
import {
  KEY_COUNT,
  KEY_FIRST,
  KEY_LAST,
  MalformedStreamError,
  actionOf,
  decodeAction,
  joinPackets,
  parseLayerStream,
  parseLedStream,
  parseList,
  parseModuleConfigStream,
  SECOND_SET_FIRST,
  SECOND_SET_LAST,
  serializeRecords,
  isDoubleTapWrapper,
  doubleTapTermOf,
  holdTapTermOf,
  writableKeyActionProblems,
  writableSecondSlotActionProblems,
} from '../protocol/records.js';

export { MalformedStreamError };

export const EXPECTED_LAYERS = 3;
export const EXPECTED_MODULE_CONFIGS = 4;
export const ACTIVITY_TIMEOUTS_LENGTH = 12;

export function fwToString(bytes) {
  if (!bytes || bytes.length !== 4) throw localizedError(RangeError, 'errors.profile.fwLength');
  return Array.from(bytes).join('.');
}

/** Messages without duplicates (compared by text). */
function uniqueMsgs(list) {
  const seen = new Set();
  return list.filter((m) => !seen.has(String(m)) && seen.add(String(m)));
}

function byIndex(list) {
  return [...list].sort((a, b) => a.index - b.index);
}

export class Profile {
  constructor({ fw = null, layerList, layers, moduleConfigList, moduleConfigs, ledMaps, activityTimeouts = null }) {
    this.fw = fw;
    this.layerList = layerList;
    this.layers = layers;
    this.moduleConfigList = moduleConfigList;
    this.moduleConfigs = moduleConfigs;
    this.ledMaps = ledMaps;
    this.activityTimeouts = activityTimeouts;
  }

  /** Builds a profile from reassembled streams (§6.1). */
  static fromStreams({ fw = null, layerList, layers, moduleConfigList, moduleConfigs, ledMaps, activityTimeouts = null }) {
    const list = (raw) => ({ raw: raw.slice(), entries: parseList(raw) });
    const layerListOf = (raw) => {
      const l = list(raw);
      l.entries = l.entries.map((e) => ({ ...e, orderId: e.b1, effect: e.b2 }));
      return l;
    };
    const parsed = (items, parse, what) =>
      items.map(({ index, stream }) => {
        try {
          return { index, records: parse(stream) };
        } catch (e) {
          if (e instanceof MalformedStreamError) throw codedError(MalformedStreamError, 'errors.profile.malformedIn', { what: msg(what), index, error: errText(e) });
          throw e;
        }
      });
    return new Profile({
      fw,
      layerList: layerListOf(layerList),
      layers: parsed(layers, parseLayerStream, 'model.what.layer'),
      moduleConfigList: list(moduleConfigList),
      moduleConfigs: parsed(moduleConfigs, parseModuleConfigStream, 'model.what.config'),
      ledMaps: parsed(ledMaps, parseLedStream, 'model.what.ledMap'),
      activityTimeouts: activityTimeouts ? activityTimeouts.slice() : null,
    });
  }

  get layerIndices() {
    return this.layers.map((l) => l.index);
  }

  layer(i) {
    return this.layers.find((l) => l.index === i);
  }

  moduleConfig(i) {
    return this.moduleConfigs.find((c) => c.index === i);
  }

  ledMap(i) {
    return this.ledMaps.find((m) => m.index === i);
  }

  /** Streams rebuilt from the records (raw bytes). */
  streams() {
    const s = (items) => items.map(({ index, records }) => ({ index, stream: serializeRecords(records) }));
    return {
      fw: this.fw,
      layerList: this.layerList.raw.slice(),
      layers: s(this.layers),
      moduleConfigList: this.moduleConfigList.raw.slice(),
      moduleConfigs: s(this.moduleConfigs),
      ledMaps: s(this.ledMaps),
      activityTimeouts: this.activityTimeouts ? this.activityTimeouts.slice() : null,
    };
  }

  clone() {
    return Profile.fromStreams(this.streams());
  }
}

/**
 * Profile from the raw REMAP reads of a §8 sequence:
 * `blocks = [{ cmd, index, packets: [{ id, status, data }] }]`. Each block is
 * reassembled by `joinPackets` (index byte removed from each packet). Used by
 * `Session.readProfile` and by the tests that replay captures.
 */
export function profileFromReadBlocks({ fw = null, blocks, activityTimeouts = null }) {
  const R = CMD.REMAP;
  const lists = {};
  const groups = { [R.READ_LAYER_DATA]: [], [R.READ_MODULE_CONFIG_DATA]: [], [R.READ_LED_MAP_DATA]: [] };
  for (const b of blocks) {
    const { stream } = joinPackets(b.packets, b.index);
    if (b.cmd === R.READ_LAYER_LIST || b.cmd === R.READ_MODULE_CONFIG_LIST) {
      if (lists[b.cmd]) throw localizedError(Error, 'errors.profile.listReadTwice', { cmd: b.cmd.toString(16) });
      lists[b.cmd] = stream;
    } else if (groups[b.cmd]) {
      if (groups[b.cmd].some((x) => x.index === b.index)) throw localizedError(Error, 'errors.profile.indexReadTwice', { index: b.index, cmd: b.cmd.toString(16) });
      groups[b.cmd].push({ index: b.index, stream });
    } else {
      throw localizedError(Error, 'errors.profile.unexpectedReadCommand', { cmd: b.cmd.toString(16) });
    }
  }
  if (!lists[R.READ_LAYER_LIST] || !lists[R.READ_MODULE_CONFIG_LIST]) throw localizedError(Error, 'errors.profile.listsNotRead');
  return Profile.fromStreams({
    fw,
    layerList: lists[R.READ_LAYER_LIST],
    layers: groups[R.READ_LAYER_DATA],
    moduleConfigList: lists[R.READ_MODULE_CONFIG_LIST],
    moduleConfigs: groups[R.READ_MODULE_CONFIG_DATA],
    ledMaps: groups[R.READ_LED_MAP_DATA],
    activityTimeouts,
  });
}

// ---------------------------------------------------------------------------
// Clean read
// ---------------------------------------------------------------------------

function duplicateIndexes(records) {
  const seen = new Set();
  const dup = new Set();
  for (const r of records) (seen.has(r.index) ? dup : seen).add(r.index);
  return [...dup];
}

/** Structure checks shared by the clean-read check and backup import. */
export function structuralProblems(profile) {
  const p = [];
  const listIdx = profile.layerList.entries.map((e) => e.index);
  const layerIdx = profile.layers.map((l) => l.index);
  if (profile.layers.length !== EXPECTED_LAYERS) p.push(msg('model.structure.layerCount', { count: profile.layers.length, expected: EXPECTED_LAYERS }));
  if (listIdx.join() !== layerIdx.join()) p.push(msg('model.structure.layersVsList', { read: String(layerIdx), list: String(listIdx) }));
  for (const { index, records } of profile.layers) {
    const dup = duplicateIndexes(records);
    if (dup.length) p.push(msg('model.structure.layerDuplicates', { index, list: dup.map(hex2).join(', ') }));
    const keys = new Set(records.filter((r) => r.kind === 'key').map((r) => r.index));
    const missing = [];
    for (let k = KEY_FIRST; k <= KEY_LAST; k++) if (!keys.has(k)) missing.push(k);
    if (missing.length) p.push(msg('model.structure.missingKeys', { index, count: missing.length, total: KEY_COUNT }));
  }
  const cfgListIdx = profile.moduleConfigList.entries.map((e) => e.index);
  const cfgIdx = profile.moduleConfigs.map((c) => c.index);
  if (profile.moduleConfigs.length !== EXPECTED_MODULE_CONFIGS) {
    p.push(msg('model.structure.configCount', { count: profile.moduleConfigs.length, expected: EXPECTED_MODULE_CONFIGS }));
  }
  if (cfgListIdx.join() !== cfgIdx.join()) p.push(msg('model.structure.configsVsList', { read: String(cfgIdx), list: String(cfgListIdx) }));
  for (const { index, records } of profile.moduleConfigs) {
    const dup = duplicateIndexes(records);
    if (dup.length) p.push(msg('model.structure.configDuplicates', { index, list: dup.map(hex2).join(', ') }));
  }
  const ledIdx = profile.ledMaps.map((m) => m.index);
  if (ledIdx.join() !== layerIdx.join()) p.push(msg('model.structure.ledMapsVsLayers', { maps: String(ledIdx), layers: String(layerIdx) }));
  for (const { index, records } of profile.ledMaps) {
    const dup = duplicateIndexes(records);
    if (dup.length) p.push(msg('model.structure.ledMapDuplicates', { index, list: dup.map(hex2).join(', ') }));
  }
  if (!profile.activityTimeouts || profile.activityTimeouts.length !== ACTIVITY_TIMEOUTS_LENGTH) {
    p.push(msg('model.structure.activityTimeouts'));
  }
  return p;
}

/**
 * Problems that make a read unfit to serve as the base of a write.
 * Empty list = clean read.
 */
export function checkCleanRead(profile, stats) {
  const p = [];
  if (!stats) return [msg('model.cleanRead.noStats')];
  if (stats.bytesDiscarded) p.push(msg('model.cleanRead.bytesDiscarded', { count: stats.bytesDiscarded }));
  if (stats.invalidFrames) p.push(msg('model.cleanRead.invalidFrames', { count: stats.invalidFrames }));
  if (stats.unexpectedFrames) p.push(msg('model.cleanRead.unexpectedFrames', { count: stats.unexpectedFrames }));
  const blocks = stats.blocks ?? [];
  if (blocks.length === 0) p.push(msg('model.cleanRead.noBlocks'));
  for (const b of blocks) {
    const j = joinPackets(b.packets, b.index);
    for (const why of j.problems) p.push(msg('model.cleanRead.blockProblem', { cmd: b.cmd.toString(16), index: b.index, problem: why }));
  }
  if (!profile) return [...p, msg('model.cleanRead.noProfile')];
  p.push(...structuralProblems(profile));
  return p;
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

function replaceRecord(records, index, raw, parse) {
  const pos = records.findIndex((r) => r.index === index);
  if (pos < 0) throw localizedError(RangeError, 'errors.profile.recordMissing', { index: hex2(index) });
  const [rec] = parse(raw);
  const out = records.slice();
  out[pos] = rec;
  return out;
}

/**
 * Replaces the action of key `keyIndex` (0x00-0x49) of layer `layer`. Returns
 * a new profile. Refuses: index outside the keys, non-writable action (see
 * `writableKeyActionProblems`), trans on layer 0, layer switch to a
 * non-existent layer.
 */
export function setKey(profile, layer, keyIndex, action) {
  if (!Number.isInteger(keyIndex) || keyIndex < KEY_FIRST || keyIndex > KEY_LAST) {
    throw localizedError(RangeError, 'errors.profile.keyIndex', { index: String(keyIndex?.toString(16)) });
  }
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const problems = writableKeyActionProblems(bytes, { layer, layerIndices: profile.layerIndices });
  if (problems.length) throw localizedError(RangeError, 'errors.profile.keyRefused', { problems: joinMsgs(problems) });
  if (!profile.layer(layer)) throw localizedError(RangeError, 'errors.profile.keyLayerMissing', { layer: String(layer) });
  const next = profile.clone();
  const l = next.layer(layer);
  l.records = replaceRecord(l.records, keyIndex, concatBytes(keyIndex, bytes), parseLayerStream);
  return next;
}

/** Second-set record (double tap / tap-hold) of key `keyIndex` (§9.2). */
export function secondSlotIndex(keyIndex) {
  return SECOND_SET_FIRST + keyIndex;
}

/**
 * Consistency of key `keyIndex`'s pair in `records` (one layer):
 * the wire record k is a 0x10 wrapper exactly when the second-set record
 * 0x52+k is one (NayaCore wraps both outputs of a key with a double tap or a
 * tap-hold, never one alone). A wrapped wire needs the 0x52+k record.
 * When both are wrapped, every term of the pair must be equal: the wire's
 * wrapper term, the second set's wrapper term and the term of a hold-tap
 * inside either (NayaCore writes one global value in all these places).
 */
export function doubleTapPairProblems(records, keyIndex) {
  const wire = records.find((r) => r.index === keyIndex);
  const shadow = records.find((r) => r.index === secondSlotIndex(keyIndex));
  const wrapped = (r) => Boolean(r) && isDoubleTapWrapper(actionOf(r));
  const key = hex2(keyIndex);
  const second = hex2(secondSlotIndex(keyIndex));
  if (wrapped(wire) && !shadow) return [msg('model.plan.doubleTapNoSecond', { key, second })];
  if (wrapped(wire) && !wrapped(shadow)) return [msg('model.plan.doubleTapWireOnly', { key, second })];
  if (!wrapped(wire) && wrapped(shadow)) return [msg('model.plan.doubleTapSecondOnly', { key, second })];
  if (wrapped(wire) && wrapped(shadow)) {
    const w = actionOf(wire);
    const sh = actionOf(shadow);
    const terms = [doubleTapTermOf(w), holdTapTermOf(w), doubleTapTermOf(sh), holdTapTermOf(sh)].filter((x) => x !== null);
    if (new Set(terms).size > 1) return [msg('model.plan.doubleTapTerms', { key, second, terms: terms.join(' / ') })];
  }
  return [];
}

/**
 * Replaces key `keyIndex` (wire record, `wire` action) and, if
 * `shadow` is given, its second-set record 0x52+k, in a single copy (one
 * edit, one undo step). Refuses (RangeError): index outside the keys, missing
 * layer or record, action refused by `writableKeyActionProblems` /
 * `writableSecondSlotActionProblems`, inconsistent pair
 * (`doubleTapPairProblems`).
 */
export function setKeyPair(profile, layer, keyIndex, { wire, shadow = null }) {
  if (!Number.isInteger(keyIndex) || keyIndex < KEY_FIRST || keyIndex > KEY_LAST) {
    throw localizedError(RangeError, 'errors.profile.keyIndex', { index: String(keyIndex?.toString(16)) });
  }
  const ctx = { layer, layerIndices: profile.layerIndices };
  const w = wire instanceof Uint8Array ? wire : Uint8Array.from(wire);
  const problems = writableKeyActionProblems(w, ctx);
  const s = shadow === null ? null : shadow instanceof Uint8Array ? shadow : Uint8Array.from(shadow);
  if (s) problems.push(...writableSecondSlotActionProblems(s, ctx));
  if (problems.length) throw localizedError(RangeError, 'errors.profile.keyRefused', { problems: joinMsgs(problems) });
  if (!profile.layer(layer)) throw localizedError(RangeError, 'errors.profile.keyLayerMissing', { layer: String(layer) });
  const next = profile.clone();
  const l = next.layer(layer);
  l.records = replaceRecord(l.records, keyIndex, concatBytes(keyIndex, w), parseLayerStream);
  if (s) l.records = replaceRecord(l.records, secondSlotIndex(keyIndex), concatBytes(secondSlotIndex(keyIndex), s), parseLayerStream);
  const pair = doubleTapPairProblems(l.records, keyIndex);
  if (pair.length) throw localizedError(RangeError, 'errors.profile.keyRefused', { problems: joinMsgs(pair) });
  return next;
}

/**
 * Changes a layer's LED effect: only the effect byte of its layer list entry
 * changes; index, order_id, length and name stay as read.
 * Refuses (RangeError): effect outside 0..3, layer missing from the list or
 * listed twice.
 */
export function setLayerEffect(profile, layer, effect) {
  const problems = layerEffectProblems(effect);
  if (problems.length) throw localizedError(RangeError, 'errors.profile.layerEffectRefused', { problems: joinMsgs(problems) });
  const entry = layerListEntry(profile, layer);
  if (!entry) throw localizedError(RangeError, 'errors.profile.layerNotInList', { layer: String(layer) });
  const raw = entry.raw.slice();
  raw[2] = effect;
  return replaceLayerListEntry(profile, layer, raw);
}

export function layerListEntry(profile, layer) {
  return profile?.layerList.entries.find((e) => e.index === layer) ?? null;
}

/**
 * Replaces layer `layer`'s entry in the layer list with `raw` (raw bytes of an
 * entry). Returns a new profile. Refuses (RangeError): layer missing from the
 * list or listed more than once.
 */
export function replaceLayerListEntry(profile, layer, raw) {
  const entries = profile.layerList.entries;
  const n = entries.filter((e) => e.index === layer).length;
  if (n === 0) throw localizedError(RangeError, 'errors.profile.layerNotInList', { layer: String(layer) });
  if (n > 1) throw localizedError(RangeError, 'errors.profile.layerInListTwice', { layer: String(layer), count: n });
  const list = concatBytes(...entries.map((e) => (e.index === layer ? raw : e.raw)));
  return Profile.fromStreams({ ...profile.streams(), layerList: list });
}

/**
 * Gives a colour (3 bytes `[H lo][H hi][S]`) to LEDs of an LED map. Only the
 * named records are replaced; the others keep their bytes as read. Refuses
 * (RangeError): missing map, missing LED, out-of-range value
 * (`ledValueProblems`: hue 0..359 and saturation 0..100).
 */
export function setLedValues(profile, mapIndex, ledIndices, value) {
  const bytes = value instanceof Uint8Array ? value : Uint8Array.from(value);
  const problems = ledValueProblems(bytes);
  if (problems.length) throw localizedError(RangeError, 'errors.profile.ledRefused', { problems: joinMsgs(problems) });
  if (!profile.ledMap(mapIndex)) throw localizedError(RangeError, 'errors.profile.ledMapMissing', { map: String(mapIndex) });
  const next = profile.clone();
  const m = next.ledMap(mapIndex);
  for (const i of ledIndices) m.records = replaceRecord(m.records, i, concatBytes(i, bytes), parseLedStream);
  return next;
}

/**
 * Changes a module setting: the record becomes `[i] 01 01 [value]`. `value` is
 * the stored byte (for ticks, the angle: see `encodeSetting`). The module type
 * comes from the config's entry in the list, never from the index. Refuses
 * (RangeError): config 0 or missing from the list, type without settings,
 * MODE (0x04), gesture slot, out-of-range or non-integer value, existing record
 * that is not `01 01`. Returns a new profile.
 */
export function setModuleSetting(profile, configIndex, settingIndex, value) {
  const cfg = profile.moduleConfig(configIndex);
  if (!cfg) throw localizedError(RangeError, 'errors.profile.configMissing', { config: String(configIndex) });
  const entry = profile.moduleConfigList.entries.find((e) => e.index === configIndex);
  const problems = settingWriteProblems({ configIndex, typeByte: entry?.b2, index: settingIndex, value });
  if (problems.length) throw localizedError(RangeError, 'errors.profile.settingRefused', { problems: joinMsgs(problems) });
  const rec = cfg.records.find((r) => r.index === settingIndex);
  if (!rec) throw localizedError(RangeError, 'errors.profile.configRecordMissing', { config: String(configIndex), index: hex2(settingIndex) });
  const shape = settingRecordShapeProblems(rec.raw);
  if (shape.length) throw localizedError(RangeError, 'errors.profile.configShape', { config: String(configIndex), problems: joinMsgs(shape) });
  const next = profile.clone();
  const c = next.moduleConfig(configIndex);
  c.records = replaceRecord(c.records, settingIndex, new Uint8Array([settingIndex, 0x01, 0x01, value]), parseModuleConfigStream);
  return next;
}

/**
 * Replaces the action of a module gesture slot (`action` = `[TYPE][LEN][data]`,
 * `07 00` to clear). The type comes from the config list. Refuses (RangeError)
 * whatever `gestureWriteProblems` refuses: config 0, hidden or read-only slot,
 * disallowed action shape. Consistency of a combined value (two slots) is
 * checked by the plan.
 */
export function setModuleGesture(profile, configIndex, index, action) {
  const cfg = profile.moduleConfig(configIndex);
  if (!cfg) throw localizedError(RangeError, 'errors.profile.configMissing', { config: String(configIndex) });
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const entry = profile.moduleConfigList.entries.find((e) => e.index === configIndex);
  const problems = gestureWriteProblems({ configIndex, typeByte: entry?.b2, index, action: bytes });
  if (problems.length) throw localizedError(RangeError, 'errors.profile.gestureRefused', { problems: joinMsgs(problems) });
  if (!cfg.records.some((r) => r.index === index)) throw localizedError(RangeError, 'errors.profile.configRecordMissing', { config: String(configIndex), index: hex2(index) });
  const next = profile.clone();
  const c = next.moduleConfig(configIndex);
  c.records = replaceRecord(c.records, index, concatBytes(index, bytes), parseModuleConfigStream);
  return next;
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

function compareRecordSets(area, index, expected, actual, out) {
  const e = new Map(expected.map((r) => [r.index, r]));
  const a = new Map(actual.map((r) => [r.index, r]));
  const all = [...new Set([...e.keys(), ...a.keys()])].sort((x, y) => x - y);
  for (const k of all) {
    const re = e.get(k);
    const ra = a.get(k);
    if (re && ra && bytesEqual(re.raw, ra.raw)) continue;
    out.push({
      area,
      index,
      record: k,
      expected: re ? toHex(re.raw) : null,
      actual: ra ? toHex(ra.raw) : null,
    });
  }
  // Only called when the streams differ: if every record is identical, their
  // order is what changed.
  if (out.length === 0) out.push({ area, index, record: null, expected: msg('model.compare.sameOrder'), actual: msg('model.compare.otherOrder') });
}

/**
 * Differences between two profiles in REMAP data (lists, layers, configs, LED
 * maps). Firmware and activity timeouts are not compared.
 * `Difference = { area, index, record, expected, actual }`: `expected` /
 * `actual` are hex, null when absent, or a deferred message (item present,
 * record order changed).
 */
export function compareProfiles(expected, actual) {
  const out = [];
  if (!bytesEqual(expected.layerList.raw, actual.layerList.raw)) {
    out.push({ area: 'layerList', index: null, record: null, expected: toHex(expected.layerList.raw), actual: toHex(actual.layerList.raw) });
  }
  if (!bytesEqual(expected.moduleConfigList.raw, actual.moduleConfigList.raw)) {
    out.push({
      area: 'moduleConfigList',
      index: null,
      record: null,
      expected: toHex(expected.moduleConfigList.raw),
      actual: toHex(actual.moduleConfigList.raw),
    });
  }
  for (const [area, key] of [
    ['layer', 'layers'],
    ['moduleConfig', 'moduleConfigs'],
    ['ledMap', 'ledMaps'],
  ]) {
    const idx = [...new Set([...expected[key].map((x) => x.index), ...actual[key].map((x) => x.index)])].sort((a, b) => a - b);
    for (const i of idx) {
      const e = expected[key].find((x) => x.index === i);
      const a = actual[key].find((x) => x.index === i);
      if (!e || !a) {
        out.push({ area, index: i, record: null, expected: e ? msg('model.compare.present') : null, actual: a ? msg('model.compare.present') : null });
        continue;
      }
      const diffs = [];
      if (!bytesEqual(serializeRecords(e.records), serializeRecords(a.records))) compareRecordSets(area, i, e.records, a.records, diffs);
      out.push(...diffs);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Second slot set added by the keyboard (§9.2)
// ---------------------------------------------------------------------------

/** Layer record of the second slot set (0x52-0x9B) whose action is none (`[k] 07 00`). */
function isNoneSecondSlot(record) {
  const { index, raw } = record;
  return index >= SECOND_SET_FIRST && index <= SECOND_SET_LAST && raw.length === 3 && raw[0] === index && raw[1] === 0x07 && raw[2] === 0x00;
}

/** Copy of `profile` whose layers get the records returned by `recordsOf(layer)`. */
function withLayerRecords(profile, recordsOf) {
  const next = profile.clone();
  for (const l of next.layers) l.records = recordsOf(l);
  return next;
}

/**
 * Observed on firmware 0.3.41.0 (2026-11-30): after a WRITE LAYER DATA, the
 * keyboard may add the whole second slot set (0x52-0x9B, all `07 00`) to the
 * written layer. Returns the read-back without the records that are in that
 * range, absent from the target's layer and exactly none, plus what was
 * removed (`layers: [{ layer, indices }]`); null if no record qualifies. The
 * caller still compares the stripped profile with the target, byte for byte
 * (any other difference, including a changed record order, still shows).
 */
export function secondSlotAdditions(target, readback) {
  const layers = [];
  const profile = withLayerRecords(readback, (l) => {
    const expected = new Set((target.layer(l.index)?.records ?? []).map((r) => r.index));
    const added = l.records.filter((r) => !expected.has(r.index) && isNoneSecondSlot(r));
    if (!added.length) return l.records;
    layers.push({ layer: l.index, indices: added.map((r) => r.index) });
    const drop = new Set(added);
    return l.records.filter((r) => !drop.has(r));
  });
  return layers.length ? { profile, layers } : null;
}

/**
 * Post-write verification (§10.2, step 7): differences target → read-back.
 * The second slot set the keyboard may add to a written layer (§9.2) is
 * accepted only if, without those records, the read-back equals the target
 * byte for byte; it is then listed in `addedSecondSlots` (`[{ layer, indices }]`)
 * and `differences` is empty. Anything else: the full `compareProfiles` list.
 */
export function verifyReadback(target, readback) {
  const differences = compareProfiles(target, readback);
  if (!differences.length) return { differences, addedSecondSlots: [] };
  const added = secondSlotAdditions(target, readback);
  if (added && compareProfiles(target, added.profile).length === 0) return { differences: [], addedSecondSlots: added.layers };
  return { differences, addedSecondSlots: [] };
}

/**
 * An imported profile (backup made before the keyboard added the second slot
 * set) completed with the device's none second-slot records it lacks: for
 * each layer whose imported indices all exist on the device and whose
 * device-only records are all none second slots, the records are rebuilt in
 * the device's order (imported record when present, device record otherwise).
 * These records are then equal on both sides: never written, never shown as a
 * change. Any other layer is left as imported (the plan refuses it as before).
 * Returns `imported` itself when nothing changes.
 */
export function adoptDeviceSecondSlots(device, imported) {
  let changed = false;
  const next = withLayerRecords(imported, (l) => {
    const dev = device.layer(l.index)?.records;
    if (!dev) return l.records;
    const mine = new Map(l.records.map((r) => [r.index, r]));
    const devIdx = new Set(dev.map((r) => r.index));
    if (mine.size !== l.records.length || [...mine.keys()].some((k) => !devIdx.has(k))) return l.records;
    const missing = dev.filter((r) => !mine.has(r.index));
    if (!missing.length || !missing.every(isNoneSecondSlot)) return l.records;
    changed = true;
    return parseLayerStream(serializeRecords(dev.map((r) => mine.get(r.index) ?? r)));
  });
  return changed ? next : imported;
}

// ---------------------------------------------------------------------------
// Differential write plan (§10.4)
// ---------------------------------------------------------------------------

/** English `message`; `code` = 'errors.plan.refused', `params.errors`; `errors`: the msg[] list. */
export class PlanError extends Error {
  constructor(errors) {
    const params = { errors: joinMsgs(errors) };
    super(translate('en', 'errors.plan.refused', params));
    this.name = 'PlanError';
    this.errors = errors;
    localize(this, 'errors.plan.refused', params);
  }
}

/**
 * Changed records between two sets with the same indices, by ascending index.
 * Adds an error if the index sets differ, or if their order differs: the
 * keyboard keeps its record order (a write replaces in place), so the readback
 * could never equal the target.
 */
function changedRecords(what, before, after, errors) {
  const b = new Map(before.map((r) => [r.index, r]));
  const a = new Map(after.map((r) => [r.index, r]));
  const bKeys = [...b.keys()].sort((x, y) => x - y);
  const aKeys = [...a.keys()].sort((x, y) => x - y);
  if (bKeys.join() !== aKeys.join() || b.size !== before.length || a.size !== after.length) {
    errors.push(msg('model.plan.recordSetDiffers', { what }));
    return [];
  }
  if (before.map((r) => r.index).join() !== after.map((r) => r.index).join()) {
    errors.push(msg('model.plan.recordOrderDiffers', { what }));
    return [];
  }
  return aKeys.filter((k) => !bytesEqual(b.get(k).raw, a.get(k).raw)).map((k) => ({ before: b.get(k), after: a.get(k) }));
}

/**
 * Layer list entries whose effect changes. Only the effect byte is writable:
 * same entries, same order, same index, order_id, length and name (no
 * addition, removal or renaming). A new effect must be defined (0..3); an
 * undefined effect read but left unchanged is not written.
 */
function layerListChanges(dev, tgt, errors) {
  const before = dev.layerList.entries;
  const after = tgt.layerList.entries;
  if (before.length !== after.length) {
    errors.push(msg('model.plan.layerListCount', { count: after.length, before: before.length }));
    return [];
  }
  if (new Set(before.map((e) => e.index)).size !== before.length) {
    errors.push(msg('model.plan.layerListDuplicates'));
    return [];
  }
  const changes = [];
  before.forEach((b, i) => {
    const a = after[i];
    if (a.index !== b.index || a.orderId !== b.orderId || !bytesEqual(a.name, b.name)) {
      errors.push(msg('model.plan.layerListEntryChanged', { entry: i, layer: b.index }));
      return;
    }
    if (a.effect === b.effect) return;
    for (const why of layerEffectProblems(a.effect)) errors.push(msg('model.plan.layerProblem', { layer: a.index, problem: why }));
    changes.push({ before: b, after: a });
  });
  return changes;
}

/**
 * Plan command: `description` is text in the current locale (re-rendered on
 * each access); `descriptionMsg` (non-enumerable) is its deferred message.
 */
function withDescription(command, description) {
  Object.defineProperty(command, 'description', { get: () => String(description), enumerable: true });
  Object.defineProperty(command, 'descriptionMsg', { value: description });
  return command;
}

/** LEDs per WRITE LED MAP DATA command: `[map]` + 60 × 4 bytes = 241 ≤ MAX_DATA. */
export const LED_PER_COMMAND = Math.floor((MAX_DATA - 1) / 4);

function pushCommand(commands, errors, cmd, index, changes, label) {
  if (changes.length === 0) return;
  const data = concatBytes(index, ...changes.map((c) => c.after.raw));
  if (data.length > MAX_DATA) {
    errors.push(msg('model.plan.commandTooBig', { label, count: data.length, max: MAX_DATA }));
    return;
  }
  const list = changes.map((c) => `0x${hex2(c.after.index)}`).join(', ');
  commands.push(withDescription({ type: 0x30, cmd, index, data }, msg('model.plan.commandDescription', { label, count: changes.length, list })));
}

/**
 * Write plan that brings the device (`deviceProfile`, read from the keyboard)
 * to state `targetProfile`. Order (NayaFlow's): WRITE LAYER LIST first if the
 * LED effect of at least one layer changes (index 00, DATA = `00` + only the
 * modified entries, raw, in list order), then WRITE LAYER DATA by ascending
 * layer, then WRITE MODULE CONFIG DATA by ascending config, then WRITE LED MAP
 * DATA by ascending layer. DATA = `[index]` + modified records, raw, by
 * ascending index. Any anomaly throws `PlanError` (never a partial plan).
 *
 * v1 restrictions (nothing written relies on a hypothesis, except the inverted
 * combined pair and combined values on the Tune dial, experimental: see
 * `protocol/whitelist`):
 * - keys 0x00-0x49 only, actions allowed by `writableKeyActionProblems`;
 *   second-set records 0x52+k (double tap of key k) allowed by
 *   `writableSecondSlotActionProblems`, and the pair (k, 0x52+k) of every
 *   changed key must be consistent in the target (`doubleTapPairProblems`:
 *   both 0x10 wrappers, or neither; when wrapped, wire term, second-set term
 *   and any inner hold-tap term all equal);
 * - module configs, according to the type read from the config list:
 *   settings (`[i] 01 01 [v]` both before and after) validated by
 *   `settingWriteProblems` (NayaFlow UI bounds, MODE never written);
 *   gestures validated by `gestureWriteProblems` (slots editable in NayaFlow,
 *   action shapes seen in capture) and `combinedPairProblems` (pointer move,
 *   scroll or LED only as a complete combined value allowed for the axis, in
 *   NayaFlow's direction or inverted (experimental)); both halves of a combined value always go out in
 *   the same command, even if one is unchanged;
 * - LED maps: a new value must have hue 0..359 and saturation 0..100 (range
 *   check, `ledValueProblems`); only modified LEDs are written, in commands of
 *   at most 60 LEDs (`LED_PER_COMMAND`): beyond that, several successive WRITE
 *   LED MAP DATA for the same map, in ascending LED order;
 * - layer list: only the effect byte changes (0..3, `layerEffectProblems`);
 *   index, order_id, length and name identical, no layer added or removed;
 * - module config list: never written;
 * - same indices and same record order as on the device.
 */
export function diffToWritePlan(deviceProfile, targetProfile) {
  const errors = [];
  const dev = deviceProfile;
  const tgt = targetProfile;
  if (!dev.fw || dev.fw !== tgt.fw) errors.push(msg('model.plan.fwDiffers', { device: String(dev.fw), target: String(tgt.fw) }));
  const listChanges = layerListChanges(dev, tgt, errors);
  if (!bytesEqual(dev.moduleConfigList.raw, tgt.moduleConfigList.raw)) {
    errors.push(msg('model.plan.configListDiffers'));
  }
  for (const [what, key] of [
    ['model.plan.area.layers', 'layers'],
    ['model.plan.area.moduleConfigs', 'moduleConfigs'],
    ['model.plan.area.ledMaps', 'ledMaps'],
  ]) {
    const a = dev[key].map((x) => x.index).join();
    const b = tgt[key].map((x) => x.index).join();
    if (a !== b) errors.push(msg('model.plan.indexesDiffer', { what: msg(what), device: a, target: b }));
  }
  if (errors.length) throw new PlanError(errors);

  const layerIndices = dev.layerIndices;
  const layerCmds = [];
  for (const { index } of byIndex(dev.layers)) {
    const changes = changedRecords(msg('model.plan.what.layer', { index }), dev.layer(index).records, tgt.layer(index).records, errors);
    // Keys whose wire record (k) or double-tap record (0x52+k) changes: their pair is checked below.
    const pairs = new Set();
    for (const { before, after } of changes) {
      const where = msg('model.plan.layerRecord', { layer: index, record: hex2(after.index) });
      // The second set (0x52-0x9B) only takes a double tap (or its clearing).
      if (after.kind === 'second' && before.kind === 'second' && after.index - SECOND_SET_FIRST <= KEY_LAST) {
        const problems = writableSecondSlotActionProblems(actionOf(after), { layer: index, layerIndices });
        for (const why of problems) errors.push(msg('model.problems.prefixed', { where, problem: why }));
        pairs.add(after.index - SECOND_SET_FIRST);
        continue;
      }
      if (after.kind !== 'key' || before.kind !== 'key') {
        errors.push(msg('model.plan.notKey', { where }));
        continue;
      }
      const problems = writableKeyActionProblems(actionOf(after), { layer: index, layerIndices });
      for (const why of problems) errors.push(msg('model.problems.prefixed', { where, problem: why }));
      pairs.add(after.index);
    }
    // A wrapped wire needs a wrapped second-set record, and vice versa (target state of the pair).
    for (const k of [...pairs].sort((a, b) => a - b)) {
      for (const why of doubleTapPairProblems(tgt.layer(index).records, k)) errors.push(msg('model.plan.layerProblem', { layer: index, problem: why }));
    }
    pushCommand(layerCmds, errors, CMD.REMAP.WRITE_LAYER_DATA, index, changes, msg('model.plan.cmd.layerData', { index }));
  }
  const configCmds = [];
  for (const { index } of byIndex(dev.moduleConfigs)) {
    const changes = changedRecords(msg('model.plan.what.config', { index }), dev.moduleConfig(index).records, tgt.moduleConfig(index).records, errors);
    // The type comes from the list entry read on the device, never from the index.
    const typeByte = dev.moduleConfigList.entries.find((e) => e.index === index)?.b2;
    // A combined value goes out whole: the other half is written even if unchanged.
    if (changes.length) {
      const changedSet = new Set(changes.map((c) => c.after.index));
      for (const slot of combinedPartnerSlots(typeByte, tgt.moduleConfig(index).records, changedSet)) {
        const before = dev.moduleConfig(index).records.find((r) => r.index === slot);
        const after = tgt.moduleConfig(index).records.find((r) => r.index === slot);
        if (before && after) changes.push({ before, after });
      }
      changes.sort((a, b) => a.after.index - b.after.index);
    }
    for (const { before, after } of changes) {
      if (isGestureSlot(typeByte, after.index)) {
        errors.push(...gestureWriteProblems({ configIndex: index, typeByte, index: after.index, action: after.raw.subarray(1) }));
        continue;
      }
      const where = msg('model.problems.where', { config: String(index), record: `0x${hex2(after.index)}` });
      const place = settingWriteProblems({ configIndex: index, typeByte, index: after.index });
      if (place.length) {
        errors.push(...place);
        continue;
      }
      const shape = uniqueMsgs([...settingRecordShapeProblems(before.raw), ...settingRecordShapeProblems(after.raw)]);
      if (shape.length) {
        errors.push(msg('model.plan.settingsOnly', { where, problems: joinMsgs(shape) }));
        continue;
      }
      errors.push(...settingWriteProblems({ configIndex: index, typeByte, index: after.index, value: after.value }));
    }
    if (changes.length) {
      const changed = new Set(changes.map((c) => c.after.index));
      errors.push(...combinedPairProblems(typeByte, tgt.moduleConfig(index).records, changed).map((p) => msg('model.plan.configPrefix', { config: index, problem: p })));
      // (`changed` includes the halves added above.)
    }
    pushCommand(configCmds, errors, CMD.REMAP.WRITE_MODULE_CONFIG_DATA, index, changes, msg('model.plan.cmd.moduleConfigData', { index }));
  }
  // LED: `[H lo][H hi][S]` (truncated hue and saturation, brightness not
  // sent); only an in-range value (hue 0..359, saturation 0..100) is written.
  // The firmware writes only the listed LEDs: a large change goes out as
  // several commands for the same map.
  const ledCmds = [];
  for (const { index } of byIndex(dev.ledMaps)) {
    const changes = changedRecords(msg('model.plan.what.ledMap', { index }), dev.ledMap(index).records, tgt.ledMap(index).records, errors);
    for (const { after } of changes) {
      for (const why of ledValueProblems(after.value)) {
        errors.push(msg('model.plan.ledNotWritable', { map: index, led: hex2(after.index), hex: toHex(after.value), problem: why }));
      }
    }
    const parts = Math.ceil(changes.length / LED_PER_COMMAND);
    for (let p = 0; p < parts; p++) {
      const label = parts > 1 ? msg('model.plan.cmd.ledMapDataPart', { index, part: p + 1, parts }) : msg('model.plan.cmd.ledMapData', { index });
      pushCommand(ledCmds, errors, CMD.REMAP.WRITE_LED_MAP_DATA, index, changes.slice(p * LED_PER_COMMAND, (p + 1) * LED_PER_COMMAND), label);
    }
  }
  const listCmds = [];
  if (listChanges.length) {
    const what = listChanges.map((c) => msg('model.plan.effectChange', { layer: c.after.index, before: layerEffectNameMsg(c.before.effect), after: layerEffectNameMsg(c.after.effect) }));
    const data = concatBytes(0x00, ...listChanges.map((c) => c.after.raw));
    if (data.length > MAX_DATA) errors.push(msg('model.plan.layerListTooBig', { count: data.length, max: MAX_DATA }));
    else listCmds.push(withDescription({ type: 0x30, cmd: CMD.REMAP.WRITE_LAYER_LIST, index: 0, data }, msg('model.plan.layerListDescription', { changes: what })));
  }
  if (errors.length) throw new PlanError(errors);
  return [...listCmds, ...layerCmds, ...configCmds, ...ledCmds];
}

// ---------------------------------------------------------------------------
// JSON backup
// ---------------------------------------------------------------------------

export const BACKUP_FORMAT = 'naya-create-web-backup';
export const BACKUP_VERSION = 1;

export class BackupError extends Error {
  constructor(message) {
    super(`invalid backup: ${message}`);
    this.name = 'BackupError';
  }
}

/**
 * Localized `BackupError`: English `message` "invalid backup: …",
 * `code` = 'errors.backup.invalid', `params.detail` = deferred message (or text).
 */
function backupError(detail) {
  return localize(new BackupError(render(detail, 'en')), 'errors.backup.invalid', { detail });
}

function decodedView(profile) {
  const timeouts = profile.activityTimeouts;
  return {
    layers: profile.layers.map(({ index, records }) => ({
      index,
      records: records.map((r) =>
        r.kind === 'module-slot'
          ? { index: r.index, kind: r.kind, value: r.value }
          : { index: r.index, kind: r.kind, label: decodeAction(actionOf(r)).label },
      ),
    })),
    moduleConfigs: profile.moduleConfigs.map(({ index, records }) => ({
      index,
      records: records.map((r) =>
        r.kind === 'setting'
          ? { index: r.index, kind: r.kind, value: r.value }
          : { index: r.index, kind: r.kind, label: decodeAction(actionOf(r)).label },
      ),
    })),
    ledMaps: profile.ledMaps.map(({ index, records }) => ({
      index,
      records: records.map((r) => ({ index: r.index, value: toHex(r.value) })),
    })),
    // Hypothesis (H): three durations in milliseconds (u32 LE).
    activityTimeouts: timeouts && timeouts.length === 12 ? [0, 4, 8].map((o) => readU32le(timeouts, o)) : null,
  };
}

/**
 * JSON backup of a profile. `meta`: free fields (`createdAt` overrides the
 * current date). Only the `raw` part is authoritative when read back.
 */
export function toBackup(profile, meta = {}) {
  const { createdAt = new Date().toISOString(), ...rest } = meta;
  const s = profile.streams();
  const items = (list) => list.map(({ index, stream }) => ({ index, hex: toHex(stream) }));
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt,
    meta: rest,
    device: { fw: profile.fw },
    raw: {
      layerList: toHex(s.layerList),
      layers: items(s.layers),
      moduleConfigList: toHex(s.moduleConfigList),
      moduleConfigs: items(s.moduleConfigs),
      ledMaps: items(s.ledMaps),
      activityTimeouts: s.activityTimeouts ? toHex(s.activityTimeouts) : null,
    },
    decoded: decodedView(profile),
  };
}

/**
 * Reads a backup (object or JSON text). Only the `raw` part is read; it is
 * revalidated with the same parsers and structure checks as a device read. An
 * imported profile is never written as is: it is the target of
 * `diffToWritePlan(deviceRead, importedProfile)`.
 */
export function fromBackup(json) {
  let obj = json;
  if (typeof json === 'string') {
    try {
      obj = JSON.parse(json);
    } catch (e) {
      throw backupError(msg('errors.backup.unreadableJson', { error: e.message }));
    }
  }
  if (!obj || typeof obj !== 'object') throw backupError(msg('errors.backup.objectExpected'));
  if (obj.format !== BACKUP_FORMAT) throw backupError(msg('errors.backup.unknownFormat', { format: String(obj.format) }));
  if (obj.version !== BACKUP_VERSION) throw backupError(msg('errors.backup.unsupportedVersion', { version: String(obj.version) }));
  const fw = obj.device?.fw;
  if (typeof fw !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(fw)) throw backupError(msg('errors.backup.badFirmware'));
  const raw = obj.raw;
  if (!raw || typeof raw !== 'object') throw backupError(msg('errors.backup.noRaw'));
  const hex = (v, what) => {
    if (typeof v !== 'string') throw backupError(msg('errors.backup.hexExpected', { what }));
    try {
      return fromHex(v);
    } catch {
      throw backupError(msg('errors.backup.badHex', { what }));
    }
  };
  const items = (list, what) => {
    if (!Array.isArray(list)) throw backupError(msg('errors.backup.arrayExpected', { what }));
    const seen = new Set();
    return list.map((it, i) => {
      if (!it || !Number.isInteger(it.index) || it.index < 0 || it.index > 255) throw backupError(msg('errors.backup.badIndex', { what: `${what}[${i}]` }));
      if (seen.has(it.index)) throw backupError(msg('errors.backup.duplicateIndex', { what, index: it.index }));
      seen.add(it.index);
      return { index: it.index, stream: hex(it.hex, `${what}[${i}]`) };
    });
  };
  let profile;
  try {
    profile = Profile.fromStreams({
      fw,
      layerList: hex(raw.layerList, 'layerList'),
      layers: items(raw.layers, 'layers'),
      moduleConfigList: hex(raw.moduleConfigList, 'moduleConfigList'),
      moduleConfigs: items(raw.moduleConfigs, 'moduleConfigs'),
      ledMaps: items(raw.ledMaps, 'ledMaps'),
      activityTimeouts: hex(raw.activityTimeouts, 'activityTimeouts'),
    });
  } catch (e) {
    if (e instanceof BackupError) throw e;
    throw backupError(errText(e));
  }
  const problems = structuralProblems(profile);
  if (problems.length) throw backupError(joinMsgs(problems));
  return profile;
}
