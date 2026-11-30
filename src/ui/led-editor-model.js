/**
 * @module ui/led-editor-model
 *
 * Modèle sans DOM de l'éditeur de couleurs LED (onglet « LED ») : lignes
 * affichées par carte (une carte par couche), application d'une couleur et
 * remise à la valeur lue. Testé sous Node ; `led-view.js` ne fait que le rendu.
 *
 * Règles :
 * - une couleur s'écrit `[H lo][H hi][S]` (`model/led-colors`) : teinte et
 *   saturation seulement, la luminosité est ignorée par le clavier ;
 * - une LED dont la couleur affichée est déjà celle choisie, ou dont les
 *   octets seraient les mêmes, n'est jamais réencodée : ses octets restent
 *   tels quels (ouvrir puis réappliquer ne change rien) ;
 * - si les octets choisis sont ceux lus sur le clavier, l'enregistrement lu
 *   est repris tel quel ;
 * - une barre lumineuse reçoit une seule couleur pour ses 24 LED (comme
 *   NayaFlow, positions 88 et 89) ;
 * - « Rétablir » recopie les enregistrements **lus sur le clavier**.
 *
 * API publique :
 * - `ledMapModel({ reference, target, mapIndex }) → { index, keys, others, bars, modified }` :
 *   `keys` = LED des touches (0x00-0x49), `others` = LED 0x4A-0x57 (hors
 *   touches : correspondance non vérifiée), chaque ligne
 *   `{ index, hex, readHex, bytes, modified }` ; `bars` =
 *   `[{ key, label, first, last, position, indices, hex, mixed, modified }]`
 *   (`hex` = couleur de la première LED, `mixed` vrai si les 24 diffèrent) ;
 *   `modified` vrai si au moins un enregistrement de la carte diffère de la lecture.
 * - `applyLedColor(reference, target, mapIndex, leds, '#rrggbb') → Profile` :
 *   cible inchangée (même objet) si rien ne change ; lève `RangeError`.
 * - `resetLeds(reference, target, mapIndex, leds) → Profile` : idem.
 * - `allLedIndices(profile, mapIndex) → number[]` : n° de toutes les LED
 *   présentes dans la carte (0x00-0x87 : touches, LED hors touches et les deux
 *   barres), par ordre croissant ; lève `RangeError` si la carte n'existe pas.
 *   Pour « Tout le clavier » : `applyLedColor` / `resetLeds` sur cette liste.
 * - `applyLedColorToAllMaps(reference, target, '#rrggbb') → Profile` :
 *   `applyLedColor` sur toutes les LED de chaque carte de la cible (mêmes
 *   règles : LED déjà à cette couleur non réécrites, enregistrement lu repris
 *   tel quel) ; une carte absente de la référence est sautée ; cible
 *   inchangée (même objet) si rien ne change.
 * - `layerEffectModel({ reference, target, layer }) → { layer, value, label,
 *   known, readValue, readLabel, modified, options } | null` : effet LED de la
 *   couche (entrée de la liste des couches) ; `null` si la couche est absente
 *   de la liste. `label` vaut « inconnu (n) » pour une valeur hors 0..3 ;
 *   `options` = `LAYER_EFFECTS` (`{ value, name, help }`).
 * - `applyLayerEffect(reference, target, layer, effect) → Profile` : cible
 *   inchangée (même objet) si l'effet est déjà celui-là ; l'entrée lue est
 *   reprise telle quelle si l'effet choisi est celui lu ; lève `RangeError`.
 * - `resetLayerEffect(reference, target, layer) → Profile` : recopie l'entrée
 *   **lue sur le clavier** (même une valeur inconnue) ; idem.
 */

import { localizedError } from '../i18n/index.js';
import { bytesEqual, toHex } from '../protocol/bytes.js';
import { layerListEntry as layerEntry, replaceLayerListEntry, setLayerEffect, setLedValues } from '../model/profile.js';
import { LAYER_EFFECTS, layerEffectName } from '../model/layer-effects.js';
import { KEY_LAST } from '../protocol/records.js';
import { LED_BARS, LED_KEY_LAST, LED_LAST, encodeLedColor, ledValueToHex, normalizeHexColor } from '../model/led-colors.js';

function recordsOf(profile, mapIndex) {
  const m = profile?.ledMap(mapIndex);
  if (!m) throw localizedError(RangeError, 'led.errors.mapMissing', { map: mapIndex });
  return new Map(m.records.map((r) => [r.index, r]));
}

export function ledMapModel({ reference, target, mapIndex }) {
  const tgt = recordsOf(target, mapIndex);
  const ref = recordsOf(reference, mapIndex);
  const row = (r) => ({
    index: r.index,
    hex: ledValueToHex(r.value),
    readHex: ref.has(r.index) ? ledValueToHex(ref.get(r.index).value) : null,
    bytes: toHex(r.value),
    modified: !ref.has(r.index) || !bytesEqual(ref.get(r.index).raw, r.raw),
  });
  const all = [...tgt.values()].sort((a, b) => a.index - b.index);
  const bars = LED_BARS.map((b) => {
    const recs = b.indices.map((i) => tgt.get(i)).filter(Boolean);
    const values = new Set(recs.map((r) => toHex(r.value)));
    return {
      key: b.key,
      label: b.label,
      first: b.first,
      last: b.last,
      position: b.position,
      indices: recs.map((r) => r.index),
      hex: recs.length ? ledValueToHex(recs[0].value) : null,
      mixed: values.size > 1,
      modified: recs.some((r) => row(r).modified),
    };
  });
  return {
    index: mapIndex,
    modified: all.some((r) => row(r).modified),
    keys: all.filter((r) => r.index <= KEY_LAST).map(row),
    others: all.filter((r) => r.index > KEY_LAST && r.index <= LED_KEY_LAST).map(row),
    bars,
  };
}

export function applyLedColor(reference, target, mapIndex, leds, hex) {
  const color = normalizeHexColor(hex);
  const value = encodeLedColor(color);
  const tgt = recordsOf(target, mapIndex);
  const ref = recordsOf(reference, mapIndex);
  const toWrite = [];
  const toRestore = [];
  for (const i of leds) {
    const cur = tgt.get(i);
    if (!cur) throw localizedError(RangeError, 'led.errors.ledMissing', { map: mapIndex, led: i.toString(16) });
    if (bytesEqual(cur.value, value) || ledValueToHex(cur.value) === color) continue;
    const read = ref.get(i);
    if (read && bytesEqual(read.value, value)) toRestore.push(i);
    else toWrite.push(i);
  }
  let next = target;
  if (toWrite.length) next = setLedValues(next, mapIndex, toWrite, value);
  if (toRestore.length) next = resetLeds(reference, next, mapIndex, toRestore);
  return next;
}

export function resetLeds(reference, target, mapIndex, leds) {
  const ref = recordsOf(reference, mapIndex);
  const tgt = recordsOf(target, mapIndex);
  const wanted = new Set();
  for (const i of leds) {
    if (!ref.has(i)) throw localizedError(RangeError, 'led.errors.ledNotRead', { map: mapIndex, led: i.toString(16) });
    if (!tgt.has(i)) throw localizedError(RangeError, 'led.errors.ledMissing', { map: mapIndex, led: i.toString(16) });
    if (!bytesEqual(ref.get(i).raw, tgt.get(i).raw)) wanted.add(i);
  }
  if (!wanted.size) return target;
  const next = target.clone();
  const m = next.ledMap(mapIndex);
  m.records = m.records.map((r) => (wanted.has(r.index) ? ref.get(r.index) : r));
  return next;
}

export function allLedIndices(profile, mapIndex) {
  return [...recordsOf(profile, mapIndex).keys()].filter((i) => i <= LED_LAST).sort((a, b) => a - b);
}

export function applyLedColorToAllMaps(reference, target, hex) {
  let next = target;
  for (const { index } of target.ledMaps) {
    if (!reference?.ledMap(index)) continue; // pas de lecture : rien à comparer, carte laissée telle quelle
    next = applyLedColor(reference, next, index, allLedIndices(next, index), hex);
  }
  return next;
}

export function layerEffectModel({ reference, target, layer }) {
  const cur = layerEntry(target, layer);
  if (!cur) return null;
  const read = layerEntry(reference, layer);
  const known = LAYER_EFFECTS.some((e) => e.value === cur.effect);
  return {
    layer,
    value: cur.effect,
    label: layerEffectName(cur.effect),
    known,
    readValue: read ? read.effect : null,
    readLabel: read ? layerEffectName(read.effect) : null,
    modified: !read || !bytesEqual(read.raw, cur.raw),
    options: LAYER_EFFECTS,
  };
}

export function applyLayerEffect(reference, target, layer, effect) {
  const cur = layerEntry(target, layer);
  if (!cur) throw localizedError(RangeError, 'led.errors.layerMissing', { layer });
  if (cur.effect === effect) return target;
  const read = layerEntry(reference, layer);
  if (read && read.effect === effect) return resetLayerEffect(reference, target, layer);
  return setLayerEffect(target, layer, effect);
}

export function resetLayerEffect(reference, target, layer) {
  const read = layerEntry(reference, layer);
  if (!read) throw localizedError(RangeError, 'led.errors.layerNotRead', { layer });
  const cur = layerEntry(target, layer);
  if (!cur) throw localizedError(RangeError, 'led.errors.layerMissing', { layer });
  if (bytesEqual(read.raw, cur.raw)) return target;
  return replaceLayerListEntry(target, layer, read.raw);
}
