// Key hold (PROTOCOL.md §9.3): the hold side of a hold-tap (« Hold » slot) and of
// the second-set pair (« Tap-hold » slot) may be key_press of any key a plain key
// accepts (keyboard page with any modifier mask, consumer page with mask 0), p2 = 0.
// Written by naya-create-web, verified on the keyboard on 2026-12-01 (a letter and a
// shortcut on the hold, a letter as tap-hold): no experimental marking anywhere
// (slot, change line, announcement, debug note), in English and French. The gates
// stay as strict (negatives below).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fromHex, toHex } from '../src/protocol/bytes.js';
import {
  decodeAction,
  encodeDoubleTapWrapper,
  encodeHoldTap,
  encodeKey,
  encodeKeyHold,
  encodeModTap,
  isModTapAction,
  writableKeyActionProblems,
  writableSecondSlotActionProblems,
} from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan, setKey, setKeyPair } from '../src/model/profile.js';
import { moduleConfigTypes } from '../src/model/module-settings.js';
import { planToFrames } from '../src/device/session.js';
import { buildAction, editorStateFromAction, sameEditorState } from '../src/ui/editor-model.js';
import {
  applyDoubleTile,
  applyTapHoldTile,
  applyTile,
  assignKeyPair,
  assignKeyPicker,
  clearTapHold,
  doubleTapOf,
  holdChipsOffered,
  holdModifierStatus,
  isKeyHoldPicker,
  modifierStatus,
  pickerAction,
  pickerCatalog,
  pickerFromAction,
  slotView,
  tapHoldModifierStatus,
  tapHoldTileStatus,
  tileStatus,
  toggleHoldModifier,
  toggleTapHoldModifier,
} from '../src/ui/action-picker-model.js';
import { keyPickerView } from '../src/ui/action-picker-view.js';
import { actionEditorView } from '../src/ui/action-editor.js';
import { holdIconInfo, pickerSlotIcon } from '../src/ui/action-icons.js';
import { plainActionLabel } from '../src/ui/format.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { readEpisodes } from './helpers/fixtures.js';
import { installFakeDom } from './helpers/fake-dom.js';
import { render, setLocale } from '../src/i18n/index.js';

setLocale('en');
installFakeDom();

const original = readEpisodes('lecture')[0].profile; // layer 2 holds 0x52-0x9B
const layerIndices = original.layerIndices;
const ctx = (layer) => ({ layer, layerIndices });
const catalog = pickerCatalog({ layerIndices });
const tile = (id) => catalog.tiles.find((t) => t.id === id);
const usageTile = (page, usage) => catalog.tiles.find((t) => t.type === 'usage' && t.page === page && t.usage === usage);
const key = (usage) => usageTile(0x07, usage);
const problems = (hex, layer = 0) => writableKeyActionProblems(fromHex(hex), ctx(layer)).map((p) => render(p));
const hexOf = (p, layer = 0) => toHex(pickerAction(p, ctx(layer)));

const K = 0x0e;
/** Tap K, hold Ctrl+Alt+K (LCTRL 0x01 | LALT 0x04 = 0x05), 200 ms. */
const K_CTRL_ALT_K = '03 15 01 01 00 c8 00 0e 00 07 05 00 00 00 00 0e 00 07 00 00 00 00 00';
const A_LSHIFT = '03 15 01 01 00 c8 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00';

// ---------------------------------------------------------------------------
// Encoding, decoding, round trips
// ---------------------------------------------------------------------------

test('encoding: tap K, hold Ctrl+Alt+K → 03 15 01 01 00 c8 00 0e 00 07 05 …; decoded and rebuilt identically', () => {
  const bytes = encodeKeyHold({ hold: { usage: K, mods: 0x05 }, tap: { usage: K } });
  assert.equal(toHex(bytes), K_CTRL_ALT_K);
  const d = decodeAction(bytes);
  assert.equal(d.params.holdType, 0x01);
  assert.deepEqual(d.params.hold.params.modifiers, ['LCTRL', 'LALT']);
  assert.equal(isModTapAction(bytes), false);
  // Editor state (keys only), round trip.
  const ed = editorStateFromAction(bytes, ctx(0));
  assert.equal(ed.kind, 'keyhold');
  assert.equal(ed.supported, true);
  assert.deepEqual(ed.holdKey, { page: 0x07, usage: K, mods: ['LCTRL', 'LALT'] });
  assert.equal(toHex(buildAction(ed, ctx(0))), K_CTRL_ALT_K);
  assert.equal(editorStateFromAction(bytes, { ...ctx(0), gesture: true }).supported, false);
  // Picker round trip.
  const p = pickerFromAction(bytes, ctx(0));
  assert.deepEqual(p.hold, { page: 0x07, usage: K, mods: ['LCTRL', 'LALT'] });
  assert.equal(isKeyHoldPicker(p), true);
  assert.equal(hexOf(p), K_CTRL_ALT_K);
});

test('encoding: hold a letter, a right-hand shortcut, a media key; a bare modifier key gives the mod-tap bytes', () => {
  const letter = encodeKeyHold({ hold: { usage: 0x0f }, tap: { usage: K } }); // hold L
  assert.equal(toHex(letter), '03 15 01 01 00 c8 00 0f 00 07 00 00 00 00 00 0e 00 07 00 00 00 00 00');
  const right = encodeKeyHold({ hold: { usage: K, mods: 0x50 }, tap: { usage: K } }); // RCTRL + RALT + K
  assert.equal(toHex(right), '03 15 01 01 00 c8 00 0e 00 07 50 00 00 00 00 0e 00 07 00 00 00 00 00');
  const media = encodeKeyHold({ hold: { usage: 0xe9, page: 0x0c }, tap: { usage: K } }); // C_VOL_UP
  assert.equal(toHex(media), '03 15 01 01 00 c8 00 e9 00 0c 00 00 00 00 00 0e 00 07 00 00 00 00 00');
  for (const b of [letter, right, media]) {
    assert.deepEqual(writableKeyActionProblems(b, ctx(0)), [], toHex(b));
    const ed = editorStateFromAction(b, ctx(0));
    assert.equal(ed.kind, 'keyhold');
    assert.equal(toHex(buildAction(ed, ctx(0))), toHex(b));
    assert.equal(hexOf(pickerFromAction(b, ctx(0))), toHex(b));
  }
  // Bare modifier key: exactly the mod-tap (verified), never marked experimental.
  const bare = encodeKeyHold({ hold: { usage: 0xe1 }, tap: { usage: 0x04 } });
  assert.equal(toHex(bare), A_LSHIFT);
  assert.equal(toHex(bare), toHex(encodeModTap({ modifier: 0xe1, tap: { usage: 0x04 } })));
  assert.equal(isModTapAction(bare), true);
  assert.equal(editorStateFromAction(bare, ctx(0)).kind, 'modtap');
  assert.equal(pickerFromAction(bare, ctx(0)).hold, 'LSHIFT');
  // The encoder refuses what a plain key refuses.
  assert.throws(() => encodeKeyHold({ hold: { usage: 0xe9, page: 0x0c, mods: 1 }, tap: { usage: K } }), /consumer/);
  assert.throws(() => encodeKeyHold({ hold: { usage: 0 }, tap: { usage: K } }), /unknown keyboard usage/);
  assert.throws(() => encodeKeyHold({ tap: { usage: K } }), /hold missing/);
});

test('sameEditorState: a change of the hold key or of its modifiers is a change (never silently dropped)', () => {
  const a = editorStateFromAction(fromHex(K_CTRL_ALT_K), ctx(0));
  const ed = (hold) => ({ ...a, holdKey: { ...a.holdKey, ...hold } });
  assert.equal(sameEditorState(a, ed({})), true);
  assert.equal(sameEditorState(a, ed({ mods: ['LALT', 'LCTRL'] })), true);
  assert.equal(sameEditorState(a, ed({ mods: ['LCTRL'] })), false);
  assert.equal(sameEditorState(a, ed({ usage: 0x0f })), false);
  assert.equal(sameEditorState(a, ed({ page: 0x0c })), false);
  assert.equal(sameEditorState(a, { ...a, usage: 0x0f }), false);
});

// ---------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------

test('gate: key holds accepted (keyboard page with any mask, consumer with mask 0); the rest refused', () => {
  assert.deepEqual(problems(K_CTRL_ALT_K), []);
  for (const mask of [0x00, 0x01, 0x0f, 0x10, 0xf0, 0xff]) {
    const hex = toHex(encodeKeyHold({ hold: { usage: 0x2b, mods: mask }, tap: { usage: K } }));
    assert.deepEqual(problems(hex), [], hex);
  }
  // Also inside the 0x10 wire wrapper (a key with a double tap).
  assert.deepEqual(writableKeyActionProblems(encodeDoubleTapWrapper(fromHex(K_CTRL_ALT_K)), ctx(2)), []);
  const refused = (hex, pattern) => {
    const p = problems(hex);
    assert.ok(p.length > 0, hex);
    assert.match(p.join(' | '), pattern, hex);
  };
  // Consumer hold with a mask.
  refused('03 15 01 01 00 c8 00 e9 00 0c 01 00 00 00 00 0e 00 07 00 00 00 00 00', /key_press hold e9 00 0c 01 refused: modifiers on a consumer usage/);
  // Usage 0, unknown usages, other pages.
  refused('03 15 01 01 00 c8 00 00 00 07 00 00 00 00 00 0e 00 07 00 00 00 00 00', /unknown keyboard usage 0x0/);
  refused('03 15 01 01 00 c8 00 ff 00 0c 00 00 00 00 00 0e 00 07 00 00 00 00 00', /unknown consumer usage|consumer/);
  refused('03 15 01 01 00 c8 00 04 00 09 00 00 00 00 00 0e 00 07 00 00 00 00 00', /HID page|page/);
  // Hold p2 ≠ 0.
  refused('03 15 01 01 00 c8 00 0e 00 07 05 01 00 00 00 0e 00 07 00 00 00 00 00', /non-zero p2/);
  // Hold mouse button (0x0F) or LED (0x09): not key_press, refused by shape.
  refused('03 15 0f 01 00 c8 00 03 00 00 00 01 00 00 00 0e 00 07 00 00 00 00 00', /only hold = MO or key \(key_press\)/);
  refused('03 15 09 01 00 c8 00 07 00 00 00 00 00 00 00 0e 00 07 00 00 00 00 00', /only hold = MO or key \(key_press\)/);
  // Same flavour, term and tap rules as before.
  refused('03 15 01 01 01 c8 00 0e 00 07 05 00 00 00 00 0e 00 07 00 00 00 00 00', /flavour/);
  refused('03 15 01 01 00 e9 03 0e 00 07 05 00 00 00 00 0e 00 07 00 00 00 00 00', /1001 ms/);
  refused('03 15 01 01 00 c8 00 0e 00 07 05 00 00 00 00 0e 00 07 01 00 00 00 00', /modifiers on the tap/);
});

test('gate: second set (tap-hold) inherits the key hold rules; the double tap stays a keyboard key without modifier', () => {
  const ok = (a) => assert.deepEqual(writableSecondSlotActionProblems(a, ctx(2)), [], toHex(a));
  const ko = (a, pattern) => assert.match(writableSecondSlotActionProblems(a, ctx(2)).map((p) => render(p)).join('\n'), pattern, toHex(a));
  const b = { usage: 0x05 };
  ok(encodeDoubleTapWrapper(encodeKeyHold({ hold: { usage: 0x06, mods: 0x01 }, tap: b }))); // Ctrl+C
  ok(encodeDoubleTapWrapper(encodeKeyHold({ hold: { usage: 0xe9, page: 0x0c }, tap: b }))); // Vol+
  ko(encodeDoubleTapWrapper(encodeKeyHold({ hold: { usage: 0xe9, page: 0x0c }, tap: { usage: 0xcd, page: 0x0c } })), /keyboard key \(page 07\)/);
  ko(encodeDoubleTapWrapper(encodeKeyHold({ hold: { usage: 0x06, mods: 0x01 }, tap: { usage: 0x05, mods: 0x02 } })), /modifiers on the tap/);
  const consumerMask = encodeKeyHold({ hold: { usage: 0xe9, page: 0x0c }, tap: b });
  consumerMask[2 + 5 + 3] = 0x01;
  ko(encodeDoubleTapWrapper(consumerMask), /consumer/);
});

test('no experimental predicate left: a key hold is neither a mod-tap nor marked', async () => {
  const records = await import('../src/protocol/records.js');
  const model = await import('../src/ui/action-picker-model.js');
  assert.equal(records.isExperimentalHoldAction, undefined);
  assert.equal(model.isExperimentalHold, undefined);
  // Only the bare modifier key is the mod-tap form; a modifier key with a mask is a key hold.
  assert.equal(isModTapAction(fromHex(A_LSHIFT)), true);
  assert.equal(isModTapAction(encodeDoubleTapWrapper(fromHex(A_LSHIFT))), true);
  assert.equal(isModTapAction(fromHex(K_CTRL_ALT_K)), false);
  assert.equal(isModTapAction(encodeKeyHold({ hold: { usage: 0xe1, mods: 1 }, tap: { usage: 4 } })), false);
  assert.deepEqual(writableKeyActionProblems(encodeKeyHold({ hold: { usage: 0xe1, mods: 1 }, tap: { usage: 4 } }), ctx(0)), []);
});

// ---------------------------------------------------------------------------
// Picker
// ---------------------------------------------------------------------------

test('picker « Hold »: tap K, hold K, then Ctrl and Alt chips → Ctrl+Alt+K; written through the plan', () => {
  let p = pickerFromAction(encodeKey({ usage: K }), ctx(0));
  // Before a hold: no chips on the hold side.
  assert.equal(holdChipsOffered(p), false);
  assert.match(holdModifierStatus(p, 'LCTRL').reason, /Choose a key for the hold first/);
  assert.equal(tileStatus(p, key(K), 'hold', ctx(0)).ok, true);
  p = applyTile(p, key(K), 'hold', ctx(0));
  assert.deepEqual(p.hold, { page: 0x07, usage: K, mods: [] });
  assert.equal(holdChipsOffered(p), true);
  p = toggleHoldModifier(p, 'LALT');
  p = toggleHoldModifier(p, 'LCTRL');
  assert.deepEqual(p.hold.mods, ['LCTRL', 'LALT']);
  assert.equal(holdModifierStatus(p, 'LCTRL').pressed, true);
  assert.equal(hexOf(p), K_CTRL_ALT_K);
  assert.equal(isKeyHoldPicker(p), true);
  // The tap keeps its rules: no chip, no shortcut, no layer while a hold is set.
  assert.equal(modifierStatus(p, 'LCTRL').ok, false);
  assert.equal(tileStatus(p, tile('s-copy'), 'tap', ctx(0)).ok, false);
  assert.equal(tileStatus(p, tile('l-1'), 'tap', ctx(0)).ok, false);
  // Another key on the hold keeps the chips (keyboard page), as on the tap.
  assert.deepEqual(applyTile(p, key(0x0f), 'hold', ctx(0)).hold, { page: 0x07, usage: 0x0f, mods: ['LCTRL', 'LALT'] });
  // A media key drops them, and refuses chips.
  const media = applyTile(p, usageTile(0x0c, 0xe9), 'hold', ctx(0));
  assert.deepEqual(media.hold, { page: 0x0c, usage: 0xe9, mods: [] });
  assert.match(holdModifierStatus(media, 'LCTRL').reason, /media key/);
  assert.throws(() => toggleHoldModifier(media, 'LCTRL'), /media key/);
  // A layer hold refuses chips; layer actions other than MO stay refused on the hold.
  const mo = applyTile(p, tile('l-2'), 'hold', ctx(0));
  assert.equal(mo.hold, 2);
  assert.equal(holdChipsOffered(mo), false);
  assert.match(holdModifierStatus(mo, 'LCTRL').reason, /layer hold/);
  for (const id of ['l-to-1', 'l-toggle-1', 'l-sticky-1']) assert.equal(tileStatus(p, tile(id), 'hold', ctx(0)).ok, false, id);
  // A tap with modifiers still refuses any hold.
  const combo = pickerFromAction(encodeKey({ usage: K, mods: 1 }), ctx(0));
  assert.equal(tileStatus(combo, key(K), 'hold', ctx(0)).ok, false);
  // Written to the target, planned (setKey whitelist + plan).
  const KEY = 0x10;
  const target = assignKeyPicker(original, original, 0, KEY, p);
  assert.equal(toHex(target.layer(0).records.find((r) => r.index === KEY).raw), `10 ${K_CTRL_ALT_K}`);
  assert.equal(diffToWritePlan(original, target).length, 1);
  // Changing only the hold modifiers changes the bytes (no stale reuse).
  const ctrlOnly = assignKeyPicker(original, target, 0, KEY, toggleHoldModifier(p, 'LALT'));
  assert.equal(toHex(ctrlOnly.layer(0).records.find((r) => r.index === KEY).raw), '10 03 15 01 01 00 c8 00 0e 00 07 01 00 00 00 00 0e 00 07 00 00 00 00 00');
});

test('picker « Hold »: LSHIFT is the mod-tap; a chip makes it a key hold, removing it goes back', () => {
  let p = applyTile(pickerFromAction(encodeKey({ usage: 0x04 }), ctx(0)), key(0xe1), 'hold', ctx(0));
  assert.equal(p.hold, 'LSHIFT');
  assert.equal(isKeyHoldPicker(p), false);
  assert.equal(hexOf(p), A_LSHIFT);
  assert.equal(holdChipsOffered(p), true);
  p = toggleHoldModifier(p, 'LCTRL');
  assert.deepEqual(p.hold, { page: 0x07, usage: 0xe1, mods: ['LCTRL'] });
  assert.equal(isKeyHoldPicker(p), true);
  assert.equal(hexOf(p), '03 15 01 01 00 c8 00 e1 00 07 01 00 00 00 00 04 00 07 00 00 00 00 00');
  p = toggleHoldModifier(p, 'LCTRL');
  assert.equal(p.hold, 'LSHIFT');
  assert.equal(hexOf(p), A_LSHIFT);
  // Read back: the mod-tap bytes give the string form again.
  assert.equal(pickerFromAction(fromHex(A_LSHIFT), ctx(0)).hold, 'LSHIFT');
});

test('picker « Hold »: a shortcut tile (Copy) gives Ctrl+C held; slot label and icon', () => {
  const p = applyTile(pickerFromAction(encodeKey({ usage: K }), ctx(0)), tile('s-copy'), 'hold', ctx(0));
  assert.deepEqual(p.hold, { page: 0x07, usage: 0x06, mods: ['LCTRL'] });
  assert.equal(hexOf(p), '03 15 01 01 00 c8 00 06 00 07 01 00 00 00 00 0e 00 07 00 00 00 00 00');
  assert.equal(slotView(p, 'hold').label, 'Ctrl+C');
  assert.match(slotView(p, 'hold').title, /^Ctrl\+C pressed while the key is held$/);
  assert.equal(slotView(p, 'hold', { debug: true }).label, 'LCTRL+C');
  assert.equal(pickerSlotIcon(p, 'hold').shortcut.key, 'copy');
  // Ctrl+Alt+K: no single icon (drawn as a combination by the view).
  const cak = pickerFromAction(fromHex(K_CTRL_ALT_K), ctx(0));
  assert.equal(slotView(cak, 'hold').label, 'Ctrl+Alt+K');
  assert.equal(pickerSlotIcon(cak, 'hold'), null);
  assert.equal(holdIconInfo(decodeAction(fromHex(K_CTRL_ALT_K))), null);
  assert.equal(holdIconInfo(decodeAction(pickerAction(p, ctx(0)))).shortcut.key, 'copy');
  // Labels: tap K, hold Ctrl+Alt+K.
  assert.deepEqual(plainActionLabel(decodeAction(fromHex(K_CTRL_ALT_K))), { main: 'K', hold: 'Ctrl+Alt+K', full: 'Tap: K · hold: Ctrl+Alt+K' });
});

// ---------------------------------------------------------------------------
// Tap-hold with a key or a shortcut
// ---------------------------------------------------------------------------

const KEY2 = 0x10; // a plain key of layer 2
const GRAVE = 0x35;
const device = setKeyPair(original, 2, KEY2, { wire: encodeDoubleTapWrapper(encodeKey({ usage: GRAVE })), shadow: encodeDoubleTapWrapper(encodeKey({ usage: 0x05 })) });
const dtOf = (target, reference = device) => doubleTapOf({ reference, target, layer: 2, index: KEY2 });
const shadowHex = (profile) => toHex(profile.layer(2).records.find((r) => r.index === 0x52 + KEY2).raw);

test('tap-hold: a shortcut (Copy) on the grave key with double tap b; chips; read back; clear', () => {
  const dt = dtOf(device);
  assert.equal(dt.status, 'set');
  // Before a tap-hold: no chips.
  assert.equal(holdChipsOffered(dt.picker), false);
  assert.match(tapHoldModifierStatus(dt, 'LCTRL').reason, /Choose a key for the tap-hold first/);
  const next = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dt, tile('s-copy'), ctx(2)) });
  assert.equal(shadowHex(next), '62 10 18 c8 00 03 01 01 00 c8 00 06 00 07 01 00 00 00 00 05 00 07 00 00 00 00 00');
  const sh = next.layer(2).records.find((r) => r.index === 0x52 + KEY2).raw.subarray(1);
  assert.deepEqual(writableSecondSlotActionProblems(sh, ctx(2)), []);
  assert.equal(isModTapAction(sh), false);
  assert.equal(diffToWritePlan(device, next).length, 1);
  // Read back: editable, the tap-hold is a hold key.
  const back = dtOf(next);
  assert.equal(back.status, 'set');
  assert.deepEqual(back.picker.hold, { page: 0x07, usage: 0x06, mods: ['LCTRL'] });
  // Chips: add Shift (Ctrl+Shift+C).
  const withShift = assignKeyPair(device, next, 2, KEY2, { double: toggleTapHoldModifier(back, 'LSHIFT') });
  assert.equal(shadowHex(withShift), '62 10 18 c8 00 03 01 01 00 c8 00 06 00 07 03 00 00 00 00 05 00 07 00 00 00 00 00');
  // A letter (L) as tap-hold.
  const letter = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dt, key(0x0f), ctx(2)) });
  assert.equal(shadowHex(letter), '62 10 18 c8 00 03 01 01 00 c8 00 0f 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00');
  // A modifier tap-hold stays the mod-tap form (no chip pressed, string hold).
  const shift = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dt, key(0xe1), ctx(2)) });
  assert.equal(dtOf(shift).picker.hold, 'LSHIFT');
  assert.equal(isModTapAction(shift.layer(2).records.find((r) => r.index === 0x52 + KEY2).raw.subarray(1)), true);
  // Clearing the tap-hold keeps the double tap.
  const cleared = assignKeyPair(device, next, 2, KEY2, { double: clearTapHold(back) });
  assert.equal(shadowHex(cleared), '62 10 07 c8 00 01 05 00 07 00');
  // A double tap with modifiers still refuses a tap-hold; a media double tap too.
  const mediaDt = assignKeyPair(device, device, 2, KEY2, { double: applyDoubleTile(dt, tile('u-c-cd'), ctx(2)) });
  assert.throws(() => applyTapHoldTile(dtOf(mediaDt), tile('s-copy'), ctx(2)), /keyboard key/);
});

// ---------------------------------------------------------------------------
// Change summary
// ---------------------------------------------------------------------------

test('change summary: key holds are plain lines (no « (experimental) »), EN and FR', () => {
  const KEY = 0x10;
  const target = setKey(original, 0, KEY, fromHex(K_CTRL_ALT_K));
  const opts = { reference: original, target };
  const [line] = changeSummary(compareProfiles(original, target), opts);
  assert.match(line, /^Layer 0, .*: .* → K \/ hold Ctrl\+Alt\+K$/);
  assert.match(changeGroups(compareProfiles(original, target), opts)[0].lines[0], /→ K \/ hold Ctrl\+Alt\+K$/);
  // A letter on the hold: plain too.
  const letterHold = setKey(original, 0, KEY, encodeKeyHold({ hold: { usage: 0x0f }, tap: { usage: K } }));
  assert.match(changeSummary(compareProfiles(original, letterHold), { reference: original, target: letterHold })[0], /→ K \/ hold L$/);
  // Mod-tap: unchanged.
  const modTap = setKey(original, 0, KEY, fromHex(A_LSHIFT));
  const [modLine] = changeSummary(compareProfiles(original, modTap), { reference: original, target: modTap });
  assert.match(modLine, /→ A \/ hold Shift$/);
  // Tap-hold with a shortcut.
  const th = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dtOf(device), tile('s-copy'), ctx(2)) });
  const [thLine] = changeSummary(compareProfiles(device, th), { reference: device, target: th });
  assert.match(thLine, /tap-hold: none → Ctrl\+C$/);
  for (const l of [line, thLine]) assert.doesNotMatch(l, /exp\.|experimental/i);
  setLocale('fr');
  try {
    assert.match(changeSummary(compareProfiles(original, target), opts)[0], /→ K \/ appui long Ctrl\+Alt\+K$/);
    assert.match(changeSummary(compareProfiles(device, th), { reference: device, target: th })[0], /appui puis maintien : aucun → Ctrl\+C$/);
    for (const [ref, tgt] of [[original, target], [device, th], [original, modTap], [original, letterHold]]) {
      assert.doesNotMatch(changeSummary(compareProfiles(ref, tgt), { reference: ref, target: tgt })[0], /exp\.|expérimental/i);
    }
  } finally {
    setLocale('en');
  }
});

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function texts(node, out = []) {
  if (!node) return out;
  if (node.tagName === '#text') {
    out.push(node.text);
    return out;
  }
  for (const k of ['aria-label', 'title']) {
    const v = node.getAttribute?.(k);
    if (v) out.push(v);
  }
  for (const c of node.children ?? []) texts(c, out);
  return out;
}

/** First node of a fake DOM tree matching `pred`. */
function find(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const c of node.children ?? []) {
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
}
const byId = (node, id) => find(node, (n) => n.getAttribute?.('id') === id);

const noop = () => {};
const panel = (picker, { debug = false, doubleTap = null, layer = 0 } = {}) =>
  keyPickerView({
    picker,
    activeSlot: 'tap',
    layer,
    currentLabel: '',
    modified: false,
    locked: false,
    debug,
    onSelectSlot: noop,
    onClearSlot: noop,
    onToggleModifier: noop,
    onSpecial: noop,
    onRevert: noop,
    doubleTap,
  });

test('view « Hold »: chips and combination icons for a key hold, no experimental marking (EN, FR); none for MO', () => {
  const p = pickerFromAction(fromHex(K_CTRL_ALT_K), ctx(0));
  const node = panel(p);
  const slot = node.querySelector('div.slot[data-slot="hold"]');
  assert.equal(slot.querySelectorAll('.exp-badge').length, 0);
  const select = slot.querySelector('button.slot-select');
  assert.match(select.getAttribute('aria-label'), /^Hold: /);
  // Combination icons: Ctrl, Alt, then the key text.
  const parts = slot.querySelectorAll('[data-part]').map((n) => n.getAttribute('data-part'));
  assert.deepEqual(parts, ['mod-ctrl', 'mod-alt']);
  assert.ok(texts(slot.querySelector('span.slot-tile')).includes('K'));
  // Hold chips: ids, pressed state.
  const chip = (m) => byId(node, `kp-hold-mod-${m}`);
  assert.equal(chip('LCTRL').getAttribute('aria-pressed'), 'true');
  assert.equal(chip('LALT').getAttribute('aria-pressed'), 'true');
  assert.equal(chip('LSHIFT').getAttribute('aria-pressed'), 'false');
  assert.equal(chip('RGUI').getAttribute('aria-disabled'), null);
  // Explanation behind the ⓘ (popover of the slot), no experimental wording.
  assert.equal(texts(byId(slot, 'kp-slot-hold-info')).join('\n'), 'Tap: the key; hold: this key or shortcut, pressed as long as the key is held.');
  // Debug note with the bytes, in the same popover.
  const debugInfo = byId(panel(p, { debug: true }), 'kp-slot-hold-info');
  assert.match(texts(debugInfo).join('\n'), new RegExp(`^Key hold encoding: .*${K_CTRL_ALT_K}$`, 'm'));
  // No « experimental » anywhere, key holds (a letter, a shortcut, a media key) included, in both modes.
  const letter = pickerFromAction(encodeKeyHold({ hold: { usage: 0x0f }, tap: { usage: K } }), ctx(0));
  const media = pickerFromAction(encodeKeyHold({ hold: { usage: 0xe9, page: 0x0c }, tap: { usage: K } }), ctx(0));
  for (const any of [p, letter, media, pickerFromAction(fromHex(A_LSHIFT), ctx(0)), pickerFromAction(encodeHoldTap({ layer: 2, tap: { usage: K } }), ctx(0)), pickerFromAction(encodeKey({ usage: K }), ctx(0))]) {
    for (const debug of [false, true]) {
      const n = panel(any, { debug });
      assert.equal(n.querySelectorAll('.exp-badge').length, 0);
      assert.doesNotMatch(texts(n).join('\n'), /exp\.|experimental|not verified/i);
    }
  }
  // Modifier hold: chips offered (to build a shortcut); layer hold and empty hold: no chips.
  assert.ok(byId(panel(pickerFromAction(fromHex(A_LSHIFT), ctx(0))), 'kp-hold-mod-LCTRL'));
  assert.equal(byId(panel(pickerFromAction(encodeHoldTap({ layer: 2, tap: { usage: K } }), ctx(0))), 'kp-hold-mod-LCTRL'), null);
  assert.equal(byId(panel(pickerFromAction(encodeKey({ usage: K }), ctx(0))), 'kp-hold-mod-LCTRL'), null);
  setLocale('fr');
  try {
    for (const debug of [false, true]) {
      const fr = panel(p, { debug });
      assert.match(fr.querySelector('div.slot[data-slot="hold"]').querySelector('button.slot-select').getAttribute('aria-label'), /^Appui long : /);
      assert.doesNotMatch(texts(fr).join('\n'), /exp\.|expérimental|non vérifié/i);
    }
  } finally {
    setLocale('en');
  }
});

test('view « Tap-hold »: chips with a shortcut or a letter tap-hold, no experimental marking (EN, FR)', () => {
  const th = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dtOf(device), tile('s-copy'), ctx(2)) });
  const letter = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dtOf(device), key(0x0f), ctx(2)) });
  const shift = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dtOf(device), key(0xe1), ctx(2)) });
  const tap = pickerFromAction(encodeKey({ usage: GRAVE }), ctx(2));
  const node = panel(tap, { doubleTap: dtOf(th), layer: 2, debug: true });
  const slot = node.querySelector('div.slot[data-slot="tapHold"]');
  assert.ok(slot.querySelector('svg.slot-name-icon'));
  assert.match(slot.querySelector('button.slot-select').getAttribute('aria-label'), /^Tap-hold: /);
  assert.equal(byId(node, 'kp-th-mod-LCTRL').getAttribute('aria-pressed'), 'true');
  // Its explanation in the ⓘ popover.
  assert.equal(texts(byId(slot, 'kp-slot-taphold-info')).join('\n'), 'Tap, then press again and hold: this action while held.');
  for (const profile of [th, letter, shift]) {
    for (const debug of [false, true]) {
      const n = panel(tap, { doubleTap: dtOf(profile), layer: 2, debug });
      assert.equal(n.querySelectorAll('.exp-badge').length, 0);
      assert.doesNotMatch(texts(n).join('\n'), /exp\.|experimental|not verified/i);
      setLocale('fr');
      try {
        assert.doesNotMatch(texts(panel(tap, { doubleTap: dtOf(profile), layer: 2, debug })).join('\n'), /exp\.|expérimental|non vérifié/i);
      } finally {
        setLocale('en');
      }
    }
  }
});

test('detailed editor: a key hold is shown read-only (selected disabled kind, apply disabled)', () => {
  const ed = editorStateFromAction(fromHex(K_CTRL_ALT_K), ctx(0));
  const form = actionEditorView({ ed, kinds: [], layerIndices, onUpdate: noop, onPatch: noop, onQuery: noop, onSubmit: noop, debug: false });
  const option = find(form, (n) => n.tagName?.toLowerCase() === 'option' && (n.value ?? n.getAttribute?.('value')) === 'keyhold');
  assert.ok(option);
  assert.ok(option.selected === true || option.getAttribute('selected') !== null);
  assert.ok(option.disabled === true || option.getAttribute('disabled') !== null);
  const apply = byId(form, 'ed-apply');
  assert.ok(apply.disabled === true || apply.getAttribute('disabled') !== null);
  assert.match(texts(form).join('\n'), /The hold is a key or a shortcut/);
  assert.doesNotMatch(texts(form).join('\n'), /experimental/i);
  const debugForm = actionEditorView({ ed, kinds: [], layerIndices, onUpdate: noop, onPatch: noop, onQuery: noop, onSubmit: noop, debug: true });
  assert.doesNotMatch(texts(debugForm).join('\n'), /experimental|not verified/i);
});

test('write path: the key hold and the tap-hold shortcut become frames that pass the whitelist', () => {
  const framesOf = (reference, target) => planToFrames(diffToWritePlan(reference, target), { moduleConfigTypes: moduleConfigTypes(reference) }).map((f) => toHex(f));
  // Layer 0, key 0x10: tap K, hold Ctrl+Alt+K.
  const wire = setKey(original, 0, 0x10, fromHex(K_CTRL_ALT_K));
  const wireFrames = framesOf(original, wire);
  assert.equal(wireFrames.length, 1);
  assert.ok(wireFrames[0].includes(`10 ${K_CTRL_ALT_K}`));
  // Layer 2: double tap B with the tap-hold Ctrl+C.
  const th = assignKeyPair(device, device, 2, KEY2, { double: applyTapHoldTile(dtOf(device), tile('s-copy'), ctx(2)) });
  const thFrames = framesOf(device, th);
  assert.equal(thFrames.length, 1);
  assert.ok(thFrames[0].includes('62 10 18 c8 00 03 01 01 00 c8 00 06 00 07 01 00 00 00 00 05 00 07 00 00 00 00 00'));
});

// ---------------------------------------------------------------------------
// Power-type usages: refused on a hold side only
// ---------------------------------------------------------------------------

// Hold side of a hold-tap (tap K): key_press `usage page mods`.
const holdHex = (usage, page = 0x07, mods = 0) => `03 15 01 01 00 c8 00 ${toHex(Uint8Array.of(usage & 0xff, usage >> 8, page, mods))} 00 00 00 00 0e 00 07 00 00 00 00 00`;
const anyTile = (type, page, usage, mods = []) => ({ ...(usageTile(page, usage) ?? {}), type, page, usage, mods });

test('power usages: POWER and C_POWER refused on the hold and tap-hold sides, accepted on a plain key', () => {
  const POWER = holdHex(0x66);
  const C_POWER = holdHex(0x30, 0x0c);
  assert.match(POWER, /^03 15 01 01 00 c8 00 66 00 07 00/);
  for (const h of [POWER, C_POWER]) assert.match(problems(h).join('\n'), /power key can’t be a hold, an accidental long press would fire it/, h);
  // Inside a double-tap wrapper too (the tap-hold of the second set).
  assert.notDeepEqual(writableKeyActionProblems(encodeDoubleTapWrapper(fromHex(POWER)), ctx(0)), []);
  // Plain key: unchanged rules (power keys accepted).
  assert.deepEqual(writableKeyActionProblems(encodeKey({ usage: 0x66 }), ctx(0)), []);
  assert.deepEqual(writableKeyActionProblems(encodeKey({ usage: 0x30, page: 0x0c }), ctx(0)), []);
  // A power key on the tap side of a hold-tap keeps the plain tap rules.
  assert.deepEqual(writableKeyActionProblems(encodeHoldTap({ layer: 1, tap: { usage: 0x66 } }), ctx(0)), []);
  // Picker: « Hold » and « Tap-hold » tiles refused with the reason, « Tap » accepted.
  const p = pickerFromAction(encodeKey({ usage: K }), ctx(0));
  for (const tl of [anyTile('usage', 0x07, 0x66), anyTile('usage', 0x0c, 0x30)]) {
    assert.match(tileStatus(p, tl, 'hold', ctx(0)).reason, /A power key can’t be a hold: an accidental long press would fire it\./);
    assert.match(tapHoldTileStatus(dtOf(device), tl, ctx(2)).reason, /A power key can’t be a tap-hold: an accidental long press would fire it\./);
    assert.equal(tileStatus(p, tl, 'tap', ctx(0)).ok, true);
  }
});

test('power usages: other unusual usages stay accepted on a hold side (deliberately)', () => {
  // SYSREQ, LANG1, Ctrl+Alt+Delete: unusual, but not power keys.
  for (const h of [holdHex(0x9a), holdHex(0x90), holdHex(0x4c, 0x07, 0x05)]) assert.deepEqual(problems(h), [], h);
  const p = pickerFromAction(encodeKey({ usage: K }), ctx(0));
  for (const tl of [anyTile('usage', 0x07, 0x9a), anyTile('usage', 0x07, 0x90), anyTile('shortcut', 0x07, 0x4c, ['LCTRL', 'LALT'])]) {
    assert.equal(tileStatus(p, tl, 'hold', ctx(0)).ok, true, tl.usage);
    assert.equal(tapHoldTileStatus(dtOf(device), tl, ctx(2)).ok, true, tl.usage);
  }
});

test('dictionaries: no experimental wording left, the experimental keys are gone (EN, FR)', async () => {
  const flatten = (obj, prefix = '', out = {}) => {
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === 'object') flatten(v, `${prefix}${k}.`, out);
      else out[`${prefix}${k}`] = String(v);
    }
    return out;
  };
  for (const locale of ['en', 'fr']) {
    const dict = flatten((await import(`../src/i18n/${locale}.js`)).default);
    // Only the inverted combined value of a module gesture, and any combined value on the Tune dial, are marked experimental (never seen written).
    const invertKeys = new Set([
      'changes.moduleInverted',
      'changes.inGroup.moduleInverted',
      'gesturePicker.invert.badge',
      'gesturePicker.invert.badgeFull',
      'gesturePicker.invert.badgeTitle',
      'gesturePicker.invert.debugNote',
      // Visible before toggling (switch description, aria-describedby) and on the « both directions » badges.
      'gesturePicker.invert.description',
      'gestures.combined.badgeDebugInverted',
      'gestures.combined.badgePlainInverted',
      // Any combined value on the Tune dial (never captured there).
      'changes.moduleExperimental',
      'changes.inGroup.moduleExperimental',
      'gestures.combined.badgeDebugExperimental',
      'gestures.combined.badgePlainExperimental',
      'gesturePicker.invert.badgeTitleDial',
      'gesturePicker.invert.debugNoteDial',
    ]);
    for (const [key, text] of Object.entries(dict)) {
      if (invertKeys.has(key)) continue;
      assert.doesNotMatch(text, /experiment|expériment|exp\.|not verified on the keyboard|non vérifié sur le clavier/i, `${locale} ${key}`);
    }
    for (const key of invertKeys) assert.doesNotMatch(dict[key], /hold|maintien|tap/i, `${locale} ${key}`);
    for (const key of [
      'app.keymap.stateExperimental',
      'app.picker.tapHoldExperimentalNote',
      'changes.experimental',
      'picker.view.experimentalBadge',
      'picker.view.experimentalTitle',
      'picker.view.experimentalSlot',
    ]) {
      assert.equal(dict[key], undefined, `${locale} ${key}`);
    }
  }
});
