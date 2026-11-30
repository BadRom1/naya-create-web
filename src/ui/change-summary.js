/**
 * @module ui/change-summary
 *
 * Human-readable list of changes (normal mode of the « Modifications » drawer):
 * one line per changed key, then one line per area (module, LED map, layer
 * effects; LEDs switched off are counted on their own line). Pure: computed from `compareProfiles(read, target)`.
 * No index, byte or command name.
 *
 * - `changeSummary(differences, opts) → string[]`: flat list (undo labels, tests).
 * - `changeGroups(differences, opts) → [{ key, title, count, lines }]`: the same
 *   changes grouped by area for the drawer: one group per keymap layer (keys
 *   and advanced settings), then LED colors, layer effects, one group per
 *   module name, other changes. `count`: number of differences in the group
 *   (the groups add up to `differences.length`); `lines` omit what the title
 *   already says (« Layer 1 », « Module Touch »).
 *
 * Double tap: a second-set record 0x52+k is shown as the double
 * tap of key k (« double tap: A → B »). When key k changes too only because
 * it gets or loses its 0x10 wrapper (same tap action), the double-tap line
 * covers both differences.
 */

import { SECOND_SET_FIRST, SECOND_SET_LAST, actionOf, decodeAction, isNoneAction } from '../protocol/records.js';
import { describePlace } from './layout.js';
import { plainActionLabel } from './format.js';
import { t } from '../i18n/index.js';
import { isLedOff } from '../model/led-colors.js';

const LAST_KEY = 0x49;

/** True if the LED record `index` of map `map` is switched off in `profile`. */
function ledOff(profile, map, index) {
  const rec = profile?.ledMap(map)?.records.find((r) => r.index === index);
  return Boolean(rec) && isLedOff(rec.value);
}

function keyText(profile, layer, index) {
  const rec = profile?.layer(layer)?.records.find((r) => r.index === index);
  if (!rec) return t('changes.missing');
  const d = decodeAction(actionOf(rec));
  const p = plainActionLabel(d);
  return p.hold ? t('changes.withHold', { main: p.main, hold: p.hold }) : p.main || p.full;
}

/** Double tap of key `index` (second-set record 0x52+k), or « none ». */
function doubleTapText(profile, layer, index) {
  const rec = profile?.layer(layer)?.records.find((r) => r.index === SECOND_SET_FIRST + index);
  if (!rec) return t('changes.missing');
  const action = actionOf(rec);
  if (isNoneAction(action)) return t('changes.noDoubleTap');
  const d = decodeAction(action);
  const p = plainActionLabel(d.behaviour === 'double_tap' && d.known ? d.params.inner : d);
  return p.main || p.full;
}

// Groups of the drawer, in display order (`rank`, then `sub`).
const layerGroup = (layer) => ({ key: `layer-${layer}`, rank: 0, sub: layer, title: () => t('changes.group.layer', { layer }) });
const LED_GROUP = { key: 'led', rank: 1, sub: 0, title: () => t('changes.group.led') };
const EFFECTS_GROUP = { key: 'layerEffects', rank: 2, sub: 0, title: () => t('changes.group.layerEffects') };
const moduleGroup = (name, index) => ({ key: `module-${name}`, rank: 3, sub: index, title: () => t('changes.group.module', { name }) });
const OTHER_GROUP = { key: 'other', rank: 4, sub: 0, title: () => t('changes.group.other') };

/**
 * One pass over the differences: entries `{ group, n, full(n), short(n) }`,
 * key lines first (in order), then the counted lines in order of first
 * appearance. `full`: flat-list text; `short`: text under the group title.
 */
function summaryEntries(differences, { reference, target, moduleName = (i) => `config ${i}` } = {}) {
  const keys = [];
  const counted = new Map(); // id → entry
  const count = (id, entry) => {
    if (!counted.has(id)) counted.set(id, { ...entry, n: 0 });
    counted.get(id).n++;
  };
  // Keys whose double tap (0x52+k) changes, per layer: `layer:k`.
  const doubleTaps = new Set(
    differences
      .filter((d) => d.area === 'layer' && d.record !== null && d.record >= SECOND_SET_FIRST && d.record <= SECOND_SET_LAST)
      .map((d) => `${d.index}:${d.record - SECOND_SET_FIRST}`),
  );
  const absorbed = new Set(); // wire differences counted on their double-tap line
  for (const d of differences) {
    if (d.area === 'layer' && d.record !== null && d.record <= LAST_KEY && doubleTaps.has(`${d.index}:${d.record}`)) {
      // Only the 0x10 wrapper changed (same tap): counted with the double tap.
      if (keyText(reference, d.index, d.record) === keyText(target, d.index, d.record)) {
        absorbed.add(`${d.index}:${d.record}`);
        continue;
      }
    }
    if (d.area === 'layer' && d.record !== null && d.record >= SECOND_SET_FIRST && d.record <= SECOND_SET_LAST) {
      const k = d.record - SECOND_SET_FIRST;
      const texts = { place: describePlace(k), from: doubleTapText(reference, d.index, k), to: doubleTapText(target, d.index, k) };
      const full = t('changes.doubleTap', { layer: d.index, ...texts });
      const short = t('changes.inGroup.doubleTap', texts);
      keys.push({ group: layerGroup(d.index), n: 1, absorbs: `${d.index}:${k}`, full: () => full, short: () => short });
    } else if (d.area === 'layer' && d.record !== null && d.record <= LAST_KEY) {
      const texts = { place: describePlace(d.record), from: keyText(reference, d.index, d.record), to: keyText(target, d.index, d.record) };
      const full = t('changes.key', { layer: d.index, ...texts });
      const short = t('changes.inGroup.key', texts);
      keys.push({ group: layerGroup(d.index), n: 1, full: () => full, short: () => short });
    } else if (d.area === 'layer') {
      count(`layer-${d.index}`, {
        group: layerGroup(d.index),
        full: (n) => t('changes.advanced', { layer: d.index, count: n }),
        short: (n) => t('changes.inGroup.advanced', { count: n }),
      });
    } else if (d.area === 'moduleConfig') {
      const name = moduleName(d.index);
      count(`module-${d.index}`, {
        group: moduleGroup(name, d.index),
        full: (n) => t('changes.module', { name, count: n }),
        short: (n) => t('changes.inGroup.module', { count: n }),
      });
    } else if (d.area === 'ledMap' && d.record !== null && ledOff(target, d.index, d.record)) {
      count(`led-off-${d.index}`, {
        group: LED_GROUP,
        full: (n) => t('changes.ledOff', { layer: d.index, count: n }),
        short: (n) => t('changes.inGroup.ledOff', { layer: d.index, count: n }),
      });
    } else if (d.area === 'ledMap') {
      count(`led-${d.index}`, {
        group: LED_GROUP,
        full: (n) => t('changes.led', { layer: d.index, count: n }),
        short: (n) => t('changes.inGroup.led', { layer: d.index, count: n }),
      });
    } else if (d.area === 'layerList') {
      count('layerList', { group: EFFECTS_GROUP, full: () => t('changes.layerList'), short: () => t('changes.inGroup.layerList') });
    } else {
      count(d.area, { group: OTHER_GROUP, full: () => t('changes.moduleList'), short: () => t('changes.moduleList') });
    }
  }
  for (const e of keys) if (e.absorbs && absorbed.has(e.absorbs)) e.n++;
  return [...keys, ...counted.values()];
}

/**
 * `changeSummary(differences, { reference, target, moduleName })` → `string[]`.
 * `moduleName(index)`: optional, module name of a config (« Touch »…).
 */
export function changeSummary(differences, opts = {}) {
  return summaryEntries(differences, opts).map((e) => e.full(e.n));
}

/**
 * `changeGroups(differences, { reference, target, moduleName })` →
 * `[{ key, title, count, lines }]` (see the module header). Configs sharing a
 * module name share its group, their counts added up on a single line.
 */
export function changeGroups(differences, opts = {}) {
  const groups = new Map(); // group key → { group, count, items }
  for (const e of summaryEntries(differences, opts)) {
    if (!groups.has(e.group.key)) groups.set(e.group.key, { group: e.group, count: 0, items: [] });
    const g = groups.get(e.group.key);
    g.count += e.n;
    g.group = e.group.sub < g.group.sub ? e.group : g.group;
    // Same module name: one line with the total.
    const same = e.group.rank === 3 ? g.items[0] : null;
    if (same) same.n += e.n;
    else g.items.push({ ...e });
  }
  return [...groups.values()]
    .sort((a, b) => a.group.rank - b.group.rank || a.group.sub - b.group.sub)
    .map(({ group, count, items }) => ({
      key: group.key,
      title: group.title(),
      count,
      lines: items.map((e) => e.short(e.n)),
    }));
}
