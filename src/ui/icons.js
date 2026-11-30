/**
 * @module ui/icons
 *
 * Icônes de l'écran des modules, reprises de NayaFlow avec l'accord de
 * l'utilisateur : icônes des modules Touch, Track et Tune (24×24), icônes
 * Material « outlined » des réglages (speed, trending_up, trending_flat,
 * rotate_right, fitness_center, vibration ; Material Icons, Apache 2.0) et
 * icône du bouton Reset. Seuls les tracés sont repris ; la couleur suit le
 * texte (`currentColor`).
 *
 * API publique : `icon(name, { label? }) → SVGElement` (décorative, `aria-hidden`,
 * sauf si `label` est fourni) ; `iconRootAttrs` et `iconSvg`, constructeur commun
 * avec les icônes des actions (`action-icons.js`).
 *
 * Icônes au trait dessinées pour le projet (actions, boutons, effets, thème) :
 * - `STROKE` : attributs de la racine (trait `currentColor` de 1,75, bouts et
 *   angles arrondis, pas de remplissage) ; `DOT` : petit détail plein ;
 * - `path(d, extra?)`, `rect(x, y, w, h, rx, extra?)`, `circle(cx, cy, r, extra?)` :
 *   formes `[balise, attributs]` ;
 * - `strokeIconSpec(id, shapes, className) → { attrs, shapes }` : description
 *   pure du SVG (racine 24×24 décorative, `data-icon`, `STROKE`).
 */

import { svg } from './dom.js';

const PATHS = {
  touch: [
    {
      d: 'M3 12c0-4.97056 4.02944-9 9-9h6c1.6569 0 3 1.34315 3 3v6c0 4.9706-4.0294 9-9 9-4.97056 0-9-4.0294-9-9Zm15-5.25c.4142 0 .75-.33579.75-.75s-.3358-.75-.75-.75-.75.33579-.75.75.3358.75.75.75Z',
      'fill-rule': 'evenodd',
      'clip-rule': 'evenodd',
    },
  ],
  track: [
    { d: 'M12 4.5c-2.89948 0-5.25 2.35052-5.25 5.25 0 .6088.1089 1.191.29951 1.7347C7.75964 12.2198 9.70038 12.75 12 12.75c2.2996 0 4.2404-.5302 4.9505-1.2653.1906-.5437.2995-1.1259.2995-1.7347 0-2.89948-2.3505-5.25-5.25-5.25Z' },
    {
      d: 'M17.7996 8.23865c.0253.09691.0545.19221.075.29095C19.0711 9.05685 19.8 9.74519 19.8 10.5c0 1.6569-3.4922 3-7.8 3-4.30783 0-7.80002-1.3431-7.80002-3 0-.75481.7289-1.44315 1.92545-1.9704.02046-.09874.04971-.19404.07498-.29095C3.80438 8.92099 2.25 10.0149 2.25 11.25V15c0 2.0711 4.36523 3.75 9.75 3.75 5.3848 0 9.75-1.6789 9.75-3.75v-3.75c0-1.2351-1.5544-2.32901-3.9504-3.01135Z',
    },
  ],
  tune: [
    {
      d: 'M3.02339 8.28376C4.0184 7.38374 5.90169 6.664 8.25 6.28735v.06378C6.00824 6.805 4.5 7.65333 4.5 8.62495c0 .12848.02637.25481.07733.37835C5.10133 10.2738 8.22496 11.25 12 11.25c3.775 0 6.8987-.9762 7.4227-2.2467.0509-.12354.0773-.24987.0773-.37835 0-.97162-1.5082-1.81995-3.75-2.27382v-.06378c2.3483.37666 4.2316 1.09639 5.2266 1.99642.4979.45038.7734.94591.7734 1.46618v4.81245c0 .7607-.4065 1.3997-.9546 1.8947-.5482.4951-1.2994.9065-2.1638 1.2367-1.734.6622-4.0788 1.0561-6.6316 1.0561-2.55275 0-4.89757-.3939-6.63156-1.0561-.86443-.3302-1.61561-.7416-2.16383-1.2367-.54815-.495-.95461-1.134-.95461-1.8947V9.74995c0-.52027.27548-1.0158.77339-1.46619Z',
    },
  ],
  speed: [
    { d: 'M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44z' },
    { d: 'M10.59 15.41a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z' },
  ],
  trending_up: [{ d: 'M16 6l2.29 2.29-4.88 4.88-4-4L2 16.59 3.41 18l6-6 4 4 6.3-6.29L22 12V6h-6z' }],
  trending_flat: [{ d: 'M22 12l-4-4v3H3v2h15v3l4-4z' }],
  rotate_right: [
    {
      d: 'M15.55 5.55L11 1v3.07C7.06 4.56 4 7.92 4 12s3.05 7.44 7 7.93v-2.02c-2.84-.48-5-2.94-5-5.91s2.16-5.43 5-5.91V10l4.55-4.45zM19.93 11c-.17-1.39-.72-2.73-1.62-3.89l-1.42 1.42c.54.75.88 1.6 1.02 2.47h2.02zM13 17.9v2.02c1.39-.17 2.74-.71 3.9-1.61l-1.44-1.44c-.75.54-1.59.89-2.46 1.03zm3.89-2.42l1.42 1.41c.9-1.16 1.45-2.5 1.62-3.89h-2.02c-.14.87-.48 1.72-1.02 2.48z',
    },
  ],
  fitness_center: [
    {
      d: 'M20.57 14.86L22 13.43 20.57 12 17 15.57 8.43 7 12 3.43 10.57 2 9.14 3.43 7.71 2 5.57 4.14 4.14 2.71 2.71 4.14l1.43 1.43L2 7.71l1.43 1.43L2 10.57 3.43 12 7 8.43 15.57 17 12 20.57 13.43 22l1.43-1.43L16.29 22l2.14-2.14 1.43 1.43 1.43-1.43-1.43-1.43L22 16.29l-1.43-1.43z',
    },
  ],
  vibration: [
    {
      d: 'M0 15h2V9H0v6zm3 2h2V7H3v10zm19-8v6h2V9h-2zm-3 8h2V7h-2v10zM16.5 3h-9C6.67 3 6 3.67 6 4.5v15c0 .83.67 1.5 1.5 1.5h9c.83 0 1.5-.67 1.5-1.5v-15c0-.83-.67-1.5-1.5-1.5zM16 19H8V5h8v14z',
    },
  ],
  reset: [
    {
      d: 'M12 18h.17l-.384-.385a.998.998 0 0 1 1.41-1.412l2.095 2.09a1 1 0 0 1 0 1.415l-2.084 2.085a1 1 0 0 1-1.417-1.41l.38-.383H12c-2.05 0-4.09-.78-5.66-2.34-2.882-2.882-3.102-7.427-.66-10.563.338-.434.976-.431 1.365-.042.39.39.382 1.017.063 1.465a6.01 6.01 0 0 0 .642 7.73A6 6 0 0 0 12 18m5.66-11.66c2.882 2.882 3.102 7.427.66 10.562-.338.435-.976.432-1.365.042-.39-.389-.382-1.016-.063-1.464a6.01 6.01 0 0 0-.642-7.73A6 6 0 0 0 12 6h-.17l.38.38a1 1 0 0 1-1.415 1.415L8.707 5.707a1 1 0 0 1 0-1.414l2.086-2.086a1 1 0 0 1 1.417 1.41L11.83 4H12c2.05 0 4.09.78 5.66 2.34',
    },
  ],
};

/**
 * Attributs de la racine d'une icône 24×24 : décorative (`aria-hidden`), ou
 * image nommée si `label` est fourni. Partagé avec `action-icons.js`.
 */
export function iconRootAttrs({ className = 'icon', label = null } = {}) {
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' };
  return { class: className, viewBox: '0 0 24 24', width: '24', height: '24', focusable: 'false', ...a11y };
}

/** Construit le SVG d'une icône : `shapes` = `[[balise, attributs], …]`. Partagé avec `action-icons.js`. */
export function iconSvg(attrs, shapes) {
  return svg('svg', attrs, shapes.map(([tag, a]) => svg(tag, a)));
}

export const STROKE = Object.freeze({
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.75',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
});

/** Petit détail plein (point, trou de serrure, goutte). */
export const DOT = Object.freeze({ fill: 'currentColor', stroke: 'none' });

export const path = (d, extra = {}) => ['path', { d, ...extra }];
export const rect = (x, y, width, height, rx, extra = {}) => ['rect', { x, y, width, height, rx, ...extra }];
export const circle = (cx, cy, r, extra = {}) => ['circle', { cx, cy, r, ...extra }];

/** Description pure d'une icône au trait : racine 24×24 décorative, `data-icon` et `STROKE`. */
export function strokeIconSpec(id, shapes, className) {
  return { attrs: { ...iconRootAttrs({ className }), 'data-icon': id, ...STROKE }, shapes };
}

export function icon(name, { label = null, className = 'icon' } = {}) {
  const paths = Object.hasOwn(PATHS, name) ? PATHS[name] : null;
  if (!paths) return null;
  return iconSvg(iconRootAttrs({ className, label }), paths.map((p) => ['path', { fill: 'currentColor', ...p }]));
}
