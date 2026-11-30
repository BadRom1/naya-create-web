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

import { h } from './dom.js';
import { icon } from './icons.js';
import { hexIndex } from './format.js';
import { combinedOptions, gestureModel, moduleConfigEntries, settingRows } from './module-editor-model.js';
import { GESTURE_KINDS } from './editor-model.js';
import { actionEditorView } from './action-editor.js';
import { TICK_ANGLE_INDEX, angleToTicks, moduleTypeInfo, ticksToAngle } from '../model/module-settings.js';

const fmt = (row, v) => (v === null || v === undefined ? '?' : `${v}${row.def.unit ? ` ${row.def.unit}` : ''}`);
const controlId = (cfg, index, part = '') => `ms-${cfg}-${index}${part}`;

function configList({ entries, configIndex, changed, onSelectConfig, debug }) {
  return h(
    'nav',
    { class: 'module-list', 'aria-label': 'Configurations de modules' },
    h('h3', { class: 'module-list-title' }, 'Configurations de modules'),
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
              title: !debug ? (e.info ? null : 'Config vide : rien à régler') : e.info ? `Config ${e.index}, type lu dans la liste : ${e.info.name}` : 'Config vide : rien à régler',
              onclick: () => onSelectConfig(e.index),
            },
            e.info ? icon(e.info.key) : h('span', { class: 'icon' }),
            h('span', {}, e.label),
            n ? h('span', { class: 'module-count' }, ` (${n} modif.)`) : null,
          ),
        );
      }),
    ),
  );
}

/** Mode normal : « valeur combinée » se dit « action des deux sens » (une action pour l'axe entier). */
const COMBINED = { debug: 'Valeur combinée', plain: 'Action des deux sens' };

/** Notes de NayaFlow sur les gestes verrouillés, en clair pour le mode normal. */
const PLAIN_GESTURE_NOTES = {
  M1: 'clic gauche',
  M2: 'clic droit',
  'LED_BRIGHTNESS_UP / LED_BRIGHTNESS_DOWN par défaut': 'luminosité des LED par défaut',
};

function resetButton({ row, cfg, disabled, onReset, debug }) {
  const read = row.readValue ?? row.readByte;
  const title =
    `Remet la valeur lue sur le clavier (${fmt(row, read)}).` +
    (row.def.defaultValue !== null
      ? ` ${debug ? 'Défaut NayaFlow' : 'Valeur par défaut'} : ${row.def.control === 'toggle' ? (row.def.defaultValue ? 'activé' : 'désactivé') : fmt(row, row.def.defaultValue)}.`
      : '');
  return h(
    'button',
    {
      type: 'button',
      class: 'ms-reset',
      id: controlId(cfg, row.index, '-reset'),
      title,
      'aria-label': `Réinitialiser ${row.def.label}`,
      disabled: disabled || !row.modified,
      onclick: () => onReset(cfg, row.index),
    },
    icon('reset'),
    'Reset',
  );
}

function settingTitle(row) {
  return h(
    'div',
    { class: 'ms-title' },
    h('span', { class: 'ms-title-text' }, row.def.icon ? icon(row.def.icon) : null, row.def.label),
    row.modified ? h('span', { class: 'badge warn' }, 'modifié') : null,
  );
}

function readNotes(row) {
  const notes = [];
  if (row.modified) notes.push(h('p', { class: 'ms-note' }, `Lu sur le clavier : ${row.control === 'toggle' ? (row.readByte ? 'activé' : 'désactivé') : fmt(row, row.readValue ?? row.readByte)}${row.readAngle !== null ? ` (angle ${row.readAngle}°)` : ''}.`));
  if (row.warning) notes.push(h('p', { class: 'ms-note warn' }, `Attention : ${row.warning}. Elle n’est pas écrite tant que vous ne la changez pas.`));
  if (row.problem) notes.push(h('p', { class: 'ms-note warn' }, `Non modifiable : ${row.problem}.`));
  return notes;
}

function sliderSetting({ row, cfg, disabled, handlers, debug }) {
  const isTicks = row.index === TICK_ANGLE_INDEX;
  const id = controlId(cfg, row.index);
  const valueText = (v) => (isTicks ? `${v} crans, angle ${ticksToAngle(v)}°` : String(v));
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
    'aria-label': `${row.def.label}${row.def.unit ? ` (${row.def.unit})` : ''}, valeur`,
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
    'aria-valuetext': row.value === null ? 'inconnue' : valueText(row.value),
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
    isTicks && !debug
      ? h('p', { class: 'ms-note' }, 'Le clavier ne garde que l’angle entre deux crans : relu, le nombre de crans peut s’afficher un peu autrement.')
      : null,
    isTicks && debug
      ? h(
          'p',
          { class: 'ms-note' },
          `Le clavier ne garde qu’un angle : Math.trunc(360 / crans)${row.angle !== null ? `, ici ${row.angle}°` : ''}. Plusieurs nombres de crans donnent le même angle (relu, il s’affiche comme ${angleToTicks(row.angle) ?? '?'} crans) ; choisir un nombre de crans qui ne change pas l’angle n’écrit rien. NayaFlow peut afficher un autre nombre de crans : il garde le sien en base.`,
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
        h('span', { class: 'ms-switch-state', 'aria-hidden': 'true' }, row.byte === null ? '?' : on ? 'activé' : row.byte === 0 ? 'désactivé' : `valeur ${row.byte}`),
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
    h('div', { class: 'ms-title' }, h('span', { class: 'ms-title-text' }, `${row.def.label} (${hexIndex(row.index)})`), h('span', { class: 'badge' }, 'lecture seule')),
    h('p', { class: 'ms-desc' }, `Valeur lue : ${row.byte ?? '?'}. Non réglable dans NayaFlow : jamais écrite par cet outil.`),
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
      debug
        ? 'Bornes et valeurs par défaut : celles de l’interface NayaFlow 1.25.1, pas celles du firmware (inconnues). « Reset » remet la valeur lue sur le clavier ; le défaut NayaFlow est indiqué dans l’info-bulle.'
        : '« Reset » remet la valeur lue sur le clavier.',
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
  const name = debug ? COMBINED.debug : COMBINED.plain;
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
      h('option', { value: '', disabled: true, selected: g.combinedSelected === null }, debug ? '— moitiés séparées —' : '— un sens à la fois —'),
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
        g.readonly ? h('span', { class: 'badge' }, 'lecture seule') : null,
        g.combined
          ? h('span', { class: 'badge ok' }, `${debug ? 'valeur combinée' : 'deux sens'} : ${g.combined.label}${g.combined.inverted ? ' (inversée)' : ''}`)
          : null,
        modified ? h('span', { class: 'badge warn' }, 'modifié') : null,
      ),
    ),
    g.readonly
      ? h(
          'p',
          { class: 'ms-note' },
          debug ? `Lecture seule : ${g.readonly}.${g.nayaflow ? ` NayaFlow affiche : ${g.nayaflow}.` : ''}` : `Non modifiable${g.nayaflow ? ` : ${PLAIN_GESTURE_NOTES[g.nayaflow] ?? g.nayaflow}` : ''}.`,
        )
      : null,
    g.combinable ? combinedControls({ g, cfg, slotKey, disabled, handlers, debug }) : null,
    g.problems.length
      ? h(
          'p',
          { class: 'ms-note warn', role: 'alert' },
          debug
            ? `Non inscriptible : ${g.problems.join(' ; ')}. Choisissez une valeur combinée, ou modifiez les deux moitiés.`
            : `Ne peut pas être écrit tel quel : ${g.problems.join(' ; ')}. Choisissez une action des deux sens, ou modifiez les deux sens.`,
        )
      : null,
    g.halves.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'gesture-table' },
            h('thead', {}, h('tr', {}, [debug ? 'Emplacement' : null, g.kind === 'axis' ? (debug ? 'Moitié' : 'Sens') : null, 'Action', ''].filter(Boolean).map((x) => h('th', { scope: 'col' }, x)))),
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
                    x.modified ? h('div', { class: 'ms-note' }, `Lu sur le clavier : ${debug ? x.readAction : x.readPlainAction}`) : null,
                    x.readonly && !g.readonly ? h('div', { class: 'ms-note' }, debug ? `Lecture seule : ${x.readonly}.` : 'Non modifiable.') : null,
                    x.combinedOnly
                      ? h('div', { class: 'ms-note' }, debug ? 'Modifiable seulement par la valeur combinée (comme NayaFlow).' : 'Se change avec « Action des deux sens ».')
                      : null,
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
                              'aria-label': `Modifier ${g.label}${x.label ? ` ${x.label}` : ''}`,
                              'aria-expanded': String(editing?.slot === x.slot),
                              'aria-controls': `ged-${cfg}-${x.slot}-form`,
                              disabled,
                              onclick: () => handlers.onGestureEdit(cfg, x.slot),
                            },
                            'Modifier',
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              id: `ges-${cfg}-${x.slot}-clear`,
                              'aria-label': `Effacer ${g.label}${x.label ? ` ${x.label}` : ''}`,
                              disabled,
                              onclick: () => handlers.onGestureClear(cfg, x.slot),
                            },
                            'Effacer',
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
                            title: debug ? `Remet l’action lue sur le clavier : ${x.readAction} (${x.readHex}).` : `Remet l’action lue sur le clavier : ${x.readPlainAction}.`,
                            'aria-label': `Réinitialiser ${g.label}${x.label ? `, ${x.label}` : ''}`,
                            disabled,
                            onclick: () => handlers.onReset(cfg, x.slot),
                          },
                          icon('reset'),
                          'Reset',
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
          unsupportedText: debug
            ? `Action actuelle (${g.halves.find((x) => x.slot === editing.slot)?.action}) non représentable dans l’éditeur : choisissez un type pour la remplacer${g.combinable ? ', ou choisissez une valeur combinée' : ''}.`
            : `L’action actuelle ne se modifie pas ici : choisissez un type pour la remplacer${g.combinable ? ', ou une action des deux sens' : ''}.`,
          idPrefix: `ged-${cfg}-${editing.slot}`,
          title: `${g.label}${g.halves.find((x) => x.slot === editing.slot)?.label ? `, ${g.halves.find((x) => x.slot === editing.slot).label}` : ''}${debug ? ` (${hexIndex(editing.slot)})` : ''}`,
          ariaLabel: `Éditeur du geste ${g.label}`,
          submitLabel: 'Appliquer',
          footnote:
            g.kind !== 'axis'
              ? null
              : debug
                ? `Une moitié prend une touche, une combinaison ou un bouton de souris${g.combinable ? ' ; un déplacement, un défilement ou une action LED s’écrit en valeur combinée sur les deux moitiés' : ''}.`
                : `Un sens prend une touche, une combinaison ou un bouton de souris${g.combinable ? ' ; pour un déplacement, un défilement ou les LED, choisissez une « Action des deux sens »' : ''}.`,
          onUpdate: handlers.onGestureEditorUpdate,
          onPatch: handlers.onGestureEditorPatch,
          onQuery: handlers.onGestureEditorQuery,
          onSubmit: handlers.onGestureApply,
          extra: h('button', { type: 'button', id: `ged-${cfg}-${editing.slot}-cancel`, onclick: handlers.onGestureClose }, 'Fermer'),
          debug,
        })
      : null,
  );
}

function gesturesPanel({ reference, target, cfg, group, edit, disabled, handlers, debug }) {
  const { groups, hidden } = gestureModel({ reference, target, configIndex: cfg });
  const current = groups.find((g) => g.key === group) ?? groups[0];
  if (!current) return h('p', { class: 'hint' }, 'Aucun geste pour ce module.');
  return h(
    'div',
    { class: 'gestures' },
    h(
      'p',
      { class: 'hint' },
      debug
        ? 'Un geste s’écrit comme une touche. « Effacer » écrit « aucune action » (07 00). Les gestes verrouillés ou non confirmés dans NayaFlow restent en lecture seule ; un emplacement que vous ne modifiez pas n’est jamais réécrit.'
        : '« Effacer » retire l’action du geste. Les gestes marqués « lecture seule » ne se modifient pas.',
    ),
    h(
      'div',
      { class: 'tabs nf-tabs', role: 'tablist', 'aria-label': 'Groupes de gestes', id: 'module-gesture-tabs' },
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
      ? h('p', { class: 'hint' }, `${hidden.length} emplacement(s) masqué(s) comme dans NayaFlow (doubles appuis, relâchements, emplacements vides ou sans nom) : visibles dans les données brutes.`)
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
    editor = h('p', { class: 'hint' }, 'Aucune configuration de module sélectionnée.');
  } else {
    const tabs = [
      ['gestures', 'Gestes'],
      ['settings', 'Réglages'],
    ];
    const panelId = 'module-editor-panel';
    editor = [
      h('header', { class: 'module-editor-header' }, icon(info.key, { className: 'icon icon-lg' }), h('h3', {}, `${info.name} — config ${entry.index}`)),
      h(
        'div',
        { class: 'tabs nf-tabs', role: 'tablist', 'aria-label': 'Gestes ou réglages', id: 'module-tabs' },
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
              busy
                ? 'Opération en cours…'
                : debug
                  ? 'Édition indisponible : l’écriture n’est pas autorisée sur ce clavier (voir « Appareil »). Tout reste consultable.'
                  : 'Édition indisponible : ce clavier est en lecture seule (voir le badge en haut).',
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
      debug
        ? 'Le type de chaque configuration (Touch, Track, Tune) vient de son entrée dans la liste des configs lue sur le clavier. Les réglages et gestes modifiés passent par « Modifications à écrire » (aperçu, puis écriture et relecture vérifiée), comme les touches.'
        : 'Les réglages et gestes modifiés s’écrivent sur le clavier depuis « Modifications », comme les touches.',
    ),
    h(
      'div',
      { class: 'module-layout' },
      configList({ entries, configIndex, changed, onSelectConfig: handlers.onSelectConfig, debug }),
      h('section', { class: 'module-editor', 'aria-label': 'Éditeur de module' }, editor),
    ),
    rawView
      ? h(
          'details',
          { class: 'module-raw', open: rawOpen, ontoggle: (e) => handlers.onRawToggle?.(e.target.open) },
          h('summary', {}, 'Données brutes des configs (tous les enregistrements)'),
          rawView,
        )
      : null,
  );
}
