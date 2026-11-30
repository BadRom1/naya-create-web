// Normal mode (debug mode off): readable labels, device state, change list and
// "Find a key" message, without indices or bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { actionOf, decodeAction, encodeHoldTap, encodeKey, encodeMo, encodeNone, encodeTrans } from '../src/protocol/records.js';
import { compareProfiles, setKey } from '../src/model/profile.js';
import { readFileSync } from 'node:fs';

import {
  AUTO_BACKUP_SETTING_KEY,
  DEBUG_SETTING_KEY,
  deviceHealth,
  loadAutoBackupSetting,
  loadBoolSetting,
  loadDebugSetting,
  nextFlashOptions,
  plainActionLabel,
  saveAutoBackupSetting,
  saveBoolSetting,
  saveDebugSetting,
  shortActionLabel,
  simulationActive,
} from '../src/ui/format.js';
import { filterUsages, usageOptions } from '../src/ui/editor-model.js';
import { changeSummary } from '../src/ui/change-summary.js';
import { findMessage } from '../src/ui/keycodes.js';
import { applyLedColor } from '../src/ui/led-editor-model.js';
import { readEpisodes } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const plain = (a) => plainActionLabel(decodeAction(a));
// Index ("0x05") or lower-case bytes ("07 00"); key names ("F1") do not count.
const HEX = /0x[0-9a-f]{2}|\b[0-9a-f]{2} [0-9a-f]{2}\b/;

test('normal-mode labels: readable, no codes', () => {
  assert.deepEqual(plain(encodeKey({ usage: 0x29 })), { main: 'Esc', hold: null, full: 'Esc' });
  assert.equal(plain(encodeKey({ usage: 0xe1 })).main, 'Maj');
  assert.equal(plain(encodeKey({ usage: 0x0e, mods: 0x0b })).main, 'Ctrl+Maj+Win+K');
  assert.equal(plain(encodeKey({ usage: 0xe9, page: 0x0c })).full, 'Vol+ (média)');
  assert.deepEqual(plain(encodeMo(2)), { main: 'Couche 2', hold: null, full: 'Couche 2 tant que la touche est maintenue' });
  assert.equal(plain(encodeTrans()).main, '');
  assert.equal(plain(encodeNone()).main, '');
  assert.equal(plain(encodeNone()).full, 'Aucune action');
  const ht = plain(encodeHoldTap({ layer: 1, tap: { usage: 0x28 } }));
  assert.deepEqual([ht.main, ht.hold], ['Entrée', 'Couche 1']);
  assert.match(ht.full, /^Appui court : Entrée · appui long : Couche 1/);
  assert.equal(plain([0x0f, 8, 3, 0, 0, 0, 1, 0, 0, 0]).main, 'Clic gauche');
  assert.equal(plain([0x00, 8, 3, 0, 0, 0, 2, 0, 0, 0]).main, 'Bluetooth 2');
  assert.equal(plain([0x42, 0]).full, 'Action inconnue');
  // Every action of the fixture: no index or byte, never "MO(".
  for (const l of original.layers) {
    for (const r of l.records.filter((x) => x.kind === 'key')) {
      const p = plain(actionOf(r));
      assert.ok(p.main || p.full);
      assert.doesNotMatch(`${p.main} ${p.full}`, HEX);
      assert.doesNotMatch(`${p.main} ${p.full}`, /MO\(/);
    }
  }
});

test('device state as a badge: problem, read-only or ready', () => {
  const session = (problems, blockers, profile = {}) => ({ profile, readProblems: problems, writeBlockers: () => blockers });
  assert.deepEqual(deviceHealth({ session: session([], []) }), { tone: 'ok', label: 'prêt', reasons: [] });
  assert.equal(deviceHealth({ session: session([], ['firmware inconnu']) }).label, 'lecture seule');
  assert.deepEqual(deviceHealth({ session: session([], ['firmware inconnu']) }).reasons, ['firmware inconnu']);
  assert.equal(deviceHealth({ session: session(['trame invalide'], ['x']) }).label, 'problème');
  assert.equal(deviceHealth({ session: session([], [], null) }).label, 'problème');
  assert.equal(deviceHealth({ session: session([], []), disconnected: true }).tone, 'bad');
});

test('readable change list', () => {
  let t = setKey(original, 0, 0x05, encodeNone());
  t = setKey(t, 1, 0x44, encodeMo(2));
  t = applyLedColor(original, t, 0, [0, 1, 2], '#00ff00');
  const lines = changeSummary(compareProfiles(original, t), { reference: original, target: t, moduleName: () => 'Touch' });
  assert.equal(lines[0], 'Couche 0, moitié gauche, rangée 1, colonne 6 depuis le bord : 4 → Aucune action');
  assert.match(lines[1], /^Couche 1, pouce droit, intérieur : .* → Couche 2$/);
  assert.equal(lines[2], 'Couleurs, couche 0 : 3 LED');
  for (const l of lines) assert.doesNotMatch(l, HEX);
  assert.deepEqual(changeSummary([], { reference: original, target: original }), []);
});

test('"Find a key": message without index in normal mode', () => {
  const found = { code: 'KeyA', usage: 0x04, positions: [0x20] };
  assert.match(findMessage(found), /0x20/);
  assert.equal(findMessage(found, { plain: true }), 'A → position moitié gauche, rangée 3, colonne 3 depuis le bord');
  assert.equal(findMessage({ code: 'Foo', usage: null, positions: [] }, { plain: true }), '« Foo » : touche non reconnue.');
  // Same names as the normal-mode keymap (« Maj », « ⌫ », « Verr. Maj »), not the debug-mode ones.
  assert.equal(findMessage({ code: 'ShiftLeft', usage: 0xe1, positions: [0x25] }, { plain: true }), 'Maj → position pouce gauche, extérieur');
  assert.match(findMessage({ code: 'Backspace', usage: 0x2a, positions: [0x26] }, { plain: true }), /^⌫ → position pouce droit/);
  assert.match(findMessage({ code: 'CapsLock', usage: 0x39, positions: [0x1e, 0x1f] }, { plain: true }), /^Verr\. Maj → 2 positions : moitié gauche, rangée 3, colonne 1 depuis le bord, /);
  assert.match(findMessage({ code: 'Backspace', usage: 0x2a, positions: [0x26] }), /^Bksp → position 0x26/);
});

test('normal-mode labels: keypad, media, LED, outputs', () => {
  assert.equal(plain(encodeKey({ usage: 0x55 })).main, 'Pavé *');
  assert.equal(plain(encodeKey({ usage: 0x5f })).main, 'Pavé 7');
  assert.equal(plain(encodeKey({ usage: 0xb4, page: 0x0c })).main, 'Retour rapide');
  assert.equal(plain(encodeKey({ usage: 0x82 })).main, 'Verr. Maj (à bascule)');
  assert.equal(plain(encodeKey({ usage: 0x74 })).main, 'Exécuter');
  assert.equal(plain(encodeKey({ usage: 0x80 })).main, 'Vol+');
  assert.equal(plain(encodeKey({ usage: 0x87 })).main, 'Touche internationale 1');
  // Right-hand keys distinguished from left-hand ones; AltGr stays AltGr.
  assert.deepEqual([0xe5, 0xe4, 0xe7, 0xe6].map((u) => plain(encodeKey({ usage: u })).main), ['Maj d.', 'Ctrl d.', 'Win d.', 'AltGr']);
  assert.equal(plain([0x01, 4, 0x04, 0, 0x07, 0x20]).main, 'Maj d.+A');
  // Mouse other than buttons, outputs: normal-mode vocabulary only.
  assert.deepEqual(plain([0x0f, 8, 8, 0, 0, 0, 1, 0, 0, 0]), { main: 'Zoom +1', hold: null, full: 'Souris : zoom +1' });
  assert.equal(plain([0x08, 4, 2, 0, 0, 0]).main, 'Vers Bluetooth');
  assert.equal(plain([0x08, 4, 1, 0, 0, 0]).full, 'Envoyer les touches par le câble USB');
  assert.equal(plain([0x01, 4, 0, 0, 0, 0]).main, 'Touche inconnue');
  // LED_EFFECT_SELECT SOLID, LED_COLOR RED, LED_BRIGHTNESS_UP
  assert.equal(plain([0x09, 8, 0x0d, 0, 0, 0, 0, 0, 0, 0]).main, 'Effet Solid');
  assert.equal(plain([0x09, 8, 0x0f, 0, 0, 0, 0x64, 0x64, 0, 0]).main, 'Couleur rouge');
  assert.equal(plain([0x09, 8, 0x07, 0, 0, 0, 0, 0, 0, 0]).full, 'LED plus fortes');
  assert.equal(plain([0x09, 8, 0x0d, 0, 0, 0, 0, 0, 0, 0]).full, 'LED : Effet Solid');
});

test('debug mode: off by default, remembered, tolerates missing or refusing storage', () => {
  const store = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
  };
  const s = store();
  assert.equal(loadDebugSetting(s), false);
  assert.equal(saveDebugSetting(s, true), true);
  assert.equal(s.m.get(DEBUG_SETTING_KEY), '1');
  assert.equal(loadDebugSetting(s), true);
  assert.equal(saveDebugSetting(s, false), true);
  assert.equal(s.m.has(DEBUG_SETTING_KEY), false);
  assert.equal(loadDebugSetting(s), false);
  s.setItem(DEBUG_SETTING_KEY, 'oui');
  assert.equal(loadDebugSetting(s), false);
  // Storage missing or throwing (private browsing, settings): normal mode, no exception.
  const broken = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('plein'); }, removeItem: () => { throw new Error('refusé'); } };
  assert.equal(loadDebugSetting(null), false);
  assert.equal(loadDebugSetting(broken), false);
  assert.equal(saveDebugSetting(null, true), false);
  assert.equal(saveDebugSetting(broken, true), false);
  assert.equal(saveDebugSetting(broken, false), false);
});

test('editor: plain key names, search by plain or raw name', () => {
  const opts = usageOptions();
  const byName = (n) => opts.find((o) => o.name === n);
  assert.equal(byName('KP_ASTERISK').plain, 'Pavé *');
  assert.equal(byName('LEFT_BRACKET').plain, '[');
  assert.equal(byName('LSHIFT').plain, 'Maj');
  assert.equal(byName('RSHIFT').plain, 'Maj d.');
  assert.equal(byName('C_VOL_UP').plain, 'Vol+');
  for (const o of opts) assert.doesNotMatch(o.plain, /_|^page /, o.name);
  assert.ok(filterUsages(opts, 'pavé 7').some((o) => o.name === 'KP_7'));
  assert.ok(filterUsages(opts, 'maj d').some((o) => o.name === 'RSHIFT'));
  assert.ok(filterUsages(opts, 'kp_7').some((o) => o.name === 'KP_7'));
  assert.ok(filterUsages(opts, 'copier').some((o) => o.name === 'COPY'));
});

test('debug mode: short keymap labels unchanged', () => {
  const lab = (a) => shortActionLabel(decodeAction(a)).main;
  assert.equal(lab(encodeKey({ usage: 0xe1 })), 'LShift');
  assert.equal(lab(encodeKey({ usage: 0x2a })), 'Bksp');
  assert.equal(lab(encodeKey({ usage: 0x55 })), 'KP_ASTERISK');
  assert.equal(lab([0x01, 4, 0x04, 0, 0x07, 0x20]), 'RMaj+A');
  assert.equal(lab(encodeKey({ usage: 0xb4, page: 0x0c })), 'C_REWIND');
});

const memoryStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const brokenStore = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('plein'); }, removeItem: () => { throw new Error('refusé'); } };

test('remembered boolean setting: false by default, remembered, tolerates missing or refusing storage', () => {
  const s = memoryStore();
  assert.equal(loadBoolSetting(s, 'k'), false);
  assert.equal(saveBoolSetting(s, 'k', true), true);
  assert.equal(s.m.get('k'), '1');
  assert.equal(loadBoolSetting(s, 'k'), true);
  assert.equal(saveBoolSetting(s, 'k', false), true);
  assert.equal(s.m.has('k'), false);
  assert.equal(loadBoolSetting(s, 'k'), false);
  assert.equal(loadBoolSetting(null, 'k'), false);
  assert.equal(loadBoolSetting(brokenStore, 'k'), false);
  assert.equal(saveBoolSetting(null, 'k', true), false);
  assert.equal(saveBoolSetting(brokenStore, 'k', true), false);
  assert.equal(saveBoolSetting(brokenStore, 'k', false), false);
});

test('backup-before-flash setting: false by default, remembered, key distinct from debug mode', () => {
  const s = memoryStore();
  assert.equal(loadAutoBackupSetting(s), false);
  assert.equal(saveAutoBackupSetting(s, true), true);
  assert.equal(s.m.get(AUTO_BACKUP_SETTING_KEY), '1');
  assert.equal(loadAutoBackupSetting(s), true);
  assert.equal(loadDebugSetting(s), false);
  saveDebugSetting(s, true);
  saveAutoBackupSetting(s, false);
  assert.equal(loadAutoBackupSetting(s), false);
  assert.equal(loadDebugSetting(s), true);
  assert.notEqual(AUTO_BACKUP_SETTING_KEY, DEBUG_SETTING_KEY);
  assert.equal(loadAutoBackupSetting(null), false);
  assert.equal(loadAutoBackupSetting(brokenStore), false);
  assert.equal(saveAutoBackupSetting(brokenStore, true), false);
});

test('simulation: active only in debug mode with the box checked', () => {
  assert.equal(simulationActive({ debug: false, checked: false }), false);
  assert.equal(simulationActive({ debug: false, checked: true }), false);
  assert.equal(simulationActive({ debug: true, checked: false }), false);
  assert.equal(simulationActive({ debug: true, checked: true }), true);
});

test('index.html: boxes without `checked`, simulation debug-only, backup in collapsed "Options"', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const input = (id) => html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0];
  assert.ok(input('chk-simulate'));
  assert.doesNotMatch(input('chk-simulate'), /\bchecked\b/);
  assert.ok(input('chk-auto-backup'));
  assert.doesNotMatch(input('chk-auto-backup'), /\bchecked\b/);
  // The simulation box is only visible in debug mode.
  assert.match(html, /<label class="[^"]*\bdebug-only\b[^"]*"><input type="checkbox" id="chk-simulate"/);
  // Label inside a <span> (the "write" icon is prepended by decorateButtonIcons).
  assert.match(html, /<button[^>]*id="btn-flash"[^>]*data-button-icon="write"[^>]*><span class="btn-label">Write to keyboard…<\/span><\/button>/);
  // The backup-before-flash box is in a collapsed "Options" block (no `open`), visible in both modes.
  const options = html.match(/<details class="dialog-options">[\s\S]*?<\/details>/)?.[0];
  assert.ok(options);
  assert.match(options, /<summary[^>]*>Options<\/summary>/);
  assert.match(options, /id="chk-auto-backup"/);
  assert.match(options, /Download a backup of the keyboard before writing/);
});

test('write options: simulation forced unchecked, backup never reset', () => {
  // Startup: boxes restored by the browser are ignored; backup = remembered setting.
  assert.deepEqual(nextFlashOptions({ simulate: true, autoBackup: true }, { type: 'init', storedAutoBackup: false }), { simulate: false, autoBackup: false, optionsOpen: null });
  assert.deepEqual(nextFlashOptions({ simulate: true, autoBackup: false }, { type: 'init', storedAutoBackup: true }), { simulate: false, autoBackup: true, optionsOpen: null });
  // Leaving debug mode unchecks simulation; backup is untouched.
  assert.deepEqual(nextFlashOptions({ simulate: true, autoBackup: true }, { type: 'debug', debug: false }), { simulate: false, autoBackup: true, optionsOpen: null });
  assert.deepEqual(nextFlashOptions({ simulate: false, autoBackup: false }, { type: 'debug', debug: false }), { simulate: false, autoBackup: false, optionsOpen: null });
  // Entering debug mode checks nothing.
  assert.deepEqual(nextFlashOptions({ simulate: false, autoBackup: true }, { type: 'debug', debug: true }), { simulate: false, autoBackup: true, optionsOpen: null });
  // Opening the confirmation resets nothing; "Options" opens if a download is about to start.
  assert.deepEqual(nextFlashOptions({ simulate: false, autoBackup: true }, { type: 'open-dialog' }), { simulate: false, autoBackup: true, optionsOpen: true });
  assert.deepEqual(nextFlashOptions({ simulate: false, autoBackup: false }, { type: 'open-dialog' }), { simulate: false, autoBackup: false, optionsOpen: false });
});
