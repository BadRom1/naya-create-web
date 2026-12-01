/**
 * @module protocol/records
 *
 * REMAP data formats (PROTOCOL.md §6.1, §9): reassembly of multi-packet
 * reads, splitting streams into records, readable decoding of actions, and
 * encoders limited to what the v1 editor can write.
 *
 * Conventions:
 * - A **stream** is the concatenation of the DATA of a read's packets, **with
 *   the index byte removed from each packet** (§6.1). For a list (layers or
 *   configs) the static `00` byte is therefore removed too: a list stream
 *   starts directly with the first entry.
 * - A **record** always keeps its raw bytes (`raw`), index included; the
 *   stream is rebuilt by concatenating the `raw`s in order.
 * - An **action** is `[TYPE][LEN][data]`, i.e. a TLV record without its index
 *   byte.
 *
 * Public API:
 * - Ranges: `KEY_FIRST` (0x00), `KEY_LAST` (0x49), `KEY_COUNT` (74),
 *   `MODULE_SLOT_FIRST` (0x4A), `MODULE_SLOT_LAST` (0x51), `SECOND_SET_FIRST`
 *   (0x52), `SECOND_SET_LAST` (0x9B), `LED_RECORD_SIZE` (4).
 * - `BEHAVIOUR` (TYPE codes §9.3), `BEHAVIOUR_NAMES`, `EMITTED_LEN` (LEN of
 *   each TYPE emitted by NayaCore).
 * - `class MalformedStreamError extends Error`.
 * - `joinPackets(packets, expectedIndex?) → { index, stream, ids, statuses, indexes, problems }`
 *   where `packets = [{ id, status, data }]` (data = packet DATA, index included).
 * - `parseList(stream) → [{ index, b1, b2, name, raw }]` (§9.1, §9.4).
 * - `parseLayerStream(stream) → Record[]` (§9.2): `kind` = `'key'`
 *   (0x00-0x49, TLV), `'module-slot'` (0x4A-0x51, fixed 3 bytes
 *   `[index][value][00]`, `value` field), `'second'` (0x52-0x9B, TLV) or
 *   `'other'` (TLV beyond).
 * - `parseModuleConfigStream(stream) → Record[]` (§9.5): `kind` = `'setting'`
 *   (TYPE 01 LEN 1, `value` field) or `'binding'`.
 * - `parseLedStream(stream) → Record[]` (§9.6): `kind` = `'led'`, `value` field
 *   (the 3 raw bytes).
 *   The parsers throw `MalformedStreamError` on a truncated or inconsistent stream.
 * - `serializeRecords(records) → Uint8Array`.
 * - `actionOf(record) → Uint8Array`: `[TYPE][LEN][data]` of a TLV record.
 * - `decodeAction(action) → { type, behaviour, known, params, label }`.
 * - Encoders (return an action): `encodeKey({usage, page = 0x07, mods = 0})`,
 *   `encodeMo(layer)`, `encodeStickyLayer(layer)`, `encodeToLayer(layer)`,
 *   `encodeToggleLayer(layer)` (all three verified on the keyboard), `encodeTrans()`, `encodeNone()`, `encodeMouse(p1, p2)`,
 *   `encodeRgb(operation, argument = 0)` (LED rgb_ug, `09 08 [p1 u32 LE][p2 u32 LE]`),
 *   `encodeHoldTap({layer, tap: {usage, page, mods}, termMs = 200, flavour = 0})`,
 *   `encodeModTap({modifier, tap: {usage, page, mods}, termMs = 200, flavour = 0})`
 *   (hold = a modifier key, verified on the keyboard, see below),
 *   `encodeKeyHold({hold: {usage, page, mods}, tap, termMs = 200, flavour = 0})`
 *   (hold = any key or shortcut, a letter and a shortcut verified on the keyboard, see below).
 * - `HOLD_TAP_FLAVOUR` (0): the only writable flavour. `DEFAULT_TAPPING_TERM_MS` (200):
 *   default tapping term (NayaCore's global value). `TAPPING_TERM_MIN` /
 *   `_MAX` (100..1000 ms): per-key terms accepted when writing a hold-tap or a
 *   0x10 wrapper (NayaCore only writes one global term; a per-key value was
 *   verified on the keyboard on 2026-12-01, docs/PROTOCOL.md §9.3);
 *   `isNonDefaultTerm(ms)` (term other than the default 200 ms),
 *   `isWritableTerm(ms)`.
 * - Per-key term helpers: `holdTapTermOf(action) → ms | null` (a hold-tap, or
 *   the hold-tap inside a 0x10 wrapper), `withTappingTerm(action, ms)`: the
 *   same action with every term set to `ms` (wrapper term and inner or bare
 *   hold-tap term; other actions returned unchanged).
 * - Mod-tap: a hold-tap whose hold is key_press (TYPE 0x01) of a
 *   single modifier key, payload `[E0..E7] 00 07 00`, p2 = 0, as NayaCore
 *   serialises a `modifier` binding on the hold side (G, FUN_140372350); written by
 *   naya-create-web, verified on the keyboard on 2026-11-30 (C). `MOD_TAP_HOLD_USAGES` (0xE0..0xE7),
 *   `isModTapHoldParams(holdParams)` (8 bytes p1 + p2), `isModTapAction(action)`
 *   (bytes or decoded action, a 0x10 wrapper is unwrapped).
 * - Key hold (written by naya-create-web, verified on the keyboard on
 *   2026-12-01: a letter and a shortcut on the hold side, a letter as
 *   tap-hold): a hold-tap whose hold is key_press of any key a plain key
 *   accepts, keyboard page (0x07) with any modifier mask 0x00..0xFF, or
 *   consumer page (0x0C) with mask 0; p2 = 0.
 * - Double tap (G, verified on the keyboard on 2026-11-30; TYPE 0x10,
 *   `BEHAVIOUR.DOUBLE_TAP`): `decodeAction` gives `behaviour: 'double_tap'`,
 *   `params = { termMs, innerType, inner }` (`inner` decoded with the LEN
 *   re-inserted: inner LEN = record LEN − 3); `encodeDoubleTapWrapper(inner, termMs = 200)`,
 *   `unwrapDoubleTap(action) → inner | null`, `isDoubleTapWrapper(action)`,
 *   `doubleTapTermOf(action) → ms | null`; the wrapper's term follows the
 *   per-key term rules above (default `DEFAULT_TAPPING_TERM_MS`, 100..1000 ms
 *   accepted when writing).
 * - `writableSecondSlotActionProblems(action, { layer, layerIndices }) → msg[]`:
 *   gate of a second-set record 0x52+k (double tap and tap-hold of key k):
 *   `07 00`, or a 0x10 wrapper of a plain key action, of none, or of a
 *   hold-tap passing the key rules (hold = tap-hold, tap = double tap;
 *   verified on the keyboard on 2026-12-01). No transparent.
 * - `writableKeyActionProblems(action, { layer, layerIndices }) → (msg | string)[]`
 *   (deferred messages): empty if the action may be written to a key (shapes
 *   and values seen in captures, or known from the decompiled code; never a
 *   hypothesis).
 * - `writableGestureActionProblems(action, { movement = false }) → (msg | string)[]`:
 *   empty if the action may be written to a module gesture slot: no action
 *   (`07 00`), HID key (same checks as on a key), mouse button M1-M4
 *   (`0f 08 03 00 00 00 [1|2|4|8] 00 00 00`) and, if `movement` (combinable
 *   axis: only as a combined value, checked by the model), one-step movement
 *   or scroll (`0f 08 [0|1|4|6] 00 00 00 [±1]`) and LED rgb_ug
 *   LED_BRIGHTNESS_UP/DOWN, LED_SPEED_UP/DOWN (`09 08 [07-0a] 00 00 00 00 00 00 00`).
 * - `GESTURE_LED_OPERATIONS`: rgb_ug operations allowed in a gesture (LED combined
 *   values; a test checks that the LED entries of the `COMBINED_VALUES` catalogue are among them).
 * - `isNoneAction(action)`: true for "no action" (`07 00`).
 * - `ALLOWED_MODS_MASK` (0x0f, left modifiers), `RIGHT_MODS_MASK` (0xf0, right ones).
 * - `MOUSE_BUTTON_MASKS` (M1-M4), `MOUSE_MOVEMENT`: mouse subtypes (p1) of movements and scrolls
 *   seen in module configs: X 0, Y 1, vertical wheel 4, horizontal 6.
 *
 * `Record` type: `{ index, kind, raw: Uint8Array, type?, len?, data?, value? }`.
 */

import { concatBytes, hex2, readU16le, readU32le, readI32le, toHex, u16le, u32le } from './bytes.js';
import { KEYBOARD_USAGES, CONSUMER_USAGES, PAGE, usageName, modifierNames } from './hid.js';
import { localizedError, msg, render } from '../i18n/index.js';
import { codedError, errText } from './messages.js';

export const KEY_FIRST = 0x00;
export const KEY_LAST = 0x49;
export const KEY_COUNT = KEY_LAST - KEY_FIRST + 1;
export const MODULE_SLOT_FIRST = 0x4a;
export const MODULE_SLOT_LAST = 0x51;
export const SECOND_SET_FIRST = 0x52;
export const SECOND_SET_LAST = 0x9b;
export const LED_RECORD_SIZE = 4;

/** Action TYPE codes (NayaCore's ZMK "behaviours", §9.3). */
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
  DOUBLE_TAP: 0x10,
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
  0x10: 'double_tap',
});

/** LEN of the TYPEs actually emitted (macro, grave_escape and sticky_key never are). */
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

/**
 * Thrown by the stream parsers: English `message`, plus `code` (i18n key) and
 * `params` (set by `codedError`).
 */
export class MalformedStreamError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MalformedStreamError';
  }
}

/**
 * Reassembles the response packets of a REMAP read (§6.1). Pure function,
 * shared by `Session` and by the tests that replay captures.
 *
 * Clean read: every packet starts with the same index byte (equal to
 * `expectedIndex` if given), IDs are N-1, N-2, …, 0 (step of exactly 1),
 * STATUS is 01 except on the last packet (00). Deviations are reported in
 * `problems` (deferred messages), never thrown.
 */
export function joinPackets(packets, expectedIndex) {
  const problems = [];
  const ids = packets.map((p) => p.id);
  const statuses = packets.map((p) => p.status);
  const indexes = packets.map((p) => (p.data.length ? p.data[0] : null));
  const parts = [];
  if (packets.length === 0) problems.push(msg('protocol.packets.none'));
  const index = expectedIndex ?? indexes[0];
  packets.forEach((p, i) => {
    if (p.data.length === 0) {
      problems.push(msg('protocol.packets.noIndex', { packet: i }));
      return;
    }
    if (p.data[0] !== index) problems.push(msg('protocol.packets.wrongIndex', { packet: i, got: hex2(p.data[0]), expected: hex2(index) }));
    parts.push(p.data.subarray(1));
    const last = i === packets.length - 1;
    const expectedId = packets.length - 1 - i;
    if (p.id !== expectedId) problems.push(msg('protocol.packets.wrongId', { packet: i, got: hex2(p.id), expected: hex2(expectedId) }));
    if (last && p.status !== 0x00) problems.push(msg('protocol.packets.lastStatus', { got: hex2(p.status) }));
    if (!last && p.status !== 0x01) problems.push(msg('protocol.packets.status', { packet: i, got: hex2(p.status) }));
  });
  return { index, stream: concatBytes(...parts), ids, statuses, indexes, problems };
}

/** Layer or config list: entries `[index][b1][b2][nameLen][name]`. */
export function parseList(stream) {
  const entries = [];
  let i = 0;
  while (i < stream.length) {
    if (i + 4 > stream.length) throw codedError(MalformedStreamError, 'errors.records.listRest', { hex: toHex(stream.subarray(i)) });
    const n = stream[i + 3];
    if (i + 4 + n > stream.length) throw codedError(MalformedStreamError, 'errors.records.listEntryTruncated', { index: stream[i] });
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
    throw codedError(MalformedStreamError, 'errors.records.tlvRest', { what: msg(what), offset: i, hex: toHex(stream.subarray(i)) });
  }
  const len = stream[i + 2];
  if (i + 3 + len > stream.length) {
    throw codedError(MalformedStreamError, 'errors.records.tlvTruncated', { what: msg(what), index: hex2(stream[i]), len });
  }
  return {
    index: stream[i],
    type: stream[i + 1],
    len,
    data: stream.slice(i + 3, i + 3 + len),
    raw: stream.slice(i, i + 3 + len),
  };
}

/** Layer stream (§9.2). Slots 0x4A-0x51 are not TLV. */
export function parseLayerStream(stream) {
  const records = [];
  let i = 0;
  while (i < stream.length) {
    const k = stream[i];
    if (k >= MODULE_SLOT_FIRST && k <= MODULE_SLOT_LAST) {
      if (i + 3 > stream.length) throw codedError(MalformedStreamError, 'errors.records.moduleSlotTruncated', { index: hex2(k) });
      records.push({ index: k, kind: 'module-slot', value: stream[i + 1], raw: stream.slice(i, i + 3) });
      i += 3;
      continue;
    }
    const r = tlvAt(stream, i, 'protocol.records.layer');
    r.kind = k <= KEY_LAST ? 'key' : k >= SECOND_SET_FIRST && k <= SECOND_SET_LAST ? 'second' : 'other';
    records.push(r);
    i += r.raw.length;
  }
  return records;
}

/** Module config stream (§9.5): TLV; TYPE 01 LEN 1 = setting. */
export function parseModuleConfigStream(stream) {
  const records = [];
  let i = 0;
  while (i < stream.length) {
    const r = tlvAt(stream, i, 'protocol.records.moduleConfig');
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

/** LED map (§9.6): fixed-size records `[LED][3 bytes]`. */
export function parseLedStream(stream) {
  if (stream.length % LED_RECORD_SIZE !== 0) {
    throw codedError(MalformedStreamError, 'errors.records.ledLength', { length: stream.length });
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

export function actionOf(record) {
  if (record.kind === 'module-slot' || record.kind === 'led') {
    throw localizedError(TypeError, 'errors.records.notAnAction', { kind: record.kind });
  }
  return record.raw.slice(1);
}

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
/** p2 values seen for LED_COLOR (C+B): WHITE, RED, GREEN, BLUE. */
const RGB_COLORS = { 0x00000064: 'WHITE', 0x00006464: 'RED', 0x00786464: 'GREEN', 0x00f06464: 'BLUE' };

const MOUSE_SUBTYPES = {
  0: 'protocol.mouse.moveX',
  1: 'protocol.mouse.moveY',
  2: 'protocol.mouse.staticPosition',
  3: 'protocol.mouse.buttons',
  4: 'protocol.mouse.wheelVertical',
  5: 'protocol.mouse.staticScroll',
  6: 'protocol.mouse.wheelHorizontal',
  7: 'protocol.mouse.staticScroll',
  8: 'protocol.mouse.zoom',
};

function keyLabel(usage, page, mods) {
  return [...modifierNames(mods), usageName(page, usage)].join('+');
}

/** p1/p2 parameters of a hold-tap's hold or tap action → standalone action. */
function subAction(type, p) {
  const len = EMITTED_LEN[type];
  if (len === undefined) return null;
  return concatBytes(type, len, p.subarray(0, len));
}

/**
 * Decodes an action `[TYPE][LEN][data]` (§9.3). Never throws: an unknown or
 * malformed action gives `behaviour: 'unknown'`.
 */
export function decodeAction(action) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  // `label`: text in the current locale; `labelMsg` (non-enumerable): deferred message.
  const result = (fields, labelMsg) => {
    const out = { ...fields, label: render(labelMsg) };
    Object.defineProperty(out, 'labelMsg', { value: labelMsg });
    return out;
  };
  const unknown = (why) =>
    result(
      { type: bytes[0], behaviour: 'unknown', known: false, params: { hex: toHex(bytes) } },
      why ? msg('protocol.action.unknownWhy', { hex: toHex(bytes), why }) : msg('protocol.action.unknown', { hex: toHex(bytes) }),
    );
  if (bytes.length < 2) return unknown(msg('protocol.action.why.tooShort'));
  const type = bytes[0];
  const len = bytes[1];
  const data = bytes.subarray(2);
  if (data.length !== len) return unknown(msg('protocol.action.why.lenMismatch'));
  if (type === BEHAVIOUR.BLUETOOTH && len === 0) {
    return result({ type, behaviour: 'empty', known: true, params: {} }, msg('protocol.action.empty'));
  }
  if (type === BEHAVIOUR.DOUBLE_TAP) {
    // Variable LEN (G+C): `[term u16 LE][inner TYPE][inner params]`, the inner record without its LEN byte.
    if (len < 3) return unknown(msg('protocol.action.why.doubleTapShort'));
    const termMs = readU16le(data, 0);
    const innerType = data[2];
    const inner = decodeAction(concatBytes(innerType, len - 3, data.subarray(3)));
    const nested = innerType === BEHAVIOUR.DOUBLE_TAP;
    return result(
      { type, behaviour: 'double_tap', known: inner.known && !nested, params: { termMs, innerType, inner } },
      msg('protocol.action.doubleTapWrapper', { ms: termMs, inner: nested ? `TYPE 0x${hex2(innerType)}` : inner.labelMsg }),
    );
  }
  const behaviour = BEHAVIOUR_NAMES[type];
  if (behaviour === undefined) return unknown(msg('protocol.action.why.unknownType'));
  if (EMITTED_LEN[type] === undefined) {
    return result({ type, behaviour, known: false, params: { hex: toHex(data) } }, msg('protocol.action.neverEmitted', { behaviour }));
  }
  if (EMITTED_LEN[type] !== len) return unknown(msg('protocol.action.why.badLen', { len, expected: EMITTED_LEN[type] }));
  const p1 = len >= 4 ? readU32le(data, 0) : 0;
  const p2 = len >= 8 ? readU32le(data, 4) : 0;
  const ok = (params, label) => result({ type, behaviour, known: true, params }, label);
  switch (type) {
    case BEHAVIOUR.BLUETOOTH: {
      let name = null;
      if (p1 === 3 && p2 >= 1 && p2 <= 4) name = `BT_DEVICE_${p2}`;
      else if (p1 === 0 && p2 === 0) name = 'BT_CLEAR';
      return ok({ command: p1, argument: p2, name }, name ? msg('protocol.action.bluetooth', { name }) : `Bluetooth p1=${p1} p2=${p2}`);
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
        msg('protocol.action.holdTap', {
          hold: hold ? hold.labelMsg : `TYPE 0x${hex2(holdType)}`,
          tap: tap ? tap.labelMsg : `TYPE 0x${hex2(tapType)}`,
          ms: termMs,
          flavour: flavourName,
        }),
      );
    }
    case BEHAVIOUR.MO:
      return ok({ layer: p1 }, `MO(${p1})`);
    case BEHAVIOUR.NAYA: {
      const name = p1 === 0x191 ? 'MODULE_FORCE_CHARGING' : null;
      return ok({ code: p1, name }, name ? msg('protocol.action.naya', { name }) : `Naya 0x${p1.toString(16)}`);
    }
    case BEHAVIOUR.NONE:
      return ok({}, msg('protocol.action.none'));
    case BEHAVIOUR.OUTPUTS: {
      const name = { 1: 'USB_DEVICE', 2: 'BT_OUT' }[p1] ?? null;
      return ok({ output: p1, name }, name ? msg('protocol.action.output', { name }) : msg('protocol.action.outputRaw', { value: p1 }));
    }
    case BEHAVIOUR.RGB_UG: {
      const op = RGB_OPS[p1] ?? null;
      const base = op ? msg('protocol.action.led', { op }) : `LED p1=${p1}`;
      let detail = null;
      if (p1 === 0x0d) detail = RGB_EFFECTS[p2] ?? msg('protocol.action.effectN', { n: p2 });
      else if (p1 === 0x0f) detail = RGB_COLORS[p2] ?? msg('protocol.action.bytes', { hex: toHex(data.subarray(4, 8)) });
      else if (p2 !== 0) detail = `p2=${p2}`;
      const label = detail ? msg('protocol.action.withDetail', { label: base, detail }) : base;
      return ok({ operation: p1, name: op, argument: p2, detail: detail === null ? null : render(detail) }, label);
    }
    case BEHAVIOUR.STICKY_LAYER:
      return ok({ layer: p1 }, `OSL(${p1})`);
    case BEHAVIOUR.TO_LAYER:
      return ok({ layer: p1 }, `TO(${p1})`);
    case BEHAVIOUR.TOGGLE_LAYER:
      return ok({ layer: p1 }, `TG(${p1})`);
    case BEHAVIOUR.TRANS:
      return ok({}, msg('protocol.action.trans'));
    case BEHAVIOUR.MOUSE: {
      const value = readI32le(data, 4);
      const subtypeKey = MOUSE_SUBTYPES[p1] ?? null;
      const subtype = subtypeKey ? msg(subtypeKey) : msg('protocol.mouse.subtype', { n: p1 });
      const buttons = [];
      let shown;
      if (p1 === 3) {
        for (let b = 0; b < 5; b++) if (value & (1 << b)) buttons.push(`M${b + 1}`);
        shown = buttons.join('+') || msg('protocol.action.noButton');
      } else {
        shown = `${value > 0 ? '+' : ''}${value}`;
      }
      const label = msg('protocol.action.mouse', { subtype, value: shown });
      return ok({ subtype: p1, subtypeName: subtypeKey ? render(subtype) : null, value, buttons: p1 === 3 ? buttons : undefined }, label);
    }
    default:
      return unknown();
  }
}

/** Hold-tap flavour (hold-preferred) of the only captured shape (§9.3). */
export const HOLD_TAP_FLAVOUR = 0;
/** Default tapping term (NayaCore's global value), written in every hold-tap and 0x10 wrapper by default. */
export const DEFAULT_TAPPING_TERM_MS = 200;
/**
 * Per-key tapping term accepted when writing (hold-tap and 0x10 wrapper).
 * NayaCore writes one global term (default 200 ms) in every term field; the
 * firmware honours a per-key value (verified on the keyboard on 2026-12-01).
 */
export const TAPPING_TERM_MIN = 100;
export const TAPPING_TERM_MAX = 1000;

/**
 * True for a term other than the default 200 ms (`DEFAULT_TAPPING_TERM_MS`,
 * NayaCore's global value). The change summary uses it to show a delay given
 * to a key that had no term field before.
 */
export function isNonDefaultTerm(ms) {
  return ms !== DEFAULT_TAPPING_TERM_MS;
}

/** True for a per-key term that may be written: an integer in 100..1000 ms. */
export function isWritableTerm(ms) {
  return Number.isInteger(ms) && ms >= TAPPING_TERM_MIN && ms <= TAPPING_TERM_MAX;
}

/** Confirmed modifier mask: LCTRL, LSHIFT, LALT, LGUI. */
export const ALLOWED_MODS_MASK = 0x0f;
/**
 * Right-hand modifier bits (RCTRL 0x10, RSHIFT 0x20, RALT 0x40, RGUI 0x80):
 * standard HID layout, verified on the keyboard on 2026-11-30 (firmware
 * 0.3.41.0; written by naya-create-web, never captured on the wire). Only
 * accepted on a plain key of a layer (`writableKeyActionProblems`, `encodeKey`)
 * and on the key_press hold side of a hold-tap (key hold), never
 * in a module gesture nor in a hold-tap's tap.
 */
export const RIGHT_MODS_MASK = 0xf0;

/** `rightMods`: also accept the right-hand bits (plain key of a layer only). */
function checkKey({ usage, page, mods }, { rightMods = false } = {}) {
  if (page !== PAGE.KEYBOARD && page !== PAGE.CONSUMER) {
    throw localizedError(RangeError, 'errors.records.hidPage', { page: hex2(page) });
  }
  if (!Number.isInteger(mods) || mods < 0 || mods > 0xff) throw localizedError(RangeError, 'errors.records.modsInvalid', { mods: String(mods) });
  if (mods & ~(rightMods ? ALLOWED_MODS_MASK | RIGHT_MODS_MASK : ALLOWED_MODS_MASK)) {
    throw localizedError(RangeError, 'errors.records.rightMods', { mask: hex2(mods & 0xf0) });
  }
  if (page === PAGE.KEYBOARD && !(usage in KEYBOARD_USAGES)) {
    throw localizedError(RangeError, 'errors.records.keyboardUsage', { usage: String(usage?.toString(16)) });
  }
  if (page === PAGE.CONSUMER) {
    if (!(usage in CONSUMER_USAGES)) throw localizedError(RangeError, 'errors.records.consumerUsage', { usage: String(usage?.toString(16)) });
    if (mods !== 0) throw localizedError(RangeError, 'errors.records.consumerMods');
  }
}

/**
 * HID key (TYPE 0x01): `01 04 [usage LE16] [page] [mods]`. Right-hand
 * modifier bits are accepted (keys only): the write gates
 * (`writableKeyActionProblems`, `writableGestureActionProblems`) decide where.
 */
export function encodeKey({ usage, page = PAGE.KEYBOARD, mods = 0 }) {
  checkKey({ usage, page, mods }, { rightMods: true });
  return concatBytes(BEHAVIOUR.KEY_PRESS, 4, u16le(usage), page, mods);
}

function checkLayer(layer) {
  if (!Number.isInteger(layer) || layer < 0 || layer > 0x1d) throw localizedError(RangeError, 'errors.records.layerIndex', { layer: String(layer) });
}

/** MO(layer) (TYPE 0x05): `05 04 [layer u32 LE]`. */
export function encodeMo(layer) {
  checkLayer(layer);
  return concatBytes(BEHAVIOUR.MO, 4, u32le(layer));
}

/** One-shot layer (sticky_layer, TYPE 0x0B, verified on the keyboard 2026-11-30): `0b 04 [layer u32 LE]`. */
export function encodeStickyLayer(layer) {
  checkLayer(layer);
  return concatBytes(BEHAVIOUR.STICKY_LAYER, 4, u32le(layer));
}

/** Switch to layer (to_layer, TYPE 0x0C, verified on the keyboard 2026-11-30): `0c 04 [layer u32 LE]`. */
export function encodeToLayer(layer) {
  checkLayer(layer);
  return concatBytes(BEHAVIOUR.TO_LAYER, 4, u32le(layer));
}

/** Toggle layer (toggle_layer, TYPE 0x0D, verified on the keyboard 2026-11-30): `0d 04 [layer u32 LE]`. */
export function encodeToggleLayer(layer) {
  checkLayer(layer);
  return concatBytes(BEHAVIOUR.TOGGLE_LAYER, 4, u32le(layer));
}

/** Transparent (TYPE 0x0E): `0e 00`. */
export function encodeTrans() {
  return new Uint8Array([BEHAVIOUR.TRANS, 0]);
}

/**
 * Mouse (TYPE 0x0F, LEN 8): `0f 08 [p1 u32 LE] [p2 i32 LE]`. p1 = 3: buttons
 * (p2 = mask); p1 = 0, 1, 4, 6: X, Y movement, vertical, horizontal wheel
 * (p2 = signed step).
 */
export function encodeMouse(subtype, value) {
  if (!Number.isInteger(subtype) || subtype < 0 || subtype > 8) throw localizedError(RangeError, 'errors.records.mouseSubtype', { subtype: String(subtype) });
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) throw localizedError(RangeError, 'errors.records.mouseValue', { value: String(value) });
  return concatBytes(BEHAVIOUR.MOUSE, 8, u32le(subtype), u32le(value >>> 0));
}

/** LED (TYPE 0x09, LEN 8): `09 08 [operation u32 LE] [argument u32 LE]`. */
export function encodeRgb(operation, argument = 0) {
  if (!Number.isInteger(operation) || operation < 0 || operation > 0xff) throw localizedError(RangeError, 'errors.records.ledOperation', { operation: String(operation) });
  if (!Number.isInteger(argument) || argument < 0 || argument > 0xffffffff) throw localizedError(RangeError, 'errors.records.ledArgument', { argument: String(argument) });
  return concatBytes(BEHAVIOUR.RGB_UG, 8, u32le(operation), u32le(argument));
}

export function isNoneAction(action) {
  return action.length === 2 && action[0] === BEHAVIOUR.NONE && action[1] === 0x00;
}

/** No action (TYPE 0x07): `07 00`. */
export function encodeNone() {
  return new Uint8Array([BEHAVIOUR.NONE, 0]);
}

/**
 * Hold-tap body: `03 15 [hold TYPE] [tap TYPE=01] [flavour] [term u16 LE]
 * [hold p1 u32 LE] [hold p2 u32 LE] [tap p1 u32 LE] [tap p2 u32 LE]` (§9.3),
 * tap = HID key. `holdP1`: the 4 bytes of the hold's p1; the hold p2 is 0.
 */
function holdTapBytes(holdType, holdP1, { tap, termMs, flavour }) {
  if (!tap) throw localizedError(TypeError, 'errors.records.tapMissing');
  const tapKey = { usage: tap.usage, page: tap.page ?? PAGE.KEYBOARD, mods: tap.mods ?? 0 };
  checkKey(tapKey);
  if (!Number.isInteger(flavour) || flavour < 0 || flavour > 3) throw localizedError(RangeError, 'errors.records.flavour', { flavour: String(flavour) });
  if (!Number.isInteger(termMs) || termMs < 1 || termMs > 0xffff) throw localizedError(RangeError, 'errors.records.tappingTerm', { term: String(termMs) });
  return concatBytes(
    BEHAVIOUR.HOLD_TAP,
    21,
    holdType,
    BEHAVIOUR.KEY_PRESS,
    flavour,
    u16le(termMs),
    holdP1,
    u32le(0),
    u16le(tapKey.usage),
    tapKey.page,
    tapKey.mods,
    u32le(0),
  );
}

/**
 * Hold-tap (TYPE 0x03, LEN 21) with hold = MO(layer) and tap = HID key, the
 * only combination seen in captures. The encoder accepts other flavours and
 * terms (decoding, tests); `writableKeyActionProblems` only allows writing
 * flavour 0, a term of 100..1000 ms (200 by default) and a tap without
 * modifier.
 */
export function encodeHoldTap({ layer, tap, termMs = DEFAULT_TAPPING_TERM_MS, flavour = HOLD_TAP_FLAVOUR }) {
  checkLayer(layer);
  return holdTapBytes(BEHAVIOUR.MO, u32le(layer), { tap, termMs, flavour });
}

/** Modifier key usages accepted as the hold of a mod-tap: LCTRL 0xE0 … RGUI 0xE7. */
export const MOD_TAP_HOLD_USAGES = Object.freeze([0xe0, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7]);

/**
 * True when the 8 bytes `[p1][p2]` of a hold side are exactly a single modifier
 * key: usage 0xE0..0xE7 (LE16), page 0x07, mask 0x00, p2 = 0.
 */
export function isModTapHoldParams(holdParams) {
  if (!holdParams || holdParams.length !== 8) return false;
  return (
    MOD_TAP_HOLD_USAGES.includes(readU16le(holdParams, 0)) &&
    holdParams[2] === PAGE.KEYBOARD &&
    holdParams[3] === 0 &&
    readU32le(holdParams, 4) === 0
  );
}

/**
 * Mod-tap (C: written by naya-create-web, verified on the keyboard on 2026-11-30):
 * hold-tap whose hold is key_press of one modifier key (`modifier` = usage
 * 0xE0..0xE7), serialised like a NayaCore `modifier` binding on the hold side
 * (G, FUN_140372350): `03 15 01 01 [flavour] [term] [E0..E7] 00 07 00 00 00 00 00
 * [tap p1] 00 00 00 00`. Same tap, flavour and term rules as `encodeHoldTap`.
 */
export function encodeModTap({ modifier, tap, termMs = DEFAULT_TAPPING_TERM_MS, flavour = HOLD_TAP_FLAVOUR }) {
  if (!MOD_TAP_HOLD_USAGES.includes(modifier)) throw localizedError(RangeError, 'errors.records.modTapHold', { usage: String(modifier?.toString?.(16) ?? modifier) });
  return holdTapBytes(BEHAVIOUR.KEY_PRESS, concatBytes(u16le(modifier), PAGE.KEYBOARD, 0), { tap, termMs, flavour });
}

/**
 * Key hold (written by naya-create-web, verified on the keyboard on
 * 2026-12-01): hold-tap whose hold is key_press of any key or shortcut, same
 * payload as a plain key (`[usage LE16] [page] [mask]`, keyboard page with any
 * mask, consumer page with mask 0), p2 = 0; same tap, flavour and term rules
 * as `encodeHoldTap`. A bare modifier key hold gives the bytes of `encodeModTap`.
 */
export function encodeKeyHold({ hold, tap, termMs = DEFAULT_TAPPING_TERM_MS, flavour = HOLD_TAP_FLAVOUR }) {
  if (!hold) throw localizedError(TypeError, 'errors.records.holdMissing');
  const key = { usage: hold.usage, page: hold.page ?? PAGE.KEYBOARD, mods: hold.mods ?? 0 };
  checkKey(key, { rightMods: true });
  return holdTapBytes(BEHAVIOUR.KEY_PRESS, concatBytes(u16le(key.usage), key.page, key.mods), { tap, termMs, flavour });
}

/**
 * Power-type usages (keyboard POWER 0x66, consumer C_POWER 0x30; the usage
 * tables hold no sleep / wake usage). Refused on the hold side of a hold-tap
 * only: an accidental long press would fire them. A plain key keeps them.
 */
export const HOLD_REFUSED_USAGES = Object.freeze({
  [PAGE.KEYBOARD]: Object.freeze([0x66]),
  [PAGE.CONSUMER]: Object.freeze([0x30]),
});

/** True for a power-type usage, refused on a hold side (`HOLD_REFUSED_USAGES`). */
export function isHoldRefusedUsage(page, usage) {
  return Boolean(HOLD_REFUSED_USAGES[page]?.includes(usage));
}

/**
 * True for a mod-tap (see `isModTapHoldParams`) with a key tap, given as bytes
 * or as a decoded action; a 0x10 double-tap wrapper is looked through.
 */
export function isModTapAction(action) {
  if (!action) return false;
  const d = action instanceof Uint8Array || Array.isArray(action) ? decodeAction(action) : action;
  if (!d?.known) return false;
  if (d.behaviour === 'double_tap') return isModTapAction(d.params.inner);
  return d.type === BEHAVIOUR.HOLD_TAP && d.params.holdType === BEHAVIOUR.KEY_PRESS && d.params.tapType === BEHAVIOUR.KEY_PRESS && isModTapHoldParams(d.params.holdParams);
}

/**
 * Double tap (G, NayaCore `Key::serializeBindingData`; verified on the
 * keyboard on 2026-11-30): wraps an action `[TYPE][LEN][data]` in TYPE 0x10:
 * `10 [3 + LEN] [term u16 LE] [TYPE] [data]` (the inner LEN byte is dropped).
 */
export function encodeDoubleTapWrapper(inner, termMs = DEFAULT_TAPPING_TERM_MS) {
  const bytes = inner instanceof Uint8Array ? inner : Uint8Array.from(inner);
  if (bytes.length < 2 || bytes[1] !== bytes.length - 2) throw localizedError(RangeError, 'errors.records.doubleTapInner');
  if (bytes[0] === BEHAVIOUR.DOUBLE_TAP) throw localizedError(RangeError, 'errors.records.doubleTapNested');
  if (!Number.isInteger(termMs) || termMs < 1 || termMs > 0xffff) throw localizedError(RangeError, 'errors.records.tappingTerm', { term: String(termMs) });
  const len = 3 + bytes[1];
  if (len > 0xff) throw localizedError(RangeError, 'errors.records.doubleTapInner');
  return concatBytes(BEHAVIOUR.DOUBLE_TAP, len, u16le(termMs), bytes[0], bytes.subarray(2));
}

/** True for a TYPE 0x10 action (double-tap wrapper, any content). */
export function isDoubleTapWrapper(action) {
  return Boolean(action) && action.length >= 2 && action[0] === BEHAVIOUR.DOUBLE_TAP;
}

/**
 * Inner action `[TYPE][LEN][data]` of a 0x10 wrapper (LEN re-inserted), or
 * null when `action` is not a well-formed wrapper. Never throws.
 */
export function unwrapDoubleTap(action) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action ?? []);
  if (!isDoubleTapWrapper(bytes) || bytes[1] < 3 || bytes.length !== 2 + bytes[1]) return null;
  return concatBytes(bytes[4], bytes[1] - 3, bytes.subarray(5));
}

/** Term (ms) of a well-formed 0x10 wrapper, or null. */
export function doubleTapTermOf(action) {
  return unwrapDoubleTap(action) ? readU16le(action, 2) : null;
}

/** True for a well-formed hold-tap `[03][15][21 bytes]`. */
const isHoldTapBytes = (bytes) => bytes.length === 23 && bytes[0] === BEHAVIOUR.HOLD_TAP && bytes[1] === 21;
/** Offset of the term (u16 LE) in a hold-tap action: `03 15 [hold TYPE] [tap TYPE] [flavour] [term]`. */
const HOLD_TAP_TERM_OFFSET = 5;

/**
 * Term (ms) of a hold-tap action, or of the hold-tap inside a well-formed
 * 0x10 wrapper; null otherwise. Never throws.
 */
export function holdTapTermOf(action) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action ?? []);
  const inner = unwrapDoubleTap(bytes) ?? bytes;
  return isHoldTapBytes(inner) ? readU16le(inner, HOLD_TAP_TERM_OFFSET) : null;
}

/**
 * `action` with every tapping term set to `termMs`: the term of a 0x10
 * wrapper and of the hold-tap inside it, or of a bare hold-tap. Other actions
 * (and malformed wrappers) are returned unchanged. Only the term bytes change.
 */
export function withTappingTerm(action, termMs) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  if (!Number.isInteger(termMs) || termMs < 1 || termMs > 0xffff) throw localizedError(RangeError, 'errors.records.tappingTerm', { term: String(termMs) });
  const inner = unwrapDoubleTap(bytes);
  if (inner) return encodeDoubleTapWrapper(withTappingTerm(inner, termMs), termMs);
  if (!isHoldTapBytes(bytes)) return bytes;
  const out = bytes.slice();
  out.set(u16le(termMs), HOLD_TAP_TERM_OFFSET);
  return out;
}

/**
 * Problems of the wrapper itself, shared by the wire and shadow gates: term
 * in 100..1000 ms, and equal to the term of a hold-tap inside it (NayaCore
 * writes one value in both places).
 */
function wrapperProblems(d) {
  const { termMs } = d.params;
  if (!isWritableTerm(termMs)) {
    return [msg('protocol.problems.doubleTapTerm', { term: termMs, min: TAPPING_TERM_MIN, max: TAPPING_TERM_MAX })];
  }
  const inner = d.params.inner;
  if (inner?.type === BEHAVIOUR.HOLD_TAP && inner.known && inner.params.termMs !== termMs) {
    return [msg('protocol.problems.doubleTapInnerTerm', { term: termMs, hold: inner.params.termMs })];
  }
  return [];
}

/**
 * Problems that forbid writing `action` to a second-set record
 * 0x52+k (the double tap of key k) of layer `layer`. Allowed: no action
 * (`07 00`, clears the double tap) or a 0x10 wrapper (term 100..1000 ms) whose
 * inner action is one a plain key accepts (`writableKeyActionProblems`),
 * except transparent, or no action. A hold-tap inner is the pair
 * (double tap, tap-hold) of §9.2: hold side = tap-hold, tap side = double tap.
 * It follows exactly the hold-tap rules of a key (hold MO of an existing
 * layer, one modifier key, or any key or shortcut, tap key
 * without modifier, flavour 0, term
 * 100..1000 ms equal to the wrapper's), except that the tap side must be a
 * key of the keyboard page (0x07): no consumer key. The tap-hold was verified on
 * the keyboard on 2026-12-01 (written by naya-create-web, keyboard-page tap).
 * Anything else is refused. Consistency with the wire record k is checked by
 * the plan.
 */
export function writableSecondSlotActionProblems(action, { layer, layerIndices }) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  if (isNoneAction(bytes)) return [];
  const d = decodeAction(bytes);
  if (d.type !== BEHAVIOUR.DOUBLE_TAP || d.behaviour !== 'double_tap') return [msg('protocol.problems.secondSlotShape', { label: d.labelMsg })];
  if (!d.known) return [msg('protocol.problems.keyNotWritable', { label: d.labelMsg })];
  const problems = wrapperProblems(d);
  const innerType = d.params.innerType;
  if (innerType === BEHAVIOUR.TRANS) {
    problems.push(msg('protocol.problems.secondSlotInner', { label: d.params.inner.labelMsg }));
    return problems;
  }
  problems.push(...writableKeyActionProblems(unwrapDoubleTap(bytes), { layer, layerIndices }));
  // Tap side of a second-set hold-tap (the double tap): keyboard page only. A consumer
  // tap there was never seen, even in the decompiled code, nor verified on the keyboard.
  const inner = d.params.inner;
  if (inner?.type === BEHAVIOUR.HOLD_TAP && inner.known && inner.params.tapType === BEHAVIOUR.KEY_PRESS && inner.params.tapParams[2] !== PAGE.KEYBOARD) {
    problems.push(msg('protocol.problems.secondSlotTapPage', { page: hex2(inner.params.tapParams[2]) }));
  }
  return problems;
}

/** Mouse subtypes (p1) for movement and scroll seen in module configs (C). */
export const MOUSE_MOVEMENT = Object.freeze({ X: 0, Y: 1, SCROLL_V: 4, SCROLL_H: 6 });
/**
 * LED operations (rgb_ug, argument 0) seen in a module gesture, only as a
 * combined value (capture strace-led.txt): LED_BRIGHTNESS_UP 7, _DOWN 8,
 * LED_SPEED_UP 9, _DOWN 10.
 */
export const GESTURE_LED_OPERATIONS = Object.freeze([0x07, 0x08, 0x09, 0x0a]);
/** Mouse button masks allowed in a gesture: M1 to M4 (seen in captures). */
export const MOUSE_BUTTON_MASKS = Object.freeze([1, 2, 4, 8]);

/**
 * Problems that forbid writing `action` to a module gesture slot. Only shapes
 * seen in captures of module configs are allowed; movements and scrolls
 * (`movement`) only where the model permits it (combined value of an axis).
 */
export function writableGestureActionProblems(action, { movement = false } = {}) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const d = decodeAction(bytes);
  if (!d.known || d.behaviour === 'empty') return [msg('protocol.problems.gestureNotWritable', { label: d.labelMsg })];
  switch (d.type) {
    case BEHAVIOUR.NONE:
      return [];
    case BEHAVIOUR.KEY_PRESS:
      return keyPressProblems(d.params.usage, d.params.page, d.params.mods);
    case BEHAVIOUR.MOUSE: {
      const { subtype, value } = d.params;
      if (subtype === 3) return MOUSE_BUTTON_MASKS.includes(value) ? [] : [msg('protocol.problems.gestureButtonMask', { value })];
      if (!Object.values(MOUSE_MOVEMENT).includes(subtype)) return [msg('protocol.problems.gestureMouseSubtype', { subtype })];
      if (value !== 1 && value !== -1) return [msg('protocol.problems.gestureMouseStep', { value })];
      if (!movement) return [msg('protocol.problems.movementCombinedOnly')];
      return [];
    }
    case BEHAVIOUR.RGB_UG: {
      const { operation, argument } = d.params;
      if (!GESTURE_LED_OPERATIONS.includes(operation) || argument !== 0) {
        return [msg('protocol.problems.gestureLedNotWritable', { label: d.labelMsg })];
      }
      if (!movement) return [msg('protocol.problems.ledCombinedOnly')];
      return [];
    }
    default:
      return [msg('protocol.problems.gestureKindNotWritable', { label: d.labelMsg })];
  }
}

function keyPressProblems(usage, page, mods, options) {
  try {
    checkKey({ usage, page, mods }, options);
    return [];
  } catch (e) {
    return [errText(e)];
  }
}

/**
 * Problems that forbid writing `action` to a key of layer `layer`. Only
 * shapes and values seen in captures (C) are allowed, plus the layer changes
 * known from the decompiled code (G: sticky_layer, to_layer, toggle_layer,
 * verified on the keyboard) and right-hand modifiers on a plain key (verified);
 * right-hand modifiers elsewhere, never-seen
 * sub-codes, mouse actions other than a button (subtype 3) and any hold-tap
 * other than MO + key, single modifier key + key (verified) or any key_press
 * hold a plain key accepts (a letter and a shortcut verified on 2026-12-01)
 * (keyboard page with any mask, consumer page with mask 0) + key, flavour 0,
 * term 100..1000 ms (200 by default), tap without
 * modifier are refused. A power-type usage (`HOLD_REFUSED_USAGES`) is refused on
 * the hold side (an accidental long press would fire it), not on a plain key.
 * Also forbidden: trans on layer 0, and any reference to a layer missing from
 * `layerIndices`. Also allowed: a 0x10 double-tap wrapper (term 100..1000 ms,
 * equal to the term of a hold-tap inside it) whose inner action passes these
 * same checks (wire record of a key that has a double tap).
 */
export function writableKeyActionProblems(action, { layer, layerIndices }) {
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const d = decodeAction(bytes);
  const problems = [];
  const layers = new Set(layerIndices);
  const needLayer = (l) => {
    if (!layers.has(l)) problems.push(msg('protocol.problems.layerMissing', { layer: l }));
  };
  if (!d.known || d.behaviour === 'empty') return [msg('protocol.problems.keyNotWritable', { label: d.labelMsg })];
  const data = bytes.subarray(2);
  switch (d.type) {
    case BEHAVIOUR.DOUBLE_TAP:
      // Wire record of a key that has a double tap (G+C). The
      // inner action follows the plain-key rules (hold-tap included); its
      // own LEN is enforced by `decodeAction` (record LEN = 3 + inner LEN).
      problems.push(...wrapperProblems(d));
      problems.push(...writableKeyActionProblems(unwrapDoubleTap(bytes), { layer, layerIndices }));
      break;
    case BEHAVIOUR.KEY_PRESS:
      // Right-hand modifiers: plain key only (H, standard HID bits, verified on the keyboard).
      problems.push(...keyPressProblems(d.params.usage, d.params.page, d.params.mods, { rightMods: true }));
      break;
    case BEHAVIOUR.HOLD_TAP: {
      const p = d.params;
      // Hold: MO (captured), key_press of a single modifier key (G, verified on the keyboard) or
      // any key_press a plain key accepts (written by naya-create-web; a letter and a shortcut verified on 2026-12-01).
      if ((p.holdType !== BEHAVIOUR.MO && p.holdType !== BEHAVIOUR.KEY_PRESS) || p.tapType !== BEHAVIOUR.KEY_PRESS) {
        problems.push(msg('protocol.problems.holdTapShape'));
        break;
      }
      // Captured shape (C): `05 01 00 c8 00 …` = flavour 0, 200 ms, tap without modifier.
      // Per-key term 100..1000 ms (NayaCore writes one global term; per-key values verified on 2026-12-01).
      if (p.flavour !== HOLD_TAP_FLAVOUR) problems.push(msg('protocol.problems.holdTapFlavour', { flavour: p.flavour, allowed: HOLD_TAP_FLAVOUR }));
      if (p.termMs < TAPPING_TERM_MIN || p.termMs > TAPPING_TERM_MAX) problems.push(msg('protocol.problems.holdTapTerm', { term: p.termMs, min: TAPPING_TERM_MIN, max: TAPPING_TERM_MAX }));
      if (readU32le(p.holdParams, 4) !== 0 || readU32le(p.tapParams, 4) !== 0) problems.push(msg('protocol.problems.holdTapP2'));
      if (p.holdType === BEHAVIOUR.MO) needLayer(readU32le(p.holdParams, 0));
      // Key hold (p2 checked above): the mod-tap form `[E0..E7] 00 07 00`, or
      // any payload of a plain key: keyboard page with any mask (right-hand bits included), consumer with mask 0.
      // Power-type usage (POWER, C_POWER) refused on the hold side: an accidental long press would fire it.
      else if (isHoldRefusedUsage(p.holdParams[2], readU16le(p.holdParams, 0))) {
        problems.push(msg('protocol.problems.holdTapPower', { hex: toHex(p.holdParams.subarray(0, 4)) }));
      } else if (!isModTapHoldParams(concatBytes(p.holdParams.subarray(0, 4), u32le(0)))) {
        const holdKey = keyPressProblems(readU16le(p.holdParams, 0), p.holdParams[2], p.holdParams[3], { rightMods: true });
        for (const problem of holdKey) problems.push(msg('protocol.problems.holdTapKey', { hex: toHex(p.holdParams.subarray(0, 4)), problem }));
      }
      if (p.tapParams[3] !== 0) problems.push(msg('protocol.problems.holdTapMods'));
      problems.push(...keyPressProblems(readU16le(p.tapParams, 0), p.tapParams[2], p.tapParams[3]));
      break;
    }
    case BEHAVIOUR.MO:
    // Same shape as MO (G, verified on the keyboard), LEN 4 enforced by `decodeAction`.
    case BEHAVIOUR.STICKY_LAYER:
    case BEHAVIOUR.TO_LAYER:
    case BEHAVIOUR.TOGGLE_LAYER:
      needLayer(d.params.layer);
      break;
    case BEHAVIOUR.TRANS:
      if (layer === 0) problems.push(msg('protocol.problems.transLayer0'));
      break;
    case BEHAVIOUR.NONE:
      break;
    case BEHAVIOUR.BLUETOOTH:
      if (!d.params.name) problems.push(msg('protocol.problems.bluetooth', { hex: toHex(data) }));
      break;
    case BEHAVIOUR.OUTPUTS:
      if (!d.params.name) problems.push(msg('protocol.problems.outputs', { value: d.params.output }));
      break;
    case BEHAVIOUR.NAYA:
      if (!d.params.name) problems.push(msg('protocol.problems.naya', { code: d.params.code.toString(16) }));
      break;
    case BEHAVIOUR.RGB_UG: {
      const { operation: op, argument: arg } = d.params;
      const simple = [0x00, 0x07, 0x08, 0x09, 0x0a, 0x0b].includes(op) && arg === 0;
      const effect = op === 0x0d && arg <= 3;
      const color = op === 0x0f && arg in RGB_COLORS;
      if (!simple && !effect && !color) problems.push(msg('protocol.problems.led', { hex: toHex(data) }));
      break;
    }
    case BEHAVIOUR.MOUSE: {
      // On a key, only a button (subtype 3, one bit) was written in a capture (C+J, M2).
      // Subtypes 0, 1, 4 and 6 were only seen in module configs.
      const { subtype, value } = d.params;
      if (subtype !== 3) problems.push(msg('protocol.problems.mouseKeySubtype', { subtype }));
      else if (![1, 2, 4, 8, 0x10].includes(value)) problems.push(msg('protocol.problems.mouseKeyMask', { value }));
      break;
    }
    default:
      problems.push(msg('protocol.problems.keyNotWritable', { label: d.labelMsg }));
  }
  return problems;
}
