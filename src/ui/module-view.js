/**
 * @module ui/module-view
 *
 * Rendering of the Modules tab: screen modelled on NayaFlow (config list on
 * the left, editor in the centre with the Gestures and Settings tabs, a
 * "Touchpad / Track / Tune settings" block: sliders with value and Reset
 * button on the right, toggles). No logic here: values come from
 * `module-editor-model.js`, actions go up through `handlers`.
 *
 * Public API: `moduleScreenView(props) → HTMLElement` with
 * `props = { reference, target, configIndex, tab: 'settings'|'gestures', editable,
 * busy, chosenTicks, error, changed: Map<config, Set<index>>, rawView, rawOpen,
 * gestureGroup, gesturePick, gestureEdit, gestureDetailOpen, libraryView, handlers, debug }`;
 * `debug` false (normal mode): no indices, bytes or long help texts; `rawView`
 * null: no raw data. `gesturePick = { ctx, picker, error } | null`: selected
 * gesture half (`gestureContext` and picker state of `gesture-picker-model.js`);
 * `libraryView`: the action library (built by `app.js`), shown on the right of
 * the editor; `gestureEdit = { slot, ed, query, error, notice } | null`: old form
 * of the selected half, in the « Detailed editor » (debug mode only, open if
 * `gestureDetailOpen`).
 * `handlers = { onSelectConfig(i), onTab(t), onSetValue(config, index, value),
 * onReset(config, index), onRawToggle(open), onGestureGroup(key),
 * onGestureSelect(config, slot, { from }), onGestureNavigate(config, groupKey, slot),
 * onGestureModifier(config, slot, mod),
 * onGestureClear(config, slot), onGestureDetailToggle(open), onGestureApply(),
 * onGestureEditorUpdate(patch), onGestureEditorPatch(patch), onGestureEditorQuery(text),
 * onCombined(config, gestureKey, value) }`.
 * Gestures follow NayaFlow's "bindings" tab: sub-tabs per finger count (or
 * axes and buttons), one row per slot. A row is selected like a key of the
 * Keymap board (a click anywhere on the row; one button per row, ↑ ↓ between
 * rows); the panel of the selected half comes under the gestures, as the key
 * panel under the Keymap board, and a library tile applies at once.
 */

import { t } from '../i18n/index.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { hexIndex } from './format.js';
import { combinedOptions, gestureModel, moduleConfigEntries, settingRows } from './module-editor-model.js';
import { GESTURE_KINDS } from './editor-model.js';
import { actionEditorView } from './action-editor.js';
import { gestureActionDisplay, gestureActionView, gestureNoneView, gesturePanelView } from './gesture-picker-view.js';
import { gestureHalfName } from './gesture-picker-model.js';
import { gestureIllustrationSpec, gestureIllustrationView, linkGestureHover } from './gesture-illustration.js';
import { TICK_ANGLE_INDEX, angleToTicks, moduleTypeInfo, ticksToAngle } from '../model/module-settings.js';

const fmt = (row, v) => (v === null || v === undefined ? '?' : `${v}${row.def.unit ? ` ${row.def.unit}` : ''}`);
const controlId = (cfg, index, part = '') => `ms-${cfg}-${index}${part}`;

function configList({ entries, configIndex, changed, onSelectConfig, debug }) {
  return h(
    'nav',
    { class: 'module-list', 'aria-label': t('modules.list.title') },
    h('h3', { class: 'module-list-title' }, t('modules.list.title')),
    h(
      'ul',
      {},
      // Normal mode: empty configs (nothing to set) are not listed.
      entries.filter((e) => debug || e.info).map((e) => {
        const n = changed.get(e.index)?.size ?? 0;
        return h(
          'li',
          {},
          h(
            'button',
            {
              type: 'button',
              class: `module-list-item${e.index === configIndex ? ' selected' : ''}${n ? ' modified' : ''}`,
              'aria-current': e.index === configIndex ? 'true' : null,
              disabled: !e.info,
              title: !debug
                ? e.info
                  ? null
                  : t('modules.list.emptyTitle')
                : e.info
                  ? t('modules.list.typeTitle', { index: e.index, name: e.info.name })
                  : t('modules.list.emptyTitle'),
              onclick: () => onSelectConfig(e.index),
            },
            e.info ? icon(e.info.key) : h('span', { class: 'icon' }),
            h('span', {}, e.label),
            n ? h('span', { class: 'module-count' }, t('modules.list.changedCount', { count: n })) : null,
          ),
        );
      }),
    ),
  );
}

/** Normal mode: "combined value" is called "both-direction action" (one action for the whole axis). */
const combinedName = (debug) => t(debug ? 'gestures.combined.debugName' : 'gestures.combined.plainName');

/** NayaFlow notes on locked gestures, in plain words for normal mode. */
function plainGestureNote(g) {
  if (g.nayaflow === 'M1') return t('gestures.plainNote.leftClick');
  if (g.nayaflow === 'M2') return t('gestures.plainNote.rightClick');
  // Matched by gesture key: the NayaFlow text is translated.
  if (g.key === 'vertical:tune:3_fingers') return t('gestures.plainNote.ledBrightness');
  return g.nayaflow;
}

const onOff = (v) => t(v ? 'modules.state.on' : 'modules.state.off');

function resetButton({ row, cfg, disabled, onReset, debug }) {
  const read = row.readValue ?? row.readByte;
  const title =
    row.def.defaultValue !== null
      ? t(debug ? 'modules.reset.titleDefaultDebug' : 'modules.reset.titleDefaultPlain', {
          value: fmt(row, read),
          default: row.def.control === 'toggle' ? onOff(row.def.defaultValue) : fmt(row, row.def.defaultValue),
        })
      : t('modules.reset.title', { value: fmt(row, read) });
  return h(
    'button',
    {
      type: 'button',
      class: 'ms-reset',
      id: controlId(cfg, row.index, '-reset'),
      title,
      'aria-label': t('modules.reset.aria', { label: row.def.label }),
      disabled: disabled || !row.modified,
      onclick: () => onReset(cfg, row.index),
    },
    icon('reset'),
    t('modules.reset.button'),
  );
}

function settingTitle(row) {
  return h(
    'div',
    { class: 'ms-title' },
    h('span', { class: 'ms-title-text' }, row.def.icon ? icon(row.def.icon) : null, row.def.label),
    row.modified ? h('span', { class: 'badge warn' }, t('modules.badge.modified')) : null,
  );
}

function readNotes(row) {
  const notes = [];
  if (row.modified) {
    const value = row.control === 'toggle' ? onOff(row.readByte) : fmt(row, row.readValue ?? row.readByte);
    notes.push(h('p', { class: 'ms-note' }, row.readAngle !== null ? t('modules.note.readAngle', { value, angle: row.readAngle }) : t('modules.note.read', { value })));
  }
  if (row.warning) notes.push(h('p', { class: 'ms-note warn' }, t('modules.note.warning', { warning: row.warning })));
  if (row.problem) notes.push(h('p', { class: 'ms-note warn' }, t('modules.note.problem', { problem: row.problem })));
  return notes;
}

function sliderSetting({ row, cfg, disabled, handlers, debug }) {
  const isTicks = row.index === TICK_ANGLE_INDEX;
  const id = controlId(cfg, row.index);
  const valueText = (v) => (isTicks ? t('modules.slider.ticksValue', { ticks: v, angle: ticksToAngle(v) }) : String(v));
  const sliderValue = row.value === null ? row.def.min : Math.min(row.def.max, Math.max(row.def.min, row.value));
  const numberBox = h('input', {
    type: 'number',
    class: 'ms-value',
    id: controlId(cfg, row.index, '-num'),
    min: String(row.def.min),
    max: String(row.def.max),
    step: '1',
    inputmode: 'numeric',
    value: row.value === null ? '' : String(row.value),
    disabled: disabled || !row.editable,
    'aria-label': row.def.unit ? t('modules.slider.valueAriaUnit', { label: row.def.label, unit: row.def.unit }) : t('modules.slider.valueAria', { label: row.def.label }),
    onchange: (e) => handlers.onSetValue(cfg, row.index, e.target.value.trim() === '' ? NaN : Number(e.target.value)),
  });
  const angleOut = isTicks ? h('span', { class: 'ms-angle' }, row.angle === null ? '' : `= ${row.angle}°`) : null;
  const fill = (v) => `--fill: ${(((v - row.def.min) / (row.def.max - row.def.min)) * 100).toFixed(1)}%`;
  const slider = h('input', {
    type: 'range',
    style: fill(sliderValue),
    class: 'ms-slider',
    id,
    min: String(row.def.min),
    max: String(row.def.max),
    step: '1',
    value: String(sliderValue),
    disabled: disabled || !row.editable,
    'aria-label': row.def.label,
    'aria-valuetext': row.value === null ? t('modules.slider.unknown') : valueText(row.value),
    // While dragging: display only; the value is applied on release.
    oninput: (e) => {
      const v = Number(e.target.value);
      numberBox.value = String(v);
      e.target.setAttribute('style', fill(v));
      e.target.setAttribute('aria-valuetext', valueText(v));
      if (angleOut) angleOut.textContent = `= ${ticksToAngle(v)}°`;
    },
    onchange: (e) => handlers.onSetValue(cfg, row.index, Number(e.target.value)),
  });
  return h(
    'div',
    { class: `ms-setting${row.modified ? ' modified' : ''}`, role: 'group', 'aria-label': row.def.label },
    settingTitle(row),
    h('p', { class: 'ms-desc' }, row.def.description),
    h(
      'div',
      { class: 'ms-row' },
      h(
        'div',
        { class: 'ms-slider-col' },
        slider,
        h('div', { class: 'ms-bounds', 'aria-hidden': 'true' }, h('span', {}, String(row.def.min)), h('span', {}, String(row.def.max))),
      ),
      h(
        'div',
        { class: 'ms-value-col' },
        h('div', { class: 'ms-value-box' }, numberBox, row.def.unit ? h('span', { class: 'ms-unit' }, row.def.unit) : null, angleOut),
        resetButton({ row, cfg, disabled, onReset: handlers.onReset, debug }),
      ),
    ),
    isTicks && !debug ? h('p', { class: 'ms-note' }, t('modules.ticks.plainNote')) : null,
    isTicks && debug
      ? h(
          'p',
          { class: 'ms-note' },
          row.angle !== null
            ? t('modules.ticks.debugNoteAngle', { angle: row.angle, ticks: angleToTicks(row.angle) ?? '?' })
            : t('modules.ticks.debugNote', { ticks: angleToTicks(row.angle) ?? '?' }),
        )
      : null,
    readNotes(row),
  );
}

function toggleSetting({ row, cfg, disabled, handlers, debug }) {
  const on = row.byte === 1;
  const id = controlId(cfg, row.index);
  return h(
    'div',
    { class: `ms-setting${row.modified ? ' modified' : ''}` },
    settingTitle(row),
    h(
      'div',
      { class: 'ms-toggle-row' },
      h('p', { class: 'ms-desc', id: `${id}-desc` }, row.def.description),
      h(
        'div',
        { class: 'ms-toggle-col' },
        h(
          'button',
          {
            type: 'button',
            role: 'switch',
            class: 'ms-switch',
            id,
            'aria-checked': String(on),
            'aria-label': row.def.label,
            'aria-describedby': `${id}-desc`,
            disabled: disabled || !row.editable || (row.byte !== 0 && row.byte !== 1),
            onclick: () => handlers.onSetValue(cfg, row.index, on ? 0 : 1),
          },
          h('span', { class: 'ms-switch-thumb', 'aria-hidden': 'true' }),
        ),
        h('span', { class: 'ms-switch-state', 'aria-hidden': 'true' }, row.byte === null ? '?' : on || row.byte === 0 ? onOff(on) : t('modules.state.value', { value: row.byte })),
        resetButton({ row, cfg, disabled, onReset: handlers.onReset, debug }),
      ),
    ),
    readNotes(row),
  );
}

function readonlySetting({ row }) {
  return h(
    'div',
    { class: 'ms-setting readonly' },
    h('div', { class: 'ms-title' }, h('span', { class: 'ms-title-text' }, `${row.def.label} (${hexIndex(row.index)})`), h('span', { class: 'badge' }, t('modules.badge.readOnly'))),
    h('p', { class: 'ms-desc' }, t('modules.readonly.desc', { value: row.byte ?? '?' })),
  );
}

function settingsPanel({ rows, cfg, info, disabled, handlers, debug }) {
  return h(
    'div',
    { class: 'nf-group' },
    h('h4', { class: 'nf-group-title' }, info.title),
    h(
      'p',
      { class: 'hint' },
      t(debug ? 'modules.settings.hintDebug' : 'modules.settings.hintPlain'),
    ),
    h(
      'div',
      { class: 'nf-group-body' },
      rows.map((row) =>
        row.control === 'slider'
          ? sliderSetting({ row, cfg, disabled, handlers, debug })
          : row.control === 'toggle'
            ? toggleSetting({ row, cfg, disabled, handlers, debug })
            : debug
              ? readonlySetting({ row })
              : null, // non-editable setting (MODE…): debug mode only
      ),
    ),
  );
}

function combinedControls({ g, cfg, slotKey, disabled, handlers, debug }) {
  const id = `ges-${cfg}-${slotKey}-combined`;
  const name = combinedName(debug);
  return h(
    'div',
    { class: 'toolbar gesture-combined' },
    h('label', { for: id }, name),
    h(
      'select',
      {
        id,
        disabled,
        'aria-label': `${name} — ${g.label}`,
        'data-slots': g.halves.map((x) => x.slot).join(' '),
        onchange: (e) => {
          if (e.target.value) handlers.onCombined(cfg, g.key, e.target.value);
        },
      },
      h('option', { value: '', disabled: true, selected: g.combinedSelected === null }, t(debug ? 'gestures.combined.separateDebug' : 'gestures.combined.separatePlain')),
      combinedOptions().map((o) => h('option', { value: o.key, selected: o.key === g.combinedSelected }, o.label)),
    ),
  );
}

/** Old gesture form (`actionEditorView`) for the selected half: « Detailed editor », debug mode only. */
function detailedEditor({ g, cfg, slot, edit, disabled, handlers, debug, open }) {
  const half = g.halves.find((x) => x.slot === slot);
  const form =
    edit && half?.editable
      ? actionEditorView({
          ed: edit.ed,
          kinds: GESTURE_KINDS,
          query: edit.query,
          error: edit.error,
          notice: edit.notice,
          formId: `ged-${cfg}-${slot}-form`,
          unsupportedText: t(`gestures.editor.unsupported${debug ? 'Debug' : 'Plain'}${g.combinable ? 'Combinable' : ''}`, { action: half.action }),
          idPrefix: `ged-${cfg}-${slot}`,
          title: `${g.label}${half.label ? `, ${half.label}` : ''}${debug ? ` (${hexIndex(slot)})` : ''}`,
          ariaLabel: t('gestures.editor.aria', { gesture: g.label }),
          submitLabel: t('gestures.editor.apply'),
          footnote: g.kind !== 'axis' ? null : t(`gestures.editor.footnote${debug ? 'Debug' : 'Plain'}${g.combinable ? 'Combinable' : ''}`),
          onUpdate: handlers.onGestureEditorUpdate,
          onPatch: handlers.onGestureEditorPatch,
          onQuery: handlers.onGestureEditorQuery,
          onSubmit: handlers.onGestureApply,
          debug,
        })
      : null;
  const combined = g.combinable ? combinedControls({ g, cfg, slotKey: g.halves[0]?.slot ?? 'x', disabled, handlers, debug }) : null;
  if (!form && !combined) return null;
  return h(
    'details',
    { class: 'detailed-editor debug-only', open, ontoggle: (e) => handlers.onGestureDetailToggle?.(e.target.open) },
    h('summary', {}, t('app.details.detailedEditor')),
    combined,
    form,
  );
}

/** Panel of the selected half (facts, slot, chips, Clear, Restore, « Detailed editor » in debug mode). */
function gesturePanel({ reference, target, cfg, info, pick, edit, detailOpen, disabled, handlers, debug }) {
  const { ctx } = pick;
  const find = (p) => p?.moduleConfig(cfg)?.records.find((r) => r.index === ctx.slot) ?? null;
  return gesturePanelView({
    cfg,
    ctx,
    picker: pick.picker,
    record: find(target),
    refRecord: find(reference),
    moduleName: info.name,
    modified: ctx.half.modified,
    locked: disabled,
    error: pick.error,
    debug,
    detail: debug ? detailedEditor({ g: ctx.gesture, cfg, slot: ctx.slot, edit, disabled, handlers, debug, open: detailOpen }) : null,
    onClear: () => handlers.onGestureClear(cfg, ctx.slot),
    onRevert: () => handlers.onReset(cfg, ctx.slot),
    onToggleModifier: (mod) => handlers.onGestureModifier(cfg, ctx.slot, mod),
  });
}

/** Every descendant element of `node` (DOM or fake DOM). */
function allNodes(node, out = []) {
  for (const c of node.children ?? []) {
    out.push(c);
    allNodes(c, out);
  }
  return out;
}

/** Keyboard move between the rows of the gestures panel (↑ ↓, Home, End). */
function onGestureRowsKeydown(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = e.target?.closest?.('button.gesture-select');
  if (!from) return;
  const rows = [...e.currentTarget.querySelectorAll('button.gesture-select')];
  const i = rows.indexOf(from);
  let next = null;
  if (e.key === 'ArrowDown') next = rows[i + 1];
  else if (e.key === 'ArrowUp') next = rows[i - 1];
  else if (e.key === 'Home') next = rows[0];
  else if (e.key === 'End') next = rows[rows.length - 1];
  else return;
  e.preventDefault();
  next?.focus();
}

function gestureBlock({ g, cfg, selected, handlers, debug }) {
  const modified = g.halves.some((x) => x.modified);
  return h(
    'section',
    { class: `gesture-block${modified ? ' modified' : ''}${g.halves.some((x) => x.slot === selected) ? ' selected' : ''}`, 'aria-label': g.label },
    h(
      'div',
      { class: 'ms-title' },
      h('span', { class: 'ms-title-text' }, g.label),
      h(
        'span',
        {},
        g.readonly ? h('span', { class: 'badge' }, t('modules.badge.readOnly')) : null,
        g.combined
          ? h(
              'span',
              { class: 'badge ok' },
              t(`gestures.combined.badge${debug ? 'Debug' : 'Plain'}${g.combined.inverted ? 'Inverted' : ''}`, { value: g.combined.label }),
            )
          : null,
        modified ? h('span', { class: 'badge warn' }, t('modules.badge.modified')) : null,
      ),
    ),
    g.readonly
      ? h(
          'p',
          { class: 'ms-note' },
          debug
            ? g.nayaflow
              ? t('gestures.readonly.debugNayaflow', { reason: g.readonly, nayaflow: g.nayaflow })
              : t('gestures.readonly.debug', { reason: g.readonly })
            : g.nayaflow
              ? t('gestures.readonly.plainNote', { note: plainGestureNote(g) })
              : t('gestures.readonly.plain'),
        )
      : null,
    g.problems.length
      ? h(
          'p',
          { class: 'ms-note warn', role: 'alert' },
          t(debug ? 'gestures.problems.debug' : 'gestures.problems.plain', { problems: g.problems.join(t('modules.problem.separator')) }),
        )
      : null,
    g.halves.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'gesture-table' },
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                [debug ? t('gestures.table.slot') : null, g.kind === 'axis' ? t(debug ? 'gestures.table.half' : 'gestures.table.direction') : null, t('gestures.table.action')]
                  .filter(Boolean)
                  .map((x) => h('th', { scope: 'col' }, x)),
              ),
            ),
            h(
              'tbody',
              {},
              g.halves.map((x) => {
                const isSelected = x.slot === selected;
                const shown = debug ? x.action : x.plainAction;
                const name = x.label ? t('gesturePicker.view.rowHalf', { gesture: g.label, half: x.label }) : g.label;
                return h(
                  'tr',
                  { class: [x.modified ? 'modified' : null, isSelected ? 'selected' : null].filter(Boolean).join(' ') || null, 'data-gslot': String(x.slot), onclick: (e) => {
                    // The row button handles its own click: one selection per click.
                    if (!e.target.closest?.('button, a, input, select, summary')) handlers.onGestureSelect(cfg, x.slot);
                  } },
                  debug ? h('td', { class: 'mono', title: x.hex }, `${hexIndex(x.slot)} ${x.name ?? ''}`) : null,
                  g.kind === 'axis' ? h('td', {}, x.label) : null,
                  h(
                    'td',
                    {},
                    h(
                      'button',
                      {
                        type: 'button',
                        id: `ges-${cfg}-${x.slot}-select`,
                        class: 'gesture-select',
                        'aria-pressed': String(isSelected),
                        'aria-label': t(g.readonly || x.readonly ? 'gesturePicker.view.rowAriaLocked' : 'gesturePicker.view.rowAria', { name, action: shown }),
                        title: `${t('gesturePicker.view.rowTitle', { name })}\n${shown}`,
                        onclick: () => handlers.onGestureSelect(cfg, x.slot),
                      },
                      // Normal mode: icon and short label, as on the Keymap board (full label in the name and tooltip).
                      debug ? shown : gestureActionView(gestureActionDisplay(x.actionBytes, { combinedKey: g.combined?.key })),
                    ),
                    x.modified
                      ? debug
                        ? h('div', { class: 'ms-note' }, t('gestures.readFromKeyboard', { action: x.readAction }))
                        : h(
                            'div',
                            { class: 'ms-note gesture-read' },
                            // Text read by screen readers (full label); only the icon is decorative.
                            t('gesturePicker.view.readLabel'),
                            ' ',
                            gestureActionView({ ...gestureActionDisplay(x.readActionBytes, { combinedKey: g.readCombined?.key }), short: x.readPlainAction }),
                          )
                      : null,
                    x.readonly && !g.readonly
                      ? h('div', { class: 'ms-note' }, debug ? t('gestures.readonly.debug', { reason: x.readonly }) : t('gestures.readonly.plain'))
                      : null,
                    x.combinedOnly ? h('div', { class: 'ms-note' }, t(debug ? 'gestures.combinedOnly.debug' : 'gesturePicker.view.combinedOnlyRow')) : null,
                  ),
                );
              }),
            ),
          ),
        )
      : null,
  );
}

/** Clickable illustration of the displayed group (above the table), or null. */
function gestureArt({ typeByte, group, groups, cfg, selected, handlers, debug }) {
  const spec = gestureIllustrationSpec({ typeByte, group, groups });
  if (!spec || !spec.zones.length) return null;
  const halfOf = (slot) => {
    for (const grp of groups) {
      for (const gesture of grp.gestures) {
        const half = gesture.halves.find((x) => x.slot === slot);
        if (half) return { gesture, half, group: grp };
      }
    }
    return null;
  };
  /**
   * Label of a zone (legend): the combination rendering of its action
   * (modifier icons + key, shortcut, mouse, media, no action…), then its short
   * text (« Shift+Tab », « Vol+ »): never « ? ». Each direction of a two-way
   * gesture has its own label. Debug mode keeps the labels (with icons); their
   * tooltip then gives the technical label and the bytes.
   */
  const labelOf = (z) => {
    const ctx = halfOf(z.slot);
    if (!ctx) return null;
    const shown = gestureActionDisplay(ctx.half.actionBytes, { combinedKey: ctx.gesture.combined?.key });
    // A lone key without an icon (« C »): its text alone, not twice.
    const parts = shown.parts?.length === 1 && !shown.parts[0].icon ? null : shown.parts;
    return { parts, text: shown.short, title: debug ? `${ctx.half.action} · ${ctx.half.hex}` : ctx.half.plainAction };
  };
  return h(
    'div',
    { class: 'gesture-art' },
    gestureIllustrationView({
      cfg,
      spec,
      selected,
      // Track buttons: layout after a photo, numbering not confirmed (« indicative layout »).
      ariaLabel: t(spec.layout === 'track-button' ? 'gesturePicker.illustration.ariaIndicative' : 'gesturePicker.illustration.aria', { group: group.label }),
      // Same accessible name as the table row, « (locked) » included; another Track button: « go to this button ».
      label: (z) => {
        const ctx = halfOf(z.slot);
        const action = debug ? ctx.half.action : ctx.half.plainAction;
        if (z.nav) return t('gesturePicker.illustration.goTo', { button: ctx.group.label, action });
        return t(z.locked ? 'gesturePicker.view.rowAriaLocked' : 'gesturePicker.view.rowAria', { name: gestureHalfName(ctx), action });
      },
      labelOf,
      // Same path as a click on the table row (on the sub-tab first, for another Track button).
      onSelect: (z) => (z.nav ? handlers.onGestureNavigate(cfg, z.nav, z.slot) : handlers.onGestureSelect(cfg, z.slot, { from: 'zone' })),
    }),
  );
}

function gesturesPanel({ reference, target, cfg, typeByte, group, selected, panel, handlers, debug }) {
  const { groups, hidden } = gestureModel({ reference, target, configIndex: cfg });
  const current = groups.find((g) => g.key === group) ?? groups[0];
  if (!current) return h('p', { class: 'hint' }, t('gestures.none'));
  const art = gestureArt({ typeByte, group: current, groups, cfg, selected, handlers, debug });
  const body = h(
    'div',
    { id: 'module-gesture-panel', role: 'tabpanel', 'aria-labelledby': `module-gesture-tab-${current.key}`, class: 'nf-group-body' },
    art,
    current.gestures.map((g) => gestureBlock({ g, cfg, selected, handlers, debug })),
  );
  body.addEventListener('keydown', onGestureRowsKeydown);
  // Hover or focus on a row lights its zone, and the other way round.
  linkGestureHover(allNodes(body).filter((n) => n.getAttribute?.('data-gslot') != null));
  return h(
    'div',
    { class: 'gestures' },
    h(
      'p',
      { class: 'hint' },
      t(debug ? 'gesturePicker.view.hintDebug' : 'gesturePicker.view.hintPlain'),
    ),
    h(
      'div',
      { class: 'tabs nf-tabs', role: 'tablist', 'aria-label': t('gestures.groupsAria'), id: 'module-gesture-tabs' },
      groups.map((g) =>
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            id: `module-gesture-tab-${g.key}`,
            'aria-selected': String(g === current),
            'aria-controls': 'module-gesture-panel',
            tabindex: g === current ? '0' : '-1',
            onclick: () => handlers.onGestureGroup(g.key),
          },
          g.label,
          g.gestures.some((x) => x.halves.some((y) => y.modified)) ? ' ●' : '',
        ),
      ),
    ),
    body,
    panel,
    hidden.length && debug
      ? h('p', { class: 'hint' }, t('gestures.hidden', { count: hidden.length }))
      : null,
  );
}

export function moduleScreenView({
  reference,
  target,
  configIndex,
  tab,
  editable,
  busy,
  chosenTicks,
  error,
  changed,
  rawView,
  rawOpen,
  gestureGroup,
  gestureEdit = null,
  gesturePick = null,
  gestureDetailOpen = false,
  libraryView = null,
  handlers,
  debug = true,
}) {
  const entries = moduleConfigEntries(reference);
  const entry = entries.find((e) => e.index === configIndex) ?? null;
  const info = entry ? moduleTypeInfo(entry.typeByte) : null;
  const disabled = !editable || busy;
  let editor;
  if (!entry || !info) {
    editor = h('p', { class: 'hint' }, t('modules.noneSelected'));
  } else {
    const tabs = [
      ['gestures', t('modules.tabs.gestures')],
      ['settings', t('modules.tabs.settings')],
    ];
    const panelId = 'module-editor-panel';
    editor = [
      h('header', { class: 'module-editor-header' }, icon(info.key, { className: 'icon icon-lg' }), h('h3', {}, t('modules.entry.named', { name: info.name, index: entry.index }))),
      h(
        'div',
        { class: 'tabs nf-tabs', role: 'tablist', 'aria-label': t('modules.tabs.aria'), id: 'module-tabs' },
        tabs.map(([key, label]) =>
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              id: `module-tab-${key}`,
              'aria-selected': String(tab === key),
              'aria-controls': panelId,
              tabindex: tab === key ? '0' : '-1',
              onclick: () => handlers.onTab(key),
            },
            label,
          ),
        ),
      ),
      h(
        'div',
        { id: panelId, role: 'tabpanel', 'aria-labelledby': `module-tab-${tab}` },
        error ? h('p', { class: 'error', role: 'alert' }, error) : null,
        !editable
          ? h(
              'p',
              { class: 'notice' },
              t(busy ? 'modules.notice.busy' : debug ? 'modules.notice.readOnlyDebug' : 'modules.notice.readOnlyPlain'),
            )
          : null,
        tab === 'gestures'
          ? gesturesPanel({
              reference,
              target,
              cfg: configIndex,
              typeByte: entry.typeByte,
              group: gestureGroup,
              selected: gesturePick?.ctx.slot ?? null,
              panel: gesturePick ? gesturePanel({ reference, target, cfg: configIndex, info, pick: gesturePick, edit: gestureEdit, detailOpen: gestureDetailOpen, disabled, handlers, debug }) : gestureNoneView(),
              handlers,
              debug,
            })
          : settingsPanel({ rows: settingRows({ reference, target, configIndex, chosenTicks }), cfg: configIndex, info, disabled, handlers, debug }),
      ),
    ];
  }
  return h(
    'div',
    { class: 'module-screen' },
    h(
      'p',
      { class: 'hint' },
      t(debug ? 'modules.screen.hintDebug' : 'modules.screen.hintPlain'),
    ),
    h(
      'div',
      { class: `module-layout${libraryView ? ' with-library' : ''}` },
      configList({ entries, configIndex, changed, onSelectConfig: handlers.onSelectConfig, debug }),
      h('section', { class: 'module-editor', 'aria-label': t('modules.editorAria') }, editor),
      libraryView,
    ),
    rawView
      ? h(
          'details',
          { class: 'module-raw', open: rawOpen, ontoggle: (e) => handlers.onRawToggle?.(e.target.open) },
          h('summary', {}, t('modules.raw.summary')),
          rawView,
        )
      : null,
  );
}
