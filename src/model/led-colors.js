/**
 * @module model/led-colors
 *
 * LED map colours (READ / WRITE LED MAP DATA, 0x100D / 0x100E). Pure, no I/O.
 *
 * Encoding (NayaCore binary + capture strace-couleurs.txt of 26/11/2026,
 * 18:19): each LED holds 3 bytes `[H lo][H hi][S]`:
 * - H = hue in degrees 0..359, u16 little-endian, **truncated**;
 * - S = saturation 0..100, **truncated**;
 * - brightness (V) is **never** sent: black, white and grey all give
 *   `00 00 00`, which lights the LED in white on the keyboard.
 * - one out-of-range sentinel: `00 00 96` (H = 0, S = 150) is the official
 *   "LED OFF" state of NayaFlow 1.25 (palette swatch `led-off`, colour
 *   `#xxxxxx` in its database, firmware 0.3.41.0). Verified on the keyboard
 *   (C, 2026-11-30): the LED is switched off and reads back `00 00 96`.
 * Computed from `#RRGGBB` (standard HSV): max / min of the channels,
 * S = (max − min) / max × 100, H from the maximal channel, then integer
 * truncation (floating-point arithmetic, in that order).
 *
 * LED number: key position (same index as the layer record) for LEDs < 0x58;
 * 0x58-0x6F and 0x70-0x87 are two light bars of 24 LEDs that NayaFlow drives
 * as a block (positions 88 and 89: one colour for the whole bar). 136 LEDs in
 * total (0x00-0x87).
 *
 * Public API:
 * - `LED_LAST` (0x87, last of the 136 LEDs), `LED_KEY_LAST` (0x57), `LED_BARS`:
 *   `[{ key, label, first, last, position, indices }]`.
 * - `normalizeHexColor(text) → '#rrggbb'`; throws `RangeError`.
 * - `encodeLedColor('#rrggbb') → Uint8Array(3)` (`[H lo, H hi, S]`).
 * - `LED_OFF_VALUE` (`[0x00, 0x00, 0x96]`, frozen) and `isLedOff(value)`:
 *   true only for exactly these 3 bytes (array or `Uint8Array`).
 * - `decodeLedValue(value) → { hue, saturation, off }` (`off` = `isLedOff`).
 * - `ledValueToHex(value) → '#rrggbb' | null`: `null` for the switched-off
 *   state (no colour); otherwise the displayed colour, at (nearly) full
 *   brightness: HSV(H, S, 100 %), then, among neighbouring roundings (±4 per
 *   channel), the first one that re-encodes to (H, S). Every value produced by
 *   a colour whose maximal channel is 255 round-trips exactly (tested); for the
 *   others (about 2,400 low-saturation (H, S) pairs) the displayed colour is
 *   approximate.
 * - `ledValueProblems(value) → msg[]` (deferred i18n messages): range check,
 *   empty if hue 0..359 and saturation 0..100 (a near-grey can give a hue with
 *   S = 0, e.g. #FFFEFF → `2c 01 00`), or if the value is exactly
 *   `LED_OFF_VALUE` (the only accepted out-of-range value). Used by the plan,
 *   `setLedValues` and the whitelist.
 */

export const LED_LAST = 0x87;
export const LED_KEY_LAST = 0x57;
/** Switched-off LED: H = 0, S = 150 (sentinel of NayaFlow 1.25 "LED OFF"). */
export const LED_OFF_VALUE = Object.freeze([0x00, 0x00, 0x96]);

import { localizedError, msg, t } from '../i18n/index.js';

const bar = (key, n, first, position) =>
  Object.freeze({
    key,
    get label() {
      return t('model.ledColors.bar', { n });
    },
    first,
    last: first + 23,
    position,
    indices: Object.freeze(Array.from({ length: 24 }, (_, i) => first + i)),
  });

export const LED_BARS = Object.freeze([
  bar('bar-1', 1, 0x58, 88),
  bar('bar-2', 2, 0x70, 89),
]);

/** `#RRGGBB` or `RRGGBB` (any case) → `#rrggbb`; throws `RangeError`. */
export function normalizeHexColor(text) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(text ?? '').trim());
  if (!m) throw localizedError(RangeError, 'errors.ledColors.invalidColor', { text: String(text) });
  return `#${m[1].toLowerCase()}`;
}

function rgbOf(hex) {
  const n = parseInt(normalizeHexColor(hex).slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** Truncated (H, S) of an RGB colour, as NayaCore computes it. */
function hueSaturation(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return { hue: 0, saturation: 0 }; // black, white, grey
  const delta = max - min;
  const saturation = Math.trunc((delta / max) * 100);
  let h;
  if (max === r) h = 60 * ((g - b) / delta);
  else if (max === g) h = 60 * ((b - r) / delta + 2);
  else h = 60 * ((r - g) / delta + 4);
  if (h < 0) h += 360;
  return { hue: Math.trunc(h) % 360, saturation };
}

export function encodeLedColor(hex) {
  const { hue, saturation } = hueSaturation(...rgbOf(hex));
  return Uint8Array.of(hue & 0xff, hue >> 8, saturation);
}

/** True only for exactly `00 00 96` (3 bytes). */
export function isLedOff(value) {
  return Boolean(value) && value.length === 3 && LED_OFF_VALUE.every((b, i) => value[i] === b);
}

export function decodeLedValue(value) {
  return { hue: value[0] | (value[1] << 8), saturation: value[2], off: isLedOff(value) };
}

const SEARCH = 4;

const toHex2 = (n) => n.toString(16).padStart(2, '0');
const hexOf = ([r, g, b]) => `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;

/**
 * Displayed colour of a read value: HSV(H, S, 100 %), or null if the LED is
 * switched off. Among the roundings
 * around the floating-point conversion, keep the first that re-encodes exactly
 * to (H, S), so displaying then re-applying a colour changes nothing.
 */
export function ledValueToHex(value) {
  const { hue, saturation, off } = decodeLedValue(value);
  if (off) return null; // switched off: no colour
  const h = Math.min(hue, 359);
  const s = Math.min(saturation, 100) / 100;
  const c = 255 * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = 255 - c;
  const sector = Math.floor(h / 60);
  const [r1, g1, b1] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][sector];
  const exact = [r1 + m, g1 + m, b1 + m];
  const rounded = exact.map((v) => Math.min(255, Math.max(0, Math.round(v))));
  // Plain rounding first, then increasingly distant neighbours (at most ±SEARCH).
  const choices = (v) => {
    const base = Math.round(v);
    const out = [base];
    for (let d = 1; d <= SEARCH; d++) out.push(base - d, base + d);
    return out.filter((n) => n >= 0 && n <= 255);
  };
  for (const r of choices(exact[0])) {
    for (const g of choices(exact[1])) {
      for (const b of choices(exact[2])) {
        const back = hueSaturation(r, g, b);
        if (back.hue === hue && back.saturation === saturation) return hexOf([r, g, b]);
      }
    }
  }
  return hexOf(rounded);
}

export function ledValueProblems(value) {
  const out = [];
  if (!value || value.length !== 3) return [msg('model.ledColors.threeBytes')];
  if (isLedOff(value)) return out; // the only accepted out-of-range value
  const { hue, saturation } = decodeLedValue(value);
  if (hue > 359) out.push(msg('model.ledColors.hue', { hue }));
  if (saturation > 100) out.push(msg('model.ledColors.saturation', { saturation }));
  return out;
}
