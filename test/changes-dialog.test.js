// « Changes to write » modal dialog (src/ui/changes-dialog.js): open/close with
// the native API or the `open` attribute fallback, focus, reopen after a failed
// write, closing when there is nothing to show, backdrop click, close paths
// locked during a write, error and status mirrored inside; index.html
// structure and the equal-width slot cards (styles.css).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FakeNode, installFakeDom } from './helpers/fake-dom.js';
import {
  afterChangesDialogClose,
  closeChangesDialog,
  hideDialog,
  isDialogOpen,
  mirrorMessage,
  openChangesDialog,
  setupBackdropClose,
  setupChangesDialogClose,
  shouldReopenChangesDialog,
  showDialog,
  syncChangesDialogLock,
} from '../src/ui/changes-dialog.js';

installFakeDom();

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const appJs = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8');

/** Dialog, title, « Changes » button, content (#flash) and main area; `native` adds showModal/close. */
function parts({ native = false } = {}) {
  const dialog = new FakeNode('dialog');
  const title = new FakeNode('h2');
  const content = new FakeNode('div');
  dialog.append(title, content);
  const button = new FakeNode('button');
  button.disabled = false;
  const main = new FakeNode('main');
  content.hidden = false;
  if (native) {
    dialog.open = false;
    dialog.calls = [];
    dialog.showModal = () => {
      dialog.calls.push('showModal');
      dialog.open = true;
    };
    dialog.close = () => {
      dialog.calls.push('close');
      dialog.open = false;
    };
  }
  return { dialog, title, button, content, main };
}

test('fallback without showModal: the `open` attribute opens and closes the dialog', () => {
  const { dialog } = parts();
  assert.equal(isDialogOpen(dialog), false);
  assert.equal(showDialog(dialog), true);
  assert.equal(dialog.getAttribute('open'), '');
  assert.equal(isDialogOpen(dialog), true);
  assert.equal(showDialog(dialog), false, 'already open');
  assert.equal(hideDialog(dialog), true);
  assert.equal(dialog.hasAttribute('open'), false);
  assert.equal(hideDialog(dialog), false, 'already closed');
});

test('native API: showModal() and close(), the `open` property is the state', () => {
  const { dialog } = parts({ native: true });
  assert.equal(showDialog(dialog), true);
  assert.equal(showDialog(dialog), false, 'showModal() is not called twice (it would throw)');
  assert.equal(hideDialog(dialog), true);
  assert.deepEqual(dialog.calls, ['showModal', 'close']);
  assert.equal(dialog.hasAttribute('open'), false, 'no attribute written by hand');
});

for (const native of [false, true]) {
  const mode = native ? 'native' : 'fallback';

  test(`${mode}: open puts focus on the title and aria-expanded="true"`, () => {
    const p = parts({ native });
    document.activeElement = p.button;
    assert.equal(openChangesDialog(p), true);
    assert.equal(isDialogOpen(p.dialog), true);
    assert.equal(document.activeElement, p.title);
    assert.equal(p.button.getAttribute('aria-expanded'), 'true');
  });

  test(`${mode}: nothing to show (content hidden): the dialog does not open`, () => {
    const p = parts({ native });
    p.content.hidden = true;
    document.activeElement = p.button;
    assert.equal(openChangesDialog(p), false);
    assert.equal(isDialogOpen(p.dialog), false);
    assert.equal(document.activeElement, p.button);
    if (native) assert.deepEqual(p.dialog.calls, []);
  });
}

test('fallback: close gives focus back to the « Changes » button, aria-expanded="false"', () => {
  const p = parts();
  openChangesDialog(p);
  assert.equal(closeChangesDialog(p), true);
  assert.equal(isDialogOpen(p.dialog), false);
  assert.equal(document.activeElement, p.button);
  assert.equal(p.button.getAttribute('aria-expanded'), 'false');
  assert.equal(closeChangesDialog(p), false, 'already closed');
});

test('fallback: closed while the button is disabled (disconnection): focus on the main area', () => {
  const p = parts();
  openChangesDialog(p);
  p.button.disabled = true;
  p.content.hidden = true;
  closeChangesDialog(p);
  assert.equal(document.activeElement, p.main);
});

test('native: close() only; focus and aria-expanded come from the `close` event (afterChangesDialogClose)', () => {
  const p = parts({ native: true });
  openChangesDialog(p);
  assert.equal(closeChangesDialog(p), true);
  assert.deepEqual(p.dialog.calls, ['showModal', 'close']);
  assert.equal(document.activeElement, p.title, 'not moved before the event');
  afterChangesDialogClose(p);
  assert.equal(document.activeElement, p.button);
  assert.equal(p.button.getAttribute('aria-expanded'), 'false');
  p.button.disabled = true;
  afterChangesDialogClose(p);
  assert.equal(document.activeElement, p.main);
});

test('after a write: reopen only on failure, dialog closed and content still shown', () => {
  assert.equal(shouldReopenChangesDialog({ failed: true, open: false, available: true }), true);
  assert.equal(shouldReopenChangesDialog({ failed: false, open: false, available: true }), false);
  assert.equal(shouldReopenChangesDialog({ failed: true, open: true, available: true }), false);
  // The write ended by a disconnection: nothing to show, no empty modal.
  assert.equal(shouldReopenChangesDialog({ failed: true, open: false, available: false }), false);
});

/** Fires the listeners of `node` for `type`; returns the event (for `defaultPrevented`). */
function fire(node, type, init = {}) {
  const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init };
  for (const [t, fn] of node.listeners) if (t === type) fn(event);
  return event;
}

/** Dialog box from (100, 100) to (500, 400): a point outside it is on the backdrop. */
function boxed(dialog) {
  dialog.getBoundingClientRect = () => ({ left: 100, top: 100, right: 500, bottom: 400 });
  return dialog;
}
const BACKDROP = { clientX: 50, clientY: 50 };
const INSIDE = { clientX: 300, clientY: 200 };

test('backdrop: closes only when press and release are both on the backdrop (dialog target, outside its box)', () => {
  const { dialog, content } = parts();
  boxed(dialog);
  let closed = 0;
  setupBackdropClose(dialog, () => closed++);
  fire(dialog, 'pointerdown', { target: dialog, ...BACKDROP });
  fire(dialog, 'click', { target: dialog, ...BACKDROP });
  assert.equal(closed, 1, 'press and release on the backdrop');
  // Press in the content, release on the backdrop (text selection dragged out):
  // the click targets the common ancestor, the dialog, outside its box.
  fire(dialog, 'pointerdown', { target: content, ...INSIDE });
  fire(dialog, 'click', { target: dialog, ...BACKDROP });
  assert.equal(closed, 1, 'press in the content');
  // Press on the backdrop, release in the content: common ancestor again, inside the box.
  fire(dialog, 'pointerdown', { target: dialog, ...BACKDROP });
  fire(dialog, 'click', { target: dialog, ...INSIDE });
  assert.equal(closed, 1, 'released inside the box');
  // A margin between two children: the dialog itself, but inside its box.
  fire(dialog, 'pointerdown', { target: dialog, ...INSIDE });
  fire(dialog, 'click', { target: dialog, ...INSIDE });
  assert.equal(closed, 1, 'margin inside the dialog');
  fire(dialog, 'click', { target: dialog, ...BACKDROP });
  assert.equal(closed, 1, 'click without a press (keyboard)');
  fire(dialog, 'pointerdown', { target: dialog, ...BACKDROP });
  fire(dialog, 'pointercancel', { target: dialog });
  fire(dialog, 'click', { target: dialog, ...BACKDROP });
  assert.equal(closed, 1, 'press cancelled (touch scroll)');
});

/** Dialog wired by `setupChangesDialogClose`, with a lock flag and counters. */
function wired() {
  const p = parts();
  boxed(p.dialog);
  const closeButton = new FakeNode('button');
  const ctx = { ...p, closeButton, locked: false, closed: 0, afterClose: 0 };
  setupChangesDialogClose({
    dialog: p.dialog,
    closeButton,
    isLocked: () => ctx.locked,
    onClose: () => ctx.closed++,
    onAfterClose: () => ctx.afterClose++,
  });
  return ctx;
}

test('close paths: ×, backdrop and the `close` event, Esc left to the browser', () => {
  const c = wired();
  fire(c.closeButton, 'click');
  assert.equal(c.closed, 1, '×');
  fire(c.dialog, 'pointerdown', { target: c.dialog, ...BACKDROP });
  fire(c.dialog, 'click', { target: c.dialog, ...BACKDROP });
  assert.equal(c.closed, 2, 'backdrop');
  assert.equal(fire(c.dialog, 'cancel').defaultPrevented, false, 'Esc closes natively');
  assert.equal(fire(c.dialog, 'keydown', { key: 'Escape' }).defaultPrevented, false);
  fire(c.dialog, 'close');
  assert.equal(c.afterClose, 1, 'after-close steps on the `close` event');
});

test('locked (write running): Esc, × and backdrop do nothing; unlocked again afterwards', () => {
  const c = wired();
  c.locked = true;
  assert.equal(fire(c.dialog, 'cancel').defaultPrevented, true, 'cancel prevented');
  assert.equal(fire(c.dialog, 'keydown', { key: 'Escape' }).defaultPrevented, true, 'Escape key prevented');
  assert.equal(fire(c.dialog, 'keydown', { key: 'Enter' }).defaultPrevented, false, 'other keys untouched');
  fire(c.closeButton, 'click');
  fire(c.dialog, 'pointerdown', { target: c.dialog, ...BACKDROP });
  fire(c.dialog, 'click', { target: c.dialog, ...BACKDROP });
  assert.equal(c.closed, 0);
  // An automatic close (nothing left to show) still runs the after-close steps.
  fire(c.dialog, 'close');
  assert.equal(c.afterClose, 1);
  c.locked = false;
  fire(c.closeButton, 'click');
  assert.equal(c.closed, 1);
});

test('× disabled while locked, enabled again after', () => {
  const button = new FakeNode('button');
  syncChangesDialogLock(button, true);
  assert.equal(button.disabled, true);
  syncChangesDialogLock(button, false);
  assert.equal(button.disabled, false);
});

test('mirrored message: shown with its text, rewritten only when it changes, emptied and hidden for none', () => {
  const el = new FakeNode('p');
  el.hidden = true;
  mirrorMessage(el, 'Write refused');
  assert.equal(el.hidden, false);
  assert.equal(el.textContent, 'Write refused');
  const node = el.children[0];
  mirrorMessage(el, 'Write refused');
  assert.equal(el.children[0], node, 'same text: not rewritten (no second announcement)');
  mirrorMessage(el, null);
  assert.equal(el.hidden, true);
  assert.equal(el.textContent, '');
  // Status region: kept in the accessibility tree when empty.
  const status = new FakeNode('p');
  status.hidden = false;
  const span = new FakeNode('span');
  span.textContent = 'Writing…';
  mirrorMessage(status, span, { hide: false });
  assert.equal(status.textContent, 'Writing…');
  mirrorMessage(status, null, { hide: false });
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, '');
});

test('index.html: error (role=alert) and status (role=status) mirrors inside the dialog, outside its hidden body', () => {
  const dialog = html.match(/<dialog id="changes-dialog"[\s\S]*?<\/dialog>/)[0];
  assert.match(dialog, /<p id="changes-error"[^>]*role="alert"[^>]*hidden>/);
  assert.match(dialog, /<p id="changes-status"[^>]*role="status"/);
  assert.ok(dialog.indexOf('id="changes-status"') < dialog.indexOf('id="flash"'), 'not inside #flash (hidden when nothing to show)');
});

test('app.js: the dialog lock is the busy state, the mirrors follow setError and setStatus', () => {
  assert.match(appJs, /const changesDialogLocked = \(\) => state\.busy;/);
  assert.match(appJs, /function renderError\(\) \{[^}]*renderDialogMessages\(\);/);
  assert.match(appJs, /function renderStatus\(\) \{[^}]*renderDialogMessages\(\);/);
  assert.match(appJs, /syncChangesDialogLock\(\$\('#btn-changes-close'\), changesDialogLocked\(\)\)/);
});

test('index.html: the changes are a <dialog> (not hidden), with the title, ×, write button and report', () => {
  assert.doesNotMatch(html, /changes-drawer|class="drawer/);
  const tag = html.match(/<dialog id="changes-dialog"[^>]*>/)?.[0];
  assert.ok(tag, 'dialog present');
  assert.match(tag, /aria-labelledby="flash-title"/);
  assert.doesNotMatch(tag, /\shidden\b/, 'hidden + showModal() would trap focus in an invisible modal');
  const dialog = html.match(/<dialog id="changes-dialog"[\s\S]*?<\/dialog>/)[0];
  for (const id of ['flash-title', 'btn-changes-close', 'flash', 'flash-plan', 'chk-simulate', 'btn-flash', 'flash-report']) assert.match(dialog, new RegExp(`id="${id}"`), id);
  assert.match(dialog, /<h2 id="flash-title" tabindex="-1"/, 'title focusable by script');
  // Outside the app layout: a sibling of the write confirmation, not inside it.
  assert.ok(html.indexOf('<dialog id="changes-dialog"') > html.indexOf('</main>'));
  assert.doesNotMatch(dialog, /id="flash-dialog"/);
  const button = html.match(/<button[^>]*id="btn-changes"[^>]*>/)[0];
  assert.match(button, /aria-controls="changes-dialog"/);
  assert.match(button, /aria-haspopup="dialog"/);
});

test('styles.css: no drawer column; the dialog is displayed only when open; its width is bounded', () => {
  assert.doesNotMatch(css, /\.drawer\b/);
  assert.match(css, /\.workspace \{[^}]*grid-template-columns: 3rem minmax\(0, 1fr\);/);
  assert.doesNotMatch(css, /\.changes-dialog \{[^}]*display:/, 'an unconditional display would show the closed dialog');
  assert.match(css, /\.changes-dialog\[open\] \{[^}]*display: flex;/);
  assert.match(css, /\.changes-dialog \{[^}]*width: min\(40rem, 92vw\);[^}]*max-width: none;[^}]*max-height:/);
  assert.match(css, /\.changes-dialog-body \{[^}]*overflow: auto;/);
});

test('app.js: undo/redo stay available in the changes dialog, not in the other dialogs', () => {
  assert.match(appJs, /querySelector\('dialog\[open\]:not\(#changes-dialog\)'\)/);
  assert.doesNotMatch(appJs, /changesDrawer|syncDrawerInert|DRAWER_OVERLAY_QUERY/);
});

test('styles.css: slot cards in equal-width columns, no min-width pushing a card wider', () => {
  assert.match(css, /\.slots \{[^}]*display: grid;[^}]*grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, [\d.]+rem\), 1fr\)\);/);
  const slot = css.match(/\n\.slot \{[^}]*\}/)[0];
  assert.match(slot, /min-width: 0;/);
  assert.doesNotMatch(css, /\.gesture-panel \.slot \{[^}]*min-width/);
  // The square tile keeps its size; a combination tile can still shrink and wrap.
  assert.match(css, /\.slot-tile \{[^}]*flex: none;/);
  assert.match(css, /\.slot-tile\.has-combo \{[^}]*flex: 0 1 auto;/);
});
