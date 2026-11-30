/**
 * @module ui/app
 *
 * Contrôleur de la page : connexion (Web Serial ou mode démo), lecture,
 * édition de la keymap et des réglages des modules, sauvegarde, plan et flash,
 * journal.
 *
 * Règles :
 * - la référence est toujours `session.profile` (dernière lecture du
 *   clavier) ; la cible (`state.target`) est ce que l'utilisateur veut écrire ;
 *   le plan est toujours `diffToWritePlan(session.profile, cible)` ;
 * - aucun port n'est ouvert sans clic sur « Connecter » (pas de `getPorts()`) ;
 * - tous les boutons d'action sont désactivés pendant une opération ;
 * - le mode « Trouver une touche » n'envoie rien au clavier : il écoute les
 *   touches reçues par le navigateur et ne fait que surligner la grille ;
 * - mode debug (`state.debug`, mémorisé dans le stockage local, désactivé par
 *   défaut) : classe `debug` sur <body> pour le HTML statique (`.debug-only`,
 *   `.normal-only`), et `debug` passé aux vues pour ce qui est construit en JS.
 *   Sans lui, la page ne montre que ce qui sert à modifier le clavier.
 */

import { toHex } from '../protocol/bytes.js';
import { actionOf, decodeAction } from '../protocol/records.js';
import { PlanError, compareProfiles, diffToWritePlan, fromBackup, setKey, toBackup } from '../model/profile.js';
import { TICK_ANGLE_INDEX } from '../model/module-settings.js';
import { Session, planToFrames, writeContext } from '../device/session.js';
import { FakeKeyboard } from '../device/fake-keyboard.js';
import {
  NAYA_LEFT_PRODUCT_ID,
  NAYA_VENDOR_ID,
  WebSerialTransport,
  isWebSerialAvailable,
  requestLeftPort,
} from '../device/webserial-transport.js';
import { $, copyText, downloadText, h, hasCommandModifier, replace, safeLocalStorage, selectContents, svg } from './dom.js';
import {
  CATEGORY_NAMES,
  actionCategory,
  backupFileName,
  changedRecordsByArea,
  formatListName,
  formatLogEntry,
  hexIndex,
  loadAutoBackupSetting,
  nextFlashOptions,
  loadDebugSetting,
  loadThemeSetting,
  loadLocaleSetting,
  LOCALE_SETTING_KEY,
  saveLocaleSetting,
  moduleSlotName,
  moduleSlotValue,
  plainActionLabel,
  saveAutoBackupSetting,
  saveDebugSetting,
  saveThemeSetting,
  shortActionLabel,
  simulationActive,
  storeLocalBackup,
  THEME_SETTING_KEY,
  themeAttribute,
} from './format.js';
import { changeSummary } from './change-summary.js';
import { buildAction, editorStateFromAction, kindsForLayer } from './editor-model.js';
import { actionEditorView } from './action-editor.js';
import {
  applyTile,
  assignKeyPicker,
  clearSlot,
  holdAvailable,
  pickerCatalog,
  pickerFromAction,
  setSpecial,
  toggleModifier,
} from './action-picker-model.js';
import { actionLibraryView, keyPickerView, libraryBodyView } from './action-picker-view.js';
import { actionIconContent, actionIconInfo, holdIconInfo } from './action-icons.js';
import { decorateButtonIcons, setIconLabel, withIcon } from './button-icons.js';
import { BOARD, KEY_LAYOUT, MODULE_ROWS, MODULE_SLOTS, SIDE_NAMES, describePlace, describePosition, neighborKey } from './layout.js';
import { findKeyPositions, findMessage, shouldInterceptFindKey, usageForCode, usagesForCode } from './keycodes.js';
import { deviceBriefView, deviceInfoView, deviceSummaryView, flashReportView, keyFactsView, keymapExtraView, ledView, modulesView, planView, simulationView } from './views.js';
import {
  applyCombinedValue,
  applyGestureEditor,
  applySetting,
  clearGesture,
  defaultModuleConfig,
  openGestureEditor,
  moduleConfigEntries,
  resetRecord,
} from './module-editor-model.js';
import { moduleScreenView } from './module-view.js';
import { moduleTypeInfo } from '../model/module-settings.js';
import { allLedIndices, applyLayerEffect, applyLedColor, applyLedColorToAllMaps, resetLayerEffect, resetLeds } from './led-editor-model.js';
import { DEFAULT_LED_COLOR, ledScreenView } from './led-view.js';
import { nextThemeChoice, syncThemePicker, themePickerView } from './theme-picker.js';
import { localePickerView, nextLocaleChoice, syncLocalePicker } from './locale-picker.js';
import { applyStaticTranslations } from './i18n-dom.js';
import { errorMessage, getLocale, localizedError, msg, onLocaleChange, resolveLocale, setLocale, t } from '../i18n/index.js';

const LOG_MAX_LINES = 5000;

/** Texte réservé au mode debug, dans une ligne d'état ou un message. */
const dbg = (text) => h('span', { class: 'debug-only' }, text);

/** Texte réservé au mode normal (version courte d'un texte technique). */
const plainOnly = (text) => h('span', { class: 'normal-only' }, text);

/** Texte recalculé à chaque affichage (paramètre de message, erreur montrée par une vue). */
const lazy = (fn) => ({ toString: fn });

/** Erreur montrée par une vue : retraduite à chaque rendu. */
const errorLabel = (e) => lazy(() => errorText(e));

/** Vues de premier niveau, une par onglet du rail (`#tab-<vue>` → `#view-<vue>`). */
const VIEWS = ['keymap', 'modules', 'led', 'backup'];

const state = {
  mode: null, // 'device' | 'demo'
  session: null,
  transport: null,
  target: null,
  layer: 0,
  view: 'keymap',
  selectedKey: null,
  editor: null,
  editorError: null,
  editorQuery: '',
  pickerSlot: 'tap', // emplacement actif du sélecteur : 'tap' (Appui) | 'hold' (Appui long)
  pickerError: null,
  libraryTab: 'basic', // onglet de la bibliothèque d'actions
  libraryQuery: '',
  libraryClosed: new Set(), // groupes repliés ('onglet:groupe')
  detailedEditorOpen: false, // bloc « Éditeur détaillé » (mode debug)
  busy: false,
  disconnected: false,
  report: null,
  simulation: null,
  findMode: false,
  found: null, // { code, usage, positions } : dernier résultat du mode Trouver
  moduleConfig: null, // config de module affichée (index de la liste)
  moduleTab: 'settings', // 'settings' | 'gestures'
  moduleTicks: new Map(), // config → nombre de crans choisi (affiché tant qu'il donne l'angle de la cible)
  moduleError: null,
  moduleRawOpen: false,
  moduleGestureGroup: null, // onglet de gestes affiché (clé du groupe)
  gestureEdit: null, // { config, slot, ed, query, error } : éditeur de geste ouvert
  ledMap: null, // carte LED affichée (index de couche)
  ledSelected: null, // LED choisie dans l'onglet LED (index) ou null
  ledError: null,
  ledRawOpen: false,
  ledAllColor: DEFAULT_LED_COLOR, // couleur choisie dans la ligne « Tout le clavier » de l'onglet LED
  debug: loadDebugSetting(safeLocalStorage()), // mode debug : tout le détail technique (sinon, seulement ce qui sert à modifier le clavier)
};

// Entrées brutes du journal : mises en forme à l'affichage (dans la langue courante).
const logEntries = [];
let logRenderPending = false;

// ---------------------------------------------------------------------------
// État dérivé
// ---------------------------------------------------------------------------

const reference = () => state.session?.profile ?? null;

// Les profils ne sont jamais modifiés en place (chaque édition crée un nouveau
// profil) : la comparaison est mise en cache tant que la paire est la même.
let diffCache = { ref: null, target: null, diffs: [] };

/** Différences lecture → cible (tableau partagé : ne pas le modifier). */
function differences() {
  const ref = reference();
  if (!ref || !state.target) return [];
  if (diffCache.ref !== ref || diffCache.target !== state.target) {
    diffCache = { ref, target: state.target, diffs: compareProfiles(ref, state.target) };
  }
  return diffCache.diffs;
}

const isDirty = () => differences().length > 0;

function planInfo() {
  const ref = reference();
  if (!ref || !state.target) return { plan: [], frames: [], errors: [] };
  try {
    const plan = diffToWritePlan(ref, state.target);
    return { plan, frames: planToFrames(plan, writeContext(ref)).map((f) => toHex(f)), errors: [] };
  } catch (e) {
    return { plan: [], frames: [], errors: e instanceof PlanError ? e.errors : [errorLabel(e)] };
  }
}

/** Éditeur affiché : écriture autorisée sur ce clavier, ou mode démo. */
function canEdit() {
  if (!reference() || !state.target || state.busy || state.disconnected) return false;
  return state.mode === 'demo' || state.session.canWrite();
}

const actionsLocked = () => state.busy || state.disconnected;

// ---------------------------------------------------------------------------
// Messages et journal
// ---------------------------------------------------------------------------

let statusView = () => t('app.status.noKeyboard');

/**
 * Ligne d'état : fonction qui renvoie un texte ou des morceaux (dont
 * `dbg(...)`, visibles en mode debug seulement) ; elle est rappelée au
 * changement de langue. Un texte simple est aussi accepté.
 */
function setStatus(view) {
  statusView = typeof view === 'function' ? view : () => view;
  renderStatus();
}

function renderStatus() {
  replace($('#status'), statusView());
}

function errorText(e) {
  if (!e) return '';
  if (e instanceof PlanError) return t('app.errors.planRefused', { list: e.errors.map(String).join('\n- ') });
  return errorMessage(e);
}

// Erreur affichée : gardée telle quelle pour être retraduite au changement de langue.
let currentError = null;

function setError(e) {
  currentError = e ?? null;
  renderError();
}

function renderError() {
  const el = $('#error');
  el.textContent = errorText(currentError);
  el.hidden = !currentError;
}

/** Textes d'état gardés sous forme de fonction (sélecteur → fonction), réécrits au changement de langue. */
const liveTexts = new Map();

function setLiveText(selector, view) {
  if (view) liveTexts.set(selector, view);
  else liveTexts.delete(selector);
  $(selector).textContent = view ? view() : '';
}

function renderLiveTexts() {
  for (const [selector, view] of liveTexts) $(selector).textContent = view();
}

const logText = () => logEntries.map(formatLogEntry).join('\n');

function pushLog(entry) {
  logEntries.push(entry);
  if (logEntries.length > LOG_MAX_LINES) logEntries.splice(0, logEntries.length - LOG_MAX_LINES);
  scheduleLogRender();
}

function scheduleLogRender() {
  if (logRenderPending) return;
  logRenderPending = true;
  requestAnimationFrame(() => {
    logRenderPending = false;
    const pre = $('#log');
    const atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 4;
    pre.textContent = logText();
    if (atBottom) pre.scrollTop = pre.scrollHeight;
  });
}

/** Événement de l'interface : `message` est un `msg(...)` (ou un texte recalculé), traduit à l'affichage. */
function logEvent(level, message) {
  pushLog({ kind: 'event', level, message: msg('app.log.interface', { message }), time: Date.now() });
}

// ---------------------------------------------------------------------------
// Opérations (toujours une à la fois)
// ---------------------------------------------------------------------------

async function run(label, fn) {
  if (state.busy) return undefined;
  exitFindMode();
  state.busy = true;
  setError(null);
  setStatus(label);
  renderAll();
  try {
    return await fn();
  } catch (e) {
    setError(e);
    logEvent('error', errorLabel(e));
    return undefined;
  } finally {
    state.busy = false;
    renderAll();
  }
}

function startSession(transport, usbInfo, mode) {
  state.mode = mode;
  state.transport = mode === 'device' ? transport : null;
  state.disconnected = false;
  state.session = new Session(transport, { usbInfo, onLog: pushLog });
}

async function detectAndRead() {
  setStatus(() => t('app.status.detecting'));
  const { fw } = await state.session.detect();
  setStatus(() => [dbg(t('app.status.firmware', { fw })), t('app.status.readingProfile')]);
  renderAll();
  await state.session.readProfile();
  state.target = state.session.profile.clone();
  state.layer = state.target.layerIndices[0] ?? 0;
  state.moduleConfig = defaultModuleConfig(state.target);
  state.moduleTicks = new Map();
  state.gestureEdit = null;
  state.moduleError = null;
  state.ledMap = state.target.ledMaps[0]?.index ?? null;
  state.ledSelected = null;
  state.ledError = null;
  state.selectedKey = null;
  state.report = null;
  state.simulation = null;
  const count = state.target.layers.length;
  setStatus(() => [plainOnly(t('app.status.profileRead', { count })), dbg(t('app.status.profileReadDebug', { fw, count }))]);
}

async function teardown() {
  exitFindMode();
  const { session, transport } = state;
  try {
    if (session) await session.close();
  } catch (e) {
    logEvent('warn', msg('app.log.closeFailed', { reason: errorLabel(e) }));
  }
  if (transport && !transport.closed) {
    try {
      await transport.close();
    } catch {
      // port disparu
    }
  }
  Object.assign(state, {
    mode: null,
    session: null,
    transport: null,
    target: null,
    selectedKey: null,
    editor: null,
    editorError: null,
    disconnected: false,
    report: null,
    simulation: null,
    moduleConfig: null,
    moduleTicks: new Map(),
    moduleError: null,
    gestureEdit: null,
  });
}

async function onConnect() {
  if (state.session || state.busy || !isWebSerialAvailable()) return;
  // `run` pose l'état « occupé » avant la fenêtre de choix du port : un clic
  // sur « Mode démo » pendant ce temps est ignoré et ne peut pas écraser la session.
  await run(() => t('app.status.choosingPort'), async () => {
    let port;
    try {
      // Fenêtre de choix du navigateur, filtrée sur le Left (37D1:0064).
      port = await requestLeftPort();
    } catch (e) {
      if (e?.name === 'NotFoundError') {
        setStatus(() => t('app.status.noPortChosen'));
        return;
      }
      throw e;
    }
    setStatus(() => t('app.status.openingPort'));
    const info = port.getInfo();
    if (info.usbVendorId !== NAYA_VENDOR_ID || info.usbProductId !== NAYA_LEFT_PRODUCT_ID) {
      throw localizedError(Error, 'app.errors.notLeftPort');
    }
    let transport;
    try {
      transport = await WebSerialTransport.open(port, {
        onDisconnect: onPortDisconnect,
        onError: (e) => logEvent('error', msg('app.log.serialRead', { reason: errorLabel(e) })),
      });
    } catch (e) {
      throw localizedError(Error, 'app.errors.openPort', { reason: errorLabel(e) });
    }
    startSession(transport, transport.usbInfo, 'device');
    try {
      await detectAndRead();
    } catch (e) {
      if (!state.session?.profile) {
        // Rien de lisible : on libère le port.
        await teardown();
      }
      throw e;
    }
  });
}

async function onDemo() {
  if (state.session || state.busy) return;
  await run(() => t('app.status.loadingDemo'), async () => {
    const resp = await fetch(new URL('../../demo/demo-profile.json', import.meta.url));
    if (!resp.ok) throw localizedError(Error, 'app.errors.demoMissing', { status: resp.status });
    const profile = fromBackup(await resp.text());
    const fake = new FakeKeyboard({ profile, fw: profile.fw, delayMs: 1, seed: Date.now() & 0xffff });
    startSession(fake, { usbVendorId: NAYA_VENDOR_ID, usbProductId: NAYA_LEFT_PRODUCT_ID }, 'demo');
    logEvent('info', msg('app.log.demo'));
    await detectAndRead();
  });
}

function onPortDisconnect() {
  exitFindMode();
  state.disconnected = true;
  setError(localizedError(Error, 'app.errors.disconnected'));
  logEvent('error', msg('app.log.portDisconnected'));
  closeFlashDialog();
  renderAll();
}

async function onDisconnectClick() {
  if (!state.session || state.busy) return;
  // Avant toute fenêtre de confirmation : le mode ne doit pas capter sa saisie.
  exitFindMode();
  if (isDirty() && !window.confirm(t('app.confirm.disconnect'))) return;
  state.busy = true;
  setStatus(() => t('app.status.closing'));
  renderAll();
  try {
    await teardown();
    setStatus(() => t('app.status.noKeyboard'));
    setError(null);
  } finally {
    state.busy = false;
    renderAll();
  }
}

async function onReread() {
  if (!state.session || actionsLocked()) return;
  const keepTarget = isDirty();
  await run(() => t('app.status.rereading'), async () => {
    await state.session.readProfile();
    if (!keepTarget || !state.target) state.target = state.session.profile.clone();
    // Nouvelle lecture : l'octet lu fait foi pour l'affichage des crans.
    state.moduleTicks = new Map();
    state.gestureEdit = null;
    state.report = null;
    state.simulation = null;
    setStatus(keepTarget ? () => t('app.status.rereadKept') : () => t('app.status.reread'));
  });
}

// ---------------------------------------------------------------------------
// Sauvegarde
// ---------------------------------------------------------------------------

function exportBackup(profile, extra = {}) {
  const now = new Date();
  const backup = toBackup(profile, { exportedBy: 'naya-create-web', ...extra });
  downloadText(`${JSON.stringify(backup, null, 2)}\n`, backupFileName(now));
  return backup;
}

function onExport() {
  const ref = reference();
  if (!ref || actionsLocked()) return;
  exportBackup(ref, { content: t(state.mode === 'demo' ? 'app.backup.contentReadDemo' : 'app.backup.contentRead') });
  setLiveText('#backup-status', () => t('app.backup.exported'));
}

function onExportTarget() {
  if (!state.target || actionsLocked()) return;
  exportBackup(state.target, { content: t('app.backup.contentTarget') });
  setLiveText('#backup-status', () => t('app.backup.exportedTarget'));
}

async function onImport(ev) {
  const input = ev.target;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !reference() || actionsLocked()) return;
  const name = file.name;
  await run(() => t('app.status.importing', { name }), async () => {
    const profile = fromBackup(await file.text());
    state.target = profile;
    state.moduleTicks = new Map();
    state.gestureEdit = null;
    state.report = null;
    state.simulation = null;
    if (!state.target.layer(state.layer)) state.layer = state.target.layerIndices[0] ?? 0;
    syncEditorWithSelection();
    const count = differences().length;
    setLiveText('#backup-status', () => t('app.backup.imported', { name, count }));
    setStatus(() => t('app.status.imported'));
  });
}

function onRevert() {
  const ref = reference();
  if (!ref || actionsLocked()) return;
  state.target = ref.clone();
  state.report = null;
  state.simulation = null;
  state.editorError = null;
  state.ledError = null;
  state.moduleTicks = new Map();
  state.gestureEdit = null;
  state.moduleError = null;
  syncEditorWithSelection();
  setLiveText('#backup-status', () => t('app.backup.reverted'));
  renderAll();
}

// ---------------------------------------------------------------------------
// Flash
// ---------------------------------------------------------------------------

// Simulation : case visible en mode debug seulement ; hors du mode debug, elle ne compte jamais.
const simulateChecked = () => simulationActive({ debug: state.debug, checked: $('#chk-simulate').checked });

/** Applique aux cases (et au bloc « Options ») l'état calculé par `nextFlashOptions`. */
function applyFlashOptions(event) {
  const next = nextFlashOptions({ simulate: $('#chk-simulate').checked, autoBackup: $('#chk-auto-backup').checked }, event);
  $('#chk-simulate').checked = next.simulate;
  $('#chk-auto-backup').checked = next.autoBackup;
  if (next.optionsOpen !== null) $('#flash-dialog .dialog-options').open = next.optionsOpen;
}

async function onFlashClick() {
  if (!state.session || actionsLocked()) return;
  // Avant `showModal()` : le dialogue mémorise l'élément actif pour lui rendre le focus.
  exitFindMode();
  const { plan, errors } = planInfo();
  if (errors.length || !plan.length) return;
  if (simulateChecked()) {
    await run(() => t('app.status.simulating'), async () => {
      state.simulation = await state.session.flash(plan, { simulate: true });
      state.report = null;
      const count = state.simulation.frames.length + (state.simulation.followUp?.frame ? 1 : 0);
      setStatus(() => [plainOnly(t('app.status.simulated')), dbg(t('app.status.simulatedDebug', { count }))]);
    });
    return;
  }
  if (!state.session.canWrite()) {
    const blockers = state.session.writeBlockers();
    setError(localizedError(Error, 'app.errors.writeForbidden', { list: lazy(() => blockers.map(String).join('\n- ')) }));
    return;
  }
  // Mode normal : le nombre de modifications du tiroir ; mode debug : le nombre de commandes du plan.
  const changes = differences().length;
  const commands = plan.length;
  const fw = state.session.fw;
  const target = msg(state.mode === 'demo' ? 'app.flash.targetDemo' : 'app.flash.targetDevice');
  flashSummaryView = () => [plainOnly(t('app.flash.summary', { count: changes, target })), dbg(t('app.flash.summaryDebug', { count: commands, target, fw }))];
  renderFlashSummary();
  applyFlashOptions({ type: 'open-dialog' });
  $('#flash-dialog').showModal();
  // Écriture réelle : le focus va d'abord sur « Annuler », pas sur une option.
  $('#btn-flash-cancel').focus();
}

// Résumé du dialogue d'écriture : fonction gardée pour le réécrire au changement de langue.
let flashSummaryView = null;

function renderFlashSummary() {
  replace($('#flash-dialog-summary'), flashSummaryView ? flashSummaryView() : null);
}

function closeFlashDialog() {
  const d = $('#flash-dialog');
  if (d.open) d.close();
}

/**
 * Confirmation du flash. La sauvegarde automatique est déclenchée ici, de
 * façon synchrone, avant tout `await` : le téléchargement reste attaché au clic.
 */
function onFlashConfirm() {
  const session = state.session;
  const ref = reference();
  const target = state.target;
  if (!session || !ref || !target || actionsLocked()) return;
  let plan;
  try {
    plan = diffToWritePlan(ref, target);
  } catch (e) {
    closeFlashDialog();
    setError(e);
    return;
  }
  if ($('#chk-auto-backup').checked) {
    const now = new Date();
    const backup = exportBackup(ref, { content: t('app.backup.contentAuto') });
    const stored = storeLocalBackup(safeLocalStorage(), backup, now);
    setLiveText(
      '#backup-status',
      stored.ok ? () => t('app.backup.autoStored', { count: stored.count }) : () => t('app.backup.autoNotStored', { error: stored.error }),
    );
    logEvent('info', msg('app.log.autoBackup', { file: backupFileName(now) }));
  }
  closeFlashDialog();
  runFlash(plan, target);
}

async function runFlash(plan, target) {
  // Effacés avant le premier rendu de l'opération.
  state.simulation = null;
  state.report = null;
  await run(() => t('app.status.writing'), async () => {
    const report = await state.session.flash(plan, { target });
    state.report = report;
    if (report.ok) {
      // La relecture (session.profile) devient la nouvelle référence.
      state.target = state.session.profile.clone();
      state.moduleTicks = new Map();
      state.gestureEdit = null;
      syncEditorWithSelection();
      setStatus(() => t('app.status.written'));
    } else if (!state.session.profile) {
      // Relecture impossible : l'état du clavier est inconnu, aucun plan n'est possible.
      setStatus(() => t('app.status.writeUnknown'));
      setError(localizedError(Error, 'app.errors.writeUnknown'));
    } else {
      setStatus(() => t('app.status.writeInterrupted'));
      setError(localizedError(Error, 'app.errors.writeInterrupted'));
    }
  });
  // Rapport en échec alors que le tiroir a été fermé pendant l'écriture : on le rouvre pour le montrer.
  if (flashFailed() && !changesDrawerOpen()) openChangesDrawer();
}

// ---------------------------------------------------------------------------
// Keymap et éditeur
// ---------------------------------------------------------------------------

function layerRecord(profile, layer, index) {
  return profile?.layer(layer)?.records.find((r) => r.index === index) ?? null;
}

function editorCtx() {
  return { layer: state.layer, layerIndices: state.target.layerIndices };
}

function syncEditorWithSelection() {
  state.editorError = null;
  state.pickerError = null;
  if (state.selectedKey === null || !state.target) {
    state.editor = null;
    return;
  }
  const rec = layerRecord(state.target, state.layer, state.selectedKey);
  state.editor = rec ? editorStateFromAction(actionOf(rec), editorCtx()) : null;
  state.editorQuery = '';
}

/** Aucune touche sélectionnée : éditeur vidé (les modifications déjà appliquées restent dans la cible). */
function clearSelection() {
  state.selectedKey = null;
  state.editor = null;
  state.editorError = null;
  state.editorQuery = '';
}

function selectKey(index) {
  state.selectedKey = index;
  state.pickerSlot = 'tap';
  syncEditorWithSelection();
  renderKeymap();
  renderDetails();
}

function selectLayer(layer) {
  state.layer = layer;
  state.pickerSlot = 'tap';
  syncEditorWithSelection();
  const tabFocused = $('#layer-tabs').contains(document.activeElement);
  renderLayerTabs();
  if (tabFocused) $(`#layer-tabs [data-layer="${layer}"]`)?.focus();
  renderKeymap();
  renderDetails();
  renderKeymapExtra();
}

function applyEditor() {
  if (!canEdit() || !state.editor) return;
  try {
    const action = buildAction(state.editor, editorCtx());
    state.target = setKey(state.target, state.layer, state.selectedKey, action);
    state.editorError = null;
    state.report = null;
    state.simulation = null;
    syncEditorWithSelection();
    renderAll();
    $('#ed-apply')?.focus();
  } catch (e) {
    state.editorError = errorLabel(e);
    renderDetails();
  }
}

// ---------------------------------------------------------------------------
// Sélecteur graphique (panneau de la touche et bibliothèque d'actions)
// ---------------------------------------------------------------------------

/** État du sélecteur pour la touche choisie (déduit de la cible : pas de brouillon). */
function currentPicker() {
  const rec = state.selectedKey === null || !state.target ? null : layerRecord(state.target, state.layer, state.selectedKey);
  return rec ? pickerFromAction(actionOf(rec), editorCtx()) : null;
}

let catalogCache = { key: null, catalog: null };

function libraryCatalog() {
  const layers = state.target?.layerIndices ?? [];
  // Libellés des tuiles dans la langue courante : la langue fait partie de la clé.
  const key = `${getLocale()}|${layers.join(',')}`;
  if (catalogCache.key !== key) catalogCache = { key, catalog: pickerCatalog({ layerIndices: layers }) };
  return catalogCache.catalog;
}

let pickerStatusView = null;

/**
 * Annonce courte (zone `role=status` dédiée) : le panneau et la bibliothèque ne sont pas des zones live.
 * `view` : fonction qui renvoie le texte, rappelée au changement de langue.
 */
function announcePicker(view) {
  const el = $('#picker-status');
  if (!el) return;
  pickerStatusView = view;
  el.textContent = '';
  requestAnimationFrame(() => {
    el.textContent = view();
  });
}

/** Écrit un nouvel état du sélecteur sur la touche choisie (mêmes fonctions du modèle : setKey, diff, plan). */
function applyPicker(next) {
  if (!canEdit() || state.selectedKey === null) return;
  try {
    const target = assignKeyPicker(reference(), state.target, state.layer, state.selectedKey, next);
    if (target !== state.target) {
      state.target = target;
      state.report = null;
      state.simulation = null;
    }
    syncEditorWithSelection();
    if (state.pickerSlot === 'hold' && !holdAvailable(currentPicker())) state.pickerSlot = 'tap';
    renderAll();
    const rec = layerRecord(state.target, state.layer, state.selectedKey);
    announcePicker(() => {
      const d = decodeAction(actionOf(rec));
      return t('app.picker.announce', { label: state.debug ? d.label : plainActionLabel(d).full });
    });
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
}

function onPickerTile(tile) {
  const p = currentPicker();
  if (!p) return;
  try {
    applyPicker(applyTile(p, tile, state.pickerSlot, editorCtx()));
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
}

function onPickerSlot(slot) {
  state.pickerSlot = slot;
  state.pickerError = null;
  renderDetails();
}

function onPickerClear(slot) {
  const p = currentPicker();
  if (!p) return;
  state.pickerSlot = 'tap';
  applyPicker(clearSlot(p, slot));
  // Le bouton ✕ disparaît avec le contenu : le focus va à l'emplacement « Appui ».
  if (!document.activeElement || document.activeElement === document.body) $('#kp-slot-tap')?.focus();
}

function onPickerModifier(mod) {
  const p = currentPicker();
  if (!p) return;
  try {
    applyPicker(toggleModifier(p, mod));
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
}

function onPickerSpecial(kind) {
  const p = currentPicker();
  if (!p) return;
  try {
    state.pickerSlot = 'tap';
    applyPicker(setSpecial(p, kind, editorCtx()));
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
}

function revertKey() {
  const ref = reference();
  if (!ref || !state.target || actionsLocked()) return;
  const refRec = layerRecord(ref, state.layer, state.selectedKey);
  if (!refRec) return;
  const next = state.target.clone();
  const l = next.layer(state.layer);
  l.records = l.records.map((r) => (r.index === refRec.index ? refRec : r));
  state.target = next;
  syncEditorWithSelection();
  renderAll();
}

// ---------------------------------------------------------------------------
// Mode « Trouver une touche » (rien n'est envoyé au clavier)
// ---------------------------------------------------------------------------

const FIND_LISTENER_OPTIONS = { capture: true };

const canFind = () => Boolean(state.target) && !state.busy;

let findStatusFrame = 0;
let findStatusView = null;

/**
 * Message du mode dans la zone `aria-live`. Le texte est vidé puis réécrit au
 * frame suivant : un même résultat obtenu deux fois de suite est réannoncé.
 * `view` : fonction qui renvoie le texte (rappelée au changement de langue), ou null.
 */
function setFindStatus(view) {
  const el = $('#find-status');
  cancelAnimationFrame(findStatusFrame);
  findStatusFrame = 0;
  findStatusView = view ?? null;
  if (!el) return;
  el.textContent = '';
  if (!view) return;
  findStatusFrame = requestAnimationFrame(() => {
    findStatusFrame = 0;
    el.textContent = view();
  });
}

function enterFindMode() {
  if (state.findMode || !canFind()) return;
  state.findMode = true;
  state.found = null;
  window.addEventListener('keydown', onFindKeydown, FIND_LISTENER_OPTIONS);
  window.addEventListener('keyup', onFindKeyup, FIND_LISTENER_OPTIONS);
  window.addEventListener('blur', onFindBlur);
  setFindStatus(() => t('app.find.active'));
  renderFindControls();
  renderKeymap();
  // Focus sur un conteneur non interactif : Entrée, Espace et Tab ne visent plus le bouton.
  $('#keymap-grid').focus({ preventScroll: true });
}

/**
 * Sort du mode et efface le surlignage. Sans effet si le mode est inactif.
 * Le focus revient au bouton seulement s'il était dans la grille (sortie par
 * Échap) : un clic sur un onglet ou un dialogue garde la main sur le focus.
 */
function exitFindMode() {
  if (!state.findMode) return;
  state.findMode = false;
  state.found = null;
  window.removeEventListener('keydown', onFindKeydown, FIND_LISTENER_OPTIONS);
  window.removeEventListener('keyup', onFindKeyup, FIND_LISTENER_OPTIONS);
  window.removeEventListener('blur', onFindBlur);
  setFindStatus(null);
  renderFindControls();
  renderKeymap();
  if ($('#keymap-grid').contains(document.activeElement)) $('#btn-find').focus();
}

function onFindToggle() {
  if (state.findMode) exitFindMode();
  else enterFindMode();
}

function onFindBlur() {
  exitFindMode();
}

const findDecision = (e) => shouldInterceptFindKey(e, { dialogOpen: Boolean(document.querySelector('dialog[open]')) });

/**
 * Touche reçue par le navigateur : on bloque son effet habituel (autant que
 * le navigateur le permet), puis on cherche son usage HID sur la couche 0.
 * `event.code` désigne la position physique, sans les modificateurs : Maj+A
 * cherche donc A. Échap sans modificateur fait sortir du mode ; la saisie dans
 * un champ ou un dialogue ouvert n'est pas captée.
 */
function onFindKeydown(e) {
  const decision = findDecision(e);
  if (decision === 'pass') return;
  e.preventDefault();
  e.stopPropagation();
  if (decision === 'exit') {
    exitFindMode();
    return;
  }
  if (decision !== 'find' || !state.findMode || !state.target) return;
  const usage = usageForCode(e.code);
  const layer0 = state.target.layer(0);
  const positions = usage === null || !layer0 ? [] : findKeyPositions(layer0.records, usagesForCode(e.code));
  const found = { code: e.code, usage, positions };
  state.found = found;
  setFindStatus(layer0 ? () => findMessage(found, { plain: !state.debug }) : () => t('app.find.noLayer0'));
  if (state.layer !== 0 && layer0) {
    // L'éditeur ne doit pas viser en silence la même position sur la couche 0.
    clearSelection();
    selectLayer(0);
  } else {
    renderKeymap();
  }
}

/** Le relâchement est aussi bloqué : Espace active un bouton au relâchement. */
function onFindKeyup(e) {
  if (findDecision(e) === 'pass') return;
  e.preventDefault();
  e.stopPropagation();
}

/** Libellé fixe (dans le HTML) ; l'état actif passe par `aria-pressed` et le style. */
function renderFindControls() {
  const btn = $('#btn-find');
  if (!btn) return;
  const disabled = !canFind();
  if (btn.disabled !== disabled) btn.disabled = disabled;
  const pressed = String(state.findMode);
  if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
  // Description : l'aide courte en mode normal, l'aide complète en mode debug.
  setAttr(btn, 'aria-describedby', state.debug ? 'find-help' : 'find-help-short');
}

// ---------------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------------

function renderAll() {
  renderDebug();
  renderConnection();
  renderDevice();
  renderProfile();
  renderBackup();
  renderFlash();
}

function renderDebug() {
  document.body.classList.toggle('debug', state.debug);
  const toggle = $('#debug-toggle');
  if (toggle.checked !== state.debug) toggle.checked = state.debug;
}

/**
 * Thème (Système / Clair / Sombre) : attribut `data-theme` de <html>, absent
 * pour « Système » (la feuille de style suit alors prefers-color-scheme). Le
 * script en ligne du <head> pose déjà l'attribut mémorisé avant le rendu.
 */
function applyTheme(choice) {
  const attr = themeAttribute(choice);
  if (attr) document.documentElement.setAttribute('data-theme', attr);
  else document.documentElement.removeAttribute('data-theme');
  syncThemePicker($('#theme-picker'), choice);
}

function chooseTheme(choice) {
  // Stockage refusé : le choix vaut pour cette page seulement.
  saveThemeSetting(safeLocalStorage(), choice);
  applyTheme(choice);
}

/** Groupe radio du thème : flèches, Début et Fin choisissent le voisin et lui donnent le focus. */
function onThemeKeydown(e) {
  // Alt+←, Ctrl+… : raccourcis du navigateur, pas un choix de thème.
  if (hasCommandModifier(e)) return;
  const current = document.activeElement?.dataset?.theme;
  const next = current ? nextThemeChoice(current, e.key) : null;
  if (!next) return;
  e.preventDefault();
  chooseTheme(next);
  e.currentTarget.querySelector(`[data-theme="${next}"]`)?.focus();
}

/** Langue choisie par le réglage mémorisé, sinon par les langues du navigateur, sinon l'anglais. */
function preferredLocale() {
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean);
  return resolveLocale({ stored: loadLocaleSetting(safeLocalStorage()), languages });
}

/** HTML statique, `<html lang>` et sélecteurs dans la langue courante. */
function applyLocale() {
  document.documentElement.lang = getLocale();
  applyStaticTranslations();
  syncLocalePicker($('#locale-picker'), getLocale());
  const theme = $('#theme-picker [aria-checked="true"]')?.dataset.theme ?? loadThemeSetting(safeLocalStorage());
  syncThemePicker($('#theme-picker'), theme);
}

function chooseLocale(locale) {
  // Stockage refusé : le choix vaut pour cette page seulement.
  saveLocaleSetting(safeLocalStorage(), locale);
  setLocale(locale);
}

/** Groupe radio de la langue : flèches, Début et Fin choisissent la voisine et lui donnent le focus. */
function onLocaleKeydown(e) {
  if (hasCommandModifier(e)) return;
  const current = document.activeElement?.dataset?.locale;
  const next = current ? nextLocaleChoice(current, e.key) : null;
  if (!next) return;
  e.preventDefault();
  chooseLocale(next);
  e.currentTarget.querySelector(`[data-locale="${next}"]`)?.focus();
}

/**
 * Changement de langue : tout est redessiné sans recharger la page ni toucher
 * à l'état (profil, modifications) ; le focus revient à l'élément de même
 * identifiant s'il a été reconstruit.
 */
function onLocaleChanged() {
  const previousId = document.activeElement?.id;
  applyLocale();
  renderAll();
  // Textes d'état gardés sous forme de fonction ou d'objet : réécrits dans la nouvelle langue.
  renderStatus();
  renderError();
  renderLiveTexts();
  renderFlashSummary();
  scheduleLogRender();
  if (findStatusView) setFindStatus(findStatusView);
  if (pickerStatusView && $('#picker-status').textContent) $('#picker-status').textContent = pickerStatusView();
  const active = document.activeElement;
  if (previousId && (!active || active === document.body || !active.isConnected)) document.getElementById(previousId)?.focus();
}

/**
 * Interrupteur « Mode debug » : mémorise le choix et redessine tout. Si
 * l'élément qui avait le focus a disparu (contenu réservé au mode debug), le
 * focus revient à l'interrupteur.
 */
function onDebugToggle(e) {
  state.debug = e.target.checked;
  // Stockage refusé : le choix vaut pour cette page seulement.
  saveDebugSetting(safeLocalStorage(), state.debug);
  if (!state.debug) {
    $('#device').open = false;
    // La simulation n'existe qu'en mode debug : elle ne reste jamais active, ni affichée, en mode normal.
    state.simulation = null;
  }
  applyFlashOptions({ type: 'debug', debug: state.debug });
  const previousId = document.activeElement?.id;
  renderAll();
  // Élément reconstruit au rendu : le focus va à celui de même identifiant.
  if (previousId && document.activeElement === document.body) document.getElementById(previousId)?.focus();
  const active = document.activeElement;
  if (!active || active === document.body || !active.isConnected || !active.getClientRects().length) $('#debug-toggle').focus();
  // Mode « Trouver » actif : le dernier résultat est réécrit dans le vocabulaire du mode choisi.
  if (state.findMode && state.found && state.target?.layer(0)) {
    const found = state.found;
    setFindStatus(() => findMessage(found, { plain: !state.debug }));
  }
}

function renderConnection() {
  const connected = Boolean(state.session);
  const serial = isWebSerialAvailable();
  $('#btn-connect').disabled = connected || state.busy || !serial;
  $('#btn-demo').disabled = connected || state.busy;
  $('#btn-disconnect').hidden = !connected;
  $('#btn-disconnect').disabled = state.busy;
  $('#btn-reread').hidden = !connected;
  $('#btn-reread').disabled = actionsLocked() || !state.session?.fw;
  $('#demo-banner').hidden = state.mode !== 'demo';
  document.body.classList.toggle('busy', state.busy);
  document.body.setAttribute('aria-busy', state.busy ? 'true' : 'false');
}

/** Barre du haut : résumé compact de l'appareil ; le détail complet est dans le panneau « Appareil ». */
function renderDevice() {
  const details = $('#device');
  details.hidden = !state.session;
  $('#device-brief').hidden = !state.session;
  if (!state.session) {
    details.open = false;
    return;
  }
  const props = { session: state.session, mode: state.mode, disconnected: state.disconnected };
  replace($('#device-brief'), deviceBriefView(props));
  replace($('#device-summary'), deviceSummaryView(props));
  replace($('#device-info'), deviceInfoView(props));
}

function renderProfile() {
  const show = Boolean(reference() && state.target);
  $('#profile').hidden = !show;
  // Écran d'accueil (aide à la connexion) tant qu'aucun profil n'est lu ; le rail n'a alors rien à montrer.
  $('#connection').hidden = show;
  $('#view-tabs').hidden = !show;
  if (!show) return;
  for (const v of VIEWS) {
    const tab = $(`#tab-${v}`);
    const sel = state.view === v;
    tab.setAttribute('aria-selected', String(sel));
    tab.tabIndex = sel ? 0 : -1;
    $(`#view-${v}`).hidden = !sel;
  }
  renderLayerTabs();
  renderKeymap();
  renderDetails();
  renderKeymapExtra();
  const diffs = differences();
  renderModules();
  renderLed(diffs);
}

// ---------------------------------------------------------------------------
// LED : couleurs par carte (une par couche) et barres lumineuses
// ---------------------------------------------------------------------------

const LED_HANDLERS = {
  onSelectMap(index) {
    state.ledMap = index;
    state.ledError = null;
    renderLed();
    $(`#led-map-${index}`)?.focus();
  },
  onSelectLed(index, { fromBoard = false } = {}) {
    // Plateau : un second clic désélectionne ; liste : la valeur choisie (vide = aucune).
    state.ledSelected = fromBoard && state.ledSelected === index ? null : index;
    state.ledError = null;
    renderLed();
    // Après un clic sur le plateau, le focus va au sélecteur de couleur ; depuis la
    // liste, il y reste (les flèches d'une liste fermée déclenchent `change`).
    if (fromBoard && state.ledSelected !== null) $('#led-color-sel')?.focus();
  },
  onColor(leds, hex) {
    if (!canEdit()) return;
    LED_HANDLERS._change(() => applyLedColor(reference(), state.target, state.ledMap, leds, hex));
  },
  onAllColorInput(hex) {
    // Seulement mémorisée (gardée au re-rendu) ; les boutons de la ligne l'appliquent.
    state.ledAllColor = hex;
  },
  onColorWholeMap(hex) {
    if (!canEdit()) return;
    state.ledAllColor = hex;
    LED_HANDLERS._change(() => applyLedColor(reference(), state.target, state.ledMap, allLedIndices(state.target, state.ledMap), hex));
  },
  onColorAllMaps(hex) {
    if (!canEdit()) return;
    state.ledAllColor = hex;
    LED_HANDLERS._change(() => applyLedColorToAllMaps(reference(), state.target, hex));
  },
  onReset(leds) {
    const ref = reference();
    if (!ref || !state.target || actionsLocked()) return;
    LED_HANDLERS._change(() => resetLeds(ref, state.target, state.ledMap, leds));
  },
  /** Vrai si l'effet est accepté (le groupe radio déplace alors le focus). */
  onEffect(value) {
    if (!canEdit()) return false;
    return LED_HANDLERS._change(() => applyLayerEffect(reference(), state.target, state.ledMap, value));
  },
  onEffectReset() {
    const ref = reference();
    if (!ref || !state.target || actionsLocked()) return;
    LED_HANDLERS._change(() => resetLayerEffect(ref, state.target, state.ledMap));
  },
  onRawToggle(open) {
    state.ledRawOpen = open;
  },
  /** Applique une modification de la cible ; une erreur s'affiche dans l'onglet. Vrai si elle est acceptée. */
  _change(fn) {
    try {
      const next = fn();
      state.ledError = null;
      if (next === state.target) {
        renderLed();
        return true;
      }
      state.target = next;
      state.report = null;
      state.simulation = null;
      renderAll();
      return true;
    } catch (e) {
      state.ledError = errorLabel(e);
      renderLed();
      return false;
    }
  },
};

/** Onglet LED, reconstruit à chaque rendu ; le focus est rendu à l'élément de même identifiant. */
function renderLed(diffs = differences()) {
  const container = $('#view-led');
  const ref = reference();
  if (!ref || !state.target) return;
  if (!state.target.ledMap(state.ledMap) || !ref.ledMap(state.ledMap)) state.ledMap = state.target.ledMaps[0]?.index ?? null;
  if (state.ledMap === null) {
    replace(container, h('p', { class: 'hint' }, t('app.led.noMap')));
    return;
  }
  if (state.ledSelected !== null && !state.target.ledMap(state.ledMap).records.some((r) => r.index === state.ledSelected)) {
    state.ledSelected = null;
  }
  const active = document.activeElement;
  const focusedId = active && container.contains(active) ? active.id : null;
  const mapIndex = state.ledMap;
  replace(
    container,
    ledScreenView({
      reference: ref,
      target: state.target,
      mapIndex,
      selected: state.ledSelected,
      editable: canEdit(),
      error: state.ledError,
      allColor: state.ledAllColor,
      keyLabel: (index) => {
        const rec = layerRecord(state.target, mapIndex, index);
        const d = rec ? decodeAction(actionOf(rec)) : null;
        const plain = d && !state.debug ? plainActionLabel(d) : null;
        // Mode debug : pas d'icône. Raccourci reconnu : son nom dans le nom accessible et l'infobulle.
        const icon = d ? actionIconInfo(d, { debug: state.debug }) : null;
        const named = icon?.shortcut && plain ? `${icon.shortcut.label} (${plain.main})` : null;
        return {
          // Mode normal : libellé court du plateau Keymap (vide pour une touche transparente ou sans action) ;
          // la phrase complète ne sert qu'à l'infobulle et au nom accessible.
          main: !d ? t('app.led.missing') : named ?? (plain ? plain.main : shortActionLabel(d).main),
          full: plain?.full ?? null,
          icon,
          description: state.debug ? describePosition(index) : describePlace(index),
        };
      },
      layerName: (index) => t('app.keymap.layer', { index }),
      rawView: state.debug ? ledView({ profile: state.target, changed: changedRecordsByArea(diffs, 'ledMap') }) : null,
      rawOpen: state.ledRawOpen,
      handlers: LED_HANDLERS,
      debug: state.debug,
    }),
  );
  if (focusedId) focusLedControl(focusedId);
}

/**
 * Rend le focus à l'élément de même identifiant. Un bouton « Rétablir » devient
 * désactivé une fois la valeur lue rétablie : le focus va alors au sélecteur de
 * couleur de la même LED, barre ou ligne « Tout le clavier », sinon à la touche choisie.
 */
function focusLedControl(id) {
  const usable = (el) => (el && !el.disabled ? el : null);
  const explicit = { 'led-reset-sel': 'led-color-sel', 'led-all-reset': 'led-all-color' };
  const fallback = explicit[id] ?? (id.endsWith('-reset') ? id.slice(0, -'-reset'.length) : null);
  // « Rétablir » de l'effet : le focus va au radio de l'effet rétabli (arrêt de tabulation du groupe).
  const fallbackEl = fallback === 'led-effect' ? document.querySelector('#led-effect [tabindex="0"]') : fallback ? document.getElementById(fallback) : null;
  const el =
    usable(document.getElementById(id)) ??
    usable(fallbackEl) ??
    (state.ledSelected !== null ? usable(document.getElementById(`led-key-${state.ledSelected}`)) : null);
  el?.focus();
}

// ---------------------------------------------------------------------------
// Modules : réglages (édition) et gestes (lecture seule)
// ---------------------------------------------------------------------------

const MODULE_HANDLERS = {
  onSelectConfig(index) {
    state.moduleConfig = index;
    state.moduleError = null;
    state.gestureEdit = null;
    renderModules();
    document.querySelector('.module-list-item.selected')?.focus();
  },
  onTab(tab) {
    state.moduleTab = tab;
    state.moduleError = null;
    state.gestureEdit = null;
    renderModules();
    $(`#module-tab-${tab}`)?.focus();
  },
  onSetValue(config, index, value) {
    if (!canEdit()) return;
    try {
      const next = applySetting(reference(), state.target, config, index, value);
      if (index === TICK_ANGLE_INDEX) state.moduleTicks.set(config, value);
      state.target = next;
      state.moduleError = null;
      state.report = null;
      state.simulation = null;
      renderAll();
    } catch (e) {
      state.moduleError = errorLabel(e);
      renderModules();
    }
  },
  onReset(config, index) {
    const ref = reference();
    if (!ref || !state.target || actionsLocked()) return;
    state.target = resetRecord(ref, state.target, config, index);
    if (index === TICK_ANGLE_INDEX) state.moduleTicks.delete(config);
    state.moduleError = null;
    state.gestureEdit = null;
    state.report = null;
    state.simulation = null;
    renderAll();
    // Le bouton Reset disparaît ou se désactive une fois la valeur lue rétablie : le focus va au contrôle.
    // Moitié modifiable seulement par la valeur combinée (Tune 0x14) : pas de bouton Modifier, le focus va au sélecteur.
    (
      document.getElementById(`ms-${config}-${index}`) ??
      document.getElementById(`ges-${config}-${index}-edit`) ??
      document.getElementById(`ges-${config}-${index}-reset`) ??
      document.querySelector(`[id^="ges-${config}-"][id$="-combined"][data-slots~="${index}"]`)
    )?.focus();
  },
  onGestureGroup(key) {
    state.moduleGestureGroup = key;
    state.gestureEdit = null;
    state.moduleError = null;
    renderModules();
    $(`#module-gesture-tab-${key}`)?.focus();
  },
  onGestureEdit(config, slot) {
    if (!canEdit()) return;
    if (state.gestureEdit?.config === config && state.gestureEdit.slot === slot) {
      MODULE_HANDLERS.onGestureClose();
      return;
    }
    // `initial` : état à l'ouverture ; appliquer sans rien changer n'écrit rien.
    state.gestureEdit = openGestureEditor(state.target, config, slot);
    state.moduleError = null;
    renderModules();
    document.getElementById(`ged-${config}-${slot}-kind`)?.focus();
  },
  onGestureClose() {
    const edit = state.gestureEdit;
    state.gestureEdit = null;
    renderModules();
    if (edit) document.getElementById(`ges-${edit.config}-${edit.slot}-edit`)?.focus();
  },
  onGestureEditorUpdate(patch) {
    if (!state.gestureEdit) return;
    Object.assign(state.gestureEdit.ed, patch);
    state.gestureEdit.error = null;
    state.gestureEdit.notice = null;
    renderModules();
  },
  onGestureEditorPatch(patch) {
    if (!state.gestureEdit) return;
    Object.assign(state.gestureEdit.ed, patch);
    state.gestureEdit.error = null;
    state.gestureEdit.notice = null;
  },
  onGestureEditorQuery(query) {
    if (state.gestureEdit) state.gestureEdit.query = query;
  },
  onGestureApply() {
    const edit = state.gestureEdit;
    if (!edit || !canEdit()) return;
    try {
      const result = applyGestureEditor(reference(), state.target, edit);
      if (!result.changed) {
        edit.notice = msg('app.modules.gestureUnchanged');
        renderModules();
        return;
      }
      state.target = result.target;
      state.gestureEdit = null;
      state.moduleError = null;
      state.report = null;
      state.simulation = null;
      renderAll();
      document.getElementById(`ges-${edit.config}-${edit.slot}-edit`)?.focus();
    } catch (e) {
      edit.error = errorLabel(e);
      renderModules();
    }
  },
  onGestureClear(config, slot) {
    if (!canEdit()) return;
    MODULE_HANDLERS._change(() => clearGesture(reference(), state.target, config, slot));
  },
  onCombined(config, gestureKey, valueKey) {
    if (!canEdit()) return;
    MODULE_HANDLERS._change(() => applyCombinedValue(reference(), state.target, config, gestureKey, valueKey));
  },
  /** Applique une modification de la cible ; une erreur s'affiche dans l'onglet. */
  _change(fn) {
    try {
      state.target = fn();
      state.gestureEdit = null;
      state.moduleError = null;
      state.report = null;
      state.simulation = null;
      renderAll();
    } catch (e) {
      state.moduleError = errorLabel(e);
      renderModules();
    }
  },
  onRawToggle(open) {
    state.moduleRawOpen = open;
  },
};

/**
 * Onglet Modules, reconstruit à chaque rendu : le focus est rendu à l'élément
 * de même identifiant (curseur, case, bouton) pour ne pas perdre la place.
 */
function renderModules() {
  const container = $('#view-modules');
  const ref = reference();
  if (!ref || !state.target) return;
  const usable = moduleConfigEntries(ref).some((e) => e.index === state.moduleConfig && e.info);
  if (!usable) state.moduleConfig = defaultModuleConfig(ref);
  const active = document.activeElement;
  const focusedId = active && container.contains(active) ? active.id : null;
  const changed = changedRecordsByArea(differences(), 'moduleConfig');
  replace(
    container,
    moduleScreenView({
      reference: ref,
      target: state.target,
      configIndex: state.moduleConfig,
      tab: state.moduleTab,
      editable: canEdit(),
      busy: state.busy,
      chosenTicks: state.moduleTicks.get(state.moduleConfig) ?? null,
      error: state.moduleError,
      changed,
      rawView: state.debug ? modulesView({ profile: state.target, changed }) : null,
      rawOpen: state.moduleRawOpen,
      gestureGroup: state.moduleGestureGroup,
      gestureEdit: state.gestureEdit?.config === state.moduleConfig ? state.gestureEdit : null,
      handlers: MODULE_HANDLERS,
      debug: state.debug,
    }),
  );
  for (const sel of ['#module-tabs', '#module-gesture-tabs']) {
    const tabs = $(sel);
    if (tabs) setupTabsKeyboard(tabs);
  }
  if (focusedId) document.getElementById(focusedId)?.focus();
}

function renderLayerTabs() {
  const tabs = $('#layer-tabs');
  const changed = changedRecordsByArea(differences(), 'layer');
  replace(
    tabs,
    state.target.layers.map(({ index }) => {
      const entry = state.target.layerList.entries.find((e) => e.index === index);
      const sel = index === state.layer;
      const n = changed.get(index)?.size ?? 0;
      return h(
        'button',
        {
          type: 'button',
          role: 'tab',
          'aria-selected': String(sel),
          tabindex: sel ? '0' : '-1',
          'aria-controls': 'keymap-grid',
          class: 'with-icon',
          title: !state.debug ? null : entry ? t('app.keymap.layerId', { name: formatListName(entry.name) }) : t('app.keymap.layerNotListed'),
          dataset: { layer: String(index) },
          onclick: () => selectLayer(index),
        },
        withIcon('layers', n ? `${t('app.keymap.layer', { index })} ${t('app.keymap.layerChanges', { count: n })}` : t('app.keymap.layer', { index })),
      );
    }),
  );
}

// Coordonnées du plateau en pourcentage (le dessin suit la largeur disponible).
const pctX = (v) => `${((v / BOARD.width) * 100).toFixed(3)}%`;
const pctY = (v) => `${((v / BOARD.height) * 100).toFixed(3)}%`;
const boxStyle = ({ x, y, w, h: ht }) => ({ left: pctX(x), top: pctY(y), width: pctX(w), height: pctY(ht) });

// Libellé centré à la hauteur du libellé de NayaFlow pour ce contour.
const labelStyle = (k) => ({ top: `${(k.labelY * 100).toFixed(1)}%` });

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

/**
 * Icône d'action dans `el` (`{ id, layer }`), ou rien (`null`). L'icône en
 * place est notée dans `data-icon` : elle n'est redessinée que si elle change,
 * et retirée explicitement (un SVG n'a pas de texte, `setText` ne la verrait pas).
 */
function setIcon(el, info) {
  // La langue fait partie de la clé : l'icône est redessinée (textes compris) au changement de langue.
  const key = info ? `${getLocale()}:${info.id}:${info.layer ?? ''}` : null;
  if ((el.dataset.icon ?? null) === key) return;
  if (key === null) {
    delete el.dataset.icon;
    el.replaceChildren();
  } else {
    el.dataset.icon = key;
    el.replaceChildren(actionIconContent(info));
  }
}

function setAttr(el, name, value) {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

/*
 * Plateau : la géométrie ne change jamais, il est donc construit une seule fois
 * (74 boutons, contours SVG, emplacements de modules) puis mis à jour en place
 * par `renderKeymap`. Le défilement horizontal et le focus sont ainsi conservés.
 * `board` = { root, keys: Map<index, { btn, main, base }>, slots: Map<index, { el, value }>, modules, rows }.
 */
let board = null;

function buildBoard() {
  const keys = new Map();
  const slots = new Map();
  const keyButton = (k) => {
    const main = h('span', { class: 'k-main' });
    const icon = h('span', { class: 'k-icon', hidden: true });
    const hold = h('span', { class: 'k-hold', hidden: true });
    const base = h('span', { class: 'k-base', hidden: true });
    const btn = h(
      'button',
      { type: 'button', class: 'key', style: boxStyle(k), dataset: { key: String(k.index) }, tabindex: '-1', onclick: () => selectKey(k.index) },
      // Deux tracés identiques : l'anneau (sélection, recherche) derrière, la touche devant.
      svg(
        'svg',
        { class: 'k-shape', viewBox: `0 0 ${k.w} ${k.h}`, 'aria-hidden': 'true', focusable: 'false' },
        svg('path', { class: 'k-ring', d: k.path }),
        svg('path', { class: 'k-body', d: k.path }),
      ),
      h('span', { class: 'k-label', style: labelStyle(k), 'aria-hidden': 'true' }, icon, main, hold, base, h('span', { class: 'k-index debug-only' }, hexIndex(k.index))),
    );
    keys.set(k.index, { btn, main, icon, hold, base });
    return btn;
  };
  const moduleSlot = (m) => {
    const value = h('span', {});
    const el = h('span', { class: 'module-slot', style: boxStyle(m), role: 'img' }, value, h('span', { class: 'k-index' }, hexIndex(m.index)));
    slots.set(m.index, { el, value });
    return el;
  };
  // Rangées de modules : libellés mis à jour par `renderKeymap` (changement de langue).
  const rows = MODULE_ROWS.map((r) => ({ r, el: h('span', { class: `module-row${r.inactive ? ' inactive' : ''}`, style: boxStyle(r), 'aria-hidden': 'true' }, r.name) }));
  const modules = h(
    'div',
    { class: 'board-modules debug-only', role: 'group', 'aria-label': t('app.keymap.moduleSlotsLabel') },
    rows.map(({ el }) => el),
    MODULE_SLOTS.map(moduleSlot),
  );
  const root = h(
    'div',
    { class: 'board-scroll' },
    h(
      'div',
      { class: 'board', style: { aspectRatio: `${BOARD.width} / ${BOARD.height}` } },
      modules,
      h('div', { class: 'board-keys', role: 'group', 'aria-label': t('app.keymap.keysLabel') }, KEY_LAYOUT.map(keyButton)),
    ),
  );
  return { root, keys, slots, modules, rows };
}

/**
 * Met à jour une touche du plateau en place (libellés, classes, états, nom accessible).
 * Mode normal : libellé lisible seulement (pas d'index ni d'octets), pas de
 * couleur par catégorie (sauf le gris des touches transparentes ou sans
 * action) ; une touche à double action montre l'appui long sur une 2e ligne.
 */
function updateKeyButton(entry, i, { rec, modified, isFound, baseLabel }) {
  const { btn, main: mainEl, icon: iconEl, hold: holdEl, base: baseEl } = entry;
  const debug = state.debug;
  const pos = debug ? describePosition(i) : describePlace(i);
  if (!rec) {
    btn.disabled = true;
    btn.className = 'key cat-unknown';
    setText(mainEl, t('app.keymap.missing'));
    mainEl.hidden = false;
    setIcon(iconEl, null);
    iconEl.hidden = true;
    holdEl.hidden = true;
    baseEl.hidden = true;
    setAttr(btn, 'aria-pressed', null);
    setAttr(btn, 'aria-label', debug ? t('app.keymap.missingLabelDebug', { index: hexIndex(i), pos }) : t('app.keymap.missingLabel', { pos }));
    setAttr(btn, 'title', `${debug ? `${hexIndex(i)} · ${pos}` : pos}\n${t('app.keymap.missingTitle')}`);
    return;
  }
  const d = decodeAction(actionOf(rec));
  const cat = actionCategory(d);
  const { main, sub } = debug ? shortActionLabel(d) : { main: '', sub: '' };
  const plain = debug ? null : plainActionLabel(d);
  const shown = debug ? main : plain.main;
  // Icône de la tuile correspondante (Vol+, →, couche…) à la place du texte, qui reste dans le nom accessible et l'infobulle.
  // Mode debug : pas d'icône, le libellé reste visible.
  const icon = actionIconInfo(d, { debug });
  const holdIcon = holdIconInfo(d, { debug });
  // Raccourci reconnu (Ctrl+C…) : « Copier (Ctrl+C) » dans le nom accessible et l'infobulle.
  const named = icon?.shortcut && cat === 'key' ? `${icon.shortcut.label} (${plain.main})` : null;
  // Libellés longs (« KP_ASTERISK », « Ctrl+Maj+Tab ») : police réduite pour tenir dans la touche.
  const length = [...shown].length;
  const size = icon ? ' k-has-icon' : length > 7 ? ' k-long2' : length > 4 ? ' k-long' : '';
  // Mode normal : pas de couleur par catégorie, sauf le gris (transparente, aucune action) et l'alerte (action inconnue).
  const shownCat = debug || cat === 'trans' || cat === 'none' || cat === 'unknown' ? cat : 'key';
  btn.disabled = false;
  btn.className = `key cat-${shownCat}${size}${modified ? ' modified' : ''}${isFound ? ' found' : ''}`;
  setText(mainEl, shown);
  mainEl.hidden = Boolean(icon);
  setIcon(iconEl, icon);
  iconEl.hidden = !icon;
  holdEl.hidden = debug || !plain.hold;
  // Appui long sur une couche : « ⤓ » puis l'icône des couches et le numéro.
  setIcon(holdEl, holdIcon);
  if (!holdIcon) setText(holdEl, debug || !plain.hold ? '' : plain.hold);
  baseEl.hidden = baseLabel === null;
  setText(baseEl, baseLabel === null ? '' : `⌂ ${baseLabel}`);
  setAttr(btn, 'aria-pressed', String(state.selectedKey === i));
  const baseLine = baseLabel !== null ? t('app.keymap.stateBase', { label: baseLabel }) : null;
  const states = [baseLine, modified ? t('app.keymap.stateModified') : null, isFound ? t('app.keymap.stateFound') : null]
    .filter(Boolean)
    .map((s) => `, ${s}`)
    .join('');
  if (!debug) {
    // Nom accessible : d'abord le libellé visible (WCAG 2.5.3), puis la place et l'action complète.
    const label = named
      ? [named, pos].join(', ')
      : (plain.main && plain.main !== plain.full ? [plain.main, pos, plain.full] : [plain.main || plain.full, pos]).join(', ');
    setAttr(btn, 'aria-label', `${label}${states}`);
    setAttr(btn, 'title', `${pos}\n${named ?? plain.full}${baseLine !== null ? `\n${baseLine}` : ''}`);
    return;
  }
  // Nom accessible : d'abord le libellé visible (WCAG 2.5.3), puis index,
  // position, catégorie et action complète, rappel de la couche 0, états.
  setAttr(btn, 'aria-label', `${t('app.keymap.keyLabelDebug', { main, index: hexIndex(i), pos, category: CATEGORY_NAMES[cat], action: d.label })}${states}`);
  setAttr(
    btn,
    'title',
    `${hexIndex(i)} · ${pos}\n${d.label}${sub ? ` (${sub})` : ''} · ${CATEGORY_NAMES[cat]}` +
      `${baseLine !== null ? `\n${baseLine}` : ''}\n${toHex(rec.raw)}`,
  );
}

function updateModuleSlot({ el, value }, m, rec, modified) {
  const text = rec ? moduleSlotValue(rec.value) : t('app.keymap.slotMissing');
  const short = !rec ? '—' : rec.value === 0 ? '∅' : rec.value === 0x78 ? '↥' : `C${rec.value}`;
  const label = t(m.hypothesis ? 'app.keymap.slotLabelAssumed' : 'app.keymap.slotLabel', {
    index: hexIndex(m.index),
    name: moduleSlotName(m.index),
    side: SIDE_NAMES[m.side],
    value: text,
  });
  el.className = `module-slot${m.hypothesis ? ' inactive' : ''}${rec && modified ? ' modified' : ''}`;
  setText(value, short);
  setAttr(el, 'aria-label', label);
  setAttr(el, 'title', t('app.keymap.slotTitle', { label }));
}

/**
 * Tabulation itinérante : une seule touche a `tabindex=0` (celle qui a le
 * focus, sinon la touche sélectionnée, sinon la première disponible), les
 * autres `-1` ; Tab entre et sort du plateau en un pas, les flèches s'y déplacent.
 */
function setRovingKey(index) {
  if (!board) return;
  for (const [i, { btn }] of board.keys) {
    const tabindex = i === index ? '0' : '-1';
    if (btn.getAttribute('tabindex') !== tabindex) btn.setAttribute('tabindex', tabindex);
  }
}

function syncRovingKey() {
  const usable = (i) => i !== null && i !== undefined && board.keys.has(i) && !board.keys.get(i).btn.disabled;
  const active = document.activeElement?.closest?.('button.key[data-key]');
  const focused = active && board.root.contains(active) ? Number(active.dataset.key) : null;
  const first = KEY_LAYOUT.find((k) => usable(k.index))?.index ?? null;
  setRovingKey([focused, state.selectedKey].find(usable) ?? first);
}

function renderKeymap() {
  const grid = $('#keymap-grid');
  renderFindControls();
  if (!state.target) return;
  if (!board || !grid.contains(board.root)) {
    board = buildBoard();
    replace(grid, board.root);
  }
  const layer = state.target.layer(state.layer);
  const changed = changedRecordsByArea(differences(), 'layer').get(state.layer) ?? new Set();
  const byIndex = new Map((layer?.records ?? []).map((r) => [r.index, r]));
  // Rappel de la couche 0 sur les autres couches, pour se repérer.
  const base = state.layer !== 0 ? new Map((state.target.layer(0)?.records ?? []).map((r) => [r.index, r])) : null;
  const found = state.findMode && state.found && state.layer === 0 ? new Set(state.found.positions) : new Set();
  for (const k of KEY_LAYOUT) {
    const i = k.index;
    const baseRec = base?.get(i);
    updateKeyButton(board.keys.get(i), i, {
      rec: byIndex.get(i),
      modified: changed.has(i),
      isFound: found.has(i),
      baseLabel: baseRec ? baseKeyLabel(decodeAction(actionOf(baseRec))) : null,
    });
  }
  setAttr(board.root.querySelector('.board-keys'), 'aria-label', t(state.debug ? 'app.keymap.keysLabelDebug' : 'app.keymap.keysLabel'));
  setAttr(board.modules, 'aria-label', t('app.keymap.moduleSlotsLabel'));
  for (const { r, el } of board.rows) setText(el, String(r.name));
  for (const m of MODULE_SLOTS) {
    const rec = byIndex.get(m.index);
    updateModuleSlot(board.slots.get(m.index), m, rec?.kind === 'module-slot' ? rec : null, changed.has(m.index));
  }
  syncRovingKey();
}

/** Libellé de la touche de la couche 0 rappelée par « ⌂ ». */
function baseKeyLabel(d) {
  if (state.debug) return shortActionLabel(d).main;
  const p = plainActionLabel(d);
  return p.main || p.full;
}

const ARROW_DIRECTIONS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** Flèches entre touches, d'après la géométrie (hors mode Trouver, qui capte tout). */
function onKeymapGridKeydown(e) {
  if (state.findMode || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const dir = ARROW_DIRECTIONS[e.key];
  const from = e.target?.closest?.('button.key[data-key]');
  if (!dir || !from || !board) return;
  e.preventDefault();
  // Les touches absentes (boutons désactivés) ne prennent pas le focus : on continue dans la même direction.
  let next = neighborKey(Number(from.dataset.key), dir);
  while (next !== null) {
    const btn = board.keys.get(next)?.btn;
    if (btn && !btn.disabled) {
      setRovingKey(next);
      btn.focus();
      return;
    }
    next = neighborKey(next, dir);
  }
}

/** Un clic ou Tab donne le focus à une touche : elle devient l'arrêt de tabulation. */
function onKeymapGridFocusin(e) {
  const btn = e.target?.closest?.('button.key[data-key]');
  if (btn && board?.root.contains(btn)) setRovingKey(Number(btn.dataset.key));
}

function renderKeymapExtra() {
  if (!state.target) return;
  const layer = state.target.layer(state.layer);
  const changed = changedRecordsByArea(differences(), 'layer').get(state.layer) ?? new Set();
  replace($('#keymap-extra'), keymapExtraView({ layerRecords: layer?.records ?? [], changed }));
}

function renderDetails() {
  const el = $('#key-details');
  renderLibrary();
  if (!state.target || state.selectedKey === null) {
    replace(el, h('p', { class: 'hint' }, t('app.details.none')));
    return;
  }
  const rec = layerRecord(state.target, state.layer, state.selectedKey);
  if (!rec) {
    replace(el, h('p', { class: 'hint' }, state.debug ? t('app.details.missingDebug', { index: hexIndex(state.selectedKey) }) : t('app.details.missing')));
    return;
  }
  const refRec = layerRecord(reference(), state.layer, state.selectedKey);
  const modified = Boolean(refRec && toHex(refRec.raw) !== toHex(rec.raw));
  const focusedId = document.activeElement?.id;
  const picker = currentPicker();
  if (state.pickerSlot === 'hold' && !holdAvailable(picker)) state.pickerSlot = 'tap';
  const d = decodeAction(actionOf(rec));
  replace(
    el,
    keyFactsView({ layer: state.layer, record: rec, refRecord: refRec, debug: state.debug }),
    canEdit()
      ? [
          keyPickerView({
            picker,
            activeSlot: state.pickerSlot,
            layer: state.layer,
            currentLabel: state.debug ? d.label : plainActionLabel(d).main || plainActionLabel(d).full,
            modified,
            locked: actionsLocked(),
            error: state.pickerError,
            debug: state.debug,
            onSelectSlot: onPickerSlot,
            onClearSlot: onPickerClear,
            onToggleModifier: onPickerModifier,
            onSpecial: onPickerSpecial,
            onRevert: revertKey,
          }),
          state.debug
            ? h(
                'details',
                { class: 'detailed-editor debug-only', open: state.detailedEditorOpen, ontoggle: (e) => (state.detailedEditorOpen = e.target.open) },
                h('summary', {}, t('app.details.detailedEditor')),
                editorView(),
              )
            : null,
        ]
      : [
          modified ? h('button', { type: 'button', id: 'ed-revert-key', class: 'with-icon', onclick: revertKey, disabled: actionsLocked() }, withIcon('revert', t('app.details.revert'))) : null,
          h(
            'p',
            { class: 'hint' },
            state.busy ? t('app.details.busy') : state.debug ? t('app.details.readOnlyDebug') : t('app.details.readOnly'),
          ),
        ],
  );
  if (focusedId && (focusedId.startsWith('ed-') || focusedId.startsWith('kp-'))) document.getElementById(focusedId)?.focus();
}

/** Raison pour laquelle aucune tuile n'est utilisable (ou null). */
function libraryDisabledReason() {
  if (!state.target) return t('app.library.noProfile');
  if (state.selectedKey === null) return t('app.library.chooseKey');
  if (!layerRecord(state.target, state.layer, state.selectedKey)) return t('app.library.missing');
  if (state.busy) return t('app.library.busy');
  if (!canEdit()) return t('app.library.readOnly');
  return null;
}

function libraryProps() {
  return {
    catalog: libraryCatalog(),
    tab: state.libraryTab,
    query: state.libraryQuery,
    closed: state.libraryClosed,
    picker: currentPicker() ?? { supported: false, tap: null, mods: [], hold: null },
    activeSlot: state.pickerSlot,
    ctx: editorCtx(),
    disabledReason: libraryDisabledReason(),
    debug: state.debug,
    onTab: (key, { focus }) => {
      state.libraryTab = key;
      state.libraryQuery = '';
      renderLibrary();
      if (focus) $(`#lib-tab-${key}`)?.focus();
    },
    onQuery: (q) => {
      state.libraryQuery = q;
      // Seul le corps est redessiné : le champ garde le focus et le curseur.
      $('#lib-panel')?.replaceWith(libraryBodyView(libraryProps()));
      for (const tab of document.querySelectorAll('#action-library [role="tab"]')) tab.setAttribute('aria-selected', String(!q.trim() && tab.id === `lib-tab-${state.libraryTab}`));
    },
    onTile: onPickerTile,
    onToggleGroup: (key, open) => {
      if (open) state.libraryClosed.delete(key);
      else state.libraryClosed.add(key);
    },
  };
}

/** Bibliothèque d'actions : redessinée en gardant le focus (même tuile, même onglet) et le défilement. */
function renderLibrary() {
  const el = $('#action-library');
  if (!el) return;
  el.hidden = !state.target;
  if (!state.target) return;
  const active = document.activeElement;
  const tileId = el.contains(active) ? active?.dataset?.tile : null;
  const focusId = el.contains(active) ? active?.id : null;
  const body = $('#lib-panel');
  const scroll = body ? body.scrollTop : 0;
  replace(el, actionLibraryView(libraryProps()));
  const nextBody = $('#lib-panel');
  if (nextBody) nextBody.scrollTop = scroll;
  if (tileId) {
    const tile = el.querySelector(`[data-tile="${CSS.escape(tileId)}"]`);
    if (tile) {
      for (const b of el.querySelectorAll('button.tile[data-tile]')) b.setAttribute('tabindex', b === tile ? '0' : '-1');
      tile.focus();
    }
  } else if (focusId) document.getElementById(focusId)?.focus();
}

function editorView() {
  const ed = state.editor;
  if (!ed) return null;
  return actionEditorView({
    ed,
    kinds: kindsForLayer(state.layer),
    layerIndices: state.target.layerIndices,
    query: state.editorQuery,
    error: state.editorError,
    idPrefix: 'ed',
    title: t('app.editor.title'),
    ariaLabel: t('app.editor.ariaLabel'),
    submitLabel: t('app.editor.submit'),
    footnote: t('app.editor.footnote'),
    unsupportedText: t(state.debug ? 'app.editor.unsupportedDebug' : 'app.editor.unsupported'),
    debug: state.debug,
    onUpdate: (patch) => {
      Object.assign(state.editor, patch);
      state.editorError = null;
      renderDetails();
    },
    onPatch: (patch) => {
      Object.assign(state.editor, patch);
      state.editorError = null;
    },
    onQuery: (q) => {
      state.editorQuery = q;
    },
    onSubmit: applyEditor,
  });
}

/** Nom lisible d'une config de module (« Touch »), pour la liste des modifications. */
function moduleNameOf(index) {
  const entry = reference()?.moduleConfigList.entries.find((e) => e.index === index);
  return (entry && moduleTypeInfo(entry.b2)?.name) ?? t('app.modules.config', { index });
}

function renderBackup() {
  const ref = reference();
  $('#backup').hidden = !ref;
  if (!ref) return;
  const locked = actionsLocked();
  const dirty = isDirty();
  $('#btn-export').disabled = locked;
  $('#btn-export-target').hidden = !dirty;
  $('#btn-export-target').disabled = locked;
  $('#btn-revert').disabled = locked || !dirty;
  const input = $('#input-import');
  input.disabled = locked;
  input.closest('.file-button').classList.toggle('disabled', locked);
}

function renderFlash() {
  const ref = reference();
  // Le rapport d'un flash en échec reste visible même si la relecture a échoué.
  $('#flash').hidden = !ref && !state.report;
  renderChangesButton();
  if (!ref) {
    $('#flash-plan').replaceChildren();
    $('#btn-flash').disabled = true;
    $('#chk-simulate').disabled = true;
    replace($('#flash-report'), state.report ? flashReportView(state.report, state.debug) : null);
    return;
  }
  const info = planInfo();
  const dirty = isDirty();
  const summary = state.debug ? [] : changeSummary(differences(), { reference: ref, target: state.target, moduleName: moduleNameOf });
  replace($('#flash-plan'), planView({ dirty, ...info, summary, debug: state.debug }));
  const simulate = simulateChecked();
  const btn = $('#btn-flash');
  // Icône et libellé : « Simuler » ou « Écrire sur le clavier… » (remplacés seulement s'ils changent).
  const label = t(simulate ? 'app.flash.simulateButton' : 'app.flash.writeButton');
  setIconLabel(btn, simulate ? 'simulate' : 'write', label);
  btn.className = `with-icon ${simulate ? 'primary' : 'danger'}`;
  const writable = state.session?.canWrite() ?? false;
  btn.disabled = actionsLocked() || !info.plan.length || info.errors.length > 0 || (!simulate && !writable);
  $('#chk-simulate').disabled = actionsLocked();
  const report = $('#flash-report');
  const parts = [];
  if (!simulate && !writable) {
    parts.push(
      h(
        'p',
        { class: 'notice' },
        t(state.debug ? 'app.flash.cannotWriteDebug' : 'app.flash.cannotWrite'),
      ),
    );
  }
  if (state.simulation) parts.push(simulationView(state.simulation, state.debug));
  if (state.report) parts.push(flashReportView(state.report, state.debug));
  replace(report, parts);
}

// ---------------------------------------------------------------------------
// Tiroir « Modifications à écrire » et panneau « Appareil »
// ---------------------------------------------------------------------------

const changesDrawerOpen = () => !$('#changes-drawer').hidden;

/** Sous 900 px, le tiroir recouvre la zone principale (voir styles.css). */
const DRAWER_OVERLAY_QUERY = '(max-width: 900px)';

/** Le dernier flash s'est-il mal terminé ? (rapport en échec) */
const flashFailed = () => Boolean(state.report && !state.report.ok);

/**
 * Bouton « Modifications (n) » de la barre du haut : n = nombre de
 * différences avec la lecture (`differences()`), pas de commandes du plan.
 * Neutre quand n = 0 mais actif tant que le contenu du tiroir est visible :
 * le rapport d'un flash en échec doit rester accessible. Un flash en échec
 * est signalé sur le bouton (style d'alerte et mention « échec de l'écriture »).
 */
function renderChangesButton() {
  const btn = $('#btn-changes');
  const n = differences().length;
  const available = !$('#flash').hidden;
  const failed = flashFailed();
  setText($('#changes-count'), String(n));
  btn.disabled = !available;
  btn.classList.toggle('has-changes', n > 0 && !failed);
  btn.classList.toggle('has-failure', failed);
  $('#changes-alert').hidden = !failed;
  btn.setAttribute('aria-expanded', String(changesDrawerOpen()));
  // Plus rien à montrer (déconnexion) : le tiroir se ferme.
  if (!available && changesDrawerOpen()) closeChangesDrawer({ restoreFocus: false });
}

/**
 * Tiroir en superposition (écran étroit) : la zone principale et le rail,
 * recouverts, deviennent inertes tant qu'il est ouvert.
 */
function syncDrawerInert() {
  const cover = changesDrawerOpen() && window.matchMedia(DRAWER_OVERLAY_QUERY).matches;
  for (const el of [$('#main'), $('.rail')]) el.inert = cover;
}

function openChangesDrawer() {
  // Comme avant un dialogue : le mode Trouver ne doit pas capter la saisie dans le tiroir.
  exitFindMode();
  const drawer = $('#changes-drawer');
  drawer.hidden = false;
  $('#btn-changes').setAttribute('aria-expanded', 'true');
  syncDrawerInert();
  drawer.focus();
}

/**
 * Ferme le tiroir. Focus : sur le bouton « Modifications » s'il est actif,
 * sinon sur la zone principale. Fermeture automatique (`restoreFocus: false`) :
 * seulement si le focus était dans le tiroir ou perdu (sur `body`).
 */
function closeChangesDrawer({ restoreFocus = true } = {}) {
  const drawer = $('#changes-drawer');
  if (drawer.hidden) return;
  const active = document.activeElement;
  const focusLost = drawer.contains(active) || !active || active === document.body;
  drawer.hidden = true;
  syncDrawerInert();
  const btn = $('#btn-changes');
  btn.setAttribute('aria-expanded', 'false');
  if (restoreFocus || focusLost) (btn.disabled ? $('#main') : btn).focus();
}

function onChangesToggle() {
  if (changesDrawerOpen()) closeChangesDrawer();
  else openChangesDrawer();
}

/**
 * Échap ferme le tiroir où que soit le focus, sauf si un dialogue est ouvert
 * ou si la touche a déjà été traitée (panneau « Appareil », mode Trouver).
 */
function onDocumentKeydown(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || !changesDrawerOpen()) return;
  if (document.querySelector('dialog[open]')) return;
  e.preventDefault();
  closeChangesDrawer();
}

/**
 * Panneau « Appareil » (`<details>`) : fermé par Échap (focus rendu au
 * résumé), par un clic ailleurs ou quand le focus passe à un élément hors du panneau.
 */
function setupDevicePanel() {
  const details = $('#device');
  details.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !details.open) return;
    e.preventDefault();
    details.open = false;
    details.querySelector('summary').focus();
  });
  document.addEventListener('click', (e) => {
    if (details.open && !details.contains(e.target)) details.open = false;
  });
  // `relatedTarget` nul (clic sur du texte du panneau, fenêtre quittée) : le panneau reste ouvert.
  details.addEventListener('focusout', (e) => {
    if (details.open && e.relatedTarget && !details.contains(e.relatedTarget)) details.open = false;
  });
}

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

/**
 * Flèches entre onglets (tabulation itinérante). Orientation lue sur la liste :
 * haut/bas si `aria-orientation="vertical"` (rail des vues), gauche/droite sinon.
 */
function setupTabsKeyboard(tablist) {
  tablist.addEventListener('keydown', (e) => {
    const vertical = tablist.getAttribute('aria-orientation') === 'vertical';
    const [prevKey, nextKey] = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
    if (![prevKey, nextKey, 'Home', 'End'].includes(e.key)) return;
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === nextKey ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].click();
    tablist.querySelectorAll('[role="tab"]')[next]?.focus();
  });
}

function showSupportNotice() {
  const el = $('#serial-support');
  if (isWebSerialAvailable() && window.isSecureContext) {
    el.hidden = true;
    return;
  }
  // Cause détectée d'abord, puis les trois conditions.
  let cause;
  if (location.protocol === 'file:') cause = msg('app.support.file');
  else if (!window.isSecureContext) cause = msg('app.support.insecure');
  else cause = msg('app.support.noSerial');
  // Texte écrit ici : la traduction du HTML statique ne doit plus le remplacer.
  delete el.dataset.i18n;
  setLiveText('#serial-support', () => t('app.support.notice', { cause }));
  el.classList.add('bad');
  el.hidden = false;
}

function init() {
  // Langue avant tout rendu : le HTML statique et les vues sont écrits dans cette langue.
  setLocale(preferredLocale());
  // Icônes des boutons du HTML statique (avant les traductions, qui ne touchent que les libellés).
  decorateButtonIcons(document);
  replace($('#locale-picker'), ...localePickerView(getLocale(), chooseLocale));
  $('#locale-picker').addEventListener('keydown', onLocaleKeydown);
  applyLocale();
  onLocaleChange(onLocaleChanged);
  renderStatus();
  showSupportNotice();
  $('#btn-connect').addEventListener('click', onConnect);
  $('#btn-demo').addEventListener('click', onDemo);
  $('#btn-disconnect').addEventListener('click', onDisconnectClick);
  $('#btn-reread').addEventListener('click', onReread);
  $('#btn-export').addEventListener('click', onExport);
  $('#btn-export-target').addEventListener('click', onExportTarget);
  $('#input-import').addEventListener('change', onImport);
  $('#btn-revert').addEventListener('click', onRevert);
  // État initial imposé (certains navigateurs restaurent les cases au rechargement) :
  // simulation décochée, sauvegarde avant flash selon le réglage mémorisé.
  applyFlashOptions({ type: 'init', storedAutoBackup: loadAutoBackupSetting(safeLocalStorage()) });
  $('#chk-simulate').addEventListener('change', renderFlash);
  // Stockage refusé : le choix vaut pour cette page seulement.
  $('#chk-auto-backup').addEventListener('change', (e) => saveAutoBackupSetting(safeLocalStorage(), e.target.checked));
  $('#btn-flash').addEventListener('click', onFlashClick);
  $('#btn-flash-confirm').addEventListener('click', onFlashConfirm);
  $('#btn-find').addEventListener('click', onFindToggle);
  $('#debug-toggle').addEventListener('change', onDebugToggle);
  // Thème mémorisé : boutons construits avec le choix actif (l'attribut de <html> est déjà posé par le <head>).
  const themeChoice = loadThemeSetting(safeLocalStorage());
  replace($('#theme-picker'), ...themePickerView(themeChoice, chooseTheme));
  applyTheme(themeChoice);
  $('#theme-picker').addEventListener('keydown', onThemeKeydown);
  // Choix fait dans un autre onglet (ou stockage vidé : key null) : on le reprend ici.
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_SETTING_KEY || e.key === null) applyTheme(loadThemeSetting(safeLocalStorage()));
    if (e.key === LOCALE_SETTING_KEY || e.key === null) setLocale(preferredLocale());
  });
  $('#btn-copy-log').addEventListener('click', async () => {
    const count = logEntries.length;
    const ok = await copyText(logText());
    if (ok) {
      setLiveText('#log-status', () => t('app.log.copied', { count }));
      return;
    }
    // Presse-papiers refusé : on sélectionne le journal pour une copie manuelle.
    $('#log-panel').open = true;
    $('#log').textContent = logText();
    const selected = selectContents($('#log'));
    setLiveText('#log-status', () => t(selected ? 'app.log.copyRefusedSelected' : 'app.log.copyRefused'));
  });
  $('#btn-clear-log').addEventListener('click', () => {
    logEntries.length = 0;
    $('#log').textContent = '';
    setLiveText('#log-status', () => t('app.log.cleared'));
  });
  for (const v of VIEWS) {
    $(`#tab-${v}`).addEventListener('click', () => {
      if (v !== 'keymap') exitFindMode();
      // Chaque vue s'ouvre en haut de la zone principale (qui défile seule).
      if (state.view !== v) $('#main').scrollTop = 0;
      state.view = v;
      renderProfile();
    });
  }
  $('#btn-changes').addEventListener('click', onChangesToggle);
  $('#btn-changes-close').addEventListener('click', () => closeChangesDrawer());
  document.addEventListener('keydown', onDocumentKeydown);
  window.matchMedia(DRAWER_OVERLAY_QUERY).addEventListener('change', syncDrawerInert);
  setupDevicePanel();
  setupTabsKeyboard($('#view-tabs'));
  setupTabsKeyboard($('#layer-tabs'));
  $('#keymap-grid').addEventListener('keydown', onKeymapGridKeydown);
  $('#keymap-grid').addEventListener('focusin', onKeymapGridFocusin);

  window.addEventListener('beforeunload', (e) => {
    if (state.session?.busy || state.busy || isDirty()) {
      // `preventDefault()` est la forme standard. `returnValue = ''` est déprécié mais
      // reste nécessaire à Chrome/Edge < 119, les seuls navigateurs ciblés (Web Serial).
      e.preventDefault();
      e.returnValue = '';
    }
  });
  renderAll();
}

init();
