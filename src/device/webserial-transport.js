/**
 * @module device/webserial-transport
 *
 * `Session` transport on top of Web Serial (`navigator.serial`,
 * Chrome/Edge/Chromium, secure context: https or localhost).
 *
 * Transport interface (see `device/session.js`):
 * `write(Uint8Array) → Promise<void>`, `setOnData(cb)`, `close() → Promise<void>`.
 *
 * Only the **Left** half (VID 0x37D1, PID 0x0064) is offered to the user:
 * the Right (PID 0x00C8) is never requested nor opened.
 *
 * Public API:
 * - `NAYA_VENDOR_ID` (0x37D1), `NAYA_LEFT_PRODUCT_ID` (0x0064),
 *   `LEFT_PORT_FILTER` (`{ usbVendorId, usbProductId }`), `SERIAL_OPTIONS`.
 * - `isWebSerialAvailable(nav = globalThis.navigator) → boolean`.
 * - `requestLeftPort(serial = navigator.serial) → Promise<SerialPort>`:
 *   browser port picker, filtered on the Left. Call only from a user gesture
 *   (click).
 * - `WebSerialTransport.open(port, { onDisconnect?, onError?, closeTimeoutMs? }) → Promise<WebSerialTransport>`:
 *   `port.open({ baudRate: 115200, bufferSize: 4096 })`, then DTR on, then the read loop.
 *   - `close()`: if a write is stuck, the writer is aborted and each step is
 *     bounded by `closeTimeoutMs` (1 s).
 *   - `usbInfo`: `port.getInfo()` (`{ usbVendorId, usbProductId }`), to pass
 *     to `new Session(transport, { usbInfo })`.
 *   - `onDisconnect()`: called once if the port goes away (cable unplugged,
 *     keyboard off); the transport is then unusable.
 *   - `onError(error)`: read error not caused by a close.
 *   - `disconnected`, `closed`: read-only state.
 */

import { localizedError } from '../i18n/index.js';

export const NAYA_VENDOR_ID = 0x37d1;
export const NAYA_LEFT_PRODUCT_ID = 0x0064;
export const LEFT_PORT_FILTER = Object.freeze({ usbVendorId: NAYA_VENDOR_ID, usbProductId: NAYA_LEFT_PRODUCT_ID });
/**
 * The baud rate most likely does not matter on CDC-ACM (PROTOCOL.md §1).
 * `bufferSize`: read buffer larger than the default 255 bytes, so a 249-byte
 * response and whatever follows it do not overflow.
 */
export const SERIAL_OPTIONS = Object.freeze({ baudRate: 115200, bufferSize: 4096 });
/** Maximum duration of each close step when a write is stuck. */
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
        // already closed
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

  /** Waits for `promise` at most `closeTimeoutMs`; true if it settled. */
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
   * A new reader is taken as long as the port stays readable (a non-fatal read
   * error releases the stream, then a new reader is created).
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
            // a failing handler must not stop the loop
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // reader already released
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
        // ignored
      }
    }
  }

  /**
   * Clean close: cancel the reader, wait for the loop to end (it releases the
   * lock), release the writer, then close the port. Each step tolerates a port
   * that has already gone away.
   */
  async close() {
    if (this.closed) return;
    this._closing = true;
    if (this._reader) {
      try {
        await this._reader.cancel();
      } catch {
        // port gone
      }
    }
    if (this._loop) {
      try {
        await this._loop;
      } catch {
        // already reported
      }
    }
    const stuck = this._pendingWrites > 0;
    if (this._writer) {
      if (stuck) {
        // Stuck write: abort the stream rather than wait for it to finish.
        await this._bounded(Promise.resolve().then(() => this._writer.abort(localizedError(Error, 'errors.transport.closing'))));
      }
      try {
        this._writer.releaseLock();
      } catch {
        // already released
      }
      this._writer = null;
    }
    const closing = Promise.resolve().then(() => this.port.close());
    if (stuck) await this._bounded(closing);
    else {
      try {
        await closing;
      } catch {
        // port already closed or gone
      }
    }
    this.port.removeEventListener?.('disconnect', this._disconnectHandler);
    this.closed = true;
  }
}
