// UI logic without DOM: formatting and editor model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { toHex } from '../src/protocol/bytes.js';
import {
  actionOf,
  decodeAction,
  encodeHoldTap,
  encodeKey,
  encodeMo,
  encodeNone,
  encodeTrans,
  writableKeyActionProblems,
} from '../src/protocol/records.js';
import { compareProfiles, diffToWritePlan, fromBackup, setKey } from '../src/model/profile.js';
import {
  LOCAL_BACKUPS_KEY,
  actionCategory,
  activityTimeoutsMs,
  backupFileName,
  changedRecordsByArea,
  formatRanges,
  ledGroups,
  moduleRecordName,
  moduleTypeName,
  shortActionLabel,
  storeLocalBackup,
} from '../src/ui/format.js';
import { buildAction, editorStateFromAction, filterUsages, kindsForLayer, usageOptions } from '../src/ui/editor-model.js';
import { readEpisodes } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const ctx = (layer) => ({ layer, layerIndices: original.layerIndices });

test('backup file name: YYYYMMDD-HHMMSS in local time', () => {
  assert.equal(backupFileName(new Date(2026, 0, 5, 7, 8, 9)), 'naya-create-backup-20260105-070809.json');
  assert.equal(backupFileName(new Date(2026, 10, 25, 23, 59, 1)), 'naya-create-backup-20261125-235901.json');
});

test('local backup copy: dated, capped, quota tolerant', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  for (let i = 0; i < 7; i++) assert.equal(storeLocalBackup(storage, { n: i }, new Date(Date.UTC(2026, 0, 1, 0, 0, i)), 5).ok, true);
  const list = JSON.parse(store.get(LOCAL_BACKUPS_KEY));
  assert.deepEqual(list.map((x) => x.backup.n), [2, 3, 4, 5, 6]);
  assert.match(list[0].savedAt, /^2026-/);

  // Storage that accepts only one entry: the oldest ones are dropped.
  const tiny = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { if (JSON.parse(v).length > 1) throw new Error('quota'); store.set(k, v); } };
  const r = storeLocalBackup(tiny, { n: 99 });
  assert.equal(r.ok, true);
  assert.equal(r.count, 1);
  assert.equal(JSON.parse(store.get(LOCAL_BACKUPS_KEY))[0].backup.n, 99);

  const broken = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('refusé'); } };
  assert.equal(storeLocalBackup(broken, {}).ok, false);
  assert.equal(storeLocalBackup(null, {}).ok, false);
});

test('action categories and short labels', () => {
  const cat = (a) => actionCategory(decodeAction(a));
  const lab = (a) => shortActionLabel(decodeAction(a));
  assert.equal(cat(encodeKey({ usage: 0x29 })), 'key');
  assert.deepEqual(lab(encodeKey({ usage: 0x29 })), { main: 'Esc', sub: '' });
  assert.equal(lab(encodeKey({ usage: 0x0e, mods: 0x03 })).main, 'Ctrl+Maj+K');
  assert.equal(lab(encodeKey({ usage: 0xe9, page: 0x0c })).main, 'Vol+');
  assert.equal(cat(encodeTrans()), 'trans');
  assert.equal(cat(encodeNone()), 'none');
  assert.equal(cat(encodeMo(1)), 'layer');
  assert.equal(lab(encodeMo(1)).main, 'MO(1)');
  const ht = encodeHoldTap({ layer: 2, tap: { usage: 0x28 } });
  assert.equal(cat(ht), 'holdtap');
  assert.deepEqual(lab(ht), { main: 'Entrée', sub: 'maint. MO(2)' });
  assert.equal(cat([0x0f, 8, 3, 0, 0, 0, 2, 0, 0, 0]), 'mouse');
  assert.equal(lab([0x0f, 8, 3, 0, 0, 0, 2, 0, 0, 0]).main, 'M2');
  assert.equal(cat([0x00, 8, 3, 0, 0, 0, 1, 0, 0, 0]), 'bluetooth');
  assert.equal(lab([0x00, 8, 3, 0, 0, 0, 1, 0, 0, 0]).main, 'BT 1');
  assert.equal(cat([0x42, 0]), 'unknown');
  assert.equal(cat([0x01, 3, 0, 0, 0]), 'unknown');
  // Every key of the fixture has a non-empty label.
  for (const l of original.layers) {
    for (const r of l.records.filter((x) => x.kind === 'key')) {
      assert.ok(shortActionLabel(decodeAction(actionOf(r))).main.length > 0);
    }
  }
});

test('ranges and LED grouping (u16 LE hue, saturation, displayed colour)', () => {
  assert.equal(formatRanges([3, 1, 2, 5, 7, 8]), '0x01-0x03, 0x05, 0x07-0x08');
  assert.equal(formatRanges([]), '');
  const recs = [0, 1, 2, 16].map((i) => ({ index: i, value: i === 16 ? new Uint8Array([0, 0, 0x64]) : new Uint8Array([0x26, 0, 0x64]) }));
  const g = ledGroups(recs);
  assert.equal(g.length, 2);
  assert.deepEqual([g[0].value, g[0].hue, g[0].saturation, g[0].count, g[0].ranges], ['26 00 64', 38, 100, 3, '0x00-0x02']);
  assert.deepEqual([g[1].value, g[1].hue, g[1].ranges], ['00 00 64', 0, '0x10']);
  assert.deepEqual([g[0].saturation, g[0].hex, g[1].saturation, g[1].hex], [100, '#ffa200', 100, '#ff0000']);
  for (const m of original.ledMaps) assert.equal(ledGroups(m.records).reduce((n, x) => n + x.count, 0), m.records.length);
});

test('modules: types read from the config list and NayaCore record names', () => {
  assert.equal(moduleTypeName(0), 'TOUCH');
  assert.equal(moduleTypeName(2), 'TUNE');
  assert.equal(moduleTypeName(0x80), 'vide');
  assert.equal(moduleRecordName(0, 0x01), 'SCROLL_SPEED');
  assert.equal(moduleRecordName(1, 0x0e), 'BUTTON_4');
  assert.equal(moduleRecordName(2, 0x0e), 'TAP_2');
  assert.equal(moduleRecordName(2, 0x30), null);
  assert.deepEqual(activityTimeoutsMs(original.activityTimeouts)?.length, 3);
  assert.equal(activityTimeoutsMs(null), null);
});

test('per-layer differences from compareProfiles', () => {
  const t = setKey(original, 1, 5, encodeNone());
  const m = changedRecordsByArea(compareProfiles(original, t), 'layer');
  assert.deepEqual([...m.keys()], [1]);
  assert.deepEqual([...m.get(1)], [5]);
});

test('editor: offered kinds, HID search', () => {
  assert.equal(kindsForLayer(0).some((k) => k.kind === 'trans'), false);
  assert.equal(kindsForLayer(1).some((k) => k.kind === 'trans'), true);
  const opts = usageOptions();
  assert.ok(opts.some((o) => o.page === 0x0c && o.name === 'C_VOL_UP'));
  assert.deepEqual(filterUsages(opts, 'escape').map((o) => o.name), ['ESCAPE']);
  assert.ok(filterUsages(opts, '0x29').some((o) => o.name === 'ESCAPE'));
  assert.ok(filterUsages(opts, 'page up').some((o) => o.name === 'PAGE_UP'));
  assert.equal(filterUsages(opts, '').length, opts.length);
});

test('editor: round trip action → form → action', () => {
  const cases = [
    [encodeKey({ usage: 0x29 }), 0, 'key'],
    [encodeKey({ usage: 0x0e, mods: 0x03 }), 2, 'combo'],
    [encodeKey({ usage: 0xe9, page: 0x0c }), 0, 'key'],
    [encodeMo(2), 0, 'mo'],
    [encodeHoldTap({ layer: 2, tap: { usage: 0x28 } }), 0, 'holdtap'],
    [encodeTrans(), 1, 'trans'],
    [encodeNone(), 0, 'none'],
  ];
  for (const [action, layer, kind] of cases) {
    const s = editorStateFromAction(action, ctx(layer));
    assert.equal(s.kind, kind);
    assert.equal(s.supported, true, kind);
    assert.equal(toHex(buildAction(s, ctx(layer))), toHex(action), kind);
  }
  // Fixture hold-tap (key 7, layer 0): recognised as is.
  const k7 = original.layer(0).records.find((r) => r.index === 7);
  const s7 = editorStateFromAction(actionOf(k7), ctx(0));
  assert.equal(s7.supported, true);
  assert.equal(toHex(buildAction(s7, ctx(0))), toHex(actionOf(k7)));
  // Forms outside the v1 editor: flagged.
  assert.equal(editorStateFromAction([0x0f, 8, 3, 0, 0, 0, 2, 0, 0, 0], ctx(0)).supported, false);
  assert.equal(editorStateFromAction(encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 1001 }), ctx(0)).supported, false);
  // Per-key delay 100..1000 ms (200 by default): represented, kept by the round trip.
  for (const termMs of [100, 250, 1000]) {
    const held = encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs });
    const s = editorStateFromAction(held, ctx(0));
    assert.equal(s.supported, true, String(termMs));
    assert.equal(s.termMs, termMs);
    assert.equal(toHex(buildAction(s, ctx(0))), toHex(held));
  }
});

test('editor: readable errors', () => {
  assert.throws(() => buildAction({ kind: 'trans' }, ctx(0)), fr(/couche 0/));
  assert.throws(() => buildAction({ kind: 'combo', page: 0x07, usage: 4, mods: [] }, ctx(0)), fr(/au moins un modificateur/));
  assert.throws(() => buildAction({ kind: 'combo', page: 0x0c, usage: 0xe9, mods: ['LCTRL'] }, ctx(0)), fr(/page clavier/));
  assert.throws(() => buildAction({ kind: 'mo', layer: 7 }, ctx(0)), fr(/inexistante/));
  // Right-hand modifiers: keys only, never in a gesture.
  assert.equal(toHex(buildAction({ kind: 'combo', page: 0x07, usage: 4, mods: ['RCTRL'] }, ctx(0))), '01 04 04 00 07 10');
  assert.throws(() => buildAction({ kind: 'combo', page: 0x07, usage: 4, mods: ['RCTRL'] }, { ...ctx(0), gesture: true }), fr(/non proposé/));
});

test('demo profile: valid backup, identical to the fixture, no plan', () => {
  const json = readFileSync(new URL('../demo/demo-profile.json', import.meta.url), 'utf8');
  const demo = fromBackup(json);
  assert.deepEqual(compareProfiles(original, demo), []);
  assert.deepEqual(diffToWritePlan(original, demo), []);
});

test('log and list names', async () => {
  const { formatListName, formatLogEntry } = await import('../src/ui/format.js');
  const t = new Date(2026, 0, 1, 1, 2, 3, 4).getTime();
  assert.equal(formatLogEntry({ kind: 'frame', dir: 'H>K', hex: 'aa 04', time: t }), '01:02:03.004  H>K  aa 04');
  assert.equal(formatLogEntry({ kind: 'event', level: 'warn', message: 'x', time: t }), '01:02:03.004  [warn] x');
  assert.equal(formatListName(Uint8Array.from([0, 0, 0, 0, 0, 0, 0x40, 0, 0x80, 0, 0, 0, 0, 0, 0, 1])), '00000000-0000-4000-8000-000000000001');
  assert.equal(formatListName(new Uint8Array(5)), '00 00 00 00 00');
});

test('M1: the editor hold-tap has no tap modifier and no other flavour; term 200 by default, 100..1000 accepted', () => {
  // Even if the form state keeps modifiers (from a combo), the tap carries none.
  const action = buildAction({ kind: 'holdtap', layer: 2, page: 0x07, usage: 0x28, mods: ['LCTRL'] }, ctx(1));
  const d = decodeAction(action);
  assert.equal(d.params.tap.params.mods, 0);
  assert.equal(d.params.flavour, 0);
  assert.equal(d.params.termMs, 200);
  assert.deepEqual(writableKeyActionProblems(action, ctx(1)), []);
  // A hold-tap read in another form is not taken over as is by the editor.
  for (const other of [
    encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 99 }),
    encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, termMs: 1001 }),
    encodeHoldTap({ layer: 2, tap: { usage: 0x28 }, flavour: 2 }),
    encodeHoldTap({ layer: 2, tap: { usage: 0x28, mods: 0x01 } }),
  ]) {
    assert.equal(editorStateFromAction(other, ctx(1)).supported, false);
    assert.ok(writableKeyActionProblems(other, ctx(1)).length > 0);
  }
});
