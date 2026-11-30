/**
 * @module ui/action-icons
 *
 * Icônes des actions (bibliothèque, panneau de la touche, plateau Keymap et
 * plateau LED), **dessinées pour ce projet** (GPL-3.0-or-later) : aucun tracé
 * n'est repris d'une bibliothèque d'icônes ni de NayaFlow. Les icônes des
 * modules et des réglages, elles, sont dans `icons.js`.
 *
 * Style commun : grille 24×24, trait `currentColor` de 1,75, bouts et angles
 * arrondis, pas de remplissage (sauf un petit détail plein, en `currentColor`).
 * Aucune couleur n'est écrite ici : l'icône prend la couleur du texte, ce qui
 * la rend compatible avec un futur thème clair.
 *
 * Les icônes sont décoratives (`aria-hidden="true"`, `focusable="false"`) : le
 * nom accessible reste le texte (libellé, `aria-label`, infobulle).
 *
 * La correspondance action → icône dérive des identifiants (nom HID brut,
 * clé de raccourci, numéro de couche), jamais des libellés traduits.
 *
 * Mode debug : aucune icône ne remplace un texte (tuiles carrées, emplacements,
 * plateaux Keymap et LED gardent leur libellé) ; seules restent les icônes posées
 * à côté d'un texte (tuiles de raccourci, boutons du panneau).
 *
 * Info d'icône : `{ id, layer, shortcut }` ; `layer` = numéro de couche (ou
 * null), `shortcut` = raccourci de `SHORTCUTS` reconnu (ou null), dont le nom
 * va dans l'infobulle et le nom accessible (« Copier (Ctrl+C) »).
 *
 * API publique :
 * - `ACTION_ICON_SHAPES` : id → formes `[balise, attributs]` ; `ACTION_ICON_IDS`.
 * - `USAGE_ICONS` (nom HID brut → id), `SHORTCUT_ICONS` (clé de raccourci → id),
 *   `SPECIAL_ICONS` (transparente, aucune action, rétablir, vider).
 * - `usageIconId(nomHID) → id | null`.
 * - `shortcutFor(page, usage, modificateurs) → raccourci | null` : combinaison
 *   exactement égale à un raccourci (même usage, mêmes modificateurs).
 * - `tileIcon(tuile, { debug }) → info | null` : tuile de la bibliothèque.
 * - `actionIconInfo(decoded, { debug }) → info | null` : action décodée
 *   (`decodeAction`) ; touche simple, raccourci exact, couche momentanée (MO),
 *   ou appui court d'un hold-tap.
 * - `holdIconInfo(decoded, { debug }) → info | null` : appui long (couche) d'un hold-tap.
 * - `pickerSlotIcon(picker, slot, { debug }) → info | null` : emplacement du panneau.
 * - `actionIconSpec(id) → { attrs, shapes } | null` : description pure du SVG.
 * - `actionIcon(id, { className? }) → SVGElement | null`.
 * - `actionIconContent({ id, layer }) → Node` : l'icône, suivie du numéro pour une couche.
 */

import { PAGE, usageName } from '../protocol/hid.js';
import { BEHAVIOUR } from '../protocol/records.js';
import { h } from './dom.js';
import { iconRootAttrs, iconSvg } from './icons.js';
import { SHORTCUTS } from './action-picker-model.js';

const STROKE = Object.freeze({
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.75',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
});

/** Petit détail plein (point, trou de serrure). */
const DOT = Object.freeze({ fill: 'currentColor', stroke: 'none' });

const p = (d, extra = {}) => ['path', { d, ...extra }];
const rect = (x, y, width, height, rx, extra = {}) => ['rect', { x, y, width, height, rx, ...extra }];
const circle = (cx, cy, r, extra = {}) => ['circle', { cx, cy, r, ...extra }];

// Haut-parleur (volume, muet) et fenêtre d'onglets, réutilisés.
const SPEAKER = p('M4 9.5h3.2L11.5 6v12l-4.3-3.5H4Z');
const TAB_WINDOW = [rect(3, 5, 18, 14, 2), p('M3 9h18M9 5v4')];
// Soleil de la luminosité, décalé en haut à gauche pour laisser la place au + ou au −.
const SUN = { x: 9.5, y: 10 };
const SUN_CORE = circle(SUN.x, SUN.y, 3);
const SUN_DIRECTIONS = [
  [0, -1], [0.7071, -0.7071], [1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071],
];
const sunRays = (from, to) =>
  p(
    SUN_DIRECTIONS.map(([x, y]) => `M${(SUN.x + x * from).toFixed(2)} ${(SUN.y + y * from).toFixed(2)}L${(SUN.x + x * to).toFixed(2)} ${(SUN.y + y * to).toFixed(2)}`).join(''),
  );

export const ACTION_ICON_SHAPES = Object.freeze({
  // Édition
  copy: [rect(8.5, 8.5, 11.5, 11.5, 2), p('M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5')],
  paste: [p('M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2'), rect(9, 3, 6, 4, 1), p('M9 12h6M9 16h4')],
  cut: [circle(6.5, 17.5, 2.5), circle(17.5, 17.5, 2.5), p('M8.4 15.8 17 4M15.6 15.8 7 4')],
  undo: [p('M4.5 9.5h10a5 5 0 0 1 0 10H10'), p('M8.5 5.5l-4 4 4 4')],
  redo: [p('M19.5 9.5h-10a5 5 0 0 0 0 10H14'), p('M15.5 5.5l4 4-4 4')],
  'select-all': [rect(3.5, 3.5, 17, 17, 2, { 'stroke-dasharray': '2.5 3' }), rect(8, 8, 8, 8, 1)],
  save: [p('M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z'), p('M8 4v4h7V4M8 20v-6h8v6')],
  find: [circle(10.5, 10.5, 6), p('M15 15l5 5')],
  print: [p('M7 9V4h10v5'), p('M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2'), rect(7, 14, 10, 6, 1)],
  // Fenêtres, onglets, session
  'switch-window': [rect(3, 8, 13, 11, 1.5), p('M3 11h13'), p('M8 8V6.5A1.5 1.5 0 0 1 9.5 5h10A1.5 1.5 0 0 1 21 6.5v8a1.5 1.5 0 0 1-1.5 1.5H16')],
  'close-tab': [...TAB_WINDOW, p('M10 11.5l4 4M14 11.5l-4 4')],
  'new-tab': [...TAB_WINDOW, p('M12 10.5v6M9 13.5h6')],
  'reopen-tab': [...TAB_WINDOW, p('M9.5 14a2.5 2.5 0 1 0 .9-1.9'), p('M9.6 10.6v1.7h1.7')],
  'next-tab': [...TAB_WINDOW, p('M8.5 14h7M13 11.5l2.5 2.5-2.5 2.5')],
  'lock-session': [rect(5, 11, 14, 9.5, 2), p('M8 11V8a4 4 0 0 1 8 0v3'), circle(12, 15.75, 1.25, DOT)],
  desktop: [rect(3, 4, 18, 12, 1.5), p('M9 20h6M12 16v4')],
  // Médias et système
  'play-pause': [p('M4 6.5v11l7.5-5.5Z'), p('M15.5 6.5v11M19.5 6.5v11')],
  stop: [rect(6, 6, 12, 12, 1.5)],
  'next-track': [p('M5 6v12l9-6Z'), p('M18 6v12')],
  'prev-track': [p('M19 6v12l-9-6Z'), p('M6 6v12')],
  'fast-forward': [p('M3 7v10l7.5-5Z'), p('M12.5 7v10l7.5-5Z')],
  rewind: [p('M21 7v10l-7.5-5Z'), p('M11.5 7v10L4 12Z')],
  'volume-up': [SPEAKER, p('M15.5 12h5M18 9.5v5')],
  'volume-down': [SPEAKER, p('M15.5 12h5')],
  mute: [SPEAKER, p('M15.5 9.5l5 5M20.5 9.5l-5 5')],
  'brightness-up': [SUN_CORE, sunRays(5, 7.2), p('M16.5 19h5M19 16.5v5')],
  'brightness-down': [SUN_CORE, sunRays(5, 6), p('M16.5 19h5')],
  power: [p('M12 3.5v8'), p('M7.2 6.5a7.5 7.5 0 1 0 9.6 0')],
  // Navigation
  'arrow-left': [p('M19 12H5M11 6l-6 6 6 6')],
  'arrow-right': [p('M5 12h14M13 6l6 6-6 6')],
  'arrow-up': [p('M12 19V5M6 11l6-6 6 6')],
  'arrow-down': [p('M12 5v14M6 13l6 6 6-6')],
  // Début / Fin : double chevron contre une barre (« |« », « »| »), distinct de Tab (flèche simple).
  home: [p('M5 5v14'), p('M13 7l-5 5 5 5M19 7l-5 5 5 5')],
  end: [p('M19 5v14'), p('M11 7l5 5-5 5M5 7l5 5-5 5')],
  'page-up': [rect(5, 3, 14, 18, 2), p('M12 16.5v-9M8.5 11 12 7.5l3.5 3.5')],
  'page-down': [rect(5, 3, 14, 18, 2), p('M12 7.5v9M8.5 13l3.5 3.5 3.5-3.5')],
  // Touches de contrôle
  backspace: [p('M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7Z'), p('M12 9.5l5 5M17 9.5l-5 5')],
  enter: [p('M19.5 5v7a2 2 0 0 1-2 2H5'), p('M9 10l-4 4 4 4')],
  // Tab : une flèche qui bute contre une barre verticale.
  tab: [p('M3.5 12h13M12.5 8l4 4-4 4'), p('M20 6v12')],
  // Couches
  layers: [p('M12 3.5 3 8l9 4.5L21 8Z'), p('M3 12l9 4.5 9-4.5'), p('M3 16l9 4.5 9-4.5')],
  // Boutons du panneau de la touche
  transparent: [rect(3.5, 3.5, 17, 11, 2, { 'stroke-dasharray': '2.5 3' }), p('M12 7.5v12M8.5 16l3.5 3.5 3.5-3.5')],
  'no-action': [circle(12, 12, 8), p('M6.4 17.6 17.6 6.4')],
  revert: [p('M4.5 12a7.5 7.5 0 1 0 2.2-5.3'), p('M4.5 3.5v4h4')],
  clear: [p('M6.5 6.5l11 11M17.5 6.5l-11 11')],
});

export const ACTION_ICON_IDS = Object.freeze(Object.keys(ACTION_ICON_SHAPES));

/**
 * Touches (nom HID brut, page clavier ou consumer) qui se lisent mieux en
 * image. Échap, Suppr, Espace, les lettres et les modificateurs gardent leur
 * texte, plus clair qu'une icône.
 */
export const USAGE_ICONS = Object.freeze({
  LEFT: 'arrow-left',
  RIGHT: 'arrow-right',
  UP: 'arrow-up',
  DOWN: 'arrow-down',
  HOME: 'home',
  END: 'end',
  PAGE_UP: 'page-up',
  PAGE_DOWN: 'page-down',
  BACKSPACE: 'backspace',
  ENTER: 'enter',
  TAB: 'tab',
  COPY: 'copy',
  PASTE: 'paste',
  CUT: 'cut',
  UNDO: 'undo',
  FIND: 'find',
  MUTE: 'mute',
  VOLUME_UP: 'volume-up',
  VOLUME_DOWN: 'volume-down',
  POWER: 'power',
  C_POWER: 'power',
  C_PLAY_PAUSE: 'play-pause',
  C_STOP: 'stop',
  C_NEXT: 'next-track',
  C_PREV: 'prev-track',
  C_FAST_FORWARD: 'fast-forward',
  C_REWIND: 'rewind',
  C_MUTE: 'mute',
  C_VOL_UP: 'volume-up',
  C_VOL_DOWN: 'volume-down',
  C_BRIGHTNESS_UP: 'brightness-up',
  C_BRIGHTNESS_DOWN: 'brightness-down',
});

/** Raccourcis tout faits (`SHORTCUTS[].key` de `action-picker-model.js`). */
export const SHORTCUT_ICONS = Object.freeze({
  copy: 'copy',
  paste: 'paste',
  cut: 'cut',
  undo: 'undo',
  redo: 'redo',
  'select-all': 'select-all',
  save: 'save',
  find: 'find',
  'switch-window': 'switch-window',
  'close-tab': 'close-tab',
  'new-tab': 'new-tab',
  'reopen-tab': 'reopen-tab',
  'next-tab': 'next-tab',
  print: 'print',
  'lock-session': 'lock-session',
  desktop: 'desktop',
});

/** Boutons du panneau de la touche et ✕ des emplacements. */
export const SPECIAL_ICONS = Object.freeze({
  trans: 'transparent',
  none: 'no-action',
  revert: 'revert',
  clear: 'clear',
});

export const usageIconId = (name) => USAGE_ICONS[name] ?? null;

const LAYER_ICON = 'layers';
const info = (id, layer = null, shortcut = null) => (id ? { id, layer, shortcut } : null);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Raccourci de `SHORTCUTS` exactement égal à cette combinaison (page clavier, même usage, mêmes modificateurs), ou null. */
export function shortcutFor(page, usage, modifiers = []) {
  if (page !== PAGE.KEYBOARD || !modifiers.length) return null;
  return SHORTCUTS.find((s) => s.usage === usage && sameSet(s.mods, modifiers)) ?? null;
}

/** Info d'icône d'une touche (page, usage, noms de modificateurs) : touche simple, ou raccourci exact. */
function keyIcon(page, usage, modifiers = []) {
  if (!modifiers.length) return info(usageIconId(usageName(page, usage)));
  const s = shortcutFor(page, usage, modifiers);
  return s ? info(SHORTCUT_ICONS[s.key] ?? null, null, s) : null;
}

/**
 * Icône d'une tuile de la bibliothèque (`pickerCatalog`), ou null (le texte
 * reste). En mode debug, seul le raccourci (icône à côté du texte) en a une.
 */
export function tileIcon(tile, { debug = false } = {}) {
  if (tile?.type === 'shortcut') return info(SHORTCUT_ICONS[tile.key] ?? null);
  if (debug) return null;
  switch (tile?.type) {
    case 'usage':
      return info(usageIconId(tile.raw));
    case 'layer':
      return info(LAYER_ICON, tile.layer);
    default:
      return null;
  }
}

/**
 * Icône d'une action décodée, pour les plateaux : touche simple, raccourci
 * exact, couche momentanée, ou appui court d'un hold-tap ; null sinon, et
 * toujours null en mode debug (le libellé reste).
 */
export function actionIconInfo(decoded, { debug = false } = {}) {
  if (debug || !decoded?.known) return null;
  switch (decoded.type) {
    case BEHAVIOUR.KEY_PRESS:
      return keyIcon(decoded.params?.page, decoded.params?.usage, decoded.params?.modifiers ?? []);
    case BEHAVIOUR.MO:
      return info(LAYER_ICON, decoded.params?.layer ?? null);
    case BEHAVIOUR.HOLD_TAP:
      return decoded.params?.tap ? actionIconInfo(decoded.params.tap) : null;
    default:
      return null;
  }
}

/** Icône de l'appui long d'un hold-tap quand il porte une couche (MO) ; null sinon, et en mode debug. */
export function holdIconInfo(decoded, { debug = false } = {}) {
  if (debug || !decoded?.known || decoded.type !== BEHAVIOUR.HOLD_TAP) return null;
  const hold = decoded.params?.hold;
  return hold?.known && hold.type === BEHAVIOUR.MO ? info(LAYER_ICON, hold.params.layer) : null;
}

/**
 * Icône d'un emplacement du panneau (état du sélecteur, `action-picker-model.js`) :
 * mêmes règles que le plateau ; null en mode debug.
 */
export function pickerSlotIcon(picker, slot, { debug = false } = {}) {
  if (debug) return null;
  if (slot === 'hold') return picker?.hold === null || picker?.hold === undefined ? null : info(LAYER_ICON, picker.hold);
  const tap = picker?.tap;
  switch (tap?.type) {
    case 'usage':
      return keyIcon(tap.page, tap.usage, picker.mods ?? []);
    case 'layer':
      return info(LAYER_ICON, tap.layer);
    case 'trans':
      return info(SPECIAL_ICONS.trans);
    case 'none':
      return info(SPECIAL_ICONS.none);
    default:
      return null;
  }
}

/** Description pure du SVG (attributs de la racine et formes) ; null si l'id est inconnu. */
export function actionIconSpec(id, { className = 'action-icon' } = {}) {
  const shapes = Object.hasOwn(ACTION_ICON_SHAPES, id) ? ACTION_ICON_SHAPES[id] : null;
  if (!shapes) return null;
  return { attrs: { ...iconRootAttrs({ className }), 'data-icon': id, ...STROKE }, shapes };
}

/** Nœud SVG de l'icône, ou null si l'id est inconnu (constructeur commun avec `icons.js`). */
export function actionIcon(id, options = {}) {
  const spec = actionIconSpec(id, options);
  return spec ? iconSvg(spec.attrs, spec.shapes) : null;
}

/**
 * Contenu graphique d'une action : l'icône seule, ou pour une couche l'icône
 * suivie de son numéro (`<span class="ai-layer">`). Décoratif : le nom
 * accessible est porté par l'élément parent.
 */
export function actionIconContent({ id, layer = null }, options = {}) {
  const el = actionIcon(id, options);
  if (layer === null || layer === undefined) return el;
  return h('span', { class: 'ai-layer', 'aria-hidden': 'true' }, el, h('span', { class: 'ai-layer-n' }, String(layer)));
}
