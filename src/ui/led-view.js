/**
 * @module ui/led-view
 *
 * Rendering of the LED tab: map choice (one per layer), layer LED effect
 * (Solid, Breathe, Spectrum, Swirl: graphical radio buttons,
 * `effect-picker.js`), key board coloured from the map, colour pickers for
 * the chosen LED and the two light bars, "Whole keyboard" row (one colour for
 * the whole map or for all maps, reset of the whole map to the read value),
 * then the raw table. The model (`led-editor-model.js`) decides everything;
 * this module only builds the DOM.
 *
 * `ledScreenView({ reference, target, mapIndex, selected, editable, error,
 *   allColor, keyLabel, layerName, rawView, rawOpen, handlers, debug })`:
 * - `debug` false (normal mode): no LED numbers, no bytes, no non-key LEDs
 *   ("LEDs by number" list), no raw table;
 * - `allColor`: colour chosen in the "Whole keyboard" row (`#rrggbb`);
 * - `keyLabel(index) → { main, description, full, icon? }`: short label of the
 *   key on the displayed layer (empty in normal mode for a transparent key or
 *   no action), its place on the keyboard, its full sentence (normal mode) and
 *   its icon (`{ id, layer }` from `action-icons.js`, shown instead of the label);
 * - `layerName(index) → string`;
 * - `handlers`: `onSelectMap(i)`, `onSelectLed(i | null, { fromBoard })`, `onColor(leds, hex)`,
 *   `onOff(leds)` (switch off, `00 00 96`), `onOffWholeMap()`, `onOffAllMaps()`,
 *   `onReset(leds)`, `onAllColorInput(hex)` (stores the "Whole keyboard"
 *   colour without applying anything), `onColorWholeMap(hex)` (displayed
 *   map), `onColorAllMaps(hex)`, `onEffect(value)` (effect of the displayed
 *   layer), `onEffectReset()`, `onRawToggle(open)`.
 * Stable ids (focus is restored after each render): `led-map-N`,
 * `led-key-N`, `led-pick`, `led-color-sel`, `led-off-sel`, `led-reset-sel`, `led-bar-KEY`,
 * `led-bar-KEY-off`, `led-bar-KEY-reset`, `led-all-color`, `led-all-apply`, `led-all-apply-maps`,
 * `led-all-off`, `led-all-off-maps`, `led-all-reset`, `led-effect` (radio group from `effect-picker.js`, radios
 * `led-effect-N`), `led-effect-reset`.
 *
 * Board: each key is drawn by its outline (`KEY_LAYOUT[].path`), the only part
 * that receives the pointer (the bounding boxes of 0x07/0x24, 0x08/0x27,
 * 0x34/0x42 and 0x37/0x45 overlap); a single tab stop (chosen key, or the
 * first one), arrows move to the neighbouring key. A switched-off key has no
 * colour: neutral hatched fill (pattern `led-off-hatch`, theme colours), label
 * in the text colour and a small crossed-bulb icon.
 */

import { t } from '../i18n/index.js';
import { h, svg } from './dom.js';
import { actionIconContent } from './action-icons.js';
import { buttonIcon, withIcon } from './button-icons.js';
import { effectPickerView } from './effect-picker.js';
import { hexIndex } from './format.js';
import { BOARD, KEY_LAYOUT, neighborKey } from './layout.js';
import { allLedIndices, layerEffectModel, ledMapModel } from './led-editor-model.js';
import { isLedOff } from '../model/led-colors.js';

const pct = (v, total) => `${((v / total) * 100).toFixed(3)}%`;
const boxStyle = ({ x, y, w, h: ht }) => ({ left: pct(x, BOARD.width), top: pct(y, BOARD.height), width: pct(w, BOARD.width), height: pct(ht, BOARD.height) });

// LED data colours, the only hard-coded colours in src/ui: they do not depend
// on the theme (the key has this colour whatever the page background).
// test/theme.test.js rejects any other literal colour.
/** Default colour offered in the "Whole keyboard" row. */
export const DEFAULT_LED_COLOR = '#ff0000';
/**
 * Picker value of a light bar with no LED read, and of a switched-off LED or
 * bar: black, whose bytes (`00 00 00`, white) differ from every chromatic
 * colour, so choosing any other colour fires `change` and lights it again.
 */
const PICKER_NONE = '#000000';
/** Label inks drawn on top of an LED colour. */
export const LED_INK_DARK = '#111111';
export const LED_INK_LIGHT = '#ffffff';

const channel = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
/** WCAG 2.x relative luminance of a `#rrggbb` colour. */
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 0xff) + 0.7152 * channel((n >> 8) & 0xff) + 0.0722 * channel(n & 0xff);
}
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * Label ink on an LED: whichever of the two (near-black or white) has the
 * highest WCAG contrast with the colour. Theme-independent.
 */
export function ledInkFor(hex) {
  const l = luminance(hex);
  return contrast(l, luminance(LED_INK_DARK)) >= contrast(l, luminance(LED_INK_LIGHT)) ? LED_INK_DARK : LED_INK_LIGHT;
}

function colorInput({ id, value, label, disabled, onChange }) {
  return [
    h('label', { for: id }, label),
    h('input', {
      type: 'color',
      id,
      value,
      disabled,
      // `change` (not `input`): the colour is applied once chosen, not on every drag step.
      onchange: (e) => onChange(e.target.value),
    }),
  ];
}

/** "Switch off" button (crossed bulb); disabled when already off. */
function offButton({ id, label, title, disabled, onClick }) {
  return h('button', { type: 'button', id, class: 'with-icon', title, disabled, onclick: onClick }, withIcon('led-off', label));
}

/** Shared hatch pattern of switched-off keys (colours from the theme, `styles.css`). */
function offPatternDefs() {
  return svg(
    'svg',
    { class: 'led-defs', width: '0', height: '0', 'aria-hidden': 'true', focusable: 'false' },
    svg(
      'defs',
      {},
      svg(
        'pattern',
        { id: 'led-off-hatch', patternUnits: 'userSpaceOnUse', width: '7', height: '7', patternTransform: 'rotate(45)' },
        svg('rect', { class: 'led-off-bg', width: '7', height: '7' }),
        svg('path', { class: 'led-off-line', d: 'M0 0V7' }),
      ),
    ),
  );
}

export function ledScreenView({ reference, target, mapIndex, selected, editable, error, allColor = DEFAULT_LED_COLOR, keyLabel, layerName, rawView, rawOpen, handlers, debug = true }) {
  const model = ledMapModel({ reference, target, mapIndex });
  const rows = new Map([...model.keys, ...model.others].map((r) => [r.index, r]));
  let sel = selected !== null && selected !== undefined ? rows.get(selected) ?? null : null;
  // Normal mode: only key LEDs can be chosen (on the board).
  if (!debug && sel && sel.index > 0x49) sel = null;
  const offText = t('led.off.state');
  const colorText = (hex, off) => (off ? offText : hex);
  const describe = (index) => {
    if (index > 0x49) return t('led.describe.notKey', { led: hexIndex(index) });
    const k = keyLabel(index);
    if (debug) return t('led.describe.keyDebug', { led: hexIndex(index), main: k.main, description: k.description });
    // Normal mode: a transparent or no-action key has no label (as on the Keymap board).
    return k.main ? t('led.describe.key', { main: k.main, description: k.description }) : t('led.describe.keyNoLabel', { description: k.description });
  };

  const mapButtons = h(
    'div',
    { class: 'toolbar led-maps', role: 'group', 'aria-label': t('led.maps.aria') },
    target.ledMaps.map(({ index }) =>
      h(
        'button',
        { type: 'button', id: `led-map-${index}`, class: 'with-icon', 'aria-pressed': String(index === mapIndex), onclick: () => handlers.onSelectMap(index) },
        withIcon('layers', layerName(index)),
      ),
    ),
  );

  const effect = layerEffectModel({ reference, target, layer: mapIndex });
  const effectSection = h(
    'section',
    { class: 'led-effect', 'aria-labelledby': 'led-effect-title' },
    h('h3', { id: 'led-effect-title' }, t('led.effect.title', { layer: layerName(mapIndex) })),
    effect
      ? [
          effectPickerView({ effect, editable, debug, onChoose: (value) => handlers.onEffect(value) }),
          h(
            'p',
            { class: `led-edit-row${effect.modified ? ' modified' : ''}` },
            effect.modified
              ? h('span', { class: 'hint' }, effect.readLabel === null ? t('led.effect.readMissing') : t('led.effect.read', { value: effect.readLabel }))
              : null,
            effect.modified ? h('span', { class: 'badge warn' }, t('led.badge.modified')) : null,
            ' ',
            h(
              'button',
              { type: 'button', id: 'led-effect-reset', class: 'with-icon', disabled: !editable || !effect.modified, onclick: () => handlers.onEffectReset() },
              withIcon('revert', t('led.restore')),
            ),
          ),
          debug ? h('p', { class: 'hint' }, t('led.effect.speedNote')) : null,
        ]
      : h('p', { class: 'hint' }, t('led.effect.missing', { layer: layerName(mapIndex) })),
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
        'aria-label': t('led.board.aria', { layer: layerName(mapIndex) }),
        onkeydown: onBoardKeydown,
      },
      offPatternDefs(),
      onBoard.map((k) => {
        const r = rows.get(k.index);
        const label = keyLabel(k.index);
        return h(
          'button',
          {
            type: 'button',
            id: `led-key-${k.index}`,
            class: `led-key${r.modified ? ' modified' : ''}${r.off ? ' off' : ''}`,
            style: boxStyle(k),
            dataset: { led: String(k.index) },
            tabindex: k.index === tabStop ? '0' : '-1',
            'aria-pressed': String(selected === k.index),
            'aria-label': t(debug ? 'led.key.ariaDebug' : label.main ? 'led.key.aria' : 'led.key.ariaNoLabel', {
              led: hexIndex(k.index),
              main: label.main,
              full: label.full,
              description: label.description,
              color: colorText(r.hex, r.off),
              modified: r.modified ? t('led.key.modifiedSuffix') : '',
            }),
            title: debug
              ? t('led.key.titleDebug', { led: hexIndex(k.index), color: colorText(r.hex, r.off), bytes: r.bytes })
              : label.main
                ? t('led.key.title', { main: label.main, description: label.description, color: colorText(r.hex, r.off) })
                : t('led.key.titleNoLabel', { full: label.full, description: label.description, color: colorText(r.hex, r.off) }),
            onclick: () => handlers.onSelectLed(k.index, { fromBoard: true }),
          },
          svg(
            'svg',
            { class: 'led-shape', viewBox: `0 0 ${k.w} ${k.h}`, 'aria-hidden': 'true', focusable: 'false' },
            // Switched off: no fill here, the hatch comes from styles.css.
            svg('path', { class: 'led-body', d: k.path, fill: r.off ? null : r.hex }),
          ),
          r.off ? h('span', { class: 'led-key-off', 'aria-hidden': 'true' }, buttonIcon('led-off')) : null,
          h(
            'span',
            {
              class: 'led-key-label',
              style: r.off ? { top: `${(k.labelY * 100).toFixed(1)}%` } : { color: ledInkFor(r.hex), top: `${(k.labelY * 100).toFixed(1)}%` },
              'aria-hidden': 'true',
            },
            label.icon ? actionIconContent(label.icon) : label.main,
          ),
        );
      }),
    ),
  );

  const picker = !debug
    ? null
    : h(
    'p',
    {},
    h('label', { for: 'led-pick' }, t('led.picker.label')),
    h(
      'select',
      { id: 'led-pick', onchange: (e) => handlers.onSelectLed(e.target.value === '' ? null : Number(e.target.value), { fromBoard: false }) },
      h('option', { value: '', selected: !sel }, t('led.picker.none')),
      [...rows.values()].map((r) =>
        h('option', { value: String(r.index), selected: sel?.index === r.index }, r.modified ? t('led.picker.optionModified', { led: describe(r.index) }) : describe(r.index)),
      ),
    ),
  );

  const selPanel = sel
    ? h(
        'div',
        {
          class: `led-edit${sel.modified ? ' modified' : ''}`,
          role: 'group',
          'aria-label': debug ? t('led.sel.ariaDebug', { led: hexIndex(sel.index) }) : t('led.sel.aria', { target: describe(sel.index) }),
        },
        h(
          'p',
          { class: 'led-edit-row' },
          colorInput({
            id: 'led-color-sel',
            value: sel.hex ?? PICKER_NONE,
            label: debug ? t('led.sel.labelDebug', { led: hexIndex(sel.index), target: describe(sel.index) }) : t('led.sel.label', { target: describe(sel.index) }),
            disabled: !editable,
            onChange: (hex) => handlers.onColor([sel.index], hex),
          }),
          offButton({
            id: 'led-off-sel',
            label: t('led.off.button'),
            title: t('led.off.selTitle'),
            disabled: !editable || sel.off,
            onClick: () => handlers.onOff([sel.index]),
          }),
          h(
            'span',
            { class: sel.off ? 'mono led-off-state' : 'mono' },
            debug ? t('led.sel.bytesDebug', { color: colorText(sel.hex, sel.off), bytes: sel.bytes }) : ` ${colorText(sel.hex, sel.off)}`,
          ),
          sel.modified ? h('span', { class: 'hint' }, t('led.sel.read', { color: sel.readOff ? offText : sel.readHex ?? '—' })) : null,
          ' ',
          h(
            'button',
            { type: 'button', id: 'led-reset-sel', class: 'with-icon', disabled: !editable || !sel.modified, onclick: () => handlers.onReset([sel.index]) },
            withIcon('revert', t('led.restore')),
          ),
        ),
      )
    : h('p', { class: 'hint' }, t(debug ? 'led.sel.hintDebug' : 'led.sel.hintPlain'));

  const bars = h(
    'section',
    { 'aria-label': t('led.bars.title') },
    h('h3', {}, t('led.bars.title')),
    h('p', { class: 'hint' }, t(debug ? 'led.bars.hintDebug' : 'led.bars.hintPlain')),
    model.bars.map((b) =>
      h(
        'p',
        { class: `led-edit-row${b.modified ? ' modified' : ''}` },
        colorInput({
          id: `led-bar-${b.key}`,
          value: b.hex ?? PICKER_NONE,
          label: debug ? t('led.bars.labelDebug', { bar: b.label, first: hexIndex(b.first), last: hexIndex(b.last) }) : t('led.bars.label', { bar: b.label }),
          disabled: !editable || !b.indices.length,
          onChange: (hex) => handlers.onColor(b.indices, hex),
        }),
        offButton({
          id: `led-bar-${b.key}-off`,
          label: t('led.off.button'),
          title: t('led.off.barTitle', { bar: b.label }),
          disabled: !editable || !b.indices.length || b.off,
          onClick: () => handlers.onOff(b.indices),
        }),
        // Mixed bar whose first LED is off: "mixed", not "Off" (the other LEDs are lit).
        h('span', { class: b.off ? 'mono led-off-state' : 'mono' }, ` ${b.off ? offText : (b.hex ?? (b.mixed ? t('led.badge.mixed') : '—'))}`),
        b.mixed ? h('span', { class: 'badge warn' }, t('led.badge.mixed')) : null,
        b.modified ? h('span', { class: 'badge warn' }, t('led.badge.modifiedFeminine')) : null,
        ' ',
        h(
          'button',
          { type: 'button', id: `led-bar-${b.key}-reset`, class: 'with-icon', disabled: !editable || !b.modified, onclick: () => handlers.onReset(b.indices) },
          withIcon('revert', t('led.restore')),
        ),
      ),
    ),
  );

  const allIndices = allLedIndices(target, mapIndex);
  const allMapsOff = target.ledMaps.every(({ records }) => records.length > 0 && records.every((r) => isLedOff(r.value)));
  const wholeKeyboard = h(
    'section',
    { class: 'led-all', 'aria-labelledby': 'led-all-title' },
    h('h3', { id: 'led-all-title' }, t('led.all.title')),
    h(
      'p',
      { class: 'hint', id: 'led-all-hint' },
      debug ? t('led.all.hintDebug', { count: allIndices.length, layer: layerName(mapIndex) }) : t('led.all.hintPlain'),
    ),
    h(
      'p',
      { class: `led-edit-row${model.modified ? ' modified' : ''}` },
      h('label', { for: 'led-all-color' }, t('led.all.label')),
      h('input', {
        type: 'color',
        id: 'led-all-color',
        value: allColor,
        disabled: !editable,
        'aria-describedby': 'led-all-hint',
        // Stored only (no render): it is applied by the buttons below.
        oninput: (e) => {
          const out = document.getElementById('led-all-hex');
          if (out) out.textContent = ` ${e.target.value}`;
        },
        onchange: (e) => handlers.onAllColorInput(e.target.value),
      }),
      h('span', { class: 'mono', id: 'led-all-hex' }, ` ${allColor}`),
      model.modified ? h('span', { class: 'badge warn' }, t('led.badge.layerModified')) : null,
      ' ',
      h(
        'button',
        {
          type: 'button',
          class: 'with-icon',
          id: 'led-all-apply',
          disabled: !editable || !allIndices.length,
          title: t('led.all.applyLayerTitle', { layer: layerName(mapIndex) }),
          onclick: () => handlers.onColorWholeMap(document.getElementById('led-all-color')?.value ?? allColor),
        },
        withIcon('apply-layer', t('led.all.applyLayer')),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'with-icon',
          id: 'led-all-apply-maps',
          disabled: !editable,
          title: t('led.all.applyAllTitle'),
          onclick: () => handlers.onColorAllMaps(document.getElementById('led-all-color')?.value ?? allColor),
        },
        withIcon('apply-all-layers', t('led.all.applyAll')),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'with-icon',
          id: 'led-all-reset',
          disabled: !editable || !model.modified,
          title: t('led.all.resetTitle', { layer: layerName(mapIndex) }),
          onclick: () => handlers.onReset(allIndices),
        },
        withIcon('revert-layer', t('led.all.reset')),
      ),
    ),
    h(
      'p',
      { class: 'led-edit-row' },
      offButton({
        id: 'led-all-off',
        label: t('led.off.layer'),
        title: t('led.off.layerTitle', { layer: layerName(mapIndex) }),
        disabled: !editable || !allIndices.length || model.allOff,
        onClick: () => handlers.onOffWholeMap(),
      }),
      offButton({
        id: 'led-all-off-maps',
        label: t('led.off.allLayers'),
        title: t('led.off.allLayersTitle'),
        disabled: !editable || allMapsOff,
        onClick: () => handlers.onOffAllMaps(),
      }),
    ),
  );

  return h(
    'div',
    { class: 'led-screen' },
    debug
      ? h(
      'p',
      { class: 'hint' },
      t('led.screen.hintBefore'),
      h('strong', {}, t('led.screen.hintStrong')),
      t('led.screen.hintAfter'),
    )
      : null,
    mapButtons,
    error ? h('p', { class: 'error', role: 'alert' }, error) : null,
    editable ? null : h('p', { class: 'hint' }, t('led.screen.readOnly')),
    effectSection,
    board,
    picker,
    selPanel,
    bars,
    wholeKeyboard,
    debug && rawView
      ? h(
          'details',
          { class: 'module-raw', open: rawOpen, ontoggle: (e) => handlers.onRawToggle(e.target.open) },
          h('summary', {}, t('led.screen.rawSummary')),
          rawView,
        )
      : null,
  );
}
