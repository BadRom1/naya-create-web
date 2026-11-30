/**
 * @module ui/effect-picker
 *
 * Layer LED effect (LED tab): a group of four graphical radio buttons
 * (Solid, Breathe, Spectrum, Swirl), a large icon with the name below, the
 * short description as tooltip and accessible description.
 *
 * Accessibility, as in `theme-picker.js`: `role="radiogroup"` / `role="radio"`,
 * `aria-checked`, roving tabindex (a single tab stop: the chosen effect, or
 * the first one if the read effect is unknown); arrows, Home and End pick the
 * neighbouring effect. With Alt, Ctrl or Meta held the key is left to the
 * browser (Alt+← = previous page). The active effect has a thick border and
 * a check mark, not just a colour.
 *
 * Read-only: radios are `aria-disabled="true"` but still keyboard-reachable
 * (roving tabindex kept, focus is not lost); click and arrows do nothing.
 *
 * Read value outside 0..3: no radio is checked and an "unknown (n)" message
 * describes the group; that value is never offered for writing. Arrows then
 * start from the focused radio.
 *
 * The choice goes through `onChoose(value)` first; focus moves to the new
 * radio only if `onChoose` returns `true` (effect accepted and applied).
 *
 * Icons: `EFFECT_ICONS` and paths from `button-icons.js` (`currentColor`).
 *
 * - `nextEffectValue(current, key, values?) → value | null`;
 * - `effectPickerView({ effect, editable, debug, onChoose })`: `effect` =
 *   `layerEffectModel(…)` from `led-editor-model.js`. Stable ids:
 *   `led-effect` (group), `led-effect-N` (radios), `led-effect-unknown`.
 */

import { t } from '../i18n/index.js';
import { h, hasCommandModifier } from './dom.js';
import { EFFECT_ICONS, buttonIcon } from './button-icons.js';

/**
 * Effect reached by a key (wrapping arrows, Home, End), or null if the key is
 * not handled. Unknown current effect: → and ↓ go to the first, ← and ↑ to the last.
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

/** Value of the radio the event targets (focus), or null. */
function focusedEffect(e) {
  const radio = e.target?.closest?.('[role="radio"]');
  const v = radio ? Number(radio.dataset.effect) : NaN;
  return Number.isInteger(v) ? v : null;
}

export function effectPickerView({ effect, editable, debug = false, onChoose }) {
  const values = effect.options.map((o) => o.value);
  const checked = effect.known ? effect.value : null;
  const tabStop = checked ?? values[0];
  /** Focus follows only if the effect is accepted. */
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
    // Radio descriptions (read by screen readers, also shown as tooltips).
    h(
      'div',
      { class: 'visually-hidden' },
      effect.options.map((o) => h('span', { id: `led-effect-${o.value}-desc` }, o.help)),
    ),
    effect.known ? null : h('p', { class: 'notice', id: 'led-effect-unknown' }, t('led.effect.unknown', { value: effect.label })),
  ];
}
