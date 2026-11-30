/**
 * @module ui/views
 *
 * Rendu des vues en lecture seule (appareil, tableaux de la keymap, modules,
 * LED, plan et rapports de flash). Fonctions pures côté état : elles reçoivent
 * ce qu'il faut afficher et renvoient des éléments DOM.
 *
 * `debug` (vrai par défaut) : rendu technique complet (index, octets, trames,
 * noms de commandes). Faux : mode normal, sans jargon.
 */

import { toHex } from '../protocol/bytes.js';
import { actionOf, decodeAction, SECOND_SET_FIRST } from '../protocol/records.js';
import { h } from './dom.js';
import { isGestureSlot, isSettingSlot } from '../model/module-settings.js';
import {
  CATEGORY_NAMES,
  actionCategory,
  activityTimeoutsMs,
  deviceHealth,
  formatListName,
  formatMs,
  hexIndex,
  ledGroups,
  moduleRecordName,
  moduleSlotName,
  moduleSlotValue,
  moduleTypeName,
  plainActionLabel,
} from './format.js';
import { describePlace } from './layout.js';

const hyp = (text = 'hypothèse') => h('span', { class: 'hyp' }, `(${text})`);

function list(items, cls) {
  return h('ul', { class: cls }, items.map((t) => h('li', {}, t)));
}

function table(headers, rows, caption) {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      caption ? h('caption', { class: 'hint' }, caption) : null,
      h('thead', {}, h('tr', {}, headers.map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, rows),
    ),
  );
}

// ---------------------------------------------------------------------------
// Appareil
// ---------------------------------------------------------------------------

export function deviceInfoView({ session, mode, disconnected }) {
  const info = session.usbInfo;
  const usb = info ? `${info.usbVendorId?.toString(16).padStart(4, '0')}:${info.usbProductId?.toString(16).padStart(4, '0')}` : '—';
  const problems = session.readProblems;
  const blockers = session.writeBlockers();
  const timeouts = activityTimeoutsMs(session.activityTimeouts);
  const s = session.stats;
  const readState = !session.profile
    ? h('span', { class: 'badge bad' }, 'aucune lecture')
    : problems.length
      ? h('span', {}, h('span', { class: 'badge bad' }, 'lecture impropre à l’écriture'), list(problems))
      : h('span', { class: 'badge ok' }, 'lecture propre');
  const writeState = blockers.length
    ? h('span', {}, h('span', { class: 'badge warn' }, 'lecture seule'), list(blockers))
    : h('span', { class: 'badge ok' }, 'écriture autorisée');
  return h(
    'div',
    {},
    disconnected ? h('p', { class: 'error' }, 'Clavier déconnecté : toutes les actions sont verrouillées.') : null,
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, 'Mode'),
      h('dd', {}, mode === 'demo' ? 'démonstration (faux clavier en mémoire)' : 'clavier réel (Web Serial)'),
      h('dt', {}, 'USB (VID:PID)'),
      h('dd', { class: 'mono' }, usb),
      h('dt', {}, 'Firmware'),
      h('dd', {}, session.fw ?? 'inconnu'),
      h('dt', {}, 'Lecture'),
      h('dd', {}, readState),
      h('dt', {}, 'Écriture'),
      h('dd', {}, writeState),
      h('dt', {}, 'Délais d’activité'),
      h(
        'dd',
        {},
        timeouts ? `${timeouts.map(formatMs).join(' / ')} ` : 'non lus ',
        timeouts ? hyp('trois durées en ms, sens supposé') : null,
      ),
      h('dt', {}, 'Transmission'),
      h(
        'dd',
        {},
        `${s.framesReceived} trame(s) reçue(s), ${s.bytesDiscarded} octet(s) jeté(s), ${s.invalidFrames} invalide(s), ` +
          `${s.unexpectedFrames} inattendue(s), ${s.keyscanEvents} KEYSCAN ignoré(s)`,
      ),
    ),
    mode === 'demo'
      ? h('p', { class: 'hint' }, 'Le faux clavier applique les écritures en mémoire ; rien n’est conservé après rechargement de la page.')
      : null,
  );
}

/**
 * Résumé compact de l'appareil pour la barre du haut : mode, firmware, et les
 * mêmes badges de lecture et d'écriture que `deviceInfoView` (sans les listes
 * de raisons, qui restent dans le détail « Appareil »).
 */
export function deviceSummaryView({ session, mode, disconnected }) {
  const readBadge = !session.profile
    ? h('span', { class: 'badge bad' }, 'aucune lecture')
    : session.readProblems.length
      ? h('span', { class: 'badge bad' }, 'lecture impropre à l’écriture')
      : h('span', { class: 'badge ok' }, 'lecture propre');
  const writeBadge = session.writeBlockers().length
    ? h('span', { class: 'badge warn' }, 'lecture seule')
    : h('span', { class: 'badge ok' }, 'écriture autorisée');
  return [
    disconnected ? h('span', { class: 'badge bad' }, 'déconnecté') : null,
    h('span', { class: 'device-fact' }, mode === 'demo' ? 'démo' : 'clavier réel'),
    h('span', { class: 'device-fact' }, `firmware ${session.fw ?? 'inconnu'}`),
    readBadge,
    writeBadge,
  ];
}

/**
 * Résumé du mode normal pour la barre du haut : « Create Left connecté » (ou
 * « Démo ») et un seul badge (« prêt », « lecture seule » ou « problème »).
 * Quand le badge n'est pas « prêt », les raisons s'affichent en clair à côté
 * (lisibles au clavier et au toucher) ; sinon, un texte réservé aux lecteurs d'écran.
 */
export function deviceBriefView({ session, mode, disconnected }) {
  const health = deviceHealth({ session, disconnected });
  const name = mode === 'demo' ? 'Démo' : disconnected ? 'Create Left déconnecté' : 'Create Left connecté';
  const why = health.reasons.length ? health.reasons.join(' ; ') : 'lecture propre, écriture autorisée';
  return [
    h('span', { class: 'device-label' }, name),
    h('span', { class: `badge ${health.tone}`, title: why }, health.label),
    health.tone === 'ok' ? h('span', { class: 'visually-hidden' }, ` (${why})`) : h('span', { class: 'device-reasons' }, why),
  ];
}

// ---------------------------------------------------------------------------
// Keymap : emplacements de modules, second jeu
// ---------------------------------------------------------------------------

export function keymapExtraView({ layerRecords, changed }) {
  const slots = layerRecords.filter((r) => r.kind === 'module-slot');
  const second = layerRecords.filter((r) => r.kind === 'second');
  const other = layerRecords.filter((r) => r.kind === 'other');
  const row = (r, cells) => h('tr', { class: changed.has(r.index) ? 'modified' : null }, cells);
  return h(
    'div',
    {},
    h('h3', {}, 'Emplacements de modules (0x4A-0x51) — lecture seule'),
    slots.length
      ? table(
          ['Index', 'Emplacement', 'Valeur', 'Octets'],
          slots.map((r) =>
            row(r, [
              h('td', { class: 'mono' }, hexIndex(r.index)),
              h('td', {}, moduleSlotName(r.index)),
              h('td', {}, moduleSlotValue(r.value)),
              h('td', { class: 'mono' }, toHex(r.raw)),
            ]),
          ),
          'Ordre des emplacements d’après PROTOCOL.md §9.2.',
        )
      : h('p', { class: 'hint' }, 'Aucun emplacement de module sur cette couche.'),
    second.length
      ? [
          h('h3', {}, `Second jeu (0x52-0x9B, double-tap / tap-hold) — lecture seule`),
          table(
            ['Index', 'Touche', 'Action', 'Octets'],
            second.map((r) =>
              row(r, [
                h('td', { class: 'mono' }, hexIndex(r.index)),
                h('td', { class: 'mono' }, hexIndex(r.index - SECOND_SET_FIRST)),
                h('td', {}, decodeAction(actionOf(r)).label),
                h('td', { class: 'mono' }, toHex(r.raw)),
              ]),
            ),
          ),
        ]
      : null,
    other.length
      ? [
          h('h3', {}, 'Autres enregistrements (au-delà de 0x9B)'),
          table(
            ['Index', 'Action', 'Octets'],
            other.map((r) =>
              row(r, [h('td', { class: 'mono' }, hexIndex(r.index)), h('td', {}, decodeAction(actionOf(r)).label), h('td', { class: 'mono' }, toHex(r.raw))]),
            ),
          ),
        ]
      : null,
  );
}

/** Détails d'un enregistrement de touche (sans l'éditeur). */
export function keyFactsView({ layer, record, refRecord, debug = true }) {
  const d = decodeAction(actionOf(record));
  const modifiedRef = refRecord && toHex(refRecord.raw) !== toHex(record.raw);
  if (!debug) {
    return h(
      'div',
      {},
      h('h3', {}, `Couche ${layer} · ${describePlace(record.index)}`),
      h(
        'dl',
        { class: 'facts' },
        h('dt', {}, 'Action'),
        h('dd', {}, plainActionLabel(d).full),
        modifiedRef ? [h('dt', {}, 'Lu sur le clavier'), h('dd', {}, plainActionLabel(decodeAction(actionOf(refRecord))).full)] : null,
      ),
    );
  }
  const cat = actionCategory(d);
  const modified = refRecord && toHex(refRecord.raw) !== toHex(record.raw);
  return h(
    'div',
    {},
    h('h3', {}, `Couche ${layer} · touche ${hexIndex(record.index)} (position_id ${record.index})`),
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, 'Action'),
      h('dd', {}, d.label),
      h('dt', {}, 'Catégorie'),
      h('dd', {}, CATEGORY_NAMES[cat] ?? cat),
      h('dt', {}, 'Octets'),
      h('dd', { class: 'mono' }, toHex(record.raw)),
      modified ? [h('dt', {}, 'Lu sur le clavier'), h('dd', { class: 'mono' }, `${toHex(refRecord.raw)} · ${decodeAction(actionOf(refRecord)).label}`)] : null,
    ),
  );
}

// ---------------------------------------------------------------------------
// Modules
// ---------------------------------------------------------------------------

export function modulesView({ profile, changed }) {
  const entries = profile.moduleConfigList.entries;
  return h(
    'div',
    {},
    h(
      'p',
      { class: 'hint' },
      'Tous les enregistrements des configs, tels que lus (ou modifiés). Le type (TOUCH, TRACK, TUNE) vient du 3e octet de l’entrée de liste. Genre : réglage pour les emplacements 0x00-0x04 (Touch, Track) ou 0x00-0x07 (Tune), geste au-delà.',
    ),
    profile.moduleConfigs.map(({ index, records }) => {
      const entry = entries.find((e) => e.index === index);
      const typeByte = entry?.b2;
      const set = changed.get(index) ?? new Set();
      return h(
        'section',
        { 'aria-label': `Config ${index}` },
        h('h4', {}, `Config ${index} — ${entry ? moduleTypeName(typeByte) : 'absente de la liste'}`),
        entry
          ? h(
              'p',
              { class: 'hint mono' },
              `Entrée de liste : ${toHex(entry.raw.subarray(0, 4))} · nom ${formatListName(entry.name)}`,
            )
          : null,
        table(
          ['Index', 'Nom (NayaCore)', 'Genre', 'Valeur / action', 'Octets'],
          records.map((r) =>
            h(
              'tr',
              { class: set.has(r.index) ? 'modified' : null },
              h('td', { class: 'mono' }, hexIndex(r.index)),
              h('td', {}, moduleRecordName(typeByte, r.index) ?? '—'),
              h('td', {}, isSettingSlot(typeByte, r.index) ? 'réglage' : isGestureSlot(typeByte, r.index) ? 'geste' : r.kind === 'setting' ? 'réglage' : 'liaison'),
              h('td', {}, r.kind === 'setting' ? String(r.value) : decodeAction(actionOf(r)).behaviour === 'empty' ? 'vide' : decodeAction(actionOf(r)).label),
              h('td', { class: 'mono' }, toHex(r.raw)),
            ),
          ),
        ),
      );
    }),
  );
}

// ---------------------------------------------------------------------------
// LED
// ---------------------------------------------------------------------------

export function ledView({ profile, changed }) {
  return h(
    'div',
    {},
    h(
      'p',
      { class: 'hint' },
      'Octets lus, regroupés par valeur : teinte en degrés (u16 little-endian), puis saturation (0-100). La luminosité n’est pas transmise : la pastille montre la couleur à pleine luminosité.',
    ),
    profile.ledMaps.map(({ index, records }) => {
      const set = changed.get(index) ?? new Set();
      return h(
        'section',
        { 'aria-label': `LED couche ${index}` },
        h('h3', {}, `Couche ${index} — ${records.length} LED`),
        table(
          ['Octets', 'Couleur (teinte)', 'Saturation', 'Nombre', 'LED'],
          ledGroups(records).map((g) =>
            h(
              'tr',
              { class: g.indices.some((i) => set.has(i)) ? 'modified' : null },
              h('td', { class: 'mono' }, g.value),
              h(
                'td',
                {},
                h('span', { class: 'swatch', style: { background: g.hex }, 'aria-hidden': 'true' }),
                `${g.hex} (${g.hue}°)`,
              ),
              h('td', {}, `${g.saturation} %`),
              h('td', {}, String(g.count)),
              h('td', { class: 'mono' }, g.ranges),
            ),
          ),
        ),
      );
    }),
  );
}

// ---------------------------------------------------------------------------
// Plan et rapports
// ---------------------------------------------------------------------------

export function differenceText(d) {
  const where = [d.area, d.index !== null ? `${d.index}` : null, d.record !== null ? `enregistrement ${hexIndex(d.record)}` : null]
    .filter(Boolean)
    .join(' ');
  return `${where} : attendu ${d.expected ?? '(absent)'} · relu ${d.actual ?? '(absent)'}`;
}

/**
 * `summary` : lignes lisibles (`changeSummary`), montrées en mode normal à la
 * place des commandes et de leurs trames.
 */
export function planView({ dirty, plan, frames, errors, summary = [], debug = true }) {
  if (!dirty) return h('p', { class: 'hint' }, 'Aucune modification par rapport à la lecture du clavier.');
  return h(
    'div',
    {},
    errors.length
      ? h('div', { class: 'error', role: 'alert' }, h('strong', {}, 'Plan d’écriture refusé :'), list(errors))
      : !debug
        ? list(summary, 'plan')
        : h(
          'ol',
          { class: 'plan' },
          plan.map((c, i) => h('li', {}, c.description, h('code', { class: 'frame' }, frames[i]))),
        ),
  );
}

export function simulationView(sim, debug = true) {
  const follow = sim.followUp ?? null;
  const total = sim.frames.length + (follow?.frame ? 1 : 0);
  if (!debug) {
    return h(
      'div',
      { class: 'report ok' },
      h('h3', {}, 'Simulation : rien n’a été envoyé'),
      h('p', { class: 'hint' }, 'L’écriture est prête. Décochez « Simulation » pour écrire sur le clavier.'),
    );
  }
  return h(
    'div',
    { class: 'report ok' },
    h('h3', {}, `Simulation : ${total} trame(s) d’écriture, rien n’a été envoyé`),
    h(
      'ol',
      { class: 'plan' },
      sim.frames.map((f) => h('li', {}, h('code', { class: 'frame' }, f))),
      follow ? h('li', {}, follow.description, follow.frame ? h('code', { class: 'frame' }, follow.frame) : null) : null,
    ),
    h('p', { class: 'hint' }, 'Entre les écritures et la dernière trame, le profil est entièrement relu (lectures seules).'),
  );
}

export function flashReportView(report, debug = true) {
  const ok = report.ok;
  const parts = [];
  if (ok) {
    parts.push(
      h(
        'p',
        {},
        !report.written.length
          ? 'Rien à écrire.'
          : debug
            ? `${report.written.length} écriture(s) accusée(s), relecture identique, délais d’activité réécrits à l’identique. La relecture devient la nouvelle référence.`
            : 'Modifications écrites sur le clavier et vérifiées par relecture.',
      ),
    );
  }
  if (report.written.length && debug) {
    parts.push(
      h('h4', {}, 'Écritures'),
      h(
        'ol',
        { class: 'plan' },
        report.written.map((w) =>
          h('li', {}, w.description, h('code', { class: 'frame' }, `H>K ${w.frame}`), h('code', { class: 'frame' }, `K>H ${w.ack ?? '(pas d’accusé)'}`)),
        ),
      ),
    );
  }
  if (report.failure) {
    parts.push(
      h(
        'p',
        { class: 'error' },
        debug
          ? `Échec à la commande ${report.failure.command + 1} (${report.failure.description}) : ${report.failure.reason}. Arrêt immédiat ; écriture verrouillée jusqu’à reconnexion.`
          : `Échec de l’écriture (étape ${report.failure.command + 1}) : ${report.failure.reason}. Arrêt immédiat ; écriture verrouillée jusqu’à reconnexion.`,
      ),
    );
  }
  if (report.readback) {
    parts.push(h('h4', {}, 'Relecture après échec'));
    if (report.readback.error) parts.push(h('p', { class: 'error' }, `Relecture impossible : ${report.readback.error}`));
    else if (!report.readback.differences.length) {
      parts.push(
        h(
          'p',
          {},
          debug
            ? 'La relecture correspond au profil visé (l’écriture a été appliquée malgré l’accusé inattendu).'
            : 'La relecture correspond au profil visé : l’écriture a été appliquée malgré la réponse inattendue du clavier.',
        ),
      );
    }
    else parts.push(h('p', {}, 'Écarts entre le profil visé et la relecture :'), debug ? list(report.readback.differences.map(differenceText), 'mono') : h('p', { class: 'hint' }, `${report.readback.differences.length} écart(s), détail en mode debug.`));
  }
  if (report.verification) {
    const v = report.verification;
    parts.push(h('h4', {}, 'Vérification'));
    if (v.error) {
      parts.push(
        h(
          'p',
          { class: 'error' },
          debug
            ? `Relecture après écriture impossible : ${v.error}. Les écritures ont été accusées, mais l’état du clavier est inconnu. Écriture verrouillée : déconnectez, éteignez puis rallumez le Left, et reconnectez-le pour relire son profil.`
            : `Relecture après écriture impossible : ${v.error}. Le clavier a confirmé les écritures, mais son état est inconnu. Écriture verrouillée : déconnectez, éteignez puis rallumez le Left, et reconnectez-le pour relire son profil.`,
        ),
      );
    } else if (v.identical && !v.problems.length) parts.push(h('p', {}, 'Relecture identique au profil visé.'));
    else {
      if (v.differences?.length) {
        parts.push(
          h('p', { class: 'error' }, 'La relecture ne correspond pas au profil visé :'),
          debug ? list(v.differences.map(differenceText), 'mono') : h('p', { class: 'hint' }, `${v.differences.length} écart(s), détail en mode debug.`),
        );
      }
      if (v.problems.length) parts.push(h('p', { class: 'error' }, 'Relecture impropre :'), list(v.problems));
    }
  }
  if (report.activityTimeouts && (debug || !report.activityTimeouts.unchanged)) {
    const a = report.activityTimeouts;
    parts.push(
      h(
        'p',
        { class: a.unchanged ? 'hint' : 'error' },
        a.error
          ? `${debug ? 'SET/GET ACTIVITY TIMEOUTS' : 'Délais de mise en veille'} : ${a.error}`
          : debug
            ? `Délais d’activité relus : ${a.readBack} (${a.unchanged ? 'inchangés' : 'DIFFÉRENTS'})`
            : 'Délais de mise en veille relus : différents de ceux lus au départ.',
      ),
    );
  }
  return h(
    'div',
    { class: `report ${ok ? 'ok' : 'bad'}` },
    h('h3', {}, ok ? 'Écriture réussie' : 'Écriture interrompue'),
    parts,
  );
}

