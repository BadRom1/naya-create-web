/**
 * @module ui/dom
 *
 * Petits utilitaires DOM : création d'éléments, téléchargement d'un fichier,
 * accès protégé au stockage local, copie dans le presse-papiers.
 */

/**
 * Crée un élément. `attrs` : attributs ; `class`, `text`, `on*` (écouteurs),
 * `dataset`, et les propriétés booléennes (`disabled`, `checked`, `hidden`,
 * `selected`, `open`) sont traités à part. Les enfants `null`/`false` sont ignorés.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (['disabled', 'checked', 'hidden', 'selected', 'open', 'multiple', 'required'].includes(k)) el[k] = Boolean(v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  appendChildren(el, children);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Crée un élément SVG : `attrs` sont des attributs (et `class`). */
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    el.setAttribute(k, v === true ? '' : String(v));
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Remplace le contenu d'un élément. */
export function replace(el, ...children) {
  el.replaceChildren();
  appendChildren(el, children);
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

/**
 * Téléchargement immédiat d'un texte. Synchrone : à appeler directement dans
 * le gestionnaire de clic, avant tout `await`, pour que le navigateur
 * l'attribue au geste de l'utilisateur.
 */
export function downloadText(text, fileName, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: fileName, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** `localStorage`, ou null s'il est inaccessible (navigation privée, réglages). */
export function safeLocalStorage() {
  try {
    const s = globalThis.localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

/**
 * Copie un texte avec l'API Clipboard. Renvoie false si elle est absente ou
 * refusée (pas de repli sur `document.execCommand('copy')`, déprécié) : voir
 * `selectContents` pour proposer une copie manuelle.
 */
export async function copyText(text) {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Sélectionne tout le contenu d'un élément (copie manuelle avec Ctrl+C). */
export function selectContents(el) {
  const sel = globalThis.getSelection?.();
  if (!sel) return false;
  const range = document.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
}

/**
 * Touche combinée à Alt, Ctrl ou Meta : raccourci du navigateur ou du système
 * (Alt+← = page précédente…), que les groupes radio ne doivent pas intercepter.
 */
export function hasCommandModifier(e) {
  return Boolean(e?.altKey || e?.ctrlKey || e?.metaKey);
}
