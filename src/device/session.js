/**
 * @module device/session
 *
 * Dialogue avec la moitié Left d'un clavier Naya Create au-dessus d'un
 * transport abstrait (Web Serial dans le navigateur, faux clavier en test).
 *
 * Interface exacte du transport (`Transport`) :
 * ```
 * {
 *   write(bytes: Uint8Array): Promise<void>,   // envoie une trame entière
 *   setOnData(cb: (chunk: Uint8Array) => void): void, // octets reçus, en morceaux quelconques
 *   close(): Promise<void>,
 * }
 * ```
 * Le transport Web Serial ouvrira le port (DTR actif, le débit n'a sans doute
 * pas d'importance, §1), lira `port.readable` en boucle vers `cb`, et passera
 * `port.getInfo()` (`{ usbVendorId, usbProductId }`) comme `usbInfo`.
 *
 * Règles appliquées (PROTOCOL.md §1, §7, §8, §10, §11) :
 * - une seule requête en vol ; 15 ms avant chaque écriture et ~25 ms entre deux
 *   commandes ; délai de réponse 1,5 s (tout est réglable par `timing`) ;
 * - une trame n'est prise pour la réponse d'une requête qu'une fois la requête
 *   réellement envoyée (`sent`) ; avant, elle est inattendue ;
 * - `transport.write` est bornée par `writeTimeoutMs` (3 s) : au-delà, la session
 *   est marquée non fiable, l'écriture est verrouillée et `close()` aboutit quand même ;
 * - toute trame sortante passe par `whitelist.assertAllowed` puis `encodeFrame`
 *   (méthode `_send`, seul chemin vers `transport.write`) ;
 * - une réponse dont TYPE/CMD/SRC/DST ne correspondent pas à la requête en vol
 *   est une trame inattendue : comptée, elle rend la session impropre à
 *   l'écriture ; pendant un flash, elle arrête tout. KEYSCAN EVENT (FE 0x1009)
 *   est ignoré mais compté ;
 * - les octets qui traînent au début de `detect()` (~200 ms), et après chaque
 *   MEDIA ID sans réponse, sont jetés et les compteurs remis à zéro ensuite :
 *   seuls comptent les incidents postérieurs.
 *
 * API publique :
 * - `new Session(transport, { usbInfo?, timing?, onLog?, sleep? })`
 *   - `onLog(entry)` : `{ kind: 'frame', dir: 'H>K'|'K>H', hex, time }` pour
 *     chaque trame, ou `{ kind: 'event', level: 'info'|'warn'|'error', message, time }`.
 *   - `timing` : `{ preWriteMs: 15, interCommandMs: 25, responseTimeoutMs: 1500, drainMs: 200, writeTimeoutMs: 3000 }`.
 * - `detect() → Promise<{ side: 'left', fw }>` : MEDIA ID (3 essais, écho exact
 *   exigé) puis GET FW VERSION.
 * - `readProfile() → Promise<Profile>` : séquence §8 puis GET ACTIVITY TIMEOUTS.
 *   `readProblems` donne ensuite les écarts à une lecture propre.
 * - `canWrite() → boolean` et `writeBlockers() → string[]`.
 * - `flash(plan, { target, simulate = false }) → Promise<FlashReport>` :
 *   `target` (le profil visé, celui d'où vient le plan) est obligatoire pour un
 *   flash réel : le plan est recalculé depuis la dernière lecture et doit être
 *   identique. En simulation, renvoie les trames exactes sans rien envoyer,
 *   dont la trame SET ACTIVITY TIMEOUTS qui suit un flash réel (`followUp`).
 *   Un flash qui a commencé à écrire ne lève plus : il renvoie un rapport
 *   (`ok: false` en cas d'échec, y compris si la relecture finale échoue ;
 *   `profile` devient alors null et l'écriture reste verrouillée).
 * - `close() → Promise<void>` : attend la fin de l'opération en cours ; deux
 *   appels renvoient la même promesse.
 * - Lecture seule : `busy`, `fw`, `profile`, `activityTimeouts`, `stats`,
 *   `readProblems`, `writeLocked`, `unreliable`.
 * - `planToFrames(plan, { moduleConfigTypes, layerListEntries }?) → Uint8Array[]` : trames d'un plan
 *   (mêmes fonctions que le flash). `moduleConfigTypes` (`Map<config, type>`, voir
 *   `model/module-settings`) est requis dès que le plan écrit une config de module ;
 *   `layerListEntries` (entrées de la liste des couches lue, `profile.layerList.entries`)
 *   dès qu'il écrit la liste des couches (effet LED d'une couche).
 * - `writeContext(profile) → { moduleConfigTypes, layerListEntries }` : contexte de
 *   liste blanche d'un plan calculé depuis la lecture `profile`.
 * - `activityTimeoutsFrame(timeouts) → Uint8Array` : trame SET ACTIVITY TIMEOUTS
 *   (liste blanche comprise).
 * - Constantes : `DEFAULT_TIMING`, `WRITABLE_FW` ('0.3.41.0'), `NAYA_CREATE_VID` (0x37D1),
 *   `NAYA_CREATE_PID` (0x0064), `MEDIA_ID_ECHO`, `FOLLOW_UP_DESCRIPTION`.
 *   Erreurs : `SessionError` (champ `code`).
 *
 * `FlashReport = { ok, simulated, frames?, followUp?: { description, frame: hex | null },
 *   written: [{ description, frame, ack }],
 *   failure: null | { command, description, reason }, verification: null |
 *   { identical, differences: Difference[] | null, problems, error? },
 *   readback: null | { differences, error? },
 *   activityTimeouts: null | { set, readBack, unchanged }, profile }`.
 */

import { bytesEqual, fromHex, toHex } from '../protocol/bytes.js';
import { ADDR, CMD, FrameParser, STATUS, TYPE, commandName, decodeFrame, encodeFrame, statusName, typeName } from '../protocol/frame.js';
import { assertAllowed } from '../protocol/whitelist.js';
import { joinPackets, parseList } from '../protocol/records.js';
import { checkCleanRead, compareProfiles, diffToWritePlan, fwToString, profileFromReadBlocks } from '../model/profile.js';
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
/** Seule version de firmware observée (PROTOCOL.md) : toute autre reste en lecture seule. */
export const WRITABLE_FW = '0.3.41.0';
/** VID USB des claviers Naya Create. */
export const NAYA_CREATE_VID = 0x37d1;
/** PID USB attendu pour la moitié Left. */
export const NAYA_CREATE_PID = 0x0064;
/** Libellé de la trame qui suit les écritures d'un flash réel (§10.2, étapes 8-9). */
export const FOLLOW_UP_DESCRIPTION = msg('device.session.followUp');
/** Écho exact de MEDIA ID REQUEST par le Left (§7.1). */
export const MEDIA_ID_ECHO = fromHex('aa 50 00 00 fe 03 10 01 00 11 04');

const MAX_MEDIA_ID_TRIES = 3;
const MAX_BUSY_RETRIES = 3;
const MAX_PACKETS = 256;
const R = CMD.REMAP;
const S = CMD.SYSTEM;

export class SessionError extends Error {
  /** `kind` : nature de l'erreur ('timeout', 'closed'…) ; `code` : clé du texte traduisible. */
  constructor(kind, key, params = {}) {
    super(translate('en', key, params));
    this.name = 'SessionError';
    this.kind = kind;
    localize(this, key, params);
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Objet trame d'une commande d'écriture du plan. */
function writeFrameObject(command) {
  if (!command || command.type !== TYPE.REMAP || !(command.data instanceof Uint8Array)) {
    throw new SessionError('bad-plan', 'errors.session.badCommand');
  }
  if (command.data[0] !== command.index) throw new SessionError('bad-plan', 'errors.session.dataIndex');
  return { src: ADDR.HOST, dst: ADDR.LEFT, id: 0, type: command.type, cmd: command.cmd, status: 0, data: command.data };
}

/** Contexte de liste blanche d'un plan calculé depuis la lecture `profile`. */
export function writeContext(profile) {
  return {
    moduleConfigTypes: profile ? moduleConfigTypes(profile) : null,
    layerListEntries: profile ? profile.layerList.entries : null,
  };
}

/** Trames exactes d'un plan d'écriture (liste blanche comprise). */
export function planToFrames(plan, { moduleConfigTypes: types = null, layerListEntries = null } = {}) {
  if (!Array.isArray(plan)) throw new SessionError('bad-plan', 'errors.session.planArray');
  return plan.map((c) => {
    const f = writeFrameObject(c);
    assertAllowed(f, { writeEnabled: true, moduleConfigTypes: types, layerListEntries });
    return encodeFrame(f);
  });
}

/** Trame SET ACTIVITY TIMEOUTS avec les 12 octets lus (liste blanche comprise). */
export function activityTimeoutsFrame(timeouts) {
  const f = { src: ADDR.HOST, dst: ADDR.LEFT, id: 0, type: TYPE.SYSTEM, cmd: S.SET_ACTIVITY_TIMEOUTS, status: 0, data: timeouts };
  assertAllowed(f, { writeEnabled: true, activityTimeouts: timeouts });
  return encodeFrame(f);
}

function samePlan(a, b) {
  return (
    a.length === b.length &&
    a.every((c, i) => c.type === b[i].type && c.cmd === b[i].cmd && c.index === b[i].index && bytesEqual(c.data, b[i].data))
  );
}

/** Vérifie l'accusé exact d'une écriture (§10.3). Renvoie la raison d'un rejet, ou null. */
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

  // -------------------------------------------------------------------------
  // État exposé
  // -------------------------------------------------------------------------

  /** Vrai tant qu'une opération ou une requête est en cours (garde `beforeunload`). */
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

  /** Vrai après une écriture série restée sans fin (`writeTimeoutMs`). */
  get unreliable() {
    return this._unreliable;
  }

  /** Compteurs depuis la fin de la purge de `detect()`. */
  get stats() {
    return {
      framesReceived: this.parser.stats.frames,
      bytesDiscarded: this.parser.stats.bytesDiscarded,
      invalidFrames: this.parser.stats.invalidFrames,
      ...this._counters,
    };
  }

  // -------------------------------------------------------------------------
  // Réception
  // -------------------------------------------------------------------------

  _log(entry) {
    if (this.onLog) {
      try {
        this.onLog({ ...entry, time: Date.now() });
      } catch {
        // un journal défaillant ne doit pas casser la session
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
      return;
    }
    this.parser.push(bytes);
  }

  _onFrame(f) {
    this._log({ kind: 'frame', dir: 'K>H', hex: toHex(f.raw) });
    if (f.type === TYPE.SYSTEM && f.cmd === S.KEYSCAN_EVENT && f.src === ADDR.LEFT) {
      this._counters.keyscanEvents++;
      return;
    }
    const p = this._pending;
    // Une trame reçue avant l'envoi effectif de la requête ne peut pas en être la réponse.
    if (p && p.sent && f.type === p.type && f.cmd === p.cmd && f.src === ADDR.LEFT && f.dst === ADDR.HOST) {
      this._settle(p, null, f);
      return;
    }
    this._counters.unexpectedFrames++;
    const hex = toHex(f.raw);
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

  // -------------------------------------------------------------------------
  // Émission
  // -------------------------------------------------------------------------

  /**
   * Seul chemin vers `transport.write` : liste blanche, cadrage, délais, journal.
   * `pending` : requête à laquelle la trame appartient ; si elle a été réglée
   * pendant les délais (trame parasite stricte), rien n'est envoyé.
   */
  async _send(frameObj, pending = null) {
    if (this._closed) throw new SessionError('closed', 'errors.session.closed');
    const ctx = {
      writeEnabled: this._writeEnabled,
      activityTimeouts: this._activityTimeouts,
      // D'après la dernière lecture : types des configs (contenu des écritures de
      // configs) et liste des couches (contenu de WRITE LAYER LIST).
      ...writeContext(this._profile),
    };
    const frame = { id: 0, status: 0, ...frameObj, data: frameObj.data instanceof Uint8Array ? frameObj.data : Uint8Array.from(frameObj.data ?? []) };
    assertAllowed(frame, ctx);
    const raw = encodeFrame(frame);
    // Contrôle sur les octets réellement envoyés.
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

  /** `transport.write` bornée dans le temps : une écriture sans fin rend la session non fiable. */
  async _write(raw) {
    if (this._unreliable) throw new SessionError('unreliable', 'errors.session.unreliable');
    const ms = this.timing.writeTimeoutMs;
    const write = Promise.resolve().then(() => this.transport.write(raw));
    write.catch(() => {}); // une écriture abandonnée ne doit pas lever plus tard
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

  /** Envoie une requête et attend la réponse de même TYPE/CMD venant du Left. */
  async _request(frameObj, { strict = false } = {}) {
    if (this._pending) throw new SessionError('busy', 'errors.session.requestInFlight');
    let p;
    const done = new Promise((resolve, reject) => {
      p = { type: frameObj.type, cmd: frameObj.cmd, strict, sent: false, resolve, reject, timer: null };
    });
    this._pending = p;
    try {
      await this._send(frameObj, p);
    } catch (e) {
      this._settle(p, e);
      return done;
    }
    if (this._pending === p) {
      p.timer = setTimeout(() => {
        this._event('warn', msg('device.session.events.noResponse', { command: commandName(p.type, p.cmd), ms: this.timing.responseTimeoutMs }));
        this._settle(p, new SessionError('timeout', 'errors.session.timeout', { command: commandName(p.type, p.cmd) }));
      }, this.timing.responseTimeoutMs);
    }
    return done;
  }

  _system(cmd, data = new Uint8Array(0), opts) {
    return this._request({ src: ADDR.HOST, dst: ADDR.LEFT, type: TYPE.SYSTEM, cmd, data }, opts);
  }

  /** Sérialise les opérations publiques ; `close()` attend la dernière. */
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

  // -------------------------------------------------------------------------
  // Détection
  // -------------------------------------------------------------------------

  /**
   * Jette pendant `drainMs` tout ce qui arrive, puis remet le parseur et les
   * compteurs à zéro. Seulement avant toute lecture (détection).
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
          // Un écho tardif décalerait toutes les réponses suivantes : on le jette.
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

  // -------------------------------------------------------------------------
  // Lecture
  // -------------------------------------------------------------------------

  /** Une lecture REMAP multi-paquets (§6.1), avec réessai sur Busy. */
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

  /** Séquence de lecture REMAP §8 (sans les délais d'activité). */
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

  // -------------------------------------------------------------------------
  // Écriture
  // -------------------------------------------------------------------------

  /** Raisons qui interdisent l'écriture (liste vide = écriture permise). */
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

  /** Contexte de liste blanche d'un plan : types des configs et liste des couches de la dernière lecture. */
  _planContext() {
    return writeContext(this._profile);
  }

  /** Trame envoyée après une relecture identique (aucune pour un plan vide). */
  _simulatedFollowUp(plan) {
    if (!plan.length) return null;
    const t = this._activityTimeouts;
    if (!t) return { description: msg('device.session.followUpUnavailable', { description: FOLLOW_UP_DESCRIPTION }), frame: null };
    return { description: FOLLOW_UP_DESCRIPTION, frame: toHex(activityTimeoutsFrame(t)) };
  }

  /** Après un échec qui laisse l'état du clavier inconnu : plus aucun plan possible. */
  _forgetProfile(why) {
    this._writeLocked = true;
    this._profile = null;
    this._readProblems = [why];
  }

  async _flash(plan, target) {
    const blockers = this.writeBlockers();
    if (blockers.length) throw new SessionError('write-not-allowed', 'errors.session.writeForbidden', { blockers: joinMsgs(blockers) });
    if (!target) throw new SessionError('bad-plan', 'errors.session.targetRequired');
    planToFrames(plan, this._planContext()); // forme et liste blanche, avant tout envoi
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
        // Arrêt immédiat : plus aucune écriture dans cette session.
        this._writeLocked = true;
        report.failure = { command: i, description: command.descriptionMsg ?? command.description, reason };
        this._event('error', msg('device.session.events.writeRefused', { description: command.descriptionMsg ?? command.description, reason }));
        if (this._unreliable) {
          // Le transport ne répond plus : une relecture ne ferait qu'accumuler les délais.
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

    // Relecture complète et comparaison octet pour octet (§10.2, étape 7).
    // Les écritures sont accusées : un échec ici ne doit pas lever (le profil
    // en mémoire serait périmé), il donne un rapport d'échec.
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
    const differences = compareProfiles(target, readback);
    report.profile = readback;
    report.verification = { identical: differences.length === 0, differences, problems: this.readProblems };
    if (differences.length || this._readProblems.length) {
      this._writeLocked = true;
      this._event('error', msg('device.session.events.readbackMismatch'));
      return report;
    }

    // SET puis GET ACTIVITY TIMEOUTS avec les 12 octets lus (§10.2, étapes 8-9).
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

  // -------------------------------------------------------------------------
  // Fermeture
  // -------------------------------------------------------------------------

  close() {
    if (!this._closePromise) this._closePromise = this._close();
    return this._closePromise;
  }

  async _close() {
    this._closing = true;
    await this._chain;
    this._closed = true;
    if (typeof this.transport.close !== 'function') return;
    // Un transport bloqué (écriture sans fin) ne doit pas empêcher la fermeture.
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
