/**
 * @module ui/module-editor-model
 *
 * Modèle sans DOM de l'éditeur de modules (onglet « Modules ») : liste des
 * configs, lignes de réglages et de gestes, application et remise à la valeur
 * lue. Testé sous Node ; `module-view.js` ne fait que le rendu.
 *
 * Règles :
 * - le type d'une config vient de son entrée dans la liste (jamais de l'index) ;
 * - une valeur se compare toujours en octet stocké : choisir un nombre de crans
 *   qui donne le même angle ne modifie rien ;
 * - « Reset » recopie l'enregistrement **lu sur le clavier**, sans passer par
 *   les bornes : une valeur lue hors des bornes de NayaFlow reste rétablissable ;
 * - les gestes sont en lecture seule ;
 * - le type de chaque config est lu dans la liste de la **référence** (lecture
 *   du clavier), seule source ; le plan refuse toute cible dont la liste diffère ;
 * - le nombre de crans choisi n'est affiché que tant que la ligne est modifiée
 *   et qu'il donne l'angle de la cible : sinon, l'octet lu fait foi.
 *
 * API publique :
 * - `moduleConfigEntries(reference) → [{ index, typeByte, info, label, listName }]`
 *   (Touch, Track, Tune, puis les autres ; `info` null pour une config vide).
 * - `defaultModuleConfig(profile) → index | null` (première config réglable).
 * - `settingRows({ reference, target, configIndex, chosenTicks? }) → SettingRow[]`.
 * - `gestureRows({ reference, target, configIndex }) → GestureRow[]`.
 * - `applySetting(reference, target, configIndex, index, valeurInterface) → Profile`
 *   (lève `RangeError`).
 * - `resetSetting(reference, target, configIndex, index) → Profile`.
 */

import { toHex } from '../protocol/bytes.js';
import { actionOf, decodeAction } from '../protocol/records.js';
import { setModuleSetting } from '../model/profile.js';
import {
  MODULE_TYPE,
  TICK_ANGLES,
  TICK_ANGLE_INDEX,
  decodeSetting,
  encodeSetting,
  gestureSlotLabel,
  gestureSlotName,
  isGestureSlot,
  moduleTypeInfo,
  settingDefs,
  settingRecordShapeProblems,
  ticksToAngle,
} from '../model/module-settings.js';

const TYPE_ORDER = [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE];

function typeOf(profile, configIndex) {
  return profile?.moduleConfigList.entries.find((e) => e.index === configIndex)?.b2;
}

function recordOf(profile, configIndex, index) {
  return profile?.moduleConfig(configIndex)?.records.find((r) => r.index === index) ?? null;
}

/** Configs de la liste, Touch, Track, Tune d'abord (ordre de NayaFlow), puis les autres. */
export function moduleConfigEntries(profile) {
  const rank = (t) => {
    const i = TYPE_ORDER.indexOf(t);
    return i < 0 ? TYPE_ORDER.length : i;
  };
  return profile.moduleConfigList.entries
    .map((e) => {
      const info = moduleTypeInfo(e.b2);
      return {
        index: e.index,
        typeByte: e.b2,
        info,
        label: info ? `${info.name} — config ${e.index}` : `Config ${e.index} — ${e.b2 === MODULE_TYPE.EMPTY ? 'vide' : `type 0x${e.b2.toString(16)}`}`,
        listName: e.name,
      };
    })
    .sort((a, b) => rank(a.typeByte) - rank(b.typeByte) || a.index - b.index);
}

export function defaultModuleConfig(profile) {
  return moduleConfigEntries(profile).find((e) => e.info)?.index ?? null;
}

/** Problème d'affichage d'un octet lu (hors bornes de NayaFlow, angle non convertible), sinon null. */
function readValueWarning(def, byte) {
  if (!Number.isInteger(byte)) return null;
  if (def.index === TICK_ANGLE_INDEX) {
    if (byte === 0) return 'angle 0 : nombre de crans non calculable';
    if (!TICK_ANGLES.has(byte)) return `angle ${byte}° hors de ce que propose NayaFlow (5 à 170 crans)`;
    return null;
  }
  if (byte < def.min || byte > def.max) return `valeur ${byte} hors des bornes ${def.min}-${def.max} de l'interface NayaFlow`;
  return null;
}

/**
 * Lignes de réglages d'une config, dans l'ordre de NayaFlow, MODE en dernier.
 * `SettingRow = { index, def, control, editable, byte, readByte, value, readValue,
 * modified, angle, readAngle, warning, readWarning, problem }` ; `value`/`readValue`
 * en unités de l'interface (crans pour 0x05). `chosenTicks` : nombre de crans
 * choisi dans l'interface ; il est affiché tant qu'il donne l'angle de la cible.
 */
export function settingRows({ reference, target, configIndex, chosenTicks = null }) {
  const typeByte = typeOf(reference, configIndex);
  return settingDefs(typeByte).map((def) => {
    const rec = recordOf(target, configIndex, def.index);
    const refRec = recordOf(reference, configIndex, def.index);
    const shape = rec ? settingRecordShapeProblems(rec.raw) : ['enregistrement absent'];
    const byte = shape.length ? null : rec.value;
    const readByte = refRec && !settingRecordShapeProblems(refRec.raw).length ? refRec.value : null;
    const isTicks = def.index === TICK_ANGLE_INDEX;
    const modified = Boolean(rec && refRec) && toHex(rec.raw) !== toHex(refRec.raw);
    let value = byte === null ? null : decodeSetting(typeByte, def.index, byte);
    // Crans choisis : seulement pour une valeur modifiée, non écrite, qui donne cet angle.
    if (isTicks && modified && Number.isInteger(chosenTicks) && byte !== null && ticksToAngle(chosenTicks) === byte) value = chosenTicks;
    const readValue = readByte === null ? null : decodeSetting(typeByte, def.index, readByte);
    return {
      index: def.index,
      def,
      control: def.control,
      editable: def.control !== 'readonly' && !shape.length,
      byte,
      readByte,
      value,
      readValue,
      modified,
      angle: isTicks ? byte : null,
      readAngle: isTicks ? readByte : null,
      warning: def.control === 'readonly' ? null : readValueWarning(def, byte),
      readWarning: def.control === 'readonly' ? null : readValueWarning(def, readByte),
      problem: shape.length ? shape.join(' ; ') : null,
    };
  });
}

/** Lignes de gestes (lecture seule) : `{ index, name, label, empty, action, hex, modified }`. */
export function gestureRows({ reference, target, configIndex }) {
  const typeByte = typeOf(reference, configIndex);
  const cfg = target.moduleConfig(configIndex);
  if (!cfg || !moduleTypeInfo(typeByte)) return [];
  return cfg.records
    .filter((r) => isGestureSlot(typeByte, r.index))
    .map((r) => {
      const refRec = recordOf(reference, configIndex, r.index);
      const d = decodeAction(actionOf(r));
      return {
        index: r.index,
        name: gestureSlotName(typeByte, r.index),
        label: gestureSlotLabel(typeByte, r.index),
        // `[i] 00 00` : emplacement vide, pas une liaison bluetooth.
        empty: d.behaviour === 'empty',
        action: d.behaviour === 'empty' ? 'emplacement vide' : d.label,
        hex: toHex(r.raw),
        modified: Boolean(refRec) && toHex(refRec.raw) !== toHex(r.raw),
      };
    });
}

/**
 * Applique une valeur de l'interface (encodée d'après le type lu dans la
 * référence, puis validée par `setModuleSetting`).
 */
export function applySetting(reference, target, configIndex, index, value) {
  const typeByte = typeOf(reference, configIndex);
  return setModuleSetting(target, configIndex, index, encodeSetting(typeByte, index, value));
}

/** Remet l'enregistrement lu sur le clavier (sans contrôle de bornes : c'est la lecture). */
export function resetSetting(reference, target, configIndex, index) {
  const refRec = recordOf(reference, configIndex, index);
  if (!refRec) throw new RangeError(`config ${configIndex} : enregistrement 0x${index.toString(16)} absent de la lecture`);
  const next = target.clone();
  const c = next.moduleConfig(configIndex);
  if (!c) throw new RangeError(`config ${configIndex} inexistante`);
  c.records = c.records.map((r) => (r.index === index ? refRec : r));
  return next;
}

