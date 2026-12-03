// « Invert direction » switch of a two-way module gesture (EXPERIMENTAL):
// a combined value written with both actions swapped, what NayaFlow's
// `module_bindings.invert` produces (never seen written). Model round trip,
// gate (plan and whitelist), picker, panel view, undo, change summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { decodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { actionOf, decodeAction, encodeKey, encodeMouse, encodeNone } from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan } from '../src/model/profile.js';
import {
  COMBINED_VALUES,
  MODULE_TYPE,
  combinedActions,
  combinedPairProblems,
  combinedValueOf,
  gestureGroups,
  moduleConfigTypes,
} from '../src/model/module-settings.js';
import { planToFrames } from '../src/device/session.js';
import { plainActionLabel } from '../src/ui/format.js';
import {
  COMBINED_NONE,
  applyCombinedValue,
  gestureModel,
  gestureRestoreSlots,
  resetRecord,
  restoreGesture,
  setCombinedInverted,
} from '../src/ui/module-editor-model.js';
import {
  applyGestureInvert,
  applyGestureTile,
  gestureContext,
  gestureEditStep,
  gestureInvertStatus,
  gesturePickerCatalog,
  gesturePickerOf,
  isCurrentGestureTile,
} from '../src/ui/gesture-picker-model.js';
import { EditHistory, commitEdit } from '../src/ui/edit-history.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
const reads = (name) => moduleEpisodes(name).filter((e) => e.kind === 'read').map((r) => withModuleRead(base, r));
const G = reads('gestes');
const G2 = reads('gestes2');
const tile = (value) => gesturePickerCatalog().tiles.find((x) => x.id === `c-${value}`);
const rec = (index, action) => ({ index, raw: Uint8Array.of(index, ...action) });
const gesture = (profile, cfg, key) =>
  gestureModel({ reference: profile, target: profile, configIndex: cfg })
    .groups.flatMap((g) => g.gestures)
    .find((g) => g.key === key);
const halfOf = (profile, cfg, key, slot, reference = profile) =>
  gestureModel({ reference, target: profile, configIndex: cfg })
    .groups.flatMap((g) => g.gestures)
    .find((g) => g.key === key)
    .halves.find((x) => x.slot === slot);
const plain = (action) => plainActionLabel(decodeAction(action)).full;
const moduleName = (i) => ({ 1: 'Touch', 2: 'Track', 3: 'Tune' })[i] ?? `config ${i}`;

// Track rotation of the 1st gesture read = vertical scroll (CW 0x09 = SCROLL_UP, CCW 0x0a = SCROLL_DOWN).
const R = G[0];
const TRACK = 2;
const ROT = 'rotate:track';

// --- Model -------------------------------------------------------------------------

test('round trip: combinedActions(key, inverted) ↔ combinedValueOf, no inverted value is another value', () => {
  for (const key of Object.keys(COMBINED_VALUES)) {
    const n = combinedActions(key, false);
    const i = combinedActions(key, true);
    assert.equal(toHex(i.first), toHex(n.second), key);
    assert.equal(toHex(i.second), toHex(n.first), key);
    assert.deepEqual(combinedValueOf(i.first, i.second), { key, inverted: true, label: COMBINED_VALUES[key].label });
    assert.deepEqual(combinedValueOf(n.first, n.second), { key, inverted: false, label: COMBINED_VALUES[key].label });
    // Same direction twice is no value.
    assert.equal(combinedValueOf(n.first, n.first), null, key);
  }
});

test('gate: an inverted complete pair is accepted on every combinable axis, lone halves / same direction / mixes refused', () => {
  for (const type of [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE]) {
    const axes = gestureGroups(type).flatMap((g) => g.gestures.filter((x) => x.combinable && !x.readonly));
    assert.ok(axes.length > 0);
    for (const g of axes) {
      const idx = new Set([g.first, g.second]);
      for (const key of Object.keys(COMBINED_VALUES)) {
        const { first, second } = combinedActions(key, true);
        assert.deepEqual(combinedPairProblems(type, [rec(g.first, first), rec(g.second, second)], idx), [], `${g.key} ${key}`);
        if (!(first[0] === 0x0f || first[0] === 0x09)) continue; // the rest are keys: a lone key half is not pair-only
        // Lone half of an inverted pair-only value.
        assert.equal(combinedPairProblems(type, [rec(g.first, first)], new Set([g.first])).length, 1, `${g.key} ${key} lone`);
        // Same direction twice.
        assert.equal(combinedPairProblems(type, [rec(g.first, first), rec(g.second, first)], idx).length, 1, `${g.key} ${key} twice`);
      }
      // Halves of two different values (inverted scroll + inverted pointer).
      const a = combinedActions('scroll_vertical', true);
      const b = combinedActions('pointer_vertical', true);
      assert.equal(combinedPairProblems(type, [rec(g.first, a.first), rec(g.second, b.second)], idx).length, 1, `${g.key} mix`);
    }
  }
});

test('gate: Tune 0x14 (combinedOnly) with an inverted value; alone or with a lone key still refused', () => {
  const idx = new Set([0x14, 0x15]);
  for (const key of ['volume', 'led_speed', 'scroll_vertical']) {
    const { first, second } = combinedActions(key, true);
    assert.deepEqual(combinedPairProblems(MODULE_TYPE.TUNE, [rec(0x14, first), rec(0x15, second)], idx), [], key);
  }
  assert.deepEqual(combinedPairProblems(MODULE_TYPE.TUNE, [rec(0x14, encodeNone()), rec(0x15, encodeNone())], idx), []);
  const f16 = encodeKey({ usage: 0x6b });
  assert.match(combinedPairProblems(MODULE_TYPE.TUNE, [rec(0x14, f16), rec(0x15, combinedActions('volume', true).second)], idx).map((p) => errorMessage(p, 'fr')).join(), /0x14 \(PINCH_IN_2\) ne s'écrit qu'en valeur combinée/);
  assert.equal(combinedPairProblems(MODULE_TYPE.TUNE, [rec(0x14, combinedActions('volume', true).first)], new Set([0x14])).length, 1);
});

test('plan: inverting Track rotation writes both halves swapped, the whitelist lets the frame through', () => {
  assert.deepEqual([gesture(R, TRACK, ROT).combinedSelected, gesture(R, TRACK, ROT).combinedInverted], ['scroll_vertical', false]);
  const inv = setCombinedInverted(R, R, TRACK, ROT, true);
  const plan = diffToWritePlan(R, inv);
  assert.equal(plan.length, 1);
  // Clockwise (0x09) = SCROLL_DOWN, counterclockwise (0x0a) = SCROLL_UP.
  assert.equal(toHex(plan[0].data), '02 09 0f 08 04 00 00 00 ff ff ff ff 0a 0f 08 04 00 00 00 01 00 00 00');
  for (const f of planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(R) })) {
    assert.doesNotThrow(() => assertAllowed(decodeFrame(f), { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(R) }));
  }
  // Already inverted: nothing changes; back to NayaFlow's direction: empty plan.
  assert.equal(setCombinedInverted(R, inv, TRACK, ROT, true), inv);
  assert.deepEqual(diffToWritePlan(R, setCombinedInverted(R, inv, TRACK, ROT, false)), []);
  // A lone inverted half is still refused by the whitelist.
  const frame = { src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(2, 0x09, ...encodeMouse(4, -1)) };
  assert.throws(() => assertAllowed(frame, { writeEnabled: true, moduleConfigTypes: moduleConfigTypes(R) }), (e) => e instanceof WhitelistError);
  // Inverting with an inverted applyCombinedValue gives the same bytes.
  assert.equal(toHex(diffToWritePlan(R, applyCombinedValue(R, R, TRACK, ROT, 'scroll_vertical', { inverted: true }))[0].data), toHex(plan[0].data));
  // Nothing to invert: « no action » on both halves, or separate halves.
  const none = applyCombinedValue(R, R, TRACK, ROT, COMBINED_NONE, { inverted: true });
  assert.equal(toHex(actionOf(none.moduleConfig(TRACK).records.find((r) => r.index === 0x09))), '07 00');
  assert.throws(() => setCombinedInverted(R, none, TRACK, ROT, true), fr(/aucune valeur combinée à inverser/));
  // Tune dial (combinable) holding keys per half: nothing to invert.
  assert.throws(() => setCombinedInverted(R, R, 3, 'rotate:tune:dial', true), fr(/aucune valeur combinée à inverser/));
  // A never-combined axis (Tune 2-finger horizontal): not offered.
  assert.throws(() => setCombinedInverted(R, R, 3, 'horizontal:tune:2_fingers', true), fr(/valeur combinée non proposée/));
});

test('Tune pinch/spread (combinedOnly 0x14) inverted: both halves in one command', () => {
  // 2nd read of `gestes2`: Tune pinch/spread = Volume, NayaFlow's direction.
  const r = G2[1];
  const g = gesture(r, 3, 'pinch&spread:tune:2_fingers');
  assert.deepEqual([g.combined?.key, g.combined?.inverted], ['volume', false]);
  const inv = setCombinedInverted(r, r, 3, g.key, true);
  const plan = diffToWritePlan(r, inv);
  const { first, second } = combinedActions(g.combined.key, true);
  assert.equal(toHex(plan[0].data), `03 14 ${toHex(first)} 15 ${toHex(second)}`);
  // Frame level: the whitelist lets the inverted 0x14/0x15 pair through, refuses a lone inverted 0x14.
  const types = moduleConfigTypes(r);
  for (const f of planToFrames(plan, { moduleConfigTypes: types })) {
    assert.doesNotThrow(() => assertAllowed(decodeFrame(f), { writeEnabled: true, moduleConfigTypes: types }));
  }
  const lone = { src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(3, 0x14, ...first) };
  assert.throws(() => assertAllowed(lone, { writeEnabled: true, moduleConfigTypes: types }), (e) => e instanceof WhitelistError);
});

// --- Restore -----------------------------------------------------------------------

const recHex = (p, cfg, slot) => toHex(p.moduleConfig(cfg).records.find((x) => x.index === slot).raw);

test('restore: pair-only value inverted, restoring one half puts back both, no refused plan', () => {
  const inv = setCombinedInverted(R, R, TRACK, ROT, true);
  // One half alone would leave scroll up twice: refused by the plan.
  assert.throws(() => diffToWritePlan(R, resetRecord(R, inv, TRACK, 0x09)));
  for (const slot of [0x09, 0x0a]) {
    assert.equal(halfOf(inv, TRACK, ROT, slot, R).restoreBoth, true);
    assert.deepEqual(gestureRestoreSlots(R, inv, TRACK, slot), [0x09, 0x0a]);
    const back = restoreGesture(R, inv, TRACK, slot);
    for (const s of [0x09, 0x0a]) assert.equal(recHex(back, TRACK, s), recHex(R, TRACK, s));
    assert.deepEqual(diffToWritePlan(R, back), []);
  }
});

test('restore: key-only value (inverted volume) puts back both halves, no refused plan', () => {
  const vol = applyCombinedValue(R, R, TRACK, ROT, 'volume', { inverted: true });
  assert.equal(gesture(vol, TRACK, ROT).combined.inverted, true);
  // One half alone would leave a scroll half next to a volume key: refused by the plan.
  assert.throws(() => diffToWritePlan(R, resetRecord(R, vol, TRACK, 0x0a)));
  const back = restoreGesture(R, vol, TRACK, 0x0a);
  for (const s of [0x09, 0x0a]) assert.equal(recHex(back, TRACK, s), recHex(R, TRACK, s));
  assert.deepEqual(diffToWritePlan(R, back), []);
});

test('restore: one modified half of separate halves still restores only itself', () => {
  const vol = applyCombinedValue(R, R, TRACK, ROT, 'volume');
  const f16 = gesturePickerCatalog().tiles.find((x) => x.type === 'usage' && x.page === 0x07 && x.usage === 0x6b);
  const next = applyGestureTile(vol, vol, TRACK, 0x09, f16);
  assert.equal(gesture(next, TRACK, ROT).combined, null);
  assert.equal(halfOf(next, TRACK, ROT, 0x09, vol).restoreBoth, false);
  assert.deepEqual(gestureRestoreSlots(vol, next, TRACK, 0x09), [0x09]);
  assert.equal(restoreGesture(vol, next, TRACK, 0x09).moduleConfig(TRACK).records.every((x) => toHex(x.raw) === recHex(vol, TRACK, x.index)), true);
  // Not a gesture slot (a setting): itself only.
  assert.deepEqual(gestureRestoreSlots(R, R, TRACK, 0x01), [0x01]);
});

// --- Picker ---------------------------------------------------------------------------

test('picker: switch state from the read and after the toggle; labels per half follow the swap', () => {
  const ctx = (target, slot = 0x09) => gestureContext({ reference: R, target, configIndex: TRACK, slot });
  const off = gestureInvertStatus(ctx(R));
  assert.deepEqual([off.shown, off.on, off.ok], [true, false, true]);
  const inv = applyGestureInvert(R, R, TRACK, 0x0a, true);
  const on = gestureInvertStatus(ctx(inv));
  assert.deepEqual([on.shown, on.on, on.ok], [true, true, true]);
  // Read inverted (reference = inverted target): switch on, combined value selected (not « separate halves »).
  const g = gesture(inv, TRACK, ROT);
  assert.deepEqual([g.combinedSelected, g.combinedInverted, g.problems], ['scroll_vertical', true, []]);
  assert.equal(gestureInvertStatus(gestureContext({ reference: inv, target: inv, configIndex: TRACK, slot: 0x09 })).on, true);
  // Each half shows its actual action: clockwise = scroll down.
  assert.equal(halfOf(inv, TRACK, ROT, 0x09, R).plainAction, plain(encodeMouse(4, -1)));
  assert.equal(halfOf(inv, TRACK, ROT, 0x0a, R).plainAction, plain(encodeMouse(4, 1)));
  assert.notEqual(halfOf(R, TRACK, ROT, 0x09).plainAction, halfOf(inv, TRACK, ROT, 0x09, R).plainAction);
  // The current tile stays current, and choosing it again keeps the direction.
  assert.equal(isCurrentGestureTile(gesturePickerOf(inv, TRACK, 0x09), tile('scroll_vertical'), ctx(inv)), true);
  assert.equal(applyGestureTile(R, inv, TRACK, 0x09, tile('scroll_vertical')), inv);
  // Another value: NayaFlow's direction (switch off).
  const vol = applyGestureTile(R, inv, TRACK, 0x09, tile('volume'));
  assert.deepEqual([gesture(vol, TRACK, ROT).combinedSelected, gesture(vol, TRACK, ROT).combinedInverted], ['volume', false]);
  // No action on both halves: no switch; applying it is refused.
  const none = applyGestureTile(R, R, TRACK, 0x09, tile(COMBINED_NONE));
  assert.equal(gestureInvertStatus(ctx(none)).shown, false);
  assert.throws(() => applyGestureInvert(R, none, TRACK, 0x09, true), fr(/seule une valeur combinée s’inverse/));
  // Tune dial holding keys per half (no combined value): no switch.
  const dial = gestureContext({ reference: R, target: R, configIndex: 3, slot: 0x22 });
  assert.equal(gestureInvertStatus(dial).shown, false);
  // Not a combinable axis (Tune 2-finger horizontal): no switch, not usable.
  const split = gestureInvertStatus(gestureContext({ reference: R, target: R, configIndex: 3, slot: 0x12 }));
  assert.deepEqual([split.shown, split.ok], [false, false]);
  // Locked gesture (Touch 1-finger vertical): not usable.
  const locked = gestureInvertStatus(gestureContext({ reference: R, target: R, configIndex: 1, slot: 0x07 }));
  assert.equal(locked.ok, false);
});

test('undo: the toggle is one history step; undo brings back an empty plan', () => {
  const history = new EditHistory();
  const next = applyGestureInvert(R, R, TRACK, 0x09, true);
  assert.equal(commitEdit(history, R, next, 'invert'), true);
  assert.equal(diffToWritePlan(R, next).length, 1);
  const back = history.undo().target;
  assert.equal(back, R);
  assert.deepEqual(diffToWritePlan(R, back), []);
  assert.equal(history.redo().target, next);
});

test('edit step: history label names the gesture and « sens inversé »', () => {
  const step = gestureEditStep({
    reference: R,
    target: R,
    selection: { config: TRACK, slot: 0x09 },
    displayedGroup: 'axes',
    editable: true,
    axis: true,
    edit: (ref, target, config, slot) => applyGestureInvert(ref, target, config, slot, true),
    moduleName,
  });
  assert.equal(step.status, 'changed');
  assert.match(step.label(), /^Geste Track, .*Rotation.* : Défilement vertical, sens inversé$/);
  const back = gestureEditStep({
    reference: R,
    target: step.next,
    selection: { config: TRACK, slot: 0x09 },
    displayedGroup: 'axes',
    editable: true,
    axis: true,
    edit: (ref, target, config, slot) => applyGestureInvert(ref, target, config, slot, false),
    moduleName,
  });
  assert.match(back.announce(), /: Défilement vertical$/);
});

// --- Change summary ------------------------------------------------------------------

test('change summary: « direction inverted » line for an inverted value, no experimental wording, EN and FR; counts unchanged', () => {
  const inv = setCombinedInverted(R, R, TRACK, ROT, true);
  const diffs = compareProfiles(R, inv);
  assert.equal(diffs.length, 2);
  const flat = changeSummary(diffs, { reference: R, target: inv, moduleName });
  assert.equal(flat.length, 1);
  assert.match(flat[0], /^Module Track, Rotation .* : Défilement vertical, sens inversé$/);
  const groups = changeGroups(diffs, { reference: R, target: inv, moduleName });
  assert.equal(groups.reduce((n, g) => n + g.count, 0), diffs.length);
  assert.match(groups[0].lines.join(), /Défilement vertical, sens inversé/);
  assert.doesNotMatch(groups.flatMap((g) => g.lines).join(), /expérimental/);
  setLocale('en');
  try {
    assert.match(changeSummary(diffs, { reference: R, target: inv, moduleName })[0], /^Module Track, Rotation .*: Vertical scroll, direction inverted$/);
    assert.doesNotMatch(changeGroups(diffs, { reference: R, target: inv, moduleName }).flatMap((g) => g.lines).join(), /experimental/i);
  } finally {
    setLocale('fr');
  }
  // NayaFlow's direction: the module's counted line.
  const vol = applyCombinedValue(R, R, TRACK, ROT, 'volume');
  const normal = changeSummary(compareProfiles(R, vol), { reference: R, target: vol, moduleName });
  assert.doesNotMatch(normal.join(), /expérimental/);
  // Inverted value read and left untouched: no line at all.
  assert.deepEqual(changeSummary(compareProfiles(inv, inv.clone()), { reference: inv, target: inv, moduleName }), []);
});

// --- Panel view ----------------------------------------------------------------------

const nodesOf = (node, out = []) => {
  out.push(node);
  for (const c of node.children ?? []) nodesOf(c, out);
  return out;
};
const textsOf = (node, out = []) => {
  if (node.tagName === '#text') out.push(node.text);
  for (const c of node.children ?? []) textsOf(c, out);
  return out;
};

async function panel(reference, target, slot, { debug = false, onInvert = () => {} } = {}) {
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { gesturePanelView } = await import('../src/ui/gesture-picker-view.js');
  const ctx = gestureContext({ reference, target, configIndex: TRACK, slot });
  const find = (p) => p.moduleConfig(TRACK).records.find((r) => r.index === slot);
  return gesturePanelView({
    cfg: TRACK,
    ctx,
    picker: gesturePickerOf(target, TRACK, slot),
    record: find(target),
    refRecord: find(reference),
    moduleName: 'Track',
    modified: ctx.half.modified,
    locked: false,
    debug,
    onClear() {},
    onRevert() {},
    onToggleModifier() {},
    onInvert,
  });
}

test('view: invert switch (role=switch, labelled), no experimental badge or wording, debug bytes, click toggles', async () => {
  const calls = [];
  const offView = await panel(R, R, 0x09, { onInvert: (v) => calls.push(v) });
  const sw = nodesOf(offView).find((n) => n.getAttribute?.('id') === 'gp-2-9-invert');
  assert.ok(sw, 'switch present');
  assert.equal(sw.tagName, 'button');
  assert.equal(sw.getAttribute('role'), 'switch');
  assert.equal(sw.getAttribute('aria-checked'), 'false');
  const label = nodesOf(offView).find((n) => n.getAttribute?.('id') === sw.getAttribute('aria-labelledby'));
  assert.equal(textsOf(label).join(''), 'Inverser le sens');
  assert.equal(nodesOf(offView).some((n) => /\bexp\b/.test(n.getAttribute?.('class') ?? '')), false);
  sw.listeners.find(([type]) => type === 'click')[1]();
  assert.deepEqual(calls, [true]);

  const inv = setCombinedInverted(R, R, TRACK, ROT, true);
  const onView = await panel(R, inv, 0x09, { onInvert: (v) => calls.push(v) });
  const sw2 = nodesOf(onView).find((n) => n.getAttribute?.('id') === 'gp-2-9-invert');
  assert.equal(sw2.getAttribute('aria-checked'), 'true');
  // Verified on the keyboard (2026-12-03): no « exp. » badge, no experimental wording, off or on.
  for (const v of [offView, onView]) {
    assert.equal(nodesOf(v).some((n) => /\bexp\b/.test(n.getAttribute?.('class') ?? '')), false);
    assert.doesNotMatch(textsOf(v).join('\n'), /exp\.|expériment|non vérifié/i);
  }
  // The switch description (aria-describedby) explains the swap and how to undo it.
  const desc = nodesOf(offView).find((n) => n.getAttribute?.('id') === sw.getAttribute('aria-describedby'));
  assert.match(textsOf(desc).join(''), /^Échange les deux sens de « Défilement vertical ».*rétablit le sens de NayaFlow\.$/);
  // Facts badge of an inverted value: the green « ok », « (inversés) ».
  const facts = nodesOf(onView).find((n) => /\bbadge\b/.test(n.getAttribute?.('class') ?? '') && /deux sens : Défilement vertical \(inversés\)/.test(textsOf(n).join('')));
  assert.equal(facts?.getAttribute('class'), 'badge ok');
  // Restore acts on the whole axis: « Rétablir les deux sens ».
  const revert = (v) => nodesOf(v).find((n) => n.getAttribute?.('id') === 'gp-2-9-revert');
  assert.match(textsOf(revert(onView)).join(''), /Rétablir les deux sens/);
  assert.match(textsOf(revert(offView)).join(''), /Rétablir la valeur lue/);
  sw2.listeners.find(([type]) => type === 'click')[1]();
  assert.deepEqual(calls, [true, false]);
  // Normal mode: no bytes; debug mode: the bytes of each half.
  assert.doesNotMatch(textsOf(onView).join('\n'), /0f 08 04/);
  const dbg = textsOf(await panel(R, inv, 0x09, { debug: true })).join('\n');
  assert.match(dbg, /0x09: 09 0f 08 04 00 00 00 ff ff ff ff · 0x0a: 0a 0f 08 04 00 00 00 01 00 00 00/);
  assert.doesNotMatch(dbg, /expériment|jamais capturé|Molette :/i);
  setLocale('en');
  try {
    const en = textsOf(await panel(R, inv, 0x09, { debug: true })).join('\n');
    assert.match(en, /Inverted = module_bindings\.invert = 1\. Bytes per half/);
    assert.doesNotMatch(en, /exp\.|experiment|never captured|not verified|Dial:/i);
  } finally {
    setLocale('fr');
  }
  // A gesture without combined value (Tune dial is another config; here: no action on both): no switch.
  const none = applyCombinedValue(R, R, TRACK, ROT, COMBINED_NONE);
  assert.equal(nodesOf(await panel(R, none, 0x09)).some((n) => n.getAttribute?.('id') === 'gp-2-9-invert'), false);
});
