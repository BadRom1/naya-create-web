/**
 * @module ui/button-icons
 *
 * Icônes des boutons texte (barre du haut, tiroir, boîte de dialogue,
 * Sauvegarde, onglets de couche, onglet LED, gestes, journal) et des effets
 * LED de couche (Solid, Breathe, Spectrum, Swirl), **dessinées pour ce
 * projet** (GPL-3.0-or-later) : aucun tracé n'est repris d'une bibliothèque
 * d'icônes ni de NayaFlow.
 *
 * Même style que `action-icons.js` : grille 24×24, trait `currentColor` de
 * 1,75, bouts et angles arrondis, formes et racine construites avec les
 * outils communs de `icons.js` (`path`, `rect`, `circle`, `strokeIconSpec`,
 * `iconSvg`). Toujours décoratives (`aria-hidden`) : le libellé du bouton
 * reste affiché à droite de l'icône et porte le nom accessible.
 *
 * Certaines icônes viennent du jeu des actions (`revert`, `layers`, `copy`,
 * `clear`) : un id inconnu ici est cherché dans `ACTION_ICON_SHAPES`.
 *
 * API publique :
 * - `BUTTON_ICON_SHAPES` : id → formes `[balise, attributs]` ; `BUTTON_ICON_IDS` ;
 * - `EFFECT_ICONS` : valeur d'effet de couche → id d'icône ;
 * - `buttonIconSpec(id, { className? }) → { attrs, shapes } | null` (pur, testable) ;
 * - `buttonIcon(id, { className? }) → SVGElement | null` ;
 * - `withIcon(id, label) → [SVGElement, HTMLSpanElement]` : contenu d'un bouton
 *   `class="with-icon"` (l'icône, puis le libellé dans un `<span class="btn-label">`) ;
 * - `setIconLabel(button, id, label) → boolean` : remplace icône et libellé
 *   seulement s'ils changent (vrai si le contenu a été remplacé) ;
 * - `decorateButtonIcons(root)` : ajoute l'icône en tête de chaque élément
 *   `[data-button-icon]` du HTML statique (une seule fois : idempotent).
 */

import { h, replace } from './dom.js';
import { DOT, circle, iconSvg, path as p, rect, strokeIconSpec } from './icons.js';
import { ACTION_ICON_SHAPES } from './action-icons.js';

// Fiche USB : deux broches, corps arrondi en bas, câble.
const PLUG = [p('M9 3.5v4M15 3.5v4'), p('M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0Z'), p('M12 16.5v4')];
// Plateau (export / import) : bac ouvert vers le haut.
const TRAY = p('M4 14.5v4A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-4');
// Clavier vu de face, en bas de l'icône (écrire, simuler).
const keyboardLow = (extra = {}) => [rect(3, 14, 18, 7, 1.5, extra), p('M7 17.5h10')];
// Goutte pleine (couleur appliquée) : pointe en (cx, top), rayon r.
const drop = (cx, top, r) => {
  const n = (k) => +(r * k).toFixed(2);
  return p(`M${cx} ${top}c${n(-0.65)} ${n(0.85)} ${n(-1)} ${n(1.35)} ${n(-1)} ${n(1.75)}a${r} ${r} 0 0 0 ${n(2)} 0c0 ${n(-0.4)} ${n(-0.35)} ${n(-0.9)} ${n(-1)} ${n(-1.75)}Z`, DOT);
};
// Secteur en demi-teinte du cercle chromatique.
const SECTOR = Object.freeze({ fill: 'currentColor', 'fill-opacity': '0.4', stroke: 'none' });

export const BUTTON_ICON_SHAPES = Object.freeze({
  // Barre du haut
  connect: PLUG,
  // Fiche barrée : débranchée.
  disconnect: [...PLUG, p('M4 4l16 16')],
  // Mode démo : lecture (triangle) dans un cercle.
  demo: [circle(12, 12, 8.5), p('M10.25 8.75v6.5L15.5 12Z')],
  // Relire le clavier : flèche circulaire autour d'un petit clavier (≠ « Rétablir », flèche seule).
  reread: [p('M20.5 12A8.5 8.5 0 1 1 18 6'), p('M18.4 2.6v3.8h-3.8'), rect(7.5, 9.5, 9, 5.5, 1), p('M10 12.25h4')],
  // Modifications : liste à puces.
  changes: [circle(5.5, 7, 1.1, DOT), circle(5.5, 12, 1.1, DOT), circle(5.5, 17, 1.1, DOT), p('M9.5 7h9.5M9.5 12h9.5M9.5 17h6')],
  // Écrire sur le clavier : flèche vers un clavier.
  write: [p('M12 3v8M8.5 7.5 12 11l3.5-3.5'), ...keyboardLow()],
  // Simuler : un œil (on regarde, rien n'est envoyé) au-dessus d'un clavier en pointillés.
  simulate: [
    p('M4.5 7.5C6.6 4.8 9.1 3.5 12 3.5s5.4 1.3 7.5 4c-2.1 2.7-4.6 4-7.5 4s-5.4-1.3-7.5-4Z'),
    circle(12, 7.5, 1.75, DOT),
    ...keyboardLow({ 'stroke-dasharray': '2.5 2.5' }),
  ],
  // Fermer / Annuler : une croix (même tracé que « vider »).
  close: ACTION_ICON_SHAPES.clear,
  // Sauvegarde : flèche qui descend dans le plateau (exporter), qui en sort (importer).
  export: [TRAY, p('M12 3.5v11M7.5 10 12 14.5 16.5 10')],
  import: [TRAY, p('M12 15V4M7.5 8.5 12 4l4.5 4.5')],
  // Trouver une touche : touche (coin ouvert) et loupe.
  'find-key': [p('M11.5 15H4.5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4'), p('M6 8h4.5'), circle(16.5, 15.5, 3.75), p('M19.2 18.2l2.3 2.3')],
  // Onglet LED : un calque sous une grande goutte pleine (appliquer à la couche).
  'apply-layer': [drop(12, 1.5, 4), p('M12 13 3 17.25 12 21.5l9-4.25Z')],
  // Trois calques nettement espacés sous la même goutte (toutes les couches).
  'apply-all-layers': [drop(12, 0.75, 2.6), p('M12 8 3.5 11.75 12 15.5l8.5-3.75Z'), p('M3.5 15.25 12 19l8.5-3.75'), p('M3.5 18.75 12 22.5l8.5-3.75')],
  // Tout rétablir (couche) : la flèche de « Rétablir », en grand, autour d'un calque.
  'revert-layer': [...ACTION_ICON_SHAPES.revert, p('M12 8.75 7.75 11.25 12 13.75l4.25-2.5Z'), p('M7.75 14.25 12 16.75l4.25-2.5')],
  // Gestes : modifier (crayon), effacer (corbeille) ; formulaire : appliquer (coche).
  edit: [p('M4.5 19.5l1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5Z'), p('M14 7l3 3')],
  erase: [p('M4.5 6.5h15'), p('M9.5 6.5v-2h5v2'), p('M6.5 6.5l1 12.6A1.5 1.5 0 0 0 9 20.5h6a1.5 1.5 0 0 0 1.5-1.4l1-12.6'), p('M10 10.5v6M14 10.5v6')],
  apply: [p('M5 12.5l4.5 4.5L19 7.5')],
  // Effets LED de couche (groupe radio de `effect-picker.js`).
  // Solid : disque plein, uniforme.
  solid: [circle(12, 12, 8.25, { fill: 'currentColor' })],
  // Breathe : onde qui monte et descend.
  breathe: [p('M2.5 12c2.4 0 2.4-6.5 4.75-6.5S9.65 18.5 12 18.5s2.4-13 4.75-13S19.1 12 21.5 12')],
  // Spectrum : cercle chromatique en traits (moyeu, six rayons, un secteur sur deux en demi-teinte).
  spectrum: [
    p('M12 3.75A8.25 8.25 0 0 1 19.14 7.88L14.6 10.5A3 3 0 0 0 12 9Z', SECTOR),
    p('M19.14 16.13A8.25 8.25 0 0 1 12 20.25V15a3 3 0 0 0 2.6-1.5Z', SECTOR),
    p('M4.86 16.13A8.25 8.25 0 0 1 4.86 7.88L9.4 10.5a3 3 0 0 0 0 3Z', SECTOR),
    circle(12, 12, 8.25),
    circle(12, 12, 3),
    p('M12 3.75V9M12 15v5.25M19.14 7.88 14.6 10.5M9.4 13.5l-4.54 2.63M19.14 16.13 14.6 13.5M9.4 10.5 4.86 7.88'),
  ],
  // Swirl : spirale (demi-cercles de rayon croissant).
  swirl: [p('M10.5 12.75a1.5 1.5 0 0 1 3 0a3 3 0 0 1-6 0a4.5 4.5 0 0 1 9 0a6 6 0 0 1-12 0a7.5 7.5 0 0 1 15 0')],
});

export const BUTTON_ICON_IDS = Object.freeze(Object.keys(BUTTON_ICON_SHAPES));

/** Valeur d'effet de couche (`LAYER_EFFECTS`) → id d'icône. */
export const EFFECT_ICONS = Object.freeze({ 0: 'solid', 1: 'breathe', 2: 'spectrum', 3: 'swirl' });

const shapesOf = (id) =>
  Object.hasOwn(BUTTON_ICON_SHAPES, id) ? BUTTON_ICON_SHAPES[id] : Object.hasOwn(ACTION_ICON_SHAPES, id) ? ACTION_ICON_SHAPES[id] : null;

/** Description pure du SVG ; null si l'id n'est ni une icône de bouton ni une icône d'action. */
export function buttonIconSpec(id, { className = 'action-icon button-icon' } = {}) {
  const shapes = shapesOf(id);
  return shapes ? strokeIconSpec(id, shapes, className) : null;
}

export function buttonIcon(id, options = {}) {
  const spec = buttonIconSpec(id, options);
  return spec ? iconSvg(spec.attrs, spec.shapes) : null;
}

/** Contenu d'un bouton `with-icon` : l'icône (décorative), puis le libellé. */
export function withIcon(id, label) {
  return [buttonIcon(id), h('span', { class: 'btn-label' }, label)];
}

/** Icône et libellé d'un bouton `with-icon` dont le texte change (« Écrire… » / « Simuler… »). */
export function setIconLabel(button, id, label) {
  const same = button.querySelector('svg')?.getAttribute('data-icon') === id && button.querySelector('.btn-label')?.textContent === label;
  if (!same) replace(button, withIcon(id, label));
  return !same;
}

/** Icônes du HTML statique : `data-button-icon="id"` ; rien n'est ajouté deux fois. */
export function decorateButtonIcons(root = document) {
  for (const el of root.querySelectorAll('[data-button-icon]')) {
    if (el.querySelector('svg.button-icon')) continue;
    const icon = buttonIcon(el.dataset.buttonIcon);
    if (icon) el.prepend(icon);
  }
}
