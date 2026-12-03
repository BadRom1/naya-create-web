// Tune dial (rotate:tune:dial, slots 0x22 clockwise / 0x23 counter-clockwise):
// combinable, EXPERIMENTAL (`experimentalCombined`): no combined value has ever
// been seen written on it. Gate (model, plan, whitelist), direction convention
// (first = 0x23), per-half keys unchanged, picker, panel view, change summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { decodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { encodeKey, encodeMouse } from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan, setModuleGesture } from '../src/model/profile.js';
import { COMBINED_VALUES, MODULE_TYPE, combinedActions, combinedPairProblems, gestureGroups, moduleConfigTypes } from '../src/model/module-settings.js';
import { planToFrames } from '../src/device/session.js';
import { applyCombinedValue, combinedBadge, gestureModel, isExperimentalCombined, setCombinedInverted } from '../src/ui/module-editor-model.js';
import {
  applyGestureInvert,
  applyGestureTile,
  gestureContext,
  gestureInvertStatus,
  gesturePickerCatalog,
  gesturePickerOf,
  gestureTileStatus,
} from '../src/ui/gesture-picker-model.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';

setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
// Read of the gesture capture: the dial holds Tab (0x22) / Shift+Tab (0x23), one key per half.
const R = withModuleRead(base, moduleEpisodes('gestes').find((e) => e.kind === 'read'));
const TUNE = 3;
const DIAL = 'rotate:tune:dial';
const CW = 0x22;
const CCW = 0x23;
const TAB = '01 04 2b 00 07 00';
const SHIFT_TAB = '01 04 2b 00 07 02';
const types = () => moduleConfigTypes(R);
const rec = (index, action) => ({ index, raw: Uint8Array.of(index, ...action) });
const slotHex = (p, slot) => toHex(p.moduleConfig(TUNE).records.find((r) => r.index === slot).raw.subarray(1));
const dial = (target) =>
  gestureModel({ reference: R, target, configIndex: TUNE })
    .groups.flatMap((g) => g.gestures)
    .find((g) => g.key === DIAL);
const moduleName = (i) => ({ 1: 'Touch', 2: 'Track', 3: 'Tune' })[i] ?? `config ${i}`;
const frame = (data) => ({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.from(data) });
const allowed = (data) => assertAllowed(frame(data), { writeEnabled: true, moduleConfigTypes: types() });
const framesPass = (plan) => {
  for (const f of planToFrames(plan, { moduleConfigTypes: types() })) assert.doesNotThrow(() => assertAllowed(decodeFrame(f), { writeEnabled: true, moduleConfigTypes: types() }));
};

test('table: the dial is combinable and experimental, first = 0x23 (counter-clockwise), not combinedOnly', () => {
  const g = gestureGroups(MODULE_TYPE.TUNE)
    .flatMap((x) => x.gestures)
    .find((x) => x.key === DIAL);
  assert.deepEqual([g.combinable, g.experimentalCombined, g.first, g.second], [true, true, CCW, CW]);
  assert.deepEqual(
    g.halves.map((h) => [h.slot, h.combinedOnly]),
    [
      [CW, false],
      [CCW, false],
    ],
  );
  // Only the dial is experimental among the combinable axes.
  for (const type of [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE]) {
    const exp = gestureGroups(type)
      .flatMap((x) => x.gestures)
      .filter((x) => x.experimentalCombined)
      .map((x) => x.key);
    assert.deepEqual(exp, type === MODULE_TYPE.TUNE ? [DIAL] : []);
  }
});

test('read: the user’s Tab / Shift+Tab per half is no combined value, nothing experimental', () => {
  assert.deepEqual([slotHex(R, CW), slotHex(R, CCW)], [TAB, SHIFT_TAB]);
  const g = dial(R);
  assert.deepEqual([g.combinable, g.experimentalCombined, g.combined, g.combinedSelected, g.problems], [true, true, null, null, []]);
  assert.equal(isExperimentalCombined(g), false);
  assert.equal(combinedBadge(g, false), null);
  assert.deepEqual(
    g.halves.map((h) => [h.slot, h.editable]),
    [
      [CW, true],
      [CCW, true],
    ],
  );
});

test('gate: complete pair on 0x22/0x23 in either direction; lone halves, same direction twice, mixes refused', () => {
  const idx = new Set([CW, CCW]);
  for (const key of Object.keys(COMBINED_VALUES)) {
    for (const inverted of [false, true]) {
      const { first, second } = combinedActions(key, inverted);
      assert.deepEqual(combinedPairProblems(MODULE_TYPE.TUNE, [rec(CCW, first), rec(CW, second)], idx), [], `${key} ${inverted}`);
      assert.doesNotThrow(() => allowed([TUNE, CW, ...second, CCW, ...first]), `${key} ${inverted}`);
      if (!(first[0] === 0x0f || first[0] === 0x09)) continue; // keys: a lone key half is fine
      assert.equal(combinedPairProblems(MODULE_TYPE.TUNE, [rec(CW, second)], new Set([CW])).length, 1, `${key} lone cw`);
      assert.equal(combinedPairProblems(MODULE_TYPE.TUNE, [rec(CCW, first)], new Set([CCW])).length, 1, `${key} lone ccw`);
      assert.throws(() => allowed([TUNE, CW, ...second]), (e) => e instanceof WhitelistError, `${key} lone cw`);
      assert.throws(() => allowed([TUNE, CCW, ...first]), (e) => e instanceof WhitelistError, `${key} lone ccw`);
      assert.equal(combinedPairProblems(MODULE_TYPE.TUNE, [rec(CCW, first), rec(CW, first)], idx).length, 1, `${key} twice`);
    }
  }
  // Halves of two values; a scroll next to a key.
  const s = combinedActions('scroll_vertical');
  const p = combinedActions('pointer_vertical');
  assert.equal(combinedPairProblems(MODULE_TYPE.TUNE, [rec(CCW, s.first), rec(CW, p.second)], idx).length, 1);
  assert.equal(combinedPairProblems(MODULE_TYPE.TUNE, [rec(CCW, s.first), rec(CW, encodeKey({ usage: 0x2b }))], idx).length, 1);
  // Model: a movement on one half alone is accepted by the slot check, refused by the plan.
  assert.throws(() => diffToWritePlan(R, setModuleGesture(R, TUNE, CW, encodeMouse(4, -1))), /Rotation/);
});

test('per-half keys still work: one half alone, single record, allowed, nothing experimental', () => {
  const f13 = encodeKey({ usage: 0x68 });
  const t = setModuleGesture(R, TUNE, CW, f13);
  const plan = diffToWritePlan(R, t);
  assert.equal(plan.length, 1);
  assert.equal(toHex(plan[0].data), `03 22 ${toHex(f13)}`);
  framesPass(plan);
  // The user's exact bytes, written back on one half or both: allowed.
  assert.doesNotThrow(() => allowed([TUNE, CW, 0x01, 0x04, 0x2b, 0x00, 0x07, 0x00]));
  assert.doesNotThrow(() => allowed([TUNE, CW, 0x01, 0x04, 0x2b, 0x00, 0x07, 0x00, CCW, 0x01, 0x04, 0x2b, 0x00, 0x07, 0x02]));
  const lines = changeSummary(compareProfiles(R, t), { reference: R, target: t, moduleName });
  assert.doesNotMatch(lines.join(), /expérimental/);
  assert.equal(isExperimentalCombined(dial(t)), false);
});

test('plan: Vertical scroll on the dial writes both halves in one command (clockwise = scroll −1), inverted swaps them', () => {
  const t = applyCombinedValue(R, R, TUNE, DIAL, 'scroll_vertical');
  // Our convention: first = 0x23 (counter-clockwise) = SCROLL_UP (+1), 0x22 (clockwise) = SCROLL_DOWN (−1).
  assert.equal(slotHex(t, CCW), '0f 08 04 00 00 00 01 00 00 00');
  assert.equal(slotHex(t, CW), '0f 08 04 00 00 00 ff ff ff ff');
  const plan = diffToWritePlan(R, t);
  assert.equal(plan.length, 1);
  assert.equal(toHex(plan[0].data), '03 22 0f 08 04 00 00 00 ff ff ff ff 23 0f 08 04 00 00 00 01 00 00 00');
  framesPass(plan);
  const g = dial(t);
  assert.deepEqual([g.combinedSelected, g.combinedInverted, g.problems], ['scroll_vertical', false, []]);
  assert.equal(isExperimentalCombined(g), true, 'any combined value on the dial is experimental');
  // Inverted: both halves swapped, one command, allowed.
  const inv = setCombinedInverted(R, t, TUNE, DIAL, true);
  const invPlan = diffToWritePlan(R, inv);
  assert.equal(toHex(invPlan[0].data), '03 22 0f 08 04 00 00 00 01 00 00 00 23 0f 08 04 00 00 00 ff ff ff ff');
  framesPass(invPlan);
  assert.deepEqual([dial(inv).combinedInverted, isExperimentalCombined(dial(inv))], [true, true]);
  // A key value (Volume): both halves too (they both change).
  assert.equal(toHex(diffToWritePlan(R, applyCombinedValue(R, R, TUNE, DIAL, 'volume'))[0].data), '03 22 01 04 e9 00 0c 00 23 01 04 ea 00 0c 00');
});

test('picker: combined tiles offered on the dial, invert switch shown once a value is set', () => {
  const ctx = gestureContext({ reference: R, target: R, configIndex: TUNE, slot: CW });
  const combinedTiles = gesturePickerCatalog().tiles.filter((x) => x.type === 'combined');
  assert.ok(combinedTiles.length > Object.keys(COMBINED_VALUES).length - 1);
  for (const tile of combinedTiles) assert.equal(gestureTileStatus(gesturePickerOf(R, TUNE, CW), tile, ctx).ok, true, tile.id);
  assert.equal(gestureInvertStatus(ctx).shown, false, 'keys per half: nothing to invert');
  const t = applyGestureTile(R, R, TUNE, CW, combinedTiles.find((x) => x.id === 'c-scroll_vertical'));
  const s = gestureInvertStatus(gestureContext({ reference: R, target: t, configIndex: TUNE, slot: CW }));
  assert.deepEqual([s.shown, s.ok, s.on], [true, true, false]);
  const inv = applyGestureInvert(R, t, TUNE, CW, true);
  assert.equal(gestureInvertStatus(gestureContext({ reference: R, target: inv, configIndex: TUNE, slot: CCW })).on, true);
});

test('badges: any combined value on the dial is experimental (warn), plain and debug, EN and FR', () => {
  const t = applyCombinedValue(R, R, TUNE, DIAL, 'scroll_vertical');
  assert.deepEqual(combinedBadge(dial(t), false), { text: 'deux sens : Défilement vertical (expérimental)', warn: true });
  assert.deepEqual(combinedBadge(dial(t), true), { text: 'valeur combinée : Défilement vertical (expérimental)', warn: true });
  const inv = setCombinedInverted(R, t, TUNE, DIAL, true);
  assert.deepEqual(combinedBadge(dial(inv), false), { text: 'deux sens : Défilement vertical (inversés, expérimental)', warn: true });
  setLocale('en');
  try {
    assert.equal(combinedBadge(dial(t), false).text, 'both directions: Vertical scroll (experimental)');
  } finally {
    setLocale('fr');
  }
  // Elsewhere, NayaFlow's direction stays « ok » (Track rotation as read).
  const track = gestureModel({ reference: R, target: R, configIndex: 2 })
    .groups.flatMap((g) => g.gestures)
    .find((g) => g.key === 'rotate:track');
  assert.deepEqual(combinedBadge(track, false), { text: 'deux sens : Défilement vertical', warn: false });
});

test('change summary: « (experimental) » line for a combined value on the dial, either direction, EN and FR', () => {
  const t = applyCombinedValue(R, R, TUNE, DIAL, 'scroll_vertical');
  const diffs = compareProfiles(R, t);
  assert.equal(diffs.length, 2);
  const flat = changeSummary(diffs, { reference: R, target: t, moduleName });
  assert.equal(flat.length, 1);
  assert.match(flat[0], /^Module Tune, Rotation .* : Défilement vertical \(expérimental\)$/);
  assert.doesNotMatch(flat[0], /inversé/);
  const groups = changeGroups(diffs, { reference: R, target: t, moduleName });
  assert.equal(groups.reduce((n, g) => n + g.count, 0), diffs.length);
  assert.match(groups[0].lines.join(), /Défilement vertical \(expérimental\)/);
  const inv = setCombinedInverted(R, t, TUNE, DIAL, true);
  assert.match(changeSummary(compareProfiles(R, inv), { reference: R, target: inv, moduleName })[0], /: Défilement vertical, sens inversé \(expérimental\)$/);
  setLocale('en');
  try {
    assert.match(changeSummary(diffs, { reference: R, target: t, moduleName })[0], /^Module Tune, Rotation .*: Vertical scroll \(experimental\)$/);
    assert.match(changeSummary(compareProfiles(R, inv), { reference: R, target: inv, moduleName })[0], /: Vertical scroll, direction inverted \(experimental\)$/);
  } finally {
    setLocale('fr');
  }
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

async function panel(target, slot, { debug = false } = {}) {
  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { gesturePanelView } = await import('../src/ui/gesture-picker-view.js');
  const ctx = gestureContext({ reference: R, target, configIndex: TUNE, slot });
  const find = (p) => p.moduleConfig(TUNE).records.find((r) => r.index === slot);
  return gesturePanelView({
    cfg: TUNE,
    ctx,
    picker: gesturePickerOf(target, TUNE, slot),
    record: find(target),
    refRecord: find(R),
    moduleName: 'Tune',
    modified: ctx.half.modified,
    locked: false,
    debug,
    onClear() {},
    onRevert() {},
    onToggleModifier() {},
    onInvert() {},
  });
}

test('view: on the dial, switch shown with the « exp. » badge even when off (dial tooltip), warn facts badge, debug note', async () => {
  // Keys per half: no switch, no badge.
  const keys = await panel(R, CW);
  assert.equal(nodesOf(keys).some((n) => n.getAttribute?.('id') === 'gp-3-34-invert'), false);
  assert.equal(nodesOf(keys).some((n) => /\bbadge exp\b/.test(n.getAttribute?.('class') ?? '')), false);

  const t = applyCombinedValue(R, R, TUNE, DIAL, 'scroll_vertical');
  const v = await panel(t, CW);
  const sw = nodesOf(v).find((n) => n.getAttribute?.('id') === 'gp-3-34-invert');
  assert.ok(sw, 'switch present');
  assert.equal(sw.getAttribute('aria-checked'), 'false');
  const badge = nodesOf(v).find((n) => /\bbadge exp\b/.test(n.getAttribute?.('class') ?? ''));
  assert.ok(badge, 'exp. badge while off');
  assert.equal(textsOf(badge).join('|'), 'exp.|expérimental');
  assert.match(badge.getAttribute('title'), /molette/);
  const facts = nodesOf(v).find((n) => /\bbadge\b/.test(n.getAttribute?.('class') ?? '') && /deux sens : Défilement vertical \(expérimental\)/.test(textsOf(n).join('')));
  assert.equal(facts?.getAttribute('class'), 'badge warn');
  // Normal mode: no dial note; debug mode: the note explains it was never captured.
  assert.doesNotMatch(textsOf(v).join('\n'), /jamais été capturée sur 0x22\/0x23/);
  assert.match(textsOf(await panel(t, CW, { debug: true })).join('\n'), /aucune valeur combinée n’a jamais été capturée sur 0x22\/0x23/);
});
