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
 * handlers: { onSelectConfig(i), onTab(t), onSetValue(config, index, valeur), onReset(config, index), onRawToggle(open) } }`.
 */

import { h } from './dom.js';
import { icon } from './icons.js';
import { hexIndex } from './format.js';
import { gestureRows, moduleConfigEntries, settingRows } from './module-editor-model.js';
import { TICK_ANGLE_INDEX, angleToTicks, moduleTypeInfo, ticksToAngle } from '../model/module-settings.js';

const fmt = (row, v) => (v === null || v === undefined ? '?' : `${v}${row.def.unit ? ` ${row.def.unit}` : ''}`);
const controlId = (cfg, index, part = '') => `ms-${cfg}-${index}${part}`;

function configList({ entries, configIndex, changed, onSelectConfig }) {
  return h(
    'nav',
    { class: 'module-list', 'aria-label': 'Configurations de modules' },
    h('h3', { class: 'module-list-title' }, 'Configurations de modules'),
    h(
      'ul',
      {},
      entries.map((e) => {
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
              title: e.info ? `Config ${e.index}, type lu dans la liste : ${e.info.name}` : 'Config vide : rien à régler',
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

function resetButton({ row, cfg, disabled, onReset }) {
  const read = row.readValue ?? row.readByte;
  const title =
    `Remet la valeur lue sur le clavier (${fmt(row, read)}).` +
    (row.def.defaultValue !== null ? ` Défaut NayaFlow : ${row.def.control === 'toggle' ? (row.def.defaultValue ? 'activé' : 'désactivé') : fmt(row, row.def.defaultValue)}.` : '');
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

function sliderSetting({ row, cfg, disabled, handlers }) {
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
        resetButton({ row, cfg, disabled, onReset: handlers.onReset }),
      ),
    ),
    isTicks
      ? h(
          'p',
          { class: 'ms-note' },
          `Le clavier ne garde qu’un angle : Math.trunc(360 / crans)${row.angle !== null ? `, ici ${row.angle}°` : ''}. Plusieurs nombres de crans donnent le même angle (relu, il s’affiche comme ${angleToTicks(row.angle) ?? '?'} crans) ; choisir un nombre de crans qui ne change pas l’angle n’écrit rien. NayaFlow peut afficher un autre nombre de crans : il garde le sien en base.`,
        )
      : null,
    readNotes(row),
  );
}

function toggleSetting({ row, cfg, disabled, handlers }) {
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
        resetButton({ row, cfg, disabled, onReset: handlers.onReset }),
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

function settingsPanel({ rows, cfg, info, disabled, handlers }) {
  return h(
    'div',
    { class: 'nf-group' },
    h('h4', { class: 'nf-group-title' }, info.title),
    h(
      'p',
      { class: 'hint' },
      'Bornes et valeurs par défaut : celles de l’interface NayaFlow 1.25.1, pas celles du firmware (inconnues). « Reset » remet la valeur lue sur le clavier ; le défaut NayaFlow est indiqué dans l’info-bulle.',
    ),
    h(
      'div',
      { class: 'nf-group-body' },
      rows.map((row) =>
        row.control === 'slider'
          ? sliderSetting({ row, cfg, disabled, handlers })
          : row.control === 'toggle'
            ? toggleSetting({ row, cfg, disabled, handlers })
            : readonlySetting({ row }),
      ),
    ),
  );
}

function gesturesPanel({ rows }) {
  const named = rows.filter((r) => !r.empty);
  const empty = rows.length - named.length;
  return h(
    'div',
    {},
    h(
      'p',
      { class: 'hint' },
      'Lecture seule : l’édition des gestes n’est pas prise en charge. Noms des emplacements d’après NayaCore ; action décodée depuis les octets lus.',
    ),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, ['Index', 'Emplacement', 'Geste', 'Action', 'Octets'].map((x) => h('th', { scope: 'col' }, x)))),
        h(
          'tbody',
          {},
          named.map((r) =>
            h(
              'tr',
              { class: r.modified ? 'modified' : null },
              h('td', { class: 'mono' }, hexIndex(r.index)),
              h('td', { class: 'mono' }, r.name ?? '—'),
              h('td', {}, r.label ?? '—'),
              h('td', {}, r.action),
              h('td', { class: 'mono' }, r.hex),
            ),
          ),
        ),
      ),
    ),
    empty ? h('p', { class: 'hint' }, `${empty} emplacement(s) vide(s) ([index] 00 00) non affiché(s).`) : null,
  );
}

export function moduleScreenView({ reference, target, configIndex, tab, editable, busy, chosenTicks, error, changed, rawView, rawOpen, handlers }) {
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
          ? h('p', { class: 'notice' }, busy ? 'Opération en cours…' : 'Édition indisponible : l’écriture n’est pas autorisée sur ce clavier (voir « Appareil »). Tout reste consultable.')
          : null,
        tab === 'gestures'
          ? gesturesPanel({ rows: gestureRows({ reference, target, configIndex }) })
          : settingsPanel({ rows: settingRows({ reference, target, configIndex, chosenTicks }), cfg: configIndex, info, disabled, handlers }),
      ),
    ];
  }
  return h(
    'div',
    { class: 'module-screen' },
    h(
      'p',
      { class: 'hint' },
      'Le type de chaque configuration (Touch, Track, Tune) vient de son entrée dans la liste des configs lue sur le clavier. Les réglages modifiés passent par « Modifications à écrire » (aperçu, puis écriture et relecture vérifiée), comme les touches.',
    ),
    h(
      'div',
      { class: 'module-layout' },
      configList({ entries, configIndex, changed, onSelectConfig: handlers.onSelectConfig }),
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
