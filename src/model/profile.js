/**
 * @module model/profile
 *
 * Profil d'un clavier Naya Create (Left) : ce qu'on lit, ce qu'on édite, ce
 * qu'on compare et ce qu'on sauvegarde. Aucune entrée/sortie ici : tout est pur.
 *
 * API publique :
 * - `class Profile`
 *   - `Profile.fromStreams({ fw, layerList, layers, moduleConfigList, moduleConfigs, ledMaps, activityTimeouts })`
 *     où `layerList` / `moduleConfigList` sont des flux (octet `00` retiré),
 *     `layers` / `moduleConfigs` / `ledMaps` des tableaux `[{ index, stream }]`
 *     et `activityTimeouts` 12 octets (ou null). Lève `MalformedStreamError`
 *     si un flux ne se découpe pas exactement.
 *   - champs : `fw` (« a.b.c.d » ou null), `layerList` `{ raw, entries }`
 *     (entrées de `parseList`, plus `orderId` = `b1` et `effect` = `b2`, l'effet
 *     LED de la couche, voir `model/layer-effects`),
 *     `layers` `[{ index, records }]`, `moduleConfigList` `{ raw, entries }`,
 *     `moduleConfigs` `[{ index, records }]`, `ledMaps` `[{ index, records }]`,
 *     `activityTimeouts` (Uint8Array(12) ou null).
 *   - `layerIndices`, `layer(i)`, `moduleConfig(i)`, `ledMap(i)`, `streams()`, `clone()`.
 *   Un Profile n'est jamais modifié en place par ce module : les fonctions
 *   d'édition renvoient une copie.
 * - `fwToString(bytes4) → 'a.b.c.d'`.
 * - `profileFromReadBlocks({ fw, blocks, activityTimeouts }) → Profile` :
 *   assemble un profil à partir des lectures REMAP brutes (voir `checkCleanRead`
 *   pour la forme de `blocks`).
 * - `structuralProblems(profile) → string[]` : 3 couches de 74 touches, 4 configs,
 *   une carte LED par couche, index uniques, délais de 12 octets…
 * - `checkCleanRead(profile, stats) → string[]` : vide si la lecture est propre.
 *   `stats = { bytesDiscarded, invalidFrames, unexpectedFrames, blocks }` avec
 *   `blocks = [{ cmd, index, packets: [{ id, status, data }] }]` (une entrée par
 *   lecture REMAP).
 * - `setKey(profile, layer, keyIndex, action) → Profile` (action = `[TYPE][LEN][données]`).
 * - `setModuleGesture(profile, configIndex, index, action) → Profile` : action
 *   `[TYPE][LEN][données]` d'un geste de module ; lève `RangeError` si
 *   `gestureWriteProblems` le refuse.
 * - `setModuleSetting(profile, configIndex, settingIndex, value) → Profile` :
 *   `value` est l'octet stocké (voir `model/module-settings` pour l'encodage) ;
 *   lève `RangeError` si `settingWriteProblems` le refuse.
 * - `layerListEntry(profile, layer) → entrée | null` : entrée de la couche dans
 *   la liste des couches.
 * - `replaceLayerListEntry(profile, layer, raw) → Profile` : remplace l'entrée
 *   (octets bruts `[index][order_id][effet][len][nom]`) de la couche `layer` ;
 *   lève `RangeError` si la couche est absente de la liste ou y figure deux fois.
 * - `setLayerEffect(profile, layer, effect) → Profile` : change l'effet LED
 *   (0 Solid, 1 Breathe, 2 Spectrum, 3 Swirl) de l'entrée `layer` de la liste
 *   des couches ; order_id et nom restent ceux lus. Lève `RangeError` si
 *   l'effet n'est pas défini ou si la couche est absente de la liste.
 * - `setLedValues(profile, mapIndex, ledIndices, value) → Profile` : donne la
 *   valeur `value` (3 octets `[H lo][H hi][S]`, voir `model/led-colors`) aux
 *   LED `ledIndices` de la carte LED `mapIndex` ; lève `RangeError` si
 *   `ledValueProblems` la refuse ou si une LED est absente de la carte.
 * - `compareProfiles(expected, actual) → Difference[]` : écarts sur les données
 *   REMAP (listes, couches, configs, cartes LED), enregistrement par enregistrement.
 * - `diffToWritePlan(deviceProfile, targetProfile) → WriteCommand[]` ; lève
 *   `PlanError` (champ `errors`) au lieu de produire un plan partiel.
 *   `WriteCommand = { type: 0x30, cmd, index, data: Uint8Array, description }`.
 * - `LED_PER_COMMAND` (60) : LED par commande WRITE LED MAP DATA.
 * - `toBackup(profile, meta?) → object` / `fromBackup(json) → Profile` ; lève
 *   `BackupError`. `BACKUP_FORMAT`, `BACKUP_VERSION`.
 */

import { bytesEqual, concatBytes, fromHex, hex2, readU32le, toHex } from '../protocol/bytes.js';
import { CMD, MAX_DATA } from '../protocol/frame.js';
import {
  combinedPairProblems,
  combinedPartnerSlots,
  gestureWriteProblems,
  isGestureSlot,
  settingRecordShapeProblems,
  settingWriteProblems,
} from './module-settings.js';
import { ledValueProblems } from './led-colors.js';
import { layerEffectName, layerEffectProblems } from './layer-effects.js';
import {
  KEY_COUNT,
  KEY_FIRST,
  KEY_LAST,
  MalformedStreamError,
  actionOf,
  decodeAction,
  joinPackets,
  parseLayerStream,
  parseLedStream,
  parseList,
  parseModuleConfigStream,
  serializeRecords,
  writableKeyActionProblems,
} from '../protocol/records.js';

export { MalformedStreamError };

export const EXPECTED_LAYERS = 3;
export const EXPECTED_MODULE_CONFIGS = 4;
export const ACTIVITY_TIMEOUTS_LENGTH = 12;

export function fwToString(bytes) {
  if (!bytes || bytes.length !== 4) throw new RangeError('version de firmware : 4 octets attendus');
  return Array.from(bytes).join('.');
}

function byIndex(list) {
  return [...list].sort((a, b) => a.index - b.index);
}

export class Profile {
  constructor({ fw = null, layerList, layers, moduleConfigList, moduleConfigs, ledMaps, activityTimeouts = null }) {
    this.fw = fw;
    this.layerList = layerList;
    this.layers = layers;
    this.moduleConfigList = moduleConfigList;
    this.moduleConfigs = moduleConfigs;
    this.ledMaps = ledMaps;
    this.activityTimeouts = activityTimeouts;
  }

  /** Construit un profil à partir des flux réassemblés (§6.1). */
  static fromStreams({ fw = null, layerList, layers, moduleConfigList, moduleConfigs, ledMaps, activityTimeouts = null }) {
    const list = (raw) => ({ raw: raw.slice(), entries: parseList(raw) });
    const layerListOf = (raw) => {
      const l = list(raw);
      l.entries = l.entries.map((e) => ({ ...e, orderId: e.b1, effect: e.b2 }));
      return l;
    };
    const parsed = (items, parse, what) =>
      items.map(({ index, stream }) => {
        try {
          return { index, records: parse(stream) };
        } catch (e) {
          if (e instanceof MalformedStreamError) throw new MalformedStreamError(`${what} ${index} : ${e.message}`);
          throw e;
        }
      });
    return new Profile({
      fw,
      layerList: layerListOf(layerList),
      layers: parsed(layers, parseLayerStream, 'couche'),
      moduleConfigList: list(moduleConfigList),
      moduleConfigs: parsed(moduleConfigs, parseModuleConfigStream, 'config'),
      ledMaps: parsed(ledMaps, parseLedStream, 'carte LED'),
      activityTimeouts: activityTimeouts ? activityTimeouts.slice() : null,
    });
  }

  get layerIndices() {
    return this.layers.map((l) => l.index);
  }

  layer(i) {
    return this.layers.find((l) => l.index === i);
  }

  moduleConfig(i) {
    return this.moduleConfigs.find((c) => c.index === i);
  }

  ledMap(i) {
    return this.ledMaps.find((m) => m.index === i);
  }

  /** Flux reconstitués à partir des enregistrements (octets bruts). */
  streams() {
    const s = (items) => items.map(({ index, records }) => ({ index, stream: serializeRecords(records) }));
    return {
      fw: this.fw,
      layerList: this.layerList.raw.slice(),
      layers: s(this.layers),
      moduleConfigList: this.moduleConfigList.raw.slice(),
      moduleConfigs: s(this.moduleConfigs),
      ledMaps: s(this.ledMaps),
      activityTimeouts: this.activityTimeouts ? this.activityTimeouts.slice() : null,
    };
  }

  clone() {
    return Profile.fromStreams(this.streams());
  }
}

/**
 * Profil à partir des lectures REMAP brutes d'une séquence §8 :
 * `blocks = [{ cmd, index, packets: [{ id, status, data }] }]`. Chaque bloc est
 * réassemblé par `joinPackets` (octet d'index retiré de chaque paquet). Utilisé
 * par `Session.readProfile` comme par les tests qui rejouent les captures.
 */
export function profileFromReadBlocks({ fw = null, blocks, activityTimeouts = null }) {
  const R = CMD.REMAP;
  const lists = {};
  const groups = { [R.READ_LAYER_DATA]: [], [R.READ_MODULE_CONFIG_DATA]: [], [R.READ_LED_MAP_DATA]: [] };
  for (const b of blocks) {
    const { stream } = joinPackets(b.packets, b.index);
    if (b.cmd === R.READ_LAYER_LIST || b.cmd === R.READ_MODULE_CONFIG_LIST) {
      if (lists[b.cmd]) throw new Error(`liste 0x${b.cmd.toString(16)} lue deux fois`);
      lists[b.cmd] = stream;
    } else if (groups[b.cmd]) {
      if (groups[b.cmd].some((x) => x.index === b.index)) throw new Error(`index ${b.index} lu deux fois (0x${b.cmd.toString(16)})`);
      groups[b.cmd].push({ index: b.index, stream });
    } else {
      throw new Error(`commande de lecture 0x${b.cmd.toString(16)} inattendue`);
    }
  }
  if (!lists[R.READ_LAYER_LIST] || !lists[R.READ_MODULE_CONFIG_LIST]) throw new Error('liste des couches ou des configs non lue');
  return Profile.fromStreams({
    fw,
    layerList: lists[R.READ_LAYER_LIST],
    layers: groups[R.READ_LAYER_DATA],
    moduleConfigList: lists[R.READ_MODULE_CONFIG_LIST],
    moduleConfigs: groups[R.READ_MODULE_CONFIG_DATA],
    ledMaps: groups[R.READ_LED_MAP_DATA],
    activityTimeouts,
  });
}

// ---------------------------------------------------------------------------
// Lecture propre
// ---------------------------------------------------------------------------

function duplicateIndexes(records) {
  const seen = new Set();
  const dup = new Set();
  for (const r of records) (seen.has(r.index) ? dup : seen).add(r.index);
  return [...dup];
}

/** Contrôles de structure communs à la lecture propre et à l'import de sauvegarde. */
export function structuralProblems(profile) {
  const p = [];
  const listIdx = profile.layerList.entries.map((e) => e.index);
  const layerIdx = profile.layers.map((l) => l.index);
  if (profile.layers.length !== EXPECTED_LAYERS) p.push(`${profile.layers.length} couches lues au lieu de ${EXPECTED_LAYERS}`);
  if (listIdx.join() !== layerIdx.join()) p.push(`couches lues (${layerIdx}) ≠ liste des couches (${listIdx})`);
  for (const { index, records } of profile.layers) {
    const dup = duplicateIndexes(records);
    if (dup.length) p.push(`couche ${index} : index en double ${dup.map(hex2).join(', ')}`);
    const keys = new Set(records.filter((r) => r.kind === 'key').map((r) => r.index));
    const missing = [];
    for (let k = KEY_FIRST; k <= KEY_LAST; k++) if (!keys.has(k)) missing.push(k);
    if (missing.length) p.push(`couche ${index} : ${missing.length} touche(s) manquante(s) sur ${KEY_COUNT}`);
  }
  const cfgListIdx = profile.moduleConfigList.entries.map((e) => e.index);
  const cfgIdx = profile.moduleConfigs.map((c) => c.index);
  if (profile.moduleConfigs.length !== EXPECTED_MODULE_CONFIGS) {
    p.push(`${profile.moduleConfigs.length} configs de modules lues au lieu de ${EXPECTED_MODULE_CONFIGS}`);
  }
  if (cfgListIdx.join() !== cfgIdx.join()) p.push(`configs lues (${cfgIdx}) ≠ liste des configs (${cfgListIdx})`);
  for (const { index, records } of profile.moduleConfigs) {
    const dup = duplicateIndexes(records);
    if (dup.length) p.push(`config ${index} : index en double ${dup.map(hex2).join(', ')}`);
  }
  const ledIdx = profile.ledMaps.map((m) => m.index);
  if (ledIdx.join() !== layerIdx.join()) p.push(`cartes LED (${ledIdx}) ≠ couches (${layerIdx})`);
  for (const { index, records } of profile.ledMaps) {
    const dup = duplicateIndexes(records);
    if (dup.length) p.push(`carte LED ${index} : index en double ${dup.map(hex2).join(', ')}`);
  }
  if (!profile.activityTimeouts || profile.activityTimeouts.length !== ACTIVITY_TIMEOUTS_LENGTH) {
    p.push('délais d’activité absents ou de longueur ≠ 12');
  }
  return p;
}

/**
 * Problèmes qui rendent une lecture impropre à servir de base à une écriture.
 * Liste vide = lecture propre.
 */
export function checkCleanRead(profile, stats) {
  const p = [];
  if (!stats) return ['statistiques de session absentes'];
  if (stats.bytesDiscarded) p.push(`${stats.bytesDiscarded} octet(s) jeté(s) pendant la session`);
  if (stats.invalidFrames) p.push(`${stats.invalidFrames} trame(s) invalide(s) (checksum, EOT ou LEN) pendant la session`);
  if (stats.unexpectedFrames) p.push(`${stats.unexpectedFrames} trame(s) inattendue(s) pendant la session`);
  const blocks = stats.blocks ?? [];
  if (blocks.length === 0) p.push('aucune lecture REMAP enregistrée');
  for (const b of blocks) {
    const j = joinPackets(b.packets, b.index);
    for (const why of j.problems) p.push(`lecture 0x${b.cmd.toString(16)} index ${b.index} : ${why}`);
  }
  if (!profile) return [...p, 'profil absent'];
  p.push(...structuralProblems(profile));
  return p;
}

// ---------------------------------------------------------------------------
// Édition
// ---------------------------------------------------------------------------

function replaceRecord(records, index, raw, parse) {
  const pos = records.findIndex((r) => r.index === index);
  if (pos < 0) throw new RangeError(`enregistrement 0x${hex2(index)} absent`);
  const [rec] = parse(raw);
  const out = records.slice();
  out[pos] = rec;
  return out;
}

/**
 * Remplace l'action de la touche `keyIndex` (0x00-0x49) de la couche `layer`.
 * Renvoie un nouveau profil. Refuse : index hors touches, action non
 * inscriptible (voir `writableKeyActionProblems`), trans sur la couche 0,
 * changement de couche vers une couche inexistante.
 */
export function setKey(profile, layer, keyIndex, action) {
  if (!Number.isInteger(keyIndex) || keyIndex < KEY_FIRST || keyIndex > KEY_LAST) {
    throw new RangeError(`setKey : index de touche 0x${keyIndex?.toString(16)} hors 0x00-0x49`);
  }
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const problems = writableKeyActionProblems(bytes, { layer, layerIndices: profile.layerIndices });
  if (problems.length) throw new RangeError(`setKey : ${problems.join(' ; ')}`);
  if (!profile.layer(layer)) throw new RangeError(`setKey : couche ${layer} inexistante`);
  const next = profile.clone();
  const l = next.layer(layer);
  l.records = replaceRecord(l.records, keyIndex, concatBytes(keyIndex, bytes), parseLayerStream);
  return next;
}

/**
 * Change l'effet LED d'une couche : seul l'octet d'effet de son entrée dans la
 * liste des couches change ; index, order_id, longueur et nom restent ceux lus.
 * Refuse (RangeError) : effet hors 0..3, couche absente de la liste ou
 * présente deux fois.
 */
export function setLayerEffect(profile, layer, effect) {
  const problems = layerEffectProblems(effect);
  if (problems.length) throw new RangeError(`effet de couche refusé : ${problems.join(' ; ')}`);
  const entry = layerListEntry(profile, layer);
  if (!entry) throw new RangeError(`couche ${layer} absente de la liste des couches`);
  const raw = entry.raw.slice();
  raw[2] = effect;
  return replaceLayerListEntry(profile, layer, raw);
}

/** Entrée de la couche `layer` dans la liste des couches, ou null. */
export function layerListEntry(profile, layer) {
  return profile?.layerList.entries.find((e) => e.index === layer) ?? null;
}

/**
 * Remplace l'entrée de la couche `layer` dans la liste des couches par `raw`
 * (octets bruts d'une entrée). Renvoie un nouveau profil. Refuse (RangeError) :
 * couche absente de la liste ou présente plusieurs fois.
 */
export function replaceLayerListEntry(profile, layer, raw) {
  const entries = profile.layerList.entries;
  const n = entries.filter((e) => e.index === layer).length;
  if (n === 0) throw new RangeError(`couche ${layer} absente de la liste des couches`);
  if (n > 1) throw new RangeError(`couche ${layer} présente ${n} fois dans la liste des couches`);
  const list = concatBytes(...entries.map((e) => (e.index === layer ? raw : e.raw)));
  return Profile.fromStreams({ ...profile.streams(), layerList: list });
}

/**
 * Donne une couleur (3 octets `[H lo][H hi][S]`) à des LED d'une carte LED.
 * Seuls les enregistrements nommés sont remplacés ; les autres gardent leurs
 * octets lus. Refuse (RangeError) : carte absente, LED absente, valeur hors
 * bornes (`ledValueProblems` : teinte 0..359 et saturation 0..100).
 */
export function setLedValues(profile, mapIndex, ledIndices, value) {
  const bytes = value instanceof Uint8Array ? value : Uint8Array.from(value);
  const problems = ledValueProblems(bytes);
  if (problems.length) throw new RangeError(`couleur de LED refusée : ${problems.join(' ; ')}`);
  if (!profile.ledMap(mapIndex)) throw new RangeError(`carte LED ${mapIndex} inexistante`);
  const next = profile.clone();
  const m = next.ledMap(mapIndex);
  for (const i of ledIndices) m.records = replaceRecord(m.records, i, concatBytes(i, bytes), parseLedStream);
  return next;
}

/**
 * Modifie un réglage de module : l'enregistrement devient `[i] 01 01 [value]`.
 * `value` est l'octet stocké (pour les crans, l'angle : voir `encodeSetting`).
 * Le type de module vient de l'entrée de la config dans la liste, jamais de
 * l'index. Refuse (RangeError) : config 0 ou absente de la liste, type sans
 * réglage, MODE (0x04), emplacement de geste, valeur hors bornes ou non entière,
 * enregistrement existant qui n'est pas `01 01`. Renvoie un nouveau profil.
 */
export function setModuleSetting(profile, configIndex, settingIndex, value) {
  const cfg = profile.moduleConfig(configIndex);
  if (!cfg) throw new RangeError(`config ${configIndex} inexistante`);
  const entry = profile.moduleConfigList.entries.find((e) => e.index === configIndex);
  const problems = settingWriteProblems({ configIndex, typeByte: entry?.b2, index: settingIndex, value });
  if (problems.length) throw new RangeError(`réglage refusé : ${problems.join(' ; ')}`);
  const rec = cfg.records.find((r) => r.index === settingIndex);
  if (!rec) throw new RangeError(`config ${configIndex} : enregistrement 0x${hex2(settingIndex)} absent`);
  const shape = settingRecordShapeProblems(rec.raw);
  if (shape.length) throw new RangeError(`config ${configIndex} : ${shape.join(' ; ')}`);
  const next = profile.clone();
  const c = next.moduleConfig(configIndex);
  c.records = replaceRecord(c.records, settingIndex, new Uint8Array([settingIndex, 0x01, 0x01, value]), parseModuleConfigStream);
  return next;
}

/**
 * Remplace l'action d'un emplacement de geste de module (`action` =
 * `[TYPE][LEN][données]`, `07 00` pour effacer). Le type vient de la liste des
 * configs. Refuse (RangeError) ce que `gestureWriteProblems` refuse : config 0,
 * emplacement masqué ou en lecture seule, forme d'action non admise. La
 * cohérence d'une valeur combinée (deux emplacements) est contrôlée par le plan.
 */
export function setModuleGesture(profile, configIndex, index, action) {
  const cfg = profile.moduleConfig(configIndex);
  if (!cfg) throw new RangeError(`config ${configIndex} inexistante`);
  const bytes = action instanceof Uint8Array ? action : Uint8Array.from(action);
  const entry = profile.moduleConfigList.entries.find((e) => e.index === configIndex);
  const problems = gestureWriteProblems({ configIndex, typeByte: entry?.b2, index, action: bytes });
  if (problems.length) throw new RangeError(`geste refusé : ${problems.join(' ; ')}`);
  if (!cfg.records.some((r) => r.index === index)) throw new RangeError(`config ${configIndex} : enregistrement 0x${hex2(index)} absent`);
  const next = profile.clone();
  const c = next.moduleConfig(configIndex);
  c.records = replaceRecord(c.records, index, concatBytes(index, bytes), parseModuleConfigStream);
  return next;
}

// ---------------------------------------------------------------------------
// Comparaison
// ---------------------------------------------------------------------------

function compareRecordSets(area, index, expected, actual, out) {
  const e = new Map(expected.map((r) => [r.index, r]));
  const a = new Map(actual.map((r) => [r.index, r]));
  const all = [...new Set([...e.keys(), ...a.keys()])].sort((x, y) => x - y);
  for (const k of all) {
    const re = e.get(k);
    const ra = a.get(k);
    if (re && ra && bytesEqual(re.raw, ra.raw)) continue;
    out.push({
      area,
      index,
      record: k,
      expected: re ? toHex(re.raw) : null,
      actual: ra ? toHex(ra.raw) : null,
    });
  }
  // Appelée seulement quand les flux diffèrent : si chaque enregistrement est
  // identique, c'est leur ordre qui change.
  if (out.length === 0) out.push({ area, index, record: null, expected: 'même ordre', actual: 'ordre différent' });
}

/**
 * Écarts entre deux profils sur les données REMAP (listes, couches, configs,
 * cartes LED). Le firmware et les délais d'activité ne sont pas comparés.
 * `Difference = { area, index, record, expected, actual }` (hex).
 */
export function compareProfiles(expected, actual) {
  const out = [];
  if (!bytesEqual(expected.layerList.raw, actual.layerList.raw)) {
    out.push({ area: 'layerList', index: null, record: null, expected: toHex(expected.layerList.raw), actual: toHex(actual.layerList.raw) });
  }
  if (!bytesEqual(expected.moduleConfigList.raw, actual.moduleConfigList.raw)) {
    out.push({
      area: 'moduleConfigList',
      index: null,
      record: null,
      expected: toHex(expected.moduleConfigList.raw),
      actual: toHex(actual.moduleConfigList.raw),
    });
  }
  for (const [area, key] of [
    ['layer', 'layers'],
    ['moduleConfig', 'moduleConfigs'],
    ['ledMap', 'ledMaps'],
  ]) {
    const idx = [...new Set([...expected[key].map((x) => x.index), ...actual[key].map((x) => x.index)])].sort((a, b) => a - b);
    for (const i of idx) {
      const e = expected[key].find((x) => x.index === i);
      const a = actual[key].find((x) => x.index === i);
      if (!e || !a) {
        out.push({ area, index: i, record: null, expected: e ? 'présent' : null, actual: a ? 'présent' : null });
        continue;
      }
      const diffs = [];
      if (!bytesEqual(serializeRecords(e.records), serializeRecords(a.records))) compareRecordSets(area, i, e.records, a.records, diffs);
      out.push(...diffs);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Plan d'écriture différentielle (§10.4)
// ---------------------------------------------------------------------------

export class PlanError extends Error {
  constructor(errors) {
    super(`plan d'écriture refusé : ${errors.join(' ; ')}`);
    this.name = 'PlanError';
    this.errors = errors;
  }
}

/**
 * Enregistrements modifiés entre deux jeux de même index, par index croissant.
 * Ajoute une erreur si les ensembles d'index diffèrent, ou si leur ordre
 * diffère : le clavier garde l'ordre de ses enregistrements (une écriture
 * remplace sur place), la relecture ne pourrait donc jamais égaler la cible.
 */
function changedRecords(what, before, after, errors) {
  const b = new Map(before.map((r) => [r.index, r]));
  const a = new Map(after.map((r) => [r.index, r]));
  const bKeys = [...b.keys()].sort((x, y) => x - y);
  const aKeys = [...a.keys()].sort((x, y) => x - y);
  if (bKeys.join() !== aKeys.join() || b.size !== before.length || a.size !== after.length) {
    errors.push(`${what} : ensemble d'enregistrements différent (ajout ou suppression non pris en charge)`);
    return [];
  }
  if (before.map((r) => r.index).join() !== after.map((r) => r.index).join()) {
    errors.push(`${what} : ordre des enregistrements différent de celui du clavier (réordonnancement non pris en charge)`);
    return [];
  }
  return aKeys.filter((k) => !bytesEqual(b.get(k).raw, a.get(k).raw)).map((k) => ({ before: b.get(k), after: a.get(k) }));
}

/**
 * Entrées de la liste des couches dont l'effet change. Seul l'octet d'effet
 * est inscriptible : mêmes entrées, dans le même ordre, avec le même index,
 * order_id, longueur et nom (ni ajout, ni suppression, ni renommage). Un
 * nouvel effet doit être défini (0..3) ; un effet lu indéfini mais inchangé
 * n'est pas écrit.
 */
function layerListChanges(dev, tgt, errors) {
  const before = dev.layerList.entries;
  const after = tgt.layerList.entries;
  if (before.length !== after.length) {
    errors.push(`liste des couches : ${after.length} entrée(s) au lieu de ${before.length} (ajout ou suppression de couche non pris en charge)`);
    return [];
  }
  if (new Set(before.map((e) => e.index)).size !== before.length) {
    errors.push('liste des couches lue : index en double, effet non inscriptible');
    return [];
  }
  const changes = [];
  before.forEach((b, i) => {
    const a = after[i];
    if (a.index !== b.index || a.orderId !== b.orderId || !bytesEqual(a.name, b.name)) {
      errors.push(`liste des couches, entrée ${i} (couche ${b.index}) : seul l'effet est inscriptible (index, order_id et nom inchangés)`);
      return;
    }
    if (a.effect === b.effect) return;
    for (const why of layerEffectProblems(a.effect)) errors.push(`couche ${a.index} : ${why}`);
    changes.push({ before: b, after: a });
  });
  return changes;
}

/** LED par commande WRITE LED MAP DATA : `[carte]` + 60 × 4 octets = 241 ≤ MAX_DATA. */
export const LED_PER_COMMAND = Math.floor((MAX_DATA - 1) / 4);

function pushCommand(commands, errors, cmd, index, changes, label) {
  if (changes.length === 0) return;
  const data = concatBytes(index, ...changes.map((c) => c.after.raw));
  if (data.length > MAX_DATA) {
    errors.push(
      `${label} : ${data.length} octets à écrire (maximum ${MAX_DATA} en un paquet) — flashez en plusieurs fois`,
    );
    return;
  }
  const list = changes.map((c) => `0x${hex2(c.after.index)}`).join(', ');
  commands.push({ type: 0x30, cmd, index, data, description: `${label} : ${changes.length} enregistrement(s) (${list})` });
}

/**
 * Plan d'écriture qui amène l'appareil (`deviceProfile`, lu sur le clavier) à
 * l'état `targetProfile`. Ordre (celui de NayaFlow) : WRITE LAYER LIST d'abord
 * si l'effet LED d'au moins une couche change (index 00, DATA = `00` + les
 * seules entrées modifiées, brutes, dans l'ordre de la liste), puis WRITE
 * LAYER DATA par couche croissante, puis
 * WRITE MODULE CONFIG DATA par config croissante, puis WRITE LED MAP DATA par
 * couche croissante. DATA = `[index]` + enregistrements modifiés, bruts, par
 * index croissant. Toute anomalie lève `PlanError` (jamais de plan partiel).
 *
 * Restrictions v1 (rien d'écrit ne repose sur une hypothèse) :
 * - touches 0x00-0x49 seulement, actions admises par `writableKeyActionProblems` ;
 * - configs de modules, d'après le type lu dans la liste des configs :
 *   réglages (`[i] 01 01 [v]` avant comme après) validés par
 *   `settingWriteProblems` (bornes de l'interface NayaFlow, MODE jamais écrit) ;
 *   gestes validés par `gestureWriteProblems` (emplacements modifiables dans
 *   NayaFlow, formes d'actions vues en capture) et `combinedPairProblems`
 *   (déplacement ou défilement seulement en valeur combinée complète, admise
 *   pour l'axe, dans le sens observé) ; les deux moitiés d'une valeur combinée
 *   partent toujours dans la même commande, même si l'une est inchangée ;
 * - cartes LED : une nouvelle valeur doit avoir une teinte 0..359 et une
 *   saturation 0..100 (contrôle de bornes, `ledValueProblems`) ; seules les
 *   LED modifiées sont écrites, par commandes de 60 LED au plus
 *   (`LED_PER_COMMAND`) : au-delà, plusieurs WRITE LED MAP DATA successives
 *   pour la même carte, dans l'ordre croissant des LED ;
 * - liste des couches : seul l'octet d'effet change (0..3, `layerEffectProblems`) ;
 *   index, order_id, longueur et nom identiques, ni ajout ni suppression de couche ;
 * - liste des configs de modules : jamais écrite ;
 * - mêmes index et même ordre d'enregistrements que sur l'appareil.
 */
export function diffToWritePlan(deviceProfile, targetProfile) {
  const errors = [];
  const dev = deviceProfile;
  const tgt = targetProfile;
  if (!dev.fw || dev.fw !== tgt.fw) errors.push(`firmware différent (appareil ${dev.fw}, cible ${tgt.fw})`);
  const listChanges = layerListChanges(dev, tgt, errors);
  if (!bytesEqual(dev.moduleConfigList.raw, tgt.moduleConfigList.raw)) {
    errors.push('liste des configs de modules différente : non inscriptible en v1');
  }
  for (const [what, key] of [
    ['couches', 'layers'],
    ['configs de modules', 'moduleConfigs'],
    ['cartes LED', 'ledMaps'],
  ]) {
    const a = dev[key].map((x) => x.index).join();
    const b = tgt[key].map((x) => x.index).join();
    if (a !== b) errors.push(`${what} : index différents (appareil ${a}, cible ${b})`);
  }
  if (errors.length) throw new PlanError(errors);

  const layerIndices = dev.layerIndices;
  const layerCmds = [];
  for (const { index } of byIndex(dev.layers)) {
    const changes = changedRecords(`couche ${index}`, dev.layer(index).records, tgt.layer(index).records, errors);
    for (const { before, after } of changes) {
      const where = `couche ${index}, enregistrement 0x${hex2(after.index)}`;
      if (after.kind !== 'key' || before.kind !== 'key') {
        errors.push(`${where} : hors des touches 0x00-0x49 (emplacements de modules et second jeu jamais écrits)`);
        continue;
      }
      const problems = writableKeyActionProblems(actionOf(after), { layer: index, layerIndices });
      for (const why of problems) errors.push(`${where} : ${why}`);
    }
    pushCommand(layerCmds, errors, CMD.REMAP.WRITE_LAYER_DATA, index, changes, `WRITE LAYER DATA couche ${index}`);
  }
  const configCmds = [];
  for (const { index } of byIndex(dev.moduleConfigs)) {
    const changes = changedRecords(`config ${index}`, dev.moduleConfig(index).records, tgt.moduleConfig(index).records, errors);
    // Le type vient de l'entrée de liste lue sur l'appareil, jamais de l'index.
    const typeByte = dev.moduleConfigList.entries.find((e) => e.index === index)?.b2;
    // Une valeur combinée part entière : l'autre moitié est écrite même inchangée.
    if (changes.length) {
      const changedSet = new Set(changes.map((c) => c.after.index));
      for (const slot of combinedPartnerSlots(typeByte, tgt.moduleConfig(index).records, changedSet)) {
        const before = dev.moduleConfig(index).records.find((r) => r.index === slot);
        const after = tgt.moduleConfig(index).records.find((r) => r.index === slot);
        if (before && after) changes.push({ before, after });
      }
      changes.sort((a, b) => a.after.index - b.after.index);
    }
    for (const { before, after } of changes) {
      if (isGestureSlot(typeByte, after.index)) {
        errors.push(...gestureWriteProblems({ configIndex: index, typeByte, index: after.index, action: after.raw.subarray(1) }));
        continue;
      }
      const where = `config ${index}, enregistrement 0x${hex2(after.index)}`;
      const place = settingWriteProblems({ configIndex: index, typeByte, index: after.index });
      if (place.length) {
        errors.push(...place);
        continue;
      }
      const shape = [...new Set([...settingRecordShapeProblems(before.raw), ...settingRecordShapeProblems(after.raw)])];
      if (shape.length) {
        errors.push(`${where} : seuls les réglages ([index] 01 01 [valeur]) sont inscriptibles ; ${shape.join(' ; ')}`);
        continue;
      }
      errors.push(...settingWriteProblems({ configIndex: index, typeByte, index: after.index, value: after.value }));
    }
    if (changes.length) {
      const changed = new Set(changes.map((c) => c.after.index));
      errors.push(...combinedPairProblems(typeByte, tgt.moduleConfig(index).records, changed).map((p) => `config ${index}, ${p}`));
      // (`changed` comprend les moitiés ajoutées ci-dessus.)
    }
    pushCommand(configCmds, errors, CMD.REMAP.WRITE_MODULE_CONFIG_DATA, index, changes, `WRITE MODULE CONFIG DATA config ${index}`);
  }
  // LED : `[H lo][H hi][S]` (teinte et saturation tronquées, luminosité non
  // transmise) ; seule une valeur dans les bornes (teinte 0..359, saturation
  // 0..100) est écrite. Le firmware n'écrit que les LED listées : une grosse
  // modification part en plusieurs commandes pour la même carte.
  const ledCmds = [];
  for (const { index } of byIndex(dev.ledMaps)) {
    const changes = changedRecords(`carte LED ${index}`, dev.ledMap(index).records, tgt.ledMap(index).records, errors);
    for (const { after } of changes) {
      for (const why of ledValueProblems(after.value)) {
        errors.push(`carte LED ${index}, LED 0x${hex2(after.index)} : couleur ${toHex(after.value)} non inscriptible (${why})`);
      }
    }
    const parts = Math.ceil(changes.length / LED_PER_COMMAND);
    for (let p = 0; p < parts; p++) {
      const label = `WRITE LED MAP DATA couche ${index}${parts > 1 ? ` (partie ${p + 1}/${parts})` : ''}`;
      pushCommand(ledCmds, errors, CMD.REMAP.WRITE_LED_MAP_DATA, index, changes.slice(p * LED_PER_COMMAND, (p + 1) * LED_PER_COMMAND), label);
    }
  }
  const listCmds = [];
  if (listChanges.length) {
    const what = listChanges.map((c) => `couche ${c.after.index} ${layerEffectName(c.before.effect)} → ${layerEffectName(c.after.effect)}`).join(', ');
    const data = concatBytes(0x00, ...listChanges.map((c) => c.after.raw));
    if (data.length > MAX_DATA) errors.push(`WRITE LAYER LIST : ${data.length} octets à écrire (maximum ${MAX_DATA})`);
    else listCmds.push({ type: 0x30, cmd: CMD.REMAP.WRITE_LAYER_LIST, index: 0, data, description: `WRITE LAYER LIST : effet LED, ${what}` });
  }
  if (errors.length) throw new PlanError(errors);
  return [...listCmds, ...layerCmds, ...configCmds, ...ledCmds];
}

// ---------------------------------------------------------------------------
// Sauvegarde JSON
// ---------------------------------------------------------------------------

export const BACKUP_FORMAT = 'naya-create-web-backup';
export const BACKUP_VERSION = 1;

export class BackupError extends Error {
  constructor(message) {
    super(`sauvegarde invalide : ${message}`);
    this.name = 'BackupError';
  }
}

function decodedView(profile) {
  const timeouts = profile.activityTimeouts;
  return {
    layers: profile.layers.map(({ index, records }) => ({
      index,
      records: records.map((r) =>
        r.kind === 'module-slot'
          ? { index: r.index, kind: r.kind, value: r.value }
          : { index: r.index, kind: r.kind, label: decodeAction(actionOf(r)).label },
      ),
    })),
    moduleConfigs: profile.moduleConfigs.map(({ index, records }) => ({
      index,
      records: records.map((r) =>
        r.kind === 'setting'
          ? { index: r.index, kind: r.kind, value: r.value }
          : { index: r.index, kind: r.kind, label: decodeAction(actionOf(r)).label },
      ),
    })),
    ledMaps: profile.ledMaps.map(({ index, records }) => ({
      index,
      records: records.map((r) => ({ index: r.index, value: toHex(r.value) })),
    })),
    // Hypothèse (H) : trois durées en millisecondes (u32 LE).
    activityTimeouts: timeouts && timeouts.length === 12 ? [0, 4, 8].map((o) => readU32le(timeouts, o)) : null,
  };
}

/**
 * Sauvegarde JSON d'un profil. `meta` : champs libres (`createdAt` remplace la
 * date courante). Seule la partie `raw` fait foi à la relecture.
 */
export function toBackup(profile, meta = {}) {
  const { createdAt = new Date().toISOString(), ...rest } = meta;
  const s = profile.streams();
  const items = (list) => list.map(({ index, stream }) => ({ index, hex: toHex(stream) }));
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt,
    meta: rest,
    device: { fw: profile.fw },
    raw: {
      layerList: toHex(s.layerList),
      layers: items(s.layers),
      moduleConfigList: toHex(s.moduleConfigList),
      moduleConfigs: items(s.moduleConfigs),
      ledMaps: items(s.ledMaps),
      activityTimeouts: s.activityTimeouts ? toHex(s.activityTimeouts) : null,
    },
    decoded: decodedView(profile),
  };
}

/**
 * Relit une sauvegarde (objet ou texte JSON). Seule la partie `raw` est lue ;
 * elle est revalidée avec les mêmes parseurs et contrôles de structure qu'une
 * lecture. Un profil importé ne s'écrit jamais tel quel : il sert de cible à
 * `diffToWritePlan(lectureAppareil, profilImporté)`.
 */
export function fromBackup(json) {
  let obj = json;
  if (typeof json === 'string') {
    try {
      obj = JSON.parse(json);
    } catch (e) {
      throw new BackupError(`JSON illisible (${e.message})`);
    }
  }
  if (!obj || typeof obj !== 'object') throw new BackupError('objet attendu');
  if (obj.format !== BACKUP_FORMAT) throw new BackupError(`format « ${obj.format} » inconnu`);
  if (obj.version !== BACKUP_VERSION) throw new BackupError(`version ${obj.version} non prise en charge`);
  const fw = obj.device?.fw;
  if (typeof fw !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(fw)) throw new BackupError('version de firmware absente ou invalide');
  const raw = obj.raw;
  if (!raw || typeof raw !== 'object') throw new BackupError('partie raw absente');
  const hex = (v, what) => {
    if (typeof v !== 'string') throw new BackupError(`${what} : texte hexadécimal attendu`);
    try {
      return fromHex(v);
    } catch {
      throw new BackupError(`${what} : hexadécimal invalide`);
    }
  };
  const items = (list, what) => {
    if (!Array.isArray(list)) throw new BackupError(`${what} : tableau attendu`);
    const seen = new Set();
    return list.map((it, i) => {
      if (!it || !Number.isInteger(it.index) || it.index < 0 || it.index > 255) throw new BackupError(`${what}[${i}] : index invalide`);
      if (seen.has(it.index)) throw new BackupError(`${what} : index ${it.index} en double`);
      seen.add(it.index);
      return { index: it.index, stream: hex(it.hex, `${what}[${i}]`) };
    });
  };
  let profile;
  try {
    profile = Profile.fromStreams({
      fw,
      layerList: hex(raw.layerList, 'layerList'),
      layers: items(raw.layers, 'layers'),
      moduleConfigList: hex(raw.moduleConfigList, 'moduleConfigList'),
      moduleConfigs: items(raw.moduleConfigs, 'moduleConfigs'),
      ledMaps: items(raw.ledMaps, 'ledMaps'),
      activityTimeouts: hex(raw.activityTimeouts, 'activityTimeouts'),
    });
  } catch (e) {
    if (e instanceof BackupError) throw e;
    throw new BackupError(e.message);
  }
  const problems = structuralProblems(profile);
  if (problems.length) throw new BackupError(problems.join(' ; '));
  return profile;
}
