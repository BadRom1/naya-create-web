#!/usr/bin/env node
/**
 * Generates `demo/demo-profile.json`, the profile of the UI demo mode: the
 * first complete read of the fixture `test/fixtures/lecture.json` (anonymised
 * frames from a real capture, firmware 0.3.41.0), in the `toBackup` backup
 * format. The date is fixed so the file is reproducible.
 *
 * Rerun (from any directory):
 *
 *   node /path/to/naya-create-web/tools/make-demo-profile.mjs
 */

import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { fromBackup, toBackup } from '../src/model/profile.js';
import { readEpisodes } from '../test/helpers/fixtures.js';

const OUT = new URL('../demo/demo-profile.json', import.meta.url);

const [first] = readEpisodes('lecture');
if (!first) throw new Error('no complete read in the fixture lecture.json');

const backup = toBackup(first.profile, {
  createdAt: '2026-11-25T00:00:00.000Z',
  // Kept as is: written verbatim into the committed demo/demo-profile.json.
  source: 'test/fixtures/lecture.json (première lecture complète)',
  demo: true,
});
// Sanity check: the backup must pass the same checks as an import.
fromBackup(JSON.parse(JSON.stringify(backup)));

await mkdir(new URL('./', OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(backup, null, 2)}\n`);
console.log(`written: ${fileURLToPath(OUT)}`);
