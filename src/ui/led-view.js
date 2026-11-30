/**
 * @module ui/led-view
 *
 * Rendu de l'onglet « LED » : choix de la carte (une par couche), effet LED
 * de la couche (Solid, Breathe, Spectrum, Swirl), plateau des
 * touches coloré d'après la carte, sélecteur de couleur de la LED choisie, des
 * deux barres lumineuses, ligne « Tout le clavier » (une couleur pour toute la
 * carte ou pour toutes les cartes, remise de toute la carte à la valeur lue),
 * puis tableau brut. Le modèle
 * (`led-editor-model.js`) décide de tout ; ce module ne fait que le DOM.
 *
 * `ledScreenView({ reference, target, mapIndex, selected, editable, error,
 *   allColor, keyLabel, layerName, rawView, rawOpen, handlers })` :
 * - `allColor` : couleur choisie dans la ligne « Tout le clavier » (`#rrggbb`) ;
 * - `keyLabel(index) → { main, description }` : libellé court de la touche de
 *   la couche affichée et sa place sur le clavier ;
 * - `layerName(index) → string` ;
 * - `handlers` : `onSelectMap(i)`, `onSelectLed(i | null, { fromBoard })`, `onColor(leds, hex)`,
 *   `onReset(leds)`, `onAllColorInput(hex)` (mémorise la couleur de la ligne
 *   « Tout le clavier », sans rien appliquer), `onColorWholeMap(hex)` (carte
 *   affichée), `onColorAllMaps(hex)`, `onEffect(value)` (effet de la couche
 *   affichée), `onEffectReset()`, `onRawToggle(open)`.
 * Identifiants stables (le focus est rendu après chaque rendu) : `led-map-N`,
 * `led-key-N`, `led-pick`, `led-color-sel`, `led-reset-sel`, `led-bar-KEY`,
 * `led-bar-KEY-reset`, `led-all-color`, `led-all-apply`, `led-all-apply-maps`,
 * `led-all-reset`, `led-effect`, `led-effect-reset`.
 *
 * Plateau : chaque touche est dessinée par son contour (`KEY_LAYOUT[].path`),
 * seul à recevoir le pointeur (les boîtes englobantes de 0x07/0x24, 0x08/0x27,
 * 0x34/0x42 et 0x37/0x45 se chevauchent) ; un seul arrêt de tabulation
 * (touche choisie, ou la première), les flèches passent à la touche voisine.
 */

import { h, svg } from './dom.js';
import { hexIndex } from './format.js';
import { BOARD, KEY_LAYOUT, neighborKey } from './layout.js';
import { allLedIndices, layerEffectModel, ledMapModel } from './led-editor-model.js';

const pct = (v, total) => `${((v / total) * 100).toFixed(3)}%`;
const boxStyle = ({ x, y, w, h: ht }) => ({ left: pct(x, BOARD.width), top: pct(y, BOARD.height), width: pct(w, BOARD.width), height: pct(ht, BOARD.height) });

/** Texte noir ou blanc selon la clarté de la couleur de fond. */
function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
}

function colorInput({ id, value, label, disabled, onChange }) {
  return [
    h('label', { for: id }, label),
    h('input', {
      type: 'color',
      id,
      value,
      disabled,
      // `change` (pas `input`) : la couleur s'applique une fois choisie, pas à chaque glissement.
      onchange: (e) => onChange(e.target.value),
    }),
  ];
}

export function ledScreenView({ reference, target, mapIndex, selected, editable, error, allColor = '#ff0000', keyLabel, layerName, rawView, rawOpen, handlers }) {
  const model = ledMapModel({ reference, target, mapIndex });
  const rows = new Map([...model.keys, ...model.others].map((r) => [r.index, r]));
  const sel = selected !== null && selected !== undefined ? rows.get(selected) ?? null : null;
  const describe = (index) => {
    if (index > 0x49) return `LED ${hexIndex(index)} (hors touches, correspondance non vérifiée)`;
    const k = keyLabel(index);
    return `touche ${hexIndex(index)} « ${k.main} » (${k.description})`;
  };

  const mapButtons = h(
    'div',
    { class: 'toolbar led-maps', role: 'group', 'aria-label': 'Carte LED (une par couche)' },
    target.ledMaps.map(({ index }) =>
      h(
        'button',
        { type: 'button', id: `led-map-${index}`, 'aria-pressed': String(index === mapIndex), onclick: () => handlers.onSelectMap(index) },
        layerName(index),
      ),
    ),
  );

  const effect = layerEffectModel({ reference, target, layer: mapIndex });
  const effectSection = h(
    'section',
    { class: 'led-effect', 'aria-labelledby': 'led-effect-title' },
    h('h3', { id: 'led-effect-title' }, `Effet de la couche (${layerName(mapIndex)})`),
    effect
      ? [
          h(
            'p',
            { class: `led-edit-row${effect.modified ? ' modified' : ''}` },
            h('label', { for: 'led-effect' }, `Effet de la couche, ${layerName(mapIndex)} : `),
            h(
              'select',
              {
                id: 'led-effect',
                disabled: !editable,
                'aria-describedby': 'led-effect-help',
                onchange: (e) => handlers.onEffect(Number(e.target.value)),
              },
              // Valeur lue hors 0..3 : affichée, jamais proposée à l'écriture.
              effect.known ? null : h('option', { value: String(effect.value), selected: true, disabled: true }, effect.label),
              effect.options.map((o) => h('option', { value: String(o.value), selected: o.value === effect.value }, o.name)),
            ),
            effect.modified ? h('span', { class: 'hint' }, ` · lu : ${effect.readLabel ?? '(absent)'}`) : null,
            effect.modified ? h('span', { class: 'badge warn' }, 'modifié') : null,
            ' ',
            h(
              'button',
              { type: 'button', id: 'led-effect-reset', disabled: !editable || !effect.modified, onclick: () => handlers.onEffectReset() },
              'Rétablir la valeur lue',
            ),
          ),
          h(
            'div',
            { class: 'hint', id: 'led-effect-help' },
            h('ul', {}, effect.options.map((o) => h('li', {}, h('strong', {}, o.name), ` : ${o.help}.`))),
            h(
              'p',
              {},
              'La vitesse et la luminosité ne sont pas des réglages de couche : elles se règlent depuis le clavier, par les actions LED (touches ou gestes « LED »).',
            ),
          ),
        ]
      : h('p', { class: 'hint' }, `${layerName(mapIndex)} absente de la liste des couches : effet inconnu.`),
  );

  const onBoard = KEY_LAYOUT.filter((k) => rows.has(k.index));
  const tabStop = onBoard.some((k) => k.index === selected) ? selected : onBoard[0]?.index;
  const onBoardKeydown = (e) => {
    const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key];
    const from = Number(e.target.closest?.('.led-key')?.dataset.led);
    if (!dir || !Number.isInteger(from)) return;
    e.preventDefault();
    const to = neighborKey(from, dir);
    const btn = to === null ? null : document.getElementById(`led-key-${to}`);
    if (!btn) return;
    e.currentTarget.querySelectorAll('.led-key').forEach((b) => (b.tabIndex = b === btn ? 0 : -1));
    btn.focus();
  };
  const board = h(
    'div',
    { class: 'board-scroll' },
    h(
      'div',
      {
        class: 'board led-board',
        style: { aspectRatio: `${BOARD.width} / ${BOARD.height}` },
        role: 'group',
        'aria-label': `LED des touches, ${layerName(mapIndex)} (flèches : touche voisine)`,
        onkeydown: onBoardKeydown,
      },
      onBoard.map((k) => {
        const r = rows.get(k.index);
        const label = keyLabel(k.index);
        return h(
          'button',
          {
            type: 'button',
            id: `led-key-${k.index}`,
            class: `led-key${r.modified ? ' modified' : ''}`,
            style: boxStyle(k),
            dataset: { led: String(k.index) },
            tabindex: k.index === tabStop ? '0' : '-1',
            'aria-pressed': String(selected === k.index),
            'aria-label': `LED ${hexIndex(k.index)}, touche « ${label.main} », ${label.description}, couleur ${r.hex}${r.modified ? ', modifiée' : ''}`,
            title: `${hexIndex(k.index)} · ${r.hex} · octets ${r.bytes}`,
            onclick: () => handlers.onSelectLed(k.index, { fromBoard: true }),
          },
          svg(
            'svg',
            { class: 'led-shape', viewBox: `0 0 ${k.w} ${k.h}`, 'aria-hidden': 'true', focusable: 'false' },
            svg('path', { class: 'led-body', d: k.path, fill: r.hex }),
          ),
          h('span', { class: 'led-key-label', style: { color: inkFor(r.hex), top: `${(k.labelY * 100).toFixed(1)}%` }, 'aria-hidden': 'true' }, label.main),
        );
      }),
    ),
  );

  const picker = h(
    'p',
    {},
    h('label', { for: 'led-pick' }, 'LED par numéro : '),
    h(
      'select',
      { id: 'led-pick', onchange: (e) => handlers.onSelectLed(e.target.value === '' ? null : Number(e.target.value), { fromBoard: false }) },
      h('option', { value: '', selected: !sel }, '— choisir une LED —'),
      [...rows.values()].map((r) =>
        h('option', { value: String(r.index), selected: sel?.index === r.index }, `${describe(r.index)}${r.modified ? ' — modifiée' : ''}`),
      ),
    ),
  );

  const selPanel = sel
    ? h(
        'div',
        { class: `led-edit${sel.modified ? ' modified' : ''}`, role: 'group', 'aria-label': `Couleur de la LED ${hexIndex(sel.index)}` },
        h(
          'p',
          { class: 'led-edit-row' },
          colorInput({
            id: 'led-color-sel',
            value: sel.hex,
            label: `Couleur de la LED ${hexIndex(sel.index)}, ${describe(sel.index)} : `,
            disabled: !editable,
            onChange: (hex) => handlers.onColor([sel.index], hex),
          }),
          h('span', { class: 'mono' }, ` ${sel.hex} · octets ${sel.bytes}`),
          sel.modified ? h('span', { class: 'hint' }, ` · lue : ${sel.readHex}`) : null,
          ' ',
          h(
            'button',
            { type: 'button', id: 'led-reset-sel', disabled: !editable || !sel.modified, onclick: () => handlers.onReset([sel.index]) },
            'Rétablir la valeur lue',
          ),
        ),
      )
    : h('p', { class: 'hint' }, 'Cliquez une touche (ou choisissez une LED dans la liste) pour changer sa couleur.');

  const bars = h(
    'section',
    { 'aria-label': 'Barres lumineuses' },
    h('h3', {}, 'Barres lumineuses'),
    h('p', { class: 'hint' }, 'Une couleur pour les 24 LED de la barre, comme dans NayaFlow.'),
    model.bars.map((b) =>
      h(
        'p',
        { class: `led-edit-row${b.modified ? ' modified' : ''}` },
        colorInput({
          id: `led-bar-${b.key}`,
          value: b.hex ?? '#000000',
          label: `${b.label} (LED ${hexIndex(b.first)}-${hexIndex(b.last)}) : `,
          disabled: !editable || !b.indices.length,
          onChange: (hex) => handlers.onColor(b.indices, hex),
        }),
        h('span', { class: 'mono' }, ` ${b.hex ?? '—'}`),
        b.mixed ? h('span', { class: 'badge warn' }, 'mixte') : null,
        b.modified ? h('span', { class: 'badge warn' }, 'modifiée') : null,
        ' ',
        h(
          'button',
          { type: 'button', id: `led-bar-${b.key}-reset`, disabled: !editable || !b.modified, onclick: () => handlers.onReset(b.indices) },
          'Rétablir la valeur lue',
        ),
      ),
    ),
  );

  const allIndices = allLedIndices(target, mapIndex);
  const wholeKeyboard = h(
    'section',
    { class: 'led-all', 'aria-labelledby': 'led-all-title' },
    h('h3', { id: 'led-all-title' }, 'Tout le clavier'),
    h('p', { class: 'hint', id: 'led-all-hint' }, `Une couleur pour toutes les LED (${allIndices.length} sur ${layerName(mapIndex)} : touches, LED hors touches et barres lumineuses). Les LED déjà de cette couleur ne sont pas réécrites. Attention : noir, gris et blanc s’écrivent tous 00 00 00, c’est-à-dire blanc.`),
    h(
      'p',
      { class: `led-edit-row${model.modified ? ' modified' : ''}` },
      h('label', { for: 'led-all-color' }, 'Couleur pour tout le clavier : '),
      h('input', {
        type: 'color',
        id: 'led-all-color',
        value: allColor,
        disabled: !editable,
        'aria-describedby': 'led-all-hint',
        // Mémorisée seulement (pas de rendu) : elle s'applique par les boutons ci-dessous.
        oninput: (e) => {
          const out = document.getElementById('led-all-hex');
          if (out) out.textContent = ` ${e.target.value}`;
        },
        onchange: (e) => handlers.onAllColorInput(e.target.value),
      }),
      h('span', { class: 'mono', id: 'led-all-hex' }, ` ${allColor}`),
      model.modified ? h('span', { class: 'badge warn' }, 'couche modifiée') : null,
      ' ',
      h(
        'button',
        {
          type: 'button',
          id: 'led-all-apply',
          disabled: !editable || !allIndices.length,
          title: `Toutes les LED de ${layerName(mapIndex)}`,
          onclick: () => handlers.onColorWholeMap(document.getElementById('led-all-color')?.value ?? allColor),
        },
        'Appliquer à la couche',
      ),
      h(
        'button',
        {
          type: 'button',
          id: 'led-all-apply-maps',
          disabled: !editable,
          title: 'Toutes les LED de chaque couche',
          onclick: () => handlers.onColorAllMaps(document.getElementById('led-all-color')?.value ?? allColor),
        },
        'Appliquer à toutes les couches',
      ),
      h(
        'button',
        {
          type: 'button',
          id: 'led-all-reset',
          disabled: !editable || !model.modified,
          title: `Remet toutes les LED de ${layerName(mapIndex)} à la valeur lue sur le clavier`,
          onclick: () => handlers.onReset(allIndices),
        },
        'Tout rétablir (couche)',
      ),
    ),
  );

  return h(
    'div',
    { class: 'led-screen' },
    h(
      'p',
      { class: 'hint' },
      'Chaque LED porte 3 octets : la teinte en degrés (0-359, u16 little-endian) puis la saturation (0-100), tronquées. ',
      h('strong', {}, 'La luminosité n’est pas transmise : le clavier l’ignore'),
      ' (noir, blanc et gris donnent tous 00 00 00, soit du blanc). Les couleurs sont donc affichées à pleine luminosité. Seules les LED modifiées sont écrites. N° de LED = position de la touche ; 0x58-0x6F et 0x70-0x87 sont les deux barres lumineuses.',
    ),
    mapButtons,
    error ? h('p', { class: 'error', role: 'alert' }, error) : null,
    editable ? null : h('p', { class: 'hint' }, 'Édition indisponible (lecture seule, opération en cours ou clavier déconnecté).'),
    effectSection,
    board,
    picker,
    selPanel,
    bars,
    wholeKeyboard,
    h(
      'details',
      { class: 'module-raw', open: rawOpen, ontoggle: (e) => handlers.onRawToggle(e.target.open) },
      h('summary', {}, 'Octets bruts des cartes LED'),
      rawView,
    ),
  );
}
