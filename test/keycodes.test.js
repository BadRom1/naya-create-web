import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { fromBackup } from '../src/model/profile.js';
import { KEYBOARD_USAGES } from '../src/protocol/hid.js';
import {
  CODE_TO_USAGE,
  FIND_EDITABLE_SELECTOR,
  findKeyPositions,
  findMessage,
  shouldInterceptFindKey,
  usageForCode,
  usagesForCode,
} from '../src/ui/keycodes.js';
import { setLocale } from '../src/i18n/index.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const demo = fromBackup(readFileSync(new URL('../demo/demo-profile.json', import.meta.url), 'utf8'));
const layer0 = demo.layer(0).records;
const find = (code) => findKeyPositions(layer0, usagesForCode(code));

test('event.code → usage HID page 0x07 (UI Events / HID Usage Tables)', () => {
  const expected = {
    KeyA: 0x04,
    KeyP: 0x13,
    KeyZ: 0x1d,
    Digit1: 0x1e,
    Digit9: 0x26,
    Digit0: 0x27,
    Enter: 0x28,
    Escape: 0x29,
    Backspace: 0x2a,
    Tab: 0x2b,
    Space: 0x2c,
    Minus: 0x2d,
    Backquote: 0x35,
    Slash: 0x38,
    CapsLock: 0x39,
    F1: 0x3a,
    F12: 0x45,
    PrintScreen: 0x46,
    ArrowUp: 0x52,
    NumpadDivide: 0x54,
    NumpadEnter: 0x58,
    Numpad1: 0x59,
    Numpad0: 0x62,
    NumpadDecimal: 0x63,
    IntlBackslash: 0x64,
    ContextMenu: 0x65,
    F13: 0x68,
    F24: 0x73,
    IntlRo: 0x87,
    IntlYen: 0x89,
    ControlLeft: 0xe0,
    ShiftLeft: 0xe1,
    MetaRight: 0xe7,
  };
  for (const [code, usage] of Object.entries(expected)) assert.equal(usageForCode(code), usage, code);
  assert.equal(usageForCode('Unidentified'), null);
  assert.equal(usageForCode('toString'), null);
  assert.deepEqual(usagesForCode('Backslash'), [0x31, 0x32]);
  assert.deepEqual(usagesForCode('Fn'), []);
  // Tout usage de la table a un nom HID.
  for (const [code, usage] of Object.entries(CODE_TO_USAGE)) assert.ok(KEYBOARD_USAGES[usage], code);
});

test('recherche de positions sur la couche 0 du profil de démo', () => {
  assert.deepEqual(find('KeyP'), [0x1b]);
  assert.deepEqual(find('Tab'), [0x10, 0x11]);
  // 0x07 : hold-tap dont le tap est ENTER ; 0x43 : ENTER simple.
  assert.deepEqual(find('Enter'), [0x07, 0x43]);
  // NumpadEnter est un autre usage (0x58).
  assert.deepEqual(find('NumpadEnter'), []);
  // 0x08 : hold-tap dont le tap est DELETE.
  assert.deepEqual(find('Delete'), [0x08]);
  assert.deepEqual(find('Space'), [0x35, 0x36, 0x42, 0x45]);
  // Modificateurs recherchés comme usages autonomes.
  assert.deepEqual(find('ShiftLeft'), [0x25, 0x2e, 0x2f]);
  assert.deepEqual(find('ShiftRight'), [0x3c, 0x3d]);
  assert.deepEqual(find('ControlLeft'), [0x3f]);
  assert.deepEqual(find('F1'), []);
  assert.deepEqual(find('Unidentified'), []);
});

test('recherche : ignore les enregistrements hors grille', () => {
  const r = layer0.find((x) => x.index === 0x1b);
  const fakeSecond = { ...r, index: 0x6d, kind: 'second' };
  assert.deepEqual(findKeyPositions([...layer0, fakeSecond], usagesForCode('KeyP')), [0x1b]);
});

test('messages du mode Trouver', () => {
  assert.equal(findMessage({ code: 'KeyP', usage: 0x13, positions: [0x1b] }), 'P → position 0x1b (moitié droite, rangée 2)');
  assert.equal(
    findMessage({ code: 'Tab', usage: 0x2b, positions: [0x10, 0x11] }),
    'Tab → 2 positions : 0x10 (moitié gauche, rangée 2), 0x11 (moitié gauche, rangée 2)',
  );
  assert.match(findMessage({ code: 'F1', usage: 0x3a, positions: [] }), /aucune position trouvée/);
  assert.match(findMessage({ code: 'Fn', usage: null, positions: [] }), /non reconnue/);
});

// --- Décision du mode « Trouver une touche » (sans DOM) ----------------------

/** Cible factice : `closest(sel)` répond selon les sélecteurs qu'elle « vérifie ». */
const target = (...matches) => ({ closest: (sel) => (sel.split(',').some((x) => matches.includes(x.trim())) ? {} : null) });
const key = (props = {}) => ({ type: 'keydown', key: 'a', code: 'KeyA', repeat: false, target: target(), ...props });

test('Trouver : une touche ordinaire est cherchée', () => {
  assert.equal(shouldInterceptFindKey(key()), 'find');
  assert.equal(shouldInterceptFindKey(key({ key: 'Enter', code: 'Enter' })), 'find');
  assert.equal(shouldInterceptFindKey(key({ key: 'A', shiftKey: true })), 'find');
});

test('Trouver : Échap sans modificateur fait sortir, avec modificateur non', () => {
  assert.equal(shouldInterceptFindKey(key({ key: 'Escape', code: 'Escape' })), 'exit');
  assert.equal(shouldInterceptFindKey(key({ key: 'Escape', code: 'Escape', repeat: true })), 'exit');
  for (const mod of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey']) {
    assert.equal(shouldInterceptFindKey(key({ key: 'Escape', code: 'Escape', [mod]: true })), 'find', mod);
  }
});

test('Trouver : la répétition et le relâchement sont bloqués sans recherche', () => {
  assert.equal(shouldInterceptFindKey(key({ repeat: true })), 'block');
  assert.equal(shouldInterceptFindKey(key({ type: 'keyup' })), 'block');
  // Le relâchement d'Échap ne fait jamais sortir.
  assert.equal(shouldInterceptFindKey(key({ type: 'keyup', key: 'Escape' })), 'block');
});

test('Trouver : la saisie dans un champ éditable passe, Échap comprise', () => {
  for (const sel of ['input', 'select', 'textarea', '[contenteditable]', 'dialog']) {
    assert.ok(FIND_EDITABLE_SELECTOR.split(',').map((x) => x.trim()).includes(sel), sel);
    assert.equal(shouldInterceptFindKey(key({ target: target(sel) })), 'pass', sel);
    assert.equal(shouldInterceptFindKey(key({ target: target(sel), key: 'Escape' })), 'pass', sel);
    assert.equal(shouldInterceptFindKey(key({ target: target(sel), type: 'keyup' })), 'pass', sel);
  }
});

test('Trouver : rien n’est capté quand un dialogue est ouvert', () => {
  assert.equal(shouldInterceptFindKey(key(), { dialogOpen: true }), 'pass');
  assert.equal(shouldInterceptFindKey(key({ key: 'Escape' }), { dialogOpen: true }), 'pass');
  assert.equal(shouldInterceptFindKey(key({ type: 'keyup' }), { dialogOpen: true }), 'pass');
});

test('Trouver : une cible sans closest (document, window) n’est pas un champ', () => {
  assert.equal(shouldInterceptFindKey(key({ target: {} })), 'find');
  assert.equal(shouldInterceptFindKey(key({ target: null })), 'find');
  assert.equal(shouldInterceptFindKey(key({ target: undefined, key: 'Escape' })), 'exit');
});
