// "Changes" dialog, normal mode: changes grouped by area (layer, LED colors,
// layer effects, module, other), each group with its count.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom } from './helpers/fake-dom.js';
import { encodeMo, encodeNone } from '../src/protocol/records.js';
import { compareProfiles, setKey, setLayerEffect, layerListEntry } from '../src/model/profile.js';
import { applyLedColor, applyLedOff } from '../src/ui/led-editor-model.js';
import { changeGroups, changeSummary } from '../src/ui/change-summary.js';
import { planView } from '../src/ui/views.js';
import { readEpisodes } from './helpers/fixtures.js';
import { setLocale } from '../src/i18n/index.js';

installFakeDom();

const original = readEpisodes('lecture')[0].profile;
const moduleName = (i) => (i === 3 ? 'Tune' : 'Touch');

/** Target with changes in every area: keys on layers 1 and 0, LEDs, effect. */
function editedTarget() {
  let t = setKey(original, 1, 0x44, encodeMo(2));
  t = setKey(t, 0, 0x05, encodeNone());
  t = setKey(t, 0, 0x06, encodeNone());
  t = applyLedColor(original, t, 0, [0, 1, 2], '#00ff00');
  t = applyLedOff(original, t, 1, [3]);
  const effect = layerListEntry(t, 0).effect;
  return setLayerEffect(t, 0, effect === 1 ? 2 : 1);
}

// Module settings and the module list: synthetic differences (the grouping does not read them).
const MODULE_DIFFS = [
  { area: 'moduleConfig', index: 3, record: 0 },
  { area: 'moduleConfig', index: 1, record: 0 },
  { area: 'moduleConfig', index: 2, record: 4 },
  { area: 'moduleConfig', index: 1, record: 1 },
  { area: 'moduleConfigList', index: null, record: null },
];

test('change groups: one group per area, in display order, counts adding up to the differences', () => {
  setLocale('en');
  const target = editedTarget();
  const diffs = [...compareProfiles(original, target), ...MODULE_DIFFS];
  const groups = changeGroups(diffs, { reference: original, target, moduleName });
  assert.deepEqual(
    groups.map((g) => [g.key, g.title, g.count]),
    [
      ['layer-0', 'Layer 0', 2],
      ['layer-1', 'Layer 1', 1],
      ['led', 'LED colors', 4],
      ['layerEffects', 'Layer lighting effects', 1],
      ['module-Touch', 'Module Touch', 3],
      ['module-Tune', 'Module Tune', 1],
      ['other', 'Other changes', 1],
    ],
  );
  assert.equal(
    groups.reduce((n, g) => n + g.count, 0),
    diffs.length,
  );
  const lines = Object.fromEntries(groups.map((g) => [g.key, g.lines]));
  // Under a « Layer n » title, a key line no longer repeats the layer.
  assert.equal(lines['layer-0'][0], 'left half, row 1, column 6 from the edge: 4 → No action');
  assert.equal(lines['layer-0'].length, 2);
  assert.match(lines['layer-1'][0], /^right thumb, inner: .* → Layer 2$/);
  assert.deepEqual(lines.led, ['Layer 0: 3 LEDs', 'Layer 1: 1 LED switched off']);
  assert.deepEqual(lines.layerEffects, ['Effect changed on at least one layer']);
  // Two configs with the same module name: one group, one line with the total.
  assert.deepEqual(lines['module-Touch'], ['3 settings or gestures']);
  assert.deepEqual(lines['module-Tune'], ['1 setting or gesture']);
  assert.deepEqual(lines.other, ['Module list']);
  assert.deepEqual(changeGroups([], { reference: original, target: original }), []);
});

test('change groups: the flat list (undo labels) is unchanged', () => {
  setLocale('en');
  const target = editedTarget();
  const flat = changeSummary(compareProfiles(original, target), { reference: original, target, moduleName });
  // Key lines first (layer order), then one line per area, layer prefix kept.
  assert.equal(flat[0], 'Layer 0, left half, row 1, column 6 from the edge: 4 → No action');
  assert.match(flat[2], /^Layer 1, right thumb, inner: .* → Layer 2$/);
  assert.deepEqual(flat.slice(3), ['Layer lighting effects', 'Colors, layer 0: 3 LEDs', 'Colors, layer 1: 1 LED switched off']);
});

test('change groups: French titles, counts and lines', () => {
  setLocale('fr');
  try {
    const target = editedTarget();
    const groups = changeGroups([...compareProfiles(original, target), ...MODULE_DIFFS], { reference: original, target, moduleName });
    assert.deepEqual(groups.map((g) => g.title), ['Couche 0', 'Couche 1', 'Couleurs des LED', 'Effet lumineux des couches', 'Module Touch', 'Module Tune', 'Autres modifications']);
    assert.equal(groups[0].lines[0], 'moitié gauche, rangée 1, colonne 6 depuis le bord : 4 → Aucune action');
    assert.deepEqual(groups[2].lines, ['Couche 0 : 3 LED', 'Couche 1 : 1 LED éteinte']);
  } finally {
    setLocale('en');
  }
});

test('changes dialog (normal mode): a heading with its count per group, then its lines; debug mode unchanged', () => {
  setLocale('en');
  const target = editedTarget();
  const groups = changeGroups(compareProfiles(original, target), { reference: original, target });
  const el = planView({ dirty: true, plan: [], frames: [], errors: [], groups, debug: false });
  const sections = el.querySelectorAll('section.change-group');
  assert.equal(sections.length, groups.length);
  const heading = (section) => section.children[0];
  assert.equal(heading(sections[0]).tagName, 'h3');
  assert.equal(heading(sections[0]).textContent, 'Layer 0 2 changes');
  assert.equal(heading(sections[1]).querySelector('span.change-count').textContent, '1 change');
  assert.equal(sections[0].querySelectorAll('li').length, 2);
  // Debug mode: the commands, never the groups.
  const plan = [{ description: 'WRITE x' }];
  const dbg = planView({ dirty: true, plan, frames: ['00'], errors: [], groups, debug: true });
  assert.equal(dbg.querySelectorAll('section.change-group').length, 0);
  assert.equal(dbg.querySelectorAll('ol.plan').length, 1);
  assert.equal(dbg.querySelectorAll('ol.plan')[0].children.length, 1);
});
