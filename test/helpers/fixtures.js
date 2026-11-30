// Chargement des fixtures (trames du Left extraites des captures strace) et
// découpage en épisodes : lectures complètes du profil et écritures entre elles.
import { readFileSync } from 'node:fs';

import { fromHex } from '../../src/protocol/bytes.js';
import { CMD, TYPE, decodeFrame } from '../../src/protocol/frame.js';
import { joinPackets } from '../../src/protocol/records.js';
import { Profile, fwToString, profileFromReadBlocks } from '../../src/model/profile.js';

const R = CMD.REMAP;
export const READ_CMDS = new Set([
  R.READ_LAYER_LIST,
  R.READ_LAYER_DATA,
  R.READ_MODULE_CONFIG_LIST,
  R.READ_MODULE_CONFIG_DATA,
  R.READ_LED_MAP_DATA,
]);
export const WRITE_CMDS = new Set([R.WRITE_LAYER_DATA, R.WRITE_MODULE_CONFIG_DATA, R.WRITE_LED_MAP_DATA]);

const cache = new Map();

/** Trames d'une fixture : `[{ dir, hex, raw, frame }]`. */
export function loadFixture(name) {
  if (!cache.has(name)) {
    const json = JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
    cache.set(
      name,
      json.frames.map(({ dir, hex }) => {
        const raw = fromHex(hex);
        return { dir, hex, raw, frame: decodeFrame(raw) };
      }),
    );
  }
  return cache.get(name);
}

/**
 * Découpe une fixture en épisodes, dans l'ordre :
 * - `{ kind: 'read', profile, blocks, start }` : une lecture complète (§8),
 *   de READ LAYER LIST au dernier READ LED MAP DATA, avec les délais d'activité
 *   de la réponse GET ACTIVITY TIMEOUTS qui suit ;
 * - `{ kind: 'write', frames }` : les trames H>K d'écriture REMAP entre deux lectures.
 */
export function episodes(name) {
  const frames = loadFixture(name);
  const out = [];
  let fw = null;
  let read = null;
  let block = null;
  let writes = null;
  const closeRead = () => {
    if (read) {
      read.profile = profileFromReadBlocks({ fw, blocks: read.blocks, activityTimeouts: read.activityTimeouts });
      out.push(read);
      read = null;
    }
  };
  frames.forEach(({ dir, frame: f }, i) => {
    if (f.type === TYPE.SYSTEM) {
      if (dir === 'K>H' && f.cmd === CMD.SYSTEM.GET_FW_VERSION) fw = fwToString(f.data);
      if (dir === 'K>H' && f.cmd === CMD.SYSTEM.GET_ACTIVITY_TIMEOUTS && read && !read.activityTimeouts) {
        read.activityTimeouts = f.data.slice();
      }
      return;
    }
    if (f.type !== TYPE.REMAP) return;
    if (dir === 'H>K' && WRITE_CMDS.has(f.cmd)) {
      closeRead();
      if (!writes) {
        writes = { kind: 'write', frames: [] };
        out.push(writes);
      }
      writes.frames.push({ hex: frames[i].hex, frame: f });
      return;
    }
    if (dir === 'H>K' && READ_CMDS.has(f.cmd)) {
      if (f.cmd === R.READ_LAYER_LIST) {
        closeRead();
        writes = null;
        read = { kind: 'read', blocks: [], activityTimeouts: null, start: i };
      }
      if (f.status === 0x00) {
        block = { cmd: f.cmd, index: f.data[0], packets: [] };
        read.blocks.push(block);
      }
      return;
    }
    if (dir === 'K>H' && READ_CMDS.has(f.cmd) && block && block.cmd === f.cmd) {
      block.packets.push({ id: f.id, status: f.status, data: f.data });
    }
  });
  closeRead();
  return out;
}

/** Lectures seules d'une fixture. */
export function readEpisodes(name) {
  return episodes(name).filter((e) => e.kind === 'read');
}

/** Statistiques « propres » pour checkCleanRead à partir d'un épisode de fixture. */
export function cleanStats(ep) {
  return { bytesDiscarded: 0, invalidFrames: 0, unexpectedFrames: 0, blocks: ep.blocks };
}

/**
 * Épisodes d'une fixture de configs de modules (`modules`, `gestes`… : trames
 * des configs de modules seulement ; `couleurs` : plus les cartes LED) :
 * - `{ kind: 'read', listStream, configs: [{ index, stream }], ledMaps: [{ index, stream }] }` :
 *   READ MODULE CONFIG LIST puis les READ MODULE CONFIG DATA et READ LED MAP
 *   DATA qui suivent (`ledMaps` vide sans cartes LED). Chaque bloc réunit les
 *   paquets K>H de la requête jusqu'au paquet d'ID 00 (ID annoncés N-1 … 0),
 *   réassemblés par `joinPackets` ; les requêtes de suite (STATUS 01) ne
 *   commencent pas de bloc ;
 * - `{ kind: 'write', frames: [{ hex, frame, ack }] }` : WRITE MODULE CONFIG
 *   DATA et WRITE LED MAP DATA consécutives (un flash), chacune avec son
 *   accusé (hex).
 */
export function moduleEpisodes(name = 'modules') {
  const frames = loadFixture(name);
  const out = [];
  let read = null;
  let block = null;
  let write = null;
  let lastWrite = null;
  for (const { dir, hex, frame: f } of frames) {
    if (f.type !== TYPE.REMAP) throw new Error(`fixture ${name} : TYPE 0x${f.type.toString(16)} inattendu`);
    if (dir === 'H>K' && f.cmd === R.READ_MODULE_CONFIG_LIST) {
      write = null;
      read = { kind: 'read', blocks: [] };
      out.push(read);
    }
    if (dir === 'H>K' && (f.cmd === R.READ_MODULE_CONFIG_LIST || f.cmd === R.READ_MODULE_CONFIG_DATA || f.cmd === R.READ_LED_MAP_DATA)) {
      if (!read) throw new Error(`fixture ${name} : lecture hors épisode ${hex}`);
      if (f.status === 0x00) {
        block = { cmd: f.cmd, index: f.data[0], packets: [], done: false };
        read.blocks.push(block);
      }
      continue;
    }
    if (dir === 'K>H' && block && f.cmd === block.cmd && !block.done) {
      block.packets.push({ id: f.id, status: f.status, data: f.data });
      if (f.id === 0) block.done = true;
      continue;
    }
    if (dir === 'H>K' && (f.cmd === R.WRITE_MODULE_CONFIG_DATA || f.cmd === R.WRITE_LED_MAP_DATA)) {
      read = null;
      block = null;
      if (!write) {
        write = { kind: 'write', frames: [] };
        out.push(write);
      }
      lastWrite = { hex, frame: f, ack: null };
      write.frames.push(lastWrite);
      continue;
    }
    if (dir === 'K>H' && lastWrite && f.cmd === lastWrite.frame.cmd && !lastWrite.ack) {
      lastWrite.ack = hex;
      continue;
    }
    throw new Error(`fixture ${name} : trame inattendue ${dir} ${hex}`);
  }
  return out.map((ep) => {
    if (ep.kind !== 'read') return ep;
    const [list, ...rest] = ep.blocks;
    if (list.cmd !== R.READ_MODULE_CONFIG_LIST) throw new Error(`fixture ${name} : lecture sans liste en tête`);
    const configs = rest.filter((b) => b.cmd === R.READ_MODULE_CONFIG_DATA);
    const ledMaps = rest.filter((b) => b.cmd === R.READ_LED_MAP_DATA);
    const join = (b) => {
      const j = joinPackets(b.packets, b.index);
      if (j.problems.length) throw new Error(`fixture ${name} : ${j.problems.join(' ; ')}`);
      return j.stream;
    };
    return {
      kind: 'read',
      listStream: join(list),
      configs: configs.map((b) => ({ index: b.index, stream: join(b) })),
      ledMaps: ledMaps.map((b) => ({ index: b.index, stream: join(b) })),
    };
  });
}

/**
 * Profil `base` dont la liste et les configs de modules (et les cartes LED si
 * la lecture en porte) sont remplacées par celles d'une lecture de `moduleEpisodes()`.
 */
export function withModuleRead(base, read) {
  const leds = read.ledMaps?.length ? { ledMaps: read.ledMaps } : {};
  return Profile.fromStreams({ ...base.streams(), moduleConfigList: read.listStream, moduleConfigs: read.configs, ...leds });
}

/**
 * Épisodes d'une fixture de la liste des couches (`effets` : READ LAYER LIST
 * et WRITE LAYER LIST seulement), dans l'ordre :
 * - `{ kind: 'read', listStream }` : flux de la liste (octet `00` retiré) ;
 * - `{ kind: 'write', hex, frame, ack }` : une écriture et son accusé (hex).
 */
export function layerListEpisodes(name = 'effets') {
  const frames = loadFixture(name);
  const out = [];
  let pending = null; // requête H>K en attente de sa réponse
  for (const { dir, hex, frame: f } of frames) {
    if (f.type !== TYPE.REMAP || (f.cmd !== R.READ_LAYER_LIST && f.cmd !== R.WRITE_LAYER_LIST)) {
      throw new Error(`fixture ${name} : trame inattendue ${dir} ${hex}`);
    }
    if (dir === 'H>K') {
      if (pending) throw new Error(`fixture ${name} : requête sans réponse ${pending.hex}`);
      pending = { hex, frame: f };
      continue;
    }
    if (!pending || pending.frame.cmd !== f.cmd) throw new Error(`fixture ${name} : réponse inattendue ${hex}`);
    if (f.cmd === R.READ_LAYER_LIST) {
      const j = joinPackets([{ id: f.id, status: f.status, data: f.data }], 0);
      if (j.problems.length) throw new Error(`fixture ${name} : ${j.problems.join(' ; ')}`);
      out.push({ kind: 'read', listStream: j.stream });
    } else {
      out.push({ kind: 'write', hex: pending.hex, frame: pending.frame, ack: hex });
    }
    pending = null;
  }
  if (pending) throw new Error(`fixture ${name} : requête finale sans réponse ${pending.hex}`);
  return out;
}

/** Profil `base` dont la liste des couches est remplacée par `listStream`. */
export function withLayerList(base, listStream) {
  return Profile.fromStreams({ ...base.streams(), layerList: listStream });
}
