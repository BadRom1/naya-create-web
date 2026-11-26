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
 * onQuery(texte), onSubmit(), extra }`. `ed.kind` null : aucun type choisi
 * (action non représentable), le bouton d'application est désactivé ; `notice` :
 * message d'état (« aucun changement », par exemple). `onUpdate` modifie l'état et redessine ;
 * `onPatch` le modifie sans redessiner (choix dans une liste, cases).
 */

import { PAGE } from '../protocol/hid.js';
import { h, replace } from './dom.js';
import { EDITOR_MODIFIERS, MOUSE_BUTTONS, filterUsages, parseUsageValue, usageOptions, usageValue } from './editor-model.js';

const USAGE_OPTIONS = usageOptions();

function usageSelectOptions(select, query, current) {
  const opts = filterUsages(USAGE_OPTIONS, query);
  const groups = new Map();
  for (const o of opts) {
    if (!groups.has(o.group)) groups.set(o.group, []);
    groups.get(o.group).push(o);
  }
  replace(
    select,
    [...groups.entries()].map(([label, items]) =>
      h(
        'optgroup',
        { label },
        items.map((o) => h('option', { value: o.value, selected: o.value === current }, `${o.name} (0x${o.usage.toString(16).padStart(2, '0')})`)),
      ),
    ),
  );
  if (!opts.length) select.append(h('option', { value: '', disabled: true }, 'aucun résultat'));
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
    'aria-label': 'Touche HID',
    onchange: (e) => {
      const v = parseUsageValue(e.target.value);
      if (v) onPatch({ ...v, mods: v.page === PAGE.CONSUMER ? [] : ed.mods });
    },
  });
  usageSelectOptions(usageSelect, query, currentValue);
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
    ed.supported ? null : h('p', { class: 'notice' }, unsupportedText ?? 'L’action actuelle n’est pas modifiable telle quelle : choisissez une nouvelle action pour la remplacer.'),
    h(
      'label',
      {},
      'Type d’action',
      h(
        'select',
        { id: id('kind'), onchange: (e) => onUpdate({ kind: e.target.value }) },
        ed.kind ? null : h('option', { value: '', selected: true, disabled: true }, '— choisir un type —'),
        kinds.map((k) => h('option', { value: k.kind, selected: k.kind === ed.kind }, k.label)),
      ),
    ),
    needsLayer
      ? h(
          'label',
          {},
          ed.kind === 'holdtap' ? 'Couche activée au maintien (MO)' : 'Couche',
          h(
            'select',
            { id: id('layer'), onchange: (e) => onUpdate({ layer: Number(e.target.value) }) },
            layerIndices.map((l) => h('option', { value: String(l), selected: l === ed.layer }, `Couche ${l}`)),
          ),
        )
      : null,
    needsKey
      ? h(
          'fieldset',
          {},
          h('legend', {}, ed.kind === 'holdtap' ? 'Touche au tap' : 'Touche'),
          h(
            'label',
            {},
            'Rechercher (nom ou code)',
            h('input', {
              type: 'search',
              id: id('search'),
              value: query,
              autocomplete: 'off',
              oninput: (e) => {
                currentQuery = e.target.value;
                onQuery(currentQuery);
                usageSelectOptions(usageSelect, currentQuery, usageValue(ed.page, ed.usage));
              },
            }),
          ),
          usageSelect,
          h('p', { class: 'hint' }, `Choisie : ${USAGE_OPTIONS.find((o) => o.value === currentValue)?.name ?? '—'}`),
        )
      : null,
    ed.kind === 'combo'
      ? h(
          'fieldset',
          {},
          h('legend', {}, 'Modificateurs (gauches uniquement)'),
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
                m,
              ),
            ),
          ),
        )
      : null,
    ed.kind === 'mouse'
      ? h(
          'label',
          {},
          'Bouton',
          h(
            'select',
            { id: id('button'), onchange: (e) => onPatch({ button: Number(e.target.value) }) },
            MOUSE_BUTTONS.map((b) => h('option', { value: String(b.mask), selected: b.mask === ed.button }, b.label)),
          ),
        )
      : null,
    ed.kind === 'holdtap'
      ? h('p', { class: 'hint' }, 'Tap sans modificateur, flavour hold-preferred (0) et tapping term de 200 ms : seule forme observée, fixe en v1.')
      : null,
    error ? h('p', { class: 'error', role: 'alert' }, error) : null,
    notice ? h('p', { class: 'status', role: 'status' }, notice) : null,
    h(
      'div',
      { class: 'toolbar' },
      h('button', { type: 'submit', id: id('apply'), class: 'primary', disabled: !ed.kind, title: ed.kind ? null : 'Choisissez d’abord un type d’action' }, submitLabel),
      extra,
    ),
    footnote ? h('p', { class: 'hint' }, footnote) : null,
  );
}
