// Transport qui rejoue une fixture : chaque trame écrite par la session doit
// être exactement la prochaine trame H>K de la capture ; les trames K>H qui la
// suivent sont alors livrées en morceaux aléatoires. Les requêtes périodiques
// de NayaFlow que la session n'émet pas (GET KB BATTERY LEVEL) sont sautées
// avec leurs réponses.
import { bytesEqual, toHex } from '../../src/protocol/bytes.js';
import { CMD, TYPE } from '../../src/protocol/frame.js';

const isBattery = (f) => f.type === TYPE.SYSTEM && f.cmd === CMD.SYSTEM.GET_KB_BATTERY_LEVEL;

export class ReplayTransport {
  constructor(frames, { start = 0, skip = isBattery, seed = 7, maxChunk = 20 } = {}) {
    this.frames = frames;
    this.cursor = start;
    this.skip = skip;
    this.maxChunk = maxChunk;
    let a = seed >>> 0;
    this.rand = () => {
      a = (a * 1103515245 + 12345) >>> 0;
      return a / 4294967296;
    };
    this.written = [];
    this.onData = null;
    this.closed = false;
  }

  setOnData(cb) {
    this.onData = cb;
  }

  async close() {
    this.closed = true;
  }

  _nextHostIndex(from) {
    for (let i = from; i < this.frames.length; i++) if (this.frames[i].dir === 'H>K') return i;
    return -1;
  }

  async write(bytes) {
    this.written.push(toHex(bytes));
    let i = this._nextHostIndex(this.cursor);
    while (i >= 0 && !bytesEqual(this.frames[i].raw, bytes) && this.skip(this.frames[i].frame)) {
      i = this._nextHostIndex(i + 1);
    }
    if (i < 0) throw new Error(`rejeu : trame écrite au-delà de la capture : ${toHex(bytes)}`);
    if (!bytesEqual(this.frames[i].raw, bytes)) {
      throw new Error(`rejeu : trame écrite ${toHex(bytes)} ≠ capture (#${i}) ${this.frames[i].hex}`);
    }
    const next = this._nextHostIndex(i + 1);
    const end = next < 0 ? this.frames.length : next;
    const out = [];
    for (let k = i + 1; k < end; k++) out.push(...this.frames[k].raw);
    this.cursor = end;
    this._deliver(Uint8Array.from(out));
  }

  _deliver(bytes) {
    const chunks = [];
    for (let i = 0; i < bytes.length; ) {
      const n = 1 + Math.floor(this.rand() * this.maxChunk);
      chunks.push(bytes.slice(i, i + n));
      i += n;
    }
    const step = () => {
      const c = chunks.shift();
      if (c && this.onData) this.onData(c);
      if (chunks.length) queueMicrotask(step);
    };
    setTimeout(step, 0);
  }
}

export const FAST_TIMING = { preWriteMs: 0, interCommandMs: 0, responseTimeoutMs: 300, drainMs: 0 };
// Forme de `SerialPort.getInfo()` ; seul le PID est vérifié par la session.
export const LEFT_USB = { usbProductId: 0x0064 };
