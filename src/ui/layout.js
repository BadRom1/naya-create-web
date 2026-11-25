/**
 * @module ui/layout
 *
 * Disposition des 74 touches (index 0x00-0x49 = `position_id`) en rangées,
 * moitié gauche puis moitié droite. **Hypothèse** : cette table est déduite
 * des libellés de la couche 0 d'un clavier réel (Esc ` 1 2 3 4 5 … ;
 * Tab Tab Q W E R T | Y U I O P [ ] ; …). L'ordre gauche/droite et
 * l'appartenance aux rangées sont plausibles mais non mesurés ; aucune
 * géométrie (décalage, colonnes) n'est supposée au-delà de cette table.
 *
 * API publique (pure, sans DOM) :
 * - `KEY_ROWS` : `[{ row, name, left: number[], right: number[] }]`, rangées 1 à 5.
 * - `SIDE_NAMES` : `{ left: 'gauche', right: 'droite' }`.
 * - `keyPosition(index) → { row, side } | null`.
 * - `describePosition(index) → string` : « rangée 2, droite » (ou « hors grille »).
 */

const span = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);

export const KEY_ROWS = Object.freeze(
  [
    { row: 1, name: 'rangée 1', left: span(0x00, 0x07), right: span(0x08, 0x0f) },
    { row: 2, name: 'rangée 2', left: span(0x10, 0x16), right: span(0x17, 0x1d) },
    { row: 3, name: 'rangée 3', left: span(0x1e, 0x25), right: span(0x26, 0x2d) },
    { row: 4, name: 'rangée 4', left: span(0x2e, 0x35), right: span(0x36, 0x3d) },
    { row: 5, name: 'rangée 5 (pouces)', left: span(0x3e, 0x43), right: span(0x44, 0x49) },
  ].map((r) => Object.freeze({ ...r, left: Object.freeze(r.left), right: Object.freeze(r.right) })),
);

export const SIDE_NAMES = Object.freeze({ left: 'gauche', right: 'droite' });

const POSITIONS = new Map();
for (const { row, left, right } of KEY_ROWS) {
  for (const i of left) POSITIONS.set(i, Object.freeze({ row, side: 'left' }));
  for (const i of right) POSITIONS.set(i, Object.freeze({ row, side: 'right' }));
}

/** Rangée (1-5) et moitié d'un index de touche, ou `null` hors grille. */
export function keyPosition(index) {
  return POSITIONS.get(index) ?? null;
}

/** « rangée 2, droite » ; « hors grille » si l'index n'est pas dans la table. */
export function describePosition(index) {
  const p = keyPosition(index);
  return p ? `rangée ${p.row}, ${SIDE_NAMES[p.side]}` : 'hors grille';
}
