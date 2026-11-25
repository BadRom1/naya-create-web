// Chargement des fixtures (trames du Left extraites des captures strace) et
// découpage en épisodes : lectures complètes du profil et écritures entre elles.
import { readFileSync } from 'node:fs';

import { fromHex } from '../../src/protocol/bytes.js';
import { CMD, TYPE, decodeFrame } from '../../src/protocol/frame.js';
import { fwToString, profileFromReadBlocks } from '../../src/model/profile.js';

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
