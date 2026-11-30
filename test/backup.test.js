// 9. Sauvegarde JSON : aller-retour identique, JSON corrompu refusé.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BackupError, diffToWritePlan, fromBackup, setKey, toBackup } from '../src/model/profile.js';
import { encodeMo } from '../src/protocol/records.js';
import { readEpisodes } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

const original = readEpisodes('lecture')[0].profile;
const modified = readEpisodes('retour')[0].profile;

test('aller-retour toBackup / fromBackup identique (objet et texte)', () => {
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

test('un import sert de cible à diffToWritePlan (restauration)', () => {
  const restored = fromBackup(JSON.stringify(toBackup(original)));
  const plan = diffToWritePlan(modified, restored);
  assert.equal(plan.length, 3);
});

test('seule la partie raw fait foi', () => {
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
  ['texte non JSON', '{"format": "naya-create-web-backup", '],
  ['format inconnu', corrupt((b) => (b.format = 'autre'))],
  ['version inconnue', corrupt((b) => (b.version = 2))],
  ['firmware absent', corrupt((b) => delete b.device.fw)],
  ['firmware mal formé', corrupt((b) => (b.device.fw = '0.3.41'))],
  ['raw absent', corrupt((b) => delete b.raw)],
  ['hexadécimal invalide', corrupt((b) => (b.raw.layers[0].hex = 'zz'))],
  ['flux de couche tronqué', corrupt((b) => (b.raw.layers[0].hex = b.raw.layers[0].hex.slice(0, -3)))],
  ['carte LED de longueur non multiple de 4', corrupt((b) => (b.raw.ledMaps[1].hex += ' 00'))],
  ['couche manquante', corrupt((b) => b.raw.layers.pop())],
  ['couche en double', corrupt((b) => (b.raw.layers[1].index = 0))],
  ['carte LED manquante', corrupt((b) => b.raw.ledMaps.pop())],
  ['config manquante', corrupt((b) => b.raw.moduleConfigs.pop())],
  ['délais d’activité absents', corrupt((b) => (b.raw.activityTimeouts = null))],
  ['délais d’activité de 11 octets', corrupt((b) => (b.raw.activityTimeouts = b.raw.activityTimeouts.slice(0, -3)))],
  ['touche manquante', corrupt((b) => (b.raw.layers[0].hex = b.raw.layers[0].hex.slice(21)))],
  ['liste des couches incohérente', corrupt((b) => (b.raw.layerList = b.raw.layerList.slice(0, 120) + '05' + b.raw.layerList.slice(122)))],
];

for (const [name, json] of CORRUPTED) {
  test(`sauvegarde refusée : ${name}`, () => {
    assert.throws(() => fromBackup(json), BackupError);
  });
}

test('une sauvegarde modifiée mais valide reste importable', () => {
  const edited = setKey(original, 1, 5, encodeMo(2));
  const restored = fromBackup(toBackup(edited));
  assert.deepEqual(restored.streams(), edited.streams());
});
