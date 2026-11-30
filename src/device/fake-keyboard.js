/**
 * @module device/fake-keyboard
 *
 * Faux clavier Left en mémoire : implémente le côté clavier du transport de
 * `Session` (`write`, `setOnData`, `close`). Sert aux tests et au mode démo
 * de l'interface. Il reproduit le comportement capturé :
 * - MEDIA ID REQUEST → écho exact ; GET FW VERSION → 4 octets ;
 *   GET KB BATTERY LEVEL → 2 octets ; GET/SET ACTIVITY TIMEOUTS ;
 * - lectures REMAP découpées en paquets de 242 octets de DATA au plus (index +
 *   241 octets de flux), ID décroissant, STATUS 01 puis 00 ;
 * - WRITE LAYER LIST : chaque entrée remplace celle de même index de la liste
 *   des couches, qui doit exister avec le même order_id, la même longueur et le
 *   même nom, et l'effet doit valoir 0 à 3 (sinon INVALID FORMAT, rien n'est
 *   appliqué), puis accusé `00` ;
 * - écritures WRITE LAYER / MODULE CONFIG / LED MAP DATA : chaque
 *   enregistrement remplace celui de même index (sa longueur peut changer) ou
 *   s'insère à sa place, puis accusé `[index]` ; une écriture de config de
 *   module est refusée (INVALID FORMAT) si un index dépasse 0x27 (comme
 *   NayaCore) ; les réglages écrits sont relus tels quels ;
 * - réponses livrées en morceaux de taille aléatoire (PRNG à graine) pour
 *   exercer le réassemblage.
 *
 * API publique :
 * - `new FakeKeyboard({ profile, fw = '0.3.41.0', activityTimeouts?, battery?, seed = 1, maxChunk = 24, delayMs = 0 })`
 *   (`profile` : un `Profile` ; ses délais d'activité servent par défaut).
 * - Transport : `write(bytes)`, `setOnData(cb)`, `close()`, `closed`.
 * - `received` : trames reçues de l'hôte (objets `Frame`), dans l'ordre.
 * - `injectFault({ kind, type?, cmd?, status?, data?, apply = false, times = 1 })` :
 *   la prochaine requête qui correspond (`type`/`cmd` facultatifs) reçoit une
 *   réponse fautive. `kind` : `'status'` (STATUS donné, ex. 0x12 Busy),
 *   `'wrong-id'`, `'bad-ack-data'` (DATA donné, par défaut `[index, 0]`),
 *   `'wrong-cmd'` (CMD `respondCmd`, par défaut CMD ^ 1), `'wrong-src'` (réponse émise par 0x51), `'no-response'`,
 *   `'garbage'` (octets parasites `data` avant une réponse normale).
 *   `apply` : appliquer quand même l'écriture demandée.
 * - `sendNoise(bytes)` : émet des octets spontanés vers l'hôte.
 * - `currentProfile() → Profile` : état courant (copie).
 */

import { bytesEqual, concatBytes } from '../protocol/bytes.js';
import { ADDR, CMD, FrameParser, STATUS, TYPE, encodeFrame, MAX_DATA } from '../protocol/frame.js';
import { parseLayerStream, parseLedStream, parseList, parseModuleConfigStream, serializeRecords } from '../protocol/records.js';
import { Profile } from '../model/profile.js';
import { CONFIG_RECORD_COUNT } from '../model/module-settings.js';
import { layerEffectProblems } from '../model/layer-effects.js';
import { localizedError } from '../i18n/index.js';

const R = CMD.REMAP;
const S = CMD.SYSTEM;
const DEFAULT_TIMEOUTS = new Uint8Array([0x90, 0x5f, 0x01, 0x00, 0xe0, 0x93, 0x04, 0x00, 0x30, 0x75, 0x00, 0x00]);

/** PRNG déterministe (mulberry32). */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function upsert(records, incoming) {
  const out = records.slice();
  for (const rec of incoming) {
    const pos = out.findIndex((r) => r.index === rec.index);
    if (pos >= 0) out[pos] = rec;
    else {
      const at = out.findIndex((r) => r.index > rec.index);
      if (at < 0) out.push(rec);
      else out.splice(at, 0, rec);
    }
  }
  return out;
}

export class FakeKeyboard {
  constructor({ profile, fw = '0.3.41.0', activityTimeouts = null, battery = [0x10, 0x06], seed = 1, maxChunk = 24, delayMs = 0 } = {}) {
    if (!(profile instanceof Profile)) throw localizedError(TypeError, 'errors.fakeKeyboard.profileExpected');
    this.state = profile.clone();
    this.fwBytes = Uint8Array.from(fw.split('.').map(Number));
    this.timeouts = (activityTimeouts ?? profile.activityTimeouts ?? DEFAULT_TIMEOUTS).slice();
    this.battery = Uint8Array.from(battery);
    this.rand = prng(seed);
    this.maxChunk = Math.max(1, maxChunk);
    this.delayMs = delayMs;
    this.received = [];
    this.faults = [];
    this.closed = false;
    this._onData = null;
    this._out = [];
    this._flushing = false;
    this._read = null;
    this._parser = new FrameParser({ onFrame: (f) => this._handle(f) });
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  setOnData(cb) {
    this._onData = cb;
  }

  async write(bytes) {
    if (this.closed) throw localizedError(Error, 'errors.fakeKeyboard.closed');
    this._parser.push(bytes);
  }

  async close() {
    this.closed = true;
  }

  // -------------------------------------------------------------------------
  // Outils de test
  // -------------------------------------------------------------------------

  injectFault(fault) {
    this.faults.push({ times: 1, apply: false, ...fault });
  }

  sendNoise(bytes) {
    this._emit(Uint8Array.from(bytes));
  }

  currentProfile() {
    const p = this.state.clone();
    p.fw = Array.from(this.fwBytes).join('.');
    p.activityTimeouts = this.timeouts.slice();
    return p;
  }

  // -------------------------------------------------------------------------
  // Émission en morceaux aléatoires
  // -------------------------------------------------------------------------

  _emit(bytes) {
    let i = 0;
    while (i < bytes.length) {
      const n = 1 + Math.floor(this.rand() * this.maxChunk);
      this._out.push(bytes.slice(i, i + n));
      i += n;
    }
    if (!this._flushing) {
      this._flushing = true;
      setTimeout(() => this._flush(), this.delayMs);
    }
  }

  _flush() {
    const chunk = this._out.shift();
    if (chunk && this._onData && !this.closed) this._onData(chunk);
    if (this._out.length) queueMicrotask(() => this._flush());
    else this._flushing = false;
  }

  _reply(req, { status = 0, data = [], id = 0, src = ADDR.LEFT, cmd = req.cmd } = {}) {
    this._emit(encodeFrame({ src, dst: ADDR.HOST, id, type: req.type, cmd, status, data: Uint8Array.from(data) }));
  }

  // -------------------------------------------------------------------------
  // Traitement des requêtes
  // -------------------------------------------------------------------------

  _takeFault(f) {
    const i = this.faults.findIndex((x) => (x.type === undefined || x.type === f.type) && (x.cmd === undefined || x.cmd === f.cmd));
    if (i < 0) return null;
    const fault = this.faults[i];
    if (--fault.times <= 0) this.faults.splice(i, 1);
    return fault;
  }

  _handle(f) {
    this.received.push(f);
    if (f.src !== ADDR.HOST || f.dst !== ADDR.LEFT) return; // pas pour nous
    const fault = this._takeFault(f);
    if (fault) {
      if (fault.kind === 'garbage') {
        this._emit(Uint8Array.from(fault.data ?? [0x00, 0xaa, 0x13, 0x37]));
      } else {
        if (fault.apply) this._process(f, true);
        const index = f.data.length ? f.data[0] : 0;
        switch (fault.kind) {
          case 'no-response':
            return;
          case 'status':
            return this._reply(f, { status: fault.status, data: f.type === TYPE.REMAP ? [index] : [] });
          case 'wrong-id':
            return this._reply(f, { id: 1, data: [index] });
          case 'bad-ack-data':
            return this._reply(f, { data: fault.data ?? [index, 0] });
          case 'wrong-cmd':
            return this._reply(f, { cmd: fault.respondCmd ?? (f.cmd ^ 0x0001), data: [index] });
          case 'wrong-src':
            return this._reply(f, { src: ADDR.RIGHT, data: [index] });
          default:
            throw localizedError(Error, 'errors.fakeKeyboard.unknownFault', { kind: String(fault.kind) });
        }
      }
    }
    this._process(f, false);
  }

  /** Traite une requête ; `silent` : appliquer sans répondre. */
  _process(f, silent) {
    const reply = (opts) => {
      if (!silent) this._reply(f, opts);
    };
    if (f.type === TYPE.SYSTEM) {
      switch (f.cmd) {
        case S.MEDIA_ID_REQUEST:
          return reply({});
        case S.GET_FW_VERSION:
          return reply({ data: this.fwBytes });
        case S.GET_KB_BATTERY_LEVEL:
          return reply({ data: this.battery });
        case S.GET_ACTIVITY_TIMEOUTS:
          return reply({ data: this.timeouts });
        case S.SET_ACTIVITY_TIMEOUTS:
          if (f.data.length !== 12) return reply({ status: STATUS.INVALID_FORMAT });
          this.timeouts = f.data.slice();
          return reply({});
        default:
          return reply({ status: STATUS.INVALID_COMMAND });
      }
    }
    if (f.type !== TYPE.REMAP) return reply({ status: STATUS.INVALID_COMMAND });
    const index = f.data[0];
    switch (f.cmd) {
      case R.READ_LAYER_LIST:
      case R.READ_LAYER_DATA:
      case R.READ_MODULE_CONFIG_LIST:
      case R.READ_MODULE_CONFIG_DATA:
      case R.READ_LED_MAP_DATA:
        return this._readPacket(f, reply);
      case R.WRITE_LAYER_LIST:
        return this._writeLayerList(f, reply);
      case R.WRITE_LAYER_DATA:
        return this._write(f, reply, this.state.layer(index), parseLayerStream);
      case R.WRITE_MODULE_CONFIG_DATA:
        return this._write(f, reply, this.state.moduleConfig(index), parseModuleConfigStream, (r) => r.index < CONFIG_RECORD_COUNT);
      case R.WRITE_LED_MAP_DATA:
        return this._write(f, reply, this.state.ledMap(index), parseLedStream);
      default:
        return reply({ status: STATUS.INVALID_COMMAND, data: [index ?? 0] });
    }
  }

  _stream(cmd, index) {
    const s = this.state;
    switch (cmd) {
      case R.READ_LAYER_LIST:
        return s.layerList.raw;
      case R.READ_MODULE_CONFIG_LIST:
        return s.moduleConfigList.raw;
      case R.READ_LAYER_DATA:
        return s.layer(index) && serializeRecords(s.layer(index).records);
      case R.READ_MODULE_CONFIG_DATA:
        return s.moduleConfig(index) && serializeRecords(s.moduleConfig(index).records);
      case R.READ_LED_MAP_DATA:
        return s.ledMap(index) && serializeRecords(s.ledMap(index).records);
      default:
        return null;
    }
  }

  _readPacket(f, reply) {
    const index = f.data[0];
    if (f.status === STATUS.OK) {
      const stream = this._stream(f.cmd, index);
      if (!stream) return reply({ status: STATUS.INVALID_ID, data: [index] });
      const size = MAX_DATA - 1; // 1 octet d'index + 241 octets de flux
      const chunks = [];
      for (let i = 0; i < stream.length; i += size) chunks.push(stream.slice(i, i + size));
      if (chunks.length === 0) chunks.push(new Uint8Array(0));
      this._read = { cmd: f.cmd, index, chunks, next: 0 };
    } else if (!this._read || this._read.cmd !== f.cmd || this._read.index !== index || this._read.next >= this._read.chunks.length) {
      return reply({ status: STATUS.INVALID_FORMAT, data: [index] });
    }
    const r = this._read;
    const remaining = r.chunks.length - 1 - r.next;
    const chunk = r.chunks[r.next++];
    if (remaining === 0) this._read = null;
    return reply({ id: remaining, status: remaining ? STATUS.CONTINUE : STATUS.OK, data: concatBytes(index, chunk) });
  }

  /** WRITE LAYER LIST : seul l'effet d'une entrée existante change (comme l'usage de NayaFlow). */
  _writeLayerList(f, reply) {
    let incoming;
    try {
      if (f.data[0] !== 0) throw localizedError(Error, 'errors.fakeKeyboard.zeroExpected');
      incoming = parseList(f.data.subarray(1));
    } catch {
      return reply({ status: STATUS.INVALID_FORMAT, data: [0] });
    }
    const current = this.state.layerList.entries;
    const ok = incoming.length > 0 && incoming.every((e) => {
      const c = current.find((x) => x.index === e.index);
      return c && c.b1 === e.b1 && bytesEqual(c.name, e.name) && layerEffectProblems(e.b2).length === 0;
    });
    if (!ok) return reply({ status: STATUS.INVALID_FORMAT, data: [0] });
    const raw = concatBytes(...current.map((c) => incoming.find((e) => e.index === c.index)?.raw ?? c.raw));
    this.state = Profile.fromStreams({ ...this.state.streams(), layerList: raw });
    return reply({ data: [0] });
  }

  _write(f, reply, target, parse, accept = () => true) {
    const index = f.data[0];
    if (!target) return reply({ status: STATUS.INVALID_ID, data: [index] });
    let incoming;
    try {
      incoming = parse(f.data.subarray(1));
    } catch {
      return reply({ status: STATUS.INVALID_FORMAT, data: [index] });
    }
    if (!incoming.every(accept)) return reply({ status: STATUS.INVALID_FORMAT, data: [index] });
    target.records = upsert(target.records, incoming);
    return reply({ data: [index] });
  }
}
