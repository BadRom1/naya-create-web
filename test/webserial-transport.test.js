// Web Serial transport against a fake SerialPort (Node WHATWG streams).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LEFT_PORT_FILTER,
  WebSerialTransport,
  isWebSerialAvailable,
  requestLeftPort,
} from '../src/device/webserial-transport.js';
import { setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

/** Fake SerialPort: same close() rules as Chrome (streams must be unlocked). */
class MockPort extends EventTarget {
  constructor() {
    super();
    this.calls = [];
    this.written = [];
    this.readable = null;
    this.writable = null;
    this._controller = null;
  }

  getInfo() {
    return { usbVendorId: 0x37d1, usbProductId: 0x0064 };
  }

  async open(options) {
    this.calls.push(['open', options]);
    this.readable = new ReadableStream({
      start: (c) => {
        this._controller = c;
      },
    });
    this.writable = new WritableStream({
      write: (chunk) => {
        this.written.push(Uint8Array.from(chunk));
      },
    });
  }

  async setSignals(signals) {
    this.calls.push(['setSignals', signals]);
  }

  push(bytes) {
    this._controller.enqueue(Uint8Array.from(bytes));
  }

  async close() {
    if (this.readable?.locked || this.writable?.locked) throw new Error('flux encore verrouillés');
    this.calls.push(['close']);
    this.readable = null;
    this.writable = null;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('open: 115200 baud, 4096-byte buffer, then DTR on, usbInfo = getInfo()', async () => {
  const port = new MockPort();
  const t = await WebSerialTransport.open(port);
  assert.deepEqual(port.calls, [
    ['open', { baudRate: 115200, bufferSize: 4096 }],
    ['setSignals', { dataTerminalReady: true }],
  ]);
  assert.deepEqual(t.usbInfo, { usbVendorId: 0x37d1, usbProductId: 0x0064 });
  await t.close();
});

test('read loop to setOnData, write to the port', async () => {
  const port = new MockPort();
  const t = await WebSerialTransport.open(port);
  const got = [];
  t.setOnData((c) => got.push(...c));
  port.push([0xaa, 0x50]);
  port.push([0x00]);
  await tick();
  assert.deepEqual(got, [0xaa, 0x50, 0x00]);
  await t.write(new Uint8Array([1, 2, 3]));
  assert.deepEqual(port.written.map((w) => Array.from(w)), [[1, 2, 3]]);
  await t.close();
});

test('close(): cancels the reader, releases the locks, closes the port; later writes refused', async () => {
  const port = new MockPort();
  const t = await WebSerialTransport.open(port);
  await t.close();
  assert.deepEqual(port.calls.at(-1), ['close']);
  assert.equal(t.closed, true);
  await assert.rejects(t.write(new Uint8Array([1])), fr(/fermé/));
  await t.close(); // idempotent
});

test('disconnect event: onDisconnect only once, write refused, close() tolerant', async () => {
  const port = new MockPort();
  let n = 0;
  const t = await WebSerialTransport.open(port, { onDisconnect: () => n++ });
  port.dispatchEvent(new Event('disconnect'));
  port.dispatchEvent(new Event('disconnect'));
  assert.equal(n, 1);
  assert.equal(t.disconnected, true);
  await assert.rejects(t.write(new Uint8Array([1])), fr(/déconnecté/));
  await t.close();
  assert.equal(t.closed, true);
});

test('requestLeftPort: filter limited to the Left (never the Right 0x00C8)', async () => {
  let opts = null;
  const serial = { requestPort: async (o) => ((opts = o), 'port') };
  assert.equal(await requestLeftPort(serial), 'port');
  assert.deepEqual(opts, { filters: [{ usbVendorId: 0x37d1, usbProductId: 0x0064 }] });
  assert.deepEqual({ ...LEFT_PORT_FILTER }, { usbVendorId: 0x37d1, usbProductId: 0x0064 });
  await assert.rejects(requestLeftPort(null), fr(/indisponible/));
});

test('isWebSerialAvailable', () => {
  assert.equal(isWebSerialAvailable({ serial: {} }), true);
  assert.equal(isWebSerialAvailable({}), false);
  assert.equal(isWebSerialAvailable(undefined), false);
});

test('I5: close() completes even if a write never finishes', async () => {
  const port = new MockPort();
  const origOpen = port.open.bind(port);
  port.open = async (o) => {
    await origOpen(o);
    // Stuck write sink: write() never resolves.
    port.writable = new WritableStream({ write: () => new Promise(() => {}) });
  };
  const t = await WebSerialTransport.open(port, { closeTimeoutMs: 30 });
  const pending = t.write(new Uint8Array([1]));
  pending.catch(() => {});
  await tick();
  const started = Date.now();
  await t.close();
  assert.equal(t.closed, true);
  assert.ok(Date.now() - started < 1000);
});
