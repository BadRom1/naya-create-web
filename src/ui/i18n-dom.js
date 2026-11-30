/**
 * @module ui/i18n-dom
 *
 * Application des traductions au HTML statique d'index.html :
 * - `data-i18n="clé"` : contenu de l'élément (texte riche limité, voir `richText`) ;
 * - `data-i18n-attr="attribut:clé;attribut:clé"` : attributs (`title`,
 *   `aria-label`, `placeholder`…).
 * Appelé au démarrage et à chaque changement de langue.
 *
 * `richText(text)` : texte du dictionnaire → nœuds ; seules les balises
 * `<code>`, `<strong>`, `<em>` et `<kbd>`, sans attribut, sont reconnues
 * (le reste est du texte), si bien qu'aucun HTML arbitraire n'est interprété.
 */

import { t } from '../i18n/index.js';
import { h } from './dom.js';

const RICH = /<(code|strong|em|kbd)>([\s\S]*?)<\/\1>/g;

/** Nœuds d'un texte à balises simples (`<code>`, `<strong>`, `<em>`, `<kbd>`). */
export function richText(text) {
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(RICH)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h(m[1], {}, m[2]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Couples `[attribut, clé]` d'un `data-i18n-attr`. */
export function parseI18nAttr(value) {
  return String(value ?? '')
    .split(';')
    .map((part) => part.split(':').map((s) => s.trim()))
    .filter(([attr, key]) => attr && key);
}

/** Traduit les éléments marqués sous `root`. */
export function applyStaticTranslations(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.replaceChildren(...richText(t(el.dataset.i18n)));
  for (const el of root.querySelectorAll('[data-i18n-attr]')) {
    for (const [attr, key] of parseI18nAttr(el.dataset.i18nAttr)) el.setAttribute(attr, t(key));
  }
}
