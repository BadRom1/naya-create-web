/**
 * @module ui/led-editor-model
 *
 * DOM-free model of the LED color editor (« LED » tab): rows displayed per
 * map (one map per layer), applying a color and resetting to the read value.
 * Tested under Node; `led-view.js` only renders.
 *
 * Rules:
 * - a color is written `[H lo][H hi][S]` (`model/led-colors`): hue and
 *   saturation only, the keyboard ignores brightness;
 * - an LED whose displayed color is already the chosen one, or whose bytes
 *   would be the same, is never re-encoded: its bytes stay as is (open then
 *   re-apply changes nothing);
 * - if the chosen bytes are those read from the keyboard, the read record is
 *   reused as is;
 * - a light bar gets a single color for its 24 LEDs (like NayaFlow,
 *   positions 88 and 89);
 * - « Revert » copies back the records **read from the keyboard**;
 * - « Switch off » writes `00 00 96` (`LED_OFF_VALUE`, NayaFlow 1.25 "LED
 *   OFF"), with the same rules: an LED already switched off is not rewritten,
 *   the read record is reused if it was read switched off; choosing a colour
 *   on a switched-off LED lights it again.
 *
 * Public API:
 * - `ledMapModel({ reference, target, mapIndex }) → { index, keys, others, bars, modified, allOff }`:
 *   `keys` = key LEDs (0x00-0x49), `others` = LEDs 0x4A-0x57 (not keys:
 *   mapping unverified), each row `{ index, hex, off, readHex, readOff, bytes, modified }`
 *   (`off` true if the LED is switched off, `hex` is then null; `readHex` /
 *   `readOff`: same for the read value, `readHex` also null if not read);
 *   `bars` = `[{ key, label, first, last, position, indices, hex, off, mixed, modified }]`
 *   (`hex` = colour of the first LED, null if it is switched off or no LED;
 *   `off` true if all its LEDs are switched off; `mixed` true if the LEDs are not all the same); `modified` true if
 *   at least one record of the map differs from the read; `allOff` true if
 *   every LED of the map is switched off.
 * - `applyLedColor(reference, target, mapIndex, leds, '#rrggbb') → Profile`:
 *   target unchanged (same object) if nothing changes; throws `RangeError`.
 * - `applyLedOff(reference, target, mapIndex, leds) → Profile`: switches the
 *   LEDs off (`00 00 96`); same rules and return as `applyLedColor`.
 * - `resetLeds(reference, target, mapIndex, leds) → Profile`: same.
 * - `allLedIndices(profile, mapIndex) → number[]`: indices of all LEDs present
 *   in the map (0x00-0x87: keys, non-key LEDs and both bars), ascending;
 *   throws `RangeError` if the map does not exist. For « Whole keyboard »:
 *   `applyLedColor` / `resetLeds` on this list.
 * - `applyLedColorToAllMaps(reference, target, '#rrggbb') → Profile`:
 *   `applyLedColor` on every LED of every target map (same rules); a map
 *   missing from the reference is skipped; target unchanged (same object) if
 *   nothing changes.
 * - `applyLedOffToAllMaps(reference, target) → Profile`: `applyLedOff` on
 *   every LED of every target map, same rules.
 * - `layerEffectModel({ reference, target, layer }) → { layer, value, label,
 *   known, readValue, readLabel, modified, options } | null`: LED effect of the
 *   layer (layer list entry); `null` if the layer is not in the list. `label`
 *   is an "unknown (n)" text for a value outside 0..3;
 *   `options` = `LAYER_EFFECTS` (`{ value, name, help }`).
 * - `applyLayerEffect(reference, target, layer, effect) → Profile`: target
 *   unchanged (same object) if the effect is already that one; the read entry
 *   is reused as is if the chosen effect is the read one; throws `RangeError`.
 * - `resetLayerEffect(reference, target, layer) → Profile`: copies back the
 *   entry **read from the keyboard** (even an unknown value); same.
 */

import { localizedError } from '../i18n/index.js';
import { bytesEqual, toHex } from '../protocol/bytes.js';
import { layerListEntry as layerEntry, replaceLayerListEntry, setLayerEffect, setLedValues } from '../model/profile.js';
import { LAYER_EFFECTS, layerEffectName } from '../model/layer-effects.js';
import { KEY_LAST } from '../protocol/records.js';
import { LED_BARS, LED_KEY_LAST, LED_LAST, LED_OFF_VALUE, encodeLedColor, isLedOff, ledValueToHex, normalizeHexColor } from '../model/led-colors.js';

function recordsOf(profile, mapIndex) {
  const m = profile?.ledMap(mapIndex);
  if (!m) throw localizedError(RangeError, 'led.errors.mapMissing', { map: mapIndex });
  return new Map(m.records.map((r) => [r.index, r]));
}

export function ledMapModel({ reference, target, mapIndex }) {
  const tgt = recordsOf(target, mapIndex);
  const ref = recordsOf(reference, mapIndex);
  const row = (r) => ({
    index: r.index,
    hex: ledValueToHex(r.value),
    off: isLedOff(r.value),
    readHex: ref.has(r.index) ? ledValueToHex(ref.get(r.index).value) : null,
    readOff: ref.has(r.index) && isLedOff(ref.get(r.index).value),
    bytes: toHex(r.value),
    modified: !ref.has(r.index) || !bytesEqual(ref.get(r.index).raw, r.raw),
  });
  const all = [...tgt.values()].sort((a, b) => a.index - b.index);
  const bars = LED_BARS.map((b) => {
    const recs = b.indices.map((i) => tgt.get(i)).filter(Boolean);
    const values = new Set(recs.map((r) => toHex(r.value)));
    return {
      key: b.key,
      label: b.label,
      first: b.first,
      last: b.last,
      position: b.position,
      indices: recs.map((r) => r.index),
      hex: recs.length ? ledValueToHex(recs[0].value) : null,
      off: recs.length > 0 && recs.every((r) => isLedOff(r.value)),
      mixed: values.size > 1,
      modified: recs.some((r) => row(r).modified),
    };
  });
  return {
    index: mapIndex,
    modified: all.some((r) => row(r).modified),
    allOff: all.length > 0 && all.every((r) => isLedOff(r.value)),
    keys: all.filter((r) => r.index <= KEY_LAST).map(row),
    others: all.filter((r) => r.index > KEY_LAST && r.index <= LED_KEY_LAST).map(row),
    bars,
  };
}

export function applyLedColor(reference, target, mapIndex, leds, hex) {
  const color = normalizeHexColor(hex);
  return applyLedValue(reference, target, mapIndex, leds, encodeLedColor(color), (cur) => ledValueToHex(cur) === color);
}

export function applyLedOff(reference, target, mapIndex, leds) {
  return applyLedValue(reference, target, mapIndex, leds, Uint8Array.from(LED_OFF_VALUE), () => false);
}

/**
 * Writes `value` on `leds`: skipped if the LED already holds these bytes (or
 * `alreadyThere(current value)`), read record reused if it holds `value`.
 */
function applyLedValue(reference, target, mapIndex, leds, value, alreadyThere) {
  const tgt = recordsOf(target, mapIndex);
  const ref = recordsOf(reference, mapIndex);
  const toWrite = [];
  const toRestore = [];
  for (const i of leds) {
    const cur = tgt.get(i);
    if (!cur) throw localizedError(RangeError, 'led.errors.ledMissing', { map: mapIndex, led: i.toString(16) });
    if (bytesEqual(cur.value, value) || alreadyThere(cur.value)) continue;
    const read = ref.get(i);
    if (read && bytesEqual(read.value, value)) toRestore.push(i);
    else toWrite.push(i);
  }
  let next = target;
  if (toWrite.length) next = setLedValues(next, mapIndex, toWrite, value);
  if (toRestore.length) next = resetLeds(reference, next, mapIndex, toRestore);
  return next;
}

export function resetLeds(reference, target, mapIndex, leds) {
  const ref = recordsOf(reference, mapIndex);
  const tgt = recordsOf(target, mapIndex);
  const wanted = new Set();
  for (const i of leds) {
    if (!ref.has(i)) throw localizedError(RangeError, 'led.errors.ledNotRead', { map: mapIndex, led: i.toString(16) });
    if (!tgt.has(i)) throw localizedError(RangeError, 'led.errors.ledMissing', { map: mapIndex, led: i.toString(16) });
    if (!bytesEqual(ref.get(i).raw, tgt.get(i).raw)) wanted.add(i);
  }
  if (!wanted.size) return target;
  const next = target.clone();
  const m = next.ledMap(mapIndex);
  m.records = m.records.map((r) => (wanted.has(r.index) ? ref.get(r.index) : r));
  return next;
}

export function allLedIndices(profile, mapIndex) {
  return [...recordsOf(profile, mapIndex).keys()].filter((i) => i <= LED_LAST).sort((a, b) => a - b);
}

export function applyLedColorToAllMaps(reference, target, hex) {
  return forAllMaps(reference, target, (next, index) => applyLedColor(reference, next, index, allLedIndices(next, index), hex));
}

export function applyLedOffToAllMaps(reference, target) {
  return forAllMaps(reference, target, (next, index) => applyLedOff(reference, next, index, allLedIndices(next, index)));
}

function forAllMaps(reference, target, apply) {
  let next = target;
  for (const { index } of target.ledMaps) {
    if (!reference?.ledMap(index)) continue; // no read: nothing to compare, map left as is
    next = apply(next, index);
  }
  return next;
}

export function layerEffectModel({ reference, target, layer }) {
  const cur = layerEntry(target, layer);
  if (!cur) return null;
  const read = layerEntry(reference, layer);
  const known = LAYER_EFFECTS.some((e) => e.value === cur.effect);
  return {
    layer,
    value: cur.effect,
    label: layerEffectName(cur.effect),
    known,
    readValue: read ? read.effect : null,
    readLabel: read ? layerEffectName(read.effect) : null,
    modified: !read || !bytesEqual(read.raw, cur.raw),
    options: LAYER_EFFECTS,
  };
}

export function applyLayerEffect(reference, target, layer, effect) {
  const cur = layerEntry(target, layer);
  if (!cur) throw localizedError(RangeError, 'led.errors.layerMissing', { layer });
  if (cur.effect === effect) return target;
  const read = layerEntry(reference, layer);
  if (read && read.effect === effect) return resetLayerEffect(reference, target, layer);
  return setLayerEffect(target, layer, effect);
}

export function resetLayerEffect(reference, target, layer) {
  const read = layerEntry(reference, layer);
  if (!read) throw localizedError(RangeError, 'led.errors.layerNotRead', { layer });
  const cur = layerEntry(target, layer);
  if (!cur) throw localizedError(RangeError, 'led.errors.layerMissing', { layer });
  if (bytesEqual(read.raw, cur.raw)) return target;
  return replaceLayerListEntry(target, layer, read.raw);
}
