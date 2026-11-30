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

const LAST_KEY = 0x49;

function keyText(profile, layer, index) {
  const rec = profile?.layer(layer)?.records.find((r) => r.index === index);
  if (!rec) return '(absente)';
  const p = plainActionLabel(decodeAction(actionOf(rec)));
  return p.hold ? `${p.main} / appui long ${p.hold}` : p.main || p.full;
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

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
      keys.push(`Couche ${d.index}, ${describePlace(d.record)} : ${keyText(reference, d.index, d.record)} → ${keyText(target, d.index, d.record)}`);
    } else if (d.area === 'layer') {
      count(`layer-${d.index}`, (n) => `Couche ${d.index} : ${plural(n, 'réglage avancé', 'réglages avancés')} (détail en mode debug)`);
    } else if (d.area === 'moduleConfig') {
      count(`module-${d.index}`, (n) => `Module ${moduleName(d.index)} : ${plural(n, 'réglage ou geste', 'réglages ou gestes')}`);
    } else if (d.area === 'ledMap') {
      count(`led-${d.index}`, (n) => `Couleurs, couche ${d.index} : ${plural(n, 'LED', 'LED')}`);
    } else if (d.area === 'layerList') {
      count('layerList', () => 'Effet lumineux des couches');
    } else {
      count(d.area, () => 'Liste des modules');
    }
  }
  return [...keys, ...[...groups.values()].map((g) => g.text(g.n))];
}
