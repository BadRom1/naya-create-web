/**
 * @module ui/module-view
 *
 * Rendu de l'onglet « Modules » : écran repris de NayaFlow (liste des
 * configurations à gauche, éditeur au centre avec les onglets « Gestes » et
 * « Réglages », un bloc « Réglages du Touchpad / Track / Tune » : curseurs,
 * valeur et bouton Reset à droite, interrupteurs). Aucune logique ici : les
 * valeurs viennent de `module-editor-model.js`, les actions remontent par
 * `handlers`.
 *
 * API publique : `moduleScreenView(props) → HTMLElement` avec
 * `props = { reference, target, configIndex, tab: 'settings'|'gestures', editable,
 * busy, chosenTicks, error, changed: Map<config, Set<index>>, rawView, rawOpen,
 * gestureGroup, gestureEdit: { slot, ed, query, error } | null, handlers, debug }` ;
 * `debug` faux (mode normal) : ni index, ni octets, ni aides longues ; `rawView`
 * null : pas de données brutes.
 * `handlers = { onSelectConfig(i), onTab(t), onSetValue(config, index, valeur),
 * onReset(config, index), onRawToggle(open), onGestureGroup(clé),
 * onGestureEdit(config, slot), onGestureClose(), onGestureApply(),
 * onGestureEditorUpdate(patch), onGestureEditorPatch(patch), onGestureEditorQuery(texte),
 * onGestureClear(config, slot), onCombined(config, gestureKey, valeur) }`.
 * Les gestes reprennent l'onglet « bindings » de NayaFlow : sous-onglets par
 * nombre de doigts (ou axes et boutons), une ligne par emplacement, sélecteur
 * « Valeur combinée » (catalogue de NayaFlow) sur un axe combinable, et le
 * sélecteur d'action de l'éditeur de touche.
 */

import { t } from '../i18n/index.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { hexIndex } from './format.js';
import { combinedOptions, gestureModel, moduleConfigEntries, settingRows } from './module-editor-model.js';
import { GESTURE_KINDS } from './editor-model.js';
import { actionEditorView } from './action-editor.js';
import { TICK_ANGLE_INDEX, angleToTicks, moduleTypeInfo, ticksToAngle } from '../model/module-settings.js';
import { withIcon } from './button-icons.js';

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
      // Mode normal : les configs vides (rien à régler) ne sont pas listées.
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

/** Mode normal : « valeur combinée » se dit « action des deux sens » (une action pour l'axe entier). */
const combinedName = (debug) => t(debug ? 'gestures.combined.debugName' : 'gestures.combined.plainName');

/** Notes de NayaFlow sur les gestes verrouillés, en clair pour le mode normal. */
function plainGestureNote(g) {
  if (g.nayaflow === 'M1') return t('gestures.plainNote.leftClick');
  if (g.nayaflow === 'M2') return t('gestures.plainNote.rightClick');
  // Repérée par la clé du geste : le texte de NayaFlow est traduit.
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
    // Pendant le glissement : affichage seulement ; la valeur est appliquée au relâchement.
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
              : null, // réglage non modifiable (MODE…) : mode debug seulement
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

function gestureBlock({ g, cfg, edit, disabled, handlers, debug }) {
  const slotKey = g.halves[0]?.slot ?? 'x';
  const modified = g.halves.some((x) => x.modified);
  const editing = edit && g.halves.some((x) => x.slot === edit.slot) ? edit : null;
  return h(
    'section',
    { class: `gesture-block${modified ? ' modified' : ''}`, 'aria-label': g.label },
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
    g.combinable ? combinedControls({ g, cfg, slotKey, disabled, handlers, debug }) : null,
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
                [
                  debug ? t('gestures.table.slot') : null,
                  g.kind === 'axis' ? t(debug ? 'gestures.table.half' : 'gestures.table.direction') : null,
                  t('gestures.table.action'),
                  '',
                ]
                  .filter(Boolean)
                  .map((x) => h('th', { scope: 'col' }, x)),
              ),
            ),
            h(
              'tbody',
              {},
              g.halves.map((x) =>
                h(
                  'tr',
                  { class: x.modified ? 'modified' : null },
                  debug ? h('td', { class: 'mono', title: x.hex }, `${hexIndex(x.slot)} ${x.name ?? ''}`) : null,
                  g.kind === 'axis' ? h('td', {}, x.label) : null,
                  h(
                    'td',
                    {},
                    debug ? x.action : x.plainAction,
                    x.modified ? h('div', { class: 'ms-note' }, t('gestures.readFromKeyboard', { action: debug ? x.readAction : x.readPlainAction })) : null,
                    x.readonly && !g.readonly
                      ? h('div', { class: 'ms-note' }, debug ? t('gestures.readonly.debug', { reason: x.readonly }) : t('gestures.readonly.plain'))
                      : null,
                    x.combinedOnly ? h('div', { class: 'ms-note' }, t(debug ? 'gestures.combinedOnly.debug' : 'gestures.combinedOnly.plain')) : null,
                  ),
                  h(
                    'td',
                    { class: 'gesture-actions' },
                    x.editable
                      ? [
                          h(
                            'button',
                            {
                              type: 'button',
                              id: `ges-${cfg}-${x.slot}-edit`,
                              class: 'with-icon',
                              'aria-label': x.label ? t('gestures.edit.ariaHalf', { gesture: g.label, half: x.label }) : t('gestures.edit.aria', { gesture: g.label }),
                              'aria-expanded': String(editing?.slot === x.slot),
                              'aria-controls': `ged-${cfg}-${x.slot}-form`,
                              disabled,
                              onclick: () => handlers.onGestureEdit(cfg, x.slot),
                            },
                            withIcon('edit', t('gestures.edit.button')),
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              id: `ges-${cfg}-${x.slot}-clear`,
                              class: 'with-icon',
                              'aria-label': x.label ? t('gestures.clear.ariaHalf', { gesture: g.label, half: x.label }) : t('gestures.clear.aria', { gesture: g.label }),
                              disabled,
                              onclick: () => handlers.onGestureClear(cfg, x.slot),
                            },
                            withIcon('erase', t('gestures.clear.button')),
                          ),
                        ]
                      : null,
                    x.modified
                      ? h(
                          'button',
                          {
                            type: 'button',
                            class: 'ms-reset',
                            id: `ges-${cfg}-${x.slot}-reset`,
                            title: debug
                              ? t('gestures.reset.titleDebug', { action: x.readAction, hex: x.readHex })
                              : t('gestures.reset.titlePlain', { action: x.readPlainAction }),
                            'aria-label': x.label ? t('gestures.reset.ariaHalf', { gesture: g.label, half: x.label }) : t('gestures.reset.aria', { gesture: g.label }),
                            disabled,
                            onclick: () => handlers.onReset(cfg, x.slot),
                          },
                          icon('reset'),
                          t('modules.reset.button'),
                        )
                      : null,
                  ),
                ),
              ),
            ),
          ),
        )
      : null,
    editing
      ? actionEditorView({
          ed: editing.ed,
          kinds: GESTURE_KINDS,
          query: editing.query,
          error: editing.error,
          notice: editing.notice,
          formId: `ged-${cfg}-${editing.slot}-form`,
          unsupportedText: t(`gestures.editor.unsupported${debug ? 'Debug' : 'Plain'}${g.combinable ? 'Combinable' : ''}`, {
            action: g.halves.find((x) => x.slot === editing.slot)?.action,
          }),
          idPrefix: `ged-${cfg}-${editing.slot}`,
          title: `${g.label}${g.halves.find((x) => x.slot === editing.slot)?.label ? `, ${g.halves.find((x) => x.slot === editing.slot).label}` : ''}${debug ? ` (${hexIndex(editing.slot)})` : ''}`,
          ariaLabel: t('gestures.editor.aria', { gesture: g.label }),
          submitLabel: t('gestures.editor.apply'),
          footnote: g.kind !== 'axis' ? null : t(`gestures.editor.footnote${debug ? 'Debug' : 'Plain'}${g.combinable ? 'Combinable' : ''}`),
          onUpdate: handlers.onGestureEditorUpdate,
          onPatch: handlers.onGestureEditorPatch,
          onQuery: handlers.onGestureEditorQuery,
          onSubmit: handlers.onGestureApply,
          extra: h('button', { type: 'button', id: `ged-${cfg}-${editing.slot}-cancel`, class: 'with-icon', onclick: handlers.onGestureClose }, withIcon('close', t('gestures.editor.close'))),
          debug,
        })
      : null,
  );
}

function gesturesPanel({ reference, target, cfg, group, edit, disabled, handlers, debug }) {
  const { groups, hidden } = gestureModel({ reference, target, configIndex: cfg });
  const current = groups.find((g) => g.key === group) ?? groups[0];
  if (!current) return h('p', { class: 'hint' }, t('gestures.none'));
  return h(
    'div',
    { class: 'gestures' },
    h(
      'p',
      { class: 'hint' },
      t(debug ? 'gestures.hintDebug' : 'gestures.hintPlain'),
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
    h(
      'div',
      { id: 'module-gesture-panel', role: 'tabpanel', 'aria-labelledby': `module-gesture-tab-${current.key}`, class: 'nf-group-body' },
      current.gestures.map((g) => gestureBlock({ g, cfg, edit, disabled, handlers, debug })),
    ),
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
  gestureEdit,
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
          ? gesturesPanel({ reference, target, cfg: configIndex, group: gestureGroup, edit: gestureEdit, disabled, handlers, debug })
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
      { class: 'module-layout' },
      configList({ entries, configIndex, changed, onSelectConfig: handlers.onSelectConfig, debug }),
      h('section', { class: 'module-editor', 'aria-label': t('modules.editorAria') }, editor),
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
