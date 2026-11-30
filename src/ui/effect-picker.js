/**
 * @module ui/effect-picker
 *
 * Effet LED de la couche (onglet LED) : groupe de quatre boutons-radio
 * graphiques (Solid, Breathe, Spectrum, Swirl), une grande icône et le nom
 * dessous, la description courte en infobulle et en description accessible.
 *
 * Accessibilité, comme `theme-picker.js` : `role="radiogroup"` / `role="radio"`,
 * `aria-checked`, tabulation itinérante (un seul arrêt : l'effet choisi, ou le
 * premier si l'effet lu est inconnu) ; flèches, Début et Fin choisissent
 * l'effet voisin. Alt, Ctrl ou Meta enfoncée : touche laissée au navigateur
 * (Alt+← = page précédente). L'effet actif a une bordure épaisse et une
 * coche, pas seulement une couleur.
 *
 * Lecture seule : radios `aria-disabled="true"`, toujours atteignables au
 * clavier (tabulation itinérante gardée, le focus n'est pas perdu) ; le clic
 * et les flèches ne font rien.
 *
 * Valeur lue hors 0..3 : aucun radio n'est coché et un message « inconnu (n) »
 * décrit le groupe ; elle n'est jamais proposée à l'écriture. Les flèches
 * partent alors du radio qui a le focus.
 *
 * Le choix passe d'abord par `onChoose(valeur)` ; le focus ne va au nouveau
 * radio que si `onChoose` renvoie `true` (effet accepté et appliqué).
 *
 * Icônes : `EFFECT_ICONS` et tracés de `button-icons.js` (en `currentColor`).
 *
 * - `nextEffectValue(current, key, values?) → valeur | null` ;
 * - `effectPickerView({ effect, editable, debug, onChoose })` : `effect` =
 *   `layerEffectModel(…)` de `led-editor-model.js`. Identifiants stables :
 *   `led-effect` (groupe), `led-effect-N` (radios), `led-effect-unknown`.
 */

import { t } from '../i18n/index.js';
import { h, hasCommandModifier } from './dom.js';
import { EFFECT_ICONS, buttonIcon } from './button-icons.js';

/**
 * Effet atteint par une touche (flèches en boucle, Début, Fin), ou null si la
 * touche ne sert pas. Effet courant inconnu : → et ↓ vont au premier, ← et ↑ au dernier.
 */
export function nextEffectValue(current, key, values = [0, 1, 2, 3]) {
  const i = values.indexOf(current);
  const n = values.length;
  if (key === 'ArrowRight' || key === 'ArrowDown') return values[i < 0 ? 0 : (i + 1) % n];
  if (key === 'ArrowLeft' || key === 'ArrowUp') return values[i < 0 ? n - 1 : (i - 1 + n) % n];
  if (key === 'Home') return values[0];
  if (key === 'End') return values[n - 1];
  return null;
}

/** Valeur du radio qui porte l'évènement (focus), ou null. */
function focusedEffect(e) {
  const radio = e.target?.closest?.('[role="radio"]');
  const v = radio ? Number(radio.dataset.effect) : NaN;
  return Number.isInteger(v) ? v : null;
}

export function effectPickerView({ effect, editable, debug = false, onChoose }) {
  const values = effect.options.map((o) => o.value);
  const checked = effect.known ? effect.value : null;
  const tabStop = checked ?? values[0];
  /** Applique l'effet ; le focus ne suit que s'il est accepté. */
  const choose = (value, { moveFocus }) => {
    if (!editable) return;
    const accepted = onChoose(value) === true;
    if (accepted && moveFocus) document.getElementById(`led-effect-${value}`)?.focus();
  };
  const onKeydown = (e) => {
    if (hasCommandModifier(e)) return;
    const next = nextEffectValue(checked ?? focusedEffect(e), e.key, values);
    if (next === null) return;
    e.preventDefault();
    choose(next, { moveFocus: true });
  };
  return [
    h(
      'div',
      {
        id: 'led-effect',
        class: 'effect-picker',
        role: 'radiogroup',
        'aria-labelledby': 'led-effect-title',
        'aria-describedby': effect.known ? null : 'led-effect-unknown',
        onkeydown: onKeydown,
      },
      effect.options.map((o) => {
        const on = o.value === checked;
        return h(
          'button',
          {
            type: 'button',
            role: 'radio',
            id: `led-effect-${o.value}`,
            class: 'effect-option',
            'aria-checked': String(on),
            'aria-disabled': editable ? null : 'true',
            'aria-describedby': `led-effect-${o.value}-desc`,
            tabindex: o.value === tabStop ? '0' : '-1',
            title: debug ? t('led.effect.optionTitleDebug', { name: o.name, value: o.value, help: o.help }) : o.help,
            dataset: { effect: String(o.value) },
            onclick: () => choose(o.value, { moveFocus: false }),
          },
          buttonIcon(EFFECT_ICONS[o.value], { className: 'icon effect-icon' }),
          h('span', { class: 'effect-name' }, o.name),
          h('span', { class: 'effect-check', 'aria-hidden': 'true' }, buttonIcon('apply')),
        );
      }),
    ),
    // Descriptions des radios (lues par les lecteurs d'écran, montrées en infobulle).
    h(
      'div',
      { class: 'visually-hidden' },
      effect.options.map((o) => h('span', { id: `led-effect-${o.value}-desc` }, o.help)),
    ),
    effect.known ? null : h('p', { class: 'notice', id: 'led-effect-unknown' }, t('led.effect.unknown', { value: effect.label })),
  ];
}
