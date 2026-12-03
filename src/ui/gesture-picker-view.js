/**
 * @module ui/gesture-picker-view
 *
 * Panel of the selected gesture (Modules tab, Gestures), with the structure
 * and classes of the Keymap key panel, and placed like it (under the
 * gestures, as the key panel under the board): the facts (`keyFactsView`:
 * title with module, gesture, direction and finger count; action with its
 * combination rendering; recognised shortcut; « both directions » and
 * « modified » badges; value read from the keyboard), then the slot card
 * (`slotCardView`: « Action » tile, ✕ to clear, modifier chips) and the row
 * « No action » / « Restore the read value » (`iconLabelView`, same icons as
 * the Keymap; « Restore both directions » when the whole axis goes back
 * together, `half.restoreBoth`). A gesture has no hold: no second card. No rule here: everything
 * comes from `gesture-picker-model.js`; the callbacks are provided by `app.js`
 * through `module-view.js`. The library itself is `actionLibraryView`.
 *
 * Public API:
 * - `gestureActionDisplay(action, { combinedKey, debug }) → { parts, short, full }`;
 * - `gestureActionView(display) → HTMLElement`: combination rendering, then the short text;
 * - `gesturePanelView(props) → HTMLElement` with `props = { cfg, ctx, picker,
 *   record, refRecord, moduleName, modified, locked, error, debug, detail,
 *   onClear(), onRevert(), onToggleModifier(mod), onInvert(inverted) }`; ids `gp-<cfg>-<slot>-…`
 *   (slot, slotclear, clear, revert, mod-<name>, invert);
 * - « Invert direction » switch (`gestureInvertView`): on a combinable axis
 *   holding a combined value, a `role=switch` button; when on (always on the
 *   Tune dial, where any combined value is experimental), an « exp. » badge
 *   (`experimentalBadgeView`: experimental, never seen written) and, in debug
 *   mode, the bytes of each half (plus a dial note on the dial);
 * - when the other direction holds part of a combined value (movement,
 *   scroll, LED: `half.clearsPartner`), a visible notice `gp-<cfg>-<slot>-clears-partner`
 *   says beforehand that a key or « No action » here clears it (also in the
 *   « Clear » tooltips);
 * - `gestureNoneView()`.
 */

import { h } from './dom.js';
import { COMBINED_ICONS, SPECIAL_ICONS, actionParts, comboView, shortcutFor } from './action-icons.js';
import { actionOf, decodeAction } from '../protocol/records.js';
import { plainActionLabel } from './format.js';
import { keyFactsView } from './views.js';
import { comboLabel } from './action-picker-model.js';
import { iconLabelView, modifierPillsView, slotCardView, slotTileView } from './action-picker-view.js';
import { usageName } from '../protocol/hid.js';
import { gestureClearStatus, gestureHalfName, gestureInvertStatus, gestureModifierStatus, partnerClearsNote } from './gesture-picker-model.js';
import { combinedBadge } from './module-editor-model.js';
import { t } from '../i18n/index.js';

/**
 * Rendering and short label of a gesture action (`[TYPE][LEN][data]`):
 * `{ parts, short, full }`. `parts` (`comboView`): modifier icons + key icon or
 * text, a recognised shortcut's icon, mouse button, no action; else the icon of
 * the combined value the half belongs to (`combinedKey`); none in debug mode
 * (the text stays). `short`: `plainActionLabel(…).main` (the full label if
 * empty): never « ? », a non-representable action keeps its short text.
 */
export function gestureActionDisplay(action, { combinedKey = null, debug = false } = {}) {
  if (!action) return { parts: null, short: '', full: '' };
  const d = decodeAction(action);
  if (debug) return { parts: null, short: d.label, full: d.label };
  const plain = plainActionLabel(d);
  let parts = actionParts(d);
  if (!parts && combinedKey && Object.hasOwn(COMBINED_ICONS, combinedKey)) parts = [{ icon: COMBINED_ICONS[combinedKey] }];
  return { parts, short: plain.main || plain.full, full: plain.full };
}

/** Action in a table cell, a note or a label: combination rendering (decorative), then the short text; full name as tooltip. */
export function gestureActionView(display) {
  return h(
    'span',
    { class: `gesture-action${display.parts ? ' has-icon' : ''}`, title: display.full !== display.short || display.parts ? display.full : null },
    comboView(display.parts),
    h('span', {}, display.short),
  );
}

/**
 * Facts of the selected half, through the Keymap's `keyFactsView`: same
 * labels (`plainActionLabel`), the combination rendering, the recognised
 * shortcut and the badges.
 */
function gestureFacts({ ctx, picker, record, refRecord, moduleName, modified, debug }) {
  const shown = gestureActionDisplay(actionOf(record), { combinedKey: ctx.gesture.combined?.key, debug });
  const read = refRecord ? gestureActionDisplay(actionOf(refRecord), { combinedKey: ctx.gesture.readCombined?.key, debug }) : null;
  const tap = picker?.tap;
  const shortcut = tap?.type === 'usage' ? shortcutFor(tap.page, tap.usage, picker.mods) : null;
  // Experimental combined value (inverted, or any value on the Tune dial): warn style.
  const combined = combinedBadge(ctx.gesture, debug);
  const badges = [
    combined ? h('span', { class: combined.warn ? 'badge warn' : 'badge ok' }, combined.text) : null,
    modified ? h('span', { class: 'badge warn' }, t('modules.badge.modified')) : null,
  ].filter(Boolean);
  return keyFactsView({
    record,
    refRecord,
    debug,
    title: t('gesturePicker.facts.title', { module: moduleName, name: gestureHalfName(ctx) }),
    badge: badges.length ? h('span', { class: 'facts-badges' }, badges) : null,
    icon: comboView(shown.parts),
    refIcon: comboView(read?.parts),
    extra: shortcut
      ? [[t('gesturePicker.facts.shortcut'), t('picker.view.shortcutDescribed', { label: shortcut.label, combo: comboLabel(shortcut.mods, usageName(tap.page, tap.usage)) })]]
      : [],
  });
}

/**
 * Small « exp. » badge: experimental feature (an inverted combined value, or
 * any combined value on the Tune dial, has never been seen written). Visible
 * « exp. », full word for screen readers, explanation as tooltip (`title`:
 * default, the inverted pair's).
 */
export function experimentalBadgeView({ title = t('gesturePicker.invert.badgeTitle') } = {}) {
  return h(
    'span',
    { class: 'badge exp', title },
    h('span', { 'aria-hidden': 'true' }, t('gesturePicker.invert.badge')),
    h('span', { class: 'visually-hidden' }, t('gesturePicker.invert.badgeFull')),
  );
}

/**
 * « Invert direction » switch of the selected axis (null when not shown: not
 * a combinable axis, or no combined value on it). The halves' labels follow
 * the bytes, so they already show the swapped actions. On an
 * `experimentalCombined` axis (Tune dial) the « exp. » badge is always shown
 * (any combined value there is experimental), with its own tooltip and, in
 * debug mode, a note.
 */
function gestureInvertView({ prefix, ctx, locked, debug, onInvert }) {
  const status = gestureInvertStatus(ctx);
  if (!status.shown) return null;
  const id = `${prefix}-invert`;
  const dial = Boolean(ctx.gesture.experimentalCombined);
  const bytes = ctx.gesture.halves.map((x) => `0x${x.slot.toString(16).padStart(2, '0')}: ${x.hex}`).join(' · ');
  return h(
    'div',
    { class: `gesture-invert${status.on ? ' on' : ''}` },
    h(
      'div',
      { class: 'gesture-invert-row' },
      h(
        'button',
        {
          type: 'button',
          role: 'switch',
          class: 'ms-switch',
          id,
          'aria-checked': String(status.on),
          'aria-labelledby': `${id}-label`,
          'aria-describedby': `${id}-desc`,
          disabled: locked || !status.ok,
          title: status.ok ? null : status.reason,
          onclick: () => onInvert?.(!status.on),
        },
        h('span', { class: 'ms-switch-thumb', 'aria-hidden': 'true' }),
      ),
      h('span', { class: 'gesture-invert-label', id: `${id}-label` }, t('gesturePicker.invert.label')),
      dial ? experimentalBadgeView({ title: t('gesturePicker.invert.badgeTitleDial') }) : status.on ? experimentalBadgeView() : null,
    ),
    h('p', { class: 'hint', id: `${id}-desc` }, t('gesturePicker.invert.description', { value: ctx.gesture.combined.label })),
    debug && dial ? h('p', { class: 'hint debug-note' }, t('gesturePicker.invert.debugNoteDial')) : null,
    debug ? h('p', { class: 'hint debug-note' }, t('gesturePicker.invert.debugNote', { bytes })) : null,
  );
}

/**
 * « Restore »: this half, or both halves of the axis when one alone would
 * leave a refused or half-swapped pair (`half.restoreBoth`): « Restore both
 * directions », usable as soon as either half is modified.
 */
function revertButton({ prefix, ctx, modified, locked, onRevert }) {
  const both = Boolean(ctx.half.restoreBoth);
  const any = both ? ctx.gesture.halves.some((x) => x.modified) : modified;
  return h(
    'button',
    {
      type: 'button',
      id: `${prefix}-revert`,
      class: 'with-icon',
      disabled: locked || !any,
      title: both ? t('gesturePicker.view.revertBothTitle') : modified ? t('picker.view.revertTitle') : t('gesturePicker.view.revertTitleSame'),
      onclick: onRevert,
    },
    iconLabelView(SPECIAL_ICONS.revert, t(both ? 'gesturePicker.view.revertBoth' : 'picker.view.revert')),
  );
}

export function gesturePanelView({ cfg, ctx, picker, record, refRecord, moduleName, modified, locked, error = null, debug = false, detail = null, onClear, onRevert, onToggleModifier, onInvert = null }) {
  const prefix = `gp-${cfg}-${ctx.slot}`;
  const clear = gestureClearStatus(ctx);
  const lockedGesture = Boolean(ctx.gesture.readonly || ctx.half.readonly);
  const name = gestureHalfName(ctx);
  const shown = gestureActionDisplay(record ? actionOf(record) : null, { combinedKey: ctx.gesture.combined?.key, debug });
  const slotName = t('gesturePicker.view.slotName');
  const isNone = picker?.tap?.type === 'none';
  const single = shown.parts?.length === 1 ? shown.parts[0] : null;
  // The other direction holds part of a combined value: a key or « No action » here clears it (said before, not only after).
  const clearsNote = lockedGesture ? null : partnerClearsNote(ctx);
  const clearTitle = [t('gesturePicker.view.clearTitle'), clearsNote].filter(Boolean).join('\n');
  return h(
    'section',
    { class: 'key-details gesture-details', id: 'gesture-details', 'aria-label': t('gesturePicker.view.panelAria', { name }) },
    record ? gestureFacts({ ctx, picker, record, refRecord, moduleName, modified, debug }) : h('h3', {}, name),
    h(
      'div',
      { class: 'key-picker gesture-panel' },
      lockedGesture
        ? h('p', { class: 'notice' }, t('gesturePicker.view.locked'))
        : ctx.half.combinedOnly
          ? h('p', { class: 'hint' }, t('gesturePicker.view.combinedOnly'))
          : picker.supported
            ? null
            : h('p', { class: 'notice' }, t(ctx.gesture.combinable ? 'gesturePicker.view.unsupportedCombinable' : 'gesturePicker.view.unsupported')),
      clearsNote ? h('p', { class: 'notice', id: `${prefix}-clears-partner` }, clearsNote) : null,
      h(
        'div',
        { class: 'slots', role: 'group', 'aria-label': t('gesturePicker.view.slotsAria') },
        slotCardView({
          slotKey: 'action',
          id: `${prefix}-slot`,
          name: slotName,
          active: true,
          tile: slotTileView({ icon: single?.icon ? { id: single.icon, layer: null } : null, shown: single?.text ?? shown.short, parts: shown.parts }),
          ariaDesc: shown.full,
          titleDesc: shown.full,
          // ✕: no action, as the Keymap « Tap » ✕ (hidden when there is nothing to clear).
          clear:
            isNone || !clear.ok
              ? null
              : { id: `${prefix}-slotclear`, aria: t('gesturePicker.view.clearAria'), title: clearTitle, disabled: locked, onClick: onClear },
          children:
            lockedGesture || ctx.half.combinedOnly
              ? null
              : modifierPillsView({ idPrefix: prefix, statusOf: (m) => gestureModifierStatus(picker, m, ctx), ariaLabel: t('gesturePicker.view.modifiersAria'), locked, onToggleModifier }),
        }),
      ),
      gestureInvertView({ prefix, ctx, locked, debug, onInvert }),
      error ? h('p', { class: 'error', role: 'alert' }, error) : null,
      h(
        'div',
        { class: 'toolbar picker-toolbar' },
        h(
          'button',
          { type: 'button', id: `${prefix}-clear`, class: 'with-icon', disabled: locked || !clear.ok, title: clear.ok ? clearTitle : clear.reason, onclick: onClear },
          iconLabelView(SPECIAL_ICONS.none, t('picker.view.none')),
        ),
        revertButton({ prefix, ctx, modified, locked, onRevert }),
      ),
      h('p', { class: 'hint' }, t(ctx.gesture.combinable ? 'gesturePicker.view.noHoldBoth' : 'gesturePicker.view.noHold')),
      detail,
    ),
  );
}

/** Placeholder of the panel when no gesture is selected (as the Keymap one with no key). */
export function gestureNoneView() {
  return h('section', { class: 'key-details gesture-details', id: 'gesture-details', 'aria-label': t('gesturePicker.view.noneAria') }, h('p', { class: 'hint' }, t('gesturePicker.view.noneSelected')));
}
