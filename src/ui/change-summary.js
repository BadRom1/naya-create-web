/**
 * @module ui/change-summary
 *
 * Liste lisible des modifications (mode normal du tiroir « Modifications ») :
 * une ligne par touche changée, puis une ligne par zone (module, carte LED,
 * effets des couches). Pur : calculé à partir de `compareProfiles(lecture, cible)`.
 * Aucun index, octet ni nom de commande.
 */

import { actionOf, decodeAction } from '../protocol/records.js';
import { describePlace } from './layout.js';
import { plainActionLabel } from './format.js';
import { t } from '../i18n/index.js';

const LAST_KEY = 0x49;

function keyText(profile, layer, index) {
  const rec = profile?.layer(layer)?.records.find((r) => r.index === index);
  if (!rec) return t('changes.missing');
  const p = plainActionLabel(decodeAction(actionOf(rec)));
  return p.hold ? t('changes.withHold', { main: p.main, hold: p.hold }) : p.main || p.full;
}

/**
 * `changeSummary(differences, { reference, target, moduleName })` → `string[]`.
 * `moduleName(index)` : nom du module d'une config (« Touch »…), facultatif.
 */
export function changeSummary(differences, { reference, target, moduleName = (i) => `config ${i}` } = {}) {
  const keys = [];
  const groups = new Map(); // clé → { text(n), n }
  const count = (key, text) => {
    if (!groups.has(key)) groups.set(key, { text, n: 0 });
    groups.get(key).n++;
  };
  for (const d of differences) {
    if (d.area === 'layer' && d.record !== null && d.record <= LAST_KEY) {
      keys.push(
        t('changes.key', {
          layer: d.index,
          place: describePlace(d.record),
          from: keyText(reference, d.index, d.record),
          to: keyText(target, d.index, d.record),
        }),
      );
    } else if (d.area === 'layer') {
      count(`layer-${d.index}`, (n) => t('changes.advanced', { layer: d.index, count: n }));
    } else if (d.area === 'moduleConfig') {
      count(`module-${d.index}`, (n) => t('changes.module', { name: moduleName(d.index), count: n }));
    } else if (d.area === 'ledMap') {
      count(`led-${d.index}`, (n) => t('changes.led', { layer: d.index, count: n }));
    } else if (d.area === 'layerList') {
      count('layerList', () => t('changes.layerList'));
    } else {
      count(d.area, () => t('changes.moduleList'));
    }
  }
  return [...keys, ...[...groups.values()].map((g) => g.text(g.n))];
}
