/**
 * Minimal DOM to test under Node the views built with `dom.js` (`h`, `svg`):
 * elements, attributes, `dataset`, classes, listeners recorded but never fired,
 * `querySelectorAll` for simple `tag.class[data-x]` selectors, and
 * `parentNode`, `matches`, `closest`, `contains`, `focus` (sets
 * `document.activeElement`).
 * `installFakeDom()` defines `globalThis.document` and `globalThis.Node`.
 */

export class FakeNode {
  constructor(tag) {
    this.tagName = tag;
    this.attributes = new Map();
    this.children = [];
    this.dataset = {};
    this.listeners = [];
    this.style = {};
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    if (k.startsWith('data-')) {
      const key = k.slice(5).replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
      if (key in this.dataset) return this.dataset[key];
    }
    return this.attributes.get(k) ?? null;
  }
  hasAttribute(k) {
    return this.getAttribute(k) !== null;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  addEventListener(type, fn) {
    this.listeners.push([type, fn]);
  }
  append(...nodes) {
    for (const n of nodes) n.parentNode = this;
    this.children.push(...nodes);
  }
  prepend(...nodes) {
    for (const n of nodes) n.parentNode = this;
    this.children.unshift(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = nodes.map((n) => (typeof n === 'string' ? Object.assign(new FakeNode('#text'), { text: n }) : n));
    for (const n of this.children) n.parentNode = this;
  }
  /** Same selector forms as `querySelectorAll` (comma lists included). */
  matches(selector) {
    // `:hover`: the `hovered` flag set by a test.
    if (selector === ':hover') return Boolean(this.hovered);
    return this.tagName !== '#text' && selector.split(',').some((s) => matches(this, s.trim()));
  }
  /** Nearest ancestor (or itself) matching the selector, through `parentNode`. */
  closest(selector) {
    for (let n = this; n; n = n.parentNode ?? null) if (n.matches?.(selector)) return n;
    return null;
  }
  contains(node) {
    for (let n = node; n; n = n.parentNode ?? null) if (n === this) return true;
    return false;
  }
  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }
  set className(v) {
    this.setAttribute('class', v);
  }
  get className() {
    return this.getAttribute('class') ?? '';
  }
  get classList() {
    const list = this.className.split(/\s+/).filter(Boolean);
    return { contains: (c) => list.includes(c) };
  }
  get textContent() {
    return this.tagName === '#text' ? this.text : this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [Object.assign(new FakeNode('#text'), { text: String(v) })];
  }
  /** Descendants, depth-first. */
  *walk() {
    for (const c of this.children) {
      yield c;
      if (c.walk) yield* c.walk();
    }
  }
  querySelectorAll(selector) {
    return selector
      .split(',')
      .map((s) => s.trim())
      .flatMap((s) => [...this.walk()].filter((n) => matches(n, s)));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function matches(node, selector) {
  const m = /^([a-z]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:="[^"]*")?\])*)$/.exec(selector);
  if (!m) throw new Error(`sélecteur non pris en charge : ${selector}`);
  const [, tag, classes, attrs] = m;
  if (tag && node.tagName !== tag) return false;
  for (const c of classes.split('.').filter(Boolean)) if (!node.classList.contains(c)) return false;
  for (const [, name, value] of attrs.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    const v = node.getAttribute(name);
    if (v === null || (value !== undefined && v !== value)) return false;
  }
  return true;
}

export function installFakeDom() {
  globalThis.Node = FakeNode;
  globalThis.document = {
    createElementNS: (_ns, tag) => new FakeNode(tag),
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => Object.assign(new FakeNode('#text'), { text }),
  };
}
