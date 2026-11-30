// Rendu en anglais des libellés, messages et vues de format, keycodes, layout,
// change-summary et views : aucun texte français ne doit rester.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { actionOf, decodeAction, encodeHoldTap, encodeKey, encodeMo, encodeNone, encodeTrans } from '../src/protocol/records.js';
import { compareProfiles, setKey } from '../src/model/profile.js';
import {
  CATEGORY_NAMES,
  deviceHealth,
  formatListName,
  formatLogEntry,
  moduleSlotName,
  moduleSlotValue,
  plainActionLabel,
  shortActionLabel,
} from '../src/ui/format.js';
import { changeSummary } from '../src/ui/change-summary.js';
import { applyLedColor } from '../src/ui/led-editor-model.js';
import { findMessage } from '../src/ui/keycodes.js';
import { SIDE_NAMES, describePlace, describePosition } from '../src/ui/layout.js';
import {
  deviceBriefView,
  deviceInfoView,
  deviceSummaryView,
  differenceText,
  flashReportView,
  keyFactsView,
  ledView,
  planView,
  simulationView,
} from '../src/ui/views.js';
import { msg, setLocale } from '../src/i18n/index.js';
import { installFakeDom } from './helpers/fake-dom.js';
import { readEpisodes } from './helpers/fixtures.js';

installFakeDom();

// Lettres accentuées, guillemets français et mots français courants de l'interface.
const FRENCH = /[àâçéèêëîïôûùüÿœÀÂÇÉÈÊËÎÏÔÛÙÜŸŒ«»]|\b(Couche|couche|Touche|touche|Souris|souris|aucune?|Aucune?|lecture|Lecture|écriture|Maj|Pavé|moitié|rangée|pouce)\b/;
const noFrench = (text, what) => assert.doesNotMatch(String(text), FRENCH, `${what} : ${text}`);
const textOf = (nodes) => [nodes].flat(Infinity).filter(Boolean).map((n) => n.textContent).join(' | ');
const attrsOf = (nodes) =>
  [nodes]
    .flat(Infinity)
    .filter(Boolean)
    .flatMap((n) => [n, ...n.walk()])
    .flatMap((n) => ['title', 'aria-label'].map((a) => n.getAttribute?.(a)).filter(Boolean))
    .join(' | ');

const original = readEpisodes('lecture')[0].profile;

const SAMPLE_ACTIONS = [
  encodeKey({ usage: 0x28 }), // Entrée
  encodeKey({ usage: 0x2c }), // Espace
  encodeKey({ usage: 0x4a }), // Début
  encodeKey({ usage: 0x4c }), // Suppr
  encodeKey({ usage: 0x39 }), // Verr. Maj
  encodeKey({ usage: 0x46 }), // Impr. écran
  encodeKey({ usage: 0x5f }), // Pavé 7
  encodeKey({ usage: 0x58 }), // Pavé Entrée
  encodeKey({ usage: 0x87 }), // International 1
  encodeKey({ usage: 0x82 }), // Verr. Maj (à bascule)
  encodeKey({ usage: 0x0e, mods: 0x0b }), // Ctrl+Maj+Win+K
  encodeKey({ usage: 0xe5 }),
  encodeKey({ usage: 0xe4 }),
  encodeKey({ usage: 0xe7 }),
  encodeKey({ usage: 0xb4, page: 0x0c }),
  encodeKey({ usage: 0xe9, page: 0x0c }),
  [0x01, 4, 0x04, 0, 0x07, 0x20], // Maj d.+A
  [0x01, 4, 0, 0, 0, 0], // touche inconnue
  encodeMo(2),
  encodeTrans(),
  encodeNone(),
  encodeHoldTap({ layer: 1, tap: { usage: 0x28 } }),
  [0x0f, 8, 3, 0, 0, 0, 1, 0, 0, 0], // clic gauche
  [0x0f, 8, 8, 0, 0, 0, 1, 0, 0, 0], // zoom
  [0x0f, 8, 4, 0, 0, 0, 1, 0, 0, 0], // molette
  [0x00, 8, 3, 0, 0, 0, 2, 0, 0, 0], // Bluetooth 2
  [0x08, 4, 2, 0, 0, 0], // vers Bluetooth
  [0x08, 4, 1, 0, 0, 0], // vers USB
  [0x09, 8, 0x0d, 0, 0, 0, 0, 0, 0, 0], // effet Solid
  [0x09, 8, 0x0f, 0, 0, 0, 0x64, 0x64, 0, 0], // couleur rouge
  [0x09, 8, 0x07, 0, 0, 0, 0, 0, 0, 0], // LED plus fortes
  [0x42, 0], // action inconnue
];

test('anglais : libellés courts et simples des actions', () => {
  setLocale('en');
  try {
    for (const a of SAMPLE_ACTIONS) {
      const d = decodeAction(a);
      const s = shortActionLabel(d);
      const p = plainActionLabel(d);
      noFrench(s.sub, 'shortActionLabel.sub');
      // `main` du court reprend parfois `decoded.label` (protocole) : seul le libellé de touche est vérifié.
      if (d.type === 0x01) noFrench(s.main, 'shortActionLabel.main');
      noFrench(`${p.main} ${p.hold ?? ''} ${p.full}`, 'plainActionLabel');
    }
    const key = (usage, page) => plainActionLabel(decodeAction(encodeKey({ usage, page }))).main;
    assert.equal(key(0x28), 'Enter');
    assert.equal(key(0xe1), 'Shift');
    assert.equal(key(0xe4), 'R Ctrl');
    assert.equal(key(0x39), 'Caps Lock');
    assert.equal(key(0x5f), 'Num 7');
    assert.equal(key(0x4b), 'Page Up');
    assert.equal(key(0x46), 'Print Screen');
    assert.equal(shortActionLabel(decodeAction(encodeKey({ usage: 0x4c }))).main, 'Del');
    assert.deepEqual(plainActionLabel(decodeAction(encodeMo(2))), { main: 'Layer 2', hold: null, full: 'Layer 2 while the key is held' });
    for (const k of Object.keys(CATEGORY_NAMES)) noFrench(CATEGORY_NAMES[k], 'CATEGORY_NAMES');
    assert.equal(CATEGORY_NAMES.layer, 'layer');
    // Les fixtures : toutes les touches lues.
    for (const l of original.layers) {
      for (const r of l.records.filter((x) => x.kind === 'key')) {
        const p = plainActionLabel(decodeAction(actionOf(r)));
        noFrench(`${p.main} ${p.full}`, 'plainActionLabel (fixture)');
      }
    }
  } finally {
    setLocale('fr');
  }
});

test('anglais : « Trouver une touche », places, modules, journal', () => {
  setLocale('en');
  try {
    const msgs = [
      findMessage({ code: 'KeyA', usage: 0x04, positions: [0x20] }),
      findMessage({ code: 'KeyA', usage: 0x04, positions: [0x20] }, { plain: true }),
      findMessage({ code: 'Foo', usage: null, positions: [] }),
      findMessage({ code: 'Foo', usage: null, positions: [] }, { plain: true }),
      findMessage({ code: 'ShiftLeft', usage: 0xe1, positions: [] }, { plain: true }),
      findMessage({ code: 'CapsLock', usage: 0x39, positions: [0x1e, 0x25] }, { plain: true }),
      findMessage({ code: 'Enter', usage: 0x28, positions: [0x07, 0x26] }),
    ];
    for (const m of msgs) noFrench(m, 'findMessage');
    assert.equal(findMessage({ code: 'KeyA', usage: 0x04, positions: [0x20] }, { plain: true }), 'A → position left half, row 3, column 3 from the edge');
    assert.equal(describePosition(0x25), 'left thumb, outer');
    assert.equal(describePosition(0x99), 'off grid');
    noFrench(describePlace(0x44), 'describePlace');
    assert.deepEqual([SIDE_NAMES.left, SIDE_NAMES.right], ['left', 'right']);
    for (const i of [0x4a, 0x50]) noFrench(moduleSlotName(i), 'moduleSlotName');
    for (const v of [0, 1, 0x78]) noFrench(moduleSlotValue(v), 'moduleSlotValue');
    noFrench(formatListName(new Uint8Array()), 'formatListName');
    const t0 = new Date(2026, 0, 1, 1, 2, 3, 4).getTime();
    assert.equal(formatLogEntry({ kind: 'event', level: 'info', message: msg('format.health.ready'), time: t0 }), '01:02:03.004  [info] ready');
  } finally {
    setLocale('fr');
  }
});

test('anglais : liste des modifications et état de l’appareil', () => {
  setLocale('en');
  try {
    let t = setKey(original, 0, 0x05, encodeNone());
    t = setKey(t, 1, 0x44, encodeMo(2));
    t = applyLedColor(original, t, 0, [0, 1, 2], '#00ff00');
    const lines = changeSummary(compareProfiles(original, t), { reference: original, target: t, moduleName: () => 'Touch' });
    assert.equal(lines.length, 3);
    assert.equal(lines[2], 'Colors, layer 0: 3 LEDs');
    // Lignes groupées : pluriels anglais.
    const diffs = [0, 1].map((i) => ({ area: 'moduleConfig', index: 2, record: i }));
    assert.deepEqual(changeSummary(diffs, { moduleName: () => 'Touch' }), ['Module Touch: 2 settings or gestures']);
    for (const l of lines) noFrench(l, 'changeSummary');
    assert.equal(lines[0], 'Layer 0, left half, row 1, column 6 from the edge: 4 → No action');

    const session = (problems, blockers, profile = {}) => ({ profile, readProblems: problems, writeBlockers: () => blockers });
    const healths = [
      deviceHealth({ session: session([], []) }),
      deviceHealth({ session: session([], [msg('format.health.notRead')]) }),
      deviceHealth({ session: session([], [], null) }),
      deviceHealth({ session: session([], []), disconnected: true }),
    ];
    for (const hl of healths) noFrench(`${hl.label} ${hl.reasons.join(' ')}`, 'deviceHealth');
    assert.deepEqual(healths[0], { tone: 'ok', label: 'ready', reasons: [] });
    assert.deepEqual(healths[1].reasons, ['profile not read']);
  } finally {
    setLocale('fr');
  }
});

test('anglais : vues de l’appareil, du plan, de la simulation, du flash, des LED et d’une touche', () => {
  setLocale('en');
  try {
    const stats = { framesReceived: 3, bytesDiscarded: 0, invalidFrames: 0, unexpectedFrames: 0, keyscanEvents: 1 };
    const session = (over = {}) => ({
      usbInfo: { usbVendorId: 0x1234, usbProductId: 0x5678 },
      profile: original,
      readProblems: [],
      writeBlockers: () => [],
      activityTimeouts: null,
      stats,
      fw: null,
      ...over,
    });
    const views = [
      deviceInfoView({ session: session(), mode: 'demo', disconnected: true }),
      deviceInfoView({ session: session({ profile: null, writeBlockers: () => [msg('format.health.notRead')] }), mode: 'real' }),
      deviceSummaryView({ session: session(), mode: 'demo', disconnected: true }),
      deviceSummaryView({ session: session({ profile: null }), mode: 'real' }),
      deviceBriefView({ session: session(), mode: 'real' }),
      deviceBriefView({ session: session(), mode: 'demo', disconnected: true }),
      planView({ dirty: false, plan: [], frames: [], errors: [] }),
      planView({ dirty: true, plan: [], frames: [], errors: ['x'] }),
      simulationView({ frames: ['aa'], followUp: null }, false),
      simulationView({ frames: ['aa', 'bb'], followUp: null }, true),
      flashReportView({ ok: true, written: [] }, false),
      flashReportView({ ok: true, written: [{ description: 'WRITE LAYER', frame: 'aa', ack: null }] }, true),
      flashReportView(
        {
          ok: false,
          written: [],
          failure: { command: 0, description: 'WRITE LAYER', reason: 'timeout' },
          readback: { differences: [{ area: 'layer', index: 0, record: 5, expected: 'a', actual: null }] },
          verification: { error: 'timeout', identical: false, problems: [], differences: [] },
          activityTimeouts: { unchanged: false, readBack: '1 / 2 / 3' },
        },
        false,
      ),
      flashReportView(
        {
          ok: false,
          written: [],
          readback: { differences: [] },
          verification: { identical: false, problems: [msg('format.health.notRead')], differences: [{ area: 'ledMap', index: 0, record: null, expected: null, actual: 'b' }] },
          activityTimeouts: { unchanged: true, readBack: '1 / 2 / 3' },
        },
        true,
      ),
      ledView({ profile: original, changed: new Map() }),
      keyFactsView({ layer: 0, record: original.layers[0].records[5], refRecord: null, debug: false }),
    ];
    for (const v of views) {
      noFrench(textOf(v), 'view text');
      noFrench(attrsOf(v), 'view attributes');
    }
    noFrench(differenceText({ area: 'layer', index: 0, record: 5, expected: null, actual: 'a' }), 'differenceText');
    assert.match(textOf(views[4]), /Create Left connected/);
  } finally {
    setLocale('fr');
  }
});
