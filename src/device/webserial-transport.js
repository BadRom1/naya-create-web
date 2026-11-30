/**
 * @module device/webserial-transport
 *
 * Transport de `Session` au-dessus de Web Serial (`navigator.serial`,
 * Chrome/Edge/Chromium, contexte sécurisé : https ou localhost).
 *
 * Interface du transport (voir `device/session.js`) :
 * `write(Uint8Array) → Promise<void>`, `setOnData(cb)`, `close() → Promise<void>`.
 *
 * Seule la moitié **Left** (VID 0x37D1, PID 0x0064) est proposée au choix de
 * l'utilisateur : le Right (PID 0x00C8) n'est jamais demandé ni ouvert.
 *
 * API publique :
 * - `NAYA_VENDOR_ID` (0x37D1), `NAYA_LEFT_PRODUCT_ID` (0x0064),
 *   `LEFT_PORT_FILTER` (`{ usbVendorId, usbProductId }`), `SERIAL_OPTIONS`.
 * - `isWebSerialAvailable(nav = globalThis.navigator) → boolean`.
 * - `requestLeftPort(serial = navigator.serial) → Promise<SerialPort>` :
 *   fenêtre de choix du navigateur, filtrée sur le Left. À n'appeler que depuis
 *   un geste de l'utilisateur (clic).
 * - `WebSerialTransport.open(port, { onDisconnect?, onError?, closeTimeoutMs? }) → Promise<WebSerialTransport>` :
 *   `port.open({ baudRate: 115200, bufferSize: 4096 })`, puis DTR actif, puis boucle de lecture.
 *   - `close()` : si une écriture est restée bloquée, l'écrivain est abandonné
 *     (`abort`) et chaque étape est bornée par `closeTimeoutMs` (1 s).
 *   - `usbInfo` : `port.getInfo()` (`{ usbVendorId, usbProductId }`), à passer
 *     à `new Session(transport, { usbInfo })`.
 *   - `onDisconnect()` : appelé une fois si le port disparaît (câble débranché,
 *     clavier éteint) ; le transport est alors inutilisable.
 *   - `onError(error)` : erreur de lecture non due à une fermeture.
 *   - `disconnected`, `closed` : état en lecture seule.
 */

import { localizedError } from '../i18n/index.js';

export const NAYA_VENDOR_ID = 0x37d1;
export const NAYA_LEFT_PRODUCT_ID = 0x0064;
export const LEFT_PORT_FILTER = Object.freeze({ usbVendorId: NAYA_VENDOR_ID, usbProductId: NAYA_LEFT_PRODUCT_ID });
/**
 * Le débit n'a sans doute pas d'importance sur un CDC-ACM (PROTOCOL.md §1).
 * `bufferSize` : tampon de lecture plus grand que les 255 octets par défaut,
 * pour qu'une réponse de 249 octets et ce qui la suit ne débordent pas.
 */
export const SERIAL_OPTIONS = Object.freeze({ baudRate: 115200, bufferSize: 4096 });
/** Délai maximal de chaque étape de fermeture quand une écriture est restée bloquée. */
export const CLOSE_STEP_TIMEOUT_MS = 1000;

export function isWebSerialAvailable(nav = globalThis.navigator) {
  return Boolean(nav && 'serial' in nav && nav.serial);
}

export function requestLeftPort(serial = globalThis.navigator?.serial) {
  if (!serial) return Promise.reject(localizedError(Error, 'errors.transport.unavailable'));
  return serial.requestPort({ filters: [{ ...LEFT_PORT_FILTER }] });
}

export class WebSerialTransport {
  constructor(port, { onDisconnect = null, onError = null, closeTimeoutMs = CLOSE_STEP_TIMEOUT_MS } = {}) {
    if (!port || typeof port.open !== 'function') throw localizedError(TypeError, 'errors.transport.portExpected');
    this.port = port;
    this.onDisconnect = onDisconnect;
    this.onError = onError;
    this._onData = null;
    this._reader = null;
    this._writer = null;
    this._loop = null;
    this._closing = false;
    this._pendingWrites = 0;
    this.closeTimeoutMs = closeTimeoutMs;
    this.closed = false;
    this.disconnected = false;
    this._disconnectHandler = () => this._handleDisconnect();
  }

  /** Ouvre le port et démarre la lecture. */
  static async open(port, options) {
    const t = new WebSerialTransport(port, options);
    await t._open();
    return t;
  }

  get usbInfo() {
    return this.port.getInfo();
  }

  async _open() {
    await this.port.open({ ...SERIAL_OPTIONS });
    try {
      await this.port.setSignals({ dataTerminalReady: true });
      if (!this.port.writable) throw localizedError(Error, 'errors.transport.notWritable');
      this._writer = this.port.writable.getWriter();
    } catch (e) {
      try {
        await this.port.close();
      } catch {
        // déjà fermé
      }
      throw e;
    }
    this.port.addEventListener?.('disconnect', this._disconnectHandler);
    this._loop = this._readLoop();
  }

  setOnData(cb) {
    this._onData = cb;
  }

  async write(bytes) {
    if (this.closed || this._closing) throw localizedError(Error, 'errors.transport.closed');
    if (this.disconnected) throw localizedError(Error, 'errors.transport.disconnected');
    if (!this._writer) throw localizedError(Error, 'errors.transport.notOpen');
    this._pendingWrites++;
    try {
      await this._writer.write(bytes);
    } finally {
      this._pendingWrites--;
    }
  }

  /** Attend `promise` au plus `closeTimeoutMs` ; vrai si elle a abouti. */
  async _bounded(promise) {
    let timer;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), this.closeTimeoutMs);
    });
    try {
      return await Promise.race([promise.then(() => true, () => true), timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Boucle de lecture : un nouveau lecteur est repris tant que le port reste
   * lisible (une erreur de lecture non fatale libère le flux puis en recrée un).
   */
  async _readLoop() {
    while (!this._closing && !this.disconnected && this.port.readable) {
      const reader = this.port.readable.getReader();
      this._reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length && this._onData) this._onData(value);
        }
      } catch (e) {
        if (!this._closing && this.onError) {
          try {
            this.onError(e);
          } catch {
            // un gestionnaire défaillant ne doit pas arrêter la boucle
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // lecteur déjà libéré
        }
        if (this._reader === reader) this._reader = null;
      }
    }
  }

  _handleDisconnect() {
    if (this.disconnected) return;
    this.disconnected = true;
    if (this.onDisconnect) {
      try {
        this.onDisconnect();
      } catch {
        // rien
      }
    }
  }

  /**
   * Fermeture propre : annulation du lecteur, fin de la boucle (qui libère le
   * verrou), libération de l'écrivain, puis fermeture du port. Chaque étape
   * tolère un port déjà disparu.
   */
  async close() {
    if (this.closed) return;
    this._closing = true;
    if (this._reader) {
      try {
        await this._reader.cancel();
      } catch {
        // port disparu
      }
    }
    if (this._loop) {
      try {
        await this._loop;
      } catch {
        // déjà signalé
      }
    }
    const stuck = this._pendingWrites > 0;
    if (this._writer) {
      if (stuck) {
        // Écriture bloquée : on abandonne le flux plutôt que d'attendre sa fin.
        await this._bounded(Promise.resolve().then(() => this._writer.abort(localizedError(Error, 'errors.transport.closing'))));
      }
      try {
        this._writer.releaseLock();
      } catch {
        // déjà libéré
      }
      this._writer = null;
    }
    const closing = Promise.resolve().then(() => this.port.close());
    if (stuck) await this._bounded(closing);
    else {
      try {
        await closing;
      } catch {
        // port déjà fermé ou disparu
      }
    }
    this.port.removeEventListener?.('disconnect', this._disconnectHandler);
    this.closed = true;
  }
}
