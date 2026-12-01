/**
 * @module ui/changes-dialog
 *
 * « Changes to write » modal dialog (native `<dialog>`), opened by the
 * « Changes (n) » button of the top bar. The page behind does not move: the
 * dialog sits in the top layer, its backdrop dims the page and makes it inert.
 * Its content (`#flash`) is still managed by `renderFlash` in app.js.
 *
 * Closed by Esc (native), the × button or a click on the backdrop; focus goes
 * into the dialog on open (its title) and back to the « Changes » button on
 * close (or to the main area when that button is disabled). Not closable by
 * the user while an operation runs (a write): its report is always shown.
 *
 * The page error banner and status line are inert behind the backdrop: while
 * the dialog is open they are mirrored inside it (`mirrorMessage`).
 *
 * Without `showModal` / `close` (test DOM, very old browser), the `open`
 * attribute is used instead; no `close` event then, so `closeChangesDialog`
 * runs the after-close steps itself.
 *
 * - `isDialogOpen(dialog)`, `showDialog(dialog)`, `hideDialog(dialog)`:
 *   native API or `open` attribute;
 * - `openChangesDialog({ dialog, title, button, content }) → boolean`:
 *   refuses when `content` is hidden (nothing to show);
 * - `closeChangesDialog({ dialog, button, main }) → boolean`;
 * - `afterChangesDialogClose({ button, main })`: `aria-expanded` and focus
 *   (run on the dialog `close` event);
 * - `shouldReopenChangesDialog({ failed, open, available }) → boolean`: after
 *   a write, reopen to show a failed report;
 * - `setupBackdropClose(dialog, onClose)`: a click on the backdrop closes,
 *   only when the press also started there (a text selection dragged out of
 *   the dialog does not close it);
 * - `setupChangesDialogClose({ dialog, closeButton, isLocked, onClose, onAfterClose })`:
 *   all the close paths (Esc, ×, backdrop, `close` event), refused while
 *   `isLocked()`;
 * - `syncChangesDialogLock(closeButton, locked)`: × disabled while locked;
 * - `mirrorMessage(el, content, { hide })`: message mirrored in the dialog
 *   (null: none).
 */

/** Open state: the `open` property when the element has it, else the attribute. */
export function isDialogOpen(dialog) {
  return typeof dialog.open === 'boolean' ? dialog.open : dialog.hasAttribute('open');
}

/** Opens as a modal (`showModal`), or sets `open` without it. False if already open. */
export function showDialog(dialog) {
  if (isDialogOpen(dialog)) return false;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  return true;
}

/** Closes (`close`), or removes `open` without it. False if already closed. */
export function hideDialog(dialog) {
  if (!isDialogOpen(dialog)) return false;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
  return true;
}

/** Opens the dialog and puts focus on its title; nothing when `content` is hidden. */
export function openChangesDialog({ dialog, title, button, content }) {
  if (content.hidden) return false;
  if (!showDialog(dialog)) return false;
  button.setAttribute('aria-expanded', 'true');
  title.focus();
  return true;
}

/** After any close (Esc, ×, backdrop, automatic): button state and focus. */
export function afterChangesDialogClose({ button, main }) {
  button.setAttribute('aria-expanded', 'false');
  (button.disabled ? main : button).focus();
}

/**
 * Closes the dialog. With the native API the `close` event runs
 * `afterChangesDialogClose`; without it, it is run here.
 */
export function closeChangesDialog({ dialog, button, main }) {
  const native = typeof dialog.close === 'function';
  if (!hideDialog(dialog)) return false;
  if (!native) afterChangesDialogClose({ button, main });
  return true;
}

/** Failed write while the dialog was closed (and its content still shown): reopen it. */
export function shouldReopenChangesDialog({ failed, open, available }) {
  return Boolean(failed && !open && available);
}

/** Pointer position outside the dialog box (the backdrop); false without coordinates or box. */
function isOutsideBox(dialog, e) {
  if (typeof dialog.getBoundingClientRect !== 'function' || typeof e.clientX !== 'number') return false;
  const r = dialog.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

/**
 * A click on the backdrop closes the dialog. The backdrop has no element of
 * its own: the event target is the dialog, outside its box. A click whose
 * press and release are on two elements targets their common ancestor (the
 * dialog too), hence the press and the release are both checked, target and
 * coordinates (a margin inside the box also targets the dialog itself).
 */
export function setupBackdropClose(dialog, onClose) {
  let pressedOnBackdrop = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOnBackdrop = e.target === dialog && isOutsideBox(dialog, e);
  });
  dialog.addEventListener('pointercancel', () => {
    pressedOnBackdrop = false;
  });
  dialog.addEventListener('click', (e) => {
    const close = pressedOnBackdrop && e.target === dialog && isOutsideBox(dialog, e);
    pressedOnBackdrop = false;
    if (close) onClose();
  });
}

/**
 * Close paths of the dialog. While `isLocked()` (operation running), Esc
 * (`cancel` event, and its `keydown`: Chromium may make a repeated `cancel`
 * non-cancelable), × and the backdrop do nothing. `onAfterClose` runs on the
 * `close` event (any close, automatic included).
 */
export function setupChangesDialogClose({ dialog, closeButton, isLocked, onClose, onAfterClose }) {
  dialog.addEventListener('close', onAfterClose);
  dialog.addEventListener('cancel', (e) => {
    if (isLocked()) e.preventDefault();
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isLocked()) e.preventDefault();
  });
  const close = () => {
    if (!isLocked()) onClose();
  };
  closeButton.addEventListener('click', close);
  setupBackdropClose(dialog, close);
}

/** × button disabled while the dialog cannot be closed. */
export function syncChangesDialogLock(closeButton, locked) {
  closeButton.disabled = Boolean(locked);
}

/**
 * Message mirrored in the dialog: `content` is a text, a node or null (none:
 * emptied, and hidden unless `hide` is false — a `role=status` region stays in
 * the accessibility tree, else its next text may not be announced). Rewritten
 * only when its text changes: a live region rewritten with the same text may
 * be announced again.
 */
export function mirrorMessage(el, content, { hide = true } = {}) {
  const text = content === null || content === undefined ? '' : typeof content === 'string' ? content : content.textContent;
  if (!text) {
    if (el.textContent) el.replaceChildren();
    el.hidden = hide;
    return;
  }
  if (el.hidden || el.textContent !== text) el.replaceChildren(content);
  el.hidden = false;
}
