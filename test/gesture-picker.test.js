// Graphical picker for module gestures (Modules tab): DOM-free model.
// The gesture context only offers what the old gesture editor offered, and every
// write goes through the same model functions: same bytes as the old path, the
// real captures (gestes, gestes2, led) and the real flashes from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { PAGE } from '../src/protocol/hid.js';
import { actionOf, encodeKey } from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan } from '../src/model/profile.js';
import { moduleConfigTypes } from '../src/model/module-settings.js';
import { planToFrames } from '../src/device/session.js';
import { EDITOR_MODIFIERS, GESTURE_KINDS, MOUSE_BUTTONS, buildAction, usageOptions } from '../src/ui/editor-model.js';
import {
  COMBINED_NONE,
  applyCombinedValue,
  applyGestureEdit,
  applySetting,
  clearGesture,
  combinedOptions,
  gestureModel,
  resetRecord,
} from '../src/ui/module-editor-model.js';
import {
  GESTURE_PICKER_TABS,
  applyGestureTile,
  clearGestureSlot,
  gestureClearStatus,
  gestureContext,
  gestureModifierStatus,
  gesturePickerCatalog,
  gesturePickerFromAction,
  gesturePickerOf,
  gesturePickerToEditorState,
  gestureTileStatus,
  isCurrentGestureTile,
  toggleGestureModifier,
} from '../src/ui/gesture-picker-model.js';
import { EditHistory, commitEdit } from '../src/ui/edit-history.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
const load = (name) => {
  const eps = moduleEpisodes(name);
  return {
    reads: eps.filter((e) => e.kind === 'read').map((r) => withModuleRead(base, r)),
    flashes: eps.filter((e) => e.kind === 'write'),
  };
};
const G = load('gestes');
const G2 = load('gestes2');
const M = load('modules');
const L = load('led');
const frames = (plan, device) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));
const configBytes = (p) => p.streams().moduleConfigs.map((c) => toHex(c.stream));

const catalog = gesturePickerCatalog();
const tileById = (id) => {
  const t = catalog.tiles.find((x) => x.id === id);
  assert.ok(t, `tile ${id} missing`);
  return t;
};
const usage = (u, page = PAGE.KEYBOARD) => {
  const t = catalog.tiles.find((x) => x.type === 'usage' && x.page === page && x.usage === u);
  assert.ok(t, `usage tile ${page}:${u} missing`);
  return t;
};
const mouse = (mask) => tileById(`m-${mask}`);
const combined = (value) => tileById(`c-${value}`);
const keyState = (u, page = PAGE.KEYBOARD) => ({ kind: 'key', page, usage: u, mods: [] });

/** Every displayed half of every config of a read (Touch, Track, Tune). */
function halvesOf(read) {
  return [1, 2, 3].flatMap((cfg) =>
    gestureModel({ reference: read, target: read, configIndex: cfg }).groups.flatMap((g) => g.gestures.flatMap((x) => x.halves.map((h) => ({ cfg, gesture: x, half: h })))),
  );
}

// --- Catalogue -------------------------------------------------------------------

test('catalogue: Keymap tabs without « Couches », plus « Souris » and « Deux sens »', () => {
  assert.deepEqual(catalog.tabs.map((t) => t.key), GESTURE_PICKER_TABS);
  assert.deepEqual(catalog.tabs.map((t) => t.label), ['Basique', 'Étendu', 'Raccourcis', 'Souris', 'Deux sens']);
  assert.deepEqual([...new Set(catalog.tiles.map((t) => t.type))].sort(), ['combined', 'mouse', 'shortcut', 'usage']);
  assert.equal(catalog.tiles.some((t) => t.type === 'layer' || t.tab === 'layers'), false);
  assert.equal(new Set(catalog.tiles.map((t) => t.id)).size, catalog.tiles.length, 'unique tile ids');
  // Same labels as the old picker of combined values (no action first, then the NayaFlow catalogue).
  assert.deepEqual(
    catalog.tiles.filter((t) => t.type === 'combined').map((t) => [t.value, t.label]),
    combinedOptions().map((o) => [o.key, o.label]),
  );
  assert.equal(combined('led_brightness').label, 'Luminosité des LED');
  assert.equal(combined(COMBINED_NONE).label, 'Aucune action');
});

test('catalogue: allowed tiles cover exactly what the old gesture editor offered, and nothing more', () => {
  // Old editor (GESTURE_KINDS): key = any `usageOptions()` usage, combination = keyboard key + left
  // modifiers, mouse button = `MOUSE_BUTTONS`, no action; combined value = `combinedOptions()` on a combinable axis.
  assert.deepEqual(GESTURE_KINDS.map((k) => k.kind), ['key', 'combo', 'mouse', 'none']);
  const oldKeys = new Set(usageOptions().map((o) => `${o.page}:${o.usage}`));
  const newKeys = new Set(catalog.tiles.filter((t) => t.type === 'usage').map((t) => `${t.page}:${t.usage}`));
  assert.deepEqual([...newKeys].sort(), [...oldKeys].sort());
  assert.deepEqual(catalog.tiles.filter((t) => t.type === 'mouse').map((t) => t.button), MOUSE_BUTTONS.map((b) => b.mask));
  // Every shortcut is a combination the old editor could build (keyboard page, left modifiers only).
  for (const t of catalog.tiles.filter((x) => x.type === 'shortcut')) {
    assert.equal(t.page, PAGE.KEYBOARD, t.id);
    assert.ok(t.mods.length && t.mods.every((m) => EDITOR_MODIFIERS.includes(m)), t.id);
  }
  const r = G.reads[0];
  // Editable half of a non-combinable gesture (Touch 3-finger tap) and of a combinable axis (Touch pinch).
  for (const [cfg, slot, combinable] of [[1, 0x13, false], [1, 0x11, true], [3, 0x22, false], [2, 0x0b, false]]) {
    const ctx = gestureContext({ reference: r, target: r, configIndex: cfg, slot });
    assert.equal(ctx.gesture.combinable, combinable);
    const p = gesturePickerOf(r, cfg, slot);
    for (const t of catalog.tiles) {
      const s = gestureTileStatus(p, t, ctx);
      assert.equal(s.ok, t.type !== 'combined' || combinable, `${cfg}:${slot} ${t.id}`);
      if (!s.ok) assert.match(s.reason, /deux sens/);
      if (!s.ok || t.type === 'combined') continue;
      // Each allowed tile gives a gesture editor state that the old path accepts (buildAction, GESTURE_KINDS).
      const next = applyGestureTile(r, r, cfg, slot, t);
      const rec = next.moduleConfig(cfg).records.find((x) => x.index === slot);
      const ed = gesturePickerToEditorState(gesturePickerFromAction(actionOf(rec)));
      assert.ok(GESTURE_KINDS.some((k) => k.kind === ed.kind), t.id);
      assert.equal(toHex(buildAction(ed, { gesture: true })), toHex(actionOf(rec)), t.id);
    }
    // Modifier chips: the four left modifiers on a keyboard key, refused on a consumer key and a mouse button.
    const onKey = gesturePickerFromAction(encodeKey({ usage: 0x04 }));
    for (const m of EDITOR_MODIFIERS) assert.equal(gestureModifierStatus(onKey, m, ctx).ok, true, m);
    assert.equal(gestureModifierStatus(onKey, 'RCTRL', ctx).ok, false);
    assert.match(gestureModifierStatus(gesturePickerFromAction(encodeKey({ usage: 0xe9, page: PAGE.CONSUMER })), 'LCTRL', ctx).reason, /média/);
    assert.match(gestureModifierStatus({ supported: true, tap: { type: 'mouse', button: 1 }, mods: [] }, 'LCTRL', ctx).reason, /souris/);
  }
});

// --- Same bytes as the old path ------------------------------------------------------

test('every tile, on every editable half of the fixtures, writes the same bytes as the old editor', () => {
  let checked = 0;
  for (const read of [G.reads[0], G2.reads[0], M.reads[4]]) {
    for (const { cfg, half, gesture } of halvesOf(read)) {
      const ctx = gestureContext({ reference: read, target: read, configIndex: cfg, slot: half.slot });
      const p = gesturePickerOf(read, cfg, half.slot);
      for (const t of [usage(0x68), usage(0xe9, PAGE.CONSUMER), tileById('s-copy'), tileById('s-reopen-tab'), mouse(1), mouse(8)]) {
        if (!gestureTileStatus(p, t, ctx).ok) continue;
        const viaTile = applyGestureTile(read, read, cfg, half.slot, t);
        // A keyboard key keeps the modifiers already on the half (as in the Keymap): a combination.
        const kept = t.type === 'usage' && t.page === PAGE.KEYBOARD && p.tap?.type === 'usage' ? p.mods : [];
        const state =
          t.type === 'mouse'
            ? { kind: 'mouse', button: t.button, mods: [] }
            : t.type === 'shortcut'
              ? { kind: 'combo', page: t.page, usage: t.usage, mods: t.mods }
              : kept.length
                ? { kind: 'combo', page: t.page, usage: t.usage, mods: kept }
                : keyState(t.usage, t.page);
        const viaOld = applyGestureEdit(read, read, cfg, half.slot, state);
        assert.deepEqual(configBytes(viaTile), configBytes(viaOld), `${cfg}:${half.slot} ${t.id}`);
        checked++;
      }
      if (gestureClearStatus(ctx).ok) {
        assert.deepEqual(configBytes(clearGestureSlot(read, read, cfg, half.slot)), configBytes(clearGesture(read, read, cfg, half.slot)));
      }
      if (gesture.combinable) {
        for (const o of combinedOptions()) {
          const viaTile = applyGestureTile(read, read, cfg, half.slot, combined(o.key));
          assert.deepEqual(configBytes(viaTile), configBytes(applyCombinedValue(read, read, cfg, gesture.key, o.key)), `${gesture.key} ${o.key}`);
        }
      }
    }
  }
  assert.ok(checked > 200, `${checked} writes checked`);
});

test('modifier chips: same bytes as a combination from the old editor; removing the last one gives the plain key', () => {
  const r = G.reads[0];
  let t = applyGestureTile(r, r, 1, 0x13, usage(0x06)); // C
  t = toggleGestureModifier(r, t, 1, 0x13, 'LCTRL');
  t = toggleGestureModifier(r, t, 1, 0x13, 'LSHIFT');
  const old = applyGestureEdit(r, r, 1, 0x13, { kind: 'combo', page: PAGE.KEYBOARD, usage: 0x06, mods: ['LSHIFT', 'LCTRL'] });
  assert.deepEqual(configBytes(t), configBytes(old));
  // A new keyboard key keeps the modifiers (as in the Keymap); a consumer key drops them.
  const kept = applyGestureTile(r, t, 1, 0x13, usage(0x19)); // V
  assert.deepEqual(gesturePickerOf(kept, 1, 0x13).mods, ['LCTRL', 'LSHIFT']);
  const media = applyGestureTile(r, t, 1, 0x13, usage(0xe9, PAGE.CONSUMER));
  assert.deepEqual(gesturePickerOf(media, 1, 0x13).mods, []);
  t = toggleGestureModifier(r, t, 1, 0x13, 'LCTRL');
  t = toggleGestureModifier(r, t, 1, 0x13, 'LSHIFT');
  assert.deepEqual(configBytes(t), configBytes(applyGestureEdit(r, r, 1, 0x13, keyState(0x06))));
  assert.throws(() => toggleGestureModifier(r, applyGestureTile(r, r, 1, 0x13, mouse(2)), 1, 0x13, 'LCTRL'), fr(/souris/));
});

// --- Real captures ------------------------------------------------------------------

test('gestes capture: the 4 NayaFlow flashes reproduced through the tiles, same frames', () => {
  const play = (i, ops) => {
    const ref = G.reads[i];
    let t = ref;
    for (const op of ops) t = op(ref, t);
    assert.deepEqual(frames(diffToWritePlan(ref, t), ref), G.flashes[i].frames.map((f) => f.hex), `flash ${i + 1}`);
  };
  // 12:30: Touch pinch ← F13, spread ← F14, 4-finger tap cleared; Track scroll 10.
  play(0, [
    (r, t) => applyGestureTile(r, t, 1, 0x11, usage(0x68)),
    (r, t) => applyGestureTile(r, t, 1, 0x12, usage(0x69)),
    (r, t) => clearGestureSlot(r, t, 1, 0x19),
    (r, t) => applySetting(r, t, 2, 0x01, 10),
  ]);
  // 12:31: Track button 1 ← F15.
  play(1, [(r, t) => applyGestureTile(r, t, 2, 0x0b, usage(0x6a))]);
  // 12:33: Tune 2-finger vertical = vertical scroll (tile « Deux sens », from either half), spread ← F17.
  play(2, [
    (r, t) => applyGestureTile(r, t, 3, 0x10, combined('scroll_vertical')),
    (r, t) => applyGestureTile(r, t, 3, 0x15, usage(0x6c)),
  ]);
  // 12:36: revert (mouse button M1, consumer keys of the screen brightness).
  play(3, [
    (r, t) => clearGestureSlot(r, t, 1, 0x11),
    (r, t) => clearGestureSlot(r, t, 1, 0x12),
    (r, t) => applyGestureTile(r, t, 1, 0x19, usage(0x2b)),
    (r, t) => applyGestureTile(r, t, 2, 0x0b, mouse(1)),
    (r, t) => applyGestureTile(r, t, 3, 0x10, usage(0x6f, PAGE.CONSUMER)),
    (r, t) => applyGestureTile(r, t, 3, 0x11, usage(0x70, PAGE.CONSUMER)),
    (r, t) => clearGestureSlot(r, t, 3, 0x15),
  ]);
});

test('gestes2 and led captures: combined values through the « Deux sens » tiles, same frames', () => {
  const plan = (ref, ops) => {
    let t = ref;
    for (const op of ops) t = op(ref, t);
    return frames(diffToWritePlan(ref, t), ref);
  };
  assert.deepEqual(
    plan(G2.reads[0], [
      // Read: LGUI+TAB; the TAB tile keeps LGUI, the chip removes it (NayaFlow wrote TAB alone).
      (r, t) => toggleGestureModifier(r, applyGestureTile(r, t, 1, 0x19, usage(0x2b)), 1, 0x19, 'LGUI'),
      (r, t) => applySetting(r, t, 2, 0x01, 10),
      (r, t) => applyGestureTile(r, t, 3, 0x14, combined('volume')), // from the combined-only half
      (r, t) => applyGestureTile(r, t, 3, 0x18, usage(0xe9, PAGE.CONSUMER)),
    ]),
    G2.flashes[0].frames.map((f) => f.hex),
  );
  assert.deepEqual(
    plan(G2.reads[1], [
      (r, t) => applyGestureTile(r, t, 1, 0x12, combined('volume')),
      (r, t) => applyGestureTile(r, t, 2, 0x0a, combined('pointer_horizontal')),
    ]),
    G2.flashes[1].frames.map((f) => f.hex),
  );
  // Flash 3 without the plain LED action of 0x18 (never offered, as in the old picker).
  const ref = G2.reads[2];
  let t = applyGestureTile(ref, ref, 1, 0x11, combined(COMBINED_NONE));
  t = applyGestureTile(ref, t, 2, 0x09, combined('pointer_vertical'));
  t = applyGestureTile(ref, t, 3, 0x15, combined(COMBINED_NONE));
  const [a, b] = G2.flashes[2].frames;
  assert.deepEqual(diffToWritePlan(ref, t).map((c) => toHex(c.data)), [toHex(a.frame.data), toHex(b.frame.data), '03 14 07 00 15 07 00']);
  // LED capture: V_LED_BRIGHTNESS and V_LED_SPEED in rgb_ug.
  assert.deepEqual(
    plan(L.reads[0], [
      (r, x) => applyGestureTile(r, x, 1, 0x11, combined('led_brightness')),
      (r, x) => toggleGestureModifier(r, applyGestureTile(r, x, 1, 0x19, usage(0x2b)), 1, 0x19, 'LGUI'), // LGUI+TAB read → TAB
      (r, x) => applySetting(r, x, 2, 0x01, 10),
      (r, x) => applyGestureTile(r, x, 2, 0x09, combined('pointer_vertical')),
      (r, x) => applyGestureTile(r, x, 3, 0x15, combined('led_speed')),
    ]),
    L.flashes[0].frames.map((f) => f.hex),
  );
});

// Frames written by the page and acknowledged by the real keyboard (combined-values.test.js:
// REAL_COMBINED_FLASH 15:07 and REAL_PICKER_FLASH 18:02).
const REAL_15_07 = [
  'aa 00 50 00 30 0b 10 0c 00 01 19 01 04 2b 00 07 08 25 04',
  'aa 00 50 00 30 1e 10 0c 00 02 01 01 01 21 09 0f 08 04 00 00 00 01 00 00 00 0a 0f 08 04 00 00 00 ff ff ff ff 3c 04',
];
const REAL_18_02 = [
  'aa 00 50 00 30 1a 10 0c 00 02 09 0f 08 04 00 00 00 01 00 00 00 0a 0f 08 04 00 00 00 ff ff ff ff 1c 04',
  'aa 00 50 00 30 12 10 0c 00 03 14 01 04 ea 00 0c 00 15 01 04 e9 00 0c 00 1d 04',
];

test('real flashes from the page (15:07, 18:02) reproduced through the tiles', () => {
  let ref = G2.reads.at(-1);
  let t = applyGestureTile(ref, ref, 1, 0x19, usage(0x2b));
  t = toggleGestureModifier(ref, t, 1, 0x19, 'LGUI');
  t = applySetting(ref, t, 2, 0x01, 33);
  t = applyGestureTile(ref, t, 2, 0x09, combined('scroll_vertical'));
  assert.deepEqual(frames(diffToWritePlan(ref, t), ref), REAL_15_07);
  ref = L.reads.at(-1);
  t = applyGestureTile(ref, ref, 2, 0x0a, combined('scroll_vertical'));
  t = applyGestureTile(ref, t, 3, 0x15, combined('volume'));
  assert.deepEqual(frames(diffToWritePlan(ref, t), ref), REAL_18_02);
  // The written value is then the current tile of the axis, from either half.
  for (const slot of [0x14, 0x15]) {
    const ctx = gestureContext({ reference: ref, target: t, configIndex: 3, slot });
    assert.equal(isCurrentGestureTile(gesturePickerOf(t, 3, slot), combined('volume'), ctx), true);
    assert.equal(isCurrentGestureTile(gesturePickerOf(t, 3, slot), combined('led_speed'), ctx), false);
  }
});

// --- Locked gestures ------------------------------------------------------------------

test('locked or read-only gestures stay refused: tiles, chips, Clear', () => {
  const r = G.reads[0];
  for (const [cfg, slot] of [[1, 0x05], [1, 0x07], [1, 0x08], [1, 0x09], [1, 0x0a], [1, 0x0b], [3, 0x19]]) {
    const ctx = gestureContext({ reference: r, target: r, configIndex: cfg, slot });
    assert.ok(ctx, `${cfg}:${slot} shown`);
    const p = gesturePickerOf(r, cfg, slot);
    for (const t of catalog.tiles) {
      const s = gestureTileStatus(p, t, ctx);
      assert.equal(s.ok, false, `${cfg}:${slot} ${t.id}`);
      assert.match(s.reason, /verrouillé/);
      assert.throws(() => applyGestureTile(r, r, cfg, slot, t), fr(/verrouillé/));
    }
    for (const m of EDITOR_MODIFIERS) assert.equal(gestureModifierStatus(p, m, ctx).ok, false);
    assert.equal(gestureClearStatus(ctx).ok, false);
    assert.throws(() => clearGestureSlot(r, r, cfg, slot), fr(/verrouillé/));
  }
  // Hidden slots, settings and MODE: no context, nothing written.
  for (const [cfg, slot] of [[1, 0x06], [1, 0x14], [2, 0x0f], [3, 0x24], [1, 0x04], [1, 0x01]]) {
    assert.equal(gestureContext({ reference: r, target: r, configIndex: cfg, slot }), null);
    assert.throws(() => applyGestureTile(r, r, cfg, slot, usage(0x68)), fr(/modifiable/));
  }
});

test('Tune pinch (0x14): only a combined value, as in the old editor', () => {
  const r = G2.reads[1]; // 0x14/0x15 = Volume
  const ctx = gestureContext({ reference: r, target: r, configIndex: 3, slot: 0x14 });
  assert.equal(ctx.half.combinedOnly, true);
  const p = gesturePickerOf(r, 3, 0x14);
  for (const t of catalog.tiles) {
    const s = gestureTileStatus(p, t, ctx);
    assert.equal(s.ok, t.type === 'combined', t.id);
    if (!s.ok) assert.match(s.reason, /deux sens/);
  }
  assert.throws(() => applyGestureTile(r, r, 3, 0x14, usage(0x68)), fr(/deux sens/));
  assert.equal(gestureClearStatus(ctx).ok, false);
  assert.throws(() => clearGestureSlot(r, r, 3, 0x14), fr(/Aucune action/));
  assert.equal(gestureModifierStatus(p, 'LCTRL', ctx).ok, false);
  const next = applyGestureTile(r, r, 3, 0x14, combined(COMBINED_NONE));
  assert.deepEqual(configBytes(next), configBytes(applyCombinedValue(r, r, 3, 'pinch&spread:tune:2_fingers', COMBINED_NONE)));
});

// --- No re-encoding, undo -------------------------------------------------------------

test('choosing the current tile again changes nothing (same object), on every read', () => {
  let checked = 0;
  for (const read of [...M.reads, ...G.reads, ...G2.reads, ...L.reads]) {
    for (const { cfg, half } of halvesOf(read)) {
      const ctx = gestureContext({ reference: read, target: read, configIndex: cfg, slot: half.slot });
      const p = gesturePickerOf(read, cfg, half.slot);
      for (const t of catalog.tiles.filter((x) => isCurrentGestureTile(p, x, ctx) && gestureTileStatus(p, x, ctx).ok)) {
        assert.equal(applyGestureTile(read, read, cfg, half.slot, t), read, `${cfg}:${half.slot} ${t.id}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 50, `${checked} current tiles`);
});

test('undo brings back an empty plan; Reset restores the read bytes', () => {
  const r = G.reads[0];
  const history = new EditHistory();
  let target = r;
  for (const step of [
    (t) => applyGestureTile(r, t, 1, 0x13, usage(0x04)),
    (t) => toggleGestureModifier(r, t, 1, 0x13, 'LCTRL'),
    (t) => applyGestureTile(r, t, 1, 0x11, combined('volume')),
    (t) => applyGestureTile(r, t, 2, 0x0b, mouse(2)),
    (t) => clearGestureSlot(r, t, 3, 0x08),
  ]) {
    const next = step(target);
    assert.equal(commitEdit(history, target, next, 'step'), true);
    target = next;
  }
  assert.ok(diffToWritePlan(r, target).length > 0);
  while (history.canUndo) target = history.undo().target;
  assert.equal(target, r);
  assert.deepEqual(diffToWritePlan(r, target), []);
  // Reset of each modified half: back to the read, empty plan.
  let t = applyGestureTile(r, r, 1, 0x13, usage(0x04));
  t = applyGestureTile(r, t, 1, 0x11, combined('volume'));
  for (const slot of [0x13, 0x11, 0x12]) t = resetRecord(r, t, 1, slot);
  assert.deepEqual(compareProfiles(r, t), []);
  assert.deepEqual(diffToWritePlan(r, t), []);
});

// --- Views: rows, panel, library in the gesture context --------------------------------

test('views: selectable rows, gesture panel, library with its own ids and icons', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { moduleScreenView } = await import('../src/ui/module-view.js');
  const { actionLibraryView } = await import('../src/ui/action-picker-view.js');
  const { COMBINED_ICONS, MOUSE_ICONS, ACTION_ICON_IDS, tileIcon } = await import('../src/ui/action-icons.js');
  const all = (node, out = []) => {
    out.push(node);
    for (const c of node.children ?? []) all(c, out);
    return out;
  };
  const r = G2.reads[2]; // Touch pinch/spread = Volume (after the 14:25 flash)
  const ctx = gestureContext({ reference: r, target: r, configIndex: 1, slot: 0x11 });
  const picker = gesturePickerOf(r, 1, 0x11);
  const handlers = new Proxy({}, { get: () => () => {} });
  const screen = moduleScreenView({
    reference: r, target: r, configIndex: 1, tab: 'gestures', editable: true, busy: false, chosenTicks: null, error: null,
    changed: new Map(), rawView: null, rawOpen: false, gestureGroup: '2_fingers', gesturePick: { ctx, picker, error: null }, libraryView: null, handlers, debug: false,
  });
  const nodes = all(screen);
  const rows = nodes.filter((n) => n.getAttribute?.('class') === 'gesture-select');
  assert.ok(rows.length >= 7);
  assert.deepEqual(rows.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('id')), ['ges-1-17-select']);
  const ids = nodes.map((n) => n.getAttribute?.('id')).filter(Boolean);
  for (const id of ['gp-1-17-slot', 'gp-1-17-clear', 'gp-1-17-revert', 'gp-1-17-mod-LCTRL']) assert.ok(ids.includes(id), id);
  // Normal mode: no old form, no Edit button.
  assert.equal(ids.some((id) => id.startsWith('ged-') || id.endsWith('-edit')), false);
  // Locked gesture (Touch 2-finger tap 0x0b): no chips, Clear disabled.
  const locked = gestureContext({ reference: r, target: r, configIndex: 1, slot: 0x0b });
  const lockedIds = all(
    moduleScreenView({
      reference: r, target: r, configIndex: 1, tab: 'gestures', editable: true, busy: false, chosenTicks: null, error: null, changed: new Map(), rawView: null, rawOpen: false,
      gestureGroup: '2_fingers', gesturePick: { ctx: locked, picker: gesturePickerOf(r, 1, 0x0b), error: null }, libraryView: null, handlers, debug: false,
    }),
  );
  assert.equal(lockedIds.some((n) => /^gp-1-11-mod-/.test(n.getAttribute?.('id') ?? '')), false);
  assert.equal(lockedIds.find((n) => n.getAttribute?.('id') === 'gp-1-11-clear').disabled, true);
  // Library: own ids (no clash with the Keymap one), wide mouse and combined tiles with an icon.
  const lib = all(
    actionLibraryView({
      catalog, idPrefix: 'glib', tab: 'both', query: '', closed: new Set(), picker, activeSlot: 'tap', ctx: null, disabledReason: null,
      statusOf: (t) => gestureTileStatus(picker, t, ctx), isCurrent: (t) => isCurrentGestureTile(picker, t, ctx), debug: false,
      onTab: () => {}, onQuery: () => {}, onTile: () => {}, onToggleGroup: () => {},
    }),
  );
  const libIds = lib.map((n) => n.getAttribute?.('id')).filter(Boolean);
  assert.ok(libIds.includes('glib-panel') && libIds.includes('glib-search') && libIds.includes('glib-tab-both'));
  assert.equal(libIds.some((id) => id.startsWith('lib-')), false);
  const tiles = lib.filter((n) => n.dataset?.tile?.startsWith('c-'));
  assert.equal(tiles.length, combinedOptions().length);
  for (const t of tiles) assert.match(t.getAttribute('class'), /\bwide\b/);
  assert.equal(tiles.filter((t) => t.getAttribute('aria-current') === 'true').map((t) => t.dataset.tile).join(), 'c-volume');
  for (const t of catalog.tiles.filter((x) => x.type === 'mouse' || x.type === 'combined')) {
    const icon = tileIcon(t);
    assert.ok(icon && ACTION_ICON_IDS.includes(icon.id), t.id);
  }
  for (const id of [...Object.values(MOUSE_ICONS), ...Object.values(COMBINED_ICONS)]) assert.ok(ACTION_ICON_IDS.includes(id), id);
});

// --- Row selection and gesture panel (Keymap-like facts) ---------------------------------

/** Visible texts of a fake DOM tree. */
const textsOf = (node, out = []) => {
  if (node.tagName === '#text') out.push(node.text);
  for (const c of node.children ?? []) textsOf(c, out);
  return out;
};
const nodesOf = (node, out = []) => {
  out.push(node);
  for (const c of node.children ?? []) nodesOf(c, out);
  return out;
};

async function screenFor(r, target, cfg, group, slot, handlers, debug = false) {
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { moduleScreenView } = await import('../src/ui/module-view.js');
  const ctx = slot === null ? null : gestureContext({ reference: r, target, configIndex: cfg, slot });
  return moduleScreenView({
    reference: r, target, configIndex: cfg, tab: 'gestures', editable: true, busy: false, chosenTicks: null, error: null, changed: new Map(), rawView: null, rawOpen: false,
    gestureGroup: group, gesturePick: ctx ? { ctx, picker: gesturePickerOf(target, cfg, slot), error: null } : null, libraryView: null, handlers, debug,
  });
}

test('a click anywhere on a gesture row selects it, once; one focusable element per row', async () => {
  const r = G.reads[0];
  for (const [cfg, groups] of [[1, ['1_finger', '2_fingers', '3_fingers', '4_fingers']], [2, ['axes', 'button_1', 'button_4']], [3, ['dial', '1_finger', '2_fingers', '3_fingers']]]) {
    for (const group of groups) {
      const calls = [];
      const handlers = new Proxy({}, { get: (_t, name) => (...args) => calls.push([name, ...args]) });
      const screen = await screenFor(r, r, cfg, group, null, handlers);
      const rows = nodesOf(screen).filter((n) => n.tagName === 'tr' && n.listeners.some(([type]) => type === 'click'));
      assert.ok(rows.length > 0, `${cfg} ${group}`);
      for (const row of rows) {
        const buttons = nodesOf(row).filter((n) => n.tagName === 'button');
        assert.equal(buttons.length, 1, 'one focusable element per row');
        const slot = Number(buttons[0].getAttribute('id').split('-')[2]);
        const click = row.listeners.find(([type]) => type === 'click')[1];
        calls.length = 0;
        // A real cell of the row (name, direction, read value…): `closest` of the fake DOM finds no button.
        for (const cell of nodesOf(row).filter((n) => n.tagName === 'td' || (n.tagName === 'div' && n.parentNode?.tagName === 'td'))) {
          calls.length = 0;
          click({ target: cell });
          assert.deepEqual(calls, [['onGestureSelect', cfg, slot]]);
        }
        calls.length = 0;
        // A click on the row button bubbles to the row: the row ignores it, the button selects.
        click({ target: buttons[0].children[0] ?? buttons[0] });
        buttons[0].listeners.find(([type]) => type === 'click')[1]();
        assert.deepEqual(calls, [['onGestureSelect', cfg, slot]], 'a single selection');
      }
    }
  }
});

test('gesture panel: Keymap facts (title, action, shortcut, both directions, read value, modified), in English and French', async () => {
  const { setLocale: set } = await import('../src/i18n/index.js');
  const handlers = new Proxy({}, { get: () => () => {} });
  const r = G2.reads[2]; // Touch pinch/spread = Volume
  let t = applyGestureTile(r, r, 1, 0x13, tileById('s-copy'));
  t = applyGestureTile(r, t, 1, 0x11, combined('led_brightness'));
  const expected = {
    fr: { shortcut: ['Touch · Appui (3 doigts)', 'Raccourci', 'Copier (Ctrl+C)', 'modifié', 'Lu sur le clavier'], both: ['Touch · Pincer et écarter, pincer (2 doigts)', 'deux sens : Luminosité des LED', 'modifié', 'Lu sur le clavier'] },
    en: { shortcut: ['Touch · Tap (3 fingers)', 'Shortcut', 'Copy (Ctrl+C)', 'modified', 'Read from the keyboard'], both: ['Touch · Pinch and spread, pinch (2 fingers)', 'both directions: LED brightness', 'modified', 'Read from the keyboard'] },
  };
  try {
    for (const locale of ['fr', 'en']) {
      set(locale);
      const panel = (slot, group) => screenFor(r, t, 1, group, slot, handlers).then((s) => nodesOf(s).find((n) => n.getAttribute?.('id') === 'gesture-details'));
      const shortcut = textsOf(await panel(0x13, '3_fingers')).join('|');
      for (const x of expected[locale].shortcut) assert.ok(shortcut.includes(x), `${locale}: ${x} in ${shortcut}`);
      const both = textsOf(await panel(0x11, '2_fingers')).join('|');
      for (const x of expected[locale].both) assert.ok(both.includes(x), `${locale}: ${x} in ${both}`);
      // Then the slot, the chips, Clear and Restore, in the same panel.
      const ids = nodesOf(await panel(0x13, '3_fingers')).map((n) => n.getAttribute?.('id')).filter(Boolean);
      for (const id of ['gp-1-19-slot', 'gp-1-19-mod-LCTRL', 'gp-1-19-clear', 'gp-1-19-revert']) assert.ok(ids.includes(id), id);
      // No gesture selected: the panel invites to pick one.
      const none = textsOf(nodesOf(await screenFor(r, t, 1, '3_fingers', null, handlers)).find((n) => n.getAttribute?.('id') === 'gesture-details')).join('');
      assert.match(none, locale === 'fr' ? /Aucun geste choisi/ : /No gesture selected/);
    }
  } finally {
    set('fr');
  }
});

// --- Clickable illustration ---------------------------------------------------------------

test('illustration: each zone is the right gesture and direction, for every module and sub-tab (fixtures and demo)', async () => {
  const { gestureIllustrationSpec } = await import('../src/ui/gesture-illustration.js');
  const { fromBackup } = await import('../src/model/profile.js');
  const { readFileSync } = await import('node:fs');
  const { t } = await import('../src/i18n/index.js');
  const demo = fromBackup(readFileSync(new URL('../demo/demo-profile.json', import.meta.url), 'utf8'));
  const HALF_KEY = { up: 'up', down: 'down', left: 'left', right: 'right', pinch: 'pinch', spread: 'spread', cw: 'clockwise', ccw: 'counterclockwise' };
  const expected = {
    1: {
      '1_finger': { up: 0x07, down: 0x08, left: 0x09, right: 0x0a, tap: 0x05 },
      '2_fingers': { up: 0x0d, down: 0x0e, left: 0x0f, right: 0x10, pinch: 0x11, spread: 0x12, tap: 0x0b },
      '3_fingers': { up: 0x15, down: 0x16, left: 0x17, right: 0x18, tap: 0x13 },
      '4_fingers': { up: 0x1b, down: 0x1c, left: 0x1d, right: 0x1e, tap: 0x19 },
    },
    2: { axes: { up: 0x05, down: 0x06, left: 0x07, right: 0x08, cw: 0x09, ccw: 0x0a }, button_1: { tap: 0x0b }, button_2: { tap: 0x0c }, button_3: { tap: 0x0d }, button_4: { tap: 0x0e } },
    3: {
      dial: { cw: 0x22, ccw: 0x23 },
      '1_finger': { up: 0x0a, down: 0x0b, left: 0x0c, right: 0x0d, tap: 0x08 },
      '2_fingers': { up: 0x10, down: 0x11, left: 0x12, right: 0x13, pinch: 0x14, spread: 0x15, tap: 0x0e },
      '3_fingers': { up: 0x18, down: 0x19, left: 0x1a, right: 0x1b, tap: 0x16 },
    },
  };
  const types = moduleConfigTypes(G.reads[0]);
  for (const profile of [G.reads[0], G2.reads[1], L.reads[0], demo]) {
    for (const cfg of [1, 2, 3]) {
      const typeByte = moduleConfigTypes(profile).get(cfg) ?? types.get(cfg);
      for (const group of gestureModel({ reference: profile, target: profile, configIndex: cfg }).groups) {
        const spec = gestureIllustrationSpec({ typeByte, group });
        assert.deepEqual(Object.fromEntries(spec.zones.map((z) => [z.direction, z.slot])), expected[cfg][group.key], `${cfg} ${group.key}`);
        for (const z of spec.zones) {
          const gesture = group.gestures.find((g) => g.key === z.gestureKey);
          const half = gesture.halves.find((x) => x.slot === z.slot);
          assert.ok(half, `${cfg} ${group.key} ${z.direction}`);
          if (z.direction !== 'tap') assert.equal(half.label, t(`model.gestures.half.${HALF_KEY[z.direction]}`), `${cfg} ${group.key} ${z.direction}`);
          assert.equal(z.locked, Boolean(gesture.readonly || half.readonly));
          assert.equal(z.modified, half.modified);
          // Effective target of at least 24 × 24 px (viewBox units ≤ CSS px at 13 rem high).
          assert.ok(z.hit[2] >= 24 && z.hit[3] >= 24, `${cfg} ${group.key} ${z.direction} hit size`);
          // The centre of a zone lies in no other zone: no ambiguous click.
          const [cx, cy] = [z.hit[0] + z.hit[2] / 2, z.hit[1] + z.hit[3] / 2];
          for (const o of spec.zones.filter((x) => x !== z)) {
            const inside = cx >= o.hit[0] && cx <= o.hit[0] + o.hit[2] && cy >= o.hit[1] && cy <= o.hit[1] + o.hit[3];
            assert.equal(inside, false, `${cfg} ${group.key}: ${z.direction} centre in ${o.direction}`);
          }
        }
      }
    }
  }
  // Track buttons: ring segments on the right and bottom (numbering confirmed on the real module, one table).
  const { TRACK_BUTTON_ARCS, VIEW } = await import('../src/ui/gesture-illustration.js');
  assert.deepEqual(Object.keys(TRACK_BUTTON_ARCS), ['1', '2', '3', '4']);
  const sides = {};
  for (const n of [1, 2, 3, 4]) {
    const group = gestureModel({ reference: G.reads[0], target: G.reads[0], configIndex: 2 }).groups.find((g) => g.key === `button_${n}`);
    const spec = gestureIllustrationSpec({ typeByte: types.get(2), group });
    assert.equal(spec.zones.length, 1);
    const [x, y, w, hh] = spec.zones[0].hit;
    assert.ok(w >= 24 && hh >= 24, `button ${n}: ${w}×${hh}`);
    const [cx, cy] = [x + w / 2 - VIEW.cx, y + hh / 2 - VIEW.cy];
    sides[n] = `${cy < -10 ? 'top' : cy > 10 ? 'bottom' : ''}${cx > 10 ? 'right' : cx < -10 ? 'left' : ''}`;
    // The other three buttons are drawn dashed, not clickable.
    assert.equal(spec.base.filter(([, a]) => a['stroke-dasharray'] === '3 4').length, 3);
  }
  assert.deepEqual(sides, { 1: 'topright', 2: 'right', 3: 'bottomright', 4: 'bottom' });
  // Locked gestures greyed (Touch 1 finger, 2-finger tap; Tune 3-finger down), modified marker.
  const r = G.reads[0];
  const t2 = applyGestureTile(r, r, 1, 0x11, usage(0x68));
  const g2 = gestureModel({ reference: r, target: t2, configIndex: 1 }).groups.find((g) => g.key === '2_fingers');
  const zones = gestureIllustrationSpec({ typeByte: moduleConfigTypes(r).get(1), group: g2 }).zones;
  assert.deepEqual(zones.filter((z) => z.locked).map((z) => z.direction), ['tap']);
  assert.deepEqual(zones.filter((z) => z.modified).map((z) => z.direction), ['pinch']);
});

test('illustration: a click on a zone selects its row (same handler), roving tabindex, hover linked with the row', async () => {
  const calls = [];
  const handlers = new Proxy({}, { get: (_t, name) => (...args) => calls.push([name, ...args]) });
  const r = G.reads[0];
  const screen = await screenFor(r, r, 1, '2_fingers', 0x12, handlers);
  const nodes = nodesOf(screen);
  const zones = nodes.filter((n) => n.tagName === 'g' && n.getAttribute?.('role') === 'button');
  assert.equal(zones.length, 7);
  assert.deepEqual(zones.filter((z) => z.getAttribute('tabindex') === '0').map((z) => z.getAttribute('id')), ['gz-1-18']);
  assert.deepEqual(zones.filter((z) => z.getAttribute('aria-pressed') === 'true').map((z) => z.getAttribute('data-gslot')), ['18']);
  for (const z of zones) {
    assert.ok(z.getAttribute('aria-label'), 'named zone');
    calls.length = 0;
    z.listeners.find(([type]) => type === 'click')[1]();
    assert.deepEqual(calls, [['onGestureSelect', 1, Number(z.getAttribute('data-gslot')), { from: 'zone' }]]);
  }
  assert.match(zones.find((z) => z.getAttribute('data-gslot') === '17').getAttribute('aria-label'), /Pincer et écarter, pincer \(2 doigts\)/);
  // Hover: zone → row and row → zone.
  const row = nodes.find((n) => n.tagName === 'tr' && n.getAttribute('data-gslot') === '17');
  const zone = zones.find((z) => z.getAttribute('data-gslot') === '17');
  const fire = (n, type) => n.listeners.filter(([t]) => t === type).forEach(([, fn]) => fn({}));
  fire(zone, 'mouseenter');
  assert.equal(row.getAttribute('data-hot'), 'true');
  fire(zone, 'mouseleave');
  assert.equal(row.getAttribute('data-hot'), null);
  fire(row, 'focusin');
  assert.equal(zone.getAttribute('data-hot'), 'true');
  fire(row, 'focusout');
  assert.equal(zone.getAttribute('data-hot'), null);
});

test('illustration keyboard: arrows go to the neighbouring zone in that direction, Home / End, Enter / Space select', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { gestureIllustrationSpec, gestureIllustrationView, nextZoneSlot } = await import('../src/ui/gesture-illustration.js');
  const r = G.reads[0];
  const group = gestureModel({ reference: r, target: r, configIndex: 1 }).groups.find((g) => g.key === '2_fingers');
  const spec = gestureIllustrationSpec({ typeByte: moduleConfigTypes(r).get(1), group });
  const slotOf = (dir) => spec.zones.find((z) => z.direction === dir).slot;
  // Pure navigation, from the zone centres.
  for (const [from, key, to] of [
    ['tap', 'ArrowUp', 'up'], ['tap', 'ArrowDown', 'down'], ['tap', 'ArrowLeft', 'left'], ['tap', 'ArrowRight', 'right'],
    ['up', 'ArrowDown', 'tap'], ['left', 'ArrowRight', 'tap'], ['left', 'ArrowDown', 'pinch'], ['right', 'ArrowDown', 'spread'],
    ['pinch', 'ArrowRight', 'down'], ['down', 'ArrowRight', 'spread'],
  ]) {
    assert.equal(nextZoneSlot(spec.zones, slotOf(from), key), slotOf(to), `${from} ${key}`);
  }
  assert.equal(nextZoneSlot(spec.zones, slotOf('up'), 'ArrowUp'), null, 'nothing above: no move');
  assert.equal(nextZoneSlot(spec.zones, slotOf('tap'), 'Home'), spec.zones[0].slot);
  assert.equal(nextZoneSlot(spec.zones, slotOf('tap'), 'End'), spec.zones.at(-1).slot);
  // On the rendered SVG: roving tabindex follows, Enter and Space select.
  const selected = [];
  const root = gestureIllustrationView({ cfg: 1, spec, selected: slotOf('tap'), onSelect: (z) => selected.push(z.slot), label: () => 'x', ariaLabel: 'x' });
  const keydown = root.listeners.find(([type]) => type === 'keydown')[1];
  const zone = (slot) => root.querySelectorAll('.gz').find((z) => z.getAttribute('data-gslot') === String(slot));
  const press = (slot, key) => keydown({ key, target: zone(slot), currentTarget: root, preventDefault() {} });
  press(slotOf('tap'), 'ArrowUp');
  assert.deepEqual(root.querySelectorAll('.gz').filter((z) => z.getAttribute('tabindex') === '0').map((z) => Number(z.getAttribute('data-gslot'))), [slotOf('up')]);
  assert.equal(globalThis.document.activeElement, zone(slotOf('up')));
  press(slotOf('up'), 'End');
  assert.equal(zone(spec.zones.at(-1).slot).getAttribute('tabindex'), '0');
  press(slotOf('pinch'), 'Enter');
  press(slotOf('spread'), ' ');
  assert.deepEqual(selected, [slotOf('pinch'), slotOf('spread')]);
});

test('illustration geometry: pinch points inwards, spread outwards, clockwise on the right going down', async () => {
  const { gestureIllustrationSpec } = await import('../src/ui/gesture-illustration.js');
  const numbers = (d) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const r = G.reads[0];
  const types = moduleConfigTypes(r);
  const spec = (cfg, key) => gestureIllustrationSpec({ typeByte: types.get(cfg), group: gestureModel({ reference: r, target: r, configIndex: cfg }).groups.find((g) => g.key === key) });
  for (const [cfg, key] of [[1, '2_fingers'], [3, '2_fingers']]) {
    const s = spec(cfg, key);
    for (const dir of ['pinch', 'spread']) {
      const z = s.zones.find((x) => x.direction === dir);
      const m = [z.hit[0] + z.hit[2] / 2, z.hit[1] + z.hit[3] / 2];
      for (const [, a] of z.shapes) {
        const [x1, y1, x2, y2] = numbers(a.d);
        const dist = (x, y) => Math.hypot(x - m[0], y - m[1]);
        if (dir === 'pinch') assert.ok(dist(x2, y2) < dist(x1, y1), `${cfg} pinch inwards`);
        else assert.ok(dist(x2, y2) > dist(x1, y1), `${cfg} spread outwards`);
      }
    }
  }
  // Rotation: clockwise on the right (Tune dial: going down; Track: towards the right), counterclockwise on the left.
  const { VIEW } = await import('../src/ui/gesture-illustration.js');
  for (const [cfg, key, centreX] of [[3, 'dial', VIEW.cx], [2, 'axes', VIEW.cx]]) {
    const s = spec(cfg, key);
    const cw = s.zones.find((z) => z.direction === 'cw');
    const ccw = s.zones.find((z) => z.direction === 'ccw');
    assert.ok(cw.hit[0] > centreX && ccw.hit[0] + ccw.hit[2] < centreX, `${cfg} ${key}: cw right, ccw left`);
    const [x1, y1] = numbers(cw.shapes[0][1].d);
    const end = numbers(cw.shapes[0][1].d.split('A')[1]).slice(5, 7);
    if (key === 'dial') assert.ok(end[1] > y1, 'dial: clockwise goes down on the right');
    else assert.ok(end[0] > x1, 'track: clockwise goes right at the top');
  }
});

test('illustration: no two zones of one drawing intersect; hover kept after a redraw', async () => {
  const { gestureIllustrationSpec, restoreGestureHover } = await import('../src/ui/gesture-illustration.js');
  const { MODULE_TYPE, gestureGroups } = await import('../src/model/module-settings.js');
  for (const type of [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE]) {
    for (const g of gestureGroups(type)) {
      const zones = gestureIllustrationSpec({ typeByte: type, group: { key: g.key, gestures: g.gestures.map((x) => ({ ...x, halves: x.halves.map((h) => ({ ...h, modified: false })) })) } }).zones;
      for (const a of zones) {
        for (const b of zones.filter((x) => x !== a)) {
          const [p, q] = [a.hit, b.hit];
          const overlap = p[0] < q[0] + q[2] && q[0] < p[0] + p[2] && p[1] < q[1] + q[3] && q[1] < p[1] + p[3];
          assert.equal(overlap, false, `${type} ${g.key}: ${a.direction} / ${b.direction}`);
        }
      }
    }
  }
  const handlers = new Proxy({}, { get: () => () => {} });
  const screen = await screenFor(G.reads[0], G.reads[0], 1, '2_fingers', null, handlers);
  const panel = nodesOf(screen).find((n) => n.getAttribute?.('id') === 'module-gesture-panel');
  const row = nodesOf(panel).find((n) => n.tagName === 'tr' && n.getAttribute('data-gslot') === '17');
  row.hovered = true;
  restoreGestureHover(panel);
  const marked = nodesOf(panel).filter((n) => n.getAttribute?.('data-hot') === 'true').map((n) => `${n.tagName}:${n.getAttribute('data-gslot')}`);
  assert.deepEqual(marked.sort(), ['g:17', 'tr:17']);
});

test('apply path of app.js (gestureEditStep): displayed group, editable, history label and announcement', async () => {
  const { gestureEditStep } = await import('../src/ui/gesture-picker-model.js');
  const { setLocale: set } = await import('../src/i18n/index.js');
  const r = G.reads[0];
  const base = { reference: r, target: r, selection: { config: 1, slot: 0x11 }, displayedGroup: '2_fingers', editable: true, moduleName: () => 'Touch' };
  const tile = combined('volume');
  const edit = (ref, target, cfg, slot) => applyGestureTile(ref, target, cfg, slot, tile);
  const step = gestureEditStep({ ...base, edit, tileId: tile.id });
  assert.equal(step.status, 'changed');
  assert.deepEqual(configBytes(step.next), configBytes(applyCombinedValue(r, r, 1, 'pinch&spread:touch:2_fingers', 'volume')));
  assert.equal(step.label(), 'Geste Touch, Pincer et écarter (2 doigts) : Volume');
  assert.equal(step.announce(), 'Pincer et écarter (2 doigts) : Volume');
  try {
    set('en');
    assert.equal(step.label(), 'Touch gesture, Pinch and spread (2 fingers): Volume'); // translated when shown
  } finally {
    set('fr');
  }
  // Key tile: label with the half and the new action.
  const key = gestureEditStep({ ...base, selection: { config: 1, slot: 0x13 }, displayedGroup: '3_fingers', edit: (ref, target, cfg, slot) => applyGestureTile(ref, target, cfg, slot, usage(0x68)) });
  assert.equal(key.label(), 'Geste Touch, Appui (3 doigts) : F13');
  // Not editable, other group displayed, no selection: nothing is done.
  assert.equal(gestureEditStep({ ...base, edit, editable: false }).status, 'skipped');
  assert.equal(gestureEditStep({ ...base, edit, displayedGroup: '3_fingers' }).status, 'skipped');
  assert.equal(gestureEditStep({ ...base, edit, displayedGroup: null }).status, 'skipped', 'null: the first group (1 finger)');
  assert.equal(gestureEditStep({ ...base, edit, selection: null }).status, 'skipped');
  // Same action again: unchanged (nothing recorded); refused tile: error.
  assert.equal(gestureEditStep({ ...base, target: step.next, edit }).status, 'unchanged');
  const refused = gestureEditStep({ ...base, selection: { config: 1, slot: 0x0b }, edit: (ref, target, cfg, slot) => applyGestureTile(ref, target, cfg, slot, usage(0x68)) });
  assert.equal(refused.status, 'error');
  assert.match(String(refused.error.message), /locked|verrouill/i);
});

// --- Track buttons on the drawing, action icons ---------------------------------------------

test('Track buttons: the four segments are clickable, another one leads to its sub-tab (click, Enter), named « go to this button »', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { gestureIllustrationSpec, TRACK_BUTTON_ARCS } = await import('../src/ui/gesture-illustration.js');
  const r = G.reads[0];
  const groups = gestureModel({ reference: r, target: r, configIndex: 2 }).groups;
  // The segments never overlap (angles), and each one is ≥ 24 units.
  const arcs = Object.values(TRACK_BUTTON_ARCS).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < arcs.length; i++) assert.ok(arcs[i][0] > arcs[i - 1][1], 'gap between segments');
  for (const n of [1, 2, 3, 4]) {
    const spec = gestureIllustrationSpec({ typeByte: moduleConfigTypes(r).get(2), group: groups.find((g) => g.key === `button_${n}`), groups });
    assert.deepEqual(spec.zones.map((z) => [z.slot, z.nav ?? null]), [[0x0a + n, null], ...[1, 2, 3, 4].filter((m) => m !== n).map((m) => [0x0a + m, `button_${m}`])]);
    for (const z of spec.zones) assert.ok(z.hitPath && z.hit[2] >= 24 && z.hit[3] >= 24);
    assert.equal(spec.base.filter(([, a]) => a['stroke-dasharray'] === '3 4').length, 0, 'the other buttons are zones, not decoration');
  }
  const calls = [];
  const handlers = new Proxy({}, { get: (_t, name) => (...args) => calls.push([name, ...args]) });
  const screen = await screenFor(r, r, 2, 'button_1', 0x0b, handlers);
  const zones = nodesOf(screen).filter((n) => n.tagName === 'g' && n.getAttribute?.('role') === 'button');
  assert.equal(zones.length, 4);
  const third = zones.find((z) => z.getAttribute('data-gslot') === String(0x0d));
  assert.match(third.getAttribute('class'), /\bnav\b/);
  assert.equal(third.getAttribute('aria-pressed'), null, 'a « go to » zone is not a toggle');
  assert.match(third.getAttribute('aria-label'), /^Bouton 3 : .+ — aller à ce bouton$/);
  third.listeners.find(([type]) => type === 'click')[1]();
  assert.deepEqual(calls, [['onGestureNavigate', 2, 'button_3', 0x0d]]);
  calls.length = 0;
  const svgRoot = nodesOf(screen).find((n) => n.tagName === 'svg' && n.getAttribute('class')?.includes('gesture-art-svg'));
  svgRoot.listeners.find(([type]) => type === 'keydown')[1]({ key: 'Enter', target: third, currentTarget: svgRoot, preventDefault() {} });
  assert.deepEqual(calls, [['onGestureNavigate', 2, 'button_3', 0x0d]]);
  // Arrows go through the segments too.
  const { nextZoneSlot } = await import('../src/ui/gesture-illustration.js');
  const spec = gestureIllustrationSpec({ typeByte: moduleConfigTypes(r).get(2), group: groups.find((g) => g.key === 'button_1'), groups });
  assert.equal(nextZoneSlot(spec.zones, 0x0b, 'ArrowDown'), 0x0c);
  assert.doesNotMatch(svgRoot.getAttribute('aria-label'), /indicative|indicatif/);
});

test('combination rendering: Shift+Tab = [Shift]+[Tab], Ctrl+C = the Copy icon, Ctrl+Alt+F5 = [Ctrl]+[Alt]+« F5 »', async () => {
  const { comboParts, comboView, MODIFIER_ICONS, ACTION_ICON_IDS } = await import('../src/ui/action-icons.js');
  assert.deepEqual(comboParts(PAGE.KEYBOARD, 0x2b, ['LSHIFT']), [{ icon: 'mod-shift' }, { icon: 'tab' }]);
  assert.deepEqual(comboParts(PAGE.KEYBOARD, 0x06, ['LCTRL']).map((x) => x.icon), ['copy']);
  assert.deepEqual(comboParts(PAGE.KEYBOARD, 0x3e, ['LALT', 'LCTRL']), [{ icon: 'mod-ctrl' }, { icon: 'mod-alt' }, { text: 'F5' }]);
  for (const id of Object.values(MODIFIER_ICONS)) assert.ok(ACTION_ICON_IDS.includes(id), id);
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const v = comboView(comboParts(PAGE.KEYBOARD, 0x2b, ['LSHIFT']));
  assert.equal(v.getAttribute('aria-hidden'), 'true');
  assert.deepEqual(nodesOf(v).map((n) => n.getAttribute?.('data-part')).filter(Boolean), ['mod-shift', 'tab']);
  assert.equal(nodesOf(v).filter((n) => n.getAttribute?.('class') === 'combo-plus').length, 1);
  // A lone key without an icon: nothing drawn, its text follows (no « C C »).
  assert.equal(comboView([{ text: 'C' }]), null);
});

test('table, read value, panel and drawing labels show the combination rendering then the text; never « ? »; debug keeps the text', async () => {
  const handlers = new Proxy({}, { get: () => () => {} });
  const parts = (n) => {
    const all = nodesOf(n);
    const combo = all.map((x) => x.getAttribute?.('data-part')).filter(Boolean);
    return combo.length ? combo : all.map((x) => x.getAttribute?.('data-icon')).filter(Boolean);
  };
  const r = G2.reads[2]; // Touch pinch/spread = Volume; Track button 1 = M1
  let t = applyGestureTile(r, r, 1, 0x13, tileById('s-copy')); // Ctrl+C
  t = toggleGestureModifier(r, applyGestureTile(r, clearGestureSlot(r, t, 1, 0x17), 1, 0x17, usage(0x2b)), 1, 0x17, 'LSHIFT'); // Shift+Tab
  t = applyGestureTile(r, clearGestureSlot(r, t, 1, 0x18), 1, 0x18, usage(0x06)); // C
  t = clearGestureSlot(r, t, 1, 0x15); // no action
  const cell = (screen, cfg, slot) => nodesOf(screen).find((n) => n.getAttribute?.('id') === `ges-${cfg}-${slot}-select`);
  const zoneOf = (screen, cfg, slot) => nodesOf(screen).find((n) => n.getAttribute?.('id') === `gz-${cfg}-${slot}`);
  const label = (z) => nodesOf(z).find((n) => n.getAttribute?.('class') === 'gz-label');
  let s = await screenFor(r, t, 1, '3_fingers', 0x17, handlers);
  // Table: rendering, then the text (« [⇧]+[⇥] Maj+Tab »).
  assert.deepEqual(parts(cell(s, 1, 0x17)), ['mod-shift', 'tab']);
  assert.equal(textsOf(cell(s, 1, 0x17)).join(''), '+Maj+Tab', 'icons, the thin « + », then the name');
  assert.deepEqual(parts(cell(s, 1, 0x13)), ['copy']);
  assert.deepEqual(parts(cell(s, 1, 0x15)), ['no-action']);
  assert.equal(textsOf(cell(s, 1, 0x18)).join(''), 'C', 'a lone key in text: « C » once');
  // Drawing labels: same rendering and the short text.
  assert.deepEqual(parts(label(zoneOf(s, 1, 0x17))), ['mod-shift', 'tab']);
  assert.ok(textsOf(label(zoneOf(s, 1, 0x17))).includes('Maj+Tab'));
  assert.deepEqual(parts(label(zoneOf(s, 1, 0x13))), ['copy']);
  // Panel: facts and « Action » tile with the rendering too.
  const panel = nodesOf(s).find((n) => n.getAttribute?.('id') === 'gesture-details');
  assert.ok(parts(panel).filter((x) => x === 'mod-shift').length >= 2, 'facts and tile');
  // Read value: rendering (decorative) + readable text.
  const read = nodesOf(s).find((n) => n.getAttribute?.('class') === 'ms-note gesture-read');
  const hiddenUp = (n) => {
    for (let x = n; x; x = x.parentNode) if (x.getAttribute?.('aria-hidden') === 'true') return true;
    return false;
  };
  const readTexts = nodesOf(read).filter((n) => n.tagName === '#text' && n.text.trim());
  assert.ok(readTexts.some((n) => n.text.startsWith('Lu sur le clavier') && !hiddenUp(n)));
  assert.ok(readTexts.some((n) => /Ctrl|Maj|Alt|Tab|Esc/.test(n.text) && !hiddenUp(n)));
  assert.ok(nodesOf(read).filter((n) => n.tagName === 'svg').every((n) => hiddenUp(n)), 'icons decorative');
  // Two directions with a combined value: one label per direction (Vol− / Vol+).
  s = await screenFor(r, t, 1, '2_fingers', null, handlers);
  assert.deepEqual(parts(label(zoneOf(s, 1, 0x11))), ['volume-down']);
  assert.deepEqual(parts(label(zoneOf(s, 1, 0x12))), ['volume-up']);
  // Never « ? »: every label of every sub-tab of the three modules has a text.
  for (const [cfg, groups] of [[1, ['1_finger', '2_fingers', '3_fingers', '4_fingers']], [2, ['axes', 'button_1', 'button_2']], [3, ['dial', '1_finger', '2_fingers', '3_fingers']]]) {
    for (const g of groups) {
      const sc = await screenFor(r, t, cfg, g, null, handlers);
      for (const l of nodesOf(sc).filter((n) => n.getAttribute?.('class') === 'gz-label')) {
        const texts = nodesOf(l).filter((n) => n.getAttribute?.('class') === 'gz-label-text').map((n) => textsOf(n).join(''));
        assert.equal(texts.length, 1, `${cfg} ${g}: a text`);
        assert.ok(texts[0].trim() && texts[0] !== '?', `${cfg} ${g}: ${texts[0]}`);
      }
    }
  }
  // Tune 3 fingers: the null key (plain LED action) shows its short text, not « ? ».
  const tune = await screenFor(r, t, 3, '3_fingers', null, handlers);
  assert.ok(textsOf(label(zoneOf(tune, 3, 0x19))).some((x) => x.length > 1 && x !== '?'));
  // Debug: full technical text in the table, no rendering; the labels stay, tooltip with the bytes.
  s = await screenFor(r, t, 1, '3_fingers', null, handlers, true);
  assert.deepEqual(parts(cell(s, 1, 0x13)), []);
  assert.match(textsOf(cell(s, 1, 0x13)).join(''), /LCTRL/);
  const tip = nodesOf(label(zoneOf(s, 1, 0x13))).find((n) => n.tagName === 'title');
  assert.match(textsOf(tip).join(''), /13 01 04 06 00 07 01/);
});

test('navigation from the drawing (gestureNavigation): target group, selection, focus; refused elsewhere', async () => {
  const { gestureNavigation } = await import('../src/ui/gesture-picker-model.js');
  const r = G.reads[0];
  assert.deepEqual(gestureNavigation({ reference: r, target: r, configIndex: 2, groupKey: 'button_3', slot: 0x0d }), {
    group: 'button_3',
    selection: { config: 2, slot: 0x0d },
    focusId: 'gz-2-13',
  });
  assert.equal(gestureNavigation({ reference: r, target: r, configIndex: 2, groupKey: 'button_2', slot: 0x0d }), null, 'slot of another group');
  assert.equal(gestureNavigation({ reference: r, target: r, configIndex: 2, groupKey: 'button_3', slot: 0x0f }), null, 'hidden slot');
});

/** Point inside a ring sector (`zone.sector`). */
function inSector(sec, x, y) {
  const d = Math.hypot(x - sec.cx, y - sec.cy);
  let a = (Math.atan2(y - sec.cy, x - sec.cx) * 180) / Math.PI;
  if (a < sec.a0 - 180) a += 360;
  return d >= sec.inner && d <= sec.outer && a >= sec.a0 && a <= sec.a1;
}

test('drawing labels (every module and sub-tab, Track segments included): inside the view, outside the drawing, no overlap; markers on their segment', async () => {
  const { gestureIllustrationSpec, labelLayout, labelBox, VIEW } = await import('../src/ui/gesture-illustration.js');
  const { MODULE_TYPE, gestureGroups } = await import('../src/model/module-settings.js');
  const inter = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
  // Worst case: three icons + a key text, and a long label (cut with « … » to fit).
  const worst = { parts: [{ icon: 'mod-ctrl' }, { icon: 'mod-shift' }, { icon: 'mod-alt' }, { text: 'F12' }], text: 'Ctrl+Maj+Alt+Page précédente (média)' };
  let segments = 0;
  for (const type of [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE]) {
    const groups = gestureGroups(type).map((g) => ({ key: g.key, gestures: g.gestures.map((x) => ({ ...x, halves: x.halves.map((h) => ({ ...h, modified: false })) })) }));
    for (const g of groups) {
      const spec = gestureIllustrationSpec({ typeByte: type, group: g, groups });
      const [l, t, r, b] = spec.extent;
      const boxes = spec.zones.map((z) => labelBox(z.label, labelLayout(worst, z.label.max)));
      spec.zones.forEach((z, i) => {
        const box = boxes[i];
        const where = `${type} ${g.key} ${z.direction} ${z.slot}`;
        const [vx, vy, vw, vh] = spec.box;
        assert.ok(vy >= 0 && vy + vh <= VIEW.h && vw === VIEW.w, `${where}: view box`);
        assert.ok(box[0] >= vx && box[1] >= vy && box[0] + box[2] <= vx + vw && box[1] + box[3] <= vy + vh, `${where}: label inside the view ${box}`);
        assert.equal(inter(box, [l, t, r - l, b - t]), false, `${where}: label outside the drawing`);
        assert.ok(z.hit[0] >= l && z.hit[1] >= t && z.hit[0] + z.hit[2] <= r && z.hit[1] + z.hit[3] <= b, `${where}: zone inside the drawing box`);
        for (let j = 0; j < boxes.length; j++) if (j !== i) assert.equal(inter(box, boxes[j]), false, `${where}: labels overlap`);
        if (z.sector) {
          segments++;
          assert.ok(inSector(z.sector, ...z.mark), `${where}: « modified » marker on its segment`);
        }
        for (const o of spec.zones.filter((x) => x !== z)) {
          if (z.sector && o.sector) assert.ok(z.sector.a1 < o.sector.a0 || o.sector.a1 < z.sector.a0, `${where}: segments`);
          else if (!z.sector && !o.sector) assert.equal(inter(z.hit, o.hit), false, `${where} / ${o.direction}: zones`);
        }
      });
    }
  }
  assert.equal(segments, 16, '4 segments on each of the 4 button sub-tabs');
  // A long text is cut to fit, with « … » (full label in the tooltip).
  // Worst rendering: 4 modifiers + a long key text, wider than the room: the icon row goes, the text stays.
  const four = labelLayout({ parts: [{ icon: 'mod-ctrl' }, { icon: 'mod-shift' }, { icon: 'mod-alt' }, { icon: 'mod-win' }, { text: 'Défilement' }], text: 'Ctrl+Maj+Alt+Win+Défilement' }, 80);
  assert.ok(four.w <= 80 + 0.01 && four.items.length === 0 && four.text.endsWith('…'), JSON.stringify(four));
  const right = labelLayout({ parts: [{ text: 'Ctrl d.' }, { text: 'AltGr' }, { icon: 'tab' }], text: 'Ctrl d.+AltGr+Tab' }, 200);
  assert.ok(right.items.length === 5 && right.w <= 200);
  const cut = labelLayout({ parts: null, text: worst.text }, 60);
  assert.ok(cut.text.endsWith('…') && cut.w <= 60 + 1, JSON.stringify(cut));
  assert.equal(labelLayout({ parts: null, text: 'Maj+Tab' }, 100).text, 'Maj+Tab');
});

test('default selection: the current half, else the one chosen before in this group, else the first editable one', async () => {
  const { resolveGestureSelection, defaultGestureSlot } = await import('../src/ui/gesture-picker-model.js');
  const r = G.reads[0];
  const groups = gestureModel({ reference: r, target: r, configIndex: 1 }).groups;
  // Touch 1 finger: everything is locked → the first gesture all the same; 2 fingers: the first editable one.
  assert.equal(defaultGestureSlot(groups.find((g) => g.key === '1_finger')), 0x07);
  assert.equal(defaultGestureSlot(groups.find((g) => g.key === '2_fingers')), 0x0d);
  assert.deepEqual(resolveGestureSelection({ groups, displayedGroup: '2_fingers', config: 1 }), { group: '2_fingers', slot: 0x0d });
  assert.deepEqual(resolveGestureSelection({ groups, displayedGroup: '2_fingers', config: 1, selection: { config: 1, slot: 0x12 } }), { group: '2_fingers', slot: 0x12 });
  // Selection in another group: the one remembered for this group, else the default one.
  assert.deepEqual(resolveGestureSelection({ groups, displayedGroup: '2_fingers', config: 1, selection: { config: 1, slot: 0x13 }, remembered: 0x11 }), { group: '2_fingers', slot: 0x11 });
  assert.deepEqual(resolveGestureSelection({ groups, displayedGroup: '3_fingers', config: 1, selection: { config: 1, slot: 0x11 } }), { group: '3_fingers', slot: 0x15 });
  assert.deepEqual(resolveGestureSelection({ groups, displayedGroup: null, config: 1 }), { group: '1_finger', slot: 0x07 });
  assert.equal(resolveGestureSelection({ groups: [], config: 1 }), null);
});

test('gesture panel and key panel: same structure, classes and buttons (facts, slot card with ✕ and chips, No action / Restore)', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { keyPickerView } = await import('../src/ui/action-picker-view.js');
  const { pickerFromAction } = await import('../src/ui/action-picker-model.js');
  const noop = () => {};
  const shape = (root) => {
    const out = [];
    const walk = (n, depth) => {
      const cls = n.getAttribute?.('class')?.replace(' gesture-panel', '').replace(' static', '');
      if (cls && /^(key-picker|slots|slot( active)?|slot-row|slot-select|slot-name|slot-clear|mod-pills|pill|toolbar picker-toolbar|with-icon)$/.test(cls)) out.push(cls);
      for (const c of n.children ?? []) walk(c, depth + 1);
    };
    walk(root, 0);
    return out;
  };
  const key = keyPickerView({
    picker: pickerFromAction(encodeKey({ usage: 0x2b, mods: 2 }), { layer: 0, layerIndices: [0, 1] }),
    activeSlot: 'tap', layer: 0, currentLabel: 'x', modified: true, locked: false, debug: false,
    onSelectSlot: noop, onClearSlot: noop, onToggleModifier: noop, onSpecial: noop, onRevert: noop,
  });
  const r = G.reads[0];
  const t = toggleGestureModifier(r, applyGestureTile(r, clearGestureSlot(r, r, 1, 0x17), 1, 0x17, usage(0x2b)), 1, 0x17, 'LSHIFT');
  const handlers = new Proxy({}, { get: () => () => {} });
  const screen = await screenFor(r, t, 1, '3_fingers', 0x17, handlers);
  const gesture = nodesOf(screen).find((n) => n.getAttribute?.('id') === 'gesture-details');
  const gestureShape = shape(gesture);
  // Same sequence, minus the four right-hand modifier chips, the Keymap « Hold » card (empty
  // here: slot, row, name, select; its ⓘ is not a structure class) and the « Transparent » button: a gesture has neither right-hand
  // modifiers, a hold nor a transparent action.
  const keyShape = shape(key);
  const keyWithoutTrans = [...keyShape];
  const firstPill = keyWithoutTrans.indexOf('pill');
  assert.deepEqual(keyWithoutTrans.splice(firstPill + 4, 4), ['pill', 'pill', 'pill', 'pill']);
  const hold = keyWithoutTrans.indexOf('slot');
  assert.deepEqual(keyWithoutTrans.splice(hold, 4), ['slot', 'slot-row', 'slot-name', 'slot-select']);
  keyWithoutTrans.splice(keyWithoutTrans.lastIndexOf('toolbar picker-toolbar') + 1, 1);
  assert.deepEqual(gestureShape, keyWithoutTrans);
  // Same icons on the row buttons as on the Keymap (no action, restore).
  const icons = (n) => nodesOf(n).filter((x) => x.getAttribute?.('class') === 'with-icon').map((b) => nodesOf(b).find((x) => x.tagName === 'svg')?.getAttribute('data-icon'));
  assert.deepEqual(icons(gesture), ['no-action', 'revert']);
  assert.deepEqual(icons(key).slice(1), ['no-action', 'revert']);
  // The « Action » tile shows the combination, as the Keymap « Tap » tile.
  const tileParts = (n) => nodesOf(nodesOf(n).find((x) => /slot-tile/.test(x.getAttribute?.('class') ?? ''))).map((x) => x.getAttribute?.('data-part')).filter(Boolean);
  assert.deepEqual(tileParts(gesture), ['mod-shift', 'tab']);
  assert.deepEqual(tileParts(key), ['mod-shift', 'tab']);
});

test('right modifiers: the left modifier icon plus a side tag (« D » in French), never the bare left icon', async () => {
  const { comboParts, actionParts } = await import('../src/ui/action-icons.js');
  const { decodeAction } = await import('../src/protocol/records.js');
  const parts = comboParts(PAGE.KEYBOARD, 0x2b, ['RCTRL', 'RALT']);
  assert.deepEqual(parts.map((x) => x.icon ?? null), ['mod-ctrl', 'mod-alt', 'tab']);
  assert.deepEqual(parts.map((x) => x.side ?? null), ['D', 'D', null]);
  // Left and right together: left first, each right one tagged.
  assert.deepEqual(comboParts(PAGE.KEYBOARD, 0x04, ['RSHIFT', 'LSHIFT']).map((x) => [x.icon ?? x.text, x.side ?? null]), [['mod-shift', null], ['mod-shift', 'D'], ['A', null]]);
  // Read from the keyboard: right Ctrl + Tab (bit 0x10), as decoded.
  const read = actionParts(decodeAction(Uint8Array.of(0x01, 4, 0x2b, 0x00, 0x07, 0x10)));
  assert.ok(read.every((x) => x.icon !== 'mod-ctrl' || x.side === 'D'));
  assert.ok(read.some((x) => x.icon === 'mod-ctrl' && x.side === 'D'));
});

test('gesture panel: accessible names (section, Action card, ✕, chips, row buttons); the card is not a button', async () => {
  const handlers = new Proxy({}, { get: () => () => {} });
  const r = G.reads[0];
  const t = toggleGestureModifier(r, applyGestureTile(r, clearGestureSlot(r, r, 1, 0x17), 1, 0x17, usage(0x2b)), 1, 0x17, 'LSHIFT');
  const s = await screenFor(r, t, 1, '3_fingers', 0x17, handlers);
  const panel = nodesOf(s).find((n) => n.getAttribute?.('id') === 'gesture-details');
  const byId = (id) => nodesOf(panel).find((n) => n.getAttribute?.('id') === id);
  assert.equal(panel.getAttribute('aria-label'), 'Geste choisi : Horizontal, vers la gauche (3 doigts)');
  const card = byId('gp-1-23-slot');
  assert.equal(card.tagName, 'div');
  assert.equal(card.getAttribute('role'), 'group');
  assert.equal(card.getAttribute('aria-pressed'), null);
  assert.equal(card.getAttribute('aria-label'), 'Action : Maj+Tab');
  assert.equal(card.listeners.length, 0, 'no click');
  assert.equal(byId('gp-1-23-slotclear').getAttribute('aria-label'), 'Vider l’action (aucune action)');
  assert.equal(byId('gp-1-23-mod-LSHIFT').getAttribute('aria-label'), 'Maj');
  assert.equal(byId('gp-1-23-mod-LSHIFT').getAttribute('aria-pressed'), 'true');
  assert.equal(textsOf(byId('gp-1-23-clear')).join(''), 'Aucune action');
  assert.equal(textsOf(byId('gp-1-23-revert')).join(''), 'Rétablir la valeur lue');
});
