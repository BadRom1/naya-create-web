/**
 * @module ui/action-editor
 *
 * Action selector shared by the key editor (Keymap tab) and the module
 * gesture editor (Modules tab): action kind, layer, HID key with search,
 * modifiers, mouse button. The offered kinds come from `editor-model.js`
 * (`kindsForLayer` for a key, `GESTURE_KINDS` for a gesture); the action is
 * built by `buildAction`, this is only the form.
 *
 * Public API: `actionEditorView(props) → HTMLFormElement | null` (null when
 * `ed` is missing) with
 * `props = { ed, kinds, layerIndices, query, error, idPrefix, title, ariaLabel,
 * submitLabel, footnote, unsupportedText, notice, formId, onUpdate(patch), onPatch(patch),
 * onQuery(text), onSubmit(), extra, debug }`. `debug` false (normal mode): labels
 * without jargon or hex codes; true (default): technical labels. `ed.kind` null: no kind chosen
 * (action not representable), the apply button is disabled; `notice`:
 * status message (e.g. "no change"). `ed.kind` `'keyhold'` (key hold,
 * edited in the picker): shown as a selected, disabled kind with a hint,
 * and the apply button is disabled (the form never re-encodes it as another
 * kind by accident; choosing another kind replaces it). `onUpdate` changes the state and re-renders;
 * `onPatch` changes it without re-rendering (list choice, checkboxes).
 */

import { PAGE } from '../protocol/hid.js';
import { h, replace } from './dom.js';
import { EDITOR_MODIFIERS, KEY_HOLD_KIND, KEY_MODIFIERS, MOUSE_BUTTONS, filterUsages, isLayerKind, parseUsageValue, usageOptions, usageValue } from './editor-model.js';
import { plainUsageName } from './format.js';
import { t } from '../i18n/index.js';
import { withIcon } from './button-icons.js';

// Labels are read in the current locale (getters of `usageOptions()`).
const USAGE_OPTIONS = usageOptions();

/** Normal-mode labels (debug mode keeps those of `editor-model.js`). */
const PLAIN_KINDS = new Set(['combo', 'mo', 'sticky', 'to', 'toggle', 'holdtap', 'modtap', 'keyhold']);
const kindLabel = (k, debug) => (!debug && PLAIN_KINDS.has(k.kind) ? t(`editor.plainKinds.${k.kind}`) : k.label);
const groupLabel = (o, debug) => (!debug && o.groupKey === 'consumer' ? t('editor.usageGroups.consumerPlain') : o.group);

function usageSelectOptions(select, query, current, debug = true) {
  const opts = filterUsages(USAGE_OPTIONS, query);
  const groups = new Map();
  for (const o of opts) {
    if (!groups.has(o.groupKey)) groups.set(o.groupKey, []);
    groups.get(o.groupKey).push(o);
  }
  replace(
    select,
    [...groups.values()].map((items) =>
      h(
        'optgroup',
        { label: groupLabel(items[0], debug) },
        items.map((o) => h('option', { value: o.value, selected: o.value === current }, debug ? `${o.name} (0x${o.usage.toString(16).padStart(2, '0')})` : o.plain)),
      ),
    ),
  );
  if (!opts.length) select.append(h('option', { value: '', disabled: true }, t('editor.form.noResult')));
}

export function actionEditorView({
  ed,
  kinds,
  layerIndices = [],
  query = '',
  error = null,
  idPrefix = 'ed',
  title,
  ariaLabel,
  submitLabel,
  footnote = null,
  unsupportedText = null,
  notice = null,
  formId = null,
  onUpdate,
  onPatch,
  onQuery,
  onSubmit,
  extra = null,
  debug = true,
  modifiers = EDITOR_MODIFIERS,
}) {
  if (!ed) return null;
  const id = (s) => `${idPrefix}-${s}`;
  // Key hold: read-only here (edited in the picker).
  const keyHold = ed.kind === 'keyhold';
  const needsKey = ['key', 'combo', 'holdtap', 'modtap'].includes(ed.kind);
  const dual = ed.kind === 'holdtap' || ed.kind === 'modtap';
  const needsLayer = isLayerKind(ed.kind) || ed.kind === 'holdtap';
  const currentValue = usageValue(ed.page, ed.usage);
  let currentQuery = query;
  const usageSelect = h('select', {
    id: id('usage'),
    size: '8',
    'aria-label': debug ? t('editor.form.usageHid') : t('editor.form.usage'),
    onchange: (e) => {
      const v = parseUsageValue(e.target.value);
      if (v) onPatch({ ...v, mods: v.page === PAGE.CONSUMER ? [] : ed.mods });
    },
  });
  usageSelectOptions(usageSelect, query, currentValue, debug);
  return h(
    'form',
    {
      class: 'editor',
      id: formId,
      'aria-label': ariaLabel ?? title,
      onsubmit: (e) => {
        e.preventDefault();
        onSubmit();
      },
    },
    title ? h('h3', {}, title) : null,
    ed.supported ? null : h('p', { class: 'notice' }, unsupportedText ?? t('editor.form.unsupported')),
    h(
      'label',
      {},
      t('editor.form.kind'),
      h(
        'select',
        { id: id('kind'), onchange: (e) => onUpdate({ kind: e.target.value }) },
        ed.kind ? null : h('option', { value: '', selected: true, disabled: true }, t('editor.form.chooseKind')),
        keyHold ? h('option', { value: 'keyhold', selected: true, disabled: true }, kindLabel(KEY_HOLD_KIND, debug)) : null,
        kinds.map((k) => h('option', { value: k.kind, selected: k.kind === ed.kind }, kindLabel(k, debug))),
      ),
    ),
    needsLayer
      ? h(
          'label',
          {},
          ed.kind === 'holdtap' ? (debug ? t('editor.form.holdLayerDebug') : t('editor.form.holdLayer')) : t('editor.form.layer'),
          h(
            'select',
            { id: id('layer'), onchange: (e) => onUpdate({ layer: Number(e.target.value) }) },
            layerIndices.map((l) => h('option', { value: String(l), selected: l === ed.layer }, t('editor.form.layerOption', { layer: l }))),
          ),
        )
      : null,
    // Mod-tap: the modifier key held.
    ed.kind === 'modtap'
      ? h(
          'label',
          {},
          debug ? t('editor.form.holdModDebug') : t('editor.form.holdMod'),
          h(
            'select',
            { id: id('hold-mod'), onchange: (e) => onPatch({ holdMod: e.target.value }) },
            KEY_MODIFIERS.map((m) => h('option', { value: m, selected: m === ed.holdMod }, debug ? m : plainUsageName(m))),
          ),
        )
      : null,
    needsKey
      ? h(
          'fieldset',
          {},
          h('legend', {}, dual ? (debug ? t('editor.form.tapKeyDebug') : t('editor.form.tapKey')) : t('editor.form.usage')),
          h(
            'label',
            {},
            debug ? t('editor.form.searchDebug') : t('editor.form.search'),
            h('input', {
              type: 'search',
              id: id('search'),
              value: query,
              autocomplete: 'off',
              oninput: (e) => {
                currentQuery = e.target.value;
                onQuery(currentQuery);
                usageSelectOptions(usageSelect, currentQuery, usageValue(ed.page, ed.usage), debug);
              },
            }),
          ),
          usageSelect,
          h('p', { class: 'hint' }, t('editor.form.chosen', { name: (debug ? USAGE_OPTIONS.find((o) => o.value === currentValue)?.name : USAGE_OPTIONS.find((o) => o.value === currentValue)?.plain) ?? '—' })),
        )
      : null,
    ed.kind === 'combo'
      ? h(
          'fieldset',
          {},
          h('legend', {}, debug ? t('editor.form.modifiersDebug') : t('editor.form.modifiers')),
          h(
            'div',
            { class: 'mods' },
            modifiers.map((m) => {
              const name = debug ? m : plainUsageName(m);
              return h(
                'label',
                {},
                h('input', {
                  type: 'checkbox',
                  id: id(`mod-${m}`),
                  checked: ed.mods.includes(m),
                  onchange: (e) => {
                    const set = new Set(ed.mods);
                    if (e.target.checked) set.add(m);
                    else set.delete(m);
                    onPatch({ mods: modifiers.filter((x) => set.has(x)) });
                  },
                }),
                name,
              );
            }),
          ),
        )
      : null,
    ed.kind === 'mouse'
      ? h(
          'label',
          {},
          t('editor.form.button'),
          h(
            'select',
            { id: id('button'), onchange: (e) => onPatch({ button: Number(e.target.value) }) },
            MOUSE_BUTTONS.map((b) => h('option', { value: String(b.mask), selected: b.mask === ed.button }, b.label)),
          ),
        )
      : null,
    ed.kind === 'holdtap'
      ? h(
          'p',
          { class: 'hint' },
          debug
            ? t('editor.form.holdtapHintDebug')
            : t('editor.form.holdtapHint'),
        )
      : null,
    ed.kind === 'modtap' ? h('p', { class: 'hint' }, debug ? t('editor.form.modtapHintDebug') : t('editor.form.modtapHint')) : null,
    keyHold ? h('p', { class: 'hint' }, debug ? t('editor.form.keyholdHintDebug') : t('editor.form.keyholdHint')) : null,
    error ? h('p', { class: 'error', role: 'alert' }, error) : null,
    notice ? h('p', { class: 'status', role: 'status' }, notice) : null,
    h(
      'div',
      { class: 'toolbar' },
      h(
        'button',
        { type: 'submit', id: id('apply'), class: 'primary with-icon', disabled: !ed.kind || keyHold, title: ed.kind && !keyHold ? null : keyHold ? t('editor.form.keyholdHint') : t('editor.form.chooseKindFirst') },
        withIcon('apply', submitLabel),
      ),
      extra,
    ),
    footnote ? h('p', { class: 'hint' }, footnote) : null,
  );
}
