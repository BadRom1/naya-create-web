/**
 * @module ui/action-editor
 *
 * Sélecteur d'action partagé par l'éditeur de touche (onglet Keymap) et par
 * l'éditeur de gestes des modules (onglet Modules) : type d'action, couche,
 * touche HID avec recherche, modificateurs gauches, bouton de souris. Les
 * types proposés viennent de `editor-model.js` (`kindsForLayer` pour une
 * touche, `GESTURE_KINDS` pour un geste) ; l'action est construite par
 * `buildAction`, ici seulement le formulaire.
 *
 * API publique : `actionEditorView(props) → HTMLFormElement` avec
 * `props = { ed, kinds, layerIndices, query, error, idPrefix, title, ariaLabel,
 * submitLabel, footnote, unsupportedText, notice, formId, onUpdate(patch), onPatch(patch),
 * onQuery(texte), onSubmit(), extra, debug }`. `debug` faux (mode normal) : libellés
 * sans jargon ni codes hexadécimaux ; vrai (défaut) : libellés techniques. `ed.kind` null : aucun type choisi
 * (action non représentable), le bouton d'application est désactivé ; `notice` :
 * message d'état (« aucun changement », par exemple). `onUpdate` modifie l'état et redessine ;
 * `onPatch` le modifie sans redessiner (choix dans une liste, cases).
 */

import { PAGE } from '../protocol/hid.js';
import { h, replace } from './dom.js';
import { EDITOR_MODIFIERS, MOUSE_BUTTONS, filterUsages, parseUsageValue, usageOptions, usageValue } from './editor-model.js';
import { plainUsageName } from './format.js';
import { t } from '../i18n/index.js';
import { withIcon } from './button-icons.js';

// Libellés lus dans la langue courante (getters de `usageOptions()`).
const USAGE_OPTIONS = usageOptions();

/** Libellés du mode normal (le mode debug garde ceux de `editor-model.js`). */
const PLAIN_KINDS = new Set(['combo', 'mo', 'holdtap']);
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
}) {
  if (!ed) return null;
  const id = (s) => `${idPrefix}-${s}`;
  const needsKey = ['key', 'combo', 'holdtap'].includes(ed.kind);
  const needsLayer = ['mo', 'holdtap'].includes(ed.kind);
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
    needsKey
      ? h(
          'fieldset',
          {},
          h('legend', {}, ed.kind === 'holdtap' ? (debug ? t('editor.form.tapKeyDebug') : t('editor.form.tapKey')) : t('editor.form.usage')),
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
            EDITOR_MODIFIERS.map((m) =>
              h(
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
                    onPatch({ mods: EDITOR_MODIFIERS.filter((x) => set.has(x)) });
                  },
                }),
                debug ? m : plainUsageName(m),
              ),
            ),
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
    error ? h('p', { class: 'error', role: 'alert' }, error) : null,
    notice ? h('p', { class: 'status', role: 'status' }, notice) : null,
    h(
      'div',
      { class: 'toolbar' },
      h('button', { type: 'submit', id: id('apply'), class: 'primary with-icon', disabled: !ed.kind, title: ed.kind ? null : t('editor.form.chooseKindFirst') }, withIcon('apply', submitLabel)),
      extra,
    ),
    footnote ? h('p', { class: 'hint' }, footnote) : null,
  );
}
