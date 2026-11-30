// Modules screen icons (icons.js): drawn for the project, except the declared Material Icons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { installFakeDom } from './helpers/fake-dom.js';
import { ICON_IDS, REVERT_SHAPES, icon, iconSpec } from '../src/ui/icons.js';
import { ACTION_ICON_SHAPES } from '../src/ui/action-icons.js';
import { gestureIllustrationSpec } from '../src/ui/gesture-illustration.js';
import { MODULE_TYPE, gestureGroups } from '../src/model/module-settings.js';

installFakeDom();

const source = readFileSync(new URL('../src/ui/icons.js', import.meta.url), 'utf8');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const REDRAWN = ['touch', 'track', 'tune', 'reset'];
const MATERIAL = ['speed', 'trending_up', 'trending_flat', 'rotate_right', 'fitness_center', 'vibration'];

/**
 * Normalised form of a path: its sequence of numbers, rounded to one decimal,
 * joined by commas. Spaces, commas, command letters and rounding no longer
 * matter, so a reformatted copy of a path has the same fingerprint.
 */
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi;
const pathNumbers = (d) => (d.match(NUMBER) ?? []).map((n) => String(Math.round(Number(n) * 10) / 10 || 0));
const fingerprint = (d) => sha256(pathNumbers(d).join(','));

/**
 * Fingerprints (`fingerprint`) of the `d` strings of the icons that were
 * taken from NayaFlow (© Naya, no licence) until commit 75ac27f: touch, track
 * (2 paths), tune, reset; 38 to 142 numbers each. Only the fingerprints are
 * kept, never the paths themselves.
 */
const OLD_NAYAFLOW_PATH_HASHES = new Set([
  'c994478c212da8363e60f0abc39769ef37a7a2fe482e25e10b486e0bfa9e821d',
  '6c2068e2b31077ca160634a88e089c593405cdb0a5fd31e59347cd4c50f1f991',
  '2fc642ac3171c00007c58b88e27b44b396b37bb31bbb10d543dbc0ed4dbd398f',
  'c1c16af0c10a513d0bc277c2a6b03bc12a8e6c9458980397078eb4114b346879',
  '1f91d0b78ee310fc58dc226b909f0822ea02dca2faa4b0c9a98a5cbd5ce3d910',
]);

/** String literals of a source: single quotes, double quotes and templates. */
const stringLiterals = (src) => [...src.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);

test('icon ids: the four redrawn icons and the six Material Icons, nothing else', () => {
  assert.deepEqual([...ICON_IDS].sort(), [...REDRAWN, ...MATERIAL].sort());
});

test('every icon is a decorative 24×24 SVG in currentColor, with a data-icon', () => {
  for (const id of ICON_IDS) {
    const el = icon(id);
    assert.ok(el, id);
    assert.equal(el.tagName, 'svg', id);
    assert.equal(el.getAttribute('aria-hidden'), 'true', id);
    assert.equal(el.getAttribute('role'), null, id);
    assert.equal(el.getAttribute('focusable'), 'false', id);
    assert.equal(el.getAttribute('viewBox'), '0 0 24 24', id);
    assert.equal(el.getAttribute('data-icon'), id, id);
    assert.ok(el.children.length > 0, id);
    for (const node of [el, ...el.children]) {
      for (const k of ['fill', 'stroke']) {
        const v = node.getAttribute(k);
        if (v !== null) assert.ok(['none', 'currentColor'].includes(v), `${id}: ${k}=${v}`);
      }
    }
  }
});

test('the redrawn icons use the project stroke style (1.75 currentColor, round caps)', () => {
  for (const id of REDRAWN) {
    const { attrs } = iconSpec(id);
    assert.equal(attrs.fill, 'none', id);
    assert.equal(attrs.stroke, 'currentColor', id);
    assert.equal(attrs['stroke-width'], '1.75', id);
    assert.equal(attrs['stroke-linecap'], 'round', id);
    assert.equal(attrs['stroke-linejoin'], 'round', id);
  }
  for (const id of MATERIAL) assert.ok(iconSpec(id).shapes.every(([, a]) => a.fill === 'currentColor'), id);
});

test('a label makes the icon a named image; the class is kept (size variant)', () => {
  const el = icon('touch', { label: 'Touch', className: 'icon icon-lg' });
  assert.equal(el.getAttribute('role'), 'img');
  assert.equal(el.getAttribute('aria-label'), 'Touch');
  assert.equal(el.getAttribute('aria-hidden'), null);
  assert.equal(el.getAttribute('class'), 'icon icon-lg');
  assert.equal(icon('unknown'), null);
  assert.equal(iconSpec('toString'), null);
});

test('reset reuses the revert action icon (same meaning) instead of duplicating it', () => {
  assert.equal(iconSpec('reset').shapes, REVERT_SHAPES);
  assert.equal(ACTION_ICON_SHAPES.revert, REVERT_SHAPES);
});

test('guard: no path of icons.js matches a path taken from NayaFlow before 75ac27f', () => {
  const rendered = ICON_IDS.flatMap((id) => iconSpec(id).shapes.map(([, a]) => a.d).filter(Boolean));
  const literals = stringLiterals(source);
  const actions = Object.values(ACTION_ICON_SHAPES).flatMap((shapes) => shapes.map(([, a]) => a.d).filter(Boolean));
  // Gesture illustrations (Modules tab), every module and every sub-tab, and their source literals.
  const illustrations = [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE].flatMap((typeByte) =>
    gestureGroups(typeByte).flatMap((group) => {
      const spec = gestureIllustrationSpec({ typeByte, group: { key: group.key, gestures: group.gestures.map((g) => ({ ...g, halves: g.halves.map((x) => ({ ...x, modified: false })) })) } });
      return [...spec.base, ...spec.zones.flatMap((z) => z.shapes)].map(([, a]) => a.d).filter(Boolean);
    }),
  );
  assert.ok(illustrations.length > 50);
  const illustrationLiterals = stringLiterals(readFileSync(new URL('../src/ui/gesture-illustration.js', import.meta.url), 'utf8'));
  for (const d of [...rendered, ...literals, ...actions, ...illustrations, ...illustrationLiterals]) {
    assert.ok(!OLD_NAYAFLOW_PATH_HASHES.has(fingerprint(d)), `path still taken from NayaFlow: ${d.slice(0, 24)}…`);
  }
  assert.doesNotMatch(source, /taken from NayaFlow/);
});

test('guard: the fingerprint ignores formatting and rounding, and sees every kind of string', () => {
  const d = 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3';
  for (const copy of ['M 4.5,12 A 7.5,7.5 0 1,0 2.2,-5.3', 'M4.50 12.00a7.52 7.48 0 1 0 2.21-5.29', 'm4.5 12 a7.5 7.5 0 1 0 2.2 -5.3']) {
    assert.equal(fingerprint(copy), fingerprint(d), copy);
  }
  assert.notEqual(fingerprint('M4.5 12a7.5 7.5 0 1 0 2.3-5.3'), fingerprint(d));
  assert.deepEqual(stringLiterals(`a('x 1') + b("y 2") + c(\`z 3\`)`), ['x 1', 'y 2', 'z 3']);
});
