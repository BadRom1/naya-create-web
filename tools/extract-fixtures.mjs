#!/usr/bin/env node
/**
 * Extraction des fixtures de test à partir des captures strace de NayaFlow.
 *
 * Lit une capture `strace -f -tt -xx -s 65536` ligne à ligne (en flux : les
 * captures font de 28 à 455 Mo), réassemble les trames de chaque descripteur
 * et de chaque sens (comme `scripts/decode-capture.py` du dépôt d'analyse :
 * appels `<unfinished …>` / `<… resumed>` appariés par pid, flux remis à zéro
 * à chaque `close`, horodatage de début pour un write et de reprise pour un
 * read), puis écrit dans `test/fixtures/<nom>.json` la suite chronologique
 * `{dir: "H>K"|"K>H", hex}` des trames complètes et valides du Left
 * (H>K : DST = 0x50 ; K>H : SRC = 0x50), limitées aux catégories REMAP (0x30)
 * et SYSTEM (0xFE). Le descripteur du Left change d'une session à l'autre :
 * il est reconnu par les adresses des trames, jamais par son numéro.
 *
 * Anonymisation : dans les réponses READ LAYER LIST et READ MODULE CONFIG LIST,
 * chaque nom de 16 octets (UUID NayaFlow) est remplacé par l'UUID fictif
 * 00000000-0000-4000-8000-00000000000N (N = 1, 2, 3 pour les couches 0, 1, 2 ;
 * 4, 5, 6 pour les configs 1, 2, 3), et le CHK est recalculé. Les catégories
 * BLE, MODULES, SPIFLASH… sont écartées : aucune adresse BLE ni numéro de série
 * ne sort de la capture. Une vérification finale interrompt l'extraction si un
 * UUID d'origine, une catégorie ou une adresse inattendue subsiste.
 *
 * Captures `modules` (strace-modules.txt, 26/11/2026 : réglages des modules
 * Touch, Track et Tune modifiés dans NayaFlow) et `gestes` (strace-gestes.txt,
 * même jour : gestes des modules modifiés) et `gestes2` (strace-gestes2.txt,
 * même jour, 14:22-14:28 : valeurs combinées choisies dans NayaFlow) et `led`
 * (strace-led.txt, même jour, 15:13 : valeurs combinées LED) : seules les trames des configs
 * de modules sont gardées, dans les deux sens : READ MODULE CONFIG LIST
 * (0x1009), READ MODULE CONFIG DATA (0x100B), WRITE MODULE CONFIG DATA (0x100C)
 * et leurs réponses. Capture `couleurs` (strace-couleurs.txt, même jour, 18:19 :
 * couleurs de 3 LED de la carte 2 modifiées dans NayaFlow, qui a aussi réécrit
 * les configs 2 et 3 depuis sa base) : mêmes trames, plus READ LED MAP DATA
 * (0x100D) et WRITE LED MAP DATA (0x100E) et leurs réponses. Capture `effets`
 * (strace-effets.txt, 30/11/2026, 09:27-09:31 : effet LED de la couche 2 passé
 * en Breathe, Spectrum, Swirl puis Solid dans NayaFlow) : seules les trames de
 * la liste des couches sont gardées, READ LAYER LIST (0x1001) et WRITE LAYER
 * LIST (0x1002) et leurs réponses ; les UUID des écritures sont remplacés comme
 * ceux des lectures. Les trames sont découpées par le parseur de trames, donc
 * par la longueur annoncée (LEN), jamais par ligne de capture.
 *
 * Relancer (depuis n'importe quel dossier) :
 *
 *   node /chemin/vers/naya-create-web/tools/extract-fixtures.mjs \
 *     "/chemin/vers/Naya flow/analysis" [lecture ecriture retour modules gestes gestes2 led couleurs effets]
 *
 * Sans nom, toutes les captures sont traitées : le dossier doit contenir
 * strace-lecture.txt, strace-ecriture.txt, strace-retour.txt,
 * strace-modules.txt, strace-gestes.txt, strace-gestes2.txt, strace-led.txt, strace-couleurs.txt et strace-effets.txt. Les JSON produits (quelques
 * dizaines de Ko) sont les seuls fichiers dérivés des captures à entrer dans le dépôt.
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

/** Décode une chaîne strace (\xNN, échappements C, octal). */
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
      if (!/^[0-9a-fA-F]{2}$/.test(h)) throw new Error(`échappement \\x invalide : ${s.slice(i, i + 4)}`);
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
      throw new Error(`échappement inconnu \\${n}`);
    }
  }
  return Uint8Array.from(out);
}

/** Horodatage -tt → clé croissante (passage de minuit géré). */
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

/** Flux d'un descripteur dans un sens : parseur + horodatage de chaque octet. */
class Stream {
  constructor(fd, dir, sink) {
    this.fd = fd;
    this.dir = dir;
    this.consumed = 0; // octets sortis du parseur (trames + jetés)
    this.marks = []; // [offset de début, clé] de chaque morceau reçu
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
    // on oublie les morceaux entièrement consommés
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
      if (sc === 'write') key = p.key; // un write est daté de son début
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
    if (!s) throw new Error(`${file} : ${sc}(${fd}) = ${ret} sans chaîne lisible`);
    const data = unescape(s[1]);
    if (data.length < ret) throw new Error(`${file} : chaîne tronquée par strace (${data.length}/${ret})`);
    const dir = sc === 'write' ? 'H>K' : 'K>H';
    const id = `${fd}/${dir}`;
    if (!streams.has(id)) streams.set(id, new Stream(fd, dir, sink));
    streams.get(id).feed(key, data.subarray(0, ret));
  }
  for (const id of [...streams.keys()]) closeStream(Number(id.split('/')[0]));

  // Descripteurs du Left : ceux qui portent au moins une trame adressée au Left.
  const leftFds = new Set();
  for (const { fd, dir, frame } of collected) {
    if ((dir === 'H>K' && frame.dst === LEFT) || (dir === 'K>H' && frame.src === LEFT)) leftFds.add(fd);
  }
  // Tri stable par horodatage du premier octet.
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
 * Remplace les UUID des listes : réponses READ LAYER LIST et READ MODULE CONFIG
 * LIST, et écritures WRITE LAYER LIST (même format d'entrées). Les listes
 * tiennent en un paquet dans les captures ; un découpage en plusieurs paquets
 * interrompt l'extraction.
 */
function anonymize(kept, seenUuids) {
  return kept.map(({ dir, frame }) => {
    const isList =
      frame.type === 0x30 &&
      ((dir === 'K>H' && (frame.cmd === READ_LAYER_LIST || frame.cmd === READ_MODULE_CONFIG_LIST)) ||
        (dir === 'H>K' && frame.cmd === WRITE_LAYER_LIST));
    if (!isList) return { dir, raw: frame.raw };
    const isLayerList = frame.cmd === READ_LAYER_LIST || frame.cmd === WRITE_LAYER_LIST;
    if (frame.id !== 0 || frame.status !== 0) throw new Error('réponse de liste en plusieurs paquets : non prévue');
    const data = frame.data.slice();
    if (data[0] !== 0) throw new Error('liste sans octet 00 en tête');
    let i = 1;
    while (i < data.length) {
      if (i + 4 > data.length) throw new Error('liste tronquée');
      const index = data[i];
      const n = data[i + 3];
      if (i + 4 + n > data.length) throw new Error('entrée de liste tronquée');
      if (n === 16) {
        let fake;
        if (isLayerList) {
          if (index > 2) throw new Error(`couche ${index} : pas d'UUID fictif prévu`);
          fake = index + 1;
        } else {
          if (index < 1 || index > 3) throw new Error(`config ${index} : pas d'UUID fictif prévu`);
          fake = index + 3;
        }
        seenUuids.add(toHex(data.subarray(i + 4, i + 20), ''));
        const uuid = new Uint8Array(16);
        uuid[6] = 0x40;
        uuid[8] = 0x80;
        uuid[15] = fake;
        data.set(uuid, i + 4);
      } else if (!(frame.cmd === READ_MODULE_CONFIG_LIST && index === 0 && n === 5 && data.subarray(i + 4, i + 9).every((b) => b === 0))) {
        throw new Error(`entrée de liste inattendue (index ${index}, nom de ${n} octets)`);
      }
      i += 4 + n;
    }
    const raw = encodeFrame({ ...frame, data });
    return { dir, raw };
  });
}

/** Vérification finale : rien d'identifiant ni d'inattendu ne sort. */
function postCheck(name, frames, seenUuids) {
  const all = frames.map((f) => toHex(f.raw, '')).join('|');
  const fakes = new Set([1, 2, 3, 4, 5, 6].map((n) => `000000000000400080000000000000${n.toString(16).padStart(2, '0')}`));
  for (const u of seenUuids) {
    if (fakes.has(u)) continue; // capture déjà anonymisée
    if (all.includes(u)) throw new Error(`${name} : un UUID d'origine subsiste`);
  }
  for (const f of frames) {
    const fr = decodeFrame(f.raw); // lève si CHK ou EOT faux
    if (!KEPT_TYPES.has(fr.type)) throw new Error(`${name} : TYPE 0x${fr.type.toString(16)} inattendu`);
    for (const a of [fr.src, fr.dst]) if (a !== HOST && a !== LEFT) throw new Error(`${name} : adresse inattendue`);
  }
}

async function main() {
  const [dir, ...names] = process.argv.slice(2);
  if (!dir) {
    console.error('usage : node tools/extract-fixtures.mjs <dossier des captures strace> [lecture|ecriture|retour|modules|gestes|gestes2|led|couleurs|effets …]');
    process.exit(2);
  }
  const unknown = names.filter((n) => !CAPTURES.some(([name]) => name === n));
  if (unknown.length) {
    console.error(`capture inconnue : ${unknown.join(', ')}`);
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
      `${name} : ${frames.length} trames gardées, fd du Left ${leftFds.join('/')}, ` +
        `${discarded.bytes} octets jetés, ${discarded.invalid} trames invalides, ` +
        `${foreignOnLeft} trames d'autres adresses, ${(text.length / 1024).toFixed(0)} Ko, ${Date.now() - t0} ms`,
    );
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
