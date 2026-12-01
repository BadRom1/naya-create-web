// Slot cards of the key panel: the explanation under each card is replaced by a small
// ⓘ button next to the slot name, whose text appears in a popover (hover, focus, tap)
// and is the slot's accessible description (hint-popover.js). The fake DOM has no
// Popover API: the `hidden` fallback is tested here, the native path with a stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { encodeDoubleTapWrapper, encodeHoldTap, encodeKey, encodeKeyHold } from '../src/protocol/records.js';
import { setKeyPair } from '../src/model/profile.js';
import { doubleTapOf, keyDelayOf, pickerFromAction } from '../src/ui/action-picker-model.js';
import { keyPickerView, slotCardView, slotTileView } from '../src/ui/action-picker-view.js';
import { closeHintPopover, focusQuietly, hintPopoverView } from '../src/ui/hint-popover.js';
import { readEpisodes } from './helpers/fixtures.js';
import { FakeNode, installFakeDom } from './helpers/fake-dom.js';
import { setLocale } from '../src/i18n/index.js';

setLocale('en');
installFakeDom();

const original = readEpisodes('lecture')[0].profile; // layer 2 holds 0x52-0x9B; key 7 of layer 0 = MO(2) / Enter
const layerIndices = original.layerIndices;
const ctx = (layer) => ({ layer, layerIndices });
const K = 0x0e;
const KEY2 = 0x10;
const HOLD_KEY = 7;
const device = setKeyPair(original, 2, KEY2, { wire: encodeDoubleTapWrapper(encodeKey({ usage: 0x35 })), shadow: encodeDoubleTapWrapper(encodeKey({ usage: 0x05 })) });

const noop = () => {};
const panel = (picker, { debug = false, doubleTap = null, delay = null, layer = 0, onSelectSlot = noop } = {}) =>
  keyPickerView({
    picker,
    activeSlot: 'tap',
    layer,
    currentLabel: '',
    modified: false,
    locked: false,
    debug,
    onSelectSlot,
    onClearSlot: noop,
    onToggleModifier: noop,
    onSpecial: noop,
    onRevert: noop,
    doubleTap,
    delay,
  });

function texts(node, out = []) {
  if (!node) return out;
  if (node.tagName === '#text') {
    out.push(node.text);
    return out;
  }
  for (const c of node.children ?? []) texts(c, out);
  return out;
}
function find(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const c of node.children ?? []) {
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
}
const byId = (node, id) => find(node, (n) => n.getAttribute?.('id') === id);
const listener = (el, type) => el.listeners.find(([t]) => t === type)?.[1];
const fire = (el, type, event = {}) => listener(el, type)({ preventDefault() {}, stopPropagation() {}, ...event });

const holdPicker = () => pickerFromAction(encodeKeyHold({ hold: { usage: 0x0f }, tap: { usage: K } }), ctx(0));

test('« Hold » card: ⓘ next to the name, popover with the explanation, accessible description', () => {
  const node = panel(holdPicker());
  const slot = node.querySelector('div.slot[data-slot="hold"]');
  const button = byId(slot, 'kp-slot-hold-info-btn');
  assert.ok(button);
  assert.equal(button.tagName, 'button');
  assert.equal(button.getAttribute('type'), 'button');
  assert.equal(button.getAttribute('class'), 'slot-help');
  assert.equal(button.getAttribute('aria-label'), 'About Hold');
  assert.equal(button.getAttribute('aria-describedby'), 'kp-slot-hold-info');
  // Tooltip pattern: no disclosure attributes on the trigger.
  assert.equal(button.getAttribute('aria-controls'), null);
  assert.equal(button.getAttribute('aria-expanded'), null);
  assert.equal(button.getAttribute('data-open'), null);
  assert.equal(button.querySelector('svg').getAttribute('data-icon'), 'info');
  assert.equal(button.querySelector('svg').getAttribute('aria-hidden'), 'true');
  // In the card header, next to the slot name, and never inside the select button (no nested buttons).
  const name = slot.querySelector('span.slot-name');
  assert.equal(button.parentNode, name);
  assert.equal(name.parentNode.getAttribute('class'), 'slot-row');
  const select = slot.querySelector('button.slot-select');
  assert.equal(select.contains(button), false);
  assert.equal(select.querySelectorAll('button').length, 0);
  // Popover: in the card, closed, role tooltip, with the explanation.
  const pop = byId(slot, 'kp-slot-hold-info');
  assert.equal(pop.getAttribute('class'), 'slot-pop');
  assert.equal(pop.getAttribute('role'), 'tooltip');
  assert.equal(pop.hidden, true);
  assert.equal(pop.getAttribute('popover'), null);
  assert.equal(texts(pop).join(''), 'Tap: the key; hold: this key or shortcut, pressed as long as the key is held.');
  // The select button is described by it too.
  assert.equal(select.getAttribute('aria-describedby'), 'kp-slot-hold-info');
  // No explanation left visible under the card: every slot-hint of the card is in a popover.
  for (const p of slot.querySelectorAll('p.slot-hint')) assert.ok(pop.contains(p));
});

test('every explanatory hint of the panel moved behind an ⓘ (hold, double tap, tap-hold, delay); « Tap » has none', () => {
  const dt = doubleTapOf({ reference: device, target: device, layer: 2, index: KEY2 });
  const tap = pickerFromAction(encodeHoldTap({ layer: 1, tap: { usage: 0x35 } }), ctx(2));
  const delay = keyDelayOf({ reference: device, target: device, layer: 2, index: KEY2 });
  const node = panel(tap, { doubleTap: dt, delay, layer: 2 });
  const pops = node.querySelectorAll('div.slot-pop');
  assert.deepEqual(
    pops.map((p) => p.getAttribute('id')),
    ['kp-slot-hold-info', 'kp-slot-double-info', 'kp-slot-taphold-info', 'kp-delay-info'],
  );
  for (const p of node.querySelectorAll('p.slot-hint')) assert.ok(pops.some((pop) => pop.contains(p)), texts(p).join(''));
  assert.deepEqual(
    node.querySelectorAll('button.slot-help').map((b) => b.getAttribute('aria-label')),
    ['About Hold', 'About Double tap', 'About Tap-hold', 'About Delay (ms)'],
  );
  assert.equal(byId(node, 'kp-slot-tap-info-btn'), null);
  // Delay: the field keeps its description (`#kp-delay-hint`, now inside the popover).
  const hint = byId(node, 'kp-delay-hint');
  assert.ok(byId(node, 'kp-delay-info').contains(hint));
  assert.equal(byId(node, 'kp-delay').getAttribute('aria-describedby'), 'kp-delay-hint');
  assert.match(texts(hint).join(''), /From 100 to 1000 ms/);
  // The ⓘ of the delay sits next to its label, not in it (the label stays the field's name).
  const label = node.querySelector('label.slot-label');
  assert.equal(label.getAttribute('for'), 'kp-delay');
  assert.equal(byId(node, 'kp-delay-info-btn').parentNode, label.parentNode);
  setLocale('fr');
  try {
    const fr = panel(tap, { doubleTap: dt, delay, layer: 2 });
    assert.deepEqual(
      fr.querySelectorAll('button.slot-help').map((b) => b.getAttribute('aria-label')),
      ['À propos de « Appui long »', 'À propos de « Double appui »', 'À propos de « Appui puis maintien »', 'À propos de « Délai (ms) »'],
    );
  } finally {
    setLocale('en');
  }
});

test('debug mode: the encoding notes are in the same popover, after the explanation', () => {
  const node = panel(holdPicker(), { debug: true });
  const pop = byId(node, 'kp-slot-hold-info');
  const paragraphs = pop.querySelectorAll('p');
  assert.equal(paragraphs.length, 2);
  assert.equal(paragraphs[0].getAttribute('class'), 'slot-hint');
  assert.equal(paragraphs[1].getAttribute('class'), 'slot-hint debug-only mono');
  assert.match(texts(paragraphs[1]).join(''), /^Key hold encoding: hold-tap 03 15/);
  // Delay: mismatch and term notes in its popover too.
  const held = keyDelayOf({ reference: original, target: original, layer: 0, index: HOLD_KEY });
  const delayNode = panel(pickerFromAction(encodeHoldTap({ layer: 2, tap: { usage: 0x28 } }), ctx(0)), { debug: true, delay: held });
  assert.match(texts(byId(delayNode, 'kp-delay-info')).join('\n'), /Term fields: key wrapper/);
});

test('popover fallback (no Popover API): hover, focus, click/tap, Esc, blur', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const selected = [];
  const node = panel(holdPicker(), { onSelectSlot: (s) => selected.push(s) });
  const button = byId(node, 'kp-slot-hold-info-btn');
  const pop = byId(node, 'kp-slot-hold-info');
  const isOpen = () => pop.hidden === false && button.getAttribute('data-open') === '';
  const isClosed = () => pop.hidden === true && button.getAttribute('data-open') === null;
  // Mouse hover opens, leaving closes (after a short delay, so the pointer can reach the popover).
  fire(button, 'pointerenter', { pointerType: 'mouse' });
  assert.ok(isOpen());
  fire(button, 'pointerleave', { pointerType: 'mouse' });
  assert.ok(isOpen());
  fire(pop, 'pointerenter', { pointerType: 'mouse' });
  t.mock.timers.tick(500);
  assert.ok(isOpen(), 'kept open while the pointer is on the popover');
  fire(pop, 'pointerleave', { pointerType: 'mouse' });
  t.mock.timers.tick(500);
  assert.ok(isClosed());
  // A touch « hover » does nothing; the tap (click) opens and keeps it open; a second tap closes.
  fire(button, 'pointerenter', { pointerType: 'touch' });
  assert.ok(isClosed());
  fire(button, 'click');
  assert.ok(isOpen());
  fire(button, 'pointerleave', { pointerType: 'mouse' });
  t.mock.timers.tick(500);
  assert.ok(isOpen(), 'a clicked popover stays open when the mouse leaves');
  fire(button, 'click');
  assert.ok(isClosed());
  // Keyboard: focus opens, Esc closes, blur closes.
  fire(button, 'focus');
  assert.ok(isOpen());
  fire(button, 'blur');
  assert.ok(isClosed());
  // Hover then click (mouse: focus on press): stays open.
  fire(button, 'pointerenter', { pointerType: 'mouse' });
  fire(button, 'focus');
  fire(button, 'click');
  assert.ok(isOpen());
  // Opening another one closes the first.
  const other = hintPopoverView({ buttonId: 'x-btn', panelId: 'x-pop', icon: 'info', label: 'About X', content: 'X' });
  fire(other.button, 'click');
  assert.equal(other.panel.hidden, false);
  assert.ok(isClosed());
  fire(other.button, 'blur');
  // The help button never selects the slot.
  assert.deepEqual(selected, []);
});

test('popover with the native Popover API: popover="manual", no popovertarget, no hidden; same handlers', () => {
  const proto = FakeNode.prototype;
  const saved = { matches: proto.matches };
  proto.showPopover = function () {
    this.open = true;
  };
  proto.hidePopover = function () {
    this.open = false;
  };
  proto.matches = function (selector) {
    return selector === ':popover-open' ? Boolean(this.open) : saved.matches.call(this, selector);
  };
  try {
    const { button, panel: pop } = hintPopoverView({ buttonId: 'n-btn', panelId: 'n-pop', icon: 'warning', label: 'Warning: X', content: 'X', warn: true });
    assert.equal(pop.getAttribute('popover'), 'manual');
    assert.equal(pop.hidden, undefined);
    assert.equal(pop.getAttribute('class'), 'slot-pop warn');
    assert.equal(button.getAttribute('class'), 'slot-help warn');
    // No invoker attribute: it would make the browser expose the button as expanded/collapsed.
    assert.equal(button.getAttribute('popovertarget'), null);
    assert.equal(button.getAttribute('aria-expanded'), null);
    fire(button, 'click');
    assert.equal(pop.open, true);
    assert.equal(button.getAttribute('data-open'), '');
    // Hidden by the browser (toggle event, e.g. removed from the page): state follows.
    pop.open = false;
    fire(pop, 'toggle', { newState: 'closed' });
    assert.equal(button.getAttribute('data-open'), null);
    fire(button, 'focus');
    assert.equal(pop.open, true);
    fire(button, 'blur');
    assert.equal(pop.open, false);
  } finally {
    // The fake DOM has no Popover API: remove the stubs.
    delete proto.showPopover;
    delete proto.hidePopover;
    proto.matches = saved.matches;
  }
});

test('gesture-style card without an explanation: no ⓘ, no popover, no aria-describedby', () => {
  const card = slotCardView({ slotKey: 'action', id: 'g-slot', name: 'Action', active: true, tile: slotTileView({ shown: 'A' }), ariaDesc: 'A', titleDesc: 'A' });
  assert.equal(card.querySelectorAll('button.slot-help').length, 0);
  assert.equal(card.querySelectorAll('div.slot-pop').length, 0);
  assert.equal(card.querySelector('div.slot-select').getAttribute('aria-describedby'), null);
  // With `info`: the ⓘ is offered on a static card too.
  const withInfo = slotCardView({ slotKey: 'action', id: 'g-slot', name: 'Action', active: true, tile: slotTileView({ shown: 'A' }), ariaDesc: 'A', titleDesc: 'A', info: 'Help' });
  assert.equal(withInfo.querySelector('div.slot-select').getAttribute('aria-describedby'), 'g-slot-info');
});

// ---------------------------------------------------------------------------
// Review fixes: programmatic focus, press inside the panel, teardown, Esc
// ---------------------------------------------------------------------------

/** Spy document/window recording listeners (the fake DOM has none); `fire(type, event)` calls them. */
function spyGlobals() {
  const saved = { doc: globalThis.document, win: globalThis.window };
  const live = [];
  let added = 0;
  let removed = 0;
  const target = (name) => ({
    addEventListener(type, fn, options) {
      added += 1;
      live.push({ name, type, fn, options });
    },
    removeEventListener(type, fn) {
      const i = live.findIndex((l) => l.name === name && l.type === type && l.fn === fn);
      if (i >= 0) {
        removed += 1;
        live.splice(i, 1);
      }
    },
  });
  globalThis.document = Object.assign(Object.create(saved.doc), target('document'), { activeElement: null });
  globalThis.window = target('window');
  return {
    live,
    counts: () => ({ added, removed }),
    fire(name, type, event) {
      for (const l of live.filter((x) => x.name === name && x.type === type)) l.fn(event);
    },
    restore() {
      globalThis.document = saved.doc;
      if (saved.win === undefined) delete globalThis.window;
      else globalThis.window = saved.win;
    },
  };
}

test('focus restored by code (focusQuietly) does not open the popover; a user focus does', () => {
  const { button, panel: pop } = hintPopoverView({ buttonId: 'q-btn', panelId: 'q-pop', icon: 'info', label: 'About Q', content: 'Q' });
  // The fake `focus()` only sets activeElement: dispatch the focus event like a browser would.
  button.focus = () => fire(button, 'focus');
  focusQuietly(button);
  assert.equal(pop.hidden, true, 'programmatic focus: closed');
  focusQuietly(null); // No element: no-op.
  fire(button, 'focus');
  assert.equal(pop.hidden, false, 'user focus: open');
  fire(button, 'blur');
  assert.equal(pop.hidden, true);
});

test('app.js restores the panel focus with focusQuietly and closes the popover before re-rendering', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/ui/app.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function renderDetails()'), src.indexOf('/** Why no tile is usable'));
  assert.ok(body.indexOf('closeHintPopover()') >= 0 && body.indexOf('closeHintPopover()') < body.indexOf('replace('));
  assert.match(body, /startsWith\('kp-'\)\)\) focusQuietly\(document\.getElementById\(focusedId\)\)/);
  assert.doesNotMatch(body, /getElementById\(focusedId\)\?\.focus\(\)/);
});

test('blur: a press inside a pinned popover (text selection) keeps it open; Tab away and outside clicks close it', () => {
  const spy = spyGlobals();
  try {
    const { button, panel: pop } = hintPopoverView({ buttonId: 's-btn', panelId: 's-pop', icon: 'info', label: 'About S', content: 'Some text' });
    const text = pop.children[0];
    // Click: focus on press, then the click pins it.
    fire(button, 'focus');
    fire(button, 'click');
    assert.equal(pop.hidden, false);
    // Press inside the panel: pointerdown on the panel, the outside handler ignores it, then the button loses the focus.
    fire(pop, 'pointerdown');
    spy.fire('document', 'pointerdown', { target: text });
    fire(button, 'blur', { relatedTarget: null });
    assert.equal(pop.hidden, false, 'kept open to select the text');
    // Focus moved into the panel (relatedTarget inside it): kept open too.
    fire(button, 'focus');
    fire(button, 'blur', { relatedTarget: text });
    assert.equal(pop.hidden, false);
    // Tab away (focus to another control, no press in the panel): closed.
    fire(button, 'focus');
    fire(button, 'blur', { relatedTarget: new FakeNode('button') });
    assert.equal(pop.hidden, true, 'Tab away closes it');
    // Pinned again, then a click elsewhere: closed by the outside handler.
    fire(button, 'focus');
    fire(button, 'click');
    assert.equal(pop.hidden, false);
    spy.fire('document', 'pointerdown', { target: new FakeNode('div') });
    assert.equal(pop.hidden, true, 'outside click closes it');
    // A stale press flag never outlives the next focus.
    fire(pop, 'pointerdown');
    fire(button, 'focus');
    fire(button, 'blur', { relatedTarget: null });
    assert.equal(pop.hidden, true);
    assert.equal(spy.live.length, 0);
  } finally {
    spy.restore();
  }
});

test('teardown: listeners balanced after every close; closeHintPopover and a detached panel remove them', () => {
  const spy = spyGlobals();
  try {
    const a = hintPopoverView({ buttonId: 'a-btn', panelId: 'a-pop', icon: 'info', label: 'About A', content: 'A' });
    const b = hintPopoverView({ buttonId: 'b-btn', panelId: 'b-pop', icon: 'info', label: 'About B', content: 'B' });
    fire(a.button, 'click');
    assert.equal(spy.live.length, 4, 'pointerdown (document), keydown, resize, scroll (window)');
    assert.deepEqual(spy.live.find((l) => l.type === 'keydown').options, { capture: true });
    fire(a.button, 'click'); // Second click: closed.
    assert.equal(spy.live.length, 0);
    // Opening twice (hover then click) adds them once.
    fire(a.button, 'pointerenter', { pointerType: 'mouse' });
    fire(a.button, 'click');
    assert.equal(spy.live.length, 4);
    // Opening another one closes the first, then its own listeners only.
    fire(b.button, 'click');
    assert.equal(a.panel.hidden, true);
    assert.equal(spy.live.length, 4);
    // Re-render: the app closes the current popover before replacing the panel.
    closeHintPopover();
    assert.equal(b.panel.hidden, true);
    assert.equal(spy.live.length, 0);
    closeHintPopover(); // Nothing open: no-op.
    // Detached while open (replaced without closeHintPopover): the next event removes everything.
    fire(a.button, 'click');
    a.panel.isConnected = false;
    a.button.isConnected = false;
    spy.fire('window', 'keydown', { key: 'a' });
    spy.fire('document', 'pointerdown', { target: a.button });
    assert.equal(a.panel.hidden, true);
    assert.equal(spy.live.length, 0);
    // A detached button never opens again.
    fire(a.button, 'focus');
    assert.equal(a.panel.hidden, true);
    assert.equal(spy.live.length, 0);
    const { added, removed } = spy.counts();
    assert.equal(added, removed);
  } finally {
    spy.restore();
  }
});

test('Esc: consumed only when it closes a popover (hover-opened included)', () => {
  const spy = spyGlobals();
  try {
    const { button, panel: pop } = hintPopoverView({ buttonId: 'e-btn', panelId: 'e-pop', icon: 'info', label: 'About E', content: 'E' });
    const esc = () => {
      const e = { key: 'Escape', prevented: false, stopped: false, stoppedNow: false };
      e.preventDefault = () => (e.prevented = true);
      e.stopPropagation = () => (e.stopped = true);
      e.stopImmediatePropagation = () => (e.stoppedNow = true);
      return e;
    };
    fire(button, 'pointerenter', { pointerType: 'mouse' });
    assert.equal(pop.hidden, false);
    const first = esc();
    spy.fire('window', 'keydown', first);
    assert.equal(pop.hidden, true);
    assert.deepEqual([first.prevented, first.stopped, first.stoppedNow], [true, true, true]);
    // Closed: no listener left, so a later Esc reaches the other handlers untouched.
    assert.equal(spy.live.length, 0);
    const second = esc();
    spy.fire('window', 'keydown', second);
    assert.deepEqual([second.prevented, second.stopped, second.stoppedNow], [false, false, false]);
    // Other keys are left alone while open.
    fire(button, 'click');
    const other = { key: 'a', preventDefault: () => assert.fail('not consumed') };
    spy.fire('window', 'keydown', other);
    assert.equal(pop.hidden, false);
    closeHintPopover();
  } finally {
    spy.restore();
  }
});
