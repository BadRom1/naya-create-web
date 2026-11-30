/**
 * @module protocol/bytes
 *
 * Small byte utilities shared by the whole core. Uint8Array only, no
 * Node-specific type: the code runs unchanged in the browser and under Node.
 *
 * Public API:
 * - `toHex(bytes, sep = ' ') → string`: "aa 00 50", lowercase.
 * - `hex2(n) → string`: one byte as two lowercase hex digits ("0a").
 * - `fromHex(text) → Uint8Array`: accepts spaces, dashes and colons; throws
 *   on text that is not hexadecimal made of whole bytes.
 * - `bytesEqual(a, b) → boolean`.
 * - `concatBytes(...parts) → Uint8Array`: each part is a Uint8Array, an array
 *   of integers 0-255 or a single integer; throws RangeError on a non-byte.
 * - `u16le(n)`, `u32le(n)`, `readU16le(bytes, off)`, `readU32le(bytes, off)`,
 *   `readI32le(bytes, off)`.
 */

import { localizedError } from '../i18n/index.js';

const HEX = '0123456789abcdef';

export const hex2 = (n) => n.toString(16).padStart(2, '0');

export function toHex(bytes, sep = ' ') {
  const out = [];
  for (const b of bytes) out.push(HEX[b >> 4] + HEX[b & 15]);
  return out.join(sep);
}

export function fromHex(text) {
  if (typeof text !== 'string') throw localizedError(TypeError, 'errors.bytes.textExpected');
  const clean = text.replace(/[\s:-]/g, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw localizedError(Error, 'errors.bytes.invalidHex', { text: text.slice(0, 40) });
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function concatBytes(...parts) {
  let n = 0;
  const norm = parts.map((p) => {
    const arr = typeof p === 'number' ? [p] : p;
    n += arr.length;
    return arr;
  });
  const out = new Uint8Array(n);
  let off = 0;
  for (const arr of norm) {
    for (const b of arr) {
      if (!Number.isInteger(b) || b < 0 || b > 255) throw localizedError(RangeError, 'errors.bytes.invalidByte', { value: String(b) });
      out[off++] = b;
    }
  }
  return out;
}

export function u16le(n) {
  return new Uint8Array([n & 0xff, (n >> 8) & 0xff]);
}

export function u32le(n) {
  return new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
}

export function readU16le(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8);
}

export function readU32le(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

export function readI32le(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24);
}
