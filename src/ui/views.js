/**
 * @module ui/views
 *
 * Rendering of the read-only views (device, keymap tables, modules, LED,
 * flash plan and reports). Stateless functions: they receive what to display
 * and return DOM elements.
 *
 * `debug` (true by default): full technical rendering (indices, bytes,
 * frames, command names). False: normal mode, jargon-free.
 */

import { toHex } from '../protocol/bytes.js';
import { actionOf, decodeAction, SECOND_SET_FIRST } from '../protocol/records.js';
import { h } from './dom.js';
import { isGestureSlot, isSettingSlot } from '../model/module-settings.js';
import {
  CATEGORY_NAMES,
  actionCategory,
  activityTimeoutsMs,
  deviceHealth,
  formatListName,
  formatMs,
  hexIndex,
  ledGroups,
  moduleRecordName,
  moduleSlotName,
  moduleSlotValue,
  moduleTypeName,
  plainActionLabel,
} from './format.js';
import { describePlace } from './layout.js';
import { errorMessage, t } from '../i18n/index.js';

// Failure reason: translated error, deferred message or text.
const reasonText = (e) => (e instanceof Error ? errorMessage(e) : e);

const hyp = (text = t('views.hypothesis')) => h('span', { class: 'hyp' }, `(${text})`);

function list(items, cls) {
  return h('ul', { class: cls }, items.map((t) => h('li', {}, t)));
}

function table(headers, rows, caption) {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      caption ? h('caption', { class: 'hint' }, caption) : null,
      h('thead', {}, h('tr', {}, headers.map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, rows),
    ),
  );
}

// ---------------------------------------------------------------------------
// Device
// ---------------------------------------------------------------------------

export function deviceInfoView({ session, mode, disconnected }) {
  const info = session.usbInfo;
  const usb = info ? `${info.usbVendorId?.toString(16).padStart(4, '0')}:${info.usbProductId?.toString(16).padStart(4, '0')}` : '—';
  const problems = session.readProblems;
  const blockers = session.writeBlockers();
  const timeouts = activityTimeoutsMs(session.activityTimeouts);
  const s = session.stats;
  const readState = !session.profile
    ? h('span', { class: 'badge bad' }, t('views.badge.notRead'))
    : problems.length
      ? h('span', {}, h('span', { class: 'badge bad' }, t('views.badge.unfit')), list(problems))
      : h('span', { class: 'badge ok' }, t('views.badge.clean'));
  const writeState = blockers.length
    ? h('span', {}, h('span', { class: 'badge warn' }, t('views.badge.readOnly')), list(blockers))
    : h('span', { class: 'badge ok' }, t('views.badge.writable'));
  return h(
    'div',
    {},
    disconnected ? h('p', { class: 'error' }, t('views.device.disconnected')) : null,
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, t('views.device.mode')),
      h('dd', {}, t(mode === 'demo' ? 'views.device.modeDemo' : 'views.device.modeReal')),
      h('dt', {}, 'USB (VID:PID)'),
      h('dd', { class: 'mono' }, usb),
      h('dt', {}, 'Firmware'),
      h('dd', {}, session.fw ?? t('views.device.unknown')),
      h('dt', {}, t('views.device.read')),
      h('dd', {}, readState),
      h('dt', {}, t('views.device.write')),
      h('dd', {}, writeState),
      h('dt', {}, t('views.device.timeouts')),
      h(
        'dd',
        {},
        timeouts ? `${timeouts.map(formatMs).join(' / ')} ` : `${t('views.device.timeoutsNotRead')} `,
        timeouts ? hyp(t('views.device.timeoutsHypothesis')) : null,
      ),
      h('dt', {}, t('views.device.transmission')),
      h(
        'dd',
        {},
        t('views.device.stats', {
          received: s.framesReceived,
          discarded: s.bytesDiscarded,
          invalid: s.invalidFrames,
          unexpected: s.unexpectedFrames,
          keyscan: s.keyscanEvents,
        }),
      ),
    ),
    mode === 'demo'
      ? h('p', { class: 'hint' }, t('views.device.demoHint'))
      : null,
  );
}

/**
 * Compact device summary for the top bar: mode, firmware, and the same read
 * and write badges as `deviceInfoView` (without the reason lists, which stay
 * in the device details).
 */
export function deviceSummaryView({ session, mode, disconnected }) {
  const readBadge = !session.profile
    ? h('span', { class: 'badge bad' }, t('views.badge.notRead'))
    : session.readProblems.length
      ? h('span', { class: 'badge bad' }, t('views.badge.unfit'))
      : h('span', { class: 'badge ok' }, t('views.badge.clean'));
  const writeBadge = session.writeBlockers().length
    ? h('span', { class: 'badge warn' }, t('views.badge.readOnly'))
    : h('span', { class: 'badge ok' }, t('views.badge.writable'));
  return [
    disconnected ? h('span', { class: 'badge bad' }, t('views.badge.disconnected')) : null,
    h('span', { class: 'device-fact' }, t(mode === 'demo' ? 'views.summary.demo' : 'views.summary.real')),
    h('span', { class: 'device-fact' }, t('views.summary.firmware', { fw: session.fw ?? t('views.device.unknown') })),
    readBadge,
    writeBadge,
  ];
}

/**
 * Normal-mode summary for the top bar: the device name ("Create Left
 * connected", or "Demo") and a single badge ("ready", "read-only" or
 * "problem"). When the badge is not "ready", the reasons are shown in plain
 * text next to it (reachable by keyboard and touch); otherwise a
 * screen-reader-only text.
 */
export function deviceBriefView({ session, mode, disconnected }) {
  const health = deviceHealth({ session, disconnected });
  const name = t(mode === 'demo' ? 'views.brief.demo' : disconnected ? 'views.brief.disconnected' : 'views.brief.connected');
  const why = health.reasons.length ? health.reasons.join(t('views.brief.separator')) : t('views.brief.allGood');
  return [
    h('span', { class: 'device-label' }, name),
    h('span', { class: `badge ${health.tone}`, title: why }, health.label),
    health.tone === 'ok' ? h('span', { class: 'visually-hidden' }, ` (${why})`) : h('span', { class: 'device-reasons' }, why),
  ];
}

// ---------------------------------------------------------------------------
// Keymap: module slots, second set
// ---------------------------------------------------------------------------

export function keymapExtraView({ layerRecords, changed }) {
  const slots = layerRecords.filter((r) => r.kind === 'module-slot');
  const second = layerRecords.filter((r) => r.kind === 'second');
  const other = layerRecords.filter((r) => r.kind === 'other');
  const row = (r, cells) => h('tr', { class: changed.has(r.index) ? 'modified' : null }, cells);
  return h(
    'div',
    {},
    h('h3', {}, t('views.extra.slotsTitle')),
    slots.length
      ? table(
          [t('views.extra.index'), t('views.extra.slot'), t('views.extra.value'), t('views.extra.bytes')],
          slots.map((r) =>
            row(r, [
              h('td', { class: 'mono' }, hexIndex(r.index)),
              h('td', {}, moduleSlotName(r.index)),
              h('td', {}, moduleSlotValue(r.value)),
              h('td', { class: 'mono' }, toHex(r.raw)),
            ]),
          ),
          t('views.extra.slotsCaption'),
        )
      : h('p', { class: 'hint' }, t('views.extra.noSlots')),
    second.length
      ? [
          h('h3', {}, t('views.extra.secondTitle')),
          table(
            [t('views.extra.index'), t('views.extra.key'), t('views.extra.action'), t('views.extra.bytes')],
            second.map((r) =>
              row(r, [
                h('td', { class: 'mono' }, hexIndex(r.index)),
                h('td', { class: 'mono' }, hexIndex(r.index - SECOND_SET_FIRST)),
                h('td', {}, decodeAction(actionOf(r)).label),
                h('td', { class: 'mono' }, toHex(r.raw)),
              ]),
            ),
          ),
        ]
      : null,
    other.length
      ? [
          h('h3', {}, t('views.extra.otherTitle')),
          table(
            [t('views.extra.index'), t('views.extra.action'), t('views.extra.bytes')],
            other.map((r) =>
              row(r, [h('td', { class: 'mono' }, hexIndex(r.index)), h('td', {}, decodeAction(actionOf(r)).label), h('td', { class: 'mono' }, toHex(r.raw))]),
            ),
          ),
        ]
      : null,
  );
}

/**
 * Facts of a key (Keymap) or of a module gesture half: title, action, value
 * read from the keyboard. Optional, for a gesture: `title` (replaces the key
 * title), `badge` (element after the title), `icon` (element before the
 * action text), `refIcon` (the same, before the value read) and `extra` (`[[term, value], …]` rows after the action).
 */
export function keyFactsView({ layer, record, refRecord, debug = true, title = null, badge = null, icon = null, refIcon = null, extra = [] }) {
  const d = decodeAction(actionOf(record));
  const modifiedRef = refRecord && toHex(refRecord.raw) !== toHex(record.raw);
  const extraRows = extra.map(([term, value]) => [h('dt', {}, term), h('dd', {}, value)]);
  if (!debug) {
    return h(
      'div',
      {},
      h('h3', {}, title ?? t('views.facts.titlePlain', { layer, place: describePlace(record.index) }), badge ? [' ', badge] : null),
      h(
        'dl',
        { class: 'facts' },
        h('dt', {}, t('views.facts.action')),
        h('dd', { class: icon ? 'facts-action' : null }, icon, plainActionLabel(d).full),
        extraRows,
        modifiedRef ? [h('dt', {}, t('views.facts.readFromKeyboard')), h('dd', { class: refIcon ? 'facts-action' : null }, refIcon, plainActionLabel(decodeAction(actionOf(refRecord))).full)] : null,
      ),
    );
  }
  const cat = actionCategory(d);
  return h(
    'div',
    {},
    h('h3', {}, title ?? t('views.facts.title', { layer, key: hexIndex(record.index), id: record.index }), badge ? [' ', badge] : null),
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, t('views.facts.action')),
      h('dd', { class: icon ? 'facts-action' : null }, icon, d.label),
      extraRows,
      h('dt', {}, t('views.facts.category')),
      h('dd', {}, CATEGORY_NAMES[cat] ?? cat),
      h('dt', {}, t('views.facts.bytes')),
      h('dd', { class: 'mono' }, toHex(record.raw)),
      modifiedRef ? [h('dt', {}, t('views.facts.readFromKeyboard')), h('dd', { class: 'mono' }, `${toHex(refRecord.raw)} · ${decodeAction(actionOf(refRecord)).label}`)] : null,
    ),
  );
}

// ---------------------------------------------------------------------------
// Modules
// ---------------------------------------------------------------------------

export function modulesView({ profile, changed }) {
  const entries = profile.moduleConfigList.entries;
  return h(
    'div',
    {},
    h(
      'p',
      { class: 'hint' },
      t('views.modules.hint'),
    ),
    profile.moduleConfigs.map(({ index, records }) => {
      const entry = entries.find((e) => e.index === index);
      const typeByte = entry?.b2;
      const set = changed.get(index) ?? new Set();
      return h(
        'section',
        { 'aria-label': t('views.modules.section', { index }) },
        h('h4', {}, t('views.modules.title', { index, type: entry ? moduleTypeName(typeByte) : t('views.modules.notListed') })),
        entry
          ? h(
              'p',
              { class: 'hint mono' },
              t('views.modules.entry', { bytes: toHex(entry.raw.subarray(0, 4)), name: formatListName(entry.name) }),
            )
          : null,
        table(
          [t('views.modules.index'), t('views.modules.name'), t('views.modules.kind'), t('views.modules.value'), t('views.modules.bytes')],
          records.map((r) =>
            h(
              'tr',
              { class: set.has(r.index) ? 'modified' : null },
              h('td', { class: 'mono' }, hexIndex(r.index)),
              h('td', {}, moduleRecordName(typeByte, r.index) ?? '—'),
              h(
                'td',
                {},
                t(
                  isSettingSlot(typeByte, r.index)
                    ? 'views.modules.setting'
                    : isGestureSlot(typeByte, r.index)
                      ? 'views.modules.gesture'
                      : r.kind === 'setting'
                        ? 'views.modules.setting'
                        : 'views.modules.binding',
                ),
              ),
              h('td', {}, r.kind === 'setting' ? String(r.value) : decodeAction(actionOf(r)).behaviour === 'empty' ? t('views.modules.empty') : decodeAction(actionOf(r)).label),
              h('td', { class: 'mono' }, toHex(r.raw)),
            ),
          ),
        ),
      );
    }),
  );
}

// ---------------------------------------------------------------------------
// LED
// ---------------------------------------------------------------------------

export function ledView({ profile, changed }) {
  return h(
    'div',
    {},
    h(
      'p',
      { class: 'hint' },
      t('views.led.hint'),
    ),
    profile.ledMaps.map(({ index, records }) => {
      const set = changed.get(index) ?? new Set();
      return h(
        'section',
        { 'aria-label': t('views.led.section', { index }) },
        h('h3', {}, t('views.led.title', { index, count: records.length })),
        table(
          [t('views.led.bytes'), t('views.led.color'), t('views.led.saturation'), t('views.led.count'), t('views.led.leds')],
          ledGroups(records).map((g) =>
            h(
              'tr',
              { class: g.indices.some((i) => set.has(i)) ? 'modified' : null },
              h('td', { class: 'mono' }, g.value),
              h(
                'td',
                {},
                g.off
                  ? [h('span', { class: 'swatch off', 'aria-hidden': 'true' }), t('views.led.off')]
                  : [h('span', { class: 'swatch', style: { background: g.hex }, 'aria-hidden': 'true' }), `${g.hex} (${g.hue}°)`],
              ),
              h('td', {}, t('views.led.percent', { value: g.saturation })),
              h('td', {}, String(g.count)),
              h('td', { class: 'mono' }, g.ranges),
            ),
          ),
        ),
      );
    }),
  );
}

// ---------------------------------------------------------------------------
// Plan and reports
// ---------------------------------------------------------------------------

export function differenceText(d) {
  const where = [d.area, d.index !== null ? `${d.index}` : null, d.record !== null ? t('views.difference.record', { record: hexIndex(d.record) }) : null]
    .filter(Boolean)
    .join(' ');
  const missing = t('views.difference.missing');
  return t('views.difference.text', { where, expected: d.expected ?? missing, actual: d.actual ?? missing });
}

/**
 * Readable changes, shown in normal mode instead of the commands and their
 * frames: `groups` (`changeGroups`: a heading with its count per area, then
 * its lines) or, without groups, the flat `summary` lines (`changeSummary`).
 */
export function planView({ dirty, plan, frames, errors, summary = [], groups = null, debug = true }) {
  if (!dirty) return h('p', { class: 'hint' }, t('views.plan.clean'));
  return h(
    'div',
    {},
    errors.length
      ? h('div', { class: 'error', role: 'alert' }, h('strong', {}, t('views.plan.rejected')), list(errors))
      : !debug
        ? groups
          ? changeGroupsView(groups)
          : list(summary, 'plan')
        : h(
          'ol',
          { class: 'plan' },
          plan.map((c, i) => h('li', {}, c.description, h('code', { class: 'frame' }, frames[i]))),
        ),
  );
}

/** Grouped changes: one section per area, heading with its count, then its lines. */
export function changeGroupsView(groups) {
  return h(
    'div',
    { class: 'change-groups' },
    groups.map((g) =>
      h(
        'section',
        { class: 'change-group', dataset: { group: g.key } },
        h('h3', {}, g.title, ' ', h('span', { class: 'change-count' }, t('changes.group.count', { count: g.count }))),
        h('ul', { class: 'plan' }, g.lines.map((line) => h('li', {}, line))),
      ),
    ),
  );
}

export function simulationView(sim, debug = true) {
  const follow = sim.followUp ?? null;
  const total = sim.frames.length + (follow?.frame ? 1 : 0);
  if (!debug) {
    return h(
      'div',
      { class: 'report ok' },
      h('h3', {}, t('views.simulation.titlePlain')),
      h('p', { class: 'hint' }, t('views.simulation.hintPlain')),
    );
  }
  return h(
    'div',
    { class: 'report ok' },
    h('h3', {}, t('views.simulation.title', { count: total })),
    h(
      'ol',
      { class: 'plan' },
      sim.frames.map((f) => h('li', {}, h('code', { class: 'frame' }, f))),
      follow ? h('li', {}, follow.description, follow.frame ? h('code', { class: 'frame' }, follow.frame) : null) : null,
    ),
    h('p', { class: 'hint' }, t('views.simulation.hint')),
  );
}

export function flashReportView(report, debug = true) {
  const ok = report.ok;
  const parts = [];
  if (ok) {
    parts.push(
      h(
        'p',
        {},
        !report.written.length
          ? t('views.flash.nothing')
          : debug
            ? t('views.flash.doneDebug', { count: report.written.length })
            : t('views.flash.done'),
      ),
    );
  }
  if (report.written.length && debug) {
    parts.push(
      h('h4', {}, t('views.flash.writes')),
      h(
        'ol',
        { class: 'plan' },
        report.written.map((w) =>
          h('li', {}, w.description, h('code', { class: 'frame' }, `H>K ${w.frame}`), h('code', { class: 'frame' }, `K>H ${w.ack ?? t('views.flash.noAck')}`)),
        ),
      ),
    );
  }
  if (report.failure) {
    parts.push(
      h(
        'p',
        { class: 'error' },
        debug
          ? t('views.flash.failureDebug', { n: report.failure.command + 1, description: report.failure.description, reason: reasonText(report.failure.reason) })
          : t('views.flash.failure', { n: report.failure.command + 1, reason: reasonText(report.failure.reason) }),
      ),
    );
  }
  if (report.readback) {
    parts.push(h('h4', {}, t('views.flash.readbackTitle')));
    if (report.readback.error) parts.push(h('p', { class: 'error' }, t('views.flash.readbackError', { error: reasonText(report.readback.error) })));
    else if (!report.readback.differences.length) {
      parts.push(
        h(
          'p',
          {},
          debug
            ? t('views.flash.readbackMatchDebug')
            : t('views.flash.readbackMatch'),
        ),
      );
    }
    else parts.push(h('p', {}, t('views.flash.readbackDiff')), debug ? list(report.readback.differences.map(differenceText), 'mono') : h('p', { class: 'hint' }, t('views.flash.diffCount', { count: report.readback.differences.length })));
  }
  if (report.verification) {
    const v = report.verification;
    parts.push(h('h4', {}, t('views.flash.verification')));
    if (v.error) {
      parts.push(
        h(
          'p',
          { class: 'error' },
          debug
            ? t('views.flash.verifyErrorDebug', { error: reasonText(v.error) })
            : t('views.flash.verifyError', { error: reasonText(v.error) }),
        ),
      );
    } else if (v.identical && !v.problems.length) parts.push(h('p', {}, t('views.flash.identical')));
    else {
      if (v.differences?.length) {
        parts.push(
          h('p', { class: 'error' }, t('views.flash.mismatch')),
          debug ? list(v.differences.map(differenceText), 'mono') : h('p', { class: 'hint' }, t('views.flash.diffCount', { count: v.differences.length })),
        );
      }
      if (v.problems.length) parts.push(h('p', { class: 'error' }, t('views.flash.problems')), list(v.problems));
    }
  }
  if (report.activityTimeouts && (debug || !report.activityTimeouts.unchanged)) {
    const a = report.activityTimeouts;
    parts.push(
      h(
        'p',
        { class: a.unchanged ? 'hint' : 'error' },
        a.error
          ? t('views.flash.timeoutsError', { label: debug ? 'SET/GET ACTIVITY TIMEOUTS' : t('views.flash.sleepTimeouts'), error: reasonText(a.error) })
          : debug
            ? t('views.flash.timeoutsReadBack', { value: a.readBack, state: t(a.unchanged ? 'views.flash.unchanged' : 'views.flash.different') })
            : t('views.flash.sleepDifferent'),
      ),
    );
  }
  return h(
    'div',
    { class: `report ${ok ? 'ok' : 'bad'}` },
    h('h3', {}, t(ok ? 'views.flash.success' : 'views.flash.interrupted')),
    parts,
  );
}

