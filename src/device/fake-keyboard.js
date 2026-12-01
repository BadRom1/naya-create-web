/**
 * @module device/fake-keyboard
 *
 * In-memory fake Left keyboard: implements the keyboard side of the `Session`
 * transport (`write`, `setOnData`, `close`). Used by the tests and the UI demo
 * mode. It reproduces the captured behaviour:
 * - MEDIA ID REQUEST → exact echo; GET FW VERSION → 4 bytes;
 *   GET KB BATTERY LEVEL → 2 bytes; GET/SET ACTIVITY TIMEOUTS;
 * - REMAP reads split into packets of at most 242 DATA bytes (index + 241
 *   stream bytes), decreasing ID, STATUS 01 then 00;
 * - WRITE LAYER LIST: each entry replaces the layer-list entry with the same
 *   index, which must exist with the same order_id and the same name, and the
 *   effect must be 0 to 3 (otherwise INVALID FORMAT, nothing is applied), then
 *   ack `00`;
 * - WRITE LAYER / MODULE CONFIG / LED MAP DATA writes: each record replaces
 *   the one with the same index (its length may change) or is inserted in
 *   order, then ack `[index]`; a module config write is refused
 *   (INVALID FORMAT) if an index exceeds 0x27 (like NayaCore); written
 *   settings are read back as is;
 * - READ MACRO LIST / READ MACRO DATA: INVALID COMMAND by default (macros
 *   are not known to be implemented); with the `macros` option, served like
 *   the other reads (macro data per index);
 * - responses delivered in randomly sized chunks (seeded PRNG) to exercise
 *   reassembly.
 *
 * Public API:
 * - `new FakeKeyboard({ profile, fw = '0.3.41.0', activityTimeouts?, battery?, seed = 1, maxChunk = 24, delayMs = 0, macros? })`
 *   (`profile`: a `Profile`; its activity timeouts are the default; `macros`:
 *   `{ list: Uint8Array, data?: Map<index, Uint8Array> }`, raw streams).
 * - Transport: `write(bytes)`, `setOnData(cb)`, `close()`, `closed`.
 * - `received`: frames received from the host (`Frame` objects), in order.
 * - `injectFault({ kind, type?, cmd?, status?, data?, apply = false, times = 1 })`:
 *   the next matching request (`type`/`cmd` optional) gets a faulty response.
 *   `kind`: `'status'` (given STATUS, e.g. 0x12 Busy), `'wrong-id'`,
 *   `'bad-ack-data'` (given DATA, default `[index, 0]`), `'wrong-cmd'` (CMD
 *   `respondCmd`, default CMD ^ 1), `'wrong-src'` (response sent by 0x51),
 *   `'no-response'`, `'garbage'` (stray bytes `data` before a normal response),
 *   `'late'` (normal response sent `lateMs` ms later, default 100).
 *   `apply`: apply the requested write anyway.
 * - `sendNoise(bytes)`: emits unsolicited bytes towards the host.
 * - `currentProfile() → Profile`: current state (copy).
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

/** Deterministic PRNG (mulberry32). */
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
  constructor({ profile, fw = '0.3.41.0', activityTimeouts = null, battery = [0x10, 0x06], seed = 1, maxChunk = 24, delayMs = 0, macros = null } = {}) {
    if (!(profile instanceof Profile)) throw localizedError(TypeError, 'errors.fakeKeyboard.profileExpected');
    this.state = profile.clone();
    this.fwBytes = Uint8Array.from(fw.split('.').map(Number));
    this.timeouts = (activityTimeouts ?? profile.activityTimeouts ?? DEFAULT_TIMEOUTS).slice();
    this.battery = Uint8Array.from(battery);
    this.rand = prng(seed);
    this.maxChunk = Math.max(1, maxChunk);
    this.delayMs = delayMs;
    this.macros = macros;
    this.received = [];
    this.faults = [];
    this.closed = false;
    this._onData = null;
    this._out = [];
    this._flushing = false;
    this._read = null;
    this._parser = new FrameParser({ onFrame: (f) => this._handle(f) });
  }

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

  _takeFault(f) {
    const i = this.faults.findIndex((x) => (x.type === undefined || x.type === f.type) && (x.cmd === undefined || x.cmd === f.cmd));
    if (i < 0) return null;
    const fault = this.faults[i];
    if (--fault.times <= 0) this.faults.splice(i, 1);
    return fault;
  }

  _handle(f) {
    this.received.push(f);
    if (f.src !== ADDR.HOST || f.dst !== ADDR.LEFT) return; // not for us
    const fault = this._takeFault(f);
    if (fault) {
      if (fault.kind === 'garbage') {
        this._emit(Uint8Array.from(fault.data ?? [0x00, 0xaa, 0x13, 0x37]));
      } else if (fault.kind === 'late') {
        setTimeout(() => this._process(f, false), fault.lateMs ?? 100);
        return;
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

  /** `silent`: apply without replying. */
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
      case R.READ_MACRO_LIST:
      case R.READ_MACRO_DATA:
        if (!this.macros) return reply({ status: STATUS.INVALID_COMMAND, data: [index ?? 0] });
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
      case R.READ_MACRO_LIST:
        return this.macros?.list ?? null;
      case R.READ_MACRO_DATA:
        return this.macros?.data?.get(index) ?? null;
      default:
        return null;
    }
  }

  _readPacket(f, reply) {
    const index = f.data[0];
    if (f.status === STATUS.OK) {
      const stream = this._stream(f.cmd, index);
      if (!stream) return reply({ status: STATUS.INVALID_ID, data: [index] });
      const size = MAX_DATA - 1; // 1 index byte + 241 stream bytes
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

  /** WRITE LAYER LIST: only the effect of an existing entry changes (as NayaFlow uses it). */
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
