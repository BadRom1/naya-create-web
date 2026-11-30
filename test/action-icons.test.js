// Icônes des actions : jeu dessiné pour le projet, correspondance par identifiants.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONSUMER_USAGES, KEYBOARD_USAGES, MODIFIER_BITS, PAGE } from '../src/protocol/hid.js';
import { decodeAction, encodeHoldTap, encodeKey, encodeMo, encodeNone, encodeTrans } from '../src/protocol/records.js';
import { SHORTCUTS, pickerCatalog } from '../src/ui/action-picker-model.js';
import { keyPickerView, libraryBodyView } from '../src/ui/action-picker-view.js';
import { installFakeDom } from './helpers/fake-dom.js';
import {
  ACTION_ICON_IDS,
  ACTION_ICON_SHAPES,
  SHORTCUT_ICONS,
  SPECIAL_ICONS,
  USAGE_ICONS,
  actionIcon,
  actionIconContent,
  actionIconInfo,
  actionIconSpec,
  holdIconInfo,
  pickerSlotIcon,
  shortcutFor,
  tileIcon,
} from '../src/ui/action-icons.js';
import { setLocale } from '../src/i18n/index.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

installFakeDom();

const decoded = (bytes) => decodeAction(bytes);
const allUsageNames = new Set([...Object.values(KEYBOARD_USAGES), ...Object.values(CONSUMER_USAGES)]);

test('chaque raccourci de la bibliothèque a une icône', () => {
  assert.equal(SHORTCUTS.length, 16);
  for (const s of SHORTCUTS) assert.ok(SHORTCUT_ICONS[s.key], `raccourci ${s.key} sans icône`);
  const catalog = pickerCatalog({ layerIndices: [0, 1, 2] });
  for (const t of catalog.tiles.filter((x) => x.type === 'shortcut')) assert.ok(tileIcon(t), `tuile ${t.id} sans icône`);
});

test('chaque id référencé existe dans le jeu, et chaque nom HID existe dans les tables', () => {
  for (const [from, table] of [['USAGE_ICONS', USAGE_ICONS], ['SHORTCUT_ICONS', SHORTCUT_ICONS], ['SPECIAL_ICONS', SPECIAL_ICONS]]) {
    for (const [key, id] of Object.entries(table)) assert.ok(ACTION_ICON_IDS.includes(id), `${from}.${key} → ${id} inconnu`);
  }
  for (const name of Object.keys(USAGE_ICONS)) assert.ok(allUsageNames.has(name), `nom HID ${name} inconnu`);
  const shortcutKeys = new Set(SHORTCUTS.map((s) => s.key));
  for (const key of Object.keys(SHORTCUT_ICONS)) assert.ok(shortcutKeys.has(key), `raccourci ${key} inconnu`);
});

test('actionIcon renvoie null pour un id inconnu', () => {
  assert.equal(actionIcon('inconnu'), null);
  assert.equal(actionIcon('toString'), null);
  assert.equal(actionIcon(undefined), null);
  assert.equal(actionIconSpec('constructor'), null);
});

test('le SVG produit est décoratif, en 24×24 (viewBox, width, height) et en currentColor', () => {
  for (const id of ACTION_ICON_IDS) {
    const el = actionIcon(id);
    assert.equal(el.tagName, 'svg');
    assert.equal(el.getAttribute('aria-hidden'), 'true', id);
    assert.equal(el.getAttribute('focusable'), 'false', id);
    assert.equal(el.getAttribute('viewBox'), '0 0 24 24', id);
    assert.equal(el.getAttribute('width'), '24', id);
    assert.equal(el.getAttribute('height'), '24', id);
    assert.equal(el.getAttribute('stroke'), 'currentColor', id);
    assert.equal(el.getAttribute('fill'), 'none', id);
    assert.ok(el.children.length > 0, id);
  }
  const content = actionIconContent({ id: 'layers', layer: 2, shortcut: null });
  assert.equal(content.getAttribute('aria-hidden'), 'true');
  assert.equal(content.children[0].getAttribute('aria-hidden'), 'true');
});

test('aucune couleur codée en dur dans les formes', () => {
  for (const [id, shapes] of Object.entries(ACTION_ICON_SHAPES)) {
    for (const [tag, attrs] of shapes) {
      assert.ok(['path', 'rect', 'circle'].includes(tag), `${id} : balise ${tag}`);
      for (const [k, v] of Object.entries(attrs)) {
        assert.doesNotMatch(String(v), /#|rgb|hsl|oklch/i, `${id} : ${k}=${v}`);
        if (k === 'fill' || k === 'stroke') assert.ok(['none', 'currentColor'].includes(v), `${id} : ${k}=${v}`);
      }
    }
  }
});

test('tuiles : médias et navigation en image, lettres et Échap en texte', () => {
  const catalog = pickerCatalog({ layerIndices: [0, 1, 2] });
  const group = (key) => catalog.tabs.flatMap((t) => t.groups).find((g) => g.key === key).tiles;
  for (const t of group('media')) assert.ok(tileIcon(t), `média ${t.raw} sans icône`);
  for (const t of group('navigation').filter((x) => x.raw !== 'APPLICATION')) assert.ok(tileIcon(t), `navigation ${t.raw} sans icône`);
  for (const t of group('letters')) assert.equal(tileIcon(t), null);
  assert.equal(tileIcon(group('control').find((t) => t.raw === 'ESCAPE')), null);
  assert.deepEqual(tileIcon(group('layers').find((t) => t.layer === 1)), { id: 'layers', layer: 1, shortcut: null });
});

test('plateau : icône d’une touche, d’une couche et d’un appui long', () => {
  assert.deepEqual(actionIconInfo(decoded(encodeKey({ usage: 0xe9, page: PAGE.CONSUMER }))), { id: 'volume-up', layer: null, shortcut: null });
  assert.deepEqual(actionIconInfo(decoded(encodeKey({ usage: 0x4f }))), { id: 'arrow-right', layer: null, shortcut: null });
  assert.deepEqual(actionIconInfo(decoded(encodeMo(1))), { id: 'layers', layer: 1, shortcut: null });
  // Combinaison quelconque : pas d'icône (le texte « Ctrl+B » reste).
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x05, mods: MODIFIER_BITS.LCTRL }))), null);
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x04 }))), null);
  assert.equal(actionIconInfo(decoded(encodeTrans())), null);
  assert.equal(actionIconInfo(decoded(encodeNone())), null);
  const ht = decoded(encodeHoldTap({ layer: 2, tap: { usage: 0x2a } }));
  assert.deepEqual(actionIconInfo(ht), { id: 'backspace', layer: null, shortcut: null });
  assert.deepEqual(holdIconInfo(ht), { id: 'layers', layer: 2, shortcut: null });
  assert.equal(holdIconInfo(decoded(encodeMo(1))), null);
  assert.equal(actionIconInfo(null), null);
});

test('combinaison exactement égale à un raccourci : icône du raccourci et son nom', () => {
  const copy = actionIconInfo(decoded(encodeKey({ usage: 0x06, mods: MODIFIER_BITS.LCTRL })));
  assert.equal(copy.id, 'copy');
  assert.equal(copy.shortcut.label, 'Copier');
  // Même usage, modificateurs différents : Alt+Tab, Ctrl+Tab, Ctrl+T, Ctrl+Maj+T.
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x2b, mods: MODIFIER_BITS.LALT }))).id, 'switch-window');
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x2b, mods: MODIFIER_BITS.LCTRL }))).id, 'next-tab');
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x17, mods: MODIFIER_BITS.LCTRL }))).id, 'new-tab');
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x17, mods: MODIFIER_BITS.LCTRL | MODIFIER_BITS.LSHIFT }))).id, 'reopen-tab');
  // Un modificateur de trop, ou le modificateur droit : pas le raccourci.
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x06, mods: MODIFIER_BITS.LCTRL | MODIFIER_BITS.LSHIFT }))), null);
  assert.equal(shortcutFor(PAGE.KEYBOARD, 0x06, ['RCTRL']), null);
  assert.equal(shortcutFor(PAGE.KEYBOARD, 0x06, []), null);
  // Chaque raccourci de la liste est reconnu sur sa propre combinaison.
  for (const s of SHORTCUTS) assert.equal(shortcutFor(PAGE.KEYBOARD, s.usage, s.mods), s);
  // Emplacement « Appui » du panneau.
  assert.equal(pickerSlotIcon({ supported: true, tap: { type: 'usage', page: PAGE.KEYBOARD, usage: 0x06 }, mods: ['LCTRL'], hold: null }, 'tap').id, 'copy');
});

test('la touche Again (refaire) reste en texte', () => {
  assert.equal(USAGE_ICONS.AGAIN, undefined);
  assert.equal(actionIconInfo(decoded(encodeKey({ usage: 0x79 }))), null);
});

test('mode debug : aucune icône ne remplace un texte', () => {
  const catalog = pickerCatalog({ layerIndices: [0, 1, 2] });
  const vol = catalog.tiles.find((t) => t.raw === 'C_VOL_UP');
  assert.ok(tileIcon(vol));
  assert.equal(tileIcon(vol, { debug: true }), null);
  assert.equal(tileIcon(catalog.tiles.find((t) => t.type === 'layer'), { debug: true }), null);
  // Raccourci : l'icône est à côté du texte, elle reste.
  assert.ok(tileIcon(catalog.tiles.find((t) => t.type === 'shortcut'), { debug: true }));
  const ht = decoded(encodeHoldTap({ layer: 2, tap: { usage: 0x2a } }));
  assert.equal(actionIconInfo(ht, { debug: true }), null);
  assert.equal(holdIconInfo(ht, { debug: true }), null);
  assert.equal(actionIconInfo(decoded(encodeMo(1)), { debug: true }), null);
  assert.equal(pickerSlotIcon({ supported: true, tap: { type: 'layer', layer: 1 }, mods: [], hold: null }, 'tap', { debug: true }), null);

  // Rendu réel de la bibliothèque : en debug, toutes les tuiles carrées montrent leur texte.
  const props = (debug) => ({
    catalog, tab: 'extended', query: '', closed: new Set(), picker: { supported: true, tap: null, mods: [], hold: null },
    activeSlot: 'tap', ctx: { layer: 0, layerIndices: [0, 1, 2] }, disabledReason: null, debug,
    onTab() {}, onQuery() {}, onTile() {}, onToggleGroup() {},
  });
  const squares = (body) => body.querySelectorAll('button.tile[data-tile]').filter((b) => !b.classList.contains('wide'));
  const debugTiles = squares(libraryBodyView(props(true)));
  assert.ok(debugTiles.length > 0);
  for (const b of debugTiles) {
    assert.equal(b.querySelectorAll('svg').length, 0, b.dataset.tile);
    assert.ok(b.textContent.trim(), b.dataset.tile);
  }
  assert.ok(squares(libraryBodyView(props(false))).some((b) => b.querySelectorAll('svg').length));
});

test('tuiles à icône : le libellé reste dans le nom accessible et l’infobulle', () => {
  const catalog = pickerCatalog({ layerIndices: [0, 1, 2] });
  for (const tab of ['basic', 'extended', 'layers', 'shortcuts']) {
    const body = libraryBodyView({
      catalog, tab, query: '', closed: new Set(), picker: { supported: true, tap: null, mods: [], hold: null },
      activeSlot: 'tap', ctx: { layer: 1, layerIndices: [0, 1, 2] }, disabledReason: null, debug: false,
      onTab() {}, onQuery() {}, onTile() {}, onToggleGroup() {},
    });
    for (const b of body.querySelectorAll('button.tile[data-tile]')) {
      if (!b.querySelectorAll('svg').length) continue;
      const t = catalog.tiles.find((x) => x.id === b.dataset.tile);
      assert.ok(b.getAttribute('aria-label').startsWith(t.title), `${t.id} : ${b.getAttribute('aria-label')}`);
      assert.ok(b.getAttribute('title').startsWith(t.title), t.id);
      for (const svg of b.querySelectorAll('svg')) assert.equal(svg.getAttribute('aria-hidden'), 'true');
    }
  }
});

test('emplacement « Appui » d’un raccourci : icône, et nom du raccourci dans le nom accessible', () => {
  const picker = { supported: true, tap: { type: 'usage', page: PAGE.KEYBOARD, usage: 0x06 }, mods: ['LCTRL'], hold: null };
  const view = (debug) =>
    keyPickerView({
      picker, activeSlot: 'tap', layer: 0, currentLabel: 'Ctrl+C', modified: false, locked: false, debug,
      onSelectSlot() {}, onClearSlot() {}, onToggleModifier() {}, onSpecial() {}, onRevert() {},
    });
  const slot = view(false).querySelector('button.slot-select[id="kp-slot-tap"]');
  assert.match(slot.getAttribute('aria-label'), /^Appui : Copier \(Ctrl\+C\)/);
  assert.match(slot.getAttribute('title'), /Copier \(Ctrl\+C\)/);
  assert.equal(slot.querySelector('svg').getAttribute('data-icon'), 'copy');
  // Debug : le texte reste, sans icône.
  const debugSlot = view(true).querySelector('button.slot-select[id="kp-slot-tap"]');
  assert.equal(debugSlot.querySelector('span.slot-tile').querySelectorAll('svg').length, 0);
  assert.ok(debugSlot.querySelector('span.slot-tile').textContent.trim());
});
