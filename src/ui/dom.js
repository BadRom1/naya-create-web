/**
 * @module ui/dom
 *
 * Small DOM helpers: element creation, file download, guarded local storage
 * access, clipboard copy.
 */

/**
 * Creates an element. `attrs`: attributes; `class`, `text`, `on*` (listeners),
 * `dataset`, `style` (object), `value` and the boolean properties (`disabled`,
 * `checked`, `hidden`, `selected`, `open`, `multiple`, `required`) are handled
 * separately. `null`/`undefined`/`false` attributes and children are skipped.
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

/** Creates an SVG element: every `attrs` entry (`class` included) is an attribute. */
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

export function replace(el, ...children) {
  el.replaceChildren();
  appendChildren(el, children);
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

/**
 * Downloads a text immediately. Synchronous: call it directly in the click
 * handler, before any `await`, so the browser attributes it to the user
 * gesture.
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

/** `localStorage`, or null when it is inaccessible (private browsing, settings). */
export function safeLocalStorage() {
  try {
    const s = globalThis.localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

/**
 * Copies a text with the Clipboard API. Returns false when it is missing or
 * denied (no fallback to the deprecated `document.execCommand('copy')`): see
 * `selectContents` to offer a manual copy.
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

/** Selects all of an element's content (for a manual Ctrl+C copy). */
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
 * Key combined with Alt, Ctrl or Meta: a browser or system shortcut
 * (Alt+← = previous page…) that radio groups must not intercept.
 */
export function hasCommandModifier(e) {
  return Boolean(e?.altKey || e?.ctrlKey || e?.metaKey);
}
