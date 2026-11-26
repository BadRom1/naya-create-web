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
 *     `Gesture = { key, label, kind: 'axis'|'single', first, second, combined,
 *     halves: [{ slot, label, editable, readonly }], readonly, nayaflow }` ; pour un
 *     axe, `first` est l'emplacement qui reçoit la 1re action d'une valeur
 *     combinée (octet bas du code NayaCore), `second` la 2e ; `combined` : clé de
 *     la seule valeur combinée admise sur cet axe (celle vue en lecture ou en
 *     capture, dans le sens observé), null sinon ; `readonly` :
 *     raison de la lecture seule, `nayaflow` : ce que NayaFlow affiche.
 *   - `gestureOfSlot(typeByte, index) → { group, gesture, half } | null`.
 *   - `COMBINED_VALUES` : valeurs combinées (paires souris ±1) ;
 *     `combinedActions(key, inverted) → { first, second }` (actions),
 *     `combinedValueOf(firstAction, secondAction) → { key, inverted } | null`.
 *   - `gestureWriteProblems({ configIndex, typeByte, index, action }) → string[]` :
 *     validation d'une action à écrire dans un geste (emplacement modifiable,
 *     forme admise), commune au modèle, au plan et à la liste blanche.
 *   - `combinedPairProblems(typeByte, records, indexes) → string[]` : un
 *     déplacement ou défilement n'est admis qu'en paire complète, dans le sens
 *     observé, avec la valeur admise pour l'axe ; `records` = enregistrements
 *     écrits (plan : config cible ; liste blanche : ceux de la trame).
 *   - `combinedPartnerSlots(typeByte, records, changedIndexes) → number[]` :
 *     emplacements à écrire en plus pour qu'une valeur combinée parte entière.
 */

import { decodeAction, encodeMouse, writableGestureActionProblems } from '../protocol/records.js';

export const MODULE_TYPE = Object.freeze({ TOUCH: 0x00, TRACK: 0x01, TUNE: 0x02, EMPTY: 0x80 });
/** Nombre d'enregistrements d'une config (index 0x00-0x27) ; NayaCore rejette un index ≥ 0x28. */
export const CONFIG_RECORD_COUNT = 0x28;
export const MODE_INDEX = 0x04;
export const TICK_ANGLE_INDEX = 0x05;

const TYPES = {
  [MODULE_TYPE.TOUCH]: { type: MODULE_TYPE.TOUCH, key: 'touch', name: 'Touch', title: 'Réglages du Touchpad', settingSlots: 5 },
  [MODULE_TYPE.TRACK]: { type: MODULE_TYPE.TRACK, key: 'track', name: 'Track', title: 'Réglages du Track', settingSlots: 5 },
  [MODULE_TYPE.TUNE]: { type: MODULE_TYPE.TUNE, key: 'tune', name: 'Tune', title: 'Réglages du Tune', settingSlots: 8 },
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
    label: 'Vitesse de défilement',
    description: {
      [MODULE_TYPE.TOUCH]: 'Règle la vitesse de défilement des gestes du pavé tactile.',
      [MODULE_TYPE.TRACK]: 'Règle la vitesse de défilement du trackball.',
      [MODULE_TYPE.TUNE]: 'Règle la vitesse de défilement des commandes du Tune.',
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
    label: 'Vitesse du pointeur',
    description: 'Règle la vitesse de déplacement du pointeur.',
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
    label: 'Accélération du pointeur',
    description: 'Règle la courbe d’accélération du pointeur.',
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
    label: 'Accélération du pointeur activée',
    description: 'Active ou désactive l’accélération du pointeur.',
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
    label: 'Crans par tour',
    description: 'Nombre de crans de retour haptique par tour complet de la molette (valeur arrondie : le clavier garde un angle).',
    control: 'slider',
    min: TICKS_MIN,
    max: TICKS_MAX,
    defaultValue: 72,
    unit: 'crans',
    icon: 'rotate_right',
    types: [MODULE_TYPE.TUNE],
  },
  {
    index: 0x06,
    key: 'tick_current',
    name: 'TICK_CURRENT',
    label: 'Force des crans',
    description: 'Règle l’intensité du retour haptique des crans de la molette.',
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
    label: 'Crans activés',
    description: 'Active ou désactive les crans haptiques de la molette.',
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
    label: 'MODE',
    description: 'Non réglable dans NayaFlow : affiché en lecture seule, jamais écrit.',
    control: 'readonly',
    icon: null,
    types: ALL,
  },
];

function resolve(def, typeByte) {
  const pick = (v) => (v && typeof v === 'object' ? v[typeByte] : v);
  return Object.freeze({
    index: def.index,
    key: def.key,
    name: def.name,
    label: def.label,
    description: pick(def.description),
    control: def.control,
    min: def.min ?? null,
    max: def.max ?? null,
    defaultValue: pick(def.defaultValue) ?? null,
    unit: def.unit ?? '',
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

// ---------------------------------------------------------------------------
// Encodage et validation
// ---------------------------------------------------------------------------

const hex2 = (n) => n.toString(16).padStart(2, '0');
const hx = (n) => (Number.isInteger(n) && n >= 0 ? `0x${hex2(n)}` : String(n));

/** Valeur de l'interface → octet stocké. Lève `RangeError` (valeur hors bornes, non entière…). */
export function encodeSetting(typeByte, index, value) {
  const def = settingDef(typeByte, index);
  if (!def || def.control === 'readonly') throw new RangeError(`réglage ${hx(index)} non modifiable pour ce module`);
  if (!Number.isInteger(value)) throw new RangeError(`${def.label} : valeur ${value} non entière`);
  if (value < def.min || value > def.max) throw new RangeError(`${def.label} : ${value} hors des bornes ${def.min}-${def.max}`);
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
  const where = `config ${configIndex}, enregistrement ${hx(index)}`;
  if (!Number.isInteger(configIndex) || configIndex <= 0 || configIndex > 0xff) {
    return [`${where} : la config ${configIndex} n'est jamais écrite (config 0 : vide)`];
  }
  const info = TYPES[typeByte];
  if (!info) {
    const t = typeByte === undefined || typeByte === null ? 'absent de la liste des configs' : `type ${hx(typeByte)} sans réglage connu`;
    return [`${where} : ${t}`];
  }
  if (!isIndex(index)) return [`${where} : index hors 0x00-0x27`];
  if (index === MODE_INDEX) return [`${where} : MODE (0x04) n'est jamais écrit (non réglable dans NayaFlow)`];
  if (index >= info.settingSlots) return [`${where} : emplacement de geste d'un module ${info.name}, pas un réglage`];
  const def = settingDef(typeByte, index);
  if (!def || def.control === 'readonly') return [`${where} : réglage inconnu pour un module ${info.name}`];
  if (value === undefined) return []; // contrôle de l'emplacement seul
  if (!Number.isInteger(value) || value < 0 || value > 0xff) return [`${where} (${def.label}) : octet ${value} invalide`];
  if (value >= 0x80) return [`${where} (${def.label}) : octet ${hx(value)} ≥ 0x80 refusé`];
  if (index === TICK_ANGLE_INDEX) {
    if (!TICK_ANGLES.has(value)) return [`${where} (${def.label}) : angle ${value}° inatteignable depuis ${TICKS_MIN}-${TICKS_MAX} crans`];
    return [];
  }
  if (value < def.min || value > def.max) {
    return [`${where} (${def.label}) : ${value} hors des bornes ${def.min}-${def.max} de l'interface NayaFlow`];
  }
  return [];
}

/** Un réglage existant ou écrit doit être exactement `[i] 01 01 [v]`. */
export function settingRecordShapeProblems(raw) {
  if (!raw || raw.length !== 4 || raw[1] !== 0x01 || raw[2] !== 0x01) {
    const bytes = raw ? Array.from(raw, hex2).join(' ') : '(absent)';
    return [`enregistrement ${bytes} : un réglage doit être [index] 01 01 [valeur]`];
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

const LOCKED = 'verrouillé dans NayaFlow, géré par le firmware (le clavier contient 07 00)';

/** Moitiés d'un axe : `[emplacement, libellé]`, dans l'ordre d'affichage. */
const axis = (key, label, first, second, halves, opts = {}) => ({
  key,
  label,
  kind: 'axis',
  first,
  second,
  combined: opts.combined ?? null,
  halves: halves.map(([slot, l, ro = null]) => ({ slot, label: l, readonly: ro ?? opts.readonly ?? null })),
  readonly: opts.readonly ?? null,
  nayaflow: opts.nayaflow ?? null,
});
const single = (key, label, slot, opts = {}) => ({
  key,
  label,
  kind: 'single',
  first: slot,
  second: null,
  combined: null,
  halves: slot === null ? [] : [{ slot, label: '', readonly: opts.readonly ?? null }],
  readonly: opts.readonly ?? null,
  nayaflow: opts.nayaflow ?? null,
});

const UP = 'vers le haut';
const DOWN = 'vers le bas';
const LEFT = 'vers la gauche';
const RIGHT = 'vers la droite';

/**
 * Gestes affichés par NayaFlow (rapport UI §2, table des emplacements (c)).
 * Valeur combinée (`combined`) : seulement sur les axes où une lecture ou une
 * capture la montre, avec cette valeur-là et dans ce sens (orientation
 * `first`/`second` vérifiée sur le clavier). Ailleurs (molette Tune, Tune 2 et
 * 3 doigts horizontal, axes toujours scindés, pincer/écarter), les moitiés se
 * modifient séparément.
 * Masqués comme dans NayaFlow : doubles appuis, RELEASE_n, pincer 3/4 doigts du
 * Touch, Tune 4 doigts, Track 0x0f-0x13, emplacements `00 00`.
 */
const GESTURE_GROUPS = {
  [MODULE_TYPE.TOUCH]: [
    {
      key: '1_finger',
      label: '1 doigt',
      gestures: [
        axis('vertical:touch:1_finger', 'Vertical', 0x08, 0x07, [[0x07, UP], [0x08, DOWN]], {
          readonly: LOCKED,
          nayaflow: 'déplacement vertical du pointeur',
        }),
        axis('horizontal:touch:1_finger', 'Horizontal', 0x09, 0x0a, [[0x09, LEFT], [0x0a, RIGHT]], {
          readonly: LOCKED,
          nayaflow: 'déplacement horizontal du pointeur',
        }),
        single('tap:touch:1_finger', 'Appui', 0x05, { readonly: LOCKED, nayaflow: 'M1' }),
      ],
    },
    {
      key: '2_fingers',
      label: '2 doigts',
      gestures: [
        axis('vertical:touch:2_fingers', 'Vertical', 0x0e, 0x0d, [[0x0d, UP], [0x0e, DOWN]], { combined: 'scroll_vertical' }),
        axis('horizontal:touch:2_fingers', 'Horizontal', 0x0f, 0x10, [[0x0f, LEFT], [0x10, RIGHT]], { combined: 'scroll_horizontal' }),
        axis('pinch&spread:touch:2_fingers', 'Pincer et écarter', 0x11, 0x12, [[0x11, 'pincer'], [0x12, 'écarter']]),
        single('tap:touch:2_fingers', 'Appui', 0x0b, { readonly: LOCKED, nayaflow: 'M2' }),
      ],
    },
    {
      key: '3_fingers',
      label: '3 doigts',
      gestures: [
        axis('vertical:touch:3_fingers', 'Vertical', 0x16, 0x15, [[0x15, UP], [0x16, DOWN]]),
        axis('horizontal:touch:3_fingers', 'Horizontal', 0x17, 0x18, [[0x17, LEFT], [0x18, RIGHT]]),
        single('tap:touch:3_fingers', 'Appui', 0x13),
      ],
    },
    {
      key: '4_fingers',
      label: '4 doigts',
      gestures: [
        axis('vertical:touch:4_fingers', 'Vertical', 0x1c, 0x1b, [[0x1b, UP], [0x1c, DOWN]]),
        axis('horizontal:touch:4_fingers', 'Horizontal', 0x1d, 0x1e, [[0x1d, LEFT], [0x1e, RIGHT]]),
        single('tap:touch:4_fingers', 'Appui', 0x19),
      ],
    },
  ],
  [MODULE_TYPE.TRACK]: [
    {
      key: 'axes',
      label: 'Axes',
      gestures: [
        axis('vertical:track', 'Vertical', 0x06, 0x05, [[0x05, UP], [0x06, DOWN]], { combined: 'pointer_vertical' }),
        axis('horizontal:track', 'Horizontal', 0x07, 0x08, [[0x07, LEFT], [0x08, RIGHT]], { combined: 'pointer_horizontal' }),
        axis('rotate:track', 'Rotation', 0x09, 0x0a, [[0x09, 'sens horaire'], [0x0a, 'sens antihoraire']], { combined: 'scroll_vertical' }),
      ],
    },
    ...[1, 2, 3, 4].map((n) => ({
      key: `button_${n}`,
      label: `Bouton ${n}`,
      gestures: [
        single(`tap:track:button_${n}`, 'Appui', 0x0a + n),
        single(`hold:track:button_${n}`, 'Maintien', null, {
          readonly: 'non représentable : NayaCore écrit le maintien à la place de l’appui (capture du 26/11/2026)',
        }),
      ],
    })),
  ],
  [MODULE_TYPE.TUNE]: [
    {
      key: 'dial',
      label: 'Molette',
      gestures: [axis('rotate:tune:dial', 'Rotation', 0x23, 0x22, [[0x22, 'sens horaire'], [0x23, 'sens antihoraire']])],
    },
    {
      key: '1_finger',
      label: '1 doigt',
      gestures: [
        axis('vertical:tune:1_finger', 'Vertical', 0x0b, 0x0a, [[0x0a, UP], [0x0b, DOWN]], { combined: 'scroll_vertical' }),
        axis('horizontal:tune:1_finger', 'Horizontal', 0x0c, 0x0d, [[0x0c, LEFT], [0x0d, RIGHT]], { combined: 'scroll_horizontal' }),
        single('tap:tune:1_finger', 'Appui', 0x08),
      ],
    },
    {
      key: '2_fingers',
      label: '2 doigts',
      gestures: [
        axis('vertical:tune:2_fingers', 'Vertical', 0x11, 0x10, [[0x10, UP], [0x11, DOWN]], { combined: 'scroll_vertical' }),
        axis('horizontal:tune:2_fingers', 'Horizontal', 0x12, 0x13, [[0x12, LEFT], [0x13, RIGHT]]),
        axis(
          'pinch&spread:tune:2_fingers',
          'Pincer et écarter',
          0x14,
          0x15,
          [[0x14, 'pincer', 'jamais écrit par NayaFlow en capture : emplacement non confirmé'], [0x15, 'écarter']],
        ),
        single('tap:tune:2_fingers', 'Appui', 0x0e),
      ],
    },
    {
      key: '3_fingers',
      label: '3 doigts',
      gestures: [
        axis('vertical:tune:3_fingers', 'Vertical', 0x19, 0x18, [[0x18, UP], [0x19, DOWN]], {
          readonly: 'action LED dans NayaFlow, que le clavier reçoit comme une touche nulle (01 04 00 00 00 00) : laissé tel quel',
          nayaflow: 'LED_BRIGHTNESS_UP / LED_BRIGHTNESS_DOWN',
        }),
        axis('horizontal:tune:3_fingers', 'Horizontal', 0x1a, 0x1b, [[0x1a, LEFT], [0x1b, RIGHT]]),
        single('tap:tune:3_fingers', 'Appui', 0x16),
      ],
    },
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
 * Valeurs combinées d'un axe : `first` va à l'emplacement de l'octet bas du code
 * NayaCore, `second` à l'autre (règle vérifiée sur les lectures : Touch 0x0e/0x0d,
 * Track 0x06/0x05, Tune 0x11/0x10 écrit en capture). `[p1, p2]` de l'action souris.
 */
export const COMBINED_VALUES = Object.freeze({
  scroll_vertical: { label: 'Défilement vertical', first: [4, 1], second: [4, -1] }, // SCROLL_UP − SCROLL_DOWN
  scroll_horizontal: { label: 'Défilement horizontal', first: [6, -1], second: [6, 1] }, // SCROLL_LEFT − SCROLL_RIGHT
  pointer_vertical: { label: 'Déplacement vertical du pointeur', first: [1, 1], second: [1, -1] }, // MOUSE_DOWN − MOUSE_UP
  pointer_horizontal: { label: 'Déplacement horizontal du pointeur', first: [0, -1], second: [0, 1] }, // MOUSE_LEFT − MOUSE_RIGHT
});

/** Actions des deux emplacements d'une valeur combinée (`inverted` : sens inversé). */
export function combinedActions(key, inverted = false) {
  const v = COMBINED_VALUES[key];
  if (!v) throw new RangeError(`valeur combinée « ${key} » inconnue`);
  const [a, b] = inverted ? [v.second, v.first] : [v.first, v.second];
  return { first: encodeMouse(a[0], a[1]), second: encodeMouse(b[0], b[1]) };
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

function isMovement(action) {
  const d = decodeAction(action);
  return d.behaviour === 'mouse' && d.params.subtype !== 3;
}

/**
 * Problèmes qui interdisent d'écrire `action` (`[TYPE][LEN][données]`) dans
 * l'emplacement `index` de la config `configIndex`, de type `typeByte` (lu dans
 * la liste). Vide = autorisé. Commune au modèle, au plan et à la liste blanche.
 */
export function gestureWriteProblems({ configIndex, typeByte, index, action }) {
  const where = `config ${configIndex}, enregistrement ${hx(index)}`;
  if (!Number.isInteger(configIndex) || configIndex <= 0 || configIndex > 0xff) {
    return [`${where} : la config ${configIndex} n'est jamais écrite (config 0 : vide)`];
  }
  const info = TYPES[typeByte];
  if (!info) {
    const t = typeByte === undefined || typeByte === null ? 'absent de la liste des configs' : `type ${hx(typeByte)} sans geste connu`;
    return [`${where} : ${t}`];
  }
  if (!isGestureSlot(typeByte, index)) return [`${where} : pas un emplacement de geste d'un module ${info.name}`];
  const found = gestureOfSlot(typeByte, index);
  const name = gestureSlotName(typeByte, index) ?? 'sans nom';
  if (!found) return [`${where} (${name}) : emplacement masqué dans NayaFlow, non modifiable`];
  if (found.half.readonly) return [`${where} (${name}) : en lecture seule (${found.half.readonly})`];
  const movement = Boolean(found.gesture.combined);
  return writableGestureActionProblems(action, { movement }).map((p) => `${where} (${name}) : ${p}`);
}

function combinableAxes(typeByte) {
  return gestureGroups(typeByte).flatMap((group) => group.gestures.filter((g) => g.combined));
}

/**
 * Sur un axe, un déplacement ou un défilement n'est admis qu'en valeur combinée
 * complète : les deux emplacements présents dans `records`, la valeur admise
 * pour cet axe, dans le sens observé (une paire inversée, ou deux fois le même
 * sens, est refusée). Seuls les axes dont un emplacement figure dans `indexes`
 * sont contrôlés. Plan : `records` = config cible ; liste blanche : les
 * enregistrements de la trame (une moitié isolée y est donc refusée).
 */
export function combinedPairProblems(typeByte, records, indexes) {
  const byIndex = new Map(records.map((r) => [r.index, r]));
  const out = [];
  for (const g of combinableAxes(typeByte)) {
    if (!indexes.has(g.first) && !indexes.has(g.second)) continue;
    const a = byIndex.get(g.first)?.raw.subarray(1);
    const b = byIndex.get(g.second)?.raw.subarray(1);
    if (!(a && isMovement(a)) && !(b && isMovement(b))) continue;
    const v = a && b ? combinedValueOf(a, b) : null;
    if (!v || v.inverted || v.key !== g.combined) {
      out.push(
        `${g.label} (${hx(g.first)}/${hx(g.second)}) : un déplacement ou défilement ne s'écrit qu'en valeur combinée « ${COMBINED_VALUES[g.combined].label} », sur les deux emplacements, dans le sens vu en capture`,
      );
    }
  }
  return out;
}

/**
 * Emplacements à écrire en plus des `changedIndexes` pour qu'une valeur
 * combinée parte entière dans la même commande (l'autre moitié peut être
 * inchangée sur l'appareil).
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
    if ((a && isMovement(a)) || (b && isMovement(b))) out.push(hasFirst ? g.second : g.first);
  }
  return out;
}

