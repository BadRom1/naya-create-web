// Combinable axis holding a pair-only combined value (movement, scroll, LED):
// a key, shortcut, mouse button or « No action » on ONE half also clears the
// other half (`07 00`), so every intermediate state is plannable. Announced
// beforehand (panel notice, tile and « Clear » tooltips), and in the history
// label / announcement afterwards. Tune dial (0x22/0x23) and Track rotation.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { PAGE } from '../src/protocol/hid.js';
import { compareProfiles, diffToWritePlan, setModuleGesture } from '../src/model/profile.js';
import { MODULE_TYPE, combinedPairProblems, isPairOnlyAction, pairOnlyPartnerSlot } from '../src/model/module-settings.js';
import { encodeKey, encodeMouse, encodeNone } from '../src/protocol/records.js';
import { applyCombinedValue, applyGestureEdit, clearGesture, combinedBadge, gestureModel, isExperimentalCombined } from '../src/ui/module-editor-model.js';
import {
  applyGestureTile,
  clearGestureSlot,
  gestureClearStatus,
  gestureContext,
  gestureEditStep,
  gesturePickerCatalog,
  gesturePickerOf,
  gestureTileStatus,
} from '../src/ui/gesture-picker-model.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { EditHistory, commitEdit } from '../src/ui/edit-history.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';

setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
// Read of the gesture capture: the dial holds Tab (0x22) / Shift+Tab (0x23).
const R = withModuleRead(base, moduleEpisodes('gestes').find((e) => e.kind === 'read'));
const TUNE = 3;
const TRACK = 2;
const DIAL = 'rotate:tune:dial';
const CW = 0x22;
const CCW = 0x23;
const TAB = '01 04 2b 00 07 00';
const SHIFT_TAB = '01 04 2b 00 07 02';
const NONE = '07 00';
const moduleName = (i) => ({ 1: 'Touch', 2: 'Track', 3: 'Tune' })[i] ?? `config ${i}`;
const slotHex = (p, cfg, slot) => toHex(p.moduleConfig(cfg).records.find((r) => r.index === slot).raw.subarray(1));
const gestureOf = (ref, target, cfg, key) =>
  gestureModel({ reference: ref, target, configIndex: cfg })
    .groups.flatMap((g) => g.gestures)
    .find((g) => g.key === key);
const tile = (pred) => gesturePickerCatalog().tiles.find(pred);
const tabTile = () => tile((x) => x.type === 'usage' && x.page === PAGE.KEYBOARD && x.usage === 0x2b);
const step = (ref, target, config, slot, edit, extra = {}) =>
  gestureEditStep({ reference: ref, target, selection: { config, slot }, displayedGroup: extra.group ?? null, editable: true, edit, moduleName, ...extra });
// Keyboard read where the dial holds Vertical scroll (pair-only): the user starts from there.
const SCROLL = applyCombinedValue(R, R, TUNE, DIAL, 'scroll_vertical');
const readScroll = SCROLL;
const shiftTab = { kind: 'combo', page: PAGE.KEYBOARD, usage: 0x2b, mods: ['LSHIFT'] };

test('helpers: pair-only actions and the other half to clear', () => {
  assert.equal(isPairOnlyAction(encodeMouse(4, 1)), true);
  assert.equal(isPairOnlyAction(encodeKey({ usage: 0x2b })), false);
  assert.equal(isPairOnlyAction(encodeNone()), false);
  const records = SCROLL.moduleConfig(TUNE).records;
  assert.equal(pairOnlyPartnerSlot(MODULE_TYPE.TUNE, records, CW), CCW);
  assert.equal(pairOnlyPartnerSlot(MODULE_TYPE.TUNE, records, CCW), CW);
  // Keys per half: nothing to clear.
  assert.equal(pairOnlyPartnerSlot(MODULE_TYPE.TUNE, R.moduleConfig(TUNE).records, CW), null);
  // combinedOnly other half (Tune pinch 0x14): never cleared alone.
  const pinch = applyCombinedValue(R, R, TUNE, 'pinch&spread:tune:2_fingers', 'scroll_vertical');
  assert.equal(pairOnlyPartnerSlot(MODULE_TYPE.TUNE, pinch.moduleConfig(TUNE).records, 0x15), null);
});

test('dial: scroll pair → Tab on 0x22 clears 0x23, plan valid (two records), then Shift+Tab on 0x23, no experimental marking', () => {
  const t1 = applyGestureTile(readScroll, readScroll, TUNE, CW, tabTile());
  assert.deepEqual([slotHex(t1, TUNE, CW), slotHex(t1, TUNE, CCW)], [TAB, NONE]);
  assert.deepEqual(gestureOf(readScroll, t1, TUNE, DIAL).problems, []);
  const plan1 = diffToWritePlan(readScroll, t1);
  assert.equal(plan1.length, 1);
  assert.equal(toHex(plan1[0].data), `03 22 ${TAB} 23 ${NONE}`);

  const t2 = applyGestureEdit(readScroll, t1, TUNE, CCW, shiftTab);
  assert.deepEqual([slotHex(t2, TUNE, CW), slotHex(t2, TUNE, CCW)], [TAB, SHIFT_TAB]);
  const plan2 = diffToWritePlan(readScroll, t2);
  assert.equal(toHex(plan2[0].data), `03 22 ${TAB} 23 ${SHIFT_TAB}`);
  const g = gestureOf(readScroll, t2, TUNE, DIAL);
  assert.deepEqual([g.combined, g.problems, isExperimentalCombined(g), combinedBadge(g, false)], [null, [], false, null]);
  // Plain change lines (the module's count), no « (experimental) » line, no combined value.
  const diffs = compareProfiles(readScroll, t2);
  const lines = changeGroups(diffs, { reference: readScroll, target: t2, moduleName }).flatMap((x) => x.lines);
  assert.deepEqual(lines, ['2 réglages ou gestes']);
  assert.deepEqual(changeSummary(diffs, { reference: readScroll, target: t2, moduleName }), ['Module Tune : 2 réglages ou gestes']);
  // Same end state as the user's read: nothing left to write from there.
  assert.deepEqual(diffToWritePlan(R, t2), []);
});

test('normal per-half edit (other half not pair-only): unchanged', () => {
  const t = applyGestureTile(R, R, TUNE, CW, tile((x) => x.type === 'mouse' && x.button === 1));
  assert.equal(slotHex(t, TUNE, CCW), SHIFT_TAB);
  assert.equal(gestureContext({ reference: R, target: R, configIndex: TUNE, slot: CW }).half.clearsPartner, null);
  const s = step(R, R, TUNE, CW, (ref, target, c, slot) => applyGestureTile(ref, target, c, slot, tile((x) => x.type === 'mouse' && x.button === 1)));
  assert.doesNotMatch(s.label(), /autre sens/);
});

test('Track rotation: scroll pair → mouse button on 0x09 clears 0x0a, plan valid; undo restores the pair in one step', () => {
  const ref = applyCombinedValue(R, R, TRACK, 'rotate:track', 'scroll_vertical');
  const target = ref;
  const m1 = tile((x) => x.type === 'mouse' && x.button === 1);
  const s = step(ref, target, TRACK, 0x09, (r, tg, c, slot) => applyGestureTile(r, tg, c, slot, m1), { group: 'axes' });
  assert.equal(s.status, 'changed');
  assert.equal(slotHex(s.next, TRACK, 0x0a), NONE);
  assert.deepEqual(gestureOf(ref, s.next, TRACK, 'rotate:track').problems, []);
  const plan = diffToWritePlan(ref, s.next);
  assert.equal(plan.length, 1);
  assert.match(toHex(plan[0].data), /^02 09 .* 0a 07 00$/);
  // History: one entry, undone in one step back to the complete pair.
  const history = new EditHistory();
  assert.equal(commitEdit(history, target, s.next, s.label()), true);
  assert.equal(history.size, 1);
  const back = history.undo();
  assert.equal(back.target, target);
  assert.equal(gestureOf(ref, back.target, TRACK, 'rotate:track').combined.key, 'scroll_vertical');
  assert.match(s.label(), /^Geste Track, Rotation, sens horaire .* — l’autre sens \(sens antihoraire\) a été effacé, il portait une valeur combinée$/);
});

test('clear on one half of a pair-only value: both halves become « no action », plan valid', () => {
  const t = clearGestureSlot(readScroll, readScroll, TUNE, CW);
  assert.deepEqual([slotHex(t, TUNE, CW), slotHex(t, TUNE, CCW)], [NONE, NONE]);
  assert.equal(gestureOf(readScroll, t, TUNE, DIAL).combinedSelected, 'none');
  assert.deepEqual(gestureOf(readScroll, t, TUNE, DIAL).problems, []);
  assert.equal(toHex(diffToWritePlan(readScroll, t)[0].data), `03 22 ${NONE} 23 ${NONE}`);
  // A half already empty next to a pair-only one (refused pair): clearing it clears the other.
  const broken = setModuleGesture(readScroll, TUNE, CW, encodeNone());
  assert.ok(gestureOf(readScroll, broken, TUNE, DIAL).problems.length);
  const fixed = clearGesture(readScroll, broken, TUNE, CW);
  assert.equal(slotHex(fixed, TUNE, CCW), NONE);
  // Nothing to clear: same object.
  assert.equal(clearGesture(readScroll, fixed, TUNE, CW), fixed);
});

test('label and announcement mention the cleared direction, EN and FR', () => {
  const edit = (r, tg, c, slot) => applyGestureTile(r, tg, c, slot, tabTile());
  const s = step(readScroll, readScroll, TUNE, CW, edit, { group: 'dial' });
  assert.equal(s.status, 'changed');
  assert.match(s.announce(), /^Rotation, sens horaire \(Molette\) : Tab — l’autre sens \(sens antihoraire\) a été effacé, il portait une valeur combinée$/i);
  assert.match(s.label(), /^Geste Tune, .*: Tab — l’autre sens \(sens antihoraire\) a été effacé/);
  const clear = step(readScroll, readScroll, TUNE, CW, (r, tg, c, slot) => clearGestureSlot(r, tg, c, slot), { group: 'dial' });
  assert.match(clear.announce(), /l’autre sens \(sens antihoraire\) a été effacé/);
  setLocale('en');
  try {
    assert.match(s.announce(), /: Tab — the other direction \(counterclockwise\) was cleared, it held a combined value$/);
    assert.match(s.label(), /^Tune gesture, .*: Tab — the other direction \(counterclockwise\) was cleared/);
  } finally {
    setLocale('fr');
  }
  // A combined value chosen on the axis: no such mention.
  const both = step(readScroll, readScroll, TUNE, CW, (r, tg) => applyCombinedValue(r, tg, TUNE, DIAL, 'volume'), { group: 'dial', axis: true });
  assert.doesNotMatch(both.label(), /autre sens/);
});

test('beforehand: tile and Clear tooltips, visible panel notice; combined tiles and normal halves have none', async () => {
  const ctx = gestureContext({ reference: readScroll, target: readScroll, configIndex: TUNE, slot: CW });
  assert.deepEqual(ctx.half.clearsPartner, { slot: CCW, label: 'sens antihoraire' });
  const p = gesturePickerOf(readScroll, TUNE, CW);
  const s = gestureTileStatus(p, tabTile(), ctx);
  assert.equal(s.ok, true);
  assert.match(s.note, /^L’autre sens \(sens antihoraire\) porte une partie d’une valeur combinée/);
  assert.equal(gestureTileStatus(p, tile((x) => x.type === 'combined' && x.value === 'volume'), ctx).note, undefined);
  assert.match(gestureClearStatus(ctx).note, /« Aucune action » l’efface/);
  const plain = gestureContext({ reference: R, target: R, configIndex: TUNE, slot: CW });
  assert.equal(gestureTileStatus(gesturePickerOf(R, TUNE, CW), tabTile(), plain).note, undefined);

  const { installFakeDom } = await import('./helpers/fake-dom.js');
  installFakeDom();
  const { gesturePanelView } = await import('../src/ui/gesture-picker-view.js');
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
  const panel = (target, c) => {
    const find = (prof) => prof.moduleConfig(TUNE).records.find((r) => r.index === CW);
    return gesturePanelView({
      cfg: TUNE,
      ctx: c,
      picker: gesturePickerOf(target, TUNE, CW),
      record: find(target),
      refRecord: find(readScroll),
      moduleName: 'Tune',
      modified: c.half.modified,
      locked: false,
      onClear() {},
      onRevert() {},
      onToggleModifier() {},
      onInvert() {},
    });
  };
  const v = panel(readScroll, ctx);
  const notice = nodesOf(v).find((n) => n.getAttribute?.('id') === 'gp-3-34-clears-partner');
  assert.ok(notice, 'visible notice');
  assert.match(textsOf(notice).join(''), /L’autre sens \(sens antihoraire\)/);
  assert.match(nodesOf(v).find((n) => n.getAttribute?.('id') === 'gp-3-34-clear').getAttribute('title'), /l’efface/);
  const keys = panel(R, plain);
  assert.equal(nodesOf(keys).some((n) => n.getAttribute?.('id') === 'gp-3-34-clears-partner'), false);
});

test('plan message for a lone pair-only half also suggests a key or no action on the other direction, EN and FR', () => {
  const lone = setModuleGesture(R, TUNE, CW, encodeMouse(4, -1));
  const problems = () => combinedPairProblems(MODULE_TYPE.TUNE, lone.moduleConfig(TUNE).records, new Set([CW])).join();
  assert.match(problems(), /ou bien mettez l’autre sens sur une touche ou sur aucune action$/);
  setLocale('en');
  try {
    assert.match(problems(), /or set the other direction to a key or to no action$/);
  } finally {
    setLocale('fr');
  }
});
