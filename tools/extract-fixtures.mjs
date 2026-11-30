#!/usr/bin/env node
/**
 * Extracts the test fixtures from the NayaFlow strace captures.
 *
 * Reads a `strace -f -tt -xx -s 65536` capture line by line (streaming: the
 * captures are 28 to 455 MB), reassembles the frames of each file descriptor
 * and each direction (like `scripts/decode-capture.py` in the analysis repo:
 * `<unfinished …>` / `<… resumed>` calls paired by pid, stream reset on each
 * `close`, start timestamp for a write and resume timestamp for a read), then
 * writes to `test/fixtures/<name>.json` the chronological sequence
 * `{dir: "H>K"|"K>H", hex}` of the complete, valid frames of the Left
 * (H>K: DST = 0x50; K>H: SRC = 0x50), limited to the REMAP (0x30) and
 * SYSTEM (0xFE) categories. The Left's descriptor changes from one session to
 * the next: it is recognised by the frame addresses, never by its number.
 *
 * Anonymisation: in READ LAYER LIST and READ MODULE CONFIG LIST responses,
 * each 16-byte name (NayaFlow UUID) is replaced by the fake UUID
 * 00000000-0000-4000-8000-00000000000N (N = 1, 2, 3 for layers 0, 1, 2;
 * 4, 5, 6 for configs 1, 2, 3), and CHK is recomputed. The BLE, MODULES,
 * SPIFLASH… categories are dropped: no BLE address or serial number leaves the
 * capture. A final check aborts the extraction if an original UUID, an
 * unexpected category or an unexpected address remains.
 *
 * Captures `modules` (strace-modules.txt, 26/11/2026: settings of the Touch,
 * Track and Tune modules changed in NayaFlow), `gestes` (strace-gestes.txt,
 * same day: module gestures changed), `gestes2` (strace-gestes2.txt, same day,
 * 14:22-14:28: combined values chosen in NayaFlow) and `led` (strace-led.txt,
 * same day, 15:13: LED combined values): only module config frames are kept,
 * in both directions: READ MODULE CONFIG LIST (0x1009), READ MODULE CONFIG
 * DATA (0x100B), WRITE MODULE CONFIG DATA (0x100C) and their responses.
 * Capture `couleurs` (strace-couleurs.txt, same day, 18:19: colours of 3 LEDs
 * of map 2 changed in NayaFlow, which also rewrote configs 2 and 3 from its
 * database): same frames, plus READ LED MAP DATA (0x100D) and WRITE LED MAP
 * DATA (0x100E) and their responses. Capture `effets` (strace-effets.txt,
 * 30/11/2026, 09:27-09:31: LED effect of layer 2 set to Breathe, Spectrum,
 * Swirl then Solid in NayaFlow): only layer list frames are kept, READ LAYER
 * LIST (0x1001) and WRITE LAYER LIST (0x1002) and their responses; the UUIDs
 * of the writes are replaced like those of the reads. Frames are split by the
 * frame parser, hence by the announced length (LEN), never by capture line.
 *
 * Rerun (from any directory):
 *
 *   node /path/to/naya-create-web/tools/extract-fixtures.mjs \
 *     "/path/to/captures" [lecture ecriture retour modules gestes gestes2 led couleurs effets]
 *
 * Without a name, every capture is processed: the directory must contain
 * strace-lecture.txt, strace-ecriture.txt, strace-retour.txt,
 * strace-modules.txt, strace-gestes.txt, strace-gestes2.txt, strace-led.txt,
 * strace-couleurs.txt and strace-effets.txt. The generated JSON files (a few
 * dozen KB) are the only files derived from the captures that go into the repo.
 */

import { createReadStream } from 'node:fs';
import { writeFile, mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { FrameParser, encodeFrame, decodeFrame } from '../src/protocol/frame.js';
import { toHex } from '../src/protocol/bytes.js';

const MODULE_CONFIG_CMDS = new Set([0x1009, 0x100b, 0x100c]);
const isModuleConfigFrame = (frame) => frame.type === 0x30 && MODULE_CONFIG_CMDS.has(frame.cmd);

const COLOR_CMDS = new Set([0x1009, 0x100b, 0x100c, 0x100d, 0x100e]);
const isColorFrame = (frame) => frame.type === 0x30 && COLOR_CMDS.has(frame.cmd);

const LAYER_LIST_CMDS = new Set([0x1001, 0x1002]);
const isLayerListFrame = (frame) => frame.type === 0x30 && LAYER_LIST_CMDS.has(frame.cmd);

// The fixture descriptions below stay in French: they are written verbatim into
// the committed test/fixtures/*.json, which cannot be regenerated without the
// original captures.
const EFFECTS_DESCRIPTION =
  'Trames complètes du port du Left limitées à la liste des couches : READ LAYER LIST (0x1001), WRITE LAYER LIST (0x1002) et leurs réponses, dans l’ordre chronologique. UUID des lectures et des écritures remplacés par des valeurs fictives (CHK recalculé).';

const COLORS_DESCRIPTION =
  'Trames complètes du port du Left limitées aux configs de modules et aux cartes LED : READ MODULE CONFIG LIST (0x1009), READ MODULE CONFIG DATA (0x100B), WRITE MODULE CONFIG DATA (0x100C), READ LED MAP DATA (0x100D), WRITE LED MAP DATA (0x100E) et leurs réponses, dans l’ordre chronologique. UUID de la liste remplacés par des valeurs fictives (CHK recalculé).';

const MODULES_DESCRIPTION =
  'Trames complètes du port du Left limitées aux configs de modules : READ MODULE CONFIG LIST (0x1009), READ MODULE CONFIG DATA (0x100B), WRITE MODULE CONFIG DATA (0x100C) et leurs réponses, dans l’ordre chronologique. UUID de la liste remplacés par des valeurs fictives (CHK recalculé).';

const CAPTURES = [
  ['lecture', 'strace-lecture.txt'],
  ['ecriture', 'strace-ecriture.txt'],
  ['retour', 'strace-retour.txt'],
  [
    'modules',
    'strace-modules.txt',
    { keep: isModuleConfigFrame, description: MODULES_DESCRIPTION },
  ],
  ['gestes', 'strace-gestes.txt', { keep: isModuleConfigFrame, description: MODULES_DESCRIPTION }],
  ['gestes2', 'strace-gestes2.txt', { keep: isModuleConfigFrame, description: MODULES_DESCRIPTION }],
  ['led', 'strace-led.txt', { keep: isModuleConfigFrame, description: MODULES_DESCRIPTION }],
  ['couleurs', 'strace-couleurs.txt', { keep: isColorFrame, description: COLORS_DESCRIPTION }],
  ['effets', 'strace-effets.txt', { keep: isLayerListFrame, description: EFFECTS_DESCRIPTION }],
];

const DEFAULT_DESCRIPTION =
  'Trames complètes du port du Left, catégories REMAP (0x30) et SYSTEM (0xFE), dans l’ordre chronologique. UUID des listes remplacés par des valeurs fictives (CHK recalculé).';

const LEFT = 0x50;
const HOST = 0x00;
const KEPT_TYPES = new Set([0x30, 0xfe]);
const READ_LAYER_LIST = 0x1001;
const WRITE_LAYER_LIST = 0x1002;
const READ_MODULE_CONFIG_LIST = 0x1009;

const LINE_RE = /^(?:\[pid\s+(\d+)\]|(\d+))?\s*(\d\d:\d\d:\d\d\.\d+|\d{9,}\.\d+)\s+(.*)$/;
const CALL_RE = /^(read|write|close)\((\d+)(.*)$/;
const RESUMED_RE = /^<\.\.\. (read|write|close) resumed>(.*)$/;
const STR_RE = /"((?:[^"\\]|\\.)*)"/;
const RESULT_RE = /\)\s*=\s*(-?\d+|\?)/;

/** Decodes a strace string (\xNN, C escapes, octal). */
function unescape(s) {
  const out = [];
  const esc = { n: 10, t: 9, r: 13, v: 11, f: 12, a: 7, b: 8, '\\': 92, '"': 34, "'": 39 };
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c !== '\\') {
      out.push(c.charCodeAt(0) & 0xff);
      i++;
      continue;
    }
    const n = s[i + 1];
    if (n === 'x') {
      const h = s.slice(i + 2, i + 4);
      if (!/^[0-9a-fA-F]{2}$/.test(h)) throw new Error(`invalid \\x escape: ${s.slice(i, i + 4)}`);
      out.push(parseInt(h, 16));
      i += 4;
    } else if (n in esc) {
      out.push(esc[n]);
      i += 2;
    } else if (/[0-7]/.test(n)) {
      let j = i + 1;
      while (j < s.length && j < i + 4 && /[0-7]/.test(s[j])) j++;
      out.push(parseInt(s.slice(i + 1, j), 8) & 0xff);
      i = j;
    } else {
      throw new Error(`unknown escape \\${n}`);
    }
  }
  return Uint8Array.from(out);
}

/** -tt timestamp → increasing key (handles midnight rollover). */
function makeClock() {
  let day = 0;
  let last = null;
  return (ts) => {
    if (!ts.includes(':')) return Number(ts);
    const [h, m, s] = ts.split(':');
    const secs = Number(h) * 3600 + Number(m) * 60 + Number(s);
    if (last !== null && secs < last - 43200) day++;
    last = secs;
    return day * 86400 + secs;
  };
}

/** Stream of one descriptor in one direction: parser + timestamp of each byte. */
class Stream {
  constructor(fd, dir, sink) {
    this.fd = fd;
    this.dir = dir;
    this.consumed = 0; // bytes out of the parser (frames + dropped)
    this.marks = []; // [start offset, key] of each chunk received
    this.total = 0;
    this.framesBytes = 0;
    this.parser = new FrameParser({
      onFrame: (f) => {
        const start = this.framesBytes + this.parser.stats.bytesDiscarded;
        this.framesBytes += f.raw.length;
        sink({ key: this.keyAt(start), fd: this.fd, dir: this.dir, frame: f });
      },
    });
  }

  keyAt(offset) {
    let key = this.marks[0][1];
    for (const [off, k] of this.marks) {
      if (off <= offset) key = k;
      else break;
    }
    // forget the fully consumed chunks
    while (this.marks.length > 1 && this.marks[1][0] <= offset) this.marks.shift();
    return key;
  }

  feed(key, bytes) {
    this.marks.push([this.total, key]);
    this.total += bytes.length;
    this.parser.push(bytes);
  }
}

async function extract(file, keep = () => true) {
  const clock = makeClock();
  const pending = new Map(); // pid -> {sc, fd, key, first}
  const streams = new Map(); // "fd/dir" -> Stream
  const collected = [];
  const discarded = { bytes: 0, invalid: 0 };
  const sink = (f) => collected.push(f);

  const closeStream = (fd) => {
    for (const dir of ['H>K', 'K>H']) {
      const st = streams.get(`${fd}/${dir}`);
      if (st) {
        discarded.bytes += st.parser.stats.bytesDiscarded + st.parser.pending;
        discarded.invalid += st.parser.stats.invalidFrames;
        streams.delete(`${fd}/${dir}`);
      }
    }
  };

  const rl = createInterface({ input: createReadStream(file, { encoding: 'latin1' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('read') && !line.includes('write') && !line.includes('close')) continue;
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const pid = m[1] || m[2] || '';
    let key = clock(m[3]);
    const rest = m[4];
    let sc;
    let fd;
    let full;
    if (rest.startsWith('<...')) {
      const r = RESUMED_RE.exec(rest);
      if (!r || !pending.has(pid)) continue;
      const p = pending.get(pid);
      pending.delete(pid);
      if (p.sc !== r[1]) continue;
      sc = p.sc;
      fd = p.fd;
      full = p.first + r[2];
      if (sc === 'write') key = p.key; // a write is timestamped at its start
    } else {
      const c = CALL_RE.exec(rest);
      if (!c) continue;
      sc = c[1];
      fd = Number(c[2]);
      if (rest.endsWith('<unfinished ...>')) {
        pending.set(pid, { sc, fd, key, first: c[3].slice(0, -'<unfinished ...>'.length) });
        continue;
      }
      full = c[3];
    }
    const res = RESULT_RE.exec(full);
    if (!res || res[1] === '?') continue;
    const ret = Number(res[1]);
    if (sc === 'close') {
      if (ret === 0) closeStream(fd);
      continue;
    }
    if (ret <= 0) continue;
    const s = STR_RE.exec(full);
    if (!s) throw new Error(`${file}: ${sc}(${fd}) = ${ret} without a readable string`);
    const data = unescape(s[1]);
    if (data.length < ret) throw new Error(`${file}: string truncated by strace (${data.length}/${ret})`);
    const dir = sc === 'write' ? 'H>K' : 'K>H';
    const id = `${fd}/${dir}`;
    if (!streams.has(id)) streams.set(id, new Stream(fd, dir, sink));
    streams.get(id).feed(key, data.subarray(0, ret));
  }
  for (const id of [...streams.keys()]) closeStream(Number(id.split('/')[0]));

  // Left descriptors: those carrying at least one frame addressed to/from the Left.
  const leftFds = new Set();
  for (const { fd, dir, frame } of collected) {
    if ((dir === 'H>K' && frame.dst === LEFT) || (dir === 'K>H' && frame.src === LEFT)) leftFds.add(fd);
  }
  // Stable sort by timestamp of the first byte.
  const indexed = collected.map((f, i) => ({ ...f, i }));
  indexed.sort((a, b) => a.key - b.key || a.i - b.i);
  const kept = [];
  let foreignOnLeft = 0;
  for (const { fd, dir, frame } of indexed) {
    if (!leftFds.has(fd)) continue;
    const isLeft = dir === 'H>K' ? frame.src === HOST && frame.dst === LEFT : frame.src === LEFT && frame.dst === HOST;
    if (!isLeft) {
      foreignOnLeft++;
      continue;
    }
    if (!KEPT_TYPES.has(frame.type) || !keep(frame)) continue;
    kept.push({ dir, frame });
  }
  return { kept, leftFds: [...leftFds], discarded, foreignOnLeft };
}

/**
 * Replaces the list UUIDs: READ LAYER LIST and READ MODULE CONFIG LIST
 * responses, and WRITE LAYER LIST writes (same entry format). The lists fit in
 * one packet in the captures; a multi-packet list aborts the extraction.
 */
function anonymize(kept, seenUuids) {
  return kept.map(({ dir, frame }) => {
    const isList =
      frame.type === 0x30 &&
      ((dir === 'K>H' && (frame.cmd === READ_LAYER_LIST || frame.cmd === READ_MODULE_CONFIG_LIST)) ||
        (dir === 'H>K' && frame.cmd === WRITE_LAYER_LIST));
    if (!isList) return { dir, raw: frame.raw };
    const isLayerList = frame.cmd === READ_LAYER_LIST || frame.cmd === WRITE_LAYER_LIST;
    if (frame.id !== 0 || frame.status !== 0) throw new Error('multi-packet list response: not supported');
    const data = frame.data.slice();
    if (data[0] !== 0) throw new Error('list without a leading 00 byte');
    let i = 1;
    while (i < data.length) {
      if (i + 4 > data.length) throw new Error('truncated list');
      const index = data[i];
      const n = data[i + 3];
      if (i + 4 + n > data.length) throw new Error('truncated list entry');
      if (n === 16) {
        let fake;
        if (isLayerList) {
          if (index > 2) throw new Error(`layer ${index}: no fake UUID defined`);
          fake = index + 1;
        } else {
          if (index < 1 || index > 3) throw new Error(`config ${index}: no fake UUID defined`);
          fake = index + 3;
        }
        seenUuids.add(toHex(data.subarray(i + 4, i + 20), ''));
        const uuid = new Uint8Array(16);
        uuid[6] = 0x40;
        uuid[8] = 0x80;
        uuid[15] = fake;
        data.set(uuid, i + 4);
      } else if (!(frame.cmd === READ_MODULE_CONFIG_LIST && index === 0 && n === 5 && data.subarray(i + 4, i + 9).every((b) => b === 0))) {
        throw new Error(`unexpected list entry (index ${index}, name of ${n} bytes)`);
      }
      i += 4 + n;
    }
    const raw = encodeFrame({ ...frame, data });
    return { dir, raw };
  });
}

/** Final check: nothing identifying or unexpected gets out. */
function postCheck(name, frames, seenUuids) {
  const all = frames.map((f) => toHex(f.raw, '')).join('|');
  const fakes = new Set([1, 2, 3, 4, 5, 6].map((n) => `000000000000400080000000000000${n.toString(16).padStart(2, '0')}`));
  for (const u of seenUuids) {
    if (fakes.has(u)) continue; // capture already anonymised
    if (all.includes(u)) throw new Error(`${name}: an original UUID remains`);
  }
  for (const f of frames) {
    const fr = decodeFrame(f.raw); // throws on a wrong CHK or EOT
    if (!KEPT_TYPES.has(fr.type)) throw new Error(`${name}: unexpected TYPE 0x${fr.type.toString(16)}`);
    for (const a of [fr.src, fr.dst]) if (a !== HOST && a !== LEFT) throw new Error(`${name}: unexpected address`);
  }
}

async function main() {
  const [dir, ...names] = process.argv.slice(2);
  if (!dir) {
    console.error('usage: node tools/extract-fixtures.mjs <strace capture directory> [lecture|ecriture|retour|modules|gestes|gestes2|led|couleurs|effets …]');
    process.exit(2);
  }
  const unknown = names.filter((n) => !CAPTURES.some(([name]) => name === n));
  if (unknown.length) {
    console.error(`unknown capture: ${unknown.join(', ')}`);
    process.exit(2);
  }
  const selected = names.length ? CAPTURES.filter(([name]) => names.includes(name)) : CAPTURES;
  const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');
  await mkdir(outDir, { recursive: true });
  for (const [name, file, options = {}] of selected) {
    const t0 = Date.now();
    const { kept, leftFds, discarded, foreignOnLeft } = await extract(path.join(dir, file), options.keep);
    const seen = new Set();
    const frames = anonymize(kept, seen);
    postCheck(name, frames, seen);
    const json = {
      capture: file,
      description: options.description ?? DEFAULT_DESCRIPTION,
      generatedBy: 'tools/extract-fixtures.mjs',
      frames: frames.map((f) => ({ dir: f.dir, hex: toHex(f.raw) })),
    };
    const text = JSON.stringify(json, null, 0).replace(/\},\{/g, '},\n{');
    const out = path.join(outDir, `${name}.json`);
    await writeFile(out, text + '\n');
    console.log(
      `${name}: ${frames.length} frames kept, Left fd ${leftFds.join('/')}, ` +
        `${discarded.bytes} bytes dropped, ${discarded.invalid} invalid frames, ` +
        `${foreignOnLeft} frames from other addresses, ${(text.length / 1024).toFixed(0)} KB, ${Date.now() - t0} ms`,
    );
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
