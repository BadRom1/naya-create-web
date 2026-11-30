/**
 * @module model/layer-effects
 *
 * Effet LED de chaque couche : troisième octet d'une entrée de la liste des
 * couches (READ / WRITE LAYER LIST, `[index][order_id][effet][len][nom × len]`).
 * Valeurs confirmées au clavier (essai NayaFlow du 30/11/2026) : 0 Solid,
 * 1 Breathe, 2 Spectrum, 3 Swirl ; toute autre valeur est indéfinie et n'est
 * jamais écrite.
 *
 * Attention : ce n'est PAS l'ordre des effets de l'action LED_EFFECT_SELECT
 * (`RGB_EFFECTS` de `protocol/records`, où 2 = SWIRL et 3 = SPEC). Les deux
 * tables restent séparées.
 *
 * La vitesse et la luminosité ne sont pas des réglages de couche : elles se
 * règlent depuis le clavier, par les actions LED (rgb_ug).
 *
 * API publique :
 * - `LAYER_EFFECTS` : `[{ value, name, help }]`, dans l'ordre des valeurs.
 * - `LAYER_EFFECT_MAX` (3).
 * - `layerEffectName(value) → string` : nom de l'effet, ou « inconnu (n) ».
 * - `layerEffectProblems(value) → string[]` : vide si `value` est un effet défini (entier 0..3).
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

/** Nom de l'effet, ou message différé « inconnu (n) » (paramètre d'un autre message). */
export function layerEffectNameMsg(value) {
  return LAYER_EFFECTS.find((e) => e.value === value)?.name ?? msg('model.layerEffects.unknown', { value: String(value) });
}

export function layerEffectProblems(value) {
  if (!Number.isInteger(value) || value < 0 || value > LAYER_EFFECT_MAX) {
    return [msg('model.layerEffects.undefined', { value: String(value) })];
  }
  return [];
}
