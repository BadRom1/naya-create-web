/**
 * @module ui/theme-picker
 *
 * Sélecteur de thème du pied de page : groupe de trois boutons-icônes
 * (Système, Clair, Sombre), en `role="radiogroup"` / `role="radio"`, avec
 * tabulation itinérante (un seul arrêt de tabulation : le choix actif) et
 * flèches qui choisissent le thème voisin, comme un groupe de boutons radio.
 *
 * Icônes dessinées pour le projet dans le style de `action-icons.js` : grille
 * 24×24, trait `currentColor` de 1,75, bouts et angles arrondis ; construites
 * avec `iconRootAttrs` / `iconSvg` de `icons.js`.
 *
 * - `THEME_OPTIONS` : `{ value, label, title, icon }` dans l'ordre d'affichage ;
 * - `themeIconSpec(name) → { attrs, shapes } | null` (pur, testable) ;
 * - `themePickerView(choice, onChoose) → HTMLButtonElement[]` ;
 * - `syncThemePicker(group, choice)` : met à jour `aria-checked` et `tabindex` ;
 * - `nextThemeChoice(current, key) → choix | null` : flèches, Début, Fin.
 */

import { h } from './dom.js';
import { iconRootAttrs, iconSvg } from './icons.js';
import { THEME_CHOICES } from './format.js';
import { t } from '../i18n/index.js';

const STROKE = Object.freeze({
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.75',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
});

const p = (d) => ['path', { d }];
const rect = (x, y, width, height, rx) => ['rect', { x, y, width, height, rx }];
const circle = (cx, cy, r) => ['circle', { cx, cy, r }];

/** Écran (système), soleil (clair), croissant de lune (sombre). */
export const THEME_ICON_SHAPES = Object.freeze({
  system: [rect(3, 4, 18, 12.5, 2), p('M8.5 20.5h7M12 16.5v4')],
  light: [
    circle(12, 12, 3.75),
    p('M12 2.75v2.1M12 19.15v2.1M2.75 12h2.1M19.15 12h2.1M5.46 5.46l1.48 1.48M17.06 17.06l1.48 1.48M5.46 18.54l1.48-1.48M17.06 6.94l1.48-1.48'),
  ],
  dark: [p('M19.5 14.6A7.75 7.75 0 0 1 9.4 4.5a7.75 7.75 0 1 0 10.1 10.1Z')],
});

const themeOption = (value) =>
  Object.freeze({
    value,
    get label() {
      return t(`theme.${value}.label`);
    },
    get title() {
      return t(`theme.${value}.title`);
    },
    icon: value,
  });

export const THEME_OPTIONS = Object.freeze([themeOption('system'), themeOption('light'), themeOption('dark')]);

export function themeIconSpec(name) {
  const shapes = Object.hasOwn(THEME_ICON_SHAPES, name) ? THEME_ICON_SHAPES[name] : null;
  if (!shapes) return null;
  return { attrs: { ...iconRootAttrs({ className: 'icon theme-icon' }), 'data-icon': name, ...STROKE }, shapes };
}

function themeIcon(name) {
  const spec = themeIconSpec(name);
  return spec ? iconSvg(spec.attrs, spec.shapes) : null;
}

/** Choix affiché : un choix inconnu revient à « system ». */
const shown = (choice) => (THEME_CHOICES.includes(choice) ? choice : 'system');

/** Boutons du groupe ; le conteneur (`role="radiogroup"`, `aria-label="Thème"`) est dans le HTML. */
export function themePickerView(choice, onChoose) {
  const active = shown(choice);
  return THEME_OPTIONS.map((o) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        class: 'theme-option',
        'aria-checked': String(o.value === active),
        'aria-label': o.label,
        title: o.title,
        tabindex: o.value === active ? '0' : '-1',
        dataset: { theme: o.value },
        onclick: () => onChoose(o.value),
      },
      themeIcon(o.icon),
    ),
  );
}

/** Met le groupe à jour sans le reconstruire (le focus reste en place). */
export function syncThemePicker(group, choice) {
  const active = shown(choice);
  for (const b of group.querySelectorAll('[role="radio"]')) {
    const on = b.dataset.theme === active;
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('tabindex', on ? '0' : '-1');
    const o = THEME_OPTIONS.find((x) => x.value === b.dataset.theme);
    if (o) {
      b.setAttribute('aria-label', o.label);
      b.setAttribute('title', o.title);
    }
  }
}

/** Choix atteint par une touche (flèches en boucle, Début, Fin), ou null si la touche ne sert pas. */
export function nextThemeChoice(current, key) {
  const values = THEME_OPTIONS.map((o) => o.value);
  const i = values.indexOf(shown(current));
  if (key === 'ArrowRight' || key === 'ArrowDown') return values[(i + 1) % values.length];
  if (key === 'ArrowLeft' || key === 'ArrowUp') return values[(i - 1 + values.length) % values.length];
  if (key === 'Home') return values[0];
  if (key === 'End') return values[values.length - 1];
  return null;
}
