/**
 * @module ui/locale-picker
 *
 * Footer locale picker: two small text buttons (EN, FR) as
 * `role="radiogroup"` / `role="radio"`, modelled on `theme-picker.js`:
 * roving tabindex (a single tab stop: the active locale), arrows, Home and
 * End. Each button's accessible name is the language in its own language
 * ("English", "Français"), with the matching `lang` attribute.
 *
 * - `localePickerView(locale, onChoose) → HTMLButtonElement[]`;
 * - `syncLocalePicker(group, locale)`: updates `aria-checked` and `tabindex`;
 * - `nextLocaleChoice(current, key) → locale | null`.
 */

import { h } from './dom.js';
import { LOCALE_NAMES, availableLocales } from '../i18n/index.js';

const shown = (locale) => (availableLocales.includes(locale) ? locale : availableLocales[0]);

/** The group's buttons; the container (`role="radiogroup"`) is in the HTML. */
export function localePickerView(locale, onChoose) {
  const active = shown(locale);
  return availableLocales.map((l) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        class: 'locale-option',
        lang: l,
        'aria-checked': String(l === active),
        'aria-label': LOCALE_NAMES[l],
        title: LOCALE_NAMES[l],
        tabindex: l === active ? '0' : '-1',
        dataset: { locale: l },
        onclick: () => onChoose(l),
      },
      l.toUpperCase(),
    ),
  );
}

/** Updates the group without rebuilding it (focus stays in place). */
export function syncLocalePicker(group, locale) {
  const active = shown(locale);
  for (const b of group.querySelectorAll('[role="radio"]')) {
    const on = b.dataset.locale === active;
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('tabindex', on ? '0' : '-1');
  }
}

/** Locale reached by a key (wrapping arrows, Home, End), or null if the key is not handled. */
export function nextLocaleChoice(current, key) {
  const values = [...availableLocales];
  const i = values.indexOf(shown(current));
  if (key === 'ArrowRight' || key === 'ArrowDown') return values[(i + 1) % values.length];
  if (key === 'ArrowLeft' || key === 'ArrowUp') return values[(i - 1 + values.length) % values.length];
  if (key === 'Home') return values[0];
  if (key === 'End') return values[values.length - 1];
  return null;
}
