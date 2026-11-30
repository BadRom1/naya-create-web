/**
 * @module protocol/bytes
 *
 * Petits utilitaires sur les octets, communs à tout le noyau. Uniquement
 * des Uint8Array, aucun type propre à Node : le code tourne tel quel dans le navigateur
 * et sous Node.
 *
 * API publique :
 * - `toHex(bytes, sep = ' ') → string` : « aa 00 50 ».
 * - `hex2(n) → string` : un octet en deux chiffres hexadécimaux minuscules (« 0a »).
 * - `fromHex(text) → Uint8Array` : accepte espaces, tirets et deux-points ;
 *   lève une erreur sur un texte qui n'est pas de l'hexadécimal à octets entiers.
 * - `bytesEqual(a, b) → boolean`.
 * - `concatBytes(...parts) → Uint8Array` : chaque partie est un Uint8Array,
 *   un tableau d'entiers 0-255 ou un entier seul.
 * - `u16le(n)`, `u32le(n)`, `readU16le(bytes, off)`, `readU32le(bytes, off)`,
 *   `readI32le(bytes, off)`.
 */

import { localizedError } from '../i18n/index.js';

const HEX = '0123456789abcdef';

/** Un octet → deux chiffres hexadécimaux minuscules. */
export const hex2 = (n) => n.toString(16).padStart(2, '0');

/** Octets → texte hexadécimal minuscule, séparé par `sep`. */
export function toHex(bytes, sep = ' ') {
  const out = [];
  for (const b of bytes) out.push(HEX[b >> 4] + HEX[b & 15]);
  return out.join(sep);
}

/** Texte hexadécimal → octets. Lève une erreur si le texte est invalide. */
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

/** Égalité octet pour octet. */
export function bytesEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Concatène des Uint8Array, des tableaux d'octets ou des entiers. */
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
