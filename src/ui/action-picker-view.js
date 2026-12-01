/**
 * @module ui/action-picker-view
 *
 * Rendering of the graphical action picker (Keymap view): panel of the chosen
 * key (« Tap » and « Hold » slots, modifier chips, buttons) and action library
 * (search, tabs, collapsible groups, tiles). No rule here: everything comes
 * from `action-picker-model.js`; the callbacks (`on…`) are provided by `app.js`.
 *
 * Public API:
 * - `keyPickerView(props) → HTMLElement` with `props = { picker, activeSlot,
 *   layer, currentLabel, modified, locked, error, debug, onSelectSlot(slot),
 *   onClearSlot(slot), onToggleModifier(mod), onSpecial(kind), onRevert() }`,
 *   plus, optionally, `doubleTap` (« Double tap » slot, after
 *   « Hold »: the `doubleTapOf` state, with `label` = read-only content text
 *   and `termNote` = debug text) and `onToggleDoubleModifier(mod)`. Without
 *   `doubleTap`, the slot is not drawn. With an editable double tap, a
 *   « Tap-hold » slot follows (slot key `'tapHold'`, ids `#kp-slot-taphold`,
 *   `#kp-clear-taphold`; the hold of the double-tap picker), and, in debug mode,
 *   `doubleTap.tapHoldNote` (the bytes). Optionally `delay` (`keyDelayOf`
 *   state) and `onDelay(ms)`: « Delay (ms) » control (number field
 *   `#kp-delay`, presets `#kp-delay-<ms>`, the read value `#kp-delay-read` when it is
 *   writable and not a fixed preset), drawn only when the key has a hold or a
 *   double tap; a hint when a term read lies outside 100..1000 ms. An empty or
 *   non-numeric entry puts the field back to the current value.
 * - `actionLibraryView(props) → HTMLElement` and `libraryBodyView(props)` (the
 *   body alone, re-rendered while typing the search without touching the
 *   field) with `props = { catalog, tab, query, closed: Set<'tab:group'>,
 *   picker, activeSlot, ctx, disabledReason, debug, onTab(key, { focus }), onQuery(text),
 *   onTile(tile), onToggleGroup(key, open) }`. Non-null `disabledReason`:
 *   every tile is disabled with this reason. Optional props, for another
 *   context than a key (module gestures): `idPrefix` (ids `<prefix>-panel`,
 *   `<prefix>-search`, `<prefix>-tab-<key>`, `<prefix>-title`; `lib` by
 *   default), `statusOf(tile) → { ok, reason }` and `isCurrent(tile)`
 *   (default: the key rules), `targetHint` (text under the search field) and
 *   `note` (`{ text, title }`: extra hint under the tabs), `draggable` (tiles
 *   can be dragged onto a board key; the drop itself is handled by the caller).
 *   A tile with `wide: true` (or a shortcut) is drawn wide, icon then label.
 *
 * Icons (`action-icons.js`): a square tile shows the icon instead of the text
 * when there is one (the label stays as tooltip and accessible name); a
 * shortcut and the panel buttons show the icon left of the label. In debug
 * mode, no icon replaces a text.
 *
 * Mod-tap (hold = a modifier): the « Hold » slot hint says so and, in debug
 * mode, a note gives the encoding.
 *
 * Accessibility: tiles use roving tabindex (a single one in the Tab order,
 * arrows to move, Home/End); incompatible tiles are `aria-disabled`
 * (focusable, reason in the name and tooltip).
 */

import { h } from './dom.js';
import { usageName } from '../protocol/hid.js';
import { toHex } from '../protocol/bytes.js';
import { EDITOR_MODIFIERS, KEY_MODIFIERS } from './editor-model.js';
import { TAPPING_TERM_MAX, TAPPING_TERM_MIN, isWritableTerm } from '../protocol/records.js';
import { SPECIAL_ICONS, actionIcon, actionIconContent, comboParts, comboView, pickerSlotIcon, tileIcon } from './action-icons.js';
import {
  MODIFIER_LABELS,
  SLOT_NAMES,
  comboLabel,
  doubleModifierStatus,
  doubleTapAvailable,
  tapHoldAvailable,
  holdAvailable,
  isModTapPicker,
  modifierStatus,
  pickerAction,
  searchTiles,
  slotView,
  specialStatus,
  tileStatus,
} from './action-picker-model.js';
import { t } from '../i18n/index.js';

// ---------------------------------------------------------------------------
// Chosen key panel
// ---------------------------------------------------------------------------

/** HID name of the tap key (for a combination label). */
const usageNameOfTap = (picker) => usageName(picker.tap.page, picker.tap.usage);

/** Panel text button: icon on the left, then the label. Shared with the gesture panel. */
export function iconLabelView(iconId, label) {
  return [actionIcon(iconId), h('span', {}, label)];
}
const iconLabel = iconLabelView;

/**
 * Description of a slot content for the tooltip and the accessible name: a
 * recognised shortcut (Ctrl+C…) gives e.g. "Copy (Ctrl+C)", else `fallback`.
 * Shared with the gesture panel (`gesture-picker-view.js`).
 */
export function slotDescription(icon, picker, fallback) {
  return icon?.shortcut ? t('picker.view.shortcutDescribed', { label: icon.shortcut.label, combo: comboLabel(icon.shortcut.mods, usageNameOfTap(picker)) }) : fallback;
}

/**
 * Tile shown in a slot: a combination (`parts` of more than one part:
 * modifier icons + key, `comboView`), else the icon, else the text (`shown`),
 * « + » when empty. Shared with the gesture panel.
 */
export function slotTileView({ icon, shown, empty = false, parts = null }) {
  if (!empty && parts?.length > 1) {
    return h('span', { class: 'tile slot-tile has-combo', 'aria-hidden': 'true' }, h('span', { class: 'tile-main' }, comboView(parts)));
  }
  const length = [...(shown ?? '')].length;
  const size = icon ? ' has-icon' : length > 9 ? ' tile-long2' : length > 4 ? ' tile-long' : '';
  return h('span', { class: `tile slot-tile${empty ? ' empty' : ''}${size}`, 'aria-hidden': 'true' }, h('span', { class: 'tile-main' }, icon ? actionIconContent(icon) : empty ? '+' : shown));
}

/**
 * Slot card of a panel (Keymap « Tap » / « Hold », gesture « Action »): the
 * select button (name and tile), the ✕ (`clear`: `{ id, aria, title, disabled,
 * onClick }` or null) and `children` (chips, hint). Shared with the gesture panel
 * so both panels have the same structure.
 */
export function slotCardView({ slotKey, id, name, active, tile, ariaDesc, titleDesc, onSelect = null, clear = null, children = null, badge = null, ariaName = name, disabled = false }) {
  // Without `onSelect` (a single slot, e.g. a gesture): same look, but not a button (no click, no aria-pressed).
  const select = onSelect
    ? h(
        'button',
        {
          type: 'button',
          id,
          class: 'slot-select',
          'aria-pressed': String(active),
          'aria-label': t(active ? 'picker.view.slotAriaActive' : 'picker.view.slotAria', { name: ariaName, desc: ariaDesc }),
          title: t(active ? 'picker.view.slotTitleActive' : 'picker.view.slotTitle', { name, desc: titleDesc }),
          onclick: onSelect,
        },
        h('span', { class: 'slot-name' }, name, badge),
        tile,
      )
    : h(
        'div',
        {
          id,
          class: 'slot-select static',
          role: 'group',
          'aria-disabled': disabled ? 'true' : null,
          'aria-label': t('picker.view.slotAria', { name: ariaName, desc: ariaDesc }),
          title: t('picker.view.slotAria', { name, desc: titleDesc }),
        },
        h('span', { class: 'slot-name' }, name, badge),
        tile,
      );
  return h(
    'div',
    { class: `slot${active ? ' active' : ''}${disabled ? ' disabled' : ''}`, dataset: { slot: slotKey } },
    h(
      'div',
      { class: 'slot-row' },
      select,
      clear
        ? h(
            'button',
            { type: 'button', id: clear.id, class: 'slot-clear', 'aria-label': clear.aria, title: clear.title, disabled: clear.disabled, onclick: clear.onClick },
            actionIcon(SPECIAL_ICONS.clear),
          )
        : null,
    ),
    children,
  );
}

function slotBlock({ slot, picker, activeSlot, currentLabel, locked, debug, onSelectSlot, onClearSlot, children = null, badge = null }) {
  const view = slotView(picker, slot, { debug });
  const active = slot === activeSlot;
  const unsupported = slot === 'tap' && !picker.supported;
  const shown = unsupported ? currentLabel : view.label;
  const name = SLOT_NAMES[slot];
  const icon = view.empty || unsupported ? null : pickerSlotIcon(picker, slot, { debug });
  // Combination without a recognised shortcut: modifier icons + key (normal mode).
  const parts = !debug && !icon && slot === 'tap' && picker.tap?.type === 'usage' && picker.mods.length ? comboParts(picker.tap.page, picker.tap.usage, picker.mods) : null;
  const described = slotDescription(icon, picker, unsupported ? currentLabel : view.title);
  return slotCardView({
    slotKey: slot,
    id: `kp-slot-${slot}`,
    name,
    active,
    tile: slotTileView({ icon, shown, empty: view.empty && !unsupported, parts }),
    ariaDesc: !unsupported && view.empty ? t('picker.view.slotEmpty') : described,
    titleDesc: described,
    onSelect: () => onSelectSlot(slot),
    badge,
    clear:
      view.empty || unsupported
        ? null
        : {
            id: `kp-clear-${slot}`,
            aria: slot === 'tap' ? t('picker.view.clearTapAria') : t('picker.view.clearHoldAria'),
            title: slot === 'tap' ? t('picker.view.clearTapTitle') : t('picker.view.clearHoldTitle'),
            disabled: locked,
            onClick: () => onClearSlot(slot),
          },
    children,
  });
}

/**
 * « Double tap » slot (TYPE 0x10 wrapper). Editable (`empty` or
 * `set`): same card as « Tap », with its own modifier chips. Otherwise a
 * static, disabled card whose tooltip and note give the reason.
 */
function doubleTapBlock({ doubleTap, activeSlot, locked, debug, onSelectSlot, onClearSlot, onToggleDoubleModifier }) {
  const name = SLOT_NAMES.double;
  const note = debug && doubleTap.termNote ? h('p', { class: 'slot-hint debug-only mono' }, doubleTap.termNote) : null;
  if (!doubleTapAvailable(doubleTap)) {
    const shown = doubleTap.status === 'unsupported' || doubleTap.status === 'locked' ? doubleTap.label ?? '?' : '';
    const desc = shown ? t('picker.view.doubleReadOnly', { label: shown, reason: doubleTap.reason }) : doubleTap.reason;
    return slotCardView({
      slotKey: 'double',
      id: 'kp-slot-double',
      name,
      active: false,
      disabled: true,
      tile: slotTileView({ shown: shown || '—', empty: false }),
      ariaDesc: desc,
      titleDesc: desc,
      children: [h('p', { class: 'slot-hint' }, doubleTap.reason), note],
    });
  }
  const picker = doubleTap.picker ?? { supported: false, tap: null, mods: [], hold: null };
  const view = slotView(picker, 'tap', { debug });
  const active = activeSlot === 'double';
  const icon = view.empty ? null : pickerSlotIcon(picker, 'tap', { debug });
  const parts = !debug && !icon && picker.tap?.type === 'usage' && picker.mods.length ? comboParts(picker.tap.page, picker.tap.usage, picker.mods) : null;
  const described = slotDescription(icon, picker, view.title);
  return slotCardView({
    slotKey: 'double',
    id: 'kp-slot-double',
    name,
    active,
    tile: slotTileView({ icon, shown: view.label, empty: view.empty, parts }),
    ariaDesc: view.empty ? t('picker.view.slotEmpty') : described,
    titleDesc: described,
    onSelect: () => onSelectSlot('double'),
    // Clearing the double tap clears its tap-hold too (a tap-hold is never written alone): the tooltip says so.
    clear: view.empty
      ? null
      : {
          id: 'kp-clear-double',
          aria: t('picker.view.clearDoubleAria'),
          title: picker.hold === null || picker.hold === undefined ? t('picker.view.clearDoubleTitle') : t('picker.view.clearDoubleWithTapHoldTitle'),
          disabled: locked,
          onClick: () => onClearSlot('double'),
        },
    children: [
      modifierPillsView({
        idPrefix: 'kp-dt',
        statusOf: (m) => doubleModifierStatus(doubleTap, m),
        ariaLabel: t('picker.view.doubleModifiersAria'),
        locked,
        onToggleModifier: onToggleDoubleModifier,
        modifiers: KEY_MODIFIERS,
      }),
      h('p', { class: 'slot-hint' }, view.empty ? t('picker.view.doubleHintEmpty') : t('picker.view.doubleHint')),
      note,
    ],
  });
}

/**
 * « Tap-hold » slot: the hold of the double-tap picker, same tiles as « Hold ».
 * Drawn only with an editable double tap; its icon next to the name.
 */
function tapHoldBlock({ doubleTap, activeSlot, locked, debug, onSelectSlot, onClearSlot }) {
  const picker = doubleTap.picker ?? { supported: false, tap: null, mods: [], hold: null };
  const view = slotView(picker, 'hold', { debug });
  const icon = view.empty ? null : pickerSlotIcon(picker, 'hold', { debug });
  const badge = actionIcon('tap-hold', { className: 'action-icon slot-name-icon' });
  const note = debug && doubleTap.tapHoldNote ? h('p', { class: 'slot-hint debug-only mono' }, doubleTap.tapHoldNote) : null;
  return slotCardView({
    slotKey: 'tapHold',
    id: 'kp-slot-taphold',
    name: SLOT_NAMES.tapHold,
    active: activeSlot === 'tapHold',
    tile: slotTileView({ icon, shown: view.label, empty: view.empty }),
    ariaDesc: view.empty ? t('picker.view.slotEmpty') : view.title,
    titleDesc: view.title,
    onSelect: () => onSelectSlot('tapHold'),
    badge,
    clear: view.empty ? null : { id: 'kp-clear-taphold', aria: t('picker.view.clearTapHoldAria'), title: t('picker.view.clearTapHoldTitle'), disabled: locked, onClick: () => onClearSlot('tapHold') },
    children: [h('p', { class: 'slot-hint' }, view.empty ? t('picker.view.tapHoldHintEmpty') : t('picker.view.tapHoldHint')), note],
  });
}

/**
 * Ctrl, Shift, Alt and Win chips. Shared with the gesture panel:
 * `idPrefix` (ids `<prefix>-mod-<name>`), `statusOf(mod) → { ok, pressed, reason }`,
 * `ariaLabel` (group name), `locked` (operation in progress, read-only),
 * `modifiers` (offered chips: left ones by default; a key also gets the right
 * ones).
 */
export function modifierPillsView({ idPrefix, statusOf, ariaLabel, locked, onToggleModifier, modifiers = EDITOR_MODIFIERS }) {
  return h(
    'div',
    { class: 'mod-pills', role: 'group', 'aria-label': ariaLabel },
    h('span', { class: 'mod-plus', 'aria-hidden': 'true' }, '+'),
    modifiers.map((m) => {
      const s = statusOf(m);
      const usable = s.ok && !locked;
      const label = MODIFIER_LABELS[m];
      return h(
        'button',
        {
          type: 'button',
          id: `${idPrefix}-mod-${m}`,
          class: 'pill',
          'aria-pressed': String(s.pressed),
          'aria-disabled': usable ? null : 'true',
          'aria-label': usable ? label : t('picker.view.pillUnavailable', { label, reason: s.reason ?? t('picker.view.busy') }),
          title: `${usable ? t(s.pressed ? 'picker.view.pillRemove' : 'picker.view.pillAdd', { label }) : s.reason ?? t('picker.view.busyTitle')}`,
          onclick: () => {
            if (usable) onToggleModifier(m);
          },
        },
        label,
      );
    }),
  );
}

/** « Hold » slot: a layer (MO) or a modifier (mod-tap: hint, debug encoding note). */
function holdBlock(common) {
  const { picker, debug } = common;
  const modTap = isModTapPicker(picker);
  const hint = picker.hold === null || picker.hold === undefined ? t('picker.view.holdHintEmpty') : modTap ? t('picker.view.holdHintMod') : t('picker.view.holdHint');
  let note = null;
  if (modTap && debug) {
    try {
      note = h('p', { class: 'slot-hint debug-only mono' }, t('picker.view.modTapNote', { hex: toHex(pickerAction(picker, {})) }));
    } catch {
      note = null;
    }
  }
  return slotBlock({
    ...common,
    slot: 'hold',
    children: [h('p', { class: 'slot-hint' }, hint), note],
  });
}

/** Quick delay values offered under the field (ms). */
export const DELAY_PRESETS = Object.freeze([150, 200, 250, 300]);

/** « Delay (ms) » control of a key with a hold and/or a double tap (see the module header). */
function delayBlock({ delay, locked, debug, onDelay }) {
  const disabled = locked || !delay.editable;
  const commit = (value) => {
    if (!disabled) onDelay(value);
  };
  // Empty or not a number: the field silently goes back to the current value.
  const commitField = (input) => {
    const ms = input.value.trim() === '' ? Number.NaN : Number(input.value);
    if (Number.isFinite(ms)) commit(ms);
    else input.value = delay.value === null ? '' : String(delay.value);
  };
  // « Read » preset: only a writable value that is not already a fixed preset.
  const showRead = delay.readValue !== null && isWritableTerm(delay.readValue) && !DELAY_PRESETS.includes(delay.readValue);
  const preset = (ms, id, label, title) =>
    h(
      'button',
      { type: 'button', id, class: 'pill', 'aria-pressed': String(delay.value === ms), disabled, title, onclick: () => commit(ms) },
      label,
    );
  const dash = (x) => (x === null ? '—' : x);
  // A term read outside 100..1000 ms: the key is edited again once a new delay is chosen (editable delay only).
  const outOfRange = delay.editable ? [delay.terms.wire, delay.terms.hold, delay.terms.shadow].find((x) => x !== null && !isWritableTerm(x)) : undefined;
  const hints = [
    delay.hold ? t('picker.view.delayHintHold') : null,
    delay.double ? t('picker.view.delayHintDouble') : null,
    t('picker.view.delayRange', { min: TAPPING_TERM_MIN, max: TAPPING_TERM_MAX }),
  ].filter(Boolean);
  const terms = { wire: dash(delay.terms.wire), hold: dash(delay.terms.hold), shadow: dash(delay.terms.shadow) };
  return h(
    'div',
    { class: 'slot delay', role: 'group', 'aria-label': t('picker.view.delayGroupAria') },
    h(
      'div',
      { class: 'slot-row' },
      h('label', { for: 'kp-delay', class: 'slot-name' }, t('picker.view.delayLabel')),
      h('input', {
        type: 'number',
        id: 'kp-delay',
        class: 'delay-input',
        min: TAPPING_TERM_MIN,
        max: TAPPING_TERM_MAX,
        step: 10,
        inputmode: 'numeric',
        value: delay.value === null ? '' : String(delay.value),
        disabled,
        'aria-describedby': 'kp-delay-hint',
        // Committed on « change » (Enter or leaving the field), never while typing.
        onchange: (e) => commitField(e.target),
      }),
    ),
    h(
      'div',
      { class: 'mod-pills delay-presets', role: 'group', 'aria-label': t('picker.view.delayPresetsAria') },
      DELAY_PRESETS.map((ms) => preset(ms, `kp-delay-${ms}`, t('picker.view.delayPreset', { ms }), t('picker.view.delayPresetTitle', { ms }))),
      showRead
        ? preset(delay.readValue, 'kp-delay-read', t('picker.view.delayPresetRead', { ms: delay.readValue }), t('picker.view.delayPresetReadTitle', { ms: delay.readValue }))
        : null,
    ),
    h('p', { class: 'slot-hint', id: 'kp-delay-hint' }, hints.join(' ')),
    outOfRange === undefined ? null : h('p', { class: 'slot-hint' }, t('picker.view.delayOutOfRange', { value: outOfRange, min: TAPPING_TERM_MIN, max: TAPPING_TERM_MAX })),
    delay.editable ? null : h('p', { class: 'slot-hint' }, delay.reason),
    debug && !delay.consistent ? h('p', { class: 'slot-hint debug-only' }, t('picker.view.delayMismatch', terms)) : null,
    debug ? h('p', { class: 'slot-hint debug-only mono' }, t('picker.view.delayNote', terms)) : null,
  );
}

export function keyPickerView({
  picker,
  activeSlot,
  layer,
  currentLabel,
  modified,
  locked,
  error = null,
  debug = false,
  onSelectSlot,
  onClearSlot,
  onToggleModifier,
  onSpecial,
  onRevert,
  doubleTap = null,
  onToggleDoubleModifier = () => {},
  delay = null,
  onDelay = () => {},
}) {
  const trans = specialStatus('trans', { layer });
  const common = { picker, activeSlot, currentLabel, locked, debug, onSelectSlot, onClearSlot };
  return h(
    'div',
    { class: 'key-picker' },
    picker.supported ? null : h('p', { class: 'notice' }, t('picker.view.unsupported')),
    h(
      'div',
      { class: 'slots', role: 'group', 'aria-label': t('picker.view.slotsAria') },
      slotBlock({
        ...common,
        slot: 'tap',
        children: modifierPillsView({ idPrefix: 'kp', statusOf: (m) => modifierStatus(picker, m), ariaLabel: t('picker.view.modifiersAria'), locked, onToggleModifier, modifiers: KEY_MODIFIERS }),
      }),
      holdAvailable(picker) ? holdBlock(common) : null,
      doubleTap ? doubleTapBlock({ doubleTap, activeSlot, locked, debug, onSelectSlot, onClearSlot, onToggleDoubleModifier }) : null,
      doubleTap && tapHoldAvailable(doubleTap) ? tapHoldBlock({ doubleTap, activeSlot, locked, debug, onSelectSlot, onClearSlot }) : null,
      delay?.available ? delayBlock({ delay, locked, debug, onDelay }) : null,
    ),
    error ? h('p', { class: 'error', role: 'alert' }, error) : null,
    h(
      'div',
      { class: 'toolbar picker-toolbar' },
      h(
        'button',
        {
          type: 'button',
          id: 'kp-trans',
          class: 'with-icon',
          disabled: locked || !trans.ok,
          title: trans.ok ? t('picker.view.transTitle') : trans.reason,
          onclick: () => onSpecial('trans'),
        },
        iconLabel(SPECIAL_ICONS.trans, t('picker.view.trans')),
      ),
      h('button', { type: 'button', id: 'kp-none', class: 'with-icon', disabled: locked, title: t('picker.view.noneTitle'), onclick: () => onSpecial('none') }, iconLabel(SPECIAL_ICONS.none, t('picker.view.none'))),
      h(
        'button',
        {
          type: 'button',
          id: 'ed-revert-key',
          class: 'with-icon',
          disabled: locked || !modified,
          title: modified ? t('picker.view.revertTitle') : t('picker.view.revertTitleSame'),
          onclick: onRevert,
        },
        iconLabel(SPECIAL_ICONS.revert, t('picker.view.revert')),
      ),
    ),
    !trans.ok ? h('p', { class: 'hint' }, trans.reason) : null,
  );
}

// ---------------------------------------------------------------------------
// Action library
// ---------------------------------------------------------------------------

function sameTap(picker, activeSlot, t) {
  // « Double tap » / « Tap-hold » slots: `picker` is then the double-tap picker (tap = double tap, hold = tap-hold).
  if (activeSlot === 'double') return sameTap({ ...picker, hold: null }, 'tap', t);
  if (activeSlot === 'tapHold') return sameTap(picker, 'hold', t);
  if (activeSlot === 'hold') {
    if (t.type === 'usage') return isModTapPicker(picker) && usageName(t.page, t.usage) === picker.hold;
    return t.type === 'layer' && (t.action ?? 'mo') === 'mo' && picker.hold === t.layer;
  }
  const tap = picker?.tap;
  if (!tap) return false;
  if (t.type === 'usage') return tap.type === 'usage' && tap.page === t.page && tap.usage === t.usage && (picker.hold === null || picker.hold === undefined);
  if (t.type === 'layer') return tap.type === 'layer' && tap.layer === t.layer && (tap.action ?? 'mo') === (t.action ?? 'mo');
  if (t.type === 'shortcut') return tap.type === 'usage' && tap.usage === t.usage && picker.mods.join() === t.mods.join();
  return false;
}

function tileButton(tile, { picker, activeSlot, ctx, disabledReason, debug, onTile, statusOf = null, isCurrent = null, groupLabel = null, draggable = false }) {
  const s = disabledReason ? { ok: false, reason: disabledReason } : statusOf ? statusOf(tile) : tileStatus(picker, tile, activeSlot, ctx);
  const current = !disabledReason && (isCurrent ? isCurrent(tile) : sameTap(picker, activeSlot, tile));
  const wide = tile.type === 'shortcut' || Boolean(tile.wide);
  // Square tile: the icon replaces the text (the label stays as tooltip and accessible name);
  // shortcut (wide tile): icon on the left, then the label and the combination.
  const icon = tileIcon(tile, { debug });
  const length = [...tile.label].length;
  const size = wide ? '' : icon ? ' has-icon' : length > 11 ? ' tile-long3' : length > 6 ? ' tile-long2' : length > 3 ? ' tile-long' : '';
  const title = [`${tile.title}${groupLabel ? ` · ${groupLabel}` : ''}`, debug ? tile.code : null, s.ok ? null : s.reason].filter(Boolean).join('\n');
  return h(
    'button',
    {
      type: 'button',
      class: `tile${wide ? ' wide' : ''}${size}${current ? ' current' : ''}`,
      dataset: { tile: tile.id },
      tabindex: '-1',
      'aria-disabled': s.ok ? null : 'true',
      'aria-current': current ? 'true' : null,
      // Drag and drop onto a board key (Keymap library only): independent of the selected key.
      draggable: draggable ? 'true' : null,
      'aria-label': [tile.title, debug ? tile.code : null, current ? t('picker.view.tileCurrent') : null, s.ok ? null : t('picker.view.unavailable', { reason: s.reason })].filter(Boolean).join(', '),
      title,
      onclick: () => {
        if (s.ok) onTile(tile);
      },
    },
    wide
      ? [
          icon ? actionIconContent(icon) : null,
          h('span', { class: 'tile-text' }, h('span', { class: 'tile-main' }, tile.label), tile.sub ? h('span', { class: 'tile-sub' }, tile.sub) : null),
        ]
      : [h('span', { class: 'tile-main' }, icon ? actionIconContent(icon) : tile.label), tile.sub ? h('span', { class: 'tile-sub' }, tile.sub) : null],
  );
}

/** Keyboard navigation between visible tiles (arrows, Home, End). */
function onTilesKeydown(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = e.target?.closest?.('button.tile[data-tile]');
  if (!from) return;
  const root = e.currentTarget;
  const tiles = [...root.querySelectorAll('button.tile[data-tile]')].filter((b) => b.getClientRects().length);
  const i = tiles.indexOf(from);
  if (i < 0) return;
  let next = null;
  if (e.key === 'ArrowRight') next = tiles[i + 1];
  else if (e.key === 'ArrowLeft') next = tiles[i - 1];
  else if (e.key === 'Home') next = tiles[0];
  else if (e.key === 'End') next = tiles[tiles.length - 1];
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // Adjacent row: the tile whose centre is horizontally closest.
    const r = from.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const down = e.key === 'ArrowDown';
    const candidates = tiles.filter((b) => {
      const q = b.getBoundingClientRect();
      return down ? q.top >= r.bottom - 1 : q.bottom <= r.top + 1;
    });
    if (candidates.length) {
      const rowTop = down ? Math.min(...candidates.map((b) => b.getBoundingClientRect().top)) : Math.max(...candidates.map((b) => b.getBoundingClientRect().top));
      const row = candidates.filter((b) => Math.abs(b.getBoundingClientRect().top - rowTop) < 2);
      next = row.reduce((best, b) => {
        const q = b.getBoundingClientRect();
        const d = Math.abs(q.left + q.width / 2 - cx);
        return !best || d < best.d ? { b, d } : best;
      }, null)?.b;
    }
  } else return;
  e.preventDefault();
  if (next) {
    setRovingTile(root, next);
    next.focus();
  }
}

function setRovingTile(root, tile) {
  for (const b of root.querySelectorAll('button.tile[data-tile]')) b.setAttribute('tabindex', b === tile ? '0' : '-1');
}

function onTilesFocusin(e) {
  const t = e.target?.closest?.('button.tile[data-tile]');
  if (t) setRovingTile(e.currentTarget, t);
}

function grid(tiles, opts, extra = {}) {
  return h('div', { class: 'tile-grid', role: 'group', ...extra }, tiles.map((t) => tileButton(t, { ...opts, groupLabel: opts.showGroup ? opts.groupOf(t) : null })));
}

/** Library body: the tab's groups, or the search results. */
export function libraryBodyView(props) {
  const { catalog, tab, query, closed, onToggleGroup, idPrefix = 'lib' } = props;
  const results = searchTiles(catalog, query);
  const groupLabels = new Map(catalog.tabs.flatMap((t) => t.groups.map((g) => [`${t.key}:${g.key}`, g.label])));
  const groupOf = (t) => groupLabels.get(`${t.tab}:${t.group}`);
  const body = h(
    'div',
    { id: `${idPrefix}-panel`, class: 'library-body', role: query.trim() ? 'region' : 'tabpanel', 'aria-labelledby': query.trim() ? null : `${idPrefix}-tab-${tab}`, 'aria-label': query.trim() ? t('picker.view.searchResults') : null },
    query.trim()
      ? [
          h('p', { class: 'hint library-count', role: 'status' }, results.length ? t('picker.view.resultCount', { count: results.length }) : t('picker.view.noResult')),
          results.length ? grid(results, { ...props, showGroup: true, groupOf }, { 'aria-label': t('picker.view.results') }) : null,
        ]
      : (catalog.tabs.find((t) => t.key === tab) ?? catalog.tabs[0]).groups.map((g) => {
          const key = `${tab}:${g.key}`;
          return h(
            'details',
            { class: 'tile-group', open: !closed.has(key), ontoggle: (e) => onToggleGroup(key, e.target.open) },
            h('summary', {}, g.label, h('span', { class: 'group-count' }, ` (${g.tiles.length})`)),
            g.tiles.length ? grid(g.tiles, props, { 'aria-label': g.label }) : h('p', { class: 'hint' }, t('picker.view.noLayer')),
          );
        }),
  );
  body.addEventListener('keydown', onTilesKeydown);
  body.addEventListener('focusin', onTilesFocusin);
  // Single tab stop: the current tile, else the first usable one, else the first.
  const tiles = [...body.querySelectorAll('button.tile[data-tile]')];
  const first = tiles.find((b) => b.classList.contains('current')) ?? tiles.find((b) => !b.hasAttribute('aria-disabled')) ?? tiles[0];
  if (first) first.setAttribute('tabindex', '0');
  return body;
}

export function actionLibraryView(props) {
  const { catalog, tab, query, onTab, onQuery, debug, activeSlot, idPrefix = 'lib', targetHint = null, note = null } = props;
  const tabs = catalog.tabs;
  const onTabKeydown = (e) => {
    const keys = tabs.map((t) => t.key);
    const i = keys.indexOf(tab);
    let next = null;
    if (e.key === 'ArrowRight') next = keys[(i + 1) % keys.length];
    else if (e.key === 'ArrowLeft') next = keys[(i - 1 + keys.length) % keys.length];
    else if (e.key === 'Home') next = keys[0];
    else if (e.key === 'End') next = keys[keys.length - 1];
    if (!next) return;
    e.preventDefault();
    onTab(next, { focus: true });
  };
  return h(
    'div',
    { class: 'library' },
    h(
      'div',
      { class: 'library-head' },
      h('h3', { id: `${idPrefix}-title` }, t('picker.view.libraryTitle')),
      h('input', {
        type: 'search',
        id: `${idPrefix}-search`,
        value: query,
        placeholder: t('picker.view.searchPlaceholder'),
        autocomplete: 'off',
        'aria-label': debug ? t('picker.view.searchAriaDebug') : t('picker.view.searchAria'),
        oninput: (e) => onQuery(e.target.value),
      }),
    ),
    h(
      'p',
      { class: 'hint library-target' },
      targetHint ??
        (activeSlot === 'hold'
          ? t('picker.view.targetHold')
          : activeSlot === 'double'
            ? t('picker.view.targetDouble')
            : activeSlot === 'tapHold'
              ? t('picker.view.targetTapHold')
              : t('picker.view.targetTap')),
    ),
    h(
      'div',
      { class: 'tabs library-tabs', role: 'tablist', 'aria-label': t('picker.view.tabsAria'), onkeydown: onTabKeydown },
      tabs.map((tb) =>
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            id: `${idPrefix}-tab-${tb.key}`,
            'aria-selected': String(!query.trim() && tb.key === tab),
            'aria-controls': `${idPrefix}-panel`,
            tabindex: tb.key === tab ? '0' : '-1',
            onclick: () => onTab(tb.key, { focus: false }),
          },
          tb.label,
        ),
      ),
    ),
    note ? h('p', { class: 'hint library-note', title: note.title ?? null }, note.text) : null,
    libraryBodyView(props),
    tab === 'shortcuts' && !query.trim()
      ? h('p', { class: 'hint' }, t('picker.view.shortcutsHint'))
      : null,
  );
}
