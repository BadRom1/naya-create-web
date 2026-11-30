// Sélecteur graphique d'action (vue Keymap) : modèle sans DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { MODIFIER_BITS, PAGE } from '../src/protocol/hid.js';
import { actionOf, decodeAction, encodeHoldTap, encodeKey, encodeMo, encodeNone, encodeTrans, writableKeyActionProblems } from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan, setKey } from '../src/model/profile.js';
import { EDITOR_KINDS, EDITOR_MODIFIERS, editorStateFromAction, usageOptions } from '../src/ui/editor-model.js';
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
  tileStatus,
  toggleModifier,
} from '../src/ui/action-picker-model.js';
import { readEpisodes } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const modsMaskOf = (mods) => mods.reduce((m, name) => m | MODIFIER_BITS[name], 0);
const ctx = (layer) => ({ layer, layerIndices: original.layerIndices });
const catalog = pickerCatalog({ layerIndices: original.layerIndices });
const tile = (id) => {
  const t = catalog.tiles.find((x) => x.id === id);
  assert.ok(t, `tuile ${id} absente`);
  return t;
};
const usageTile = (page, usage) => catalog.tiles.find((t) => t.type === 'usage' && t.page === page && t.usage === usage);
const key = (usage) => usageTile(PAGE.KEYBOARD, usage);
const hexOf = (p, layer = 0) => toHex(pickerAction(p, ctx(layer)));
const start = (action, layer = 0) => pickerFromAction(action, ctx(layer));

test('catalogue : onglets et groupes attendus', () => {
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
  // Libellés des tuiles : ceux du plateau ; identifiants uniques.
  assert.equal(new Set(catalog.tiles.map((t) => t.id)).size, catalog.tiles.length);
});

test('catalogue : couvre tout ce que l’ancien sélecteur proposait', () => {
  // Chaque usage de l'ancienne liste est une tuile, dans un seul groupe.
  const usageTiles = catalog.tiles.filter((t) => t.type === 'usage');
  const seen = usageTiles.map((t) => `${t.page}:${t.usage}`);
  assert.equal(new Set(seen).size, seen.length);
  assert.deepEqual(new Set(seen), new Set(usageOptions().map((o) => `${o.page}:${o.usage}`)));
  // Une tuile par couche du profil.
  assert.deepEqual(catalog.tabs.find((t) => t.key === 'layers').groups[0].tiles.map((t) => t.layer), [...original.layerIndices].sort((a, b) => a - b));
  // Tous les types de l'ancien éditeur sont atteignables.
  const reached = new Set();
  const p0 = start(encodeNone(), 1);
  reached.add(pickerToEditorState(applyTile(p0, key(0x06), 'tap', ctx(1))).kind); // key
  reached.add(pickerToEditorState(toggleModifier(applyTile(p0, key(0x06), 'tap', ctx(1)), 'LCTRL')).kind); // combo
  reached.add(pickerToEditorState(applyTile(p0, tile('l-2'), 'tap', ctx(1))).kind); // mo
  reached.add(pickerToEditorState(applyTile(applyTile(p0, key(0x06), 'tap', ctx(1)), tile('l-2'), 'hold', ctx(1))).kind); // holdtap
  reached.add(pickerToEditorState(setSpecial(p0, 'trans', ctx(1))).kind);
  reached.add(pickerToEditorState(setSpecial(p0, 'none', ctx(1))).kind);
  assert.deepEqual(reached, new Set(EDITOR_KINDS.map((k) => k.kind)));
  // Pastilles : exactement les modificateurs de l'ancien éditeur (gauches).
  assert.deepEqual(EDITOR_MODIFIERS, ['LCTRL', 'LSHIFT', 'LALT', 'LGUI']);
});

test('recherche : nom simple, nom brut, mots-clés, sans casse ni accents', () => {
  const ids = (q) => searchTiles(catalog, q).map((t) => t.id);
  assert.deepEqual(searchTiles(catalog, ''), []);
  assert.deepEqual(searchTiles(catalog, '   '), []);
  // « copier » : le raccourci et la touche HID COPY.
  assert.ok(ids('copier').includes('s-copy'));
  assert.ok(searchTiles(catalog, 'copier').some((t) => t.raw === 'COPY'));
  // « volume » : volume de la page clavier et de la page média.
  const vol = searchTiles(catalog, 'volume').map((t) => t.raw);
  for (const n of ['VOLUME_UP', 'VOLUME_DOWN', 'C_VOL_UP', 'C_VOL_DOWN', 'C_MUTE']) assert.ok(vol.includes(n), n);
  // « pavé 7 », avec ou sans accent : la touche 7 du pavé, en premier.
  assert.equal(searchTiles(catalog, 'pavé 7')[0].raw, 'KP_7');
  assert.equal(searchTiles(catalog, 'PAVE 7')[0].raw, 'KP_7');
  // Nom brut HID, avec ou sans « _ ».
  assert.ok(searchTiles(catalog, 'page_up').some((t) => t.raw === 'PAGE_UP'));
  assert.ok(searchTiles(catalog, 'page up').some((t) => t.raw === 'PAGE_UP'));
  // Libellé exact d'abord ; code d'usage.
  assert.equal(searchTiles(catalog, 'esc')[0].raw, 'ESCAPE');
  assert.deepEqual(searchTiles(catalog, '0x29').map((t) => t.raw), ['ESCAPE']);
  // Couches et raccourcis.
  assert.ok(ids('couche 2').includes('l-2'));
  assert.ok(ids('alt tab').includes('s-switch-window'));
  assert.deepEqual(searchTiles(catalog, 'zzzzz'), []);
});

test('transformations : touche, ajout et retrait de modificateurs', () => {
  let p = start(encodeKey({ usage: 0x29 }));
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x29 })));
  p = applyTile(p, key(0x06), 'tap', ctx(0)); // C
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x06 })));
  p = toggleModifier(p, 'LCTRL'); // Ctrl+C
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x06, mods: MODIFIER_BITS.LCTRL })));
  p = toggleModifier(p, 'LSHIFT'); // Ctrl+Maj+C
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x06, mods: MODIFIER_BITS.LCTRL | MODIFIER_BITS.LSHIFT })));
  // Changer de touche garde les modificateurs.
  p = applyTile(p, key(0x19), 'tap', ctx(0)); // Ctrl+Maj+V
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x19, mods: 0x03 })));
  p = toggleModifier(toggleModifier(p, 'LCTRL'), 'LSHIFT'); // V
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0x19 })));
  assert.equal(pickerToEditorState(p).kind, 'key');
  // Touche média : pas de modificateur (ils tombent, pastilles désactivées).
  p = applyTile(toggleModifier(p, 'LALT'), usageTile(PAGE.CONSUMER, 0xe9), 'tap', ctx(0));
  assert.equal(hexOf(p), toHex(encodeKey({ usage: 0xe9, page: PAGE.CONSUMER })));
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  assert.match(modifierStatus(p, 'LCTRL').reason, /média/);
  assert.throws(() => toggleModifier(p, 'LCTRL'), fr(/média/));
  // Modificateur droit : jamais proposé en pastille.
  assert.equal(modifierStatus(start(encodeKey({ usage: 4 })), 'RCTRL').ok, false);
});

test('transformations : couche momentanée, maintien = couche, ✕', () => {
  // Tuile « Couche 2 » sur l'appui : MO(2).
  let p = applyTile(start(encodeKey({ usage: 0x04 })), tile('l-2'), 'tap', ctx(0));
  assert.equal(hexOf(p), toHex(encodeMo(2)));
  assert.equal(holdAvailable(p), false);
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  // Appui long : seulement une couche, une fois l'appui rempli par une touche.
  p = start(encodeKey({ usage: 0x28 }));
  assert.equal(holdAvailable(p), true);
  assert.equal(tileStatus(p, key(0x04), 'hold', ctx(0)).ok, false);
  assert.match(tileStatus(p, key(0x04), 'hold', ctx(0)).reason, /qu’une couche/);
  assert.equal(tileStatus(p, tile('s-copy'), 'hold', ctx(0)).ok, false);
  p = applyTile(p, tile('l-2'), 'hold', ctx(0));
  assert.equal(hexOf(p), toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x28 } })));
  assert.deepEqual(writableKeyActionProblems(pickerAction(p, ctx(0)), ctx(0)), []);
  // Avec un appui long : pas de modificateur, pas de couche ni de raccourci en appui ; une touche reste possible.
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  assert.equal(tileStatus(p, tile('l-1'), 'tap', ctx(0)).ok, false);
  assert.equal(tileStatus(p, tile('s-copy'), 'tap', ctx(0)).ok, false);
  assert.throws(() => applyTile(p, tile('s-copy'), 'tap', ctx(0)), fr(/appui long/));
  p = applyTile(p, key(0x2c), 'tap', ctx(0)); // Espace, maintien couche 2
  assert.equal(hexOf(p), toHex(encodeHoldTap({ layer: 2, tap: { usage: 0x2c } })));
  // Appui avec modificateurs : appui long refusé.
  const combo = toggleModifier(start(encodeKey({ usage: 0x06 })), 'LCTRL');
  assert.equal(tileStatus(combo, tile('l-2'), 'hold', ctx(0)).ok, false);
  assert.match(tileStatus(combo, tile('l-2'), 'hold', ctx(0)).reason, /retirez/);
  // ✕ sur l'appui long : la touche redevient simple ; ✕ sur l'appui : aucune action.
  assert.equal(hexOf(clearSlot(p, 'hold')), toHex(encodeKey({ usage: 0x2c })));
  assert.equal(hexOf(clearSlot(p, 'tap')), toHex(encodeNone()));
  assert.equal(slotView(clearSlot(p, 'hold'), 'hold').empty, true);
  assert.equal(slotView(p, 'hold').label, 'Couche 2');
  assert.equal(slotView(p, 'tap').label, 'Espace');
});

test('transformations : transparente (jamais en couche 0), aucune action', () => {
  const p = start(encodeKey({ usage: 0x04 }), 1);
  assert.equal(specialStatus('trans', ctx(0)).ok, false);
  assert.match(specialStatus('trans', ctx(0)).reason, /couche 0/);
  assert.throws(() => setSpecial(p, 'trans', ctx(0)), fr(/couche 0/));
  assert.equal(hexOf(setSpecial(p, 'trans', ctx(1)), 1), toHex(encodeTrans()));
  assert.equal(hexOf(setSpecial(p, 'none', ctx(0))), toHex(encodeNone()));
  assert.equal(slotView(setSpecial(p, 'none', ctx(0)), 'tap').label, '—');
  // Après « aucune action », une tuile remplit de nouveau l'appui.
  assert.equal(hexOf(applyTile(setSpecial(p, 'none', ctx(0)), key(0x05), 'tap', ctx(0))), toHex(encodeKey({ usage: 0x05 })));
});

test('actions non représentables : rien de faux affiché, une tuile les remplace', () => {
  for (const action of [
    [0x0f, 8, 3, 0, 0, 0, 2, 0, 0, 0], // bouton de souris
    encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 250 }),
    Uint8Array.from([0x01, 4, 0x04, 0, 0x07, MODIFIER_BITS.RCTRL]), // Ctrl droit (non confirmé)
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

test('raccourcis : octets vérifiés par l’encodeur existant et la liste blanche', () => {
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
    // Plan d'écriture accepté (liste blanche) pour une touche du profil.
    const t2 = assignKeyPicker(original, original, 0, 0x10, p);
    const plan = diffToWritePlan(original, t2);
    assert.equal(plan.length, 1, s.key);
  }
  // Un raccourci sur un appui long remplace tout (aucun appui long caché).
  assert.equal(decodeAction(pickerAction(applyTile(start(encodeKey({ usage: 4 })), tile('s-copy'), 'tap', ctx(0)), ctx(0))).type, 0x01);
});

test('réaffecter la valeur lue donne un plan vide (toutes les touches de la fixture)', () => {
  let checked = 0;
  for (const layer of original.layerIndices) {
    for (const rec of original.layer(layer).records.filter((r) => r.kind === 'key')) {
      const p = pickerFromAction(actionOf(rec), ctx(layer));
      if (!p.supported) continue;
      // Même action que la cible : même objet.
      assert.equal(assignKeyPicker(original, original, layer, rec.index, p), original);
      // Après une autre affectation, revenir à la valeur lue reprend l'enregistrement lu.
      const other = p.tap.type === 'none' ? applyTile(p, key(0x06), 'tap', ctx(layer)) : setSpecial(p, 'none', ctx(layer));
      const changed = assignKeyPicker(original, original, layer, rec.index, other);
      const back = assignKeyPicker(original, changed, layer, rec.index, p);
      assert.ok(compareProfiles(original, changed).length > 0, `${layer}:${rec.index}`);
      assert.deepEqual(compareProfiles(original, back), [], `${layer}:${rec.index}`);
      assert.deepEqual(diffToWritePlan(original, back), [], `${layer}:${rec.index}`);
      checked++;
    }
  }
  assert.ok(checked > 100, `${checked} touches vérifiées`);
});

test('affectation : passe par setKey (liste blanche) et compte une modification', () => {
  const p = toggleModifier(applyTile(start(encodeNone()), key(0x06), 'tap', ctx(0)), 'LCTRL');
  const t = assignKeyPicker(original, original, 0, 0x10, p);
  assert.notEqual(t, original);
  assert.equal(compareProfiles(original, t).length, 1);
  const viaSetKey = setKey(original, 0, 0x10, encodeKey({ usage: 0x06, mods: 1 }));
  assert.deepEqual(diffToWritePlan(original, t), diffToWritePlan(original, viaSetKey));
  // Transparente en couche 0 : refusée par le modèle de l'éditeur.
  assert.throws(() => assignKeyPicker(original, original, 0, 0x10, { supported: true, tap: { type: 'trans' }, mods: [], hold: null }), fr(/couche 0/));
  // Couche inexistante.
  assert.throws(() => applyTile(start(encodeNone()), { ...tile('l-1'), layer: 9 }, 'tap', ctx(0)), fr(/n’existe pas/));
  // L'état du sélecteur et l'éditeur détaillé lisent la même action.
  const ed = editorStateFromAction(actionOf(t.layer(0).records.find((r) => r.index === 0x10)), ctx(0));
  assert.deepEqual([ed.kind, ed.usage, ed.mods], ['combo', 0x06, ['LCTRL']]);
});
