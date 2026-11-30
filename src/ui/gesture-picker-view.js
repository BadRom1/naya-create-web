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
 * the Keymap). A gesture has no hold: no second card. No rule here: everything
 * comes from `gesture-picker-model.js`; the callbacks are provided by `app.js`
 * through `module-view.js`. The library itself is `actionLibraryView`.
 *
 * Public API:
 * - `gestureActionDisplay(action, { combinedKey, debug }) → { parts, short, full }`;
 * - `gestureActionView(display) → HTMLElement`: combination rendering, then the short text;
 * - `gesturePanelView(props) → HTMLElement` with `props = { cfg, ctx, picker,
 *   record, refRecord, moduleName, modified, locked, error, debug, detail,
 *   onClear(), onRevert(), onToggleModifier(mod) }`; ids `gp-<cfg>-<slot>-…`
 *   (slot, slotclear, clear, revert, mod-<name>);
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
import { gestureClearStatus, gestureHalfName, gestureModifierStatus } from './gesture-picker-model.js';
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
  const combined = ctx.gesture.combined;
  const badges = [
    combined
      ? h('span', { class: 'badge ok' }, t(`gestures.combined.badge${debug ? 'Debug' : 'Plain'}${combined.inverted ? 'Inverted' : ''}`, { value: combined.label }))
      : null,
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

export function gesturePanelView({ cfg, ctx, picker, record, refRecord, moduleName, modified, locked, error = null, debug = false, detail = null, onClear, onRevert, onToggleModifier }) {
  const prefix = `gp-${cfg}-${ctx.slot}`;
  const clear = gestureClearStatus(ctx);
  const lockedGesture = Boolean(ctx.gesture.readonly || ctx.half.readonly);
  const name = gestureHalfName(ctx);
  const shown = gestureActionDisplay(record ? actionOf(record) : null, { combinedKey: ctx.gesture.combined?.key, debug });
  const slotName = t('gesturePicker.view.slotName');
  const isNone = picker?.tap?.type === 'none';
  const single = shown.parts?.length === 1 ? shown.parts[0] : null;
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
              : { id: `${prefix}-slotclear`, aria: t('gesturePicker.view.clearAria'), title: t('gesturePicker.view.clearTitle'), disabled: locked, onClick: onClear },
          children:
            lockedGesture || ctx.half.combinedOnly
              ? null
              : modifierPillsView({ idPrefix: prefix, statusOf: (m) => gestureModifierStatus(picker, m, ctx), ariaLabel: t('gesturePicker.view.modifiersAria'), locked, onToggleModifier }),
        }),
      ),
      error ? h('p', { class: 'error', role: 'alert' }, error) : null,
      h(
        'div',
        { class: 'toolbar picker-toolbar' },
        h(
          'button',
          { type: 'button', id: `${prefix}-clear`, class: 'with-icon', disabled: locked || !clear.ok, title: clear.ok ? t('gesturePicker.view.clearTitle') : clear.reason, onclick: onClear },
          iconLabelView(SPECIAL_ICONS.none, t('picker.view.none')),
        ),
        h(
          'button',
          {
            type: 'button',
            id: `${prefix}-revert`,
            class: 'with-icon',
            disabled: locked || !modified,
            title: modified ? t('picker.view.revertTitle') : t('gesturePicker.view.revertTitleSame'),
            onclick: onRevert,
          },
          iconLabelView(SPECIAL_ICONS.revert, t('picker.view.revert')),
        ),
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
