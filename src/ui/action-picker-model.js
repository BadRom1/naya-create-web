/**
 * @module ui/action-picker-model
 *
 * Modèle sans DOM du sélecteur graphique d'action (vue Keymap) : catalogue des
 * tuiles de la bibliothèque, recherche, compatibilité tuile / emplacement et
 * transformation « tuile + emplacement + modificateurs → action ». Testé sous
 * Node ; `action-picker-view.js` ne fait que le rendu.
 *
 * Règles :
 * - le sélecteur ne propose que ce que `editor-model.js` sait écrire : touche,
 *   combinaison (modificateurs gauches), couche momentanée (MO), maintien =
 *   couche avec appui = touche (hold-tap), transparente et aucune action ;
 *   l'action est toujours construite par `buildAction` (encodeurs du noyau) ;
 * - les tuiles « touche » dérivent des tables HID (`usageOptions()`), les
 *   libellés de `format.js` (ceux du plateau) ; seuls les groupes, quelques
 *   mots-clés et les raccourcis sont écrits ici ;
 * - pas de modificateur droit : leur encodage n'est pas confirmé (`checkKey`) ;
 *   les touches Ctrl d., Maj d., AltGr et Win d. restent des tuiles seules ;
 * - l'appui long n'accepte qu'une couche, et seulement sur un appui « touche »
 *   sans modificateur (seule forme de hold-tap vérifiée) ;
 * - réaffecter la valeur lue reprend l'enregistrement lu tel quel (plan vide).
 *
 * État du sélecteur (« picker ») : `{ supported, tap, mods, hold }` avec
 * `tap` = `{ type: 'usage', page, usage }` | `{ type: 'layer', layer }` |
 * `{ type: 'trans' }` | `{ type: 'none' }` | null (action non représentable),
 * `mods` = modificateurs gauches (`EDITOR_MODIFIERS`), `hold` = couche de
 * l'appui long ou null.
 *
 * API publique :
 * - `PICKER_TABS` : onglets `[{ key, label }]`.
 * - `pickerCatalog({ layerIndices }) → { tabs: [{ key, label, groups: [{ key, label, tiles }] }], tiles }`.
 *   Tuile : `{ id, type: 'usage'|'layer'|'shortcut', tab, group, label, title, raw, keywords,
 *   page?, usage?, mods?, layer?, key? }` (`key` : clé du raccourci dans `SHORTCUTS`).
 * - `searchTiles(catalog, query) → tuile[]` : sur toutes les tabs, sans casse ni accents.
 * - `pickerFromAction(action, ctx) → picker` ; `pickerToEditorState(picker)` ;
 *   `pickerAction(picker, ctx) → Uint8Array` (par `buildAction`).
 * - `tileStatus(picker, tile, slot, ctx) → { ok, reason }` ; `applyTile(picker, tile, slot, ctx) → picker`.
 * - `holdAvailable(picker)` : l'emplacement « Appui long » est proposé.
 * - `modifierStatus(picker, mod) → { ok, pressed, reason }` ; `toggleModifier(picker, mod) → picker`.
 * - `clearSlot(picker, slot) → picker` ; `specialStatus(kind, ctx)` ; `setSpecial(picker, kind, ctx) → picker`.
 * - `slotView(picker, slot, { debug }) → { label, title, empty }` : contenu affiché d'un emplacement.
 * - `assignKeyPicker(reference, target, layer, index, picker) → Profile` : cible inchangée
 *   (même objet) si rien ne change ; enregistrement lu repris tel quel s'il est retrouvé.
 */

import { PAGE } from '../protocol/hid.js';
import { actionOf } from '../protocol/records.js';
import { toHex } from '../protocol/bytes.js';
import { setKey } from '../model/profile.js';
import { EDITOR_MODIFIERS, buildAction, editorStateFromAction, sameEditorState, usageOptions } from './editor-model.js';
import { plainUsageName } from './format.js';

export const PICKER_TABS = Object.freeze([
  { key: 'basic', label: 'Basique' },
  { key: 'extended', label: 'Étendu' },
  { key: 'layers', label: 'Couches' },
  { key: 'shortcuts', label: 'Raccourcis' },
]);

export const SLOT_NAMES = Object.freeze({ tap: 'Appui', hold: 'Appui long' });

/** Noms des modificateurs (pastilles) : ceux du plateau. */
export const MODIFIER_LABELS = Object.freeze({ LCTRL: 'Ctrl', LSHIFT: 'Maj', LALT: 'Alt', LGUI: 'Win' });


/*
 * Groupes de la page clavier, dans l'ordre d'affichage. `order` : ordre imposé
 * (sinon ordre des usages) ; `match` : règle d'appartenance. Le dernier groupe
 * (Système) reçoit tout le reste : aucun usage n'est perdu.
 */
const CONTROL_ORDER = [0x29, 0x2b, 0x28, 0x2a, 0x4c, 0x2c, 0x49]; // Esc, Tab, Entrée, ⌫, Suppr, Espace, Inser
const NAVIGATION_ORDER = [0x50, 0x52, 0x51, 0x4f, 0x4a, 0x4d, 0x4b, 0x4e, 0x65]; // ← ↑ ↓ →, Début, Fin, Page ↑/↓, Menu
const LOCK_ORDER = [0x39, 0x53, 0x47, 0x48, 0x82, 0x83, 0x84];

const KEYBOARD_GROUPS = [
  { tab: 'basic', key: 'letters', label: 'Lettres', match: (u) => u >= 0x04 && u <= 0x1d },
  { tab: 'basic', key: 'digits', label: 'Chiffres', match: (u) => u >= 0x1e && u <= 0x27 },
  { tab: 'basic', key: 'modifiers', label: 'Modificateurs', match: (u) => u >= 0xe0 && u <= 0xe7 },
  { tab: 'basic', key: 'control', label: 'Contrôle', order: CONTROL_ORDER },
  { tab: 'basic', key: 'symbols', label: 'Symboles', match: (u) => (u >= 0x2d && u <= 0x38) || u === 0x64 },
  { tab: 'extended', key: 'navigation', label: 'Navigation', order: NAVIGATION_ORDER },
  { tab: 'extended', key: 'function', label: 'Touches F', match: (_u, n) => /^F\d+$/.test(n) },
  { tab: 'extended', key: 'keypad', label: 'Pavé numérique', match: (_u, n) => n.startsWith('KP_') },
  { tab: 'extended', key: 'media', label: 'Médias', consumer: true },
  { tab: 'extended', key: 'locks', label: 'Verrous', order: LOCK_ORDER },
  { tab: 'extended', key: 'international', label: 'International', match: (_u, n) => /^(INTERNATIONAL|LANG)\d$/.test(n) },
  { tab: 'extended', key: 'system', label: 'Système', rest: true },
];

/*
 * Mots-clés de recherche et nom complet (infobulle) des usages dont le libellé
 * court ne dit pas tout : nom HID → [nom complet ou null, mots-clés].
 */
const USAGE_HINTS = {
  ESCAPE: ['Échap', 'echap échappement escape'],
  BACKSPACE: ['Retour arrière', 'effacer retour arriere backspace'],
  ENTER: [null, 'retour ligne valider'],
  DELETE: ['Supprimer', 'supprimer effacer'],
  INSERT: ['Insérer', 'inserer'],
  SPACE: [null, 'barre espace'],
  TAB: ['Tabulation', 'tabulation'],
  LEFT: ['Flèche gauche', 'fleche gauche'],
  RIGHT: ['Flèche droite', 'fleche droite'],
  UP: ['Flèche haut', 'fleche haut'],
  DOWN: ['Flèche bas', 'fleche bas'],
  HOME: [null, 'debut ligne'],
  END: [null, 'fin ligne'],
  PAGE_UP: ['Page précédente', 'page precedente haut'],
  PAGE_DOWN: ['Page suivante', 'page suivante bas'],
  APPLICATION: [null, 'menu contextuel clic droit'],
  PRINT_SCREEN: ['Impression écran', 'capture ecran impression'],
  MINUS: ['Tiret', 'tiret moins'],
  EQUAL: ['Égal', 'egal'],
  LEFT_BRACKET: ['Crochet ouvrant', 'crochet'],
  RIGHT_BRACKET: ['Crochet fermant', 'crochet'],
  BACKSLASH: ['Barre oblique inversée', 'antislash'],
  NON_US_HASH: ['Dièse (clavier ISO)', 'diese iso'],
  SEMICOLON: ['Point-virgule', 'point virgule'],
  APOSTROPHE: ['Apostrophe', 'apostrophe guillemet'],
  GRAVE: ['Accent grave', 'accent grave'],
  COMMA: ['Virgule', 'virgule'],
  PERIOD: ['Point', 'point'],
  SLASH: ['Barre oblique', 'slash'],
  NON_US_BACKSLASH: ['Chevrons < > (clavier ISO)', 'chevron inferieur superieur iso'],
  LCTRL: ['Ctrl gauche', 'control controle'],
  LSHIFT: ['Maj gauche', 'shift majuscule'],
  LALT: ['Alt gauche', 'alt'],
  LGUI: ['Win gauche', 'windows super meta cmd'],
  RCTRL: ['Ctrl droite', 'control controle droite'],
  RSHIFT: ['Maj droite', 'shift majuscule droite'],
  RALT: ['AltGr (Alt droite)', 'alt droite altgr'],
  RGUI: ['Win droite', 'windows super meta cmd droite'],
  MUTE: [null, 'son volume couper'],
  VOLUME_UP: ['Volume plus', 'son volume monter'],
  VOLUME_DOWN: ['Volume moins', 'son volume baisser'],
  C_MUTE: [null, 'son volume couper'],
  C_VOL_UP: ['Volume plus', 'son volume monter'],
  C_VOL_DOWN: ['Volume moins', 'son volume baisser'],
  C_PLAY_PAUSE: ['Lecture / pause', 'pause musique lecture'],
  C_NEXT: ['Piste suivante', 'piste suivante musique'],
  C_PREV: ['Piste précédente', 'piste precedente musique'],
  C_STOP: ['Arrêt de la lecture', 'stop musique arret'],
  C_FAST_FORWARD: [null, 'musique avance'],
  C_REWIND: [null, 'musique retour'],
  C_BRIGHTNESS_UP: ['Luminosité plus', 'luminosite ecran'],
  C_BRIGHTNESS_DOWN: ['Luminosité moins', 'luminosite ecran'],
  C_POWER: [null, 'eteindre veille'],
  POWER: [null, 'eteindre veille'],
  CAPS_LOCK: ['Verrouillage majuscules', 'majuscules verrouillage'],
  NUM_LOCK: ['Verrouillage numérique', 'pave numerique verrouillage'],
  SCROLL_LOCK: ['Arrêt défilement', 'defilement'],
};

/*
 * Raccourcis tout faits, en Ctrl (Windows et Linux) ; positions de la
 * disposition QWERTY, comme les tuiles de lettres (la lettre envoyée dépend
 * de la disposition choisie dans le système).
 */
export const SHORTCUTS = Object.freeze([
  { key: 'copy', label: 'Copier', mods: ['LCTRL'], usage: 0x06, keywords: 'copie' },
  { key: 'paste', label: 'Coller', mods: ['LCTRL'], usage: 0x19, keywords: 'colle' },
  { key: 'cut', label: 'Couper', mods: ['LCTRL'], usage: 0x1b, keywords: 'coupe' },
  { key: 'undo', label: 'Annuler', mods: ['LCTRL'], usage: 0x1d, keywords: 'defaire' },
  { key: 'redo', label: 'Rétablir', mods: ['LCTRL'], usage: 0x1c, keywords: 'refaire' },
  { key: 'select-all', label: 'Tout sélectionner', mods: ['LCTRL'], usage: 0x04, keywords: 'selection tout' },
  { key: 'save', label: 'Enregistrer', mods: ['LCTRL'], usage: 0x16, keywords: 'sauver sauvegarder' },
  { key: 'find', label: 'Rechercher', mods: ['LCTRL'], usage: 0x09, keywords: 'chercher trouver' },
  { key: 'switch-window', label: 'Changer de fenêtre', mods: ['LALT'], usage: 0x2b, keywords: 'alt tab fenetre' },
  { key: 'close-tab', label: 'Fermer l’onglet', mods: ['LCTRL'], usage: 0x1a, keywords: 'fermer onglet' },
  { key: 'new-tab', label: 'Nouvel onglet', mods: ['LCTRL'], usage: 0x17, keywords: 'ouvrir onglet' },
  { key: 'reopen-tab', label: 'Rouvrir l’onglet fermé', mods: ['LCTRL', 'LSHIFT'], usage: 0x17, keywords: 'onglet ferme' },
  { key: 'next-tab', label: 'Onglet suivant', mods: ['LCTRL'], usage: 0x2b, keywords: 'onglet suivant' },
  { key: 'print', label: 'Imprimer', mods: ['LCTRL'], usage: 0x13, keywords: 'impression' },
  { key: 'lock-session', label: 'Verrouiller la session', mods: ['LGUI'], usage: 0x0f, keywords: 'verrou ecran session' },
  { key: 'desktop', label: 'Afficher le bureau', mods: ['LGUI'], usage: 0x07, keywords: 'bureau fenetres' },
]);

/** Texte normalisé pour la recherche : minuscules, sans accents, `_` → espace. */
export function normalizeSearch(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Libellé d'une combinaison (« Ctrl+Maj+T »), comme sur le plateau. */
export function comboLabel(mods, usageName) {
  return [...EDITOR_MODIFIERS.filter((m) => mods.includes(m)).map((m) => MODIFIER_LABELS[m]), plainUsageName(usageName)].join('+');
}

const USAGE_NAME_BY_KEY = new Map(usageOptions().map((o) => [`${o.page}:${o.usage}`, o.name]));
const usageNameOf = (page, usage) => USAGE_NAME_BY_KEY.get(`${page}:${usage}`) ?? `0x${usage.toString(16)}`;

function usageTile(o, group) {
  const [full, keywords] = USAGE_HINTS[o.name] ?? [null, ''];
  const media = o.page === PAGE.CONSUMER;
  const name = full ?? o.plain;
  return {
    id: `u-${o.page.toString(16)}-${o.usage.toString(16)}`,
    type: 'usage',
    tab: group.tab,
    group: group.key,
    page: o.page,
    usage: o.usage,
    raw: o.name,
    label: o.plain,
    title: media ? `${name} (média)` : name,
    code: `${o.page.toString(16).padStart(2, '0')}:${o.usage.toString(16).padStart(2, '0')}`,
    keywords: `${keywords}${media ? ' media multimedia' : ''}`,
  };
}

function keyboardGroupOf(usage, name) {
  for (const g of KEYBOARD_GROUPS) {
    if (g.consumer || g.rest) continue;
    if (g.order ? g.order.includes(usage) : g.match(usage, name)) return g;
  }
  return KEYBOARD_GROUPS.find((g) => g.rest);
}

let usageGroupsCache = null;

/** Groupes de tuiles « touche » (une fois : ils ne dépendent pas du profil). */
function usageGroups() {
  if (usageGroupsCache) return usageGroupsCache;
  const byGroup = new Map(KEYBOARD_GROUPS.map((g) => [g.key, []]));
  for (const o of usageOptions()) {
    const g = o.page === PAGE.CONSUMER ? KEYBOARD_GROUPS.find((x) => x.consumer) : keyboardGroupOf(o.usage, o.name);
    byGroup.get(g.key).push(usageTile(o, g));
  }
  for (const g of KEYBOARD_GROUPS) {
    if (g.order) byGroup.get(g.key).sort((a, b) => g.order.indexOf(a.usage) - g.order.indexOf(b.usage));
  }
  usageGroupsCache = KEYBOARD_GROUPS.map((g) => ({ tab: g.tab, key: g.key, label: g.label, tiles: Object.freeze(byGroup.get(g.key)) }));
  return usageGroupsCache;
}

function layerTile(layer) {
  return {
    id: `l-${layer}`,
    type: 'layer',
    tab: 'layers',
    group: 'layers',
    layer,
    raw: `MO(${layer})`,
    label: `Couche ${layer}`,
    title: `Couche ${layer}`,
    code: `MO(${layer})`,
    keywords: `couche layer ${layer}`,
  };
}

function shortcutTile(s) {
  const name = usageNameOf(PAGE.KEYBOARD, s.usage);
  const combo = comboLabel(s.mods, name);
  return {
    id: `s-${s.key}`,
    key: s.key,
    type: 'shortcut',
    tab: 'shortcuts',
    group: 'shortcuts',
    page: PAGE.KEYBOARD,
    usage: s.usage,
    mods: [...s.mods],
    raw: [...s.mods, name].join('+'),
    label: s.label,
    sub: combo,
    title: `${s.label} (${combo}, positions QWERTY : en AZERTY, la lettre produite est celle de la même place)`,
    code: [...s.mods, name].join(' + '),
    keywords: `raccourci ${s.keywords} ${combo.replace(/\+/g, ' ')}`,
  };
}

/** Catalogue de la bibliothèque pour un profil (les couches en dépendent). */
export function pickerCatalog({ layerIndices = [] } = {}) {
  const groups = usageGroups();
  const tabs = PICKER_TABS.map((t) => {
    if (t.key === 'layers') return { ...t, groups: [{ key: 'layers', label: 'Couche active pendant le maintien', tiles: [...layerIndices].sort((a, b) => a - b).map(layerTile) }] };
    if (t.key === 'shortcuts') return { ...t, groups: [{ key: 'shortcuts', label: 'Raccourcis (Windows et Linux)', tiles: SHORTCUTS.map(shortcutTile) }] };
    return { ...t, groups: groups.filter((g) => g.tab === t.key).map(({ key, label, tiles }) => ({ key, label, tiles })) };
  });
  const tiles = tabs.flatMap((t) => t.groups.flatMap((g) => g.tiles));
  return { tabs, tiles };
}

/**
 * Tuiles qui contiennent tous les mots de la recherche (nom simple, nom brut,
 * nom complet, mots-clés), toutes tabs confondues ; libellé exact d'abord,
 * puis libellé qui commence par la recherche. « 0x29 » : code d'usage.
 */
export function searchTiles(catalog, query) {
  const q = normalizeSearch(query);
  if (!q) return [];
  const words = q.split(' ');
  const hex = /^0x([0-9a-f]{1,4})$/.exec(q);
  const scored = [];
  for (const t of catalog.tiles) {
    const label = normalizeSearch(t.label);
    if (hex) {
      if (t.type === 'usage' && t.usage === parseInt(hex[1], 16)) scored.push([0, t]);
      continue;
    }
    const hay = normalizeSearch([t.label, t.title, t.raw, t.sub, t.keywords].filter(Boolean).join(' '));
    if (!words.every((w) => hay.includes(w))) continue;
    const rank = label === q ? 0 : label.startsWith(q) ? 1 : normalizeSearch(t.raw) === q ? 1 : 2;
    scored.push([rank, t]);
  }
  return scored.sort((a, b) => a[0] - b[0]).map(([, t]) => t);
}

// ---------------------------------------------------------------------------
// État du sélecteur et transformations
// ---------------------------------------------------------------------------

const EMPTY = Object.freeze({ supported: false, tap: null, mods: [], hold: null });

/** État du sélecteur pour une action existante (`ctx` = `{ layer, layerIndices }`). */
export function pickerFromAction(action, ctx) {
  const ed = editorStateFromAction(action, ctx);
  // Action non représentable : l'état « de base » de l'éditeur (touche A) n'est pas l'action lue.
  if (!ed.supported) return { ...EMPTY };
  switch (ed.kind) {
    case 'key':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [], hold: null };
    case 'combo':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [...ed.mods], hold: null };
    case 'mo':
      return { supported: true, tap: { type: 'layer', layer: ed.layer }, mods: [], hold: null };
    case 'holdtap':
      return { supported: true, tap: { type: 'usage', page: ed.page, usage: ed.usage }, mods: [], hold: ed.layer };
    case 'trans':
      return { supported: true, tap: { type: 'trans' }, mods: [], hold: null };
    case 'none':
      return { supported: true, tap: { type: 'none' }, mods: [], hold: null };
    default:
      return { ...EMPTY };
  }
}

/** État de l'éditeur (`editor-model.js`) correspondant ; null si rien n'est choisi. */
export function pickerToEditorState(p) {
  const tap = p?.tap;
  if (!tap) return null;
  switch (tap.type) {
    case 'usage':
      if (p.hold !== null && p.hold !== undefined) return { kind: 'holdtap', page: tap.page, usage: tap.usage, mods: [], layer: p.hold };
      if (p.mods.length) return { kind: 'combo', page: tap.page, usage: tap.usage, mods: EDITOR_MODIFIERS.filter((m) => p.mods.includes(m)) };
      return { kind: 'key', page: tap.page, usage: tap.usage, mods: [] };
    case 'layer':
      return { kind: 'mo', layer: tap.layer, mods: [] };
    case 'trans':
      return { kind: 'trans', mods: [] };
    case 'none':
      return { kind: 'none', mods: [] };
    default:
      return null;
  }
}

/** Action `[TYPE][LEN][données]` du sélecteur, par les encodeurs du noyau (`buildAction`). */
export function pickerAction(p, ctx) {
  const ed = pickerToEditorState(p);
  if (!ed) throw new RangeError('aucune action choisie');
  return buildAction(ed, ctx);
}

/** L'emplacement « Appui long » est proposé : l'appui est une touche. */
export const holdAvailable = (p) => p?.tap?.type === 'usage';

const hasHold = (p) => p?.hold !== null && p?.hold !== undefined;

const ok = { ok: true, reason: null };
const no = (reason) => ({ ok: false, reason });

/** Une tuile peut-elle remplir cet emplacement ? `{ ok, reason }` (raison lisible sinon). */
export function tileStatus(p, tile, slot, ctx = {}) {
  if (tile.type === 'layer' && ctx.layerIndices && !ctx.layerIndices.includes(tile.layer)) return no(`La couche ${tile.layer} n’existe pas.`);
  if (slot === 'hold') {
    if (!holdAvailable(p)) return no('Choisissez d’abord une touche pour l’appui.');
    if (tile.type !== 'layer') return no('L’appui long n’accepte qu’une couche.');
    if (p.mods.length) return no('L’appui long ne se combine pas avec Ctrl, Maj, Alt ou Win : retirez-les d’abord.');
    return ok;
  }
  if (slot !== 'tap') return no('Emplacement inconnu.');
  if (hasHold(p) && tile.type !== 'usage') {
    return no(tile.type === 'layer' ? 'Une couche ne peut pas servir d’appui à une touche à appui long : videz d’abord l’appui long.' : 'Un raccourci ne se combine pas avec un appui long : videz d’abord l’appui long.');
  }
  return ok;
}

/** Nouvel état après avoir choisi `tile` pour l'emplacement `slot` (lève RangeError si incompatible). */
export function applyTile(p, tile, slot, ctx = {}) {
  const s = tileStatus(p, tile, slot, ctx);
  if (!s.ok) throw new RangeError(s.reason);
  const base = p?.supported ? p : { ...EMPTY };
  if (slot === 'hold') return { ...base, supported: true, hold: tile.layer };
  switch (tile.type) {
    case 'usage': {
      // On garde les modificateurs (page clavier) et l'appui long : seule la touche change.
      const mods = tile.page === PAGE.KEYBOARD && base.tap?.type === 'usage' ? base.mods : [];
      const hold = base.tap?.type === 'usage' ? base.hold : null;
      return { supported: true, tap: { type: 'usage', page: tile.page, usage: tile.usage }, mods: [...mods], hold };
    }
    case 'shortcut':
      return { supported: true, tap: { type: 'usage', page: tile.page, usage: tile.usage }, mods: [...tile.mods], hold: null };
    case 'layer':
      return { supported: true, tap: { type: 'layer', layer: tile.layer }, mods: [], hold: null };
    default:
      throw new RangeError(`tuile ${tile.type} inconnue`);
  }
}

/** Pastille de modificateur : cochée, et utilisable ? */
export function modifierStatus(p, mod) {
  const pressed = Boolean(p?.mods?.includes(mod));
  if (!EDITOR_MODIFIERS.includes(mod)) return { ok: false, pressed, reason: 'Modificateur non proposé.' };
  if (p?.tap?.type !== 'usage') return { ok: false, pressed, reason: 'Choisissez d’abord une touche pour l’appui.' };
  if (p.tap.page !== PAGE.KEYBOARD) return { ok: false, pressed, reason: 'Une touche média ne se combine pas avec Ctrl, Maj, Alt ou Win.' };
  if (hasHold(p)) return { ok: false, pressed, reason: 'Une touche à appui long ne prend pas de modificateur : videz d’abord l’appui long.' };
  return { ok: true, pressed, reason: null };
}

/** Coche ou décoche un modificateur (lève RangeError si la pastille est désactivée). */
export function toggleModifier(p, mod) {
  const s = modifierStatus(p, mod);
  if (!s.ok) throw new RangeError(s.reason);
  const set = new Set(p.mods);
  if (set.has(mod)) set.delete(mod);
  else set.add(mod);
  return { ...p, mods: EDITOR_MODIFIERS.filter((m) => set.has(m)) };
}

/** ✕ d'un emplacement : l'appui vidé donne « aucune action » ; l'appui long vidé rend la touche simple. */
export function clearSlot(p, slot) {
  if (slot === 'hold') return { ...p, hold: null };
  return { supported: true, tap: { type: 'none' }, mods: [], hold: null };
}

/** « Transparente » ou « Aucune action » : possible ici ? */
export function specialStatus(kind, ctx = {}) {
  if (kind === 'trans' && ctx.layer === 0) return no('Pas de touche transparente sur la couche 0 : il n’y a pas de couche en dessous.');
  if (kind !== 'trans' && kind !== 'none') return no('Action inconnue.');
  return ok;
}

export function setSpecial(_p, kind, ctx = {}) {
  const s = specialStatus(kind, ctx);
  if (!s.ok) throw new RangeError(s.reason);
  return { supported: true, tap: { type: kind }, mods: [], hold: null };
}

/** Contenu d'un emplacement : `{ label, title, empty }` (libellés du plateau). */
export function slotView(p, slot, { debug = false } = {}) {
  if (slot === 'hold') {
    if (!hasHold(p)) return { label: '', title: 'Vide : choisissez une couche', empty: true };
    return { label: `Couche ${p.hold}`, title: `Couche ${p.hold} tant que la touche est maintenue`, empty: false };
  }
  const tap = p?.tap;
  if (!tap) return { label: '', title: 'Vide', empty: true };
  switch (tap.type) {
    case 'usage': {
      const name = usageNameOf(tap.page, tap.usage);
      const label = plainUsageName(name);
      const hint = USAGE_HINTS[name]?.[0] ?? label;
      const media = tap.page === PAGE.CONSUMER ? ' (média)' : '';
      return { label: debug ? name : label, title: `${hint}${media}${debug ? ` · ${tap.page.toString(16).padStart(2, '0')}:${tap.usage.toString(16).padStart(2, '0')}` : ''}`, empty: false };
    }
    case 'layer':
      return { label: `Couche ${tap.layer}`, title: `Couche ${tap.layer} tant que la touche est maintenue`, empty: false };
    case 'trans':
      return { label: 'Transp.', title: 'Transparente : reprend la touche de la couche en dessous', empty: false };
    case 'none':
      return { label: '—', title: 'Aucune action', empty: false };
    default:
      return { label: '', title: 'Vide', empty: true };
  }
}

/**
 * Écrit l'état du sélecteur sur la touche `index` de la couche `layer`.
 * Même action que la cible : cible inchangée (même objet). Même action que
 * la lecture : l'enregistrement lu est repris tel quel (jamais réencodé).
 * Sinon `setKey` (liste blanche). Lève RangeError lisible.
 */
export function assignKeyPicker(reference, target, layer, index, p) {
  const ctx = { layer, layerIndices: target.layerIndices };
  const ed = pickerToEditorState(p);
  if (!ed) throw new RangeError('aucune action choisie');
  const find = (profile) => profile?.layer(layer)?.records.find((r) => r.index === index) ?? null;
  const cur = find(target);
  const curEd = cur ? editorStateFromAction(actionOf(cur), ctx) : null;
  if (curEd?.supported && sameEditorState(curEd, ed)) return target;
  const refRec = find(reference);
  if (refRec && cur) {
    const refEd = editorStateFromAction(actionOf(refRec), { layer, layerIndices: reference.layerIndices });
    if (refEd.supported && sameEditorState(refEd, ed)) {
      const next = target.clone();
      const l = next.layer(layer);
      l.records = l.records.map((r) => (r.index === index ? refRec : r));
      return next;
    }
  }
  const action = buildAction(ed, ctx);
  if (cur && toHex(actionOf(cur)) === toHex(action)) return target;
  return setKey(target, layer, index, action);
}
