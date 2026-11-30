/**
 * @module model/module-settings
 *
 * Table unique des réglages des modules Naya (Touch = pavé tactile, Track =
 * trackball, Tune = molette) et de leurs gestes (emplacements, regroupement
 * de NayaFlow, ce qui est modifiable). Utilisée par le modèle
 * (`setModuleSetting`, `setModuleGesture`, `diffToWritePlan`), la liste blanche
 * (contenu de WRITE MODULE CONFIG DATA) et l'interface. Il ne dépend que de
 * `protocol/records.js` (décodage et formes d'actions admises).
 * Choix assumé : `protocol/whitelist.js` et `device/fake-keyboard.js` importent
 * ce module de `model/` (table partagée, sans dépendance en retour).
 *
 * Faits établis par la capture `strace-modules.txt` (26/11/2026, 8 écritures
 * relues à l'identique) :
 * - le type d'une config vient de son entrée dans la liste des configs
 *   (3e octet, `entry.b2`) : 0x00 TOUCH, 0x01 TRACK, 0x02 TUNE, 0x80 vide ;
 *   l'index de la config ne dit rien de son type ;
 * - un flux de config compte 40 enregistrements, index 0x00-0x27 ; les
 *   emplacements de réglages sont, par index (comme NayaCore) : Touch et Track
 *   0x00-0x04, Tune 0x00-0x07 ; au-delà, ce sont des emplacements de gestes ;
 * - un réglage s'écrit `[index] 01 01 [valeur u8]`.
 *
 * Bornes et valeurs par défaut : celles de l'interface NayaFlow 1.25.1, pas
 * celles du firmware (inconnues). L'index 0x04 (MODE) n'est réglable nulle part
 * dans NayaFlow : il n'est jamais écrit. Toute valeur écrite reste < 0x80
 * (NayaCore étend chaque octet en signé à la lecture).
 *
 * « Crans par tour » (Tune 0x05) : l'octet stocké est un **angle** en degrés,
 * `Math.trunc(360 / crans)` (100 → 3, 25 → 14, 36 → 10 en capture). L'octet fait
 * foi ; pour l'afficher, `crans = Math.floor(360 / angle)`, ramené dans 5-170
 * (l'angle 2 donnerait 180, hors des bornes du curseur).
 *
 * API publique :
 * - `MODULE_TYPE` `{ TOUCH, TRACK, TUNE, EMPTY }`, `CONFIG_RECORD_COUNT` (0x28),
 *   `MODE_INDEX` (0x04), `TICK_ANGLE_INDEX` (0x05).
 * - `moduleTypeInfo(typeByte) → { type, key, name, title, settingSlots } | null`.
 * - `settingSlotCount(typeByte) → number` (0 si type inconnu ou vide).
 * - `isSettingSlot(typeByte, index)`, `isGestureSlot(typeByte, index)`.
 * - `settingDefs(typeByte) → SettingDef[]` : réglages dans l'ordre d'affichage
 *   de NayaFlow, puis MODE (lecture seule). `settingDef(typeByte, index)`.
 *   `SettingDef = { index, key, name, label, description, control: 'slider'|'toggle'|'readonly',
 *   min, max, defaultValue, unit, icon }` (bornes et défaut en unités de l'interface).
 * - `ticksToAngle(crans)`, `angleToTicks(angle)` (crans affichés, bornés à 5-170 ;
 *   null si angle ≤ 0), `TICKS_MIN`, `TICKS_MAX`, `TICK_ANGLES`
 *   (ensemble des angles atteignables depuis 5-170 crans).
 * - `encodeSetting(typeByte, index, valeurInterface) → octet` (lève `RangeError`),
 *   `decodeSetting(typeByte, index, octet) → valeurInterface | null`.
 * - `settingWriteProblems({ configIndex, typeByte, index, value }) → string[]` :
 *   validation d'un octet à écrire (config, type, index, octet), commune au
 *   modèle, au plan et à la liste blanche. `encodeSetting` contrôle en plus la
 *   saisie en unités de l'interface (crans 5-170) avant conversion.
 * - `settingRecordShapeProblems(raw) → string[]` : `raw` doit être `[i] 01 01 [v]`.
 * - `moduleConfigTypes(profile) → Map<indexConfig, typeByte>` (d'après la liste lue).
 * - `gestureSlotName(typeByte, index)`, `moduleRecordName(typeByte, index)`
 *   (réglage ou geste, sinon null).
 * - Gestes (capture `strace-gestes.txt`, 26/11/2026, 7 écritures relues à
 *   l'identique) : un geste s'écrit comme une touche, `[index][TYPE][LEN][données]` ;
 *   l'effacer, c'est écrire `07 00`.
 *   - `gestureGroups(typeByte) → GestureGroup[]` : onglets et gestes visibles dans
 *     NayaFlow, dans son ordre. `GestureGroup = { key, label, gestures: Gesture[] }`,
 *     `Gesture = { key, label, kind: 'axis'|'single', first, second, combinable,
 *     halves: [{ slot, label, readonly, combinedOnly }], readonly, nayaflow }` ; pour un
 *     axe, `first` est l'emplacement qui reçoit la 1re action d'une valeur
 *     combinée (octet bas du code NayaCore), `second` la 2e ; `combinable` : l'axe
 *     propose tout le catalogue `COMBINED_VALUES` ; `combinedOnly` : moitié qui ne
 *     s'écrit qu'avec l'autre, en valeur combinée (Tune 0x14) ; `readonly` :
 *     raison de la lecture seule, `nayaflow` : ce que NayaFlow affiche.
 *   - `gestureOfSlot(typeByte, index) → { group, gesture, half } | null`.
 *   - `COMBINED_VALUES` : catalogue des valeurs combinées de NayaFlow, valeurs LED
 *     comprises : `{ [clé]: { label, nayaflow, first, second } }`, où `first` et
 *     `second` sont des descripteurs d'action `{ mouse: [p1, p2] }`,
 *     `{ key: [usage, page] }` ou `{ led: opération }` ;
 *     `combinedActions(key, inverted) → { first, second }` (actions),
 *     `combinedValueOf(firstAction, secondAction) → { key, inverted, label } | null`.
 *   - `gestureWriteProblems({ configIndex, typeByte, index, action }) → string[]` :
 *     validation d'une action à écrire dans un geste (emplacement modifiable,
 *     forme admise), commune au modèle, au plan et à la liste blanche.
 *   - `combinedPairProblems(typeByte, records, indexes) → string[]` : un
 *     déplacement, défilement ou LED n'est admis qu'en paire complète formant une
 *     valeur du catalogue, dans le sens de NayaFlow ; une moitié `combinedOnly`
 *     seulement avec l'autre, en valeur du catalogue ou « aucune action » des
 *     deux côtés ; `records` = enregistrements écrits (plan : config cible ;
 *     liste blanche : ceux de la trame).
 *   - `combinedPartnerSlots(typeByte, records, changedIndexes) → number[]` :
 *     emplacements à écrire en plus pour qu'une valeur combinée parte entière.
 *
 * Capture `strace-gestes2.txt` (26/11/2026, 14:22-14:28, 3 flashs, 8 écritures
 * accusées) : valeurs combinées Volume sur les pincer/écarter Touch et Tune,
 * déplacement du pointeur sur la rotation du Track ; NayaFlow n'écrit le pincer
 * Tune (0x14) qu'avec l'écarter (0x15) ; une action LED simple part comme une
 * touche nulle `01 04 00 00 00 00` (jamais écrite ici). Capture `strace-led.txt`
 * (15:13, 1 flash, 3 écritures) : une valeur combinée LED s'écrit en rgb_ug.
 */

import { decodeAction, encodeKey, encodeMouse, encodeRgb, isNoneAction, writableGestureActionProblems } from '../protocol/records.js';
import { localizedError, msg, t } from '../i18n/index.js';

export const MODULE_TYPE = Object.freeze({ TOUCH: 0x00, TRACK: 0x01, TUNE: 0x02, EMPTY: 0x80 });
/** Nombre d'enregistrements d'une config (index 0x00-0x27) ; NayaCore rejette un index ≥ 0x28. */
export const CONFIG_RECORD_COUNT = 0x28;
export const MODE_INDEX = 0x04;
export const TICK_ANGLE_INDEX = 0x05;

const typeInfo = (type, key, name, settingSlots, titleKey) => ({
  type,
  key,
  name,
  get title() {
    return t(titleKey);
  },
  settingSlots,
});

const TYPES = {
  [MODULE_TYPE.TOUCH]: typeInfo(MODULE_TYPE.TOUCH, 'touch', 'Touch', 5, 'model.modules.title.touch'),
  [MODULE_TYPE.TRACK]: typeInfo(MODULE_TYPE.TRACK, 'track', 'Track', 5, 'model.modules.title.track'),
  [MODULE_TYPE.TUNE]: typeInfo(MODULE_TYPE.TUNE, 'tune', 'Tune', 8, 'model.modules.title.tune'),
};

export function moduleTypeInfo(typeByte) {
  return TYPES[typeByte] ?? null;
}

export function settingSlotCount(typeByte) {
  return TYPES[typeByte]?.settingSlots ?? 0;
}

const isIndex = (i) => Number.isInteger(i) && i >= 0 && i < CONFIG_RECORD_COUNT;

export function isSettingSlot(typeByte, index) {
  return isIndex(index) && index < settingSlotCount(typeByte);
}

export function isGestureSlot(typeByte, index) {
  return Boolean(TYPES[typeByte]) && isIndex(index) && index >= settingSlotCount(typeByte);
}

// ---------------------------------------------------------------------------
// Crans par tour ↔ angle
// ---------------------------------------------------------------------------

export const TICKS_MIN = 5;
export const TICKS_MAX = 170;

/** Angle stocké pour un nombre de crans (troncature, comme NayaCore). */
export function ticksToAngle(ticks) {
  return Math.trunc(360 / ticks);
}

/**
 * Nombre de crans affiché pour un angle lu : `Math.floor(360 / angle)`, ramené
 * dans les bornes du curseur (5-170). null si l'angle ne se convertit pas.
 */
export function angleToTicks(angle) {
  if (!Number.isInteger(angle) || angle <= 0) return null;
  return Math.min(TICKS_MAX, Math.max(TICKS_MIN, Math.floor(360 / angle)));
}

/** Angles atteignables depuis l'interface NayaFlow (5 à 170 crans). */
export const TICK_ANGLES = Object.freeze(
  new Set(Array.from({ length: TICKS_MAX - TICKS_MIN + 1 }, (_, i) => ticksToAngle(TICKS_MIN + i))),
);

// ---------------------------------------------------------------------------
// Table des réglages
// ---------------------------------------------------------------------------

const ALL = [MODULE_TYPE.TOUCH, MODULE_TYPE.TRACK, MODULE_TYPE.TUNE];

/**
 * Réglages, dans l'ordre d'affichage de NayaFlow (orderId) ; `defaultValue`
 * peut dépendre du type. Bornes et défauts : interface NayaFlow.
 */
const SETTINGS = [
  {
    index: 0x01,
    key: 'scroll_speed',
    name: 'SCROLL_SPEED',
    label: 'model.settings.scrollSpeed.label',
    description: {
      [MODULE_TYPE.TOUCH]: 'model.settings.scrollSpeed.description.touch',
      [MODULE_TYPE.TRACK]: 'model.settings.scrollSpeed.description.track',
      [MODULE_TYPE.TUNE]: 'model.settings.scrollSpeed.description.tune',
    },
    control: 'slider',
    min: 1,
    max: 100,
    defaultValue: { [MODULE_TYPE.TOUCH]: 50, [MODULE_TYPE.TRACK]: 10, [MODULE_TYPE.TUNE]: 10 },
    icon: 'speed',
    types: ALL,
  },
  {
    index: 0x00,
    key: 'pointer_speed',
    name: 'POINTER_SPEED',
    label: 'model.settings.pointerSpeed.label',
    description: 'model.settings.pointerSpeed.description',
    control: 'slider',
    min: 1,
    max: 100,
    defaultValue: 10,
    icon: 'speed',
    types: ALL,
  },
  {
    index: 0x02,
    key: 'pointer_acceleration',
    name: 'POINTER_ACCELERATION',
    label: 'model.settings.pointerAcceleration.label',
    description: 'model.settings.pointerAcceleration.description',
    control: 'slider',
    min: 1,
    max: 100,
    defaultValue: 50,
    icon: 'trending_up',
    types: ALL,
  },
  {
    index: 0x03,
    key: 'pointer_acceleration_toggle',
    name: 'POINTER_ACCELERATION_TOGGLE',
    label: 'model.settings.pointerAccelerationToggle.label',
    description: 'model.settings.pointerAccelerationToggle.description',
    control: 'toggle',
    min: 0,
    max: 1,
    defaultValue: 1,
    icon: 'trending_flat',
    types: ALL,
  },
  {
    index: TICK_ANGLE_INDEX,
    key: 'tick_angle',
    name: 'TICK_ANGLE',
    label: 'model.settings.tickAngle.label',
    description: 'model.settings.tickAngle.description',
    control: 'slider',
    min: TICKS_MIN,
    max: TICKS_MAX,
    defaultValue: 72,
    unit: 'model.settings.tickAngle.unit',
    icon: 'rotate_right',
    types: [MODULE_TYPE.TUNE],
  },
  {
    index: 0x06,
    key: 'tick_current',
    name: 'TICK_CURRENT',
    label: 'model.settings.tickCurrent.label',
    description: 'model.settings.tickCurrent.description',
    control: 'slider',
    min: 0,
    max: 100,
    defaultValue: 75,
    icon: 'fitness_center',
    types: [MODULE_TYPE.TUNE],
  },
  {
    index: 0x07,
    key: 'tick_toggle',
    name: 'TICK_TOGGLE',
    label: 'model.settings.tickToggle.label',
    description: 'model.settings.tickToggle.description',
    control: 'toggle',
    min: 0,
    max: 1,
    defaultValue: 1,
    icon: 'vibration',
    types: [MODULE_TYPE.TUNE],
  },
  {
    index: MODE_INDEX,
    key: 'mode',
    name: 'MODE',
    label: 'model.settings.mode.label',
    description: 'model.settings.mode.description',
    control: 'readonly',
    icon: null,
    types: ALL,
  },
];

function resolve(def, typeByte) {
  const pick = (v) => (v && typeof v === 'object' ? v[typeByte] : v);
  const description = pick(def.description);
  return Object.freeze({
    index: def.index,
    key: def.key,
    name: def.name,
    get label() {
      return t(def.label);
    },
    get description() {
      return t(description);
    },
    control: def.control,
    min: def.min ?? null,
    max: def.max ?? null,
    defaultValue: pick(def.defaultValue) ?? null,
    get unit() {
      return def.unit ? t(def.unit) : '';
    },
    icon: def.icon,
  });
}

/** Réglages d'un type, ordre NayaFlow, MODE en dernier (lecture seule). */
export function settingDefs(typeByte) {
  if (!TYPES[typeByte]) return [];
  return SETTINGS.filter((d) => d.types.includes(typeByte)).map((d) => resolve(d, typeByte));
}

export function settingDef(typeByte, index) {
  const d = SETTINGS.find((x) => x.index === index && x.types.includes(typeByte));
  return d && TYPES[typeByte] ? resolve(d, typeByte) : null;
}

/** Libellé d'un réglage en message différé (paramètre d'une erreur ou d'un problème). */
function settingLabelMsg(typeByte, index) {
  return msg(SETTINGS.find((x) => x.index === index && x.types.includes(typeByte)).label);
}

// ---------------------------------------------------------------------------
// Encodage et validation
// ---------------------------------------------------------------------------

const hex2 = (n) => n.toString(16).padStart(2, '0');
const hx = (n) => (Number.isInteger(n) && n >= 0 ? `0x${hex2(n)}` : String(n));
/** « config c, enregistrement 0xii » (début des problèmes d'écriture). */
const whereMsg = (configIndex, index) => msg('model.problems.where', { config: String(configIndex), record: hx(index) });

/** Valeur de l'interface → octet stocké. Lève `RangeError` (valeur hors bornes, non entière…). */
export function encodeSetting(typeByte, index, value) {
  const def = settingDef(typeByte, index);
  if (!def || def.control === 'readonly') throw localizedError(RangeError, 'errors.moduleSettings.notEditable', { index: hx(index) });
  if (!Number.isInteger(value)) throw localizedError(RangeError, 'errors.moduleSettings.notInteger', { label: settingLabelMsg(typeByte, index), value: String(value) });
  if (value < def.min || value > def.max) {
    throw localizedError(RangeError, 'errors.moduleSettings.outOfRange', { label: settingLabelMsg(typeByte, index), value, min: def.min, max: def.max });
  }
  return index === TICK_ANGLE_INDEX ? ticksToAngle(value) : value;
}

/** Octet stocké → valeur de l'interface (crans pour l'angle). null si non convertible. */
export function decodeSetting(typeByte, index, byte) {
  if (!Number.isInteger(byte)) return null;
  return index === TICK_ANGLE_INDEX && typeByte === MODULE_TYPE.TUNE ? angleToTicks(byte) : byte;
}

/**
 * Problèmes qui interdisent d'écrire l'octet `value` dans le réglage `index`
 * de la config `configIndex`, de type `typeByte` (lu dans la liste). Vide = autorisé.
 * Validation de l'octet stocké, commune au modèle, au plan et à la liste blanche
 * (`encodeSetting` contrôle seulement la saisie, en unités de l'interface).
 * `value` absent (`undefined`) : seul l'emplacement (config, type, index) est contrôlé.
 */
export function settingWriteProblems({ configIndex, typeByte, index, value }) {
  const where = whereMsg(configIndex, index);
  if (!Number.isInteger(configIndex) || configIndex <= 0 || configIndex > 0xff) {
    return [msg('model.problems.configNeverWritten', { where, config: String(configIndex) })];
  }
  const info = TYPES[typeByte];
  if (!info) {
    if (typeByte === undefined || typeByte === null) return [msg('model.problems.notInConfigList', { where })];
    return [msg('model.problems.typeWithoutSetting', { where, type: hx(typeByte) })];
  }
  if (!isIndex(index)) return [msg('model.problems.indexOutOfRange', { where })];
  if (index === MODE_INDEX) return [msg('model.problems.modeNeverWritten', { where })];
  if (index >= info.settingSlots) return [msg('model.problems.gestureSlotNotSetting', { where, module: info.name })];
  const def = settingDef(typeByte, index);
  if (!def || def.control === 'readonly') return [msg('model.problems.unknownSetting', { where, module: info.name })];
  if (value === undefined) return []; // contrôle de l'emplacement seul
  const label = settingLabelMsg(typeByte, index);
  if (!Number.isInteger(value) || value < 0 || value > 0xff) return [msg('model.problems.byteInvalid', { where, label, value: String(value) })];
  if (value >= 0x80) return [msg('model.problems.byteTooHigh', { where, label, value: hx(value) })];
  if (index === TICK_ANGLE_INDEX) {
    if (!TICK_ANGLES.has(value)) return [msg('model.problems.angleUnreachable', { where, label, value, min: TICKS_MIN, max: TICKS_MAX })];
    return [];
  }
  if (value < def.min || value > def.max) {
    return [msg('model.problems.outOfUiRange', { where, label, value, min: def.min, max: def.max })];
  }
  return [];
}

/** Un réglage existant ou écrit doit être exactement `[i] 01 01 [v]`. */
export function settingRecordShapeProblems(raw) {
  if (!raw || raw.length !== 4 || raw[1] !== 0x01 || raw[2] !== 0x01) {
    const bytes = raw ? Array.from(raw, hex2).join(' ') : msg('model.problems.absent');
    return [msg('model.problems.settingShape', { bytes })];
  }
  return [];
}

/** Types des configs d'après la liste lue : `Map<index, typeByte>`. */
export function moduleConfigTypes(profile) {
  return new Map((profile?.moduleConfigList?.entries ?? []).map((e) => [e.index, e.b2]));
}

// ---------------------------------------------------------------------------
// Noms des emplacements de gestes (table de NayaCore, rapport (c))
// ---------------------------------------------------------------------------

const fingerSlots = (pinch) => [
  ...['TAP_1', 'RELEASE_1', 'UP_1', 'DOWN_1', 'LEFT_1', 'RIGHT_1'],
  ...['TAP_2', 'RELEASE_2', 'UP_2', 'DOWN_2', 'LEFT_2', 'RIGHT_2', ...pinch],
  ...['TAP_3', 'RELEASE_3', 'UP_3', 'DOWN_3', 'LEFT_3', 'RIGHT_3'],
  ...['TAP_4', 'RELEASE_4', 'UP_4', 'DOWN_4', 'LEFT_4', 'RIGHT_4'],
];

const slots = (first, names) => Object.fromEntries(names.map((n, i) => [first + i, n]));

const GESTURE_NAMES = {
  [MODULE_TYPE.TOUCH]: slots(0x05, fingerSlots(['PINCH_2', 'SPREAD_2'])),
  [MODULE_TYPE.TRACK]: slots(0x05, ['UP', 'DOWN', 'LEFT', 'RIGHT', 'ROTATE_CW', 'ROTATE_CCW', 'BUTTON_1', 'BUTTON_2', 'BUTTON_3', 'BUTTON_4']),
  [MODULE_TYPE.TUNE]: slots(0x08, [...fingerSlots(['PINCH_IN_2', 'PINCH_OUT_2']), 'CLOCKWISE_ROTATE', 'COUNTER_CLOCKWISE_ROTATE']),
};

export function gestureSlotName(typeByte, index) {
  return GESTURE_NAMES[typeByte]?.[index] ?? null;
}

/** Nom NayaCore d'un enregistrement de config : réglage ou geste, sinon null. */
export function moduleRecordName(typeByte, index) {
  if (isSettingSlot(typeByte, index)) return settingDef(typeByte, index)?.name ?? null;
  return gestureSlotName(typeByte, index);
}

// ---------------------------------------------------------------------------
// Gestes : regroupement de NayaFlow et emplacements modifiables
// ---------------------------------------------------------------------------

const LOCKED = 'model.gestures.readonly.locked';

/** Clés de traduction des textes de chaque geste, groupe ou moitié (problèmes d'écriture). */
const TEXT_KEYS = new WeakMap();
const textOf = (k) => (k === null ? null : typeof k === 'string' ? t(k) : t(k.key, k.params));
const msgOf = (k) => (k === null ? null : typeof k === 'string' ? msg(k) : msg(k.key, k.params));
/** Remplace les champs `keys` de `obj` (déjà présents, ordre conservé) par des accesseurs traduits. */
function withTexts(obj, keys) {
  for (const [prop, k] of Object.entries(keys)) Object.defineProperty(obj, prop, { get: () => textOf(k), enumerable: true });
  TEXT_KEYS.set(obj, keys);
  return obj;
}

/**
 * Moitiés d'un axe : `[emplacement, libellé, lectureSeule?]`, dans l'ordre
 * d'affichage. `opts.combinable` : l'axe propose le catalogue des valeurs
 * combinées ; `opts.combinedOnly` : emplacements qui ne s'écrivent qu'en valeur
 * combinée (avec l'autre moitié).
 */
const gestureTexts = (label, opts) => ({
  label,
  readonly: opts.readonly ?? null,
  ...(opts.nayaflowKey ? { nayaflow: opts.nayaflowKey } : {}),
});
const axis = (key, label, first, second, halves, opts = {}) =>
  withTexts(
    {
      key,
      label: null,
      kind: 'axis',
      first,
      second,
      combinable: Boolean(opts.combinable),
      halves: halves.map(([slot, l, ro = null]) =>
        withTexts(
          {
            slot,
            label: null,
            readonly: null,
            combinedOnly: (opts.combinedOnly ?? []).includes(slot),
          },
          { label: l, readonly: ro ?? opts.readonly ?? null },
        ),
      ),
      readonly: null,
      nayaflow: opts.nayaflow ?? null,
    },
    gestureTexts(label, opts),
  );
const single = (key, label, slot, opts = {}) =>
  withTexts(
    {
      key,
      label: null,
      kind: 'single',
      first: slot,
      second: null,
      combinable: false,
      halves:
        slot === null ? [] : [withTexts({ slot, label: '', readonly: null, combinedOnly: false }, { readonly: opts.readonly ?? null })],
      readonly: null,
      nayaflow: opts.nayaflow ?? null,
    },
    gestureTexts(label, opts),
  );
/** Groupe de gestes (onglet de NayaFlow). */
const group = (key, label, gestures) => withTexts({ key, label: null, gestures }, { label });

const UP = 'model.gestures.half.up';
const DOWN = 'model.gestures.half.down';
const LEFT = 'model.gestures.half.left';
const RIGHT = 'model.gestures.half.right';

/**
 * Gestes affichés par NayaFlow (rapport UI §2, table des emplacements (c)).
 * Axes combinables (`combinable`, tout le catalogue `COMBINED_VALUES`) : ceux
 * où une lecture ou une capture montre une valeur combinée (orientation
 * `first`/`second` vérifiée sur le clavier), plus les pincer/écarter 2 doigts
 * Touch et Tune (capture `strace-gestes2.txt`). Ailleurs (molette Tune, Tune 2
 * et 3 doigts horizontal, axes `lockedToSplit` de NayaFlow : Touch 3 et 4
 * doigts), les moitiés se modifient séparément.
 * Masqués comme dans NayaFlow : doubles appuis, RELEASE_n, pincer 3/4 doigts du
 * Touch, Tune 4 doigts, Track 0x0f-0x13, emplacements `00 00`.
 */
const GESTURE_GROUPS = {
  [MODULE_TYPE.TOUCH]: [
    group('1_finger', 'model.gestures.group.oneFinger', [
      axis('vertical:touch:1_finger', 'model.gestures.vertical', 0x08, 0x07, [[0x07, UP], [0x08, DOWN]], {
        readonly: LOCKED,
        nayaflowKey: 'model.gestures.nayaflow.pointerVertical',
      }),
      axis('horizontal:touch:1_finger', 'model.gestures.horizontal', 0x09, 0x0a, [[0x09, LEFT], [0x0a, RIGHT]], {
        readonly: LOCKED,
        nayaflowKey: 'model.gestures.nayaflow.pointerHorizontal',
      }),
      single('tap:touch:1_finger', 'model.gestures.tap', 0x05, { readonly: LOCKED, nayaflow: 'M1' }),
    ]),
    group('2_fingers', 'model.gestures.group.twoFingers', [
      axis('vertical:touch:2_fingers', 'model.gestures.vertical', 0x0e, 0x0d, [[0x0d, UP], [0x0e, DOWN]], { combinable: true }),
      axis('horizontal:touch:2_fingers', 'model.gestures.horizontal', 0x0f, 0x10, [[0x0f, LEFT], [0x10, RIGHT]], { combinable: true }),
      axis('pinch&spread:touch:2_fingers', 'model.gestures.pinchSpread', 0x11, 0x12, [[0x11, 'model.gestures.half.pinch'], [0x12, 'model.gestures.half.spread']], { combinable: true }),
      single('tap:touch:2_fingers', 'model.gestures.tap', 0x0b, { readonly: LOCKED, nayaflow: 'M2' }),
    ]),
    group('3_fingers', 'model.gestures.group.threeFingers', [
      axis('vertical:touch:3_fingers', 'model.gestures.vertical', 0x16, 0x15, [[0x15, UP], [0x16, DOWN]]),
      axis('horizontal:touch:3_fingers', 'model.gestures.horizontal', 0x17, 0x18, [[0x17, LEFT], [0x18, RIGHT]]),
      single('tap:touch:3_fingers', 'model.gestures.tap', 0x13),
    ]),
    group('4_fingers', 'model.gestures.group.fourFingers', [
      axis('vertical:touch:4_fingers', 'model.gestures.vertical', 0x1c, 0x1b, [[0x1b, UP], [0x1c, DOWN]]),
      axis('horizontal:touch:4_fingers', 'model.gestures.horizontal', 0x1d, 0x1e, [[0x1d, LEFT], [0x1e, RIGHT]]),
      single('tap:touch:4_fingers', 'model.gestures.tap', 0x19),
    ]),
  ],
  [MODULE_TYPE.TRACK]: [
    group('axes', 'model.gestures.group.axes', [
      axis('vertical:track', 'model.gestures.vertical', 0x06, 0x05, [[0x05, UP], [0x06, DOWN]], { combinable: true }),
      axis('horizontal:track', 'model.gestures.horizontal', 0x07, 0x08, [[0x07, LEFT], [0x08, RIGHT]], { combinable: true }),
      axis('rotate:track', 'model.gestures.rotation', 0x09, 0x0a, [[0x09, 'model.gestures.half.clockwise'], [0x0a, 'model.gestures.half.counterclockwise']], { combinable: true }),
    ]),
    ...[1, 2, 3, 4].map((n) =>
      group(`button_${n}`, { key: 'model.gestures.group.button', params: { n } }, [
        single(`tap:track:button_${n}`, 'model.gestures.tap', 0x0a + n),
        single(`hold:track:button_${n}`, 'model.gestures.hold', null, {
          readonly: 'model.gestures.readonly.holdNotRepresentable',
        }),
      ]),
    ),
  ],
  [MODULE_TYPE.TUNE]: [
    group('dial', 'model.gestures.group.dial', [axis('rotate:tune:dial', 'model.gestures.rotation', 0x23, 0x22, [[0x22, 'model.gestures.half.clockwise'], [0x23, 'model.gestures.half.counterclockwise']])]),
    group('1_finger', 'model.gestures.group.oneFinger', [
      axis('vertical:tune:1_finger', 'model.gestures.vertical', 0x0b, 0x0a, [[0x0a, UP], [0x0b, DOWN]], { combinable: true }),
      axis('horizontal:tune:1_finger', 'model.gestures.horizontal', 0x0c, 0x0d, [[0x0c, LEFT], [0x0d, RIGHT]], { combinable: true }),
      single('tap:tune:1_finger', 'model.gestures.tap', 0x08),
    ]),
    group('2_fingers', 'model.gestures.group.twoFingers', [
      axis('vertical:tune:2_fingers', 'model.gestures.vertical', 0x11, 0x10, [[0x10, UP], [0x11, DOWN]], { combinable: true }),
      axis('horizontal:tune:2_fingers', 'model.gestures.horizontal', 0x12, 0x13, [[0x12, LEFT], [0x13, RIGHT]]),
      axis(
        'pinch&spread:tune:2_fingers',
        'model.gestures.pinchSpread',
        0x14,
        0x15,
        [[0x14, 'model.gestures.half.pinch'], [0x15, 'model.gestures.half.spread']],
        // NayaFlow n'écrit 0x14 qu'avec 0x15, en valeur combinée (capture strace-gestes2.txt).
        { combinable: true, combinedOnly: [0x14] },
      ),
      single('tap:tune:2_fingers', 'model.gestures.tap', 0x0e),
    ]),
    group('3_fingers', 'model.gestures.group.threeFingers', [
      // 0x18 : NayaFlow y écrit une touche (C_VOLUME_UP, capture strace-gestes2.txt) ;
      // 0x19 n'a jamais été écrit autrement qu'en action LED (touche nulle).
      axis(
        'vertical:tune:3_fingers',
        'model.gestures.vertical',
        0x19,
        0x18,
        [
          [0x18, UP],
          [0x19, DOWN, 'model.gestures.readonly.ledNullKey'],
        ],
        { nayaflowKey: 'model.gestures.nayaflow.ledBrightnessDefault' },
      ),
      axis('horizontal:tune:3_fingers', 'model.gestures.horizontal', 0x1a, 0x1b, [[0x1a, LEFT], [0x1b, RIGHT]]),
      single('tap:tune:3_fingers', 'model.gestures.tap', 0x16),
    ]),
  ],
};

for (const groups of Object.values(GESTURE_GROUPS)) {
  for (const group of groups) for (const g of group.gestures) Object.freeze(g);
}

export function gestureGroups(typeByte) {
  return GESTURE_GROUPS[typeByte] ?? [];
}

/** Geste et moitié qui contiennent un emplacement (null si l'emplacement n'est pas affiché par NayaFlow). */
export function gestureOfSlot(typeByte, index) {
  for (const group of gestureGroups(typeByte)) {
    for (const gesture of group.gestures) {
      const half = gesture.halves.find((h) => h.slot === index);
      if (half) return { group, gesture, half };
    }
  }
  return null;
}

/**
 * Catalogue des valeurs combinées de NayaFlow (`flow-bg-server.exe`, frontendType
 * « value »), dans son ordre. Les valeurs LED (V_LED_BRIGHTNESS, V_LED_SPEED)
 * s'écrivent en rgb_ug `09 08 [op] 00 00 00 00` (capture strace-led.txt) ; une
 * action LED **simple** dans une moitié, elle, part comme une touche nulle
 * `01 04 00 00 00 00` (confirmé deux fois) et n'est jamais proposée. L'actionCode NayaFlow
 * est « 1re - 2e » : `first` va à l'emplacement de l'octet bas du code NayaCore,
 * `second` à l'autre (règle vérifiée sur les lectures : Touch 0x0e/0x0d,
 * Track 0x06/0x05 et 0x09/0x0a, Tune 0x11/0x10 et 0x14/0x15 écrits en capture).
 * Action : `{ mouse: [p1, p2] }` (souris `0f 08`), `{ key: [usage, page] }`
 * (touche `01 04`, sans modificateur) ou `{ led: opération }` (rgb_ug `09 08`).
 */
const KEYBOARD = 0x07;
const CONSUMER = 0x0c;
/** Valeur du catalogue : libellé traduit à la lecture (`labelKey` non énumérable). */
const combined = (labelKey, fields) =>
  Object.defineProperty(
    {
      get label() {
        return t(labelKey);
      },
      ...fields,
    },
    'labelKey',
    { value: labelKey },
  );
export const COMBINED_VALUES = Object.freeze({
  // SCROLL_UP − SCROLL_DOWN
  scroll_vertical: combined('model.combined.scrollVertical', { nayaflow: 'V_SCROLL_VERTICAL', first: { mouse: [4, 1] }, second: { mouse: [4, -1] } }),
  // SCROLL_LEFT − SCROLL_RIGHT
  scroll_horizontal: combined('model.combined.scrollHorizontal', { nayaflow: 'V_SCROLL_HORIZONTAL', first: { mouse: [6, -1] }, second: { mouse: [6, 1] } }),
  // MOUSE_DOWN − MOUSE_UP
  pointer_vertical: combined('model.combined.pointerVertical', { nayaflow: 'V_MOUSE_VERTICAL', first: { mouse: [1, 1] }, second: { mouse: [1, -1] } }),
  // MOUSE_LEFT − MOUSE_RIGHT
  pointer_horizontal: combined('model.combined.pointerHorizontal', { nayaflow: 'V_MOUSE_HORIZONTAL', first: { mouse: [0, -1] }, second: { mouse: [0, 1] } }),
  // C_VOL_DOWN − C_VOL_UP
  volume: combined('model.combined.volume', { nayaflow: 'V_VOLUME', first: { key: [0xea, CONSUMER] }, second: { key: [0xe9, CONSUMER] } }),
  // C_BRIGHTNESS_DEC − C_BRIGHTNESS_INC
  brightness: combined('model.combined.brightness', { nayaflow: 'V_BRIGHTNESS', first: { key: [0x70, CONSUMER] }, second: { key: [0x6f, CONSUMER] } }),
  // DOWN − UP
  arrows_vertical: combined('model.combined.arrowsVertical', { nayaflow: 'V_VERTICAL', first: { key: [0x51, KEYBOARD] }, second: { key: [0x52, KEYBOARD] } }),
  // LEFT − RIGHT
  arrows_horizontal: combined('model.combined.arrowsHorizontal', { nayaflow: 'V_HORIZONTAL', first: { key: [0x50, KEYBOARD] }, second: { key: [0x4f, KEYBOARD] } }),
  // LED_BRIGHTNESS_DOWN − LED_BRIGHTNESS_UP
  led_brightness: combined('model.combined.ledBrightness', { nayaflow: 'V_LED_BRIGHTNESS', first: { led: 0x08 }, second: { led: 0x07 } }),
  // LED_SPEED_UP − LED_SPEED_DOWN
  led_speed: combined('model.combined.ledSpeed', { nayaflow: 'V_LED_SPEED', first: { led: 0x09 }, second: { led: 0x0a } }),
});

function encodeCombinedAction(a) {
  if (a.mouse) return encodeMouse(a.mouse[0], a.mouse[1]);
  if (a.led !== undefined) return encodeRgb(a.led, 0);
  return encodeKey({ usage: a.key[0], page: a.key[1], mods: 0 });
}

/** Actions des deux emplacements d'une valeur combinée (`inverted` : sens inversé). */
export function combinedActions(key, inverted = false) {
  const v = Object.hasOwn(COMBINED_VALUES, key) ? COMBINED_VALUES[key] : null;
  if (!v) throw localizedError(RangeError, 'errors.moduleSettings.combinedUnknown', { key: String(key) });
  const [a, b] = inverted ? [v.second, v.first] : [v.first, v.second];
  return { first: encodeCombinedAction(a), second: encodeCombinedAction(b) };
}

const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Valeur combinée reconnue dans les actions des deux emplacements d'un axe, sinon null. */
export function combinedValueOf(firstAction, secondAction) {
  if (!firstAction || !secondAction) return null;
  for (const key of Object.keys(COMBINED_VALUES)) {
    for (const inverted of [false, true]) {
      const { first, second } = combinedActions(key, inverted);
      if (sameBytes(first, firstAction) && sameBytes(second, secondAction)) return { key, inverted, label: COMBINED_VALUES[key].label };
    }
  }
  return null;
}

/** Valeur du catalogue faite de déplacements, défilements ou LED (jamais écrits en moitié isolée). */
const isPairOnlyValue = (v) => Boolean(v.first.mouse) || v.first.led !== undefined;

/** Déplacement, défilement ou LED : ne s'écrit qu'en valeur combinée complète. */
function isPairOnlyAction(action) {
  const d = decodeAction(action);
  return (d.behaviour === 'mouse' && d.params.subtype !== 3) || d.behaviour === 'rgb_ug';
}

/**
 * Problèmes qui interdisent d'écrire `action` (`[TYPE][LEN][données]`) dans
 * l'emplacement `index` de la config `configIndex`, de type `typeByte` (lu dans
 * la liste). Vide = autorisé. Commune au modèle, au plan et à la liste blanche.
 */
export function gestureWriteProblems({ configIndex, typeByte, index, action }) {
  const where = whereMsg(configIndex, index);
  if (!Number.isInteger(configIndex) || configIndex <= 0 || configIndex > 0xff) {
    return [msg('model.problems.configNeverWritten', { where, config: String(configIndex) })];
  }
  const info = TYPES[typeByte];
  if (!info) {
    if (typeByte === undefined || typeByte === null) return [msg('model.problems.notInConfigList', { where })];
    return [msg('model.problems.typeWithoutGesture', { where, type: hx(typeByte) })];
  }
  if (!isGestureSlot(typeByte, index)) return [msg('model.problems.notGestureSlot', { where, module: info.name })];
  const found = gestureOfSlot(typeByte, index);
  const name = gestureSlotName(typeByte, index) ?? msg('model.problems.unnamed');
  if (!found) return [msg('model.problems.hiddenSlot', { where, name })];
  if (found.half.readonly) return [msg('model.problems.readonlySlot', { where, name, reason: msgOf(TEXT_KEYS.get(found.half).readonly) })];
  const movement = found.gesture.combinable;
  return writableGestureActionProblems(action, { movement }).map((problem) => msg('model.problems.namedSlot', { where, name, problem }));
}

function combinableAxes(typeByte) {
  return gestureGroups(typeByte).flatMap((group) => group.gestures.filter((g) => g.combinable && !g.readonly));
}

const combinedOnlySlots = (g) => g.halves.filter((h) => h.combinedOnly).map((h) => h.slot);

/**
 * Sur un axe combinable, un déplacement, un défilement ou une LED n'est admis qu'en
 * valeur combinée complète : les deux emplacements présents dans `records`,
 * formant une valeur du catalogue, dans le sens de NayaFlow (une paire
 * inversée, ou deux fois le même sens, est refusée). Une moitié `combinedOnly`
 * (Tune 0x14) ne s'écrit qu'avec l'autre, en valeur du catalogue ou « aucune
 * action » des deux côtés (seules formes vues en capture). Seuls les axes dont
 * un emplacement figure dans `indexes` sont contrôlés. Plan : `records` =
 * config cible ; liste blanche : les enregistrements de la trame (une moitié
 * isolée y est donc refusée).
 */
export function combinedPairProblems(typeByte, records, indexes) {
  const byIndex = new Map(records.map((r) => [r.index, r]));
  const out = [];
  for (const g of combinableAxes(typeByte)) {
    if (!indexes.has(g.first) && !indexes.has(g.second)) continue;
    const a = byIndex.get(g.first)?.raw.subarray(1);
    const b = byIndex.get(g.second)?.raw.subarray(1);
    const where = msg('model.problems.axisWhere', { gesture: msgOf(TEXT_KEYS.get(g).label), first: hx(g.first), second: hx(g.second) });
    const v = a && b ? combinedValueOf(a, b) : null;
    const complete = Boolean(v && !v.inverted);
    if ((a && isPairOnlyAction(a)) || (b && isPairOnlyAction(b))) {
      if (!complete) {
        const values = Object.values(COMBINED_VALUES)
          .filter(isPairOnlyValue)
          .map((x) => msg('model.problems.quoted', { text: msg(x.labelKey) }));
        out.push(msg('model.problems.pairOnly', { where, values }));
      }
      continue;
    }
    const only = combinedOnlySlots(g).filter((slot) => indexes.has(slot));
    if (only.length && !complete && !(a && b && isNoneAction(a) && isNoneAction(b))) {
      const slots = only.map((slot) => `${hx(slot)} (${gestureSlotName(typeByte, slot)})`);
      out.push(msg('model.problems.combinedOnly', { where, slots }));
    }
  }
  return out;
}

/**
 * Emplacements à écrire en plus des `changedIndexes` pour qu'une valeur
 * combinée parte entière dans la même commande (l'autre moitié peut être
 * inchangée sur l'appareil) : axe portant un déplacement, un défilement ou une LED, ou
 * moitié `combinedOnly` modifiée (dans ce sens seulement : l'autre moitié
 * modifiée seule n'entraîne pas la moitié `combinedOnly`).
 */
export function combinedPartnerSlots(typeByte, records, changedIndexes) {
  const byIndex = new Map(records.map((r) => [r.index, r]));
  const out = [];
  for (const g of combinableAxes(typeByte)) {
    const hasFirst = changedIndexes.has(g.first);
    const hasSecond = changedIndexes.has(g.second);
    if (hasFirst === hasSecond) continue;
    const a = byIndex.get(g.first)?.raw.subarray(1);
    const b = byIndex.get(g.second)?.raw.subarray(1);
    const onlyChanged = combinedOnlySlots(g).some((slot) => changedIndexes.has(slot));
    if ((a && isPairOnlyAction(a)) || (b && isPairOnlyAction(b)) || onlyChanged) out.push(hasFirst ? g.second : g.first);
  }
  return out;
}
