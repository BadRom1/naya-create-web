/**
 * @module ui/macro-probe
 *
 * Text of the read-only macro probe result (debug mode), without DOM: the
 * summary lines shown under the button and the text copied to the clipboard
 * (header, raw frames as in the frame log, summary, dropped bytes).
 *
 * Public API:
 * - `probeSummaryLines(result) → string[]`: one translated line per probe step
 *   (`result` from `Session.probeMacros`), plus the "READ MACRO DATA not sent"
 *   line when the data read was skipped.
 * - `probeCopyText(result, { fw }) → string`: full text to paste in a report.
 */

import { render, t } from '../i18n/index.js';

export function probeSummaryLines(result) {
  const lines = result.steps.map((s) => render(s.summary));
  if (!result.dataSent) lines.push(t('device.session.probe.dataSkipped'));
  return lines;
}

export function probeCopyText(result, { fw = null } = {}) {
  const lines = [t('app.probe.header', { fw: fw ?? '?' }), '', t('app.probe.frames')];
  for (const f of result.frames) lines.push(`${f.dir}  ${f.hex}`);
  lines.push('', t('app.probe.summary'), ...probeSummaryLines(result));
  if (result.drained) lines.push(t('app.probe.drained', { hex: result.drained }));
  return `${lines.join('\n')}\n`;
}
