/**
 * @module ui/change-summary
 *
 * Human-readable list of changes (normal mode of the « Modifications » dialog):
 * one line per changed key, then one line per area (module, LED map, layer
 * effects; LEDs switched off are counted on their own line). Pure: computed from `compareProfiles(read, target)`.
 * No index, byte or command name.
 *
 * - `changeSummary(differences, opts) → string[]`: flat list (undo labels, tests).
 * - `changeGroups(differences, opts) → [{ key, title, count, lines }]`: the same
 *   changes grouped by area for the dialog: one group per keymap layer (keys
 *   and advanced settings), then LED colors, layer effects, one group per
 *   module name, other changes. `count`: number of differences in the group
 *   (the groups add up to `differences.length`); `lines` omit what the title
 *   already says (« Layer 1 », « Module Touch »).
 *
 * Double tap: a second-set record 0x52+k is shown as the double
 * tap of key k (« double tap: A → B »). When key k changes too only because
 * it gets or loses its 0x10 wrapper (same tap action), the double-tap line
 * covers both differences.
 *
 * Tap-hold (hold side of the second-set pair): its own line,
 * « tap-hold: none → Shift », next to the double-tap line when
 * both change. One second-set difference is counted once (on the first line).
 *
 * Key hold (hold or tap-hold = a key or shortcut): a plain line, e.g.
 * « K → K / hold Ctrl+Alt+K ».
 *
 * Experimental combined value (module gesture): the differences of a two-way
 * gesture whose target holds a combined value in the inverted direction, or
 * any combined value on the Tune dial (never captured there), get their own
 * line, « Vertical (2 fingers): Vertical scroll, direction inverted
 * (experimental) » / « Rotation (Dial): Vertical scroll (experimental) »,
 * instead of the module's counted line.
 *
 * Delay (per-key tapping term), compared per term field (wire wrapper,
 * hold-tap, second-set wrapper): a field « changes » when the target has a
 * term there that differs from the read one, a newly created field included.
 * One line per key with changed fields: « delay 200 → 250 ms » (from: the read
 * terms of the changed fields that existed, « 250/300 » when they differ),
 * « delay 300 ms » when every changed field is new; such a line is shown only
 * when a new field gets a term other than 200 ms (a new field at 200 ms is the
 * default). The key and
 * double-tap differences of k whose only change is the term are counted on
 * that line.
 */

import {
  BEHAVIOUR,
  SECOND_SET_FIRST,
  SECOND_SET_LAST,
  actionOf,
  decodeAction,
  doubleTapTermOf,
  holdTapTermOf,
  isNonDefaultTerm,
  isNoneAction,
} from '../protocol/records.js';
import { describePlace } from './layout.js';
import { plainActionLabel } from './format.js';
import { t } from '../i18n/index.js';
import { isLedOff } from '../model/led-colors.js';
import { combinedValueOf, gestureOfSlot } from '../model/module-settings.js';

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
  if (!p.hold) return p.main || p.full;
  return t('changes.withHold', { main: p.main, hold: p.hold });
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

/** Tap-hold of key `index` (hold side of a hold-tap inside the second-set wrapper), or « none ». */
function tapHoldText(profile, layer, index) {
  const rec = profile?.layer(layer)?.records.find((r) => r.index === SECOND_SET_FIRST + index);
  if (!rec) return t('changes.missing');
  const d = decodeAction(actionOf(rec));
  const inner = d.behaviour === 'double_tap' && d.known ? d.params.inner : null;
  const p = inner?.known && inner.type === BEHAVIOUR.HOLD_TAP ? plainActionLabel(inner) : null;
  if (!p?.hold) return t('changes.noTapHold');
  return p.hold;
}

/** Term fields of key `index`: wire wrapper, hold-tap (bare or wrapped), second-set wrapper; null when absent. */
function keyTerms(profile, layer, index) {
  const records = profile?.layer(layer)?.records ?? [];
  const wire = records.find((r) => r.index === index);
  const shadow = records.find((r) => r.index === SECOND_SET_FIRST + index);
  const w = wire ? actionOf(wire) : null;
  const sh = shadow ? actionOf(shadow) : null;
  return { wire: w ? doubleTapTermOf(w) : null, hold: w ? holdTapTermOf(w) : null, shadow: sh ? doubleTapTermOf(sh) : null };
}

/**
 * Delay change of key `index` (see the module header): `{ from, to }`
 * (`from` null when every changed field is new), or null when nothing to show.
 */
function delayChange(reference, target, layer, index) {
  const before = keyTerms(reference, layer, index);
  const after = keyTerms(target, layer, index);
  const changed = Object.keys(after).filter((f) => after[f] !== null && after[f] !== before[f]);
  if (changed.length === 0) return null;
  const distinct = (values) => [...new Set(values)].sort((a, b) => a - b).join('/');
  const old = changed.map((f) => before[f]).filter((x) => x !== null);
  // Only new fields, all at the default 200 ms: nothing to show.
  if (old.length === 0 && !changed.some((f) => isNonDefaultTerm(after[f]))) return null;
  return { from: old.length ? distinct(old) : null, to: distinct(changed.map((f) => after[f])) };
}

/**
 * Two-way gesture of module config record `index` whose target holds an
 * experimental combined value (inverted, or any value on an
 * `experimentalCombined` axis: Tune dial): `{ key, gesture, value, inverted }`
 * (texts translated on access), else null. The config's type comes from the
 * reference list (the plan's only source).
 */
function experimentalAxis(reference, target, config, index) {
  const typeByte = (reference ?? target)?.moduleConfigList?.entries.find((e) => e.index === config)?.b2;
  const found = gestureOfSlot(typeByte, index);
  if (!found || !found.gesture.combinable || found.gesture.kind !== 'axis') return null;
  const records = target?.moduleConfig?.(config)?.records ?? [];
  const actionAt = (slot) => {
    const r = records.find((x) => x.index === slot);
    return r ? actionOf(r) : null;
  };
  const v = combinedValueOf(actionAt(found.gesture.first), actionAt(found.gesture.second));
  if (!v || !(v.inverted || found.gesture.experimentalCombined)) return null;
  // Texts translated when read (the locale may change).
  return {
    key: found.gesture.key,
    inverted: v.inverted,
    get gesture() {
      return t('gesturePicker.view.gestureName', { gesture: found.gesture.label, group: found.group.label });
    },
    get value() {
      return v.label;
    },
  };
}

// Groups of the dialog, in display order (`rank`, then `sub`).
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
  // Key k of a layer difference (wire record k or second-set record 0x52+k), else null.
  const keyOf = (d) => {
    if (d.area !== 'layer' || d.record === null) return null;
    if (d.record <= LAST_KEY) return d.record;
    if (d.record >= SECOND_SET_FIRST && d.record <= SECOND_SET_LAST && d.record - SECOND_SET_FIRST <= LAST_KEY) return d.record - SECOND_SET_FIRST;
    return null;
  };
  const delayLines = new Map(); // `layer:k` → delay line (pushed with the key's first difference)
  const delayLine = (layer, k) => {
    const id = `${layer}:${k}`;
    if (delayLines.has(id)) return delayLines.get(id);
    const change = delayChange(reference, target, layer, k);
    let line = null;
    if (change) {
      const texts = { place: describePlace(k), from: change.from, to: change.to };
      const key = change.from === null ? 'delaySet' : 'delay';
      line = { group: layerGroup(layer), n: 0, full: () => t(`changes.${key}`, { layer, ...texts }), short: () => t(`changes.inGroup.${key}`, texts) };
      keys.push(line);
    }
    delayLines.set(id, line);
    return line;
  };
  for (const d of differences) {
    const k = keyOf(d);
    const delay = k === null ? null : delayLine(d.index, k);
    if (delay) {
      // Only the term changed in this record: counted on the delay line.
      const sameText =
        d.record <= LAST_KEY
          ? keyText(reference, d.index, k) === keyText(target, d.index, k)
          : doubleTapText(reference, d.index, k) === doubleTapText(target, d.index, k) && tapHoldText(reference, d.index, k) === tapHoldText(target, d.index, k);
      if (sameText) {
        delay.n++;
        continue;
      }
    }
    if (d.area === 'layer' && d.record !== null && d.record <= LAST_KEY && doubleTaps.has(`${d.index}:${d.record}`)) {
      // Only the 0x10 wrapper changed (same tap): counted with the double tap.
      if (keyText(reference, d.index, d.record) === keyText(target, d.index, d.record)) {
        absorbed.add(`${d.index}:${d.record}`);
        continue;
      }
    }
    if (d.area === 'layer' && d.record !== null && d.record >= SECOND_SET_FIRST && d.record <= SECOND_SET_LAST) {
      const k = d.record - SECOND_SET_FIRST;
      const place = describePlace(k);
      const dt = { place, from: doubleTapText(reference, d.index, k), to: doubleTapText(target, d.index, k) };
      const th = { place, from: tapHoldText(reference, d.index, k), to: tapHoldText(target, d.index, k) };
      const lines = [];
      if (dt.from !== dt.to || th.from === th.to) lines.push({ key: 'doubleTap', texts: dt });
      if (th.from !== th.to) lines.push({ key: 'tapHold', texts: th });
      // The difference is counted once, on the first line (it also takes the wrapper-only wire difference).
      lines.forEach(({ key, texts }, i) => {
        const full = t(`changes.${key}`, { layer: d.index, ...texts });
        const short = t(`changes.inGroup.${key}`, texts);
        keys.push({ group: layerGroup(d.index), n: i === 0 ? 1 : 0, absorbs: i === 0 ? `${d.index}:${k}` : null, full: () => full, short: () => short });
      });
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
    } else if (d.area === 'moduleConfig' && d.record !== null && experimentalAxis(reference, target, d.index, d.record)) {
      const name = moduleName(d.index);
      const axis = experimentalAxis(reference, target, d.index, d.record);
      const line = axis.inverted ? 'moduleInverted' : 'moduleExperimental';
      count(`module-${d.index}-experimental-${axis.key}`, {
        group: moduleGroup(name, d.index),
        full: () => t(`changes.${line}`, { name, gesture: axis.gesture, value: axis.value }),
        short: () => t(`changes.inGroup.${line}`, { gesture: axis.gesture, value: axis.value }),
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
