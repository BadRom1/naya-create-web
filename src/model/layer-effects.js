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

export const LAYER_EFFECTS = Object.freeze([
  Object.freeze({ value: 0, name: 'Solid', help: 'couleurs fixes, celles de la carte LED de la couche' }),
  Object.freeze({ value: 1, name: 'Breathe', help: 'la luminosité monte et descend' }),
  Object.freeze({ value: 2, name: 'Spectrum', help: 'tout le clavier change de couleur ensemble' }),
  Object.freeze({ value: 3, name: 'Swirl', help: 'arc-en-ciel qui défile' }),
]);

export const LAYER_EFFECT_MAX = LAYER_EFFECTS.length - 1;

export function layerEffectName(value) {
  return LAYER_EFFECTS.find((e) => e.value === value)?.name ?? `inconnu (${value})`;
}

export function layerEffectProblems(value) {
  if (!Number.isInteger(value) || value < 0 || value > LAYER_EFFECT_MAX) {
    return [`effet ${value} non défini (0 Solid, 1 Breathe, 2 Spectrum, 3 Swirl)`];
  }
  return [];
}
