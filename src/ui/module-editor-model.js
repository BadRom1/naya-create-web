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
 * - un geste n'est modifiable que s'il l'est dans NayaFlow (table de
 *   `model/module-settings`) ; un emplacement que l'utilisateur ne modifie pas
 *   n'est jamais réencodé : ses octets lus restent tels quels ;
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
 * - `gestureModel({ reference, target, configIndex }) → { groups, hidden }` : onglets
 *   de NayaFlow, gestes et moitiés (action lue / cible, modifiable ou non, valeur
 *   combinée reconnue) ; `hidden` = emplacements masqués (non affichés).
 * - `gestureEditorState(target, configIndex, slot)`.
 * - `applySetting(reference, target, configIndex, index, valeurInterface) → Profile`
 *   (lève `RangeError`).
 * - `applyGestureEdit(reference, target, configIndex, slot, étatFormulaire, { initial }) → Profile` :
 *   rien ne change si le formulaire équivaut à l'action actuelle, ou à l'état
 *   du formulaire à son ouverture (`initial`, cas d'une action non représentable).
 * - `applyCombinedValue(reference, target, configIndex, gestureKey, valeur) → Profile` :
 *   `valeur` = clé du catalogue `COMBINED_VALUES` (tout axe combinable les
 *   propose toutes) ou `COMBINED_NONE` (« aucune action » sur les deux moitiés) ;
 *   écrite dans le sens de NayaFlow ; un sens inversé est reconnu à la lecture,
 *   jamais écrit (pas de case « Inverser »).
 * - `COMBINED_NONE` (`'none'`), `combinedOptions() → [{ key, label }]` : choix du
 *   sélecteur « Valeur combinée » (aucune action, puis le catalogue).
 * - `openGestureEditor(target, configIndex, slot) → { config, slot, ed, initial, query, error, notice }`
 *   et `applyGestureEditor(reference, target, edit) → { target, changed }` : chemin
 *   de l'interface (formulaire ouvert puis appliqué).
 * - `gestureModel` donne aussi, par geste, `problems` : refus du plan propres à ce
 *   geste (moitié d'une valeur combinée modifiée seule).
 * - `clearGesture(reference, target, configIndex, slot) → Profile` (`07 00`).
 * - `resetRecord(reference, target, configIndex, index) → Profile` : réglage ou
 *   geste, octets lus sur le clavier.
 */

import { localizedError, msg, t } from '../i18n/index.js';
import { toHex } from '../protocol/bytes.js';
import { actionOf, decodeAction, encodeNone, isNoneAction } from '../protocol/records.js';
import { setModuleGesture, setModuleSetting } from '../model/profile.js';
import { buildAction, editorStateFromAction, sameEditorState } from './editor-model.js';
import { plainActionLabel } from './format.js';
import {
  MODULE_TYPE,
  TICK_ANGLES,
  TICK_ANGLE_INDEX,
  COMBINED_VALUES,
  combinedActions,
  combinedPairProblems,
  combinedPartnerSlots,
  combinedValueOf,
  decodeSetting,
  encodeSetting,
  gestureGroups,
  gestureOfSlot,
  gestureSlotName,
  isGestureSlot,
  moduleTypeInfo,
  settingDefs,
  settingRecordShapeProblems,
  ticksToAngle,
} from '../model/module-settings.js';

const TYPE_ORDER = [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE];

/** Choix « Aucune action » du sélecteur de valeur combinée (`07 00` sur les deux moitiés). */
export const COMBINED_NONE = 'none';

/** Choix du sélecteur « Valeur combinée » : aucune action, puis le catalogue de NayaFlow. */
export function combinedOptions() {
  return [
    { key: COMBINED_NONE, label: t('modules.combined.none') },
    ...Object.entries(COMBINED_VALUES).map(([key, v]) => ({ key, label: v.label })),
  ];
}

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
        label: info
          ? t('modules.entry.named', { name: info.name, index: e.index })
          : e.b2 === MODULE_TYPE.EMPTY
            ? t('modules.entry.empty', { index: e.index })
            : t('modules.entry.unknownType', { index: e.index, type: e.b2.toString(16) }),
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
    if (byte === 0) return t('modules.warning.angleZero');
    if (!TICK_ANGLES.has(byte)) return t('modules.warning.angleOutside', { angle: byte });
    return null;
  }
  if (byte < def.min || byte > def.max) return t('modules.warning.outOfBounds', { value: byte, min: def.min, max: def.max });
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
    const shape = rec ? settingRecordShapeProblems(rec.raw) : [msg('modules.problem.recordMissing')];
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
      problem: shape.length ? shape.join(t('modules.problem.separator')) : null,
    };
  });
}

function actionInfo(rec) {
  if (!rec) return { action: t('modules.action.absent'), plain: t('modules.action.absent'), hex: '', empty: false };
  const d = decodeAction(actionOf(rec));
  // `[i] 00 00` : emplacement vide, pas une liaison bluetooth.
  const empty = d.behaviour === 'empty';
  const emptyText = t('modules.action.emptySlot');
  return { action: empty ? emptyText : d.label, plain: empty ? emptyText : plainActionLabel(d).full, hex: toHex(rec.raw), empty };
}

/**
 * Gestes d'une config, regroupés comme dans NayaFlow. Chaque moitié :
 * `{ slot, name, label, editable, readonly, combinedOnly, action, plainAction, hex, readAction,
 * readPlainAction, readHex, modified }` (`plain…` : libellés du mode normal, sans jargon).
 * Un geste porte `combined` (valeur combinée reconnue dans la cible, éventuellement
 * inversée, sinon null), `combinable` (le sélecteur propose `combinedOptions()`)
 * et `combinedSelected` : choix à présélectionner (clé du catalogue si les deux
 * moitiés forment une valeur dans le sens de NayaFlow, `COMBINED_NONE` si les
 * deux sont sans action, sinon null = « moitiés séparées »). `hidden` : index
 * des emplacements de gestes masqués par NayaFlow (non affichés).
 */
export function gestureModel({ reference, target, configIndex }) {
  const typeByte = typeOf(reference, configIndex);
  if (!moduleTypeInfo(typeByte) || !target.moduleConfig(configIndex)) return { groups: [], hidden: [] };
  const shown = new Set();
  const cfgRecords = target.moduleConfig(configIndex).records;
  const changed = new Set(
    cfgRecords.filter((r) => toHex(r.raw) !== toHex(recordOf(reference, configIndex, r.index)?.raw ?? new Uint8Array())).map((r) => r.index),
  );
  // Refus du plan propres à un geste : moitié de valeur combinée modifiée seule.
  // Mêmes emplacements contrôlés que par le plan : moitiés modifiées, plus l'autre
  // moitié quand la valeur doit partir entière (`combinedPartnerSlots`).
  const problemsOf = (g) => {
    if (!g.combinable) return [];
    const set = new Set([g.first, g.second].filter((slot) => changed.has(slot)));
    if (!set.size) return [];
    for (const slot of combinedPartnerSlots(typeByte, cfgRecords, set)) set.add(slot);
    return combinedPairProblems(typeByte, cfgRecords, set);
  };
  const groups = gestureGroups(typeByte).map((group) => ({
    key: group.key,
    label: group.label,
    gestures: group.gestures.map((g) => {
      const halves = g.halves.map((half) => {
        shown.add(half.slot);
        const rec = recordOf(target, configIndex, half.slot);
        const refRec = recordOf(reference, configIndex, half.slot);
        const now = actionInfo(rec);
        const read = actionInfo(refRec);
        return {
          slot: half.slot,
          name: gestureSlotName(typeByte, half.slot),
          label: half.label,
          editable: !half.readonly && !half.combinedOnly && Boolean(rec),
          readonly: half.readonly,
          combinedOnly: half.combinedOnly,
          action: now.action,
          plainAction: now.plain,
          hex: now.hex,
          readAction: read.action,
          readPlainAction: read.plain,
          readHex: read.hex,
          modified: Boolean(rec && refRec) && now.hex !== read.hex,
        };
      });
      let combined = null;
      let bothNone = false;
      if (g.kind === 'axis') {
        const a = recordOf(target, configIndex, g.first);
        const b = recordOf(target, configIndex, g.second);
        combined = a && b ? combinedValueOf(actionOf(a), actionOf(b)) : null;
        bothNone = Boolean(a && b) && isNoneAction(actionOf(a)) && isNoneAction(actionOf(b));
      }
      const combinable = g.combinable && !g.readonly;
      return {
        key: g.key,
        label: g.label,
        kind: g.kind,
        readonly: g.readonly,
        nayaflow: g.nayaflow,
        combined,
        combinable,
        combinedSelected: !combinable ? null : combined && !combined.inverted ? combined.key : bothNone ? COMBINED_NONE : null,
        problems: problemsOf(g),
        halves,
      };
    }),
  }));
  const hidden = target
    .moduleConfig(configIndex)
    .records.filter((r) => isGestureSlot(typeByte, r.index) && !shown.has(r.index))
    .map((r) => r.index);
  return { groups, hidden };
}

/** État du formulaire d'action d'un emplacement de geste, d'après la cible. */
export function gestureEditorState(target, configIndex, slot) {
  const rec = recordOf(target, configIndex, slot);
  return rec ? editorStateFromAction(actionOf(rec), { gesture: true }) : null;
}

/**
 * Applique le formulaire d'action à un emplacement de geste. Si le formulaire
 * équivaut à l'action actuelle, ou n'a pas changé depuis son ouverture
 * (`initial` : l'action lue peut ne pas être représentable, une moitié de
 * valeur combinée par exemple), la cible est renvoyée telle quelle : un
 * emplacement non modifié n'est jamais réencodé.
 */
export function applyGestureEdit(reference, target, configIndex, slot, state, { initial = null } = {}) {
  const current = gestureEditorState(target, configIndex, slot);
  if (current?.supported && sameEditorState(current, state)) return target;
  if (initial && sameEditorState(initial, state)) return target;
  checkSeparatelyEditable(reference, configIndex, slot);
  return setModuleGesture(target, configIndex, slot, buildAction(state, { gesture: true }));
}

/** Refuse un emplacement non affiché, ou qui ne s'écrit qu'en valeur combinée (Tune 0x14). */
function checkSeparatelyEditable(reference, configIndex, slot) {
  const found = gestureOfSlot(typeOf(reference, configIndex), slot);
  if (!found) throw localizedError(RangeError, 'modules.errors.slotNotEditable', { slot: slot.toString(16) });
  if (found.half.combinedOnly) {
    throw localizedError(RangeError, 'modules.errors.combinedOnly', { gesture: found.gesture.label, half: found.half.label, slot: slot.toString(16) });
  }
}

/**
 * Écrit une valeur combinée (clé du catalogue) ou `COMBINED_NONE` sur les deux
 * emplacements d'un axe combinable (octet bas du code NayaCore = 1re action),
 * dans le sens de NayaFlow : le sens inversé (`module_bindings.invert` de
 * NayaFlow) n'a jamais été vu écrit. Une moitié déjà à la bonne valeur n'est
 * pas réencodée (le plan l'ajoute si la valeur doit partir entière).
 */
export function applyCombinedValue(reference, target, configIndex, gestureKey, valueKey) {
  const typeByte = typeOf(reference, configIndex);
  const gesture = gestureGroups(typeByte)
    .flatMap((g) => g.gestures)
    .find((g) => g.key === gestureKey);
  if (!gesture || !gesture.combinable || gesture.readonly) {
    throw localizedError(RangeError, 'modules.errors.combinedNotOffered', { gesture: String(gestureKey) });
  }
  if (valueKey !== COMBINED_NONE && !Object.hasOwn(COMBINED_VALUES, valueKey ?? '')) {
    throw localizedError(RangeError, 'modules.errors.combinedUnknown', { gesture: gesture.label, value: String(valueKey) });
  }
  const { first, second } = valueKey === COMBINED_NONE ? { first: encodeNone(), second: encodeNone() } : combinedActions(valueKey, false);
  const same = (slot, bytes) => toHex(actionOf(recordOf(target, configIndex, slot))) === toHex(bytes);
  let next = target;
  if (!same(gesture.first, first)) next = setModuleGesture(next, configIndex, gesture.first, first);
  if (!same(gesture.second, second)) next = setModuleGesture(next, configIndex, gesture.second, second);
  return next;
}

/** Ouvre le formulaire d'un emplacement de geste ; `initial` garde l'état d'ouverture. */
export function openGestureEditor(target, configIndex, slot) {
  const ed = gestureEditorState(target, configIndex, slot);
  if (!ed) return null;
  return { config: configIndex, slot, ed, initial: { ...ed, mods: [...ed.mods] }, query: '', error: null, notice: null };
}

/**
 * Applique un formulaire ouvert par `openGestureEditor`. `changed` faux : le
 * formulaire n'a rien changé (même action, ou état d'ouverture), rien n'est écrit.
 */
export function applyGestureEditor(reference, target, edit) {
  const next = applyGestureEdit(reference, target, edit.config, edit.slot, edit.ed, { initial: edit.initial });
  return { target: next, changed: next !== target };
}

/** Efface un geste (`07 00`) ; rien ne change s'il est déjà sans action. */
export function clearGesture(reference, target, configIndex, slot) {
  const rec = recordOf(target, configIndex, slot);
  if (rec && isNoneAction(actionOf(rec))) return target;
  checkSeparatelyEditable(reference, configIndex, slot);
  return setModuleGesture(target, configIndex, slot, encodeNone());
}

/**
 * Applique une valeur de l'interface (encodée d'après le type lu dans la
 * référence, puis validée par `setModuleSetting`).
 */
export function applySetting(reference, target, configIndex, index, value) {
  const typeByte = typeOf(reference, configIndex);
  return setModuleSetting(target, configIndex, index, encodeSetting(typeByte, index, value));
}

/** Remet l'enregistrement lu sur le clavier, réglage ou geste (sans contrôle : c'est la lecture). */
export function resetRecord(reference, target, configIndex, index) {
  const refRec = recordOf(reference, configIndex, index);
  if (!refRec) throw localizedError(RangeError, 'modules.errors.recordNotRead', { config: configIndex, index: index.toString(16) });
  const next = target.clone();
  const c = next.moduleConfig(configIndex);
  if (!c) throw localizedError(RangeError, 'modules.errors.configMissing', { config: configIndex });
  c.records = c.records.map((r) => (r.index === index ? refRec : r));
  return next;
}

