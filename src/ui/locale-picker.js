/**
 * @module ui/locale-picker
 *
 * Sélecteur de langue du pied de page : deux petits boutons texte (EN, FR) en
 * `role="radiogroup"` / `role="radio"`, sur le modèle de `theme-picker.js` :
 * tabulation itinérante (un seul arrêt : la langue active), flèches, Début et
 * Fin. Le nom accessible de chaque bouton est la langue dans sa propre langue
 * (« English », « Français »), avec l'attribut `lang` correspondant.
 *
 * - `localePickerView(locale, onChoose) → HTMLButtonElement[]` ;
 * - `syncLocalePicker(group, locale)` : met à jour `aria-checked` et `tabindex` ;
 * - `nextLocaleChoice(current, key) → langue | null`.
 */

import { h } from './dom.js';
import { LOCALE_NAMES, availableLocales } from '../i18n/index.js';

const shown = (locale) => (availableLocales.includes(locale) ? locale : availableLocales[0]);

/** Boutons du groupe ; le conteneur (`role="radiogroup"`) est dans le HTML. */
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

/** Met le groupe à jour sans le reconstruire (le focus reste en place). */
export function syncLocalePicker(group, locale) {
  const active = shown(locale);
  for (const b of group.querySelectorAll('[role="radio"]')) {
    const on = b.dataset.locale === active;
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('tabindex', on ? '0' : '-1');
  }
}

/** Langue atteinte par une touche (flèches en boucle, Début, Fin), ou null si la touche ne sert pas. */
export function nextLocaleChoice(current, key) {
  const values = [...availableLocales];
  const i = values.indexOf(shown(current));
  if (key === 'ArrowRight' || key === 'ArrowDown') return values[(i + 1) % values.length];
  if (key === 'ArrowLeft' || key === 'ArrowUp') return values[(i - 1 + values.length) % values.length];
  if (key === 'Home') return values[0];
  if (key === 'End') return values[values.length - 1];
  return null;
}
