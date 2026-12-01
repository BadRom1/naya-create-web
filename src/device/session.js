/**
 * @module device/session
 *
 * Dialogue with the Left half of a Naya Create keyboard over an abstract
 * transport (Web Serial in the browser, fake keyboard in tests).
 *
 * Exact transport interface (`Transport`):
 * ```
 * {
 *   write(bytes: Uint8Array): Promise<void>,   // sends one whole frame
 *   setOnData(cb: (chunk: Uint8Array) => void): void, // received bytes, in arbitrary chunks
 *   close(): Promise<void>,
 * }
 * ```
 * The Web Serial transport (`device/webserial-transport.js`) opens the port
 * (DTR on; the baud rate most likely does not matter, §1), reads
 * `port.readable` in a loop into `cb`, and `port.getInfo()`
 * (`{ usbVendorId, usbProductId }`) is passed as `usbInfo`.
 *
 * Rules enforced (PROTOCOL.md §1, §7, §8, §10, §11):
 * - a single request in flight; 15 ms before each write and ~25 ms between
 *   two commands; 1.5 s response timeout (all adjustable through `timing`);
 * - a frame is only taken as the response to a request once the request has
 *   actually been sent (`sent`); before that, it is unexpected;
 * - `transport.write` is bounded by `writeTimeoutMs` (3 s): past that, the
 *   session is marked unreliable, writing is locked and `close()` still
 *   completes;
 * - every outgoing frame goes through `whitelist.assertAllowed` then
 *   `encodeFrame` (method `_send`, the only path to `transport.write`);
 * - a response whose TYPE/CMD/SRC/DST do not match the request in flight is an
 *   unexpected frame: it is counted and makes the session unfit for writing;
 *   during a flash, it stops everything. KEYSCAN EVENT (FE 0x1009) is ignored
 *   but counted;
 * - bytes lingering at the start of `detect()` (~200 ms), and after each
 *   unanswered MEDIA ID, are dropped and the counters reset afterwards: only
 *   later incidents count.
 *
 * Public API:
 * - `new Session(transport, { usbInfo?, timing?, onLog?, sleep? })`
 *   - `onLog(entry)`: `{ kind: 'frame', dir: 'H>K'|'K>H', hex, time }` for
 *     each frame, or `{ kind: 'event', level: 'info'|'warn'|'error', message, time }`
 *     (`message` is a deferred message).
 *   - `timing`: `{ preWriteMs: 15, interCommandMs: 25, responseTimeoutMs: 1500, drainMs: 200, writeTimeoutMs: 3000 }`.
 * - `detect() → Promise<{ side: 'left', fw }>`: MEDIA ID (3 tries, exact echo
 *   required) then GET FW VERSION.
 * - `readProfile() → Promise<Profile>`: §8 sequence then GET ACTIVITY TIMEOUTS.
 *   `readProblems` then lists the deviations from a clean read.
 * - `canWrite() → boolean` and `writeBlockers() → (msg | string)[]` (deferred
 *   messages; empty = writing allowed).
 * - `flash(plan, { target, simulate = false }) → Promise<FlashReport>`:
 *   `target` (the target profile the plan comes from) is mandatory for a real
 *   flash: the plan is recomputed from the last read and must be identical.
 *   In simulation, returns the exact frames without sending anything,
 *   including the SET ACTIVITY TIMEOUTS frame that follows a real flash
 *   (`followUp`). Once a flash has started writing it no longer throws: it
 *   returns a report (`ok: false` on failure, including when the final
 *   readback fails; `profile` is then null and writing stays locked).
 * - `probeMacros({ timeoutMs, maxPackets, drainMs }?) → Promise<MacroProbe>`:
 *   read-only macro probe (debug), in the exclusive operation lock, after a
 *   complete read. Sends READ MACRO LIST (0x1005, DATA `00`, continuation with
 *   STATUS 01 like READ LAYER LIST), then, only if it ends with STATUS 00 and
 *   a non-empty payload, READ MACRO DATA (0x1007) for index 0, same pattern.
 *   Nothing else, never 0x1006 / 0x1008. A timeout, an error STATUS (Busy
 *   included, no retry), an unexpected frame, a malformed response or more
 *   than `maxPackets` packets ends the probe: the outcome is recorded, then
 *   incoming bytes are dropped for `drainMs` (kept in `drained`) and the
 *   parser buffer is cleared, so a late response cannot be taken for a later
 *   request. A continuation whose ID does not count down by 1 is malformed; a
 *   single STATUS 00 packet without DATA is an empty answer (`empty`, no data
 *   request, no drain). Any other error (write timeout, closed port) ends the
 *   probe with an `error` step: the partial result is still returned. Frames
 *   of the probe's own commands (REMAP 0x1005/0x1007) outside a request, during
 *   or after the probe, are added to `drained` and are not incidents. Counters
 *   are not reset: any other stray frame stays a transmission incident
 *   (writing blocked until reconnection), as anywhere else; `writeStateChanged`
 *   tells whether the counters or the write blockers changed during the probe.
 *   KEYSCAN EVENT frames are not captured. The profile, the read problems and
 *   the activity timeouts are never touched.
 *   `MacroProbe = { steps: [{ command, cmd, outcome: 'ok'|'empty'|'status'|
 *   'timeout'|'unexpected'|'malformed'|'too-many'|'error', status,
 *   packets: [{ id, status, hex }], payload: Uint8Array, detail?, summary }],
 *   dataSent, frames: [{ dir, hex }], drained: hex | null, writeStateChanged }`
 *   (`summary`: deferred message, see `probeStepSummary`).
 * - `close() → Promise<void>`: waits for the current operation to finish; two
 *   calls return the same promise.
 * - Read-only: `busy`, `fw`, `profile`, `activityTimeouts`, `stats`,
 *   `readProblems`, `writeLocked`, `unreliable`.
 * - `planToFrames(plan, { moduleConfigTypes, layerListEntries }?) → Uint8Array[]`: frames of a plan
 *   (same functions as the flash). `moduleConfigTypes` (`Map<config, type>`, see
 *   `model/module-settings`) is required as soon as the plan writes a module config;
 *   `layerListEntries` (entries of the layer list read, `profile.layerList.entries`)
 *   as soon as it writes the layer list (LED effect of a layer).
 * - `writeContext(profile) → { moduleConfigTypes, layerListEntries }`: whitelist
 *   context of a plan computed from the read `profile`.
 * - `activityTimeoutsFrame(timeouts) → Uint8Array`: SET ACTIVITY TIMEOUTS frame
 *   (whitelist included).
 * - `probeStepSummary(step) → msg`: summary line of a probe step.
 * - Constants: `MACRO_PROBE` (probe defaults), `DEFAULT_TIMING`, `WRITABLE_FW` ('0.3.41.0'), `NAYA_CREATE_VID` (0x37D1),
 *   `NAYA_CREATE_PID` (0x0064), `MEDIA_ID_ECHO`, `FOLLOW_UP_DESCRIPTION`.
 *   Errors: `SessionError` with `kind` (short machine code: 'timeout',
 *   'closed', 'bad-plan'…), `code` (i18n dictionary key) and `params`; a
 *   frame refused by the whitelist throws `WhitelistError`.
 *
 * `FlashReport = { ok, simulated, frames?, followUp?: { description, frame: hex | null },
 *   written: [{ description, frame, ack }],
 *   failure: null | { command, description, reason }, verification: null |
 *   { identical, differences: Difference[] | null, problems, error?, addedSecondSlots? },
 *   where `addedSecondSlots: [{ layer, indices }]` lists the none second-slot
 *   records the keyboard added on its own (§9.2), tolerated by `identical`;
 *   readback: null | { differences, error? },
 *   activityTimeouts: null | { set, readBack, unchanged, error? }, profile }`.
 */

import { bytesEqual, fromHex, hex2, toHex } from '../protocol/bytes.js';
import { ADDR, CMD, FrameParser, STATUS, TYPE, commandName, decodeFrame, encodeFrame, statusName, typeName } from '../protocol/frame.js';
import { assertAllowed } from '../protocol/whitelist.js';
import { joinPackets, parseList } from '../protocol/records.js';
import { checkCleanRead, compareProfiles, diffToWritePlan, fwToString, profileFromReadBlocks, verifyReadback } from '../model/profile.js';
import { moduleConfigTypes } from '../model/module-settings.js';
import { localize, localizedError, msg, translate } from '../i18n/index.js';
import { errText, joinMsgs } from '../protocol/messages.js';

export const DEFAULT_TIMING = Object.freeze({
  preWriteMs: 15,
  interCommandMs: 25,
  responseTimeoutMs: 1500,
  drainMs: 200,
  writeTimeoutMs: 3000,
});
/** Only firmware version observed (PROTOCOL.md): any other stays read-only. */
export const WRITABLE_FW = '0.3.41.0';
export const NAYA_CREATE_VID = 0x37d1;
/** USB PID expected for the Left half. */
export const NAYA_CREATE_PID = 0x0064;
/** Label of the frame that follows the writes of a real flash (§10.2, steps 8-9). */
export const FOLLOW_UP_DESCRIPTION = msg('device.session.followUp');
/** Exact echo of MEDIA ID REQUEST by the Left (§7.1). */
export const MEDIA_ID_ECHO = fromHex('aa 50 00 00 fe 03 10 01 00 11 04');

/** Read-only macro probe defaults: per-request timeout, packet cap, final drain. */
export const MACRO_PROBE = Object.freeze({ timeoutMs: 1500, maxPackets: 16, drainMs: 500 });

const MAX_MEDIA_ID_TRIES = 3;
const MAX_BUSY_RETRIES = 3;
const MAX_PACKETS = 256;
const R = CMD.REMAP;
const S = CMD.SYSTEM;

/**
 * Session error. `kind`: short machine code of the error ('timeout', 'closed',
 * 'bad-plan', 'write-timeout'…), the one to test in code; `code`: i18n
 * dictionary key of the text and `params` its parameters (set by `localize`);
 * `message`: English text.
 */
export class SessionError extends Error {
  constructor(kind, key, params = {}) {
    super(translate('en', key, params));
    this.name = 'SessionError';
    this.kind = kind;
    localize(this, key, params);
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Frame object of a plan write command. */
function writeFrameObject(command) {
  if (!command || command.type !== TYPE.REMAP || !(command.data instanceof Uint8Array)) {
    throw new SessionError('bad-plan', 'errors.session.badCommand');
  }
  if (command.data[0] !== command.index) throw new SessionError('bad-plan', 'errors.session.dataIndex');
  return { src: ADDR.HOST, dst: ADDR.LEFT, id: 0, type: command.type, cmd: command.cmd, status: 0, data: command.data };
}

/** Whitelist context of a plan computed from the read `profile`. */
export function writeContext(profile) {
  return {
    moduleConfigTypes: profile ? moduleConfigTypes(profile) : null,
    layerListEntries: profile ? profile.layerList.entries : null,
  };
}

/** Exact frames of a write plan (whitelist included). */
export function planToFrames(plan, { moduleConfigTypes: types = null, layerListEntries = null } = {}) {
  if (!Array.isArray(plan)) throw new SessionError('bad-plan', 'errors.session.planArray');
  return plan.map((c) => {
    const f = writeFrameObject(c);
    assertAllowed(f, { writeEnabled: true, moduleConfigTypes: types, layerListEntries });
    return encodeFrame(f);
  });
}

/** SET ACTIVITY TIMEOUTS frame with the 12 bytes read (whitelist included). */
export function activityTimeoutsFrame(timeouts) {
  const f = { src: ADDR.HOST, dst: ADDR.LEFT, id: 0, type: TYPE.SYSTEM, cmd: S.SET_ACTIVITY_TIMEOUTS, status: 0, data: timeouts };
  assertAllowed(f, { writeEnabled: true, activityTimeouts: timeouts });
  return encodeFrame(f);
}

/**
 * Summary line of a macro probe step: "READ MACRO LIST: status 0x11 (Invalid
 * Command), 1 packet(s), payload 0 bytes: " or "… no response (timeout)".
 */
export function probeStepSummary(step) {
  const command = step.command;
  switch (step.outcome) {
    case 'timeout':
      return msg('device.session.probe.timeout', { command });
    case 'unexpected':
      return msg('device.session.probe.unexpected', { command, detail: step.detail ?? '' });
    case 'malformed':
      return msg('device.session.probe.malformed', { command, detail: step.detail ?? '' });
    case 'too-many':
      return msg('device.session.probe.tooMany', { command, max: step.packets.length });
    case 'empty':
      return msg('device.session.probe.empty', { command });
    case 'error':
      return msg('device.session.probe.error', { command, detail: step.detail ?? '' });
    default:
      return msg('device.session.probe.summary', {
        command,
        status: hex2(step.status),
        name: statusName(step.status),
        count: step.packets.length,
        bytes: step.payload.length,
        hex: toHex(step.payload),
      });
  }
}

/** Probe commands: only the read-only macro probe ever sends them. */
const PROBE_CMDS = new Set([R.READ_MACRO_LIST, R.READ_MACRO_DATA]);

/** Appends hex bytes to a dropped-bytes record (`null` or a hex string). */
function joinHex(record, hex) {
  if (!hex) return record;
  return record ? `${record} ${hex}` : hex;
}

/** Payload of a probe response: DATA without its leading index byte (00), as is otherwise. */
function probePayload(data) {
  return data.length && data[0] === 0 ? data.subarray(1) : data;
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function samePlan(a, b) {
  return (
    a.length === b.length &&
    a.every((c, i) => c.type === b[i].type && c.cmd === b[i].cmd && c.index === b[i].index && bytesEqual(c.data, b[i].data))
  );
}

/** Checks the exact ack of a write (§10.3). Returns the reason for a rejection, or null. */
function ackProblem(command, ack) {
  if (ack.type !== command.type || ack.cmd !== command.cmd) return msg('device.session.ack.typeCmd');
  if (ack.src !== ADDR.LEFT || ack.dst !== ADDR.HOST) return msg('device.session.ack.srcDst');
  if (ack.id !== 0) return msg('device.session.ack.id', { id: ack.id.toString(16) });
  if (ack.status !== 0) return `STATUS ${statusName(ack.status)}`;
  if (ack.data.length !== 1 || ack.data[0] !== command.index) return msg('device.session.ack.data', { hex: toHex(ack.data), index: command.index });
  return null;
}

export class Session {
  constructor(transport, { usbInfo = null, timing = {}, onLog = null, sleep = defaultSleep } = {}) {
    if (!transport || typeof transport.write !== 'function' || typeof transport.setOnData !== 'function') {
      throw localizedError(TypeError, 'errors.session.badTransport');
    }
    this.transport = transport;
    this.usbInfo = usbInfo;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.onLog = onLog;
    this.sleep = sleep;

    this._pending = null;
    this._draining = false;
    this._lastEnd = 0;
    this._chain = Promise.resolve();
    this._ops = 0;
    this._closed = false;
    this._closing = false;
    this._closePromise = null;
    this._writeEnabled = false;
    this._unreliable = false;
    /** Frames recorded during a macro probe (`{ dir, hex }`), or null. */
    this._capture = null;
    /**
     * Result of the last macro probe, or null. REMAP 0x1005/0x1007 frames are
     * only ever requested by the probe: once one has run, such a frame outside
     * a request is a late probe response, added to its dropped bytes instead
     * of counting as a transmission incident.
     */
    this._lastProbe = null;
    /** Bytes dropped by `_drainKeepingCounters`, or null. */
    this._drainSink = null;

    this._mediaEchoOk = false;
    this._fw = null;
    this._profile = null;
    this._activityTimeouts = null;
    this._readProblems = [msg('device.session.noRead')];
    this._writeLocked = false;
    this._counters = { unexpectedFrames: 0, keyscanEvents: 0, busyResponses: 0, drainedBytes: 0 };

    this.parser = new FrameParser({
      onFrame: (f) => this._onFrame(f),
      onDiscard: (bytes, reason) => this._event('warn', msg('device.session.events.discarded', { count: bytes.length, reason, hex: toHex(bytes) })),
    });
    transport.setOnData((chunk) => this._onData(chunk));
  }

  /** True while an operation or request is in progress (`beforeunload` guard). */
  get busy() {
    return this._ops > 0 || this._pending !== null;
  }

  get fw() {
    return this._fw;
  }

  get profile() {
    return this._profile;
  }

  get activityTimeouts() {
    return this._activityTimeouts ? this._activityTimeouts.slice() : null;
  }

  get readProblems() {
    return this._readProblems.slice();
  }

  get writeLocked() {
    return this._writeLocked;
  }

  /** True after a serial write that never completed (`writeTimeoutMs`). */
  get unreliable() {
    return this._unreliable;
  }

  /** Counters since the end of the `detect()` purge. */
  get stats() {
    return {
      framesReceived: this.parser.stats.frames,
      bytesDiscarded: this.parser.stats.bytesDiscarded,
      invalidFrames: this.parser.stats.invalidFrames,
      ...this._counters,
    };
  }

  _log(entry, { capture = true } = {}) {
    if (capture && this._capture && entry.kind === 'frame') this._capture.push({ dir: entry.dir, hex: entry.hex });
    if (this.onLog) {
      try {
        this.onLog({ ...entry, time: Date.now() });
      } catch {
        // a failing log must not break the session
      }
    }
  }

  _event(level, message) {
    this._log({ kind: 'event', level, message });
  }

  _onData(chunk) {
    const bytes = chunk instanceof Uint8Array ? chunk : Uint8Array.from(chunk);
    if (this._draining) {
      this._counters.drainedBytes += bytes.length;
      if (this._drainSink) this._drainSink.push(bytes);
      return;
    }
    this.parser.push(bytes);
  }

  _onFrame(f) {
    const keyscan = f.type === TYPE.SYSTEM && f.cmd === S.KEYSCAN_EVENT && f.src === ADDR.LEFT;
    // Key presses are not part of the probe exchange: kept out of its capture.
    this._log({ kind: 'frame', dir: 'K>H', hex: toHex(f.raw) }, { capture: !keyscan });
    if (keyscan) {
      this._counters.keyscanEvents++;
      return;
    }
    const p = this._pending;
    // A frame received before the request was actually sent cannot be its response.
    if (p && p.sent && f.type === p.type && f.cmd === p.cmd && f.src === ADDR.LEFT && f.dst === ADDR.HOST) {
      this._settle(p, null, f);
      return;
    }
    const hex = toHex(f.raw);
    if (this._lastProbe && f.type === TYPE.REMAP && PROBE_CMDS.has(f.cmd) && f.src === ADDR.LEFT && f.dst === ADDR.HOST) {
      // Late answer to one of the probe's own requests: dropped, not an incident.
      this._lastProbe.drained = joinHex(this._lastProbe.drained, hex);
      this._event('warn', msg('device.session.probe.lateDropped', { command: commandName(f.type, f.cmd), hex }));
      return;
    }
    this._counters.unexpectedFrames++;
    const [key, params] = !p
      ? ['device.session.events.unexpectedNoRequest', { hex }]
      : !p.sent
        ? ['device.session.events.unexpectedBeforeSend', { command: commandName(p.type, p.cmd), hex }]
        : ['device.session.events.unexpectedFrame', { type: typeName(p.type), command: commandName(p.type, p.cmd), hex }];
    this._event('warn', msg(key, params));
    if (p && p.strict) this._settle(p, new SessionError('unexpected-frame', key, params));
  }

  _settle(p, error, frame) {
    if (this._pending !== p) return;
    this._pending = null;
    clearTimeout(p.timer);
    this._lastEnd = Date.now();
    if (error) p.reject(error);
    else p.resolve(frame);
  }

  /**
   * Only path to `transport.write`: whitelist, framing, delays, log.
   * `pending`: the request the frame belongs to; if it was settled during the
   * delays (strict stray frame), nothing is sent.
   */
  async _send(frameObj, pending = null) {
    if (this._closed) throw new SessionError('closed', 'errors.session.closed');
    const ctx = {
      writeEnabled: this._writeEnabled,
      activityTimeouts: this._activityTimeouts,
      // From the last read: config types (content of config writes) and layer
      // list (content of WRITE LAYER LIST).
      ...writeContext(this._profile),
    };
    const frame = { id: 0, status: 0, ...frameObj, data: frameObj.data instanceof Uint8Array ? frameObj.data : Uint8Array.from(frameObj.data ?? []) };
    assertAllowed(frame, ctx);
    const raw = encodeFrame(frame);
    // Check the bytes actually sent too.
    assertAllowed(decodeFrame(raw), ctx);
    const wait = this._lastEnd + this.timing.interCommandMs - Date.now();
    if (wait > 0) await this.sleep(wait);
    if (this.timing.preWriteMs > 0) await this.sleep(this.timing.preWriteMs);
    if (pending && this._pending !== pending) throw new SessionError('aborted', 'errors.session.aborted');
    if (pending) pending.sent = true;
    this._log({ kind: 'frame', dir: 'H>K', hex: toHex(raw) });
    await this._write(raw);
    return raw;
  }

  /** Time-bounded `transport.write`: a never-ending write makes the session unreliable. */
  async _write(raw) {
    if (this._unreliable) throw new SessionError('unreliable', 'errors.session.unreliable');
    const ms = this.timing.writeTimeoutMs;
    const write = Promise.resolve().then(() => this.transport.write(raw));
    write.catch(() => {}); // an abandoned write must not throw later
    if (!(ms > 0) || !Number.isFinite(ms)) return write;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new SessionError('write-timeout', 'errors.session.writeTimeout', { ms })), ms);
    });
    try {
      await Promise.race([write, timeout]);
    } catch (e) {
      if (e instanceof SessionError && e.kind === 'write-timeout') {
        this._unreliable = true;
        this._writeLocked = true;
        this._event('error', msg('device.session.events.writeTimeoutLocked', { error: errText(e) }));
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
    return undefined;
  }

  /** Sends a request and waits for the response with the same TYPE/CMD from the Left. */
  async _request(frameObj, { strict = false, timeoutMs = this.timing.responseTimeoutMs } = {}) {
    if (this._pending) throw new SessionError('busy', 'errors.session.requestInFlight');
    let p;
    const done = new Promise((resolve, reject) => {
      p = { type: frameObj.type, cmd: frameObj.cmd, strict, sent: false, resolve, reject, timer: null };
    });
    // Rejections are handled by the caller; avoids a transient unhandled rejection.
    done.catch(() => {});
    this._pending = p;
    try {
      await this._send(frameObj, p);
    } catch (e) {
      this._settle(p, e);
      return done;
    }
    if (this._pending === p) {
      p.timer = setTimeout(() => {
        this._event('warn', msg('device.session.events.noResponse', { command: commandName(p.type, p.cmd), ms: timeoutMs }));
        this._settle(p, new SessionError('timeout', 'errors.session.timeout', { command: commandName(p.type, p.cmd) }));
      }, timeoutMs);
    }
    return done;
  }

  _system(cmd, data = new Uint8Array(0), opts) {
    return this._request({ src: ADDR.HOST, dst: ADDR.LEFT, type: TYPE.SYSTEM, cmd, data }, opts);
  }

  /** Serialises public operations; `close()` waits for the last one. */
  _exclusive(fn) {
    if (this._closed || this._closing) return Promise.reject(new SessionError('closed', 'errors.session.closed'));
    this._ops++;
    const run = this._chain.then(fn);
    this._chain = run.then(
      () => {},
      () => {},
    );
    return run.finally(() => {
      this._ops--;
    });
  }

  /**
   * Drops everything that arrives for `drainMs`, then resets the parser and
   * the counters. Only before any read (detection).
   */
  async _purge(why) {
    this._event('info', msg('device.session.events.purge', { why }));
    this._draining = true;
    try {
      if (this.timing.drainMs > 0) await this.sleep(this.timing.drainMs);
    } finally {
      this._draining = false;
    }
    this.parser.reset();
    this.parser.resetStats();
    const drained = this._counters.drainedBytes;
    this._counters = { unexpectedFrames: 0, keyscanEvents: 0, busyResponses: 0, drainedBytes: drained };
  }

  /**
   * Drops everything that arrives for `ms`, then clears the parser buffer.
   * Unlike `_purge`, the counters are kept (incidents still block writing).
   * Returns the dropped bytes.
   */
  async _drainKeepingCounters(ms) {
    const sink = [];
    this._draining = true;
    this._drainSink = sink;
    try {
      if (ms > 0) await this.sleep(ms);
    } finally {
      this._draining = false;
      this._drainSink = null;
    }
    const pending = this.parser.buf.slice();
    this.parser.reset();
    return concat([pending, ...sink]);
  }

  detect() {
    return this._exclusive(async () => {
      await this._purge(msg('device.session.events.detection'));

      let echo = null;
      for (let attempt = 1; attempt <= MAX_MEDIA_ID_TRIES && !echo; attempt++) {
        try {
          echo = await this._system(S.MEDIA_ID_REQUEST);
        } catch (e) {
          if (e.kind !== 'timeout') throw e;
          this._event('warn', msg('device.session.events.mediaIdNoResponse', { attempt, max: MAX_MEDIA_ID_TRIES }));
          // A late echo would shift every following response: drop it.
          if (attempt < MAX_MEDIA_ID_TRIES) await this._purge(msg('device.session.events.detectionRetry'));
        }
      }
      if (!echo) throw new SessionError('not-detected', 'errors.session.noEcho');
      if (!bytesEqual(echo.raw, MEDIA_ID_ECHO)) {
        throw new SessionError('not-detected', 'errors.session.badEcho', { hex: toHex(echo.raw) });
      }
      this._mediaEchoOk = true;

      const fwResp = await this._system(S.GET_FW_VERSION);
      if (fwResp.status !== 0 || fwResp.len !== 7) {
        throw new SessionError('bad-response', 'errors.session.fwResponse', { hex: toHex(fwResp.raw) });
      }
      this._fw = fwToString(fwResp.data);
      this._event('info', msg('device.session.events.detected', { fw: this._fw }));
      return { side: 'left', fw: this._fw };
    });
  }

  /** One multi-packet REMAP read (§6.1), retried on Busy. */
  async _readBlock(cmd, index) {
    for (let attempt = 0; attempt <= MAX_BUSY_RETRIES; attempt++) {
      const packets = [];
      let status = 0;
      let busy = false;
      for (;;) {
        const resp = await this._request({ src: ADDR.HOST, dst: ADDR.LEFT, type: TYPE.REMAP, cmd, status, data: new Uint8Array([index]) });
        if (resp.status === STATUS.BUSY) {
          this._counters.busyResponses++;
          busy = true;
          break;
        }
        if (resp.status !== STATUS.OK && resp.status !== STATUS.CONTINUE) {
          throw new SessionError('read-error', 'errors.session.readStatus', { command: commandName(TYPE.REMAP, cmd), index, status: statusName(resp.status) });
        }
        packets.push({ id: resp.id, status: resp.status, data: resp.data });
        if (resp.status === STATUS.OK) return { cmd, index, packets };
        if (packets.length >= MAX_PACKETS) throw new SessionError('read-error', 'errors.session.tooManyPackets', { command: commandName(TYPE.REMAP, cmd), index });
        status = STATUS.CONTINUE;
      }
      if (busy && attempt < MAX_BUSY_RETRIES) {
        this._event('warn', msg('device.session.events.busyRetry', { command: commandName(TYPE.REMAP, cmd), index, attempt: attempt + 1, max: MAX_BUSY_RETRIES }));
      }
    }
    throw new SessionError('busy', 'errors.session.keyboardBusy', { command: commandName(TYPE.REMAP, cmd), index, tries: MAX_BUSY_RETRIES });
  }

  /** REMAP read sequence §8 (without the activity timeouts). */
  async _readRemap() {
    const blocks = [];
    const read = async (cmd, index) => {
      const b = await this._readBlock(cmd, index);
      blocks.push(b);
      return b;
    };
    const indices = (b) => parseList(joinPackets(b.packets, b.index).stream).map((e) => e.index);
    const layers = indices(await read(R.READ_LAYER_LIST, 0));
    for (const i of layers) await read(R.READ_LAYER_DATA, i);
    const configs = indices(await read(R.READ_MODULE_CONFIG_LIST, 0));
    for (const i of configs) await read(R.READ_MODULE_CONFIG_DATA, i);
    for (const i of layers) await read(R.READ_LED_MAP_DATA, i);
    return blocks;
  }

  async _getActivityTimeouts() {
    const resp = await this._system(S.GET_ACTIVITY_TIMEOUTS);
    if (resp.status !== 0 || resp.data.length !== 12) {
      throw new SessionError('bad-response', 'errors.session.timeoutsResponse', { hex: toHex(resp.raw) });
    }
    return resp.data.slice();
  }

  _adoptRead(blocks, activityTimeouts) {
    const profile = profileFromReadBlocks({ fw: this._fw, blocks, activityTimeouts });
    this._profile = profile;
    this._readProblems = checkCleanRead(profile, { ...this.stats, blocks });
    if (this._readProblems.length) this._event('warn', msg('device.session.events.readImproper', { problems: joinMsgs(this._readProblems) }));
    return profile;
  }

  readProfile() {
    return this._exclusive(async () => {
      if (!this._fw) throw new SessionError('not-detected', 'errors.session.detectFirst');
      this._profile = null;
      this._readProblems = [msg('device.session.readInProgress')];
      const blocks = await this._readRemap();
      const timeouts = await this._getActivityTimeouts();
      this._activityTimeouts = timeouts;
      const profile = this._adoptRead(blocks, timeouts);
      this._event('info', msg('device.session.events.profileRead', { layers: profile.layers.length, configs: profile.moduleConfigs.length }));
      return profile;
    });
  }

  /**
   * One step of the macro probe: a multi-packet REMAP read of index 0, as
   * `_readBlock` but never retried. Never throws: any other error (write
   * timeout, closed port) ends the step with the `error` outcome.
   */
  async _probeRead(cmd, { timeoutMs, maxPackets }) {
    const step = { command: commandName(TYPE.REMAP, cmd), cmd, outcome: 'ok', status: null, packets: [], payload: new Uint8Array(0) };
    const parts = [];
    let status = STATUS.OK;
    try {
      for (;;) {
        const resp = await this._request({ src: ADDR.HOST, dst: ADDR.LEFT, type: TYPE.REMAP, cmd, status, data: new Uint8Array([0]) }, { strict: true, timeoutMs });
        const prev = step.packets.at(-1);
        step.packets.push({ id: resp.id, status: resp.status, hex: toHex(resp.raw) });
        step.status = resp.status;
        parts.push(probePayload(resp.data));
        if (resp.status !== STATUS.OK && resp.status !== STATUS.CONTINUE) {
          step.outcome = 'status';
          break;
        }
        if (!prev && resp.status === STATUS.OK && resp.data.length === 0) {
          // Single final packet without any DATA: an empty answer, not a malformed one.
          step.outcome = 'empty';
          break;
        }
        // IDs count down to 0 (same rule as `joinPackets`): N-1, N-2, …, 0.
        if (prev && resp.id !== prev.id - 1) {
          step.outcome = 'malformed';
          step.detail = msg('protocol.packets.wrongId', { packet: step.packets.length - 1, got: hex2(resp.id), expected: hex2((prev.id - 1) & 0xff) });
          break;
        }
        if (resp.status === STATUS.CONTINUE && resp.id === 0) {
          step.outcome = 'malformed';
          step.detail = msg('device.session.probe.continueIdZero');
          break;
        }
        if (resp.data.length === 0 || resp.data[0] !== 0) {
          step.outcome = 'malformed';
          step.detail = msg('device.session.probe.badIndex', { hex: toHex(resp.data.subarray(0, 1)) });
          break;
        }
        if (resp.status === STATUS.OK) break;
        if (step.packets.length >= maxPackets) {
          step.outcome = 'too-many';
          break;
        }
        status = STATUS.CONTINUE;
      }
    } catch (e) {
      const known = e instanceof SessionError && (e.kind === 'timeout' || e.kind === 'unexpected-frame');
      step.outcome = !known ? 'error' : e.kind === 'timeout' ? 'timeout' : 'unexpected';
      if (step.outcome !== 'timeout') step.detail = errText(e);
    }
    step.payload = concat(parts);
    step.summary = probeStepSummary(step);
    this._event(step.outcome === 'ok' ? 'info' : 'warn', step.summary);
    return step;
  }

  probeMacros({ timeoutMs = MACRO_PROBE.timeoutMs, maxPackets = MACRO_PROBE.maxPackets, drainMs = MACRO_PROBE.drainMs } = {}) {
    return this._exclusive(async () => {
      if (!this._fw) throw new SessionError('not-detected', 'errors.session.detectFirst');
      if (!this._profile) throw new SessionError('not-read', 'errors.session.probeReadFirst');
      const result = { steps: [], dataSent: false, frames: [], drained: null, writeStateChanged: false };
      const before = this._writeStateKey();
      this._capture = result.frames;
      this._lastProbe = result;
      try {
        this._event('info', msg('device.session.probe.start'));
        const list = await this._probeRead(R.READ_MACRO_LIST, { timeoutMs, maxPackets });
        result.steps.push(list);
        if (list.outcome === 'ok' && list.payload.length > 0) {
          result.dataSent = true;
          result.steps.push(await this._probeRead(R.READ_MACRO_DATA, { timeoutMs, maxPackets }));
        } else {
          this._event('info', msg('device.session.probe.dataSkipped'));
        }
        if (!this._closed && result.steps.some((s) => s.outcome !== 'ok' && s.outcome !== 'empty')) {
          // A late response must not be taken for the answer to a later request.
          const dropped = await this._drainKeepingCounters(drainMs);
          const hex = toHex(dropped);
          result.drained = joinHex(result.drained, hex) ?? '';
          this._event('info', msg('device.session.probe.drained', { count: dropped.length, hex }));
        }
        result.writeStateChanged = this._writeStateKey() !== before;
        if (result.writeStateChanged) this._event('warn', msg('device.session.probe.doneBlocked'));
        else this._event('info', msg('device.session.probe.done'));
      } finally {
        this._capture = null;
      }
      return result;
    });
  }

  /** Incident counters and write blockers, as a comparable string. */
  _writeStateKey() {
    const s = this.stats;
    return JSON.stringify([s.bytesDiscarded, s.invalidFrames, s.unexpectedFrames, this._unreliable, this._writeLocked, this.writeBlockers().map(String)]);
  }

  /** Reasons that forbid writing (empty list = writing allowed). */
  writeBlockers() {
    const b = [];
    if (this._closed) b.push(msg('device.session.blockers.closed'));
    if (this.usbInfo?.usbProductId !== NAYA_CREATE_PID) b.push(msg('device.session.blockers.pid'));
    if (this.usbInfo?.usbVendorId !== undefined && this.usbInfo.usbVendorId !== NAYA_CREATE_VID) {
      b.push(msg('device.session.blockers.vid', { vid: this.usbInfo.usbVendorId.toString(16) }));
    }
    if (!this._mediaEchoOk) b.push(msg('device.session.blockers.mediaEcho'));
    if (this._fw !== WRITABLE_FW) b.push(msg('device.session.blockers.firmware', { fw: this._fw ?? msg('device.session.blockers.unknownFirmware'), writable: WRITABLE_FW }));
    if (!this._profile) b.push(msg('device.session.blockers.noRead'));
    b.push(...this._readProblems.map((p) => msg('device.session.blockers.read', { problem: p })));
    const s = this.stats;
    if (s.bytesDiscarded || s.invalidFrames || s.unexpectedFrames) b.push(msg('device.session.blockers.transmission'));
    if (this._unreliable) b.push(msg('device.session.blockers.unreliable'));
    if (this._writeLocked) b.push(msg('device.session.blockers.locked'));
    const seen = new Set();
    return b.filter((m) => !seen.has(String(m)) && seen.add(String(m)));
  }

  canWrite() {
    return this.writeBlockers().length === 0;
  }

  flash(plan, { target = null, simulate = false } = {}) {
    if (simulate) {
      return Promise.resolve().then(() => ({
        ok: true,
        simulated: true,
        frames: planToFrames(plan, this._planContext()).map((f) => toHex(f)),
        followUp: this._simulatedFollowUp(plan),
        written: [],
        failure: null,
        verification: null,
        readback: null,
        activityTimeouts: null,
        profile: null,
      }));
    }
    return this._exclusive(() => this._flash(plan, target));
  }

  _planContext() {
    return writeContext(this._profile);
  }

  /** Frame sent after an identical readback (none for an empty plan). */
  _simulatedFollowUp(plan) {
    if (!plan.length) return null;
    const t = this._activityTimeouts;
    if (!t) return { description: msg('device.session.followUpUnavailable', { description: FOLLOW_UP_DESCRIPTION }), frame: null };
    return { description: FOLLOW_UP_DESCRIPTION, frame: toHex(activityTimeoutsFrame(t)) };
  }

  /** After a failure that leaves the keyboard state unknown: no plan possible any more. */
  _forgetProfile(why) {
    this._writeLocked = true;
    this._profile = null;
    this._readProblems = [why];
  }

  async _flash(plan, target) {
    const blockers = this.writeBlockers();
    if (blockers.length) throw new SessionError('write-not-allowed', 'errors.session.writeForbidden', { blockers: joinMsgs(blockers) });
    if (!target) throw new SessionError('bad-plan', 'errors.session.targetRequired');
    planToFrames(plan, this._planContext()); // shape and whitelist, before sending anything
    if (!samePlan(plan, diffToWritePlan(this._profile, target))) {
      throw new SessionError('bad-plan', 'errors.session.planMismatch');
    }
    const report = {
      ok: false,
      simulated: false,
      written: [],
      failure: null,
      verification: null,
      readback: null,
      activityTimeouts: null,
      profile: null,
    };
    if (plan.length === 0) {
      report.ok = true;
      report.profile = this._profile;
      this._event('info', msg('device.session.events.nothingToWrite'));
      return report;
    }

    for (let i = 0; i < plan.length; i++) {
      const command = plan[i];
      let ack = null;
      let reason = null;
      this._writeEnabled = true;
      try {
        ack = await this._request(writeFrameObject(command), { strict: true });
      } catch (e) {
        reason = errText(e);
      } finally {
        this._writeEnabled = false;
      }
      if (ack) reason = ackProblem(command, ack);
      report.written.push({ description: command.descriptionMsg ?? command.description, frame: toHex(encodeFrame(writeFrameObject(command))), ack: ack ? toHex(ack.raw) : null });
      if (reason) {
        // Stop immediately: no more writes in this session.
        this._writeLocked = true;
        report.failure = { command: i, description: command.descriptionMsg ?? command.description, reason };
        this._event('error', msg('device.session.events.writeRefused', { description: command.descriptionMsg ?? command.description, reason }));
        if (this._unreliable) {
          // The transport no longer responds: a readback would only pile up timeouts.
          this._forgetProfile(msg('device.session.unknownAfterInterrupt'));
          report.readback = { differences: null, error: msg('device.session.readbackUnreliable') };
          return report;
        }
        try {
          const blocks = await this._readRemap();
          const readback = this._adoptRead(blocks, this._activityTimeouts);
          report.readback = { differences: compareProfiles(target, readback) };
          report.profile = readback;
        } catch (e) {
          this._forgetProfile(msg('device.session.readbackAfterFailure'));
          report.readback = { differences: null, error: errText(e) };
        }
        return report;
      }
    }

    // Full readback and byte-for-byte comparison (§10.2, step 7).
    // The writes have been acked: a failure here must not throw (the in-memory
    // profile would be stale), it yields a failure report.
    let readback;
    try {
      const blocks = await this._readRemap();
      readback = this._adoptRead(blocks, this._activityTimeouts);
    } catch (e) {
      this._forgetProfile(msg('device.session.readbackAfterFlash', { error: errText(e) }));
      report.verification = { identical: false, differences: null, problems: this.readProblems, error: errText(e) };
      this._event('error', msg('device.session.events.readbackImpossible', { error: errText(e) }));
      return report;
    }
    // Second slot set (0x52-0x9B, all none) added by the keyboard to a written
    // layer (§9.2, observed 2026-11-30): accepted only if, without those
    // records, the read-back equals the target byte for byte. The full
    // read-back (with them) stays the new reference.
    const { differences, addedSecondSlots } = verifyReadback(target, readback);
    report.profile = readback;
    report.verification = { identical: differences.length === 0, differences, problems: this.readProblems, addedSecondSlots };
    if (differences.length || this._readProblems.length) {
      this._writeLocked = true;
      this._event('error', msg('device.session.events.readbackMismatch'));
      return report;
    }
    for (const { layer, indices } of addedSecondSlots) {
      const from = `0x${hex2(indices[0])}`;
      const to = `0x${hex2(indices[indices.length - 1])}`;
      this._event('info', msg('device.session.events.secondSlotsAdded', { layer, count: indices.length, from, to }));
    }

    // SET then GET ACTIVITY TIMEOUTS with the 12 bytes read (§10.2, steps 8-9).
    let after;
    try {
      let set;
      this._writeEnabled = true;
      try {
        set = await this._system(S.SET_ACTIVITY_TIMEOUTS, this._activityTimeouts, { strict: true });
      } finally {
        this._writeEnabled = false;
      }
      if (set.status !== 0 || set.data.length !== 0) throw new SessionError('bad-response', 'errors.session.unexpectedResponse', { hex: toHex(set.raw) });
      after = await this._getActivityTimeouts();
    } catch (e) {
      this._writeLocked = true;
      report.activityTimeouts = { set: false, readBack: null, unchanged: false, error: errText(e) };
      this._event('error', msg('device.session.events.timeoutsFailed', { error: errText(e) }));
      return report;
    }
    const unchanged = bytesEqual(after, this._activityTimeouts);
    report.activityTimeouts = { set: true, readBack: toHex(after), unchanged };
    if (!unchanged) {
      this._writeLocked = true;
      this._event('error', msg('device.session.events.timeoutsChanged'));
      return report;
    }
    readback.activityTimeouts = after;
    report.ok = true;
    this._event('info', msg('device.session.events.flashDone', { count: plan.length }));
    return report;
  }

  close() {
    if (!this._closePromise) this._closePromise = this._close();
    return this._closePromise;
  }

  async _close() {
    this._closing = true;
    await this._chain;
    this._closed = true;
    if (typeof this.transport.close !== 'function') return;
    // A stuck transport (never-ending write) must not prevent closing.
    const ms = this.timing.writeTimeoutMs;
    const closing = Promise.resolve().then(() => this.transport.close());
    if (!(ms > 0) || !Number.isFinite(ms)) return closing;
    let timer;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), ms);
    });
    try {
      const r = await Promise.race([closing, timedOut]);
      if (r === 'timeout') {
        closing.catch(() => {});
        this._event('warn', msg('device.session.events.closeTimeout', { ms }));
      }
    } finally {
      clearTimeout(timer);
    }
    return undefined;
  }
}
