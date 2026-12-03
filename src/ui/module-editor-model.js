/**
 * @module ui/module-editor-model
 *
 * DOM-free model of the module editor (« Modules » tab): config list,
 * setting and gesture rows, applying and resetting to the read value. Tested
 * under Node; `module-view.js` only renders.
 *
 * Rules:
 * - a config's type comes from its list entry (never from the index);
 * - a value is always compared as the stored byte: choosing a tick count that
 *   gives the same angle changes nothing;
 * - « Reset » copies back the record **read from the keyboard**, bypassing the
 *   bounds: a read value outside NayaFlow's bounds can still be restored;
 * - a gesture is editable only if it is in NayaFlow (table of
 *   `model/module-settings`); a slot the user does not edit is never
 *   re-encoded: its read bytes stay as is;
 * - each config's type is read from the **reference** list (keyboard read),
 *   the only source; the plan rejects any target whose list differs;
 * - the chosen tick count is displayed only while the row is modified and it
 *   gives the target's angle: otherwise the read byte is authoritative.
 *
 * Public API:
 * - `moduleConfigEntries(reference) → [{ index, typeByte, info, label, listName }]`
 *   (Touch, Track, Tune, then the others; `info` null for an empty config).
 * - `defaultModuleConfig(profile) → index | null` (first configurable config).
 * - `settingRows({ reference, target, configIndex, chosenTicks? }) → SettingRow[]`.
 * - `gestureModel({ reference, target, configIndex }) → { groups, hidden }`: NayaFlow
 *   tabs, gestures and halves (read / target action, editable or not, recognised
 *   combined value); `hidden` = hidden slots (not displayed). Each gesture
 *   also has `problems`: plan rejections specific to it (half of a combined
 *   value modified alone).
 * - `gestureEditorState(target, configIndex, slot)`.
 * - `applySetting(reference, target, configIndex, index, uiValue) → Profile`
 *   (throws `RangeError`).
 * - `applyGestureEdit(reference, target, configIndex, slot, formState, { initial }) → Profile`:
 *   nothing changes if the form is equivalent to the current action, or to the
 *   form state when opened (`initial`, for a non-representable action).
 * - `applyCombinedValue(reference, target, configIndex, gestureKey, value, { inverted }) → Profile`:
 *   `value` = key of the `COMBINED_VALUES` catalogue (every combinable axis
 *   offers all of them) or `COMBINED_NONE` ("no action" on both halves);
 *   written in NayaFlow's direction, or inverted (`inverted`: both actions
 *   swapped, as NayaFlow's `module_bindings.invert`; EXPERIMENTAL, never seen
 *   written; ignored for `COMBINED_NONE`).
 * - `setCombinedInverted(reference, target, configIndex, gestureKey, inverted) → Profile`:
 *   « Invert direction » switch: rewrites the axis's current combined value
 *   (either direction) in the requested direction; throws if the axis holds no
 *   catalogue value. `isExperimentalCombined(gesture)`: the gesture model shows
 *   an experimental combined value (inverted, or any value on an
 *   `experimentalCombined` axis: the Tune dial); `combinedBadge(gesture, debug)
 *   → { text, warn } | null`: « both directions » badge of a gesture.
 * - `COMBINED_NONE` (`'none'`), `combinedOptions() → [{ key, label }]`: choices of
 *   the « Combined value » selector (no action, then the catalogue).
 * - `openGestureEditor(target, configIndex, slot) → { config, slot, ed, initial, query, error, notice } | null`
 *   and `applyGestureEditor(reference, target, edit) → { target, changed }`: UI
 *   path (form opened then applied).
 * - `clearGesture(reference, target, configIndex, slot) → Profile` (`07 00`).
 * - Pair-only other half: on a combinable axis whose other half holds a
 *   movement, scroll or LED action (part of a combined value), writing a key,
 *   shortcut, mouse button or "no action" on one half (`applyGestureEdit`,
 *   `clearGesture`) also sets the other half to "no action", so every
 *   intermediate state is plannable; `half.clearsPartner` (`{ slot, label }`
 *   in `gestureModel`) announces it beforehand, `pairOnlyPartnerOf(reference,
 *   target, configIndex, slot) → slot | null` gives that other half.
 * - `resetRecord(reference, target, configIndex, index) → Profile`: setting or
 *   gesture, bytes read from the keyboard.
 * - `restoreGesture(reference, target, configIndex, slot) → Profile`: « Restore »
 *   of a gesture half; on a combinable axis, both halves together when the
 *   target holds a combined value (either direction) or restoring one half
 *   alone would leave a refused pair (`gestureRestoreSlots(...) → slots`;
 *   `restoreBoth` on each half of `gestureModel`).
 */

import { localizedError, msg, t } from '../i18n/index.js';
import { toHex } from '../protocol/bytes.js';
import { actionOf, decodeAction, encodeNone, isNoneAction } from '../protocol/records.js';
import { setModuleGesture, setModuleSetting } from '../model/profile.js';
import { buildAction, editorStateFromAction, sameEditorState } from './editor-model.js';
import { plainActionLabel } from './format.js';
import {
  MODULE_TYPE,
  TICK_ANGLES,
  TICK_ANGLE_INDEX,
  COMBINED_VALUES,
  combinedActions,
  combinedPairProblems,
  combinedPartnerSlots,
  combinedValueOf,
  decodeSetting,
  encodeSetting,
  gestureGroups,
  gestureOfSlot,
  gestureSlotName,
  isGestureSlot,
  isPairOnlyAction,
  moduleTypeInfo,
  pairOnlyPartnerSlot,
  settingDefs,
  settingRecordShapeProblems,
  ticksToAngle,
} from '../model/module-settings.js';

const TYPE_ORDER = [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE];

/** « No action » choice of the combined value selector (`07 00` on both halves). */
export const COMBINED_NONE = 'none';

/** « Combined value » selector choices: no action, then NayaFlow's catalogue. */
export function combinedOptions() {
  return [
    { key: COMBINED_NONE, label: t('modules.combined.none') },
    ...Object.entries(COMBINED_VALUES).map(([key, v]) => ({ key, label: v.label })),
  ];
}

function typeOf(profile, configIndex) {
  return profile?.moduleConfigList.entries.find((e) => e.index === configIndex)?.b2;
}

function recordOf(profile, configIndex, index) {
  return profile?.moduleConfig(configIndex)?.records.find((r) => r.index === index) ?? null;
}

/** List configs, Touch, Track, Tune first (NayaFlow order), then the others. */
export function moduleConfigEntries(profile) {
  const rank = (t) => {
    const i = TYPE_ORDER.indexOf(t);
    return i < 0 ? TYPE_ORDER.length : i;
  };
  return profile.moduleConfigList.entries
    .map((e) => {
      const info = moduleTypeInfo(e.b2);
      return {
        index: e.index,
        typeByte: e.b2,
        info,
        label: info
          ? t('modules.entry.named', { name: info.name, index: e.index })
          : e.b2 === MODULE_TYPE.EMPTY
            ? t('modules.entry.empty', { index: e.index })
            : t('modules.entry.unknownType', { index: e.index, type: e.b2.toString(16) }),
        listName: e.name,
      };
    })
    .sort((a, b) => rank(a.typeByte) - rank(b.typeByte) || a.index - b.index);
}

export function defaultModuleConfig(profile) {
  return moduleConfigEntries(profile).find((e) => e.info)?.index ?? null;
}

/** Display warning for a read byte (outside NayaFlow's bounds, unconvertible angle), else null. */
function readValueWarning(def, byte) {
  if (!Number.isInteger(byte)) return null;
  if (def.index === TICK_ANGLE_INDEX) {
    if (byte === 0) return t('modules.warning.angleZero');
    if (!TICK_ANGLES.has(byte)) return t('modules.warning.angleOutside', { angle: byte });
    return null;
  }
  if (byte < def.min || byte > def.max) return t('modules.warning.outOfBounds', { value: byte, min: def.min, max: def.max });
  return null;
}

/**
 * Setting rows of a config, in NayaFlow order, MODE last.
 * `SettingRow = { index, def, control, editable, byte, readByte, value, readValue,
 * modified, angle, readAngle, warning, readWarning, problem }`; `value`/`readValue`
 * in UI units (ticks for 0x05). `chosenTicks`: tick count chosen in the UI;
 * displayed as long as it gives the target's angle.
 */
export function settingRows({ reference, target, configIndex, chosenTicks = null }) {
  const typeByte = typeOf(reference, configIndex);
  return settingDefs(typeByte).map((def) => {
    const rec = recordOf(target, configIndex, def.index);
    const refRec = recordOf(reference, configIndex, def.index);
    const shape = rec ? settingRecordShapeProblems(rec.raw) : [msg('modules.problem.recordMissing')];
    const byte = shape.length ? null : rec.value;
    const readByte = refRec && !settingRecordShapeProblems(refRec.raw).length ? refRec.value : null;
    const isTicks = def.index === TICK_ANGLE_INDEX;
    const modified = Boolean(rec && refRec) && toHex(rec.raw) !== toHex(refRec.raw);
    let value = byte === null ? null : decodeSetting(typeByte, def.index, byte);
    // Chosen ticks: only for a modified, unwritten value that gives this angle.
    if (isTicks && modified && Number.isInteger(chosenTicks) && byte !== null && ticksToAngle(chosenTicks) === byte) value = chosenTicks;
    const readValue = readByte === null ? null : decodeSetting(typeByte, def.index, readByte);
    return {
      index: def.index,
      def,
      control: def.control,
      editable: def.control !== 'readonly' && !shape.length,
      byte,
      readByte,
      value,
      readValue,
      modified,
      angle: isTicks ? byte : null,
      readAngle: isTicks ? readByte : null,
      warning: def.control === 'readonly' ? null : readValueWarning(def, byte),
      readWarning: def.control === 'readonly' ? null : readValueWarning(def, readByte),
      problem: shape.length ? shape.join(t('modules.problem.separator')) : null,
    };
  });
}

function actionInfo(rec) {
  if (!rec) return { action: t('modules.action.absent'), plain: t('modules.action.absent'), hex: '', empty: false };
  const d = decodeAction(actionOf(rec));
  // `[i] 00 00`: empty slot, not a bluetooth binding.
  const empty = d.behaviour === 'empty';
  const emptyText = t('modules.action.emptySlot');
  return { action: empty ? emptyText : d.label, plain: empty ? emptyText : plainActionLabel(d).full, hex: toHex(rec.raw), empty };
}

/**
 * Gestures of a config, grouped as in NayaFlow. Each half:
 * `{ slot, name, label, editable, readonly, combinedOnly, action, plainAction, hex, readAction,
 * readPlainAction, readHex, actionBytes, readActionBytes, modified }` (`plain…`: normal-mode
 * labels, without jargon). `readCombined`: combined value of the read halves.
 * A gesture carries `combined` (combined value recognised in the target, possibly
 * inverted, else null), `combinable` (the selector offers `combinedOptions()`)
 * `combinedSelected`: choice to preselect (catalogue key if both halves
 * form a value, in either direction, `COMBINED_NONE` if both have no
 * action, else null = "separate halves") and `combinedInverted` (the selected
 * value is in the inverted direction). `hidden`: indices of the gesture
 * slots hidden by NayaFlow (not displayed).
 */
export function gestureModel({ reference, target, configIndex }) {
  const typeByte = typeOf(reference, configIndex);
  if (!moduleTypeInfo(typeByte) || !target.moduleConfig(configIndex)) return { groups: [], hidden: [] };
  const shown = new Set();
  const cfgRecords = target.moduleConfig(configIndex).records;
  const changed = new Set(
    cfgRecords.filter((r) => toHex(r.raw) !== toHex(recordOf(reference, configIndex, r.index)?.raw ?? new Uint8Array())).map((r) => r.index),
  );
  // Plan rejections specific to a gesture: half of a combined value modified alone.
  // Same slots checked as by the plan: modified halves, plus the other half
  // when the value must be sent whole (`combinedPartnerSlots`).
  const problemsOf = (g) => {
    if (!g.combinable) return [];
    const set = new Set([g.first, g.second].filter((slot) => changed.has(slot)));
    if (!set.size) return [];
    for (const slot of combinedPartnerSlots(typeByte, cfgRecords, set)) set.add(slot);
    return combinedPairProblems(typeByte, cfgRecords, set);
  };
  const groups = gestureGroups(typeByte).map((group) => ({
    key: group.key,
    label: group.label,
    gestures: group.gestures.map((g) => {
      const halves = g.halves.map((half) => {
        shown.add(half.slot);
        const rec = recordOf(target, configIndex, half.slot);
        const refRec = recordOf(reference, configIndex, half.slot);
        const now = actionInfo(rec);
        const read = actionInfo(refRec);
        return {
          slot: half.slot,
          name: gestureSlotName(typeByte, half.slot),
          label: half.label,
          editable: !half.readonly && !half.combinedOnly && Boolean(rec),
          readonly: half.readonly,
          combinedOnly: half.combinedOnly,
          action: now.action,
          plainAction: now.plain,
          hex: now.hex,
          readAction: read.action,
          readPlainAction: read.plain,
          readHex: read.hex,
          // Action bytes `[TYPE][LEN][data]` (icons, short labels), null if the record is missing.
          actionBytes: rec ? actionOf(rec) : null,
          readActionBytes: refRec ? actionOf(refRec) : null,
          modified: Boolean(rec && refRec) && now.hex !== read.hex,
        };
      });
      for (const half of halves) {
        half.restoreBoth = restoresWholeAxis({ typeByte, reference, configIndex, records: cfgRecords, changed, g, slot: half.slot });
        // The other half holds a movement, scroll or LED action: a key (or "no action") here clears it.
        const partner = half.editable ? pairOnlyPartnerSlot(typeByte, cfgRecords, half.slot) : null;
        const other = partner === null ? null : halves.find((x) => x.slot === partner);
        half.clearsPartner = other ? { slot: other.slot, label: other.label } : null;
      }
      let combined = null;
      let readCombined = null;
      let bothNone = false;
      if (g.kind === 'axis') {
        const a = recordOf(target, configIndex, g.first);
        const b = recordOf(target, configIndex, g.second);
        combined = a && b ? combinedValueOf(actionOf(a), actionOf(b)) : null;
        const ra = recordOf(reference, configIndex, g.first);
        const rb = recordOf(reference, configIndex, g.second);
        readCombined = ra && rb ? combinedValueOf(actionOf(ra), actionOf(rb)) : null;
        bothNone = Boolean(a && b) && isNoneAction(actionOf(a)) && isNoneAction(actionOf(b));
      }
      const combinable = g.combinable && !g.readonly;
      return {
        key: g.key,
        label: g.label,
        kind: g.kind,
        readonly: g.readonly,
        nayaflow: g.nayaflow,
        combined,
        readCombined,
        combinable,
        // Axis where a combined value has never been seen (Tune dial): any combined value is experimental.
        experimentalCombined: Boolean(g.experimentalCombined),
        combinedSelected: !combinable ? null : combined ? combined.key : bothNone ? COMBINED_NONE : null,
        combinedInverted: Boolean(combinable && combined?.inverted),
        problems: problemsOf(g),
        halves,
      };
    }),
  }));
  const hidden = target
    .moduleConfig(configIndex)
    .records.filter((r) => isGestureSlot(typeByte, r.index) && !shown.has(r.index))
    .map((r) => r.index);
  return { groups, hidden };
}

/** Action form state of a gesture slot, from the target. */
export function gestureEditorState(target, configIndex, slot) {
  const rec = recordOf(target, configIndex, slot);
  return rec ? editorStateFromAction(actionOf(rec), { gesture: true }) : null;
}

/**
 * Applies the action form to a gesture slot. If the form is equivalent to the
 * current action, or has not changed since it was opened (`initial`: the read
 * action may not be representable, e.g. half of a combined value), the target
 * is returned as is: an unmodified slot is never re-encoded.
 */
export function applyGestureEdit(reference, target, configIndex, slot, state, { initial = null } = {}) {
  const current = gestureEditorState(target, configIndex, slot);
  if (current?.supported && sameEditorState(current, state)) return target;
  if (initial && sameEditorState(initial, state)) return target;
  checkSeparatelyEditable(reference, configIndex, slot);
  const action = buildAction(state, { gesture: true });
  const next = setModuleGesture(target, configIndex, slot, action);
  return isPairOnlyAction(action) ? next : clearPairOnlyPartner(reference, target, next, configIndex, slot);
}

/**
 * Other half of `slot` to clear (`pairOnlyPartnerSlot`, read in `target`):
 * it holds a movement, scroll or LED action, i.e. part of a combined value,
 * which the plan refuses next to a key or "no action". Null otherwise.
 */
export function pairOnlyPartnerOf(reference, target, configIndex, slot) {
  const records = target?.moduleConfig(configIndex)?.records;
  return records ? pairOnlyPartnerSlot(typeOf(reference, configIndex), records, slot) : null;
}

/** `next` with the pair-only other half of `slot` (as in `target`) set to "no action" (`07 00`). */
function clearPairOnlyPartner(reference, target, next, configIndex, slot) {
  const partner = pairOnlyPartnerOf(reference, target, configIndex, slot);
  return partner === null ? next : setModuleGesture(next, configIndex, partner, encodeNone());
}

/** Rejects a slot that is not displayed, or that can only be written as a combined value (Tune 0x14). */
function checkSeparatelyEditable(reference, configIndex, slot) {
  const found = gestureOfSlot(typeOf(reference, configIndex), slot);
  if (!found) throw localizedError(RangeError, 'modules.errors.slotNotEditable', { slot: slot.toString(16) });
  if (found.half.combinedOnly) {
    throw localizedError(RangeError, 'modules.errors.combinedOnly', { gesture: found.gesture.label, half: found.half.label, slot: slot.toString(16) });
  }
}

/** Combinable, unlocked axis `gestureKey` of the config (throws otherwise). */
function combinableGesture(reference, configIndex, gestureKey) {
  const gesture = gestureGroups(typeOf(reference, configIndex))
    .flatMap((g) => g.gestures)
    .find((g) => g.key === gestureKey);
  if (!gesture || !gesture.combinable || gesture.readonly) {
    throw localizedError(RangeError, 'modules.errors.combinedNotOffered', { gesture: String(gestureKey) });
  }
  return gesture;
}

/**
 * Writes a combined value (catalogue key) or `COMBINED_NONE` to both slots of
 * a combinable axis (low byte of the NayaCore code = 1st action), in
 * NayaFlow's direction, or with both actions swapped (`inverted`, what
 * NayaFlow's `module_bindings.invert` writes: EXPERIMENTAL, never seen
 * written). A half already at the right value is not re-encoded (the plan
 * adds it if the value must be sent whole).
 */
export function applyCombinedValue(reference, target, configIndex, gestureKey, valueKey, { inverted = false } = {}) {
  const gesture = combinableGesture(reference, configIndex, gestureKey);
  if (valueKey !== COMBINED_NONE && !Object.hasOwn(COMBINED_VALUES, valueKey ?? '')) {
    throw localizedError(RangeError, 'modules.errors.combinedUnknown', { gesture: gesture.label, value: String(valueKey) });
  }
  const { first, second } = valueKey === COMBINED_NONE ? { first: encodeNone(), second: encodeNone() } : combinedActions(valueKey, Boolean(inverted));
  const same = (slot, bytes) => toHex(actionOf(recordOf(target, configIndex, slot))) === toHex(bytes);
  let next = target;
  if (!same(gesture.first, first)) next = setModuleGesture(next, configIndex, gesture.first, first);
  if (!same(gesture.second, second)) next = setModuleGesture(next, configIndex, gesture.second, second);
  return next;
}

/**
 * « Invert direction » switch of a combinable axis: rewrites its current
 * combined value (read from the target, either direction) with both actions
 * swapped (`inverted` true) or in NayaFlow's direction (false). Nothing
 * changes if it is already in that direction. Throws if the axis holds no
 * catalogue value ("no action" or separate halves: nothing to invert).
 */
export function setCombinedInverted(reference, target, configIndex, gestureKey, inverted) {
  const gesture = combinableGesture(reference, configIndex, gestureKey);
  const a = recordOf(target, configIndex, gesture.first);
  const b = recordOf(target, configIndex, gesture.second);
  const current = a && b ? combinedValueOf(actionOf(a), actionOf(b)) : null;
  if (!current) throw localizedError(RangeError, 'modules.errors.invertWithoutValue', { gesture: gesture.label });
  return applyCombinedValue(reference, target, configIndex, gestureKey, current.key, { inverted });
}

/**
 * The gesture (from `gestureModel`) holds an experimental combined value: an
 * inverted one (never seen written), or any value on an `experimentalCombined`
 * axis (Tune dial: no combined value ever captured there).
 */
export function isExperimentalCombined(gesture) {
  return Boolean(gesture?.combined && (gesture.combined.inverted || gesture.experimentalCombined));
}

/**
 * « Both directions » badge of a gesture (from `gestureModel`): `{ text, warn }`
 * (`warn`: experimental, warn style rather than the green « ok »), or null
 * without a combined value.
 */
export function combinedBadge(gesture, debug) {
  const c = gesture?.combined;
  if (!c) return null;
  const variant = c.inverted ? 'Inverted' : gesture.experimentalCombined ? 'Experimental' : '';
  return { text: t(`gestures.combined.badge${debug ? 'Debug' : 'Plain'}${variant}`, { value: c.label }), warn: isExperimentalCombined(gesture) };
}

/** Opens the form of a gesture slot; `initial` keeps the opening state. */
export function openGestureEditor(target, configIndex, slot) {
  const ed = gestureEditorState(target, configIndex, slot);
  if (!ed) return null;
  return { config: configIndex, slot, ed, initial: { ...ed, mods: [...ed.mods] }, query: '', error: null, notice: null };
}

/**
 * Applies a form opened by `openGestureEditor`. `changed` false: the form
 * changed nothing (same action, or opening state), nothing is written.
 */
export function applyGestureEditor(reference, target, edit) {
  const next = applyGestureEdit(reference, target, edit.config, edit.slot, edit.ed, { initial: edit.initial });
  return { target: next, changed: next !== target };
}

/**
 * Clears a gesture (`07 00`); nothing changes if it already has no action. On
 * a combinable axis whose other half holds a movement, scroll or LED action
 * (part of a combined value), that half is cleared too: both directions end
 * up with "no action" (the same bytes as the « No action » combined value),
 * never a lone half the plan would refuse.
 */
export function clearGesture(reference, target, configIndex, slot) {
  const rec = recordOf(target, configIndex, slot);
  const partner = pairOnlyPartnerOf(reference, target, configIndex, slot);
  if (rec && isNoneAction(actionOf(rec)) && partner === null) return target;
  checkSeparatelyEditable(reference, configIndex, slot);
  const next = rec && isNoneAction(actionOf(rec)) ? target : setModuleGesture(target, configIndex, slot, encodeNone());
  return clearPairOnlyPartner(reference, target, next, configIndex, slot);
}

/**
 * Applies a UI value (encoded from the type read in the reference, then
 * validated by `setModuleSetting`).
 */
export function applySetting(reference, target, configIndex, index, value) {
  const typeByte = typeOf(reference, configIndex);
  return setModuleSetting(target, configIndex, index, encodeSetting(typeByte, index, value));
}

/**
 * Whether « Restore » on half `slot` of gesture `g` must put back both halves
 * of its combinable axis: the other half is modified too, and either the
 * target holds a combined value (either direction: restoring one half would
 * leave the same direction twice or a mix), or restoring this half alone
 * would leave a pair the plan refuses (`combinedPairProblems`, same slots as
 * the plan checks).
 */
function restoresWholeAxis({ typeByte, reference, configIndex, records, changed, g, slot }) {
  if (g.kind !== 'axis' || !g.combinable || g.readonly) return false;
  const other = slot === g.first ? g.second : slot === g.second ? g.first : null;
  if (other === null || !changed.has(other)) return false;
  const a = records.find((r) => r.index === g.first);
  const b = records.find((r) => r.index === g.second);
  if (a && b && combinedValueOf(actionOf(a), actionOf(b))) return true;
  const refRec = recordOf(reference, configIndex, slot);
  const single = refRec ? records.map((r) => (r.index === slot ? refRec : r)) : records;
  const set = new Set([other]);
  for (const s of combinedPartnerSlots(typeByte, single, set)) set.add(s);
  return combinedPairProblems(typeByte, single, set).length > 0;
}

/**
 * Slots « Restore » puts back for gesture half `slot`: both halves of the axis
 * when restoring one alone would leave a refused or half-swapped pair (see
 * `restoreBoth` in `gestureModel`), else `[slot]` (also for a setting).
 */
export function gestureRestoreSlots(reference, target, configIndex, slot) {
  for (const group of gestureModel({ reference, target, configIndex }).groups) {
    for (const gesture of group.gestures) {
      const half = gesture.halves.find((x) => x.slot === slot);
      if (half) return half.restoreBoth ? gesture.halves.map((x) => x.slot) : [slot];
    }
  }
  return [slot];
}

/** « Restore » of a gesture half: the read records of `gestureRestoreSlots` (whole axis when needed). */
export function restoreGesture(reference, target, configIndex, slot) {
  let next = target;
  for (const s of gestureRestoreSlots(reference, target, configIndex, slot)) next = resetRecord(reference, next, configIndex, s);
  return next;
}

/** Restores the record read from the keyboard, setting or gesture (no check: it is the read). */
export function resetRecord(reference, target, configIndex, index) {
  const refRec = recordOf(reference, configIndex, index);
  if (!refRec) throw localizedError(RangeError, 'modules.errors.recordNotRead', { config: configIndex, index: index.toString(16) });
  const next = target.clone();
  const c = next.moduleConfig(configIndex);
  if (!c) throw localizedError(RangeError, 'modules.errors.configMissing', { config: configIndex });
  c.records = c.records.map((r) => (r.index === index ? refRec : r));
  return next;
}

