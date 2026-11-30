/**
 * @module ui/edit-history
 *
 * Undo / redo of the edits made in the page, without DOM (testable under Node).
 *
 * The history stacks states of the target profile (`state.target`). Profiles
 * are immutable (each edit returns a new object), so an entry only keeps a
 * reference to the target before the edit and to the target after it.
 *
 * - `new EditHistory({ limit })`: bounded history (`EDIT_HISTORY_LIMIT` by default).
 *   - `push(before, after, label) → boolean`: records an edit. Ignored (false)
 *     if `after === before` (nothing changed); otherwise the redo stack is
 *     cleared and the oldest entry dropped beyond `limit`.
 *   - `undo() → { target, label } | null`: target to restore (the one before
 *     the last edit) and the label of the undone edit.
 *   - `redo() → { target, label } | null`: target to restore (the one after
 *     the edit) and its label.
 *   - `canUndo`, `canRedo`, `undoLabel`, `redoLabel`, `size`, `clear()`.
 *   The label is opaque: a `msg(...)` or an object with `toString()`, so that
 *   it is translated at display time (locale change).
 * - `commitEdit(history, before, after, label) → boolean`: the rule of the
 *   page's single edit entry point (`commitTarget` in app.js): nothing is
 *   recorded if `after` is `before` or has no difference with it
 *   (`compareProfiles`); otherwise the edit is pushed.
 * - `stepLabel(before, after, { moduleName })`: short label of an edit, in the
 *   current locale, from the list of changes (`change-summary.js`): the first
 *   line, plus the number of other changes.
 * - `historyShortcut(event, { mac, dialogOpen, findMode }) → 'undo' | 'redo' | null`:
 *   Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z (Cmd on macOS); null in a text field, with
 *   Alt, with a dialog open or in "Find a key" mode.
 * - `isTextEntry(element)`: text field where the browser has its own undo.
 * - `isMacPlatform(navigator)`: Cmd instead of Ctrl.
 */

import { compareProfiles } from '../model/profile.js';
import { changeSummary } from './change-summary.js';
import { t } from '../i18n/index.js';

export const EDIT_HISTORY_LIMIT = 100;

export class EditHistory {
  constructor({ limit = EDIT_HISTORY_LIMIT } = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`invalid history limit: ${limit}`);
    this.limit = limit;
    this._past = []; // { before, after, label }, oldest first
    this._future = []; // undone edits, last undone at the end
  }

  push(before, after, label = null) {
    if (after === before || !after) return false;
    this._past.push({ before, after, label });
    if (this._past.length > this.limit) this._past.splice(0, this._past.length - this.limit);
    this._future = [];
    return true;
  }

  undo() {
    const entry = this._past.pop();
    if (!entry) return null;
    this._future.push(entry);
    return { target: entry.before, label: entry.label };
  }

  redo() {
    const entry = this._future.pop();
    if (!entry) return null;
    this._past.push(entry);
    return { target: entry.after, label: entry.label };
  }

  get canUndo() {
    return this._past.length > 0;
  }

  get canRedo() {
    return this._future.length > 0;
  }

  /** Label of the edit `undo()` would undo, or null. */
  get undoLabel() {
    return this._past.at(-1)?.label ?? null;
  }

  /** Label of the edit `redo()` would redo, or null. */
  get redoLabel() {
    return this._future.at(-1)?.label ?? null;
  }

  /** Number of edits that can be undone. */
  get size() {
    return this._past.length;
  }

  clear() {
    this._past = [];
    this._future = [];
  }
}

/**
 * Records the edit `before → after` if it changes something (true). A new
 * object without any difference (e.g. a clone after « Revert » on an
 * unmodified key) records nothing.
 */
export function commitEdit(history, before, after, label = null) {
  if (!after || after === before) return false;
  if (before && compareProfiles(before, after).length === 0) return false;
  return history.push(before, after, label);
}

/**
 * Short label of the edit `before → after` (current locale): first line of the
 * list of changes between the two targets, plus the count of the others.
 * `moduleName(index)`: optional, module name of a config.
 */
export function stepLabel(before, after, { moduleName } = {}) {
  if (!before || !after) return t('history.noChange');
  const lines = changeSummary(compareProfiles(before, after), { reference: before, target: after, ...(moduleName ? { moduleName } : {}) });
  if (!lines.length) return t('history.noChange');
  if (lines.length === 1) return lines[0];
  return t('history.more', { first: lines[0], count: lines.length - 1 });
}

// Inputs where typing edits text: the browser's own undo applies there.
const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'number', 'email', 'url', 'tel', 'password']);

/** Text field (input text or number, textarea, contenteditable). */
export function isTextEntry(el) {
  if (!el) return false;
  const tag = String(el.tagName ?? '').toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') return TEXT_INPUT_TYPES.has(String(el.type ?? el.getAttribute?.('type') ?? '').toLowerCase());
  if (el.isContentEditable) return true;
  return typeof el.closest === 'function' && Boolean(el.closest('[contenteditable]:not([contenteditable="false"])'));
}

/** macOS (and iPadOS with a keyboard): Cmd is the shortcut modifier. */
export function isMacPlatform(nav = globalThis.navigator) {
  const platform = nav?.userAgentData?.platform ?? nav?.platform ?? '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/**
 * Undo / redo shortcut of a `keydown`: Ctrl+Z → undo; Ctrl+Y or Ctrl+Shift+Z
 * → redo; Cmd instead of Ctrl on macOS (`mac`). The letter comes from
 * `event.key` (the layout's letter: Z on AZERTY too). Null (left to the
 * browser) in a text field, with Alt or the other platform's modifier, during
 * an IME composition, with a dialog open or in "Find a key" mode.
 */
export function historyShortcut(event, { mac = false, dialogOpen = false, findMode = false } = {}) {
  if (!event || (event.type && event.type !== 'keydown')) return null;
  if (dialogOpen || findMode || event.defaultPrevented || event.isComposing) return null;
  if (event.altKey) return null;
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!primary) return null;
  if (isTextEntry(event.target)) return null;
  const key = String(event.key ?? '').toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
  return null;
}
