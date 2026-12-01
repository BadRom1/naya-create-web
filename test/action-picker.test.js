// Graphical action picker (Keymap view): DOM-free model.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { MODIFIER_BITS, PAGE } from '../src/protocol/hid.js';
import { actionOf, decodeAction, encodeHoldTap, encodeKey, encodeMo, encodeNone, encodeTrans, writableKeyActionProblems } from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan, setKey } from '../src/model/profile.js';
import { EDITOR_KINDS, EDITOR_MODIFIERS, KEY_MODIFIERS, editorStateFromAction, usageOptions } from '../src/ui/editor-model.js';
import {
  PICKER_TABS,
  SHORTCUTS,
  applyTile,
  assignKeyPicker,
  clearSlot,
  holdAvailable,
  modifierStatus,
  pickerAction,
  pickerCatalog,
  pickerFromAction,
  pickerToEditorState,
  searchTiles,
  setSpecial,
  slotView,
  specialStatus,
  tileDropStatus,
  tileStatus,
  toggleModifier,
} from '../src/ui/action-picker-model.js';
import { readEpisodes } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const modsMaskOf = (mods) => mods.reduce((m, name) => m | MODIFIER_BITS[name], 0);
const ctx = (layer) => ({ layer, layerIndices: original.layerIndices });
const catalog = pickerCatalog({ layerIndices: original.layerIndices });
const tile = (id) => {
  const t = catalog.tiles.find((x) => x.id === id);
  assert.ok(t, `tile ${id} missing`);
  return t;
};
const usageTile = (page, usage) => catalog.tiles.find((t) => t.type === 'usage' && t.page === page && t.usage === usage);
const key = (usage) => usageTile(PAGE.KEYBOARD, usage);
const hexOf = (p, layer = 0) => toHex(pickerAction(p, ctx(layer)));
const start = (action, layer = 0) => pickerFromAction(action, ctx(layer));

test('catalog: expected tabs and groups', () => {
  assert.deepEqual(catalog.tabs.map((t) => t.label), ['Basique', 'Étendu', 'Couches', 'Raccourcis']);
  assert.deepEqual(PICKER_TABS.map((t) => t.key), ['basic', 'extended', 'layers', 'shortcuts']);
  const groups = (k) => catalog.tabs.find((t) => t.key === k).groups.map((g) => g.label);
  assert.deepEqual(groups('basic'), ['Lettres', 'Chiffres', 'Modificateurs', 'Contrôle', 'Symboles']);
  assert.deepEqual(groups('extended'), ['Navigation', 'Touches F', 'Pavé numérique', 'Médias', 'Verrous', 'International', 'Système']);
  const g = (tab, key) => catalog.tabs.find((t) => t.key === tab).groups.find((x) => x.key === key).tiles;
  assert.equal(g('basic', 'letters').length, 26);
  assert.equal(g('basic', 'digits').length, 10);
  assert.deepEqual(g('basic', 'control').map((t) => t.label), ['Esc', 'Tab', 'Entrée', '⌫', 'Suppr', 'Espace', 'Inser']);
  assert.deepEqual(g('basic', 'modifiers').map((t) => t.label), ['Ctrl', 'Maj', 'Alt', 'Win', 'Ctrl d.', 'Maj d.', 'AltGr', 'Win d.']);
  assert.equal(g('extended', 'function').length, 24);
  assert.ok(g('extended', 'media').every((t) => t.page === PAGE.CONSUMER));
  assert.ok(g('extended', 'keypad').some((t) => t.label === 'Pavé 7'));
  // Tile labels are the keymap ones; identifiers are unique.
  assert.equal(new Set(catalog.tiles.map((t) => t.id)).size, catalog.tiles.length);
});

test('catalog: covers everything the old picker offered', () => {
  // Every usage of the old list is a tile, in a single group.
  const usageTiles = catalog.tiles.filter((t) => t.type === 'usage');
  const seen = usageTiles.map((t) => `${t.page}:${t.usage}`);
  assert.equal(new Set(seen).size, seen.length);
  assert.deepEqual(new Set(seen), new Set(usageOptions().map((o) => `${o.page}:${o.usage}`)));
  // One tile per profile layer.
  assert.deepEqual(catalog.tabs.find((t) => t.key === 'layers').groups[0].tiles.map((t) => t.layer), [...original.layerIndices].sort((a, b) => a - b));
  // Every kind of the old editor is reachable.
  const reached = new Set();
  const p0 = start(encodeNone(), 1);
  reached.add(pickerToEditorState(applyTile(p0, key(0x06), 'tap', ctx(1))).kind); // key
  reached.add(pickerToEditorState(toggleModifier(applyTile(p0, key(0x06), 'tap', ctx(1)), 'LCTRL')).kind); // combo
  reached.add(pickerToEditorState(applyTile(p0, tile('l-2'), 'tap', ctx(1))).kind); // mo
  for (const a of ['sticky', 'to', 'toggle']) reached.add(pickerToEditorState(applyTile(p0, tile(`l-${a}-2`), 'tap', ctx(1))).kind);
  reached.add(pickerToEditorState(applyTile(applyTile(p0, key(0x06), 'tap', ctx(1)), tile('l-2'), 'hold', ctx(1))).kind); // holdtap
  reached.add(pickerToEditorState(applyTile(applyTile(p0, key(0x06), 'tap', ctx(1)), key(0xe1), 'hold', ctx(1))).kind); // modtap
  reached.add(pickerToEditorState(setSpecial(p0, 'trans', ctx(1))).kind);
  reached.add(pickerToEditorState(setSpecial(p0, 'none', ctx(1))).kind);
  assert.deepEqual(reached, new Set(EDITOR_KINDS.map((k) => k.kind)));
  // Chips: the left-hand modifiers (gestures), plus the right-hand ones on a key.
  assert.deepEqual(EDITOR_MODIFIERS, ['LCTRL', 'LSHIFT', 'LALT', 'LGUI']);
  assert.deepEqual(KEY_MODIFIERS, ['LCTRL', 'LSHIFT', 'LALT', 'LGUI', 'RCTRL', 'RSHIFT', 'RALT', 'RGUI']);
});

test('search: plain name, raw name, keywords, case- and accent-insensitive', () => {
  const ids = (q) => searchTiles(catalog, q).map((t) => t.id);
  assert.deepEqual(searchTiles(catalog, ''), []);
  assert.deepEqual(searchTiles(catalog, '   '), []);
  // "copier": the shortcut and the HID COPY key.
  assert.ok(ids('copier').includes('s-copy'));
  assert.ok(searchTiles(catalog, 'copier').some((t) => t.raw === 'COPY'));
  // "volume": volume from the keyboard page and from the media page.
  const vol = searchTiles(catalog, 'volume').map((t) => t.raw);
  for (const n of ['VOLUME_UP', 'VOLUME_DOWN', 'C_VOL_UP', 'C_VOL_DOWN', 'C_MUTE']) assert.ok(vol.includes(n), n);
  // "pavé 7", with or without accent: keypad 7 comes first.
  assert.equal(searchTiles(catalog, 'pavé 7')[0].raw, 'KP_7');
  assert.equal(searchTiles(catalog, 'PAVE 7')[0].raw, 'KP_7');
  // Raw HID name, with or without "_".
  assert.ok(searchTiles(catalog, 'page_up').some((t) => t.raw === 'PAGE_UP'));
  assert.ok(searchTiles(catalog, 'page up').some((t) => t.raw === 'PAGE_UP'));
  // Exact label first; usage code.
  assert.equal(searchTiles(catalog, 'esc')[0].raw, 'ESCAPE');
  assert.deepEqual(searchTiles(catalog, '0x29').map((t) => t.raw), ['ESCAPE']);
  assert.ok(ids('couche 2').includes('l-2'));
  assert.ok(ids('alt tab').includes('s-switch-window'));
  assert.deepEqual(searchTiles(catalog, 'zzzzz'), []);
});

test('transformations: key, adding and removing modifiers', () => {
  let p = start(encodeKey({ usage: 0x29 }));
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x29 })));
  p = applyTile(p, key(0x06), 'tap', ctx(0)); // C
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x06 })));
  p = toggleModifier(p, 'LCTRL'); // Ctrl+C
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x06, mods: MODIFIER_BITS.LCTRL })));
  p = toggleModifier(p, 'LSHIFT'); // Ctrl+Shift+C
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x06, mods: MODIFIER_BITS.LCTRL | MODIFIER_BITS.LSHIFT })));
  // Changing the key keeps the modifiers.
  p = applyTile(p, key(0x19), 'tap', ctx(0)); // Ctrl+Shift+V
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x19, mods: 0x03 })));
  p = toggleModifier(toggleModifier(p, 'LCTRL'), 'LSHIFT'); // V
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x19 })));
  assert.equal(pickerToEditorState(p).kind, 'key');
  // Media key: no modifier (they are dropped, chips disabled).
  p = applyTile(toggleModifier(p, 'LALT'), usageTile(PAGE.CONSUMER, 0xe9), 'tap', ctx(0));
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0xe9, page: PAGE.CONSUMER })));
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  assert.match(modifierStatus(p, 'LCTRL').reason, /média/);
  assert.throws(() => toggleModifier(p, 'LCTRL'), fr(/média/));
  // Right-hand modifier: offered as a chip on a key, bit 0x10.
  assert.equal(modifierStatus(start(encodeKey({ usage: 4 })), 'RCTRL').ok, true);
  assert.equal(hexOf(toggleModifier(start(encodeKey({ usage: 4 })), 'RCTRL')), '01 04 04 00 07 10');
});

test('transformations: momentary layer, hold = layer, ✕', () => {
  // "Layer 2" tile on the tap slot: MO(2).
  let p = applyTile(start(encodeKey({ usage: 0x04 })), tile('l-2'), 'tap', ctx(0));
  assert.equal(hexOf(p), toHex(encodeMo(2)));
  assert.equal(holdAvailable(p), false);
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  // Hold: a layer (or a modifier key, mod-tap), once the tap slot holds a key.
  p = start(encodeKey({ usage: 0x28 }));
  assert.equal(holdAvailable(p), true);
  // Key hold: a key and a shortcut are accepted on the hold too.
  assert.equal(tileStatus(p, key(0x04), 'hold', ctx(0)).ok, true);
  assert.equal(tileStatus(p, tile('s-copy'), 'hold', ctx(0)).ok, true);
  // A layer action other than MO stays refused.
  assert.match(tileStatus(p, tile('l-toggle-1'), 'hold', ctx(0)).reason, /une couche active pendant le maintien \(MO\), une touche ou un raccourci/);
  p = applyTile(p, tile('l-2'), 'hold', ctx(0));
  assert.equal(hexOf(p), toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x28 } })));
  assert.deepEqual(writableKeyActionProblems(pickerAction(p, ctx(0)), ctx(0)), []);
  // With a hold: no modifier, no layer or shortcut on tap; a key is still allowed.
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  assert.equal(tileStatus(p, tile('l-1'), 'tap', ctx(0)).ok, false);
  assert.equal(tileStatus(p, tile('s-copy'), 'tap', ctx(0)).ok, false);
  assert.throws(() => applyTile(p, tile('s-copy'), 'tap', ctx(0)), fr(/appui long/));
  p = applyTile(p, key(0x2c), 'tap', ctx(0)); // Space, hold layer 2
  assert.equal(hexOf(p), toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x2c } })));
  // Tap with modifiers: hold rejected.
  const combo = toggleModifier(start(encodeKey({ usage: 0x06 })), 'LCTRL');
  assert.equal(tileStatus(combo, tile('l-2'), 'hold', ctx(0)).ok, false);
  assert.match(tileStatus(combo, tile('l-2'), 'hold', ctx(0)).reason, /retirez/);
  // ✕ on the hold: back to a plain key; ✕ on the tap: no action.
  assert.equal(hexOf(clearSlot(p, 'hold')), toHex(encodeKey({ usage: 0x2c })));
  assert.equal(hexOf(clearSlot(p, 'tap')), toHex(encodeNone()));
  assert.equal(slotView(clearSlot(p, 'hold'), 'hold').empty, true);
  assert.equal(slotView(p, 'hold').label, 'Couche 2');
  assert.equal(slotView(p, 'tap').label, 'Espace');
});

test('transformations: transparent (never on layer 0), no action', () => {
  const p = start(encodeKey({ usage: 0x04 }), 1);
  assert.equal(specialStatus('trans', ctx(0)).ok, false);
  assert.match(specialStatus('trans', ctx(0)).reason, /couche 0/);
  assert.throws(() => setSpecial(p, 'trans', ctx(0)), fr(/couche 0/));
  assert.equal(hexOf(setSpecial(p, 'trans', ctx(1)), 1), toHex(encodeTrans()));
  assert.equal(hexOf(setSpecial(p, 'none', ctx(0))), toHex(encodeNone()));
  assert.equal(slotView(setSpecial(p, 'none', ctx(0)), 'tap').label, '—');
  // After "no action", a tile fills the tap slot again.
  assert.equal(hexOf(applyTile(setSpecial(p, 'none', ctx(0)), key(0x05), 'tap', ctx(0))), toHex(encodeKey({ usage: 0x05 })));
});

test('unrepresentable actions: nothing wrong displayed, a tile replaces them', () => {
  for (const action of [
    [0x0f, 8, 3, 0, 0, 0, 2, 0, 0, 0], // mouse button
    encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 1001 }),
    encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, flavour: 1 }),
  ]) {
    const p = start(action);
    assert.equal(p.supported, false);
    assert.equal(p.tap, null);
    assert.equal(slotView(p, 'tap').empty, true);
    assert.equal(holdAvailable(p), false);
    assert.equal(modifierStatus(p, 'LCTRL').ok, false);
    assert.equal(hexOf(applyTile(p, key(0x06), 'tap', ctx(0))), toHex(encodeKey({ usage: 0x06 })));
  }
});

test('shortcuts: bytes checked by the existing encoder and the whitelist', () => {
  const required = ['Copier', 'Coller', 'Couper', 'Annuler', 'Rétablir', 'Tout sélectionner', 'Enregistrer', 'Rechercher', 'Changer de fenêtre', 'Fermer l’onglet'];
  for (const name of required) assert.ok(SHORTCUTS.some((s) => s.label === name), name);
  const expected = {
    copy: '01 04 06 00 07 01', // Ctrl+C
    paste: '01 04 19 00 07 01', // Ctrl+V
    cut: '01 04 1b 00 07 01', // Ctrl+X
    undo: '01 04 1d 00 07 01', // Ctrl+Z
    redo: '01 04 1c 00 07 01', // Ctrl+Y
    'select-all': '01 04 04 00 07 01', // Ctrl+A
    save: '01 04 16 00 07 01', // Ctrl+S
    find: '01 04 09 00 07 01', // Ctrl+F
    'switch-window': '01 04 2b 00 07 04', // Alt+Tab
    'close-tab': '01 04 1a 00 07 01', // Ctrl+W
  };
  for (const s of SHORTCUTS) {
    const t = tile(`s-${s.key}`);
    const p = applyTile(start(encodeNone()), t, 'tap', ctx(0));
    const action = pickerAction(p, ctx(0));
    assert.equal(toHex(action), toHex(encodeKey({ usage: s.usage, mods: modsMaskOf(s.mods) })), s.key);
    if (expected[s.key]) assert.equal(toHex(action), expected[s.key], s.key);
    assert.deepEqual(writableKeyActionProblems(action, ctx(0)), [], s.key);
    // Write plan accepted (whitelist) for a profile key.
    const t2 = assignKeyPicker(original, original, 0, 0x10, p);
    const plan = diffToWritePlan(original, t2);
    assert.equal(plan.length, 1, s.key);
  }
  // A shortcut on a hold-tap replaces everything (no hidden hold).
  assert.equal(decodeAction(pickerAction(applyTile(start(encodeKey({ usage: 4 })), tile('s-copy'), 'tap', ctx(0)), ctx(0))).type, 0x01);
});

test('reassigning the read value gives an empty plan (every fixture key)', () => {
  let checked = 0;
  for (const layer of original.layerIndices) {
    for (const rec of original.layer(layer).records.filter((r) => r.kind === 'key')) {
      const p = pickerFromAction(actionOf(rec), ctx(layer));
      if (!p.supported) continue;
      // Same action as the target: same object.
      assert.equal(assignKeyPicker(original, original, layer, rec.index, p), original);
      // After another assignment, going back to the read value reuses the read record.
      const other = p.tap.type === 'none' ? applyTile(p, key(0x06), 'tap', ctx(layer)) : setSpecial(p, 'none', ctx(layer));
      const changed = assignKeyPicker(original, original, layer, rec.index, other);
      const back = assignKeyPicker(original, changed, layer, rec.index, p);
      assert.ok(compareProfiles(original, changed).length > 0, `${layer}:${rec.index}`);
      assert.deepEqual(compareProfiles(original, back), [], `${layer}:${rec.index}`);
      assert.deepEqual(diffToWritePlan(original, back), [], `${layer}:${rec.index}`);
      checked++;
    }
  }
  assert.ok(checked > 100, `${checked} keys checked`);
});

test('assignment: goes through setKey (whitelist) and counts one change', () => {
  const p = toggleModifier(applyTile(start(encodeNone()), key(0x06), 'tap', ctx(0)), 'LCTRL');
  const t = assignKeyPicker(original, original, 0, 0x10, p);
  assert.notEqual(t, original);
  assert.equal(compareProfiles(original, t).length, 1);
  const viaSetKey = setKey(original, 0, 0x10, encodeKey({ usage: 0x06, mods: 1 }));
  assert.deepEqual(diffToWritePlan(original, t), diffToWritePlan(original, viaSetKey));
  // Transparent on layer 0: rejected by the editor model.
  assert.throws(() => assignKeyPicker(original, original, 0, 0x10, { supported: true, tap: { type: 'trans' }, mods: [], hold: null }), fr(/couche 0/));
  // Nonexistent layer.
  assert.throws(() => applyTile(start(encodeNone()), { ...tile('l-1'), layer: 9 }, 'tap', ctx(0)), fr(/n’existe pas/));
  // The picker state and the detailed editor read the same action.
  const ed = editorStateFromAction(actionOf(t.layer(0).records.find((r) => r.index === 0x10)), ctx(0));
  assert.deepEqual([ed.kind, ed.usage, ed.mods], ['combo', 0x06, ['LCTRL']]);
});

test('drag and drop: a tile is accepted on a key by the same rule as a click on its « Tap » slot', () => {
  const holdTap = setKey(original, 0, 0x10, encodeHoldTap({ layer: 2, tap: { usage: 0x28 } }));
  const layerTile = catalog.tiles.find((t) => t.type === 'layer' && t.layer === 1);
  const shortcut = catalog.tiles.find((t) => t.type === 'shortcut');
  const drop = (target, index, tl, extra = {}) => tileDropStatus({ target, layer: 0, index, tile: tl, ...extra });
  // Plain key: every kind of tile.
  for (const tl of [key(0x04), layerTile, shortcut]) assert.equal(drop(original, 0x10, tl).ok, true, tl.id);
  // Hold-tap key: a key keeps the hold; a layer or a shortcut is refused, with the click's reason.
  assert.equal(drop(holdTap, 0x10, key(0x04)).ok, true);
  for (const tl of [layerTile, shortcut]) {
    const s = drop(holdTap, 0x10, tl);
    assert.equal(s.ok, false, tl.id);
    assert.equal(s.reason, tileStatus(start(actionOf(holdTap.layer(0).records.find((r) => r.index === 0x10))), tl, 'tap', ctx(0)).reason);
  }
  // Layer missing from the profile.
  assert.equal(drop(original, 0x10, { ...layerTile, id: 'l-9', layer: 9 }).ok, false);
  // Module slot (read-only, not a board key), unknown index, missing record, nothing editable.
  assert.ok(original.layer(0).records.some((r) => r.index === 0x4a));
  assert.deepEqual(drop(original, 0x4a, key(0x04)), { ok: false, reason: null });
  assert.equal(drop(original, 0x99, key(0x04)).ok, false);
  const missing = original.clone();
  missing.layer(0).records = missing.layer(0).records.filter((r) => r.index !== 0x10);
  assert.equal(drop(missing, 0x10, key(0x04)).ok, false);
  assert.equal(drop(original, 0x10, key(0x04), { editable: false }).ok, false);
  assert.equal(drop(null, 0x10, key(0x04)).ok, false);
  assert.equal(tileDropStatus({ target: original, layer: 7, index: 0x10, tile: key(0x04) }).ok, false);
  // Accepted drop = the click path: applyTile on the « Tap » slot then assignKeyPicker.
  const p = applyTile(start(actionOf(holdTap.layer(0).records.find((r) => r.index === 0x10))), key(0x2c), 'tap', ctx(0));
  const next = assignKeyPicker(original, holdTap, 0, 0x10, p);
  assert.equal(toHex(actionOf(next.layer(0).records.find((r) => r.index === 0x10))), toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x2c } })));
});
