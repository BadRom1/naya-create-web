/**
 * @module ui/i18n-dom
 *
 * Applies translations to the static HTML of index.html:
 * - `data-i18n="key"`: element content (limited rich text, see `richText`);
 * - `data-i18n-attr="attribute:key;attribute:key"`: attributes (`title`,
 *   `aria-label`, `placeholder`…).
 * Called at startup and on every locale change.
 *
 * `richText(text)`: dictionary text → nodes; only the `<code>`, `<strong>`,
 * `<em>` and `<kbd>` tags without attributes are recognised (everything else
 * is text), so no arbitrary HTML is ever interpreted.
 */

import { t } from '../i18n/index.js';
import { h } from './dom.js';

const RICH = /<(code|strong|em|kbd)>([\s\S]*?)<\/\1>/g;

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

/** `[attribute, key]` pairs of a `data-i18n-attr`. */
export function parseI18nAttr(value) {
  return String(value ?? '')
    .split(';')
    .map((part) => part.split(':').map((s) => s.trim()))
    .filter(([attr, key]) => attr && key);
}

export function applyStaticTranslations(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.replaceChildren(...richText(t(el.dataset.i18n)));
  for (const el of root.querySelectorAll('[data-i18n-attr]')) {
    for (const [attr, key] of parseI18nAttr(el.dataset.i18nAttr)) el.setAttribute(attr, t(key));
  }
}
