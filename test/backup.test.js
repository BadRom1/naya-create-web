// 9. JSON backup: identical round trip, corrupted JSON rejected.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BackupError, diffToWritePlan, fromBackup, setKey, toBackup } from '../src/model/profile.js';
import { encodeMo } from '../src/protocol/records.js';
import { readEpisodes } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const modified = readEpisodes('retour')[0].profile;

test('toBackup / fromBackup round trip is identical (object and text)', () => {
  const backup = toBackup(original, { createdAt: '2026-11-25T12:00:00.000Z', note: 'test' });
  assert.equal(backup.format, 'naya-create-web-backup');
  assert.equal(backup.version, 1);
  assert.equal(backup.createdAt, '2026-11-25T12:00:00.000Z');
  assert.deepEqual(backup.meta, { note: 'test' });
  assert.deepEqual(backup.device, { fw: '0.3.41.0' });
  assert.equal(backup.raw.layers.length, 3);
  assert.equal(backup.raw.activityTimeouts, '90 5f 01 00 e0 93 04 00 30 75 00 00');
  assert.equal(backup.decoded.layers[0].records[7].label, 'Maintien : MO(2) / Tap : ENTER (200 ms, hold-preferred)');
  assert.deepEqual(backup.decoded.activityTimeouts, [90000, 300000, 30000]);

  const text = JSON.stringify(backup);
  for (const restored of [fromBackup(backup), fromBackup(text)]) {
    assert.deepEqual(restored.streams(), original.streams());
    assert.deepEqual(toBackup(restored, { createdAt: backup.createdAt, note: 'test' }), backup);
  }
});

test('an import serves as the diffToWritePlan target (restore)', () => {
  const restored = fromBackup(JSON.stringify(toBackup(original)));
  const plan = diffToWritePlan(modified, restored);
  assert.equal(plan.length, 3);
});

test('only the raw part is authoritative', () => {
  const backup = toBackup(original);
  backup.decoded = { layers: 'n’importe quoi' };
  assert.deepEqual(fromBackup(backup).streams(), original.streams());
});

function corrupt(mutate) {
  const b = JSON.parse(JSON.stringify(toBackup(original)));
  mutate(b);
  return b;
}

const CORRUPTED = [
  ['non-JSON text', '{"format": "naya-create-web-backup", '],
  ['unknown format', corrupt((b) => (b.format = 'autre'))],
  ['unknown version', corrupt((b) => (b.version = 2))],
  ['missing firmware', corrupt((b) => delete b.device.fw)],
  ['malformed firmware', corrupt((b) => (b.device.fw = '0.3.41'))],
  ['missing raw', corrupt((b) => delete b.raw)],
  ['invalid hexadecimal', corrupt((b) => (b.raw.layers[0].hex = 'zz'))],
  ['truncated layer stream', corrupt((b) => (b.raw.layers[0].hex = b.raw.layers[0].hex.slice(0, -3)))],
  ['LED map length not a multiple of 4', corrupt((b) => (b.raw.ledMaps[1].hex += ' 00'))],
  ['missing layer', corrupt((b) => b.raw.layers.pop())],
  ['duplicate layer', corrupt((b) => (b.raw.layers[1].index = 0))],
  ['missing LED map', corrupt((b) => b.raw.ledMaps.pop())],
  ['missing config', corrupt((b) => b.raw.moduleConfigs.pop())],
  ['missing activity timeouts', corrupt((b) => (b.raw.activityTimeouts = null))],
  ['11-byte activity timeouts', corrupt((b) => (b.raw.activityTimeouts = b.raw.activityTimeouts.slice(0, -3)))],
  ['missing key', corrupt((b) => (b.raw.layers[0].hex = b.raw.layers[0].hex.slice(21)))],
  ['inconsistent layer list', corrupt((b) => (b.raw.layerList = b.raw.layerList.slice(0, 120) + '05' + b.raw.layerList.slice(122)))],
];

for (const [name, json] of CORRUPTED) {
  test(`backup rejected: ${name}`, () => {
    assert.throws(() => fromBackup(json), BackupError);
  });
}

test('a modified but valid backup can still be imported', () => {
  const edited = setKey(original, 1, 5, encodeMo(2));
  const restored = fromBackup(toBackup(edited));
  assert.deepEqual(restored.streams(), edited.streams());
});
