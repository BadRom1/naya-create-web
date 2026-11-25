#!/usr/bin/env node
/**
 * Génère `demo/demo-profile.json`, le profil du mode démo de l'interface :
 * la première lecture complète de la fixture `test/fixtures/lecture.json`
 * (trames anonymisées d'une capture réelle, firmware 0.3.41.0), mise au format
 * de sauvegarde `toBackup`. La date est fixe pour que le fichier soit
 * reproductible.
 *
 * Relancer (depuis n'importe quel dossier) :
 *
 *   node /chemin/vers/naya-create-web/tools/make-demo-profile.mjs
 */

import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { fromBackup, toBackup } from '../src/model/profile.js';
import { readEpisodes } from '../test/helpers/fixtures.js';

const OUT = new URL('../demo/demo-profile.json', import.meta.url);

const [first] = readEpisodes('lecture');
if (!first) throw new Error('aucune lecture complète dans la fixture lecture.json');

const backup = toBackup(first.profile, {
  createdAt: '2026-11-25T00:00:00.000Z',
  source: 'test/fixtures/lecture.json (première lecture complète)',
  demo: true,
});
// Contrôle : la sauvegarde se relit avec les mêmes contrôles qu'un import.
fromBackup(JSON.parse(JSON.stringify(backup)));

await mkdir(new URL('./', OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(backup, null, 2)}\n`);
console.log(`écrit : ${fileURLToPath(OUT)}`);
