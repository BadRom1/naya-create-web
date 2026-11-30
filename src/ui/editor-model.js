/**
 * @module ui/editor-model
 *
 * Modèle de l'éditeur d'action, sans DOM : ce que l'éditeur sait proposer,
 * l'état du formulaire déduit d'une action existante, et la construction de
 * l'action avec les encodeurs du noyau (qui font foi). Il sert aux touches et
 * aux gestes des modules (`GESTURE_KINDS`, contexte `{ gesture: true }`).
 *
 * Types proposés :
 * - `key` : touche simple (page clavier ou consumer, sans modificateur) ;
 * - `combo` : touche clavier + LCTRL/LSHIFT/LALT/LGUI ;
 * - `mo` : MO(couche), couches existantes ;
 * - `holdtap` : maintien = MO(couche), tap = touche sans modificateur ;
 *   flavour 0 et 200 ms fixes (seule forme capturée) ;
 * - `trans` : transparente (jamais sur la couche 0) ;
 * - `none` : aucune action ;
 * - `mouse` (gestes des modules seulement) : bouton de souris M1 à M4.
 */

import { CONSUMER_USAGES, KEYBOARD_USAGES, MODIFIER_BITS, PAGE } from '../protocol/hid.js';
import {
  BEHAVIOUR,
  HOLD_TAP_FLAVOUR,
  MOUSE_BUTTON_MASKS,
  HOLD_TAP_TERM_MS,
  decodeAction,
  encodeHoldTap,
  encodeKey,
  encodeMo,
  encodeMouse,
  encodeNone,
  encodeTrans,
} from '../protocol/records.js';
import { plainUsageName } from './format.js';
import { localizedError, t } from '../i18n/index.js';

// Type d'action avec libellé traduit à la lecture.
const kindEntry = (kind, key = kind) => ({ kind, get label() { return t(`editor.kinds.${key}`); } });

export const EDITOR_KINDS = Object.freeze([kindEntry('key'), kindEntry('combo'), kindEntry('mo'), kindEntry('holdtap'), kindEntry('trans'), kindEntry('none')]);

/** Types proposés pour un geste de module : formes vues en capture dans les configs. */
export const GESTURE_KINDS = Object.freeze([kindEntry('key'), kindEntry('combo'), kindEntry('mouse'), kindEntry('none', 'noneGesture')]);

const MOUSE_BUTTON_KEYS = { 1: 'm1', 2: 'm2', 4: 'm3', 8: 'm4' };
/** Boutons de souris proposés dans un geste (masques de `MOUSE_BUTTON_MASKS`). */
export const MOUSE_BUTTONS = Object.freeze(
  MOUSE_BUTTON_MASKS.map((mask) => ({
    mask,
    get label() {
      return MOUSE_BUTTON_KEYS[mask] ? t(`editor.mouseButtons.${MOUSE_BUTTON_KEYS[mask]}`) : t('editor.mouseButtons.mask', { mask });
    },
  })),
);

/** Modificateurs proposés (les droits ne sont pas confirmés : exclus). */
export const EDITOR_MODIFIERS = Object.freeze(['LCTRL', 'LSHIFT', 'LALT', 'LGUI']);

export { HOLD_TAP_FLAVOUR, HOLD_TAP_TERM_MS };

/** Types proposés pour une couche donnée (pas de transparente sur la couche 0). */
export function kindsForLayer(layer) {
  return EDITOR_KINDS.filter((k) => !(k.kind === 'trans' && layer === 0));
}

/**
 * Liste des usages proposés : page clavier (0x07) puis consumer (0x0C).
 * `plain` : nom simple du mode normal (« Maj d. », « Pavé 7 »).
 */
function usageOption(page, u, name, prefix, groupKey) {
  return {
    page,
    usage: Number(u),
    name,
    // Libellés lus dans la langue courante.
    get plain() {
      return plainUsageName(name);
    },
    value: `${prefix}:${Number(u).toString(16)}`,
    groupKey,
    get group() {
      return t(`editor.usageGroups.${groupKey}`);
    },
  };
}

export function usageOptions() {
  const opts = [];
  for (const [u, name] of Object.entries(KEYBOARD_USAGES)) {
    opts.push(usageOption(PAGE.KEYBOARD, u, name, '07', 'keyboard'));
  }
  for (const [u, name] of Object.entries(CONSUMER_USAGES)) {
    opts.push(usageOption(PAGE.CONSUMER, u, name, '0c', 'consumer'));
  }
  return opts;
}

/** Filtre insensible à la casse sur le nom HID, le nom simple (`plain`) ou le code hexadécimal (« 0x29 », « 29 »). */
export function filterUsages(options, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return options;
  const qHex = q.replace(/^0x/, '');
  return options.filter((o) => {
    const name = o.name.toLowerCase();
    if (name.includes(q) || name.replace(/_/g, ' ').includes(q)) return true;
    if (o.plain && o.plain.toLowerCase().includes(q)) return true;
    return /^[0-9a-f]{1,4}$/.test(qHex) && o.usage === parseInt(qHex, 16);
  });
}

export function parseUsageValue(value) {
  const m = /^([0-9a-f]{2}):([0-9a-f]{1,4})$/.exec(value ?? '');
  if (!m) return null;
  return { page: parseInt(m[1], 16), usage: parseInt(m[2], 16) };
}

export function usageValue(page, usage) {
  return `${page.toString(16).padStart(2, '0')}:${usage.toString(16)}`;
}

function modsToList(mask) {
  return EDITOR_MODIFIERS.filter((m) => mask & MODIFIER_BITS[m]);
}

/**
 * État initial du formulaire pour une action existante.
 * `{ kind, page, usage, mods: string[], layer, supported }` ; `supported` est
 * faux si l'action actuelle n'est pas représentable dans l'éditeur v1. Pour un
 * geste (`gesture`), une action non représentable donne `kind: null` (aucune
 * sélection) : le formulaire ne s'applique pas tel quel.
 */
export function editorStateFromAction(action, { layer = 0, layerIndices = [], gesture = false }) {
  const s = stateFromAction(action, { layer, layerIndices, gesture });
  // Geste non représentable : aucune sélection, rien d'applicable tant qu'on n'a pas choisi.
  return gesture && !s.supported ? { ...s, kind: null } : s;
}

function stateFromAction(action, { layer, layerIndices, gesture }) {
  const d = decodeAction(action);
  const otherLayer = layerIndices.find((l) => l !== layer) ?? layerIndices[0] ?? 0;
  const base = { kind: 'key', page: PAGE.KEYBOARD, usage: 0x04, mods: [], layer: otherLayer, button: 1, supported: true };
  if (!d.known) return { ...base, supported: false };
  switch (d.type) {
    case BEHAVIOUR.KEY_PRESS: {
      const { usage, page, mods } = d.params;
      const onlyLeft = (mods & ~0x0f) === 0;
      return {
        ...base,
        kind: mods ? 'combo' : 'key',
        page,
        usage,
        mods: modsToList(mods),
        // Page hors clavier/consumer (ex. touche nulle 01 04 00 00 00 00 d'une action LED simple) : non représentable.
        supported: onlyLeft && (page === PAGE.KEYBOARD || page === PAGE.CONSUMER),
      };
    }
    case BEHAVIOUR.MO:
      return { ...base, kind: 'mo', layer: d.params.layer };
    case BEHAVIOUR.HOLD_TAP: {
      const p = d.params;
      if (p.holdType !== BEHAVIOUR.MO || p.tapType !== BEHAVIOUR.KEY_PRESS) return { ...base, kind: 'holdtap', supported: false };
      return {
        ...base,
        kind: 'holdtap',
        layer: p.hold.params.layer,
        page: p.tap.params.page,
        usage: p.tap.params.usage,
        mods: [],
        // flavour et tapping term fixes en v1 ; tap sans modificateur.
        supported: p.flavour === HOLD_TAP_FLAVOUR && p.termMs === HOLD_TAP_TERM_MS && p.tap.params.mods === 0,
      };
    }
    case BEHAVIOUR.TRANS:
      return { ...base, kind: 'trans' };
    case BEHAVIOUR.NONE:
      return { ...base, kind: 'none' };
    case BEHAVIOUR.MOUSE:
      if (gesture && d.params.subtype === 3 && MOUSE_BUTTONS.some((b) => b.mask === d.params.value)) {
        return { ...base, kind: 'mouse', button: d.params.value };
      }
      return { ...base, supported: false };
    default:
      return { ...base, supported: false };
  }
}

/** Même formulaire : l'appliquer ne changerait rien (sert à ne jamais réencoder un octet non modifié). */
export function sameEditorState(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'key':
      return a.page === b.page && a.usage === b.usage;
    case 'combo':
      return a.page === b.page && a.usage === b.usage && [...a.mods].sort().join() === [...b.mods].sort().join();
    case 'mouse':
      return a.button === b.button;
    case 'mo':
      return a.layer === b.layer;
    case 'holdtap':
      return a.layer === b.layer && a.page === b.page && a.usage === b.usage;
    default:
      return true;
  }
}

function modsMask(mods) {
  let m = 0;
  for (const name of mods ?? []) {
    if (!EDITOR_MODIFIERS.includes(name)) throw localizedError(RangeError, 'editor.errors.modifierNotOffered', { name });
    m |= MODIFIER_BITS[name];
  }
  return m;
}

/**
 * Action `[TYPE][LEN][données]` correspondant à l'état du formulaire. Lève
 * une erreur lisible (celle de l'encodeur du noyau le cas échéant).
 */
export function buildAction(state, { layer = 0, layerIndices = [], gesture = false }) {
  if (gesture && !GESTURE_KINDS.some((k) => k.kind === state.kind)) throw localizedError(RangeError, 'editor.errors.kindNotForGesture', { kind: state.kind });
  switch (state.kind) {
    case 'key':
      return encodeKey({ usage: state.usage, page: state.page, mods: 0 });
    case 'combo': {
      if (state.page !== PAGE.KEYBOARD) throw localizedError(RangeError, 'editor.errors.comboKeyboardOnly');
      const mods = modsMask(state.mods);
      if (!mods) throw localizedError(RangeError, 'editor.errors.comboNoModifier');
      return encodeKey({ usage: state.usage, page: state.page, mods });
    }
    case 'mo':
      if (!layerIndices.includes(state.layer)) throw localizedError(RangeError, 'editor.errors.layerMissing', { layer: state.layer });
      return encodeMo(state.layer);
    case 'holdtap':
      if (!layerIndices.includes(state.layer)) throw localizedError(RangeError, 'editor.errors.layerMissing', { layer: state.layer });
      return encodeHoldTap({
        layer: state.layer,
        tap: { usage: state.usage, page: state.page, mods: 0 },
        termMs: HOLD_TAP_TERM_MS,
        flavour: HOLD_TAP_FLAVOUR,
      });
    case 'trans':
      if (layer === 0) throw localizedError(RangeError, 'editor.errors.transOnBaseLayer');
      return encodeTrans();
    case 'none':
      return encodeNone();
    case 'mouse':
      if (!gesture) throw localizedError(RangeError, 'editor.errors.mouseGestureOnly');
      if (!MOUSE_BUTTONS.some((b) => b.mask === state.button)) throw localizedError(RangeError, 'editor.errors.mouseButtonNotOffered', { button: state.button });
      return encodeMouse(3, state.button);
    default:
      throw localizedError(RangeError, 'editor.errors.kindNotOffered', { kind: state.kind });
  }
}
