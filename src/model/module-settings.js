/**
 * @module model/module-settings
 *
 * Single table of the Naya module settings (Touch = touchpad, Track =
 * trackball, Tune = dial) and of their gestures (slots, NayaFlow grouping,
 * what is editable). Used by the model (`setModuleSetting`, `setModuleGesture`,
 * `diffToWritePlan`), the whitelist (WRITE MODULE CONFIG DATA content) and the
 * UI. Depends only on `protocol/records.js` (decoding, allowed action shapes)
 * and i18n.
 * Deliberate choice: `protocol/whitelist.js` and `device/fake-keyboard.js`
 * import this module from `model/` (shared table, no dependency back).
 *
 * Facts established by capture `strace-modules.txt` (26/11/2026, 8 writes
 * read back identical):
 * - a config's type comes from its entry in the config list (3rd byte,
 *   `entry.b2`): 0x00 TOUCH, 0x01 TRACK, 0x02 TUNE, 0x80 empty; the config
 *   index says nothing about its type;
 * - a config stream holds 40 records, indices 0x00-0x27; setting slots are, by
 *   index (as in NayaCore): Touch and Track 0x00-0x04, Tune 0x00-0x07; above
 *   that, gesture slots;
 * - a setting is written `[index] 01 01 [u8 value]`.
 *
 * Bounds and defaults: those of the NayaFlow 1.25.1 UI, not the firmware's
 * (unknown). Index 0x04 (MODE) is not adjustable anywhere in NayaFlow: it is
 * never written. Every written value stays < 0x80 (NayaCore sign-extends each
 * byte on read).
 *
 * "Ticks per turn" (Tune 0x05): the stored byte is an **angle** in degrees,
 * `Math.trunc(360 / ticks)` (100 → 3, 25 → 14, 36 → 10 in capture). The byte
 * is authoritative; for display, `ticks = Math.floor(360 / angle)`, clamped to
 * 5-170 (angle 2 would give 180, outside the slider bounds).
 *
 * `msg[]` below = deferred i18n messages (`msg()` of `i18n/index.js`).
 *
 * Public API:
 * - `MODULE_TYPE` `{ TOUCH, TRACK, TUNE, EMPTY }`, `CONFIG_RECORD_COUNT` (0x28),
 *   `MODE_INDEX` (0x04), `TICK_ANGLE_INDEX` (0x05).
 * - `moduleTypeInfo(typeByte) → { type, key, name, title, settingSlots } | null`.
 * - `settingSlotCount(typeByte) → number` (0 for an unknown or empty type).
 * - `isSettingSlot(typeByte, index)`, `isGestureSlot(typeByte, index)`.
 * - `settingDefs(typeByte) → SettingDef[]`: settings in NayaFlow display order,
 *   then MODE (read-only). `settingDef(typeByte, index)`.
 *   `SettingDef = { index, key, name, label, description, control: 'slider'|'toggle'|'readonly',
 *   min, max, defaultValue, unit, icon }` (bounds and default in UI units).
 * - `ticksToAngle(ticks)`, `angleToTicks(angle)` (displayed ticks, clamped to
 *   5-170; null unless a positive integer), `TICKS_MIN`, `TICKS_MAX`, `TICK_ANGLES`
 *   (set of angles reachable from 5-170 ticks).
 * - `encodeSetting(typeByte, index, uiValue) → byte` (throws `RangeError`),
 *   `decodeSetting(typeByte, index, byte) → uiValue | null`.
 * - `settingWriteProblems({ configIndex, typeByte, index, value }) → msg[]`:
 *   validation of a byte to write (config, type, index, byte), shared by the
 *   model, the plan and the whitelist. `encodeSetting` additionally checks the
 *   input in UI units (ticks 5-170) before conversion.
 * - `settingRecordShapeProblems(raw) → msg[]`: `raw` must be `[i] 01 01 [v]`.
 * - `moduleConfigTypes(profile) → Map<configIndex, typeByte>` (from the list read).
 * - `gestureSlotName(typeByte, index)`, `moduleRecordName(typeByte, index)`
 *   (setting or gesture, otherwise null).
 * - Gestures (capture `strace-gestes.txt`, 26/11/2026, 7 writes read back
 *   identical): a gesture is written like a key, `[index][TYPE][LEN][data]`;
 *   clearing it means writing `07 00`.
 *   - `gestureGroups(typeByte) → GestureGroup[]`: tabs and gestures visible in
 *     NayaFlow, in its order. `GestureGroup = { key, label, gestures: Gesture[] }`,
 *     `Gesture = { key, label, kind: 'axis'|'single', first, second, combinable,
 *     experimentalCombined, halves: [{ slot, label, readonly, combinedOnly }],
 *     readonly, nayaflow }`; for an
 *     axis, `first` is the slot receiving the 1st action of a combined value
 *     (low byte of the NayaCore code), `second` the 2nd; `combinable`: the axis
 *     offers the whole `COMBINED_VALUES` catalogue; `experimentalCombined`: a
 *     combined value has never been seen on this axis (Tune dial), so any
 *     combined value written there is EXPERIMENTAL; `combinedOnly`: half written
 *     only together with the other one, as a combined value (Tune 0x14);
 *     `readonly`: reason for read-only, `nayaflow`: what NayaFlow displays.
 *   - `gestureOfSlot(typeByte, index) → { group, gesture, half } | null`.
 *   - `COMBINED_VALUES`: NayaFlow catalogue of combined values, LED values
 *     included: `{ [key]: { label, nayaflow, first, second } }`, where `first` and
 *     `second` are action descriptors `{ mouse: [p1, p2] }`,
 *     `{ key: [usage, page] }` or `{ led: operation }`;
 *     `combinedActions(key, inverted) → { first, second }` (actions),
 *     `combinedValueOf(firstAction, secondAction) → { key, inverted, label } | null`.
 *   - `gestureWriteProblems({ configIndex, typeByte, index, action }) → msg[]`:
 *     validation of an action to write into a gesture (editable slot, allowed
 *     shape), shared by the model, the plan and the whitelist.
 *   - `combinedPairProblems(typeByte, records, indexes) → msg[]`: a pointer
 *     move, scroll or LED action is only allowed as a complete pair forming a
 *     catalogue value, in NayaFlow's direction or inverted (experimental: the
 *     swapped pair of NayaFlow's `invert`); a `combinedOnly` half only with
 *     the other one, as a catalogue value or "no action" on both sides;
 *     `records` = records written (plan: target config; whitelist: those of the
 *     frame).
 *   - `combinedPartnerSlots(typeByte, records, changedIndexes) → number[]`:
 *     extra slots to write so that a combined value goes out whole.
 *   - `isPairOnlyAction(action) → boolean`: pointer move, scroll or LED action
 *     (only written as a complete combined value);
 *     `pairOnlyPartnerSlot(typeByte, records, slot) → slot | null`: other half
 *     of the axis holding such an action (to clear when `slot` gets a key).
 *
 * Capture `strace-gestes2.txt` (26/11/2026, 14:22-14:28, 3 flashes, 8 writes
 * acknowledged): Volume combined values on Touch and Tune pinch/spread,
 * pointer move on Track rotation; NayaFlow writes Tune pinch (0x14) only
 * together with spread (0x15); a single LED action goes out as a null key
 * `01 04 00 00 00 00` (never written here). Capture `strace-led.txt` (15:13,
 * 1 flash, 3 writes): an LED combined value is written as rgb_ug.
 */

import { decodeAction, encodeKey, encodeMouse, encodeRgb, isNoneAction, writableGestureActionProblems } from '../protocol/records.js';
import { localizedError, msg, t } from '../i18n/index.js';

export const MODULE_TYPE = Object.freeze({ TOUCH: 0x00, TRACK: 0x01, TUNE: 0x02, EMPTY: 0x80 });
/** Records per config (indices 0x00-0x27); NayaCore rejects an index ≥ 0x28. */
export const CONFIG_RECORD_COUNT = 0x28;
export const MODE_INDEX = 0x04;
export const TICK_ANGLE_INDEX = 0x05;

const typeInfo = (type, key, name, settingSlots, titleKey) => ({
  type,
  key,
  name,
  get title() {
    return t(titleKey);
  },
  settingSlots,
});

const TYPES = {
  [MODULE_TYPE.TOUCH]: typeInfo(MODULE_TYPE.TOUCH, 'touch', 'Touch', 5, 'model.modules.title.touch'),
  [MODULE_TYPE.TRACK]: typeInfo(MODULE_TYPE.TRACK, 'track', 'Track', 5, 'model.modules.title.track'),
  [MODULE_TYPE.TUNE]: typeInfo(MODULE_TYPE.TUNE, 'tune', 'Tune', 8, 'model.modules.title.tune'),
};

export function moduleTypeInfo(typeByte) {
  return TYPES[typeByte] ?? null;
}

export function settingSlotCount(typeByte) {
  return TYPES[typeByte]?.settingSlots ?? 0;
}

const isIndex = (i) => Number.isInteger(i) && i >= 0 && i < CONFIG_RECORD_COUNT;

export function isSettingSlot(typeByte, index) {
  return isIndex(index) && index < settingSlotCount(typeByte);
}

export function isGestureSlot(typeByte, index) {
  return Boolean(TYPES[typeByte]) && isIndex(index) && index >= settingSlotCount(typeByte);
}

// ---------------------------------------------------------------------------
// Ticks per turn ↔ angle
// ---------------------------------------------------------------------------

export const TICKS_MIN = 5;
export const TICKS_MAX = 170;

/** Stored angle for a tick count (truncated, as NayaCore does). */
export function ticksToAngle(ticks) {
  return Math.trunc(360 / ticks);
}

/**
 * Displayed tick count for a read angle: `Math.floor(360 / angle)`, clamped to
 * the slider bounds (5-170). null if the angle cannot be converted.
 */
export function angleToTicks(angle) {
  if (!Number.isInteger(angle) || angle <= 0) return null;
  return Math.min(TICKS_MAX, Math.max(TICKS_MIN, Math.floor(360 / angle)));
}

/** Angles reachable from the NayaFlow UI (5 to 170 ticks). */
export const TICK_ANGLES = Object.freeze(
  new Set(Array.from({ length: TICKS_MAX - TICKS_MIN + 1 }, (_, i) => ticksToAngle(TICKS_MIN + i))),
);

// ---------------------------------------------------------------------------
// Settings table
// ---------------------------------------------------------------------------

const ALL = [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE];

/**
 * Settings in NayaFlow display order (orderId); `defaultValue` may depend on
 * the type. Bounds and defaults: NayaFlow UI.
 */
const SETTINGS = [
  {
    index: 0x01,
    key: 'scroll_speed',
    name: 'SCROLL_SPEED',
    label: 'model.settings.scrollSpeed.label',
    description: {
      [MODULE_TYPE.TOUCH]: 'model.settings.scrollSpeed.description.touch',
      [MODULE_TYPE.TRACK]: 'model.settings.scrollSpeed.description.track',
      [MODULE_TYPE.TUNE]: 'model.settings.scrollSpeed.description.tune',
    },
    control: 'slider',
    min: 1,
    max: 100,
    defaultValue: { [MODULE_TYPE.TOUCH]: 50, [MODULE_TYPE.TRACK]: 10, [MODULE_TYPE.TUNE]: 10 },
    icon: 'speed',
    types: ALL,
  },
  {
    index: 0x00,
    key: 'pointer_speed',
    name: 'POINTER_SPEED',
    label: 'model.settings.pointerSpeed.label',
    description: 'model.settings.pointerSpeed.description',
    control: 'slider',
    min: 1,
    max: 100,
    defaultValue: 10,
    icon: 'speed',
    types: ALL,
  },
  {
    index: 0x02,
    key: 'pointer_acceleration',
    name: 'POINTER_ACCELERATION',
    label: 'model.settings.pointerAcceleration.label',
    description: 'model.settings.pointerAcceleration.description',
    control: 'slider',
    min: 1,
    max: 100,
    defaultValue: 50,
    icon: 'trending_up',
    types: ALL,
  },
  {
    index: 0x03,
    key: 'pointer_acceleration_toggle',
    name: 'POINTER_ACCELERATION_TOGGLE',
    label: 'model.settings.pointerAccelerationToggle.label',
    description: 'model.settings.pointerAccelerationToggle.description',
    control: 'toggle',
    min: 0,
    max: 1,
    defaultValue: 1,
    icon: 'trending_flat',
    types: ALL,
  },
  {
    index: TICK_ANGLE_INDEX,
    key: 'tick_angle',
    name: 'TICK_ANGLE',
    label: 'model.settings.tickAngle.label',
    description: 'model.settings.tickAngle.description',
    control: 'slider',
    min: TICKS_MIN,
    max: TICKS_MAX,
    defaultValue: 72,
    unit: 'model.settings.tickAngle.unit',
    icon: 'rotate_right',
    types: [MODULE_TYPE.TUNE],
  },
  {
    index: 0x06,
    key: 'tick_current',
    name: 'TICK_CURRENT',
    label: 'model.settings.tickCurrent.label',
    description: 'model.settings.tickCurrent.description',
    control: 'slider',
    min: 0,
    max: 100,
    defaultValue: 75,
    icon: 'fitness_center',
    types: [MODULE_TYPE.TUNE],
  },
  {
    index: 0x07,
    key: 'tick_toggle',
    name: 'TICK_TOGGLE',
    label: 'model.settings.tickToggle.label',
    description: 'model.settings.tickToggle.description',
    control: 'toggle',
    min: 0,
    max: 1,
    defaultValue: 1,
    icon: 'vibration',
    types: [MODULE_TYPE.TUNE],
  },
  {
    index: MODE_INDEX,
    key: 'mode',
    name: 'MODE',
    label: 'model.settings.mode.label',
    description: 'model.settings.mode.description',
    control: 'readonly',
    icon: null,
    types: ALL,
  },
];

function resolve(def, typeByte) {
  const pick = (v) => (v && typeof v === 'object' ? v[typeByte] : v);
  const description = pick(def.description);
  return Object.freeze({
    index: def.index,
    key: def.key,
    name: def.name,
    get label() {
      return t(def.label);
    },
    get description() {
      return t(description);
    },
    control: def.control,
    min: def.min ?? null,
    max: def.max ?? null,
    defaultValue: pick(def.defaultValue) ?? null,
    get unit() {
      return def.unit ? t(def.unit) : '';
    },
    icon: def.icon,
  });
}

/** Settings of a type, NayaFlow order, MODE last (read-only). */
export function settingDefs(typeByte) {
  if (!TYPES[typeByte]) return [];
  return SETTINGS.filter((d) => d.types.includes(typeByte)).map((d) => resolve(d, typeByte));
}

export function settingDef(typeByte, index) {
  const d = SETTINGS.find((x) => x.index === index && x.types.includes(typeByte));
  return d && TYPES[typeByte] ? resolve(d, typeByte) : null;
}

/** Setting label as a deferred message (parameter of an error or a problem). */
function settingLabelMsg(typeByte, index) {
  return msg(SETTINGS.find((x) => x.index === index && x.types.includes(typeByte)).label);
}

// ---------------------------------------------------------------------------
// Encoding and validation
// ---------------------------------------------------------------------------

const hex2 = (n) => n.toString(16).padStart(2, '0');
const hx = (n) => (Number.isInteger(n) && n >= 0 ? `0x${hex2(n)}` : String(n));
/** "config c, record 0xii" (prefix of write problems). */
const whereMsg = (configIndex, index) => msg('model.problems.where', { config: String(configIndex), record: hx(index) });

/** UI value → stored byte. Throws `RangeError` (out of bounds, not an integer…). */
export function encodeSetting(typeByte, index, value) {
  const def = settingDef(typeByte, index);
  if (!def || def.control === 'readonly') throw localizedError(RangeError, 'errors.moduleSettings.notEditable', { index: hx(index) });
  if (!Number.isInteger(value)) throw localizedError(RangeError, 'errors.moduleSettings.notInteger', { label: settingLabelMsg(typeByte, index), value: String(value) });
  if (value < def.min || value > def.max) {
    throw localizedError(RangeError, 'errors.moduleSettings.outOfRange', { label: settingLabelMsg(typeByte, index), value, min: def.min, max: def.max });
  }
  return index === TICK_ANGLE_INDEX ? ticksToAngle(value) : value;
}

/** Stored byte → UI value (ticks for the angle). null if not convertible. */
export function decodeSetting(typeByte, index, byte) {
  if (!Number.isInteger(byte)) return null;
  return index === TICK_ANGLE_INDEX && typeByte === MODULE_TYPE.TUNE ? angleToTicks(byte) : byte;
}

/**
 * Problems that forbid writing byte `value` into setting `index` of config
 * `configIndex`, of type `typeByte` (read from the list). Empty = allowed.
 * Validates the stored byte; shared by the model, the plan and the whitelist
 * (`encodeSetting` only checks the input, in UI units).
 * `value` omitted (`undefined`): only the slot (config, type, index) is checked.
 */
export function settingWriteProblems({ configIndex, typeByte, index, value }) {
  const where = whereMsg(configIndex, index);
  if (!Number.isInteger(configIndex) || configIndex <= 0 || configIndex > 0xff) {
    return [msg('model.problems.configNeverWritten', { where, config: String(configIndex) })];
  }
  const info = TYPES[typeByte];
  if (!info) {
    if (typeByte === undefined || typeByte === null) return [msg('model.problems.notInConfigList', { where })];
    return [msg('model.problems.typeWithoutSetting', { where, type: hx(typeByte) })];
  }
  if (!isIndex(index)) return [msg('model.problems.indexOutOfRange', { where })];
  if (index === MODE_INDEX) return [msg('model.problems.modeNeverWritten', { where })];
  if (index >= info.settingSlots) return [msg('model.problems.gestureSlotNotSetting', { where, module: info.name })];
  const def = settingDef(typeByte, index);
  if (!def || def.control === 'readonly') return [msg('model.problems.unknownSetting', { where, module: info.name })];
  if (value === undefined) return []; // slot check only
  const label = settingLabelMsg(typeByte, index);
  if (!Number.isInteger(value) || value < 0 || value > 0xff) return [msg('model.problems.byteInvalid', { where, label, value: String(value) })];
  if (value >= 0x80) return [msg('model.problems.byteTooHigh', { where, label, value: hx(value) })];
  if (index === TICK_ANGLE_INDEX) {
    if (!TICK_ANGLES.has(value)) return [msg('model.problems.angleUnreachable', { where, label, value, min: TICKS_MIN, max: TICKS_MAX })];
    return [];
  }
  if (value < def.min || value > def.max) {
    return [msg('model.problems.outOfUiRange', { where, label, value, min: def.min, max: def.max })];
  }
  return [];
}

/** An existing or written setting must be exactly `[i] 01 01 [v]`. */
export function settingRecordShapeProblems(raw) {
  if (!raw || raw.length !== 4 || raw[1] !== 0x01 || raw[2] !== 0x01) {
    const bytes = raw ? Array.from(raw, hex2).join(' ') : msg('model.problems.absent');
    return [msg('model.problems.settingShape', { bytes })];
  }
  return [];
}

/** Config types from the list read: `Map<index, typeByte>`. */
export function moduleConfigTypes(profile) {
  return new Map((profile?.moduleConfigList?.entries ?? []).map((e) => [e.index, e.b2]));
}

// ---------------------------------------------------------------------------
// Gesture slot names (NayaCore table, report (c))
// ---------------------------------------------------------------------------

const fingerSlots = (pinch) => [
  ...['TAP_1', 'RELEASE_1', 'UP_1', 'DOWN_1', 'LEFT_1', 'RIGHT_1'],
  ...['TAP_2', 'RELEASE_2', 'UP_2', 'DOWN_2', 'LEFT_2', 'RIGHT_2', ...pinch],
  ...['TAP_3', 'RELEASE_3', 'UP_3', 'DOWN_3', 'LEFT_3', 'RIGHT_3'],
  ...['TAP_4', 'RELEASE_4', 'UP_4', 'DOWN_4', 'LEFT_4', 'RIGHT_4'],
];

const slots = (first, names) => Object.fromEntries(names.map((n, i) => [first + i, n]));

const GESTURE_NAMES = {
  [MODULE_TYPE.TOUCH]: slots(0x05, fingerSlots(['PINCH_2', 'SPREAD_2'])),
  [MODULE_TYPE.TRACK]: slots(0x05, ['UP', 'DOWN', 'LEFT', 'RIGHT', 'ROTATE_CW', 'ROTATE_CCW', 'BUTTON_1', 'BUTTON_2', 'BUTTON_3', 'BUTTON_4']),
  [MODULE_TYPE.TUNE]: slots(0x08, [...fingerSlots(['PINCH_IN_2', 'PINCH_OUT_2']), 'CLOCKWISE_ROTATE', 'COUNTER_CLOCKWISE_ROTATE']),
};

export function gestureSlotName(typeByte, index) {
  return GESTURE_NAMES[typeByte]?.[index] ?? null;
}

/** NayaCore name of a config record: setting or gesture, otherwise null. */
export function moduleRecordName(typeByte, index) {
  if (isSettingSlot(typeByte, index)) return settingDef(typeByte, index)?.name ?? null;
  return gestureSlotName(typeByte, index);
}

// ---------------------------------------------------------------------------
// Gestures: NayaFlow grouping and editable slots
// ---------------------------------------------------------------------------

const LOCKED = 'model.gestures.readonly.locked';

/** Translation keys of each gesture, group or half (for write problems). */
const TEXT_KEYS = new WeakMap();
const textOf = (k) => (k === null ? null : typeof k === 'string' ? t(k) : t(k.key, k.params));
const msgOf = (k) => (k === null ? null : typeof k === 'string' ? msg(k) : msg(k.key, k.params));
/** Replaces the `keys` fields of `obj` (already present, order kept) with translating getters. */
function withTexts(obj, keys) {
  for (const [prop, k] of Object.entries(keys)) Object.defineProperty(obj, prop, { get: () => textOf(k), enumerable: true });
  TEXT_KEYS.set(obj, keys);
  return obj;
}

/**
 * Axis halves: `[slot, label, readonly?]`, in display order. `opts.combinable`:
 * the axis offers the combined-value catalogue; `opts.experimentalCombined`:
 * no combined value ever seen on it (every combined value is experimental);
 * `opts.combinedOnly`: slots written only as a combined value (with the other half).
 */
const gestureTexts = (label, opts) => ({
  label,
  readonly: opts.readonly ?? null,
  ...(opts.nayaflowKey ? { nayaflow: opts.nayaflowKey } : {}),
});
const axis = (key, label, first, second, halves, opts = {}) =>
  withTexts(
    {
      key,
      label: null,
      kind: 'axis',
      first,
      second,
      combinable: Boolean(opts.combinable),
      experimentalCombined: Boolean(opts.experimentalCombined),
      halves: halves.map(([slot, l, ro = null]) =>
        withTexts(
          {
            slot,
            label: null,
            readonly: null,
            combinedOnly: (opts.combinedOnly ?? []).includes(slot),
          },
          { label: l, readonly: ro ?? opts.readonly ?? null },
        ),
      ),
      readonly: null,
      nayaflow: opts.nayaflow ?? null,
    },
    gestureTexts(label, opts),
  );
const single = (key, label, slot, opts = {}) =>
  withTexts(
    {
      key,
      label: null,
      kind: 'single',
      first: slot,
      second: null,
      combinable: false,
      experimentalCombined: false,
      halves:
        slot === null ? [] : [withTexts({ slot, label: '', readonly: null, combinedOnly: false }, { readonly: opts.readonly ?? null })],
      readonly: null,
      nayaflow: opts.nayaflow ?? null,
    },
    gestureTexts(label, opts),
  );
/** Gesture group (NayaFlow tab). */
const group = (key, label, gestures) => withTexts({ key, label: null, gestures }, { label });

const UP = 'model.gestures.half.up';
const DOWN = 'model.gestures.half.down';
const LEFT = 'model.gestures.half.left';
const RIGHT = 'model.gestures.half.right';

/**
 * Gestures displayed by NayaFlow (UI report §2, slot table (c)).
 * Combinable axes (`combinable`, whole `COMBINED_VALUES` catalogue): those
 * where a read or a capture shows a combined value (`first`/`second`
 * orientation checked on the keyboard), plus Touch and Tune 2-finger
 * pinch/spread (capture `strace-gestes2.txt`), plus the Tune dial,
 * EXPERIMENTAL (`experimentalCombined`): no combined value has ever been seen
 * written on it. Elsewhere (Tune 2- and 3-finger horizontal, NayaFlow
 * `lockedToSplit` axes: Touch 3 and 4 fingers), the halves are edited separately.
 * Hidden as in NayaFlow: double taps, RELEASE_n, Touch 3/4-finger pinch,
 * Tune 4 fingers, Track 0x0f-0x13, `00 00` slots.
 */
const GESTURE_GROUPS = {
  [MODULE_TYPE.TOUCH]: [
    group('1_finger', 'model.gestures.group.oneFinger', [
      axis('vertical:touch:1_finger', 'model.gestures.vertical', 0x08, 0x07, [[0x07, UP], [0x08, DOWN]], {
        readonly: LOCKED,
        nayaflowKey: 'model.gestures.nayaflow.pointerVertical',
      }),
      axis('horizontal:touch:1_finger', 'model.gestures.horizontal', 0x09, 0x0a, [[0x09, LEFT], [0x0a, RIGHT]], {
        readonly: LOCKED,
        nayaflowKey: 'model.gestures.nayaflow.pointerHorizontal',
      }),
      single('tap:touch:1_finger', 'model.gestures.tap', 0x05, { readonly: LOCKED, nayaflow: 'M1' }),
    ]),
    group('2_fingers', 'model.gestures.group.twoFingers', [
      axis('vertical:touch:2_fingers', 'model.gestures.vertical', 0x0e, 0x0d, [[0x0d, UP], [0x0e, DOWN]], { combinable: true }),
      axis('horizontal:touch:2_fingers', 'model.gestures.horizontal', 0x0f, 0x10, [[0x0f, LEFT], [0x10, RIGHT]], { combinable: true }),
      axis('pinch&spread:touch:2_fingers', 'model.gestures.pinchSpread', 0x11, 0x12, [[0x11, 'model.gestures.half.pinch'], [0x12, 'model.gestures.half.spread']], { combinable: true }),
      single('tap:touch:2_fingers', 'model.gestures.tap', 0x0b, { readonly: LOCKED, nayaflow: 'M2' }),
    ]),
    group('3_fingers', 'model.gestures.group.threeFingers', [
      axis('vertical:touch:3_fingers', 'model.gestures.vertical', 0x16, 0x15, [[0x15, UP], [0x16, DOWN]]),
      axis('horizontal:touch:3_fingers', 'model.gestures.horizontal', 0x17, 0x18, [[0x17, LEFT], [0x18, RIGHT]]),
      single('tap:touch:3_fingers', 'model.gestures.tap', 0x13),
    ]),
    group('4_fingers', 'model.gestures.group.fourFingers', [
      axis('vertical:touch:4_fingers', 'model.gestures.vertical', 0x1c, 0x1b, [[0x1b, UP], [0x1c, DOWN]]),
      axis('horizontal:touch:4_fingers', 'model.gestures.horizontal', 0x1d, 0x1e, [[0x1d, LEFT], [0x1e, RIGHT]]),
      single('tap:touch:4_fingers', 'model.gestures.tap', 0x19),
    ]),
  ],
  [MODULE_TYPE.TRACK]: [
    group('axes', 'model.gestures.group.axes', [
      axis('vertical:track', 'model.gestures.vertical', 0x06, 0x05, [[0x05, UP], [0x06, DOWN]], { combinable: true }),
      axis('horizontal:track', 'model.gestures.horizontal', 0x07, 0x08, [[0x07, LEFT], [0x08, RIGHT]], { combinable: true }),
      axis('rotate:track', 'model.gestures.rotation', 0x09, 0x0a, [[0x09, 'model.gestures.half.clockwise'], [0x0a, 'model.gestures.half.counterclockwise']], { combinable: true }),
    ]),
    ...[1, 2, 3, 4].map((n) =>
      group(`button_${n}`, { key: 'model.gestures.group.button', params: { n } }, [
        single(`tap:track:button_${n}`, 'model.gestures.tap', 0x0a + n),
        single(`hold:track:button_${n}`, 'model.gestures.hold', null, {
          readonly: 'model.gestures.readonly.holdNotRepresentable',
        }),
      ]),
    ),
  ],
  [MODULE_TYPE.TUNE]: [
    group('dial', 'model.gestures.group.dial', [
      // Combined values on the dial: EXPERIMENTAL, never captured. `first` = 0x23
      // (counter-clockwise) follows the slot table (low byte of the NayaCore code)
      // and gets the catalogue's `first` action, e.g. Vertical scroll writes
      // counter-clockwise = scroll +1, clockwise = scroll −1. That "NayaFlow
      // direction" is our convention from the table, not an observation; note the
      // Track rotation is the mirror (`first` = 0x09 = clockwise). Not
      // `combinedOnly`: per-half keys (e.g. Tab / Shift+Tab) stay editable alone.
      axis('rotate:tune:dial', 'model.gestures.rotation', 0x23, 0x22, [[0x22, 'model.gestures.half.clockwise'], [0x23, 'model.gestures.half.counterclockwise']], {
        combinable: true,
        experimentalCombined: true,
      }),
    ]),
    group('1_finger', 'model.gestures.group.oneFinger', [
      axis('vertical:tune:1_finger', 'model.gestures.vertical', 0x0b, 0x0a, [[0x0a, UP], [0x0b, DOWN]], { combinable: true }),
      axis('horizontal:tune:1_finger', 'model.gestures.horizontal', 0x0c, 0x0d, [[0x0c, LEFT], [0x0d, RIGHT]], { combinable: true }),
      single('tap:tune:1_finger', 'model.gestures.tap', 0x08),
    ]),
    group('2_fingers', 'model.gestures.group.twoFingers', [
      axis('vertical:tune:2_fingers', 'model.gestures.vertical', 0x11, 0x10, [[0x10, UP], [0x11, DOWN]], { combinable: true }),
      axis('horizontal:tune:2_fingers', 'model.gestures.horizontal', 0x12, 0x13, [[0x12, LEFT], [0x13, RIGHT]]),
      axis(
        'pinch&spread:tune:2_fingers',
        'model.gestures.pinchSpread',
        0x14,
        0x15,
        [[0x14, 'model.gestures.half.pinch'], [0x15, 'model.gestures.half.spread']],
        // NayaFlow writes 0x14 only together with 0x15, as a combined value (capture strace-gestes2.txt).
        { combinable: true, combinedOnly: [0x14] },
      ),
      single('tap:tune:2_fingers', 'model.gestures.tap', 0x0e),
    ]),
    group('3_fingers', 'model.gestures.group.threeFingers', [
      // 0x18: NayaFlow writes a key there (C_VOLUME_UP, capture strace-gestes2.txt);
      // 0x19 was never written other than as an LED action (null key).
      axis(
        'vertical:tune:3_fingers',
        'model.gestures.vertical',
        0x19,
        0x18,
        [
          [0x18, UP],
          [0x19, DOWN, 'model.gestures.readonly.ledNullKey'],
        ],
        { nayaflowKey: 'model.gestures.nayaflow.ledBrightnessDefault' },
      ),
      axis('horizontal:tune:3_fingers', 'model.gestures.horizontal', 0x1a, 0x1b, [[0x1a, LEFT], [0x1b, RIGHT]]),
      single('tap:tune:3_fingers', 'model.gestures.tap', 0x16),
    ]),
  ],
};

for (const groups of Object.values(GESTURE_GROUPS)) {
  for (const group of groups) for (const g of group.gestures) Object.freeze(g);
}

export function gestureGroups(typeByte) {
  return GESTURE_GROUPS[typeByte] ?? [];
}

/** Gesture and half containing a slot (null if NayaFlow does not display the slot). */
export function gestureOfSlot(typeByte, index) {
  for (const group of gestureGroups(typeByte)) {
    for (const gesture of group.gestures) {
      const half = gesture.halves.find((h) => h.slot === index);
      if (half) return { group, gesture, half };
    }
  }
  return null;
}

/**
 * NayaFlow catalogue of combined values (`flow-bg-server.exe`, frontendType
 * "value"), in its order. LED values (V_LED_BRIGHTNESS, V_LED_SPEED) are
 * written as rgb_ug `09 08 [op] 00 00 00 00` (capture strace-led.txt); a
 * **single** LED action in one half goes out as a null key
 * `01 04 00 00 00 00` (confirmed twice) and is never offered. The NayaFlow
 * actionCode is "1st - 2nd": `first` goes to the slot of the NayaCore code's
 * low byte, `second` to the other (rule checked on reads: Touch 0x0e/0x0d,
 * Track 0x06/0x05 and 0x09/0x0a, Tune 0x11/0x10 and 0x14/0x15 written in capture).
 * Action: `{ mouse: [p1, p2] }` (mouse `0f 08`), `{ key: [usage, page] }`
 * (key `01 04`, no modifier) or `{ led: operation }` (rgb_ug `09 08`).
 */
const KEYBOARD = 0x07;
const CONSUMER = 0x0c;
/** Catalogue value: label translated on access (`labelKey` is non-enumerable). */
const combined = (labelKey, fields) =>
  Object.defineProperty(
    {
      get label() {
        return t(labelKey);
      },
      ...fields,
    },
    'labelKey',
    { value: labelKey },
  );
export const COMBINED_VALUES = Object.freeze({
  // SCROLL_UP − SCROLL_DOWN
  scroll_vertical: combined('model.combined.scrollVertical', { nayaflow: 'V_SCROLL_VERTICAL', first: { mouse: [4, 1] }, second: { mouse: [4, -1] } }),
  // SCROLL_LEFT − SCROLL_RIGHT
  scroll_horizontal: combined('model.combined.scrollHorizontal', { nayaflow: 'V_SCROLL_HORIZONTAL', first: { mouse: [6, -1] }, second: { mouse: [6, 1] } }),
  // MOUSE_DOWN − MOUSE_UP
  pointer_vertical: combined('model.combined.pointerVertical', { nayaflow: 'V_MOUSE_VERTICAL', first: { mouse: [1, 1] }, second: { mouse: [1, -1] } }),
  // MOUSE_LEFT − MOUSE_RIGHT
  pointer_horizontal: combined('model.combined.pointerHorizontal', { nayaflow: 'V_MOUSE_HORIZONTAL', first: { mouse: [0, -1] }, second: { mouse: [0, 1] } }),
  // C_VOL_DOWN − C_VOL_UP
  volume: combined('model.combined.volume', { nayaflow: 'V_VOLUME', first: { key: [0xea, CONSUMER] }, second: { key: [0xe9, CONSUMER] } }),
  // C_BRIGHTNESS_DEC − C_BRIGHTNESS_INC
  brightness: combined('model.combined.brightness', { nayaflow: 'V_BRIGHTNESS', first: { key: [0x70, CONSUMER] }, second: { key: [0x6f, CONSUMER] } }),
  // DOWN − UP
  arrows_vertical: combined('model.combined.arrowsVertical', { nayaflow: 'V_VERTICAL', first: { key: [0x51, KEYBOARD] }, second: { key: [0x52, KEYBOARD] } }),
  // LEFT − RIGHT
  arrows_horizontal: combined('model.combined.arrowsHorizontal', { nayaflow: 'V_HORIZONTAL', first: { key: [0x50, KEYBOARD] }, second: { key: [0x4f, KEYBOARD] } }),
  // LED_BRIGHTNESS_DOWN − LED_BRIGHTNESS_UP
  led_brightness: combined('model.combined.ledBrightness', { nayaflow: 'V_LED_BRIGHTNESS', first: { led: 0x08 }, second: { led: 0x07 } }),
  // LED_SPEED_UP − LED_SPEED_DOWN
  led_speed: combined('model.combined.ledSpeed', { nayaflow: 'V_LED_SPEED', first: { led: 0x09 }, second: { led: 0x0a } }),
});

function encodeCombinedAction(a) {
  if (a.mouse) return encodeMouse(a.mouse[0], a.mouse[1]);
  if (a.led !== undefined) return encodeRgb(a.led, 0);
  return encodeKey({ usage: a.key[0], page: a.key[1], mods: 0 });
}

/** Actions of both slots of a combined value (`inverted`: reversed direction). */
export function combinedActions(key, inverted = false) {
  const v = Object.hasOwn(COMBINED_VALUES, key) ? COMBINED_VALUES[key] : null;
  if (!v) throw localizedError(RangeError, 'errors.moduleSettings.combinedUnknown', { key: String(key) });
  const [a, b] = inverted ? [v.second, v.first] : [v.first, v.second];
  return { first: encodeCombinedAction(a), second: encodeCombinedAction(b) };
}

const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Combined value recognised in the actions of an axis's two slots, otherwise null. */
export function combinedValueOf(firstAction, secondAction) {
  if (!firstAction || !secondAction) return null;
  for (const key of Object.keys(COMBINED_VALUES)) {
    for (const inverted of [false, true]) {
      const { first, second } = combinedActions(key, inverted);
      if (sameBytes(first, firstAction) && sameBytes(second, secondAction)) return { key, inverted, label: COMBINED_VALUES[key].label };
    }
  }
  return null;
}

/** Catalogue value made of pointer moves, scrolls or LED actions (never written as a lone half). */
const isPairOnlyValue = (v) => Boolean(v.first.mouse) || v.first.led !== undefined;

/** Pointer move, scroll or LED action (`[TYPE][LEN][data]`): written only as a complete combined value. */
export function isPairOnlyAction(action) {
  if (!action) return false;
  const d = decodeAction(action);
  return (d.behaviour === 'mouse' && d.params.subtype !== 3) || d.behaviour === 'rgb_ug';
}

/**
 * Other half of the combinable (unlocked) axis of `slot` when it holds a
 * pointer move, scroll or LED action in `records` (target config), else null.
 * Writing a key, shortcut, mouse button or "no action" on `slot` must then
 * clear that other half too, or the pair would be refused by the plan
 * (`combinedPairProblems`). Null for a `combinedOnly` other half (Tune 0x14):
 * clearing it alone would be refused as well, it only changes with the
 * "Both directions" values.
 */
export function pairOnlyPartnerSlot(typeByte, records, slot) {
  const g = combinableAxes(typeByte).find((x) => x.first === slot || x.second === slot);
  if (!g) return null;
  const other = slot === g.first ? g.second : g.first;
  if (combinedOnlySlots(g).includes(other)) return null;
  const rec = records.find((r) => r.index === other);
  return rec && isPairOnlyAction(rec.raw.subarray(1)) ? other : null;
}

/**
 * Problems that forbid writing `action` (`[TYPE][LEN][data]`) into slot
 * `index` of config `configIndex`, of type `typeByte` (read from the list).
 * Empty = allowed. Shared by the model, the plan and the whitelist.
 */
export function gestureWriteProblems({ configIndex, typeByte, index, action }) {
  const where = whereMsg(configIndex, index);
  if (!Number.isInteger(configIndex) || configIndex <= 0 || configIndex > 0xff) {
    return [msg('model.problems.configNeverWritten', { where, config: String(configIndex) })];
  }
  const info = TYPES[typeByte];
  if (!info) {
    if (typeByte === undefined || typeByte === null) return [msg('model.problems.notInConfigList', { where })];
    return [msg('model.problems.typeWithoutGesture', { where, type: hx(typeByte) })];
  }
  if (!isGestureSlot(typeByte, index)) return [msg('model.problems.notGestureSlot', { where, module: info.name })];
  const found = gestureOfSlot(typeByte, index);
  const name = gestureSlotName(typeByte, index) ?? msg('model.problems.unnamed');
  if (!found) return [msg('model.problems.hiddenSlot', { where, name })];
  if (found.half.readonly) return [msg('model.problems.readonlySlot', { where, name, reason: msgOf(TEXT_KEYS.get(found.half).readonly) })];
  const movement = found.gesture.combinable;
  return writableGestureActionProblems(action, { movement }).map((problem) => msg('model.problems.namedSlot', { where, name, problem }));
}

function combinableAxes(typeByte) {
  return gestureGroups(typeByte).flatMap((group) => group.gestures.filter((g) => g.combinable && !g.readonly));
}

const combinedOnlySlots = (g) => g.halves.filter((h) => h.combinedOnly).map((h) => h.slot);

/**
 * On a combinable axis, a pointer move, scroll or LED action is only allowed as
 * a complete combined value: both slots present in `records`, forming a
 * catalogue value, in NayaFlow's direction or inverted (both actions swapped,
 * what NayaFlow's `module_bindings.invert` writes: experimental, never seen
 * written); the same direction twice, or halves of two values, are refused.
 * A `combinedOnly` half (Tune 0x14) is written only with the other one, as a
 * catalogue value (either direction) or "no action" on both sides. Only axes with a slot in `indexes` are
 * checked. Plan: `records` = target config; whitelist: the frame's records (so
 * a lone half is refused there).
 */
export function combinedPairProblems(typeByte, records, indexes) {
  const byIndex = new Map(records.map((r) => [r.index, r]));
  const out = [];
  for (const g of combinableAxes(typeByte)) {
    if (!indexes.has(g.first) && !indexes.has(g.second)) continue;
    const a = byIndex.get(g.first)?.raw.subarray(1);
    const b = byIndex.get(g.second)?.raw.subarray(1);
    const where = msg('model.problems.axisWhere', { gesture: msgOf(TEXT_KEYS.get(g).label), first: hx(g.first), second: hx(g.second) });
    const v = a && b ? combinedValueOf(a, b) : null;
    // Either direction: NayaFlow's, or the inverted one (`module_bindings.invert`, experimental).
    const complete = Boolean(v);
    if ((a && isPairOnlyAction(a)) || (b && isPairOnlyAction(b))) {
      if (!complete) {
        const values = Object.values(COMBINED_VALUES)
          .filter(isPairOnlyValue)
          .map((x) => msg('model.problems.quoted', { text: msg(x.labelKey) }));
        out.push(msg('model.problems.pairOnly', { where, values }));
      }
      continue;
    }
    const only = combinedOnlySlots(g).filter((slot) => indexes.has(slot));
    if (only.length && !complete && !(a && b && isNoneAction(a) && isNoneAction(b))) {
      const slots = only.map((slot) => `${hx(slot)} (${gestureSlotName(typeByte, slot)})`);
      out.push(msg('model.problems.combinedOnly', { where, slots }));
    }
  }
  return out;
}

/**
 * Slots to write in addition to `changedIndexes` so that a combined value goes
 * out whole in the same command (the other half may be unchanged on the
 * device): axis carrying a pointer move, scroll or LED action, or a modified
 * `combinedOnly` half (one way only: the other half modified alone does not
 * pull in the `combinedOnly` half).
 */
export function combinedPartnerSlots(typeByte, records, changedIndexes) {
  const byIndex = new Map(records.map((r) => [r.index, r]));
  const out = [];
  for (const g of combinableAxes(typeByte)) {
    const hasFirst = changedIndexes.has(g.first);
    const hasSecond = changedIndexes.has(g.second);
    if (hasFirst === hasSecond) continue;
    const a = byIndex.get(g.first)?.raw.subarray(1);
    const b = byIndex.get(g.second)?.raw.subarray(1);
    const onlyChanged = combinedOnlySlots(g).some((slot) => changedIndexes.has(slot));
    if ((a && isPairOnlyAction(a)) || (b && isPairOnlyAction(b)) || onlyChanged) out.push(hasFirst ? g.second : g.first);
  }
  return out;
}
