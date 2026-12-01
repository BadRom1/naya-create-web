/**
 * @module ui/hint-popover
 *
 * Small help icon (ⓘ, or a warning triangle) whose text appears in a popover
 * next to it: on hover (mouse), on keyboard focus and on click or tap (a click
 * keeps it open until a second click, Esc, a click elsewhere or the focus
 * leaving the icon; a press inside the popover, e.g. to select its text, keeps
 * it open). Used by the slot cards of the key panel.
 *
 * Public API:
 * - `hintPopoverView({ buttonId, panelId, icon, label, content, warn })
 *   → { button, panel }`: `icon` = action icon id (`'info'`, `'warning'`),
 *   `label` = accessible name of the button (« About Hold »), `content` =
 *   nodes or text shown in the panel, `warn` = amber warning style. The
 *   caller places `button` (e.g. next to a slot name) and `panel` (anywhere in
 *   the same card: it is drawn in a fixed layer, positioned near the button).
 *   Tooltip pattern: the button has `aria-describedby` = the panel, the panel
 *   has `role="tooltip"` (no `aria-expanded` / `aria-controls`); the open
 *   state is the button's `data-open` attribute (styling only).
 * - `closeHintPopover()`: closes the open popover, if any (and removes its
 *   document/window listeners). Called before a panel holding popovers is
 *   re-rendered, so no listener outlives a detached popover.
 * - `focusQuietly(el)`: focuses `el` without opening its popover (focus
 *   restored by code after a re-render, not moved by the user).
 *
 * With the native Popover API (`showPopover`), the panel is a
 * `popover="manual"` element (top layer; outside clicks and Esc are handled
 * here); without it (older browsers, the Node fake DOM), the panel is toggled
 * with its `hidden` property. Either way the panel is positioned in JS
 * (`position: fixed`, below the button, flipped above when there is no room,
 * kept inside the viewport with an 8 px margin).
 */

import { h } from './dom.js';
import { actionIcon } from './action-icons.js';

/** Margin kept between the panel and the viewport edges (px). */
const EDGE = 8;
/** Gap between the button and the panel (px). */
const GAP = 6;
/** Delay before a hover-opened panel closes once the pointer has left (ms). */
const LEAVE_DELAY = 150;
/** Window keydown listener options: capture, so Esc is consumed before the app's own handlers. */
const KEY_OPTIONS = { capture: true };

/** The open panel's controller (one at a time). */
let current = null;
/** True while `focusQuietly` moves the focus: such a focus does not open a popover. */
let quietFocus = false;

/** Closes the open popover, if any (see the module doc). */
export function closeHintPopover() {
  current?.close();
}

/** Focuses `el` (if any) without opening its popover (see the module doc). */
export function focusQuietly(el) {
  if (!el) return;
  quietFocus = true;
  try {
    el.focus();
  } finally {
    quietFocus = false;
  }
}

/** Places `panel` near `button` inside the viewport (no-op without layout APIs). */
function place(button, panel) {
  if (typeof button.getBoundingClientRect !== 'function' || typeof window === 'undefined') return;
  const vw = document.documentElement?.clientWidth || window.innerWidth;
  const vh = window.innerHeight;
  panel.style.maxWidth = `${Math.max(0, Math.min(352, vw - 2 * EDGE))}px`;
  const r = button.getBoundingClientRect();
  const w = panel.offsetWidth;
  const ht = panel.offsetHeight;
  const left = Math.min(Math.max(EDGE, r.left + r.width / 2 - 20), Math.max(EDGE, vw - w - EDGE));
  let top = r.bottom + GAP;
  if (top + ht > vh - EDGE && r.top - GAP - ht >= EDGE) top = r.top - GAP - ht;
  top = Math.max(EDGE, Math.min(top, Math.max(EDGE, vh - ht - EDGE)));
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

/** True when `button` has no box or lies outside the viewport (false without layout APIs). */
function outOfView(button) {
  if (typeof button.getBoundingClientRect !== 'function' || typeof window === 'undefined') return false;
  const r = button.getBoundingClientRect();
  return (r.width === 0 && r.height === 0) || r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth;
}

export function hintPopoverView({ buttonId, panelId, icon, label, content, warn = false }) {
  const panel = h('div', { id: panelId, class: `slot-pop${warn ? ' warn' : ''}`, role: 'tooltip' }, content);
  const native = typeof panel.showPopover === 'function';
  if (native) panel.setAttribute('popover', 'manual');
  else panel.hidden = true;

  let pinned = false;
  let leaveTimer = null;
  // A press started inside the panel (e.g. to select its text): the blur it causes keeps the panel open.
  let pressInPanel = false;
  const isOpen = () => (native ? Boolean(panel.matches?.(':popover-open')) : !panel.hidden);
  const detached = () => panel.isConnected === false || button.isConnected === false;
  // Scroll or resize: follow the button; close once it is gone or out of view.
  const reposition = () => {
    if (detached() || outOfView(button)) close();
    else place(button, panel);
  };
  // Esc closes the open panel (hover, focus or click) and is consumed: no other Esc handler runs.
  const onKey = (e) => {
    if (e.key !== 'Escape' || !isOpen()) return;
    close();
    e.preventDefault?.();
    e.stopPropagation?.();
    e.stopImmediatePropagation?.();
  };
  const onOutside = (e) => {
    if (detached() || (!button.contains(e.target) && !panel.contains(e.target))) close();
  };
  let listening = false;
  const listen = (on) => {
    if (listening === on) return;
    listening = on;
    const doc = globalThis.document;
    const win = globalThis.window;
    const method = on ? 'addEventListener' : 'removeEventListener';
    if (typeof doc?.[method] === 'function') doc[method]('pointerdown', onOutside, true);
    if (typeof win?.[method] === 'function') {
      win[method]('keydown', onKey, KEY_OPTIONS);
      win[method]('resize', reposition);
      win[method]('scroll', reposition, true);
    }
  };
  const cancelLeave = () => {
    if (leaveTimer !== null) clearTimeout(leaveTimer);
    leaveTimer = null;
  };
  // Panel closed: state, attribute, listeners.
  const closed = () => {
    cancelLeave();
    pinned = false;
    pressInPanel = false;
    button.removeAttribute('data-open');
    listen(false);
    if (current?.panel === panel) current = null;
  };
  function open({ pin = false } = {}) {
    cancelLeave();
    if (pin) pinned = true;
    if (isOpen()) return;
    if (detached()) return; // Re-rendered meanwhile.
    if (current && current.panel !== panel) current.close();
    if (native) {
      try {
        panel.showPopover();
      } catch {
        return; // Not connected (re-rendered meanwhile).
      }
    } else panel.hidden = false;
    current = { panel, close };
    button.setAttribute('data-open', '');
    listen(true);
    place(button, panel);
  }
  function close() {
    if (native) {
      try {
        if (isOpen()) panel.hidePopover();
      } catch {
        // Already gone.
      }
    } else panel.hidden = true;
    closed();
  }
  const closeLater = () => {
    cancelLeave();
    leaveTimer = setTimeout(() => {
      leaveTimer = null;
      if (!pinned && globalThis.document?.activeElement !== button) close();
    }, LEAVE_DELAY);
  };
  // Hidden by the browser (e.g. removed from the page): keep our state in step.
  panel.addEventListener('toggle', (e) => {
    if (e.newState === 'closed') closed();
  });
  panel.addEventListener('pointerenter', cancelLeave);
  panel.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse' && !pinned) closeLater();
  });
  panel.addEventListener('pointerdown', () => {
    pressInPanel = true;
  });

  const button = h(
    'button',
    {
      type: 'button',
      id: buttonId,
      class: `slot-help${warn ? ' warn' : ''}`,
      'aria-label': label,
      'aria-describedby': panelId,
      // First click pins it open, the next one closes it.
      onclick: (e) => {
        e.preventDefault?.();
        if (isOpen() && pinned) close();
        else open({ pin: true });
      },
      onpointerenter: (e) => {
        if (e.pointerType === 'mouse') open();
      },
      onpointerleave: (e) => {
        if (e.pointerType === 'mouse' && !pinned) closeLater();
      },
      // Focus restored by code after a re-render (`focusQuietly`): no popover.
      onfocus: () => {
        pressInPanel = false;
        if (!quietFocus) open();
      },
      // Tab away or click elsewhere: closed; a press inside the panel (text selection): kept.
      onblur: (e) => {
        const inPanel = pressInPanel || (e?.relatedTarget != null && panel.contains(e.relatedTarget));
        pressInPanel = false;
        if (!inPanel) close();
      },
    },
    actionIcon(icon),
  );
  return { button, panel };
}
