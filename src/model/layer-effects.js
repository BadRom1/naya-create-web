/**
 * @module model/layer-effects
 *
 * Per-layer LED effect: third byte of a layer list entry (READ / WRITE LAYER
 * LIST, `[index][order_id][effect][len][name × len]`). Values confirmed on the
 * keyboard (NayaFlow test of 30/11/2026): 0 Solid, 1 Breathe, 2 Spectrum,
 * 3 Swirl; any other value is undefined and never written.
 *
 * Caution: this is NOT the effect order of the LED_EFFECT_SELECT action
 * (`RGB_EFFECTS` in `protocol/records`, where 2 = SWIRL and 3 = SPEC). The two
 * tables stay separate.
 *
 * Speed and brightness are not layer settings: they are adjusted from the
 * keyboard, through LED actions (rgb_ug).
 *
 * Public API:
 * - `LAYER_EFFECTS`: `[{ value, name, help }]`, in value order.
 * - `LAYER_EFFECT_MAX` (3).
 * - `layerEffectName(value) → string`: effect name, or the
 *   `model.layerEffects.unknown` text for an undefined value.
 * - `layerEffectProblems(value) → msg[]` (deferred i18n messages): empty if `value` is a defined effect (integer 0..3).
 */

import { msg, t } from '../i18n/index.js';

const effect = (value, name, helpKey) =>
  Object.freeze({
    value,
    name,
    get help() {
      return t(helpKey);
    },
  });

export const LAYER_EFFECTS = Object.freeze([
  effect(0, 'Solid', 'model.layerEffects.help.solid'),
  effect(1, 'Breathe', 'model.layerEffects.help.breathe'),
  effect(2, 'Spectrum', 'model.layerEffects.help.spectrum'),
  effect(3, 'Swirl', 'model.layerEffects.help.swirl'),
]);

export const LAYER_EFFECT_MAX = LAYER_EFFECTS.length - 1;

export function layerEffectName(value) {
  return String(layerEffectNameMsg(value));
}

/** Effect name, or a deferred `model.layerEffects.unknown` message (usable as a parameter of another message). */
export function layerEffectNameMsg(value) {
  return LAYER_EFFECTS.find((e) => e.value === value)?.name ?? msg('model.layerEffects.unknown', { value: String(value) });
}

export function layerEffectProblems(value) {
  if (!Number.isInteger(value) || value < 0 || value > LAYER_EFFECT_MAX) {
    return [msg('model.layerEffects.undefined', { value: String(value) })];
  }
  return [];
}
