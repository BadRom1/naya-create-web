/**
 * @module model/led-colors
 *
 * Couleurs des cartes LED (READ / WRITE LED MAP DATA, 0x100D / 0x100E).
 * Aucune entrée/sortie : tout est pur.
 *
 * Encodage établi (binaire NayaCore + capture strace-couleurs.txt du
 * 26/11/2026, 18:19) : chaque LED porte 3 octets `[H lo][H hi][S]` :
 * - H = teinte en degrés 0..359, u16 little-endian, **tronquée** ;
 * - S = saturation 0..100, **tronquée** ;
 * - la luminosité (V) n'est **jamais** transmise : noir, blanc et gris donnent
 *   tous `00 00 00`.
 * Le calcul part de `#RRGGBB` (HSV standard) : max / min des canaux,
 * S = (max − min) / max × 100, H selon le canal maximal, puis troncature
 * entière (arithmétique flottante, dans l'ordre ci-dessus).
 *
 * N° de LED : position de la touche (même index que l'enregistrement de
 * couche) pour les LED < 0x58 ; 0x58-0x6F et 0x70-0x87 sont deux barres
 * lumineuses de 24 LED que NayaFlow pilote d'un bloc (positions 88 et 89 :
 * une couleur pour toute la barre). 136 LED en tout (0x00-0x87).
 *
 * API publique :
 * - `LED_LAST` (0x87, dernière des 136 LED), `LED_KEY_LAST` (0x57), `LED_BARS` :
 *   `[{ key, label, first, last, position, indices }]`.
 * - `normalizeHexColor(texte) → '#rrggbb'` ; lève `RangeError`.
 * - `encodeLedColor('#rrggbb') → Uint8Array(3)` (`[H lo, H hi, S]`).
 * - `decodeLedValue(valeur) → { hue, saturation }`.
 * - `ledValueToHex(valeur) → '#rrggbb'` : couleur affichée, à (presque)
 *   pleine luminosité : HSV(H, S, 100 %), puis, parmi les arrondis voisins
 *   (±4 par canal), le premier qui se réencode en (H, S). Toute valeur produite
 *   par une couleur dont le canal maximal vaut 255 se réencode ainsi à
 *   l'identique (testé) ; pour les autres (environ 2 400 couples (H, S) peu
 *   saturés), la couleur affichée est approchée.
 * - `ledValueProblems(valeur) → string[]` : contrôle de bornes, vide si
 *   teinte 0..359 et saturation 0..100 (un presque-gris peut donner une
 *   teinte avec S = 0, par exemple #FFFEFF → `2c 01 00`). Utilisé par le plan,
 *   `setLedValues` et la liste blanche.
 */

export const LED_LAST = 0x87;
export const LED_KEY_LAST = 0x57;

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

/** `#RRGGBB` ou `RRGGBB` (casse libre) → `#rrggbb` ; lève `RangeError`. */
export function normalizeHexColor(text) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(text ?? '').trim());
  if (!m) throw localizedError(RangeError, 'errors.ledColors.invalidColor', { text: String(text) });
  return `#${m[1].toLowerCase()}`;
}

function rgbOf(hex) {
  const n = parseInt(normalizeHexColor(hex).slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** (H, S) tronqués d'une couleur RGB, comme NayaCore. */
function hueSaturation(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return { hue: 0, saturation: 0 }; // noir, blanc, gris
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

export function decodeLedValue(value) {
  return { hue: value[0] | (value[1] << 8), saturation: value[2] };
}

const SEARCH = 4;

const toHex2 = (n) => n.toString(16).padStart(2, '0');
const hexOf = ([r, g, b]) => `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;

/**
 * Couleur affichée d'une valeur lue : HSV(H, S, 100 %). Parmi les arrondis
 * voisins de la conversion flottante, on garde le premier qui se réencode
 * exactement en (H, S) : afficher puis réappliquer ne change rien.
 */
export function ledValueToHex(value) {
  const { hue, saturation } = decodeLedValue(value);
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
  // Arrondi d'abord, puis les voisins de plus en plus éloignés (au plus ±SEARCH).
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
  const { hue, saturation } = decodeLedValue(value);
  if (hue > 359) out.push(msg('model.ledColors.hue', { hue }));
  if (saturation > 100) out.push(msg('model.ledColors.saturation', { saturation }));
  return out;
}
