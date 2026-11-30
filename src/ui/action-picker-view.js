/**
 * @module ui/action-picker-view
 *
 * Rendu du sélecteur graphique d'action (vue Keymap) : panneau de la touche
 * choisie (emplacements « Appui » et « Appui long », pastilles de
 * modificateurs, boutons) et bibliothèque d'actions (recherche, onglets,
 * groupes repliables, tuiles). Aucune règle ici : tout vient de
 * `action-picker-model.js` ; les rappels (`on…`) sont fournis par `app.js`.
 *
 * API publique :
 * - `keyPickerView(props) → HTMLElement` avec `props = { picker, activeSlot,
 *   layer, currentLabel, modified, locked, error, debug, onSelectSlot(slot),
 *   onClearSlot(slot), onToggleModifier(mod), onSpecial(kind), onRevert() }`.
 * - `actionLibraryView(props) → HTMLElement` et `libraryBodyView(props)` (le
 *   corps seul, redessiné pendant la saisie de la recherche sans toucher au
 *   champ) avec `props = { catalog, tab, query, closed: Set<'tab:groupe'>,
 *   picker, activeSlot, ctx, disabledReason, debug, onTab(key), onQuery(texte),
 *   onTile(tuile), onToggleGroup(clé, ouvert) }`. `disabledReason` non nul :
 *   toutes les tuiles sont désactivées avec cette raison.
 *
 * Icônes (`action-icons.js`) : une tuile carrée montre l'icône à la place du
 * texte quand elle existe (le libellé reste en infobulle et en nom accessible) ;
 * un raccourci et les boutons du panneau montrent l'icône à gauche du libellé.
 * En mode debug, aucune icône ne remplace un texte.
 *
 * Accessibilité : tuiles en tabulation itinérante (une seule dans l'ordre de
 * Tab, flèches pour se déplacer, Début/Fin), tuiles incompatibles en
 * `aria-disabled` (focalisables, raison dans le nom et l'infobulle).
 */

import { h } from './dom.js';
import { usageName } from '../protocol/hid.js';
import { EDITOR_MODIFIERS } from './editor-model.js';
import { SPECIAL_ICONS, actionIcon, actionIconContent, pickerSlotIcon, tileIcon } from './action-icons.js';
import { MODIFIER_LABELS, SLOT_NAMES, comboLabel, holdAvailable, modifierStatus, searchTiles, slotView, specialStatus, tileStatus } from './action-picker-model.js';

// ---------------------------------------------------------------------------
// Panneau de la touche choisie
// ---------------------------------------------------------------------------

/** Nom HID de la touche de l'appui (pour le libellé d'une combinaison). */
const usageNameOfTap = (picker) => usageName(picker.tap.page, picker.tap.usage);

/** Bouton texte du panneau : icône à gauche, puis le libellé. */
function iconLabel(iconId, label) {
  return [actionIcon(iconId), h('span', {}, label)];
}

function slotBlock({ slot, picker, activeSlot, currentLabel, locked, debug, onSelectSlot, onClearSlot, children = null }) {
  const view = slotView(picker, slot, { debug });
  const active = slot === activeSlot;
  const unsupported = slot === 'tap' && !picker.supported;
  const shown = unsupported ? currentLabel : view.label;
  const name = SLOT_NAMES[slot];
  const icon = view.empty || unsupported ? null : pickerSlotIcon(picker, slot, { debug });
  // Raccourci reconnu (Ctrl+C…) : son nom dans l'infobulle et le nom accessible, « Copier (Ctrl+C) ».
  const described = icon?.shortcut ? `${icon.shortcut.label} (${comboLabel(icon.shortcut.mods, usageNameOfTap(picker))})` : unsupported ? currentLabel : view.title;
  const length = [...(shown ?? '')].length;
  const size = icon ? ' has-icon' : length > 9 ? ' tile-long2' : length > 4 ? ' tile-long' : '';
  return h(
    'div',
    { class: `slot${active ? ' active' : ''}`, dataset: { slot } },
    h(
      'div',
      { class: 'slot-row' },
      h(
        'button',
        {
          type: 'button',
          id: `kp-slot-${slot}`,
          class: 'slot-select',
          'aria-pressed': String(active),
          'aria-label': `${name} : ${!unsupported && view.empty ? 'vide' : described}${active ? ' (emplacement actif)' : ''}`,
          title: `${name} : ${described}${active ? '\nLa prochaine tuile choisie va ici.' : '\nCliquer pour remplir cet emplacement.'}`,
          onclick: () => onSelectSlot(slot),
        },
        h('span', { class: 'slot-name' }, name),
        h('span', { class: `tile slot-tile${view.empty && !unsupported ? ' empty' : ''}${size}`, 'aria-hidden': 'true' }, h('span', { class: 'tile-main' }, icon ? actionIconContent(icon) : view.empty && !unsupported ? '+' : shown)),
      ),
      view.empty || unsupported
        ? null
        : h(
            'button',
            {
              type: 'button',
              id: `kp-clear-${slot}`,
              class: 'slot-clear',
              'aria-label': slot === 'tap' ? 'Vider l’appui (aucune action)' : 'Vider l’appui long',
              title: slot === 'tap' ? 'Vider l’appui : la touche n’aura plus d’action' : 'Vider l’appui long : la touche redevient simple',
              disabled: locked,
              onclick: () => onClearSlot(slot),
            },
            actionIcon(SPECIAL_ICONS.clear),
          ),
    ),
    children,
  );
}

function modifierPills({ picker, locked, onToggleModifier }) {
  return h(
    'div',
    { class: 'mod-pills', role: 'group', 'aria-label': 'Modificateurs de l’appui' },
    h('span', { class: 'mod-plus', 'aria-hidden': 'true' }, '+'),
    EDITOR_MODIFIERS.map((m) => {
      const s = modifierStatus(picker, m);
      const usable = s.ok && !locked;
      return h(
        'button',
        {
          type: 'button',
          id: `kp-mod-${m}`,
          class: 'pill',
          'aria-pressed': String(s.pressed),
          'aria-disabled': usable ? null : 'true',
          'aria-label': `${MODIFIER_LABELS[m]}${usable ? '' : `, indisponible : ${s.reason ?? 'opération en cours'}`}`,
          title: usable ? `${s.pressed ? 'Retirer' : 'Ajouter'} ${MODIFIER_LABELS[m]}` : s.reason ?? 'Opération en cours',
          onclick: () => {
            if (usable) onToggleModifier(m);
          },
        },
        MODIFIER_LABELS[m],
      );
    }),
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
}) {
  const trans = specialStatus('trans', { layer });
  const common = { picker, activeSlot, currentLabel, locked, debug, onSelectSlot, onClearSlot };
  return h(
    'div',
    { class: 'key-picker' },
    picker.supported ? null : h('p', { class: 'notice' }, 'Cette action ne se modifie pas ici : choisissez une tuile dans la bibliothèque pour la remplacer.'),
    h(
      'div',
      { class: 'slots', role: 'group', 'aria-label': 'Emplacements de la touche' },
      slotBlock({ ...common, slot: 'tap', children: modifierPills({ picker, locked, onToggleModifier }) }),
      holdAvailable(picker)
        ? slotBlock({
            ...common,
            slot: 'hold',
            children: h('p', { class: 'slot-hint' }, picker.hold === null ? 'Choisissez une couche (onglet « Couches »).' : 'Appui court : la touche ; appui long : la couche.'),
          })
        : null,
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
          title: trans.ok ? 'Reprend la touche de la couche en dessous' : trans.reason,
          onclick: () => onSpecial('trans'),
        },
        iconLabel(SPECIAL_ICONS.trans, 'Transparente'),
      ),
      h('button', { type: 'button', id: 'kp-none', class: 'with-icon', disabled: locked, title: 'La touche ne fait rien', onclick: () => onSpecial('none') }, iconLabel(SPECIAL_ICONS.none, 'Aucune action')),
      h(
        'button',
        {
          type: 'button',
          id: 'ed-revert-key',
          class: 'with-icon',
          disabled: locked || !modified,
          title: modified ? 'Remet l’action lue sur le clavier' : 'La touche a déjà la valeur lue sur le clavier',
          onclick: onRevert,
        },
        iconLabel(SPECIAL_ICONS.revert, 'Rétablir la valeur lue'),
      ),
    ),
    !trans.ok ? h('p', { class: 'hint' }, trans.reason) : null,
  );
}

// ---------------------------------------------------------------------------
// Bibliothèque d'actions
// ---------------------------------------------------------------------------

function sameTap(picker, activeSlot, t) {
  if (activeSlot === 'hold') return t.type === 'layer' && picker.hold === t.layer;
  const tap = picker?.tap;
  if (!tap) return false;
  if (t.type === 'usage') return tap.type === 'usage' && tap.page === t.page && tap.usage === t.usage && (picker.hold === null || picker.hold === undefined);
  if (t.type === 'layer') return tap.type === 'layer' && tap.layer === t.layer;
  if (t.type === 'shortcut') return tap.type === 'usage' && tap.usage === t.usage && picker.mods.join() === t.mods.join();
  return false;
}

function tileButton(t, { picker, activeSlot, ctx, disabledReason, debug, onTile, groupLabel = null }) {
  const s = disabledReason ? { ok: false, reason: disabledReason } : tileStatus(picker, t, activeSlot, ctx);
  const current = !disabledReason && sameTap(picker, activeSlot, t);
  // Tuile carrée : l'icône remplace le texte (le libellé reste en infobulle et en nom accessible) ;
  // raccourci (tuile large) : icône à gauche, puis le libellé et la combinaison.
  const icon = tileIcon(t, { debug });
  const length = [...t.label].length;
  const size = t.type === 'shortcut' ? '' : icon ? ' has-icon' : length > 11 ? ' tile-long3' : length > 6 ? ' tile-long2' : length > 3 ? ' tile-long' : '';
  const title = [`${t.title}${groupLabel ? ` · ${groupLabel}` : ''}`, debug ? t.code : null, s.ok ? null : s.reason].filter(Boolean).join('\n');
  return h(
    'button',
    {
      type: 'button',
      class: `tile${t.type === 'shortcut' ? ' wide' : ''}${size}${current ? ' current' : ''}`,
      dataset: { tile: t.id },
      tabindex: '-1',
      'aria-disabled': s.ok ? null : 'true',
      'aria-current': current ? 'true' : null,
      'aria-label': `${t.title}${debug ? `, ${t.code}` : ''}${current ? ', actuelle' : ''}${s.ok ? '' : `, indisponible : ${s.reason}`}`,
      title,
      onclick: () => {
        if (s.ok) onTile(t);
      },
    },
    t.type === 'shortcut'
      ? [
          icon ? actionIconContent(icon) : null,
          h('span', { class: 'tile-text' }, h('span', { class: 'tile-main' }, t.label), t.sub ? h('span', { class: 'tile-sub' }, t.sub) : null),
        ]
      : [h('span', { class: 'tile-main' }, icon ? actionIconContent(icon) : t.label), t.sub ? h('span', { class: 'tile-sub' }, t.sub) : null],
  );
}

/** Déplacement au clavier entre tuiles visibles (flèches, Début, Fin). */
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
    // Rangée voisine : la tuile dont le centre est le plus proche horizontalement.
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

/** Corps de la bibliothèque : groupes de l'onglet, ou résultats de la recherche. */
export function libraryBodyView(props) {
  const { catalog, tab, query, closed, onToggleGroup } = props;
  const results = searchTiles(catalog, query);
  const groupLabels = new Map(catalog.tabs.flatMap((t) => t.groups.map((g) => [`${t.key}:${g.key}`, g.label])));
  const groupOf = (t) => groupLabels.get(`${t.tab}:${t.group}`);
  const body = h(
    'div',
    { id: 'lib-panel', class: 'library-body', role: query.trim() ? 'region' : 'tabpanel', 'aria-labelledby': query.trim() ? null : `lib-tab-${tab}`, 'aria-label': query.trim() ? 'Résultats de la recherche' : null },
    query.trim()
      ? [
          h('p', { class: 'hint library-count', role: 'status' }, results.length ? `${results.length} résultat${results.length > 1 ? 's' : ''}` : 'Aucun résultat.'),
          results.length ? grid(results, { ...props, showGroup: true, groupOf }, { 'aria-label': 'Résultats' }) : null,
        ]
      : (catalog.tabs.find((t) => t.key === tab) ?? catalog.tabs[0]).groups.map((g) => {
          const key = `${tab}:${g.key}`;
          return h(
            'details',
            { class: 'tile-group', open: !closed.has(key), ontoggle: (e) => onToggleGroup(key, e.target.open) },
            h('summary', {}, g.label, h('span', { class: 'group-count' }, ` (${g.tiles.length})`)),
            g.tiles.length ? grid(g.tiles, props, { 'aria-label': g.label }) : h('p', { class: 'hint' }, 'Aucune couche.'),
          );
        }),
  );
  body.addEventListener('keydown', onTilesKeydown);
  body.addEventListener('focusin', onTilesFocusin);
  // Un seul arrêt de tabulation : la tuile actuelle, sinon la première utilisable, sinon la première.
  const tiles = [...body.querySelectorAll('button.tile[data-tile]')];
  const first = tiles.find((b) => b.classList.contains('current')) ?? tiles.find((b) => !b.hasAttribute('aria-disabled')) ?? tiles[0];
  if (first) first.setAttribute('tabindex', '0');
  return body;
}

export function actionLibraryView(props) {
  const { catalog, tab, query, onTab, onQuery, debug, activeSlot } = props;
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
      h('h3', { id: 'lib-title' }, 'Actions'),
      h('input', {
        type: 'search',
        id: 'lib-search',
        value: query,
        placeholder: 'Rechercher',
        autocomplete: 'off',
        'aria-label': debug ? 'Rechercher une action (nom, nom HID, code 0x…)' : 'Rechercher une action',
        oninput: (e) => onQuery(e.target.value),
      }),
    ),
    h(
      'p',
      { class: 'hint library-target' },
      activeSlot === 'hold' ? 'Une tuile choisie remplit l’appui long.' : 'Une tuile choisie remplit l’appui.',
    ),
    h(
      'div',
      { class: 'tabs library-tabs', role: 'tablist', 'aria-label': 'Catégories d’actions', onkeydown: onTabKeydown },
      tabs.map((t) =>
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            id: `lib-tab-${t.key}`,
            'aria-selected': String(!query.trim() && t.key === tab),
            'aria-controls': 'lib-panel',
            tabindex: t.key === tab ? '0' : '-1',
            onclick: () => onTab(t.key, { focus: false }),
          },
          t.label,
        ),
      ),
    ),
    libraryBodyView(props),
    tab === 'shortcuts' && !query.trim()
      ? h('p', { class: 'hint' }, 'Raccourcis décrits en Ctrl, au format Windows et Linux. Les lettres sont celles de la disposition QWERTY : sur un système en AZERTY, la lettre produite est celle de la même place (Ctrl+Z en QWERTY donne Ctrl+W en AZERTY).')
      : null,
  );
}
