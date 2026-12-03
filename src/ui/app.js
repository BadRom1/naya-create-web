/**
 * @module ui/app
 *
 * Page controller: connection (Web Serial or demo mode), read, editing of the
 * keymap and module settings, backup, plan and flash, log.
 *
 * Rules:
 * - the reference is always `session.profile` (last read of the keyboard);
 *   the target (`state.target`) is what the user wants to write; the plan is
 *   always `diffToWritePlan(session.profile, target)`;
 * - no port is opened without a click on "Connect the Create Left" (no `getPorts()`);
 * - every action button is disabled during an operation;
 * - "Find a key" mode sends nothing to the keyboard: it
 *   listens to keys received by the browser and only highlights the grid;
 * - every user edit of the target goes through `commitTarget(next, label)`,
 *   which records it in the edit history (undo / redo); the history is
 *   cleared whenever the reference changes (read, re-read, flash, disconnect);
 * - debug mode (`state.debug`, stored in local storage, off by default):
 *   `debug` class on <body> for static HTML (`.debug-only`, `.normal-only`),
 *   and `debug` passed to views for what is built in JS. Without it, the page
 *   only shows what is needed to modify the keyboard.
 */

import { toHex } from '../protocol/bytes.js';
import { BEHAVIOUR, actionOf, decodeAction, doubleTapTermOf } from '../protocol/records.js';
import { PlanError, adoptDeviceSecondSlots, compareProfiles, diffToWritePlan, fromBackup, secondSlotIndex, toBackup } from '../model/profile.js';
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
import { changeGroups } from './change-summary.js';
import { probeCopyText, probeSummaryLines } from './macro-probe.js';
import { EditHistory, commitEdit, historyShortcut, isMacPlatform, stepLabel } from './edit-history.js';
import { KEY_MODIFIERS, buildAction, editorStateFromAction, kindsForLayer } from './editor-model.js';
import { actionEditorView } from './action-editor.js';
import {
  applyDoubleTile,
  applyTapHoldTile,
  applyTile,
  assignKeyPair,
  assignKeyPicker,
  clearSlot,
  clearTapHold,
  doubleTapAvailable,
  doubleTapOf,
  keyDelayOf,
  doubleTileStatus,
  holdAvailable,
  keyRecords,
  mainActionOf,
  pickerCatalog,
  pickerFromAction,
  setSpecial,
  tapHoldAvailable,
  tapHoldTileStatus,
  tileDropStatus,
  toggleDoubleModifier,
  toggleHoldModifier,
  toggleModifier,
  toggleTapHoldModifier,
} from './action-picker-model.js';
import { actionLibraryView, keyPickerView, libraryBodyView } from './action-picker-view.js';
import { closeHintPopover, focusQuietly } from './hint-popover.js';
import { actionIconContent, actionIconInfo, actionParts, comboView, holdIconInfo } from './action-icons.js';
import { decorateButtonIcons, setIconLabel, withIcon } from './button-icons.js';
import { BOARD, KEY_LAYOUT, MODULE_ROWS, MODULE_SLOTS, SIDE_NAMES, describePlace, describePosition, neighborKey } from './layout.js';
import { findKeyPositions, findMessage, shouldInterceptFindKey, usageForCode, usagesForCode } from './keycodes.js';
import { deviceBriefView, deviceInfoView, deviceSummaryView, flashReportView, keyFactsView, keymapExtraView, ledView, modulesView, planView, simulationView } from './views.js';
import {
  applyCombinedValue,
  applyGestureEditor,
  applySetting,
  defaultModuleConfig,
  gestureModel,
  openGestureEditor,
  moduleConfigEntries,
  resetRecord,
  restoreGesture,
} from './module-editor-model.js';
import { moduleScreenView } from './module-view.js';
import { restoreGestureHover } from './gesture-illustration.js';
import {
  applyGestureInvert,
  applyGestureTile,
  clearGestureSlot,
  gestureContext,
  gestureEditStep,
  gestureHalfName,
  gestureNavigation,
  resolveGestureSelection,
  gesturePickerCatalog,
  gesturePickerOf,
  gestureTileStatus,
  isCurrentGestureTile,
  NO_GESTURE_PICKER,
  toggleGestureModifier,
} from './gesture-picker-model.js';
import { moduleTypeInfo } from '../model/module-settings.js';
import { allLedIndices, applyLayerEffect, applyLedColor, applyLedColorToAllMaps, applyLedOff, applyLedOffToAllMaps, resetLayerEffect, resetLeds } from './led-editor-model.js';
import { DEFAULT_LED_COLOR, ledScreenView } from './led-view.js';
import { nextThemeChoice, syncThemePicker, themePickerView } from './theme-picker.js';
import { localePickerView, nextLocaleChoice, syncLocalePicker } from './locale-picker.js';
import { applyStaticTranslations } from './i18n-dom.js';
import {
  afterChangesDialogClose,
  closeChangesDialog,
  isDialogOpen,
  mirrorMessage,
  openChangesDialog,
  setupChangesDialogClose,
  shouldReopenChangesDialog,
  syncChangesDialogLock,
} from './changes-dialog.js';
import { errorMessage, getLocale, localizedError, msg, onLocaleChange, resolveLocale, setLocale, t } from '../i18n/index.js';

const LOG_MAX_LINES = 5000;

/** Text shown only in debug mode, inside a status line or a message. */
const dbg = (text) => h('span', { class: 'debug-only' }, text);

/** Text shown only in normal mode (short version of a technical text). */
const plainOnly = (text) => h('span', { class: 'normal-only' }, text);

/** Text recomputed on every render (message parameter, error shown by a view). */
const lazy = (fn) => ({ toString: fn });

/** Error shown by a view: re-translated on every render. */
const errorLabel = (e) => lazy(() => errorText(e));

/** Top-level views, one per rail tab (`#tab-<view>` → `#view-<view>`). */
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
  pickerSlot: 'tap', // selector's active slot: 'tap' | 'hold' | 'double' (double tap) | 'tapHold' (tap-hold)
  pickerError: null,
  libraryTab: 'basic',
  libraryQuery: '',
  libraryClosed: new Set(), // collapsed groups ('tab:group')
  detailedEditorOpen: false, // "Detailed editor" block (debug mode)
  busy: false,
  disconnected: false,
  report: null,
  simulation: null,
  findMode: false,
  found: null, // { code, usage, positions }: last find-mode result
  moduleConfig: null, // displayed module config (list index)
  moduleTab: 'settings', // 'settings' | 'gestures'
  moduleTicks: new Map(), // config → chosen tick count (shown while it yields the target angle)
  moduleError: null,
  moduleRawOpen: false,
  moduleGestureGroup: null, // displayed gestures tab (group key)
  gestureEdit: null, // { config, slot, ed, query, error }: old gesture form (« Detailed editor », debug mode)
  gestureSelected: null, // { config, slot }: selected gesture half (Modules tab)
  gestureByGroup: new Map(), // 'config:group' → slot chosen by the user in that gestures group
  gestureError: null,
  gestureDetailOpen: false, // gesture « Detailed editor » block (debug mode)
  gestureLibraryTab: 'basic',
  gestureLibraryQuery: '',
  gestureLibraryClosed: new Set(), // collapsed groups of the gesture library ('tab:group')
  ledMap: null, // displayed LED map (layer index)
  ledSelected: null, // LED selected in the LED tab (index) or null
  ledError: null,
  ledRawOpen: false,
  ledAllColor: DEFAULT_LED_COLOR, // colour chosen in the "Whole keyboard" row of the LED tab
  debug: loadDebugSetting(safeLocalStorage()), // debug mode: full technical detail (otherwise only what is needed to modify the keyboard)
};

// Edit history of the target (undo / redo): see `commitTarget`.
const editHistory = new EditHistory();

// Raw log entries: formatted at display time (in the current locale).
const logEntries = [];
let logRenderPending = false;

// ---------------------------------------------------------------------------
// Derived state
// ---------------------------------------------------------------------------

const reference = () => state.session?.profile ?? null;

// Profiles are never mutated in place (each edit creates a new profile):
// the comparison is cached as long as the pair is the same.
let diffCache = { ref: null, target: null, diffs: [] };

/** Differences read → target (shared array: do not mutate). */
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

/** Editor shown: writing allowed on this keyboard, or demo mode. */
function canEdit() {
  if (!reference() || !state.target || state.busy || state.disconnected) return false;
  return state.mode === 'demo' || state.session.canWrite();
}

const actionsLocked = () => state.busy || state.disconnected;

// ---------------------------------------------------------------------------
// Edit history (undo / redo)
// ---------------------------------------------------------------------------

/**
 * Single entry point of a user edit: `next` becomes the target and the edit
 * is recorded in the history. `label`: message describing the edit (else
 * derived from the differences, translated at display time). Nothing happens
 * (false) if `next` is the current target or changes nothing in it.
 */
function commitTarget(next, label = null) {
  const prev = state.target;
  if (!commitEdit(editHistory, prev, next, label ?? derivedLabel(prev, next))) return false;
  state.target = next;
  state.report = null;
  state.simulation = null;
  return true;
}

/**
 * Label derived from the differences, translated at display time; computed
 * once per locale (the buttons are re-rendered often).
 */
function derivedLabel(prev, next) {
  let cache = { locale: null, text: '' };
  return lazy(() => {
    if (cache.locale !== getLocale()) cache = { locale: getLocale(), text: stepLabel(prev, next, { moduleName: moduleNameOf }) };
    return cache.text;
  });
}

const canUseHistory = () => Boolean(reference() && state.target) && !actionsLocked();

let historyStatusView = null;

/** New reference (read, re-read, flash, disconnect): history emptied, last announcement removed. */
function resetHistory() {
  editHistory.clear();
  historyStatusView = null;
  const el = $('#history-status');
  if (el) el.textContent = '';
}

/** Announcement in the global `role=status` region (cleared then rewritten: a repeated text is announced again). */
function announceHistory(view) {
  const el = $('#history-status');
  if (!el) return;
  historyStatusView = view;
  el.textContent = '';
  requestAnimationFrame(() => {
    el.textContent = view();
  });
}

/**
 * Undo (`'undo'`) or redo (`'redo'`) the last edit. The view, the tab and the
 * selection (key, LED) are kept if they still exist. True if done.
 */
function stepHistory(direction) {
  if (!canUseHistory()) return false;
  const step = direction === 'undo' ? editHistory.undo() : editHistory.redo();
  if (!step) return false;
  exitFindMode();
  state.target = step.target;
  state.report = null;
  state.simulation = null;
  // Open forms describe the previous target: closed, errors cleared.
  state.gestureEdit = null;
  state.gestureError = null;
  state.editorError = null;
  state.pickerError = null;
  state.ledError = null;
  state.moduleError = null;
  if (!state.target.layer(state.layer)) state.layer = state.target.layerIndices[0] ?? 0;
  if (state.selectedKey !== null && !layerRecord(state.target, state.layer, state.selectedKey)) state.selectedKey = null;
  syncEditorWithSelection();
  fixPickerSlot();
  const action = step.label ?? msg('history.noChange');
  const key = direction === 'undo' ? 'app.history.undone' : 'app.history.redone';
  logEvent('info', msg(key, { action }));
  renderAll();
  announceHistory(() => t(key, { action }));
  return true;
}

function onUndoClick() {
  stepHistory('undo');
  keepHistoryFocus($('#btn-undo'));
}

function onRedoClick() {
  stepHistory('redo');
  keepHistoryFocus($('#btn-redo'));
}

/** The clicked button got disabled (nothing more to undo or redo): focus goes to the other one, else to « Changes ». */
function keepHistoryFocus(btn) {
  if (document.activeElement !== btn || !btn.disabled) return;
  const other = btn.id === 'btn-undo' ? $('#btn-redo') : $('#btn-undo');
  (other.disabled ? $('#btn-changes') : other).focus();
}

const MAC = isMacPlatform();

/** Shortcut text shown in the tooltip. */
const shortcutKeys = (direction) => (direction === 'undo' ? (MAC ? '⌘Z' : 'Ctrl+Z') : MAC ? '⇧⌘Z' : 'Ctrl+Y');

/** Undo / Redo buttons: enabled state, accessible name and tooltip with the action. */
function renderHistoryControls() {
  for (const [direction, label, can] of [
    ['undo', editHistory.undoLabel, editHistory.canUndo],
    ['redo', editHistory.redoLabel, editHistory.canRedo],
  ]) {
    const btn = $(`#btn-${direction}`);
    if (!btn) continue;
    const enabled = can && canUseHistory();
    btn.disabled = !enabled;
    const name = can ? t(`app.history.${direction}`, { action: label }) : t(direction === 'undo' ? 'app.history.nothingToUndo' : 'app.history.nothingToRedo');
    setAttr(btn, 'aria-label', name);
    setAttr(btn, 'title', t('app.history.shortcut', { label: name, keys: shortcutKeys(direction) }));
  }
}

/**
 * Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z (Cmd on macOS) outside text fields, dialogs
 * and "Find a key" mode. The default effect is blocked only if the shortcut
 * was handled. The "Changes to write" dialog does not count: undo/redo stay
 * available there (outside its fields), its list follows.
 */
function onHistoryKeydown(e) {
  const dialogOpen = Boolean(document.querySelector('dialog[open]:not(#changes-dialog)'));
  const direction = historyShortcut(e, { mac: MAC, dialogOpen, findMode: state.findMode });
  if (!direction) return;
  if (!stepHistory(direction)) return;
  e.preventDefault();
  const active = document.activeElement;
  if (active?.id === 'btn-undo' || active?.id === 'btn-redo') keepHistoryFocus(active);
}

// ---------------------------------------------------------------------------
// Messages and log
// ---------------------------------------------------------------------------

let statusView = () => t('app.status.noKeyboard');
// Status set while the "Changes" dialog is open, mirrored inside it (null: none).
let dialogStatusView = null;

/**
 * Status line: a function returning a text or fragments (including
 * `dbg(...)`, visible in debug mode only); it is called again on locale
 * change. A plain text is also accepted.
 */
function setStatus(view) {
  statusView = typeof view === 'function' ? view : () => view;
  dialogStatusView = changesDialogOpen() ? statusView : null;
  renderStatus();
}

function renderStatus() {
  replace($('#status'), statusView());
  renderDialogMessages();
}

function errorText(e) {
  if (!e) return '';
  if (e instanceof PlanError) return t('app.errors.planRefused', { list: e.errors.map(String).join('\n- ') });
  return errorMessage(e);
}

// Displayed error: kept as is so it can be re-translated on locale change.
let currentError = null;

function setError(e) {
  currentError = e ?? null;
  renderError();
}

function renderError() {
  const el = $('#error');
  el.textContent = errorText(currentError);
  el.hidden = !currentError;
  renderDialogMessages();
}

/**
 * Error and status mirrored in the "Changes" dialog while it is open (the page
 * banner and status line are inert behind its backdrop); emptied when closed,
 * so nothing is announced twice. The status shown is only one set while open.
 */
function renderDialogMessages() {
  const open = changesDialogOpen();
  if (!open) dialogStatusView = null;
  mirrorMessage($('#changes-error'), open && currentError ? errorText(currentError) : null);
  mirrorMessage($('#changes-status'), dialogStatusView ? h('span', {}, dialogStatusView()) : null, { hide: false });
}

/** Status texts kept as functions (selector → function), rewritten on locale change. */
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

/** UI event: `message` is a `msg(...)` (or a lazy text), translated at display time. */
function logEvent(level, message) {
  pushLog({ kind: 'event', level, message: msg('app.log.interface', { message }), time: Date.now() });
}

// ---------------------------------------------------------------------------
// Operations (always one at a time)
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
  resetHistory();
  state.layer = state.target.layerIndices[0] ?? 0;
  state.moduleConfig = defaultModuleConfig(state.target);
  state.moduleTicks = new Map();
  state.gestureEdit = null;
  state.gestureSelected = null;
  state.gestureByGroup = new Map();
  state.gestureError = null;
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
      // port gone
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
    gestureSelected: null,
    gestureByGroup: new Map(),
    gestureError: null,
  });
  resetHistory();
}

async function onConnect() {
  if (state.session || state.busy || !isWebSerialAvailable()) return;
  // `run` sets the busy state before the port chooser: a click on "Demo mode"
  // meanwhile is ignored and cannot overwrite the session.
  await run(() => t('app.status.choosingPort'), async () => {
    let port;
    try {
      // Browser port chooser, filtered on the Left (37D1:0064).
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
        // Nothing readable: release the port.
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
  // Before any confirmation dialog: find mode must not capture its input.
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
    // A kept target from before the keyboard added the second slot set takes
    // those none records from the new read (same rule as a backup import).
    const read = state.session.profile;
    state.target = !keepTarget || !state.target ? read.clone() : adoptDeviceSecondSlots(read, state.target);
    // New reference: earlier steps are measured against an older read.
    resetHistory();
    // Fresh read: the byte read is authoritative for the tick display.
    state.moduleTicks = new Map();
    state.gestureEdit = null;
    state.report = null;
    state.simulation = null;
    setStatus(keepTarget ? () => t('app.status.rereadKept') : () => t('app.status.reread'));
  });
}

// ---------------------------------------------------------------------------
// Read-only macro probe (debug mode)
// ---------------------------------------------------------------------------

/** Last probe result, tied to its session (`{ session, fw, result }`), or null. */
let macroProbe = null;

const currentProbe = () => (macroProbe && macroProbe.session === state.session ? macroProbe : null);

const probeAllowed = (session) => state.debug && state.mode !== 'demo' && !!session?.fw && !!session.profile && !actionsLocked();

async function onProbeMacros() {
  const session = state.session;
  // Debug mode and real Left only: a demo result would look like real evidence.
  if (!probeAllowed(session)) return;
  // A new probe starts from a clean slate: no stale status or result.
  macroProbe = null;
  setLiveText('#macro-probe-status', null);
  await run(() => t('app.probe.running'), async () => {
    // Read only: no profile, reference or target is changed. A stray frame
    // during the probe still blocks writing, as anywhere else (reported).
    const result = await session.probeMacros();
    macroProbe = { session, fw: session.fw, result };
    const done = result.writeStateChanged ? () => t('app.probe.doneBlocked') : () => t('app.probe.done');
    setLiveText('#macro-probe-status', done);
    setStatus(done);
  });
}

async function onProbeCopy() {
  const probe = currentProbe();
  if (!probe) return;
  if (await copyText(probeCopyText(probe.result, { fw: probe.fw }))) {
    setLiveText('#macro-probe-status', () => t('app.probe.copied'));
    return;
  }
  // Clipboard refused: show the full text, selected for a manual copy.
  const pre = $('#macro-probe-result');
  pre.textContent = probeCopyText(probe.result, { fw: probe.fw });
  selectContents(pre);
  setLiveText('#macro-probe-status', () => t('app.probe.copyRefused'));
}

function renderMacroProbe() {
  const session = state.session;
  $('#macro-probe').hidden = !session;
  // Debug mode, connected to the real Left (detected, not the demo), profile read, nothing in progress.
  $('#btn-probe-macros').disabled = !probeAllowed(session);
  const probe = currentProbe();
  $('#btn-probe-copy').hidden = !probe;
  $('#btn-probe-copy').disabled = !probe || state.busy;
  const pre = $('#macro-probe-result');
  pre.hidden = !probe;
  pre.textContent = probe ? probeSummaryLines(probe.result).join('\n') : '';
}

// ---------------------------------------------------------------------------
// Backup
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
    // A backup made before the keyboard added the second slot set (0x52-0x9B,
    // all none) takes those records from the device: equal on both sides,
    // neither written nor counted as a change.
    const profile = adoptDeviceSecondSlots(reference(), fromBackup(await file.text()));
    // Undoable edit: the imported backup becomes the target.
    commitTarget(profile, msg('app.history.import', { name }));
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
  commitTarget(ref.clone(), msg('app.history.revertAll'));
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

// Simulation: checkbox visible in debug mode only; outside debug mode it never counts.
const simulateChecked = () => simulationActive({ debug: state.debug, checked: $('#chk-simulate').checked });

/** Applies the state computed by `nextFlashOptions` to the checkboxes (and the "Options" block). */
function applyFlashOptions(event) {
  const next = nextFlashOptions({ simulate: $('#chk-simulate').checked, autoBackup: $('#chk-auto-backup').checked }, event);
  $('#chk-simulate').checked = next.simulate;
  $('#chk-auto-backup').checked = next.autoBackup;
  if (next.optionsOpen !== null) $('#flash-dialog .dialog-options').open = next.optionsOpen;
}

async function onFlashClick() {
  if (!state.session || actionsLocked()) return;
  // Before `showModal()`: the dialog remembers the active element to give focus back to it.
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
  // Normal mode: number of changes in the dialog; debug mode: number of commands in the plan.
  const changes = differences().length;
  const commands = plan.length;
  const fw = state.session.fw;
  const target = msg(state.mode === 'demo' ? 'app.flash.targetDemo' : 'app.flash.targetDevice');
  flashSummaryView = () => [plainOnly(t('app.flash.summary', { count: changes, target })), dbg(t('app.flash.summaryDebug', { count: commands, target, fw }))];
  renderFlashSummary();
  applyFlashOptions({ type: 'open-dialog' });
  $('#flash-dialog').showModal();
  // Real write: focus goes to "Cancel" first, not to an option.
  $('#btn-flash-cancel').focus();
}

// Write dialog summary: kept as a function to rewrite it on locale change.
let flashSummaryView = null;

function renderFlashSummary() {
  replace($('#flash-dialog-summary'), flashSummaryView ? flashSummaryView() : null);
}

function closeFlashDialog() {
  const d = $('#flash-dialog');
  if (d.open) d.close();
}

/**
 * Flash confirmation. The automatic backup is triggered here, synchronously,
 * before any `await`: the download stays attached to the click.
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
  // Cleared before the operation's first render.
  state.simulation = null;
  state.report = null;
  await run(() => t('app.status.writing'), async () => {
    const before = reference();
    const report = await state.session.flash(plan, { target });
    state.report = report;
    // The readback is the new reference (success, or failure with a readback):
    // earlier steps no longer lead back to "no change".
    if (reference() !== before) resetHistory();
    if (report.ok) {
      // The readback (session.profile) becomes the new reference.
      state.target = state.session.profile.clone();
      state.moduleTicks = new Map();
      state.gestureEdit = null;
      syncEditorWithSelection();
      setStatus(() => t('app.status.written'));
    } else if (!state.session.profile) {
      // Readback failed: keyboard state is unknown, no plan is possible.
      setStatus(() => t('app.status.writeUnknown'));
      setError(localizedError(Error, 'app.errors.writeUnknown'));
    } else {
      setStatus(() => t('app.status.writeInterrupted'));
      setError(localizedError(Error, 'app.errors.writeInterrupted'));
    }
  });
  // Failed report while the dialog was closed during the write: reopen it to show the report.
  if (shouldReopenChangesDialog({ failed: flashFailed(), open: changesDialogOpen(), available: !$('#flash').hidden })) openChangesDialogNow();
}

// ---------------------------------------------------------------------------
// Keymap and editor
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
  // A key with a double tap: the editor works on the unwrapped action.
  state.editor = rec ? editorStateFromAction(mainActionOf(actionOf(rec)), editorCtx()) : null;
  state.editorQuery = '';
}

/** No key selected: editor cleared (changes already applied stay in the target). */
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
    commitTarget(setMainAction(state.target, state.layer, state.selectedKey, action));
    state.editorError = null;
    syncEditorWithSelection();
    renderAll();
    $('#ed-apply')?.focus();
  } catch (e) {
    state.editorError = errorLabel(e);
    renderDetails();
  }
}

// ---------------------------------------------------------------------------
// Graphical picker (key panel and action library)
// ---------------------------------------------------------------------------

/**
 * Key `index` gets `action` as its main action (detailed editor); a double
 * tap is kept, same rules as the picker (`assignKeyPair`).
 */
function setMainAction(profile, layer, index, action) {
  return assignKeyPair(reference(), profile, layer, index, { mainAction: action });
}

/** Picker state for the selected key (derived from the target: no draft; a double-tap wrapper is unwrapped). */
function currentPicker() {
  const rec = state.selectedKey === null || !state.target ? null : layerRecord(state.target, state.layer, state.selectedKey);
  return rec ? pickerFromAction(mainActionOf(actionOf(rec)), editorCtx()) : null;
}

/**
 * Double tap of the selected key (`doubleTapOf` state, plus
 * `label`: read-only content, `termNote`: encoding detail for debug mode, and
 * `tapHoldNote`: the bytes of an editable tap-hold, debug mode).
 */
function currentDoubleTap() {
  if (state.selectedKey === null || !state.target) return null;
  const dt = doubleTapOf({ reference: reference(), target: state.target, layer: state.layer, index: state.selectedKey });
  const { wire, shadow } = keyRecords(state.target, state.layer, state.selectedKey);
  let label = null;
  if (shadow && (dt.status === 'unsupported' || dt.status === 'locked')) {
    const d = decodeAction(actionOf(shadow));
    const shown = d.behaviour === 'double_tap' && d.known ? d.params.inner : d;
    label = state.debug ? d.label : plainActionLabel(shown).full;
  }
  const termNote =
    wire && shadow
      ? t('app.picker.doubleTapNote', {
          key: hexIndex(state.selectedKey),
          wire: toHex(wire.raw),
          wireTerm: doubleTapTermOf(actionOf(wire)) ?? '—',
          second: hexIndex(secondSlotIndex(state.selectedKey)),
          shadow: toHex(shadow.raw),
          shadowTerm: doubleTapTermOf(actionOf(shadow)) ?? '—',
        })
      : null;
  const tapHoldNote =
    shadow && dt.status === 'set' && dt.picker?.hold !== null && dt.picker?.hold !== undefined
      ? t('app.picker.tapHoldNote', { second: hexIndex(secondSlotIndex(state.selectedKey)), shadow: toHex(shadow.raw) })
      : null;
  return { ...dt, label, termNote, tapHoldNote };
}

/** Active slot no longer offered (no hold, no double tap): back to « Tap ». */
function fixPickerSlot() {
  if (state.pickerSlot === 'hold' && !holdAvailable(currentPicker())) state.pickerSlot = 'tap';
  if (state.pickerSlot === 'double' && !doubleTapAvailable(currentDoubleTap())) state.pickerSlot = 'tap';
  if (state.pickerSlot === 'tapHold' && !tapHoldAvailable(currentDoubleTap())) state.pickerSlot = 'tap';
}

let catalogCache = { key: null, catalog: null };

function libraryCatalog() {
  const layers = state.target?.layerIndices ?? [];
  // Tile labels are in the current locale: the locale is part of the key.
  const key = `${getLocale()}|${layers.join(',')}`;
  if (catalogCache.key !== key) catalogCache = { key, catalog: pickerCatalog({ layerIndices: layers }) };
  return catalogCache.catalog;
}

let pickerStatusView = null;

/**
 * Short announcement (dedicated `role=status` region): the panel and the library are not live regions.
 * `view`: function returning the text, called again on locale change.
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

/**
 * Writes a new picker state to the selected key (same model functions:
 * setKeyPair, diff, plan). `double`: undefined = double tap
 * unchanged, null = cleared (its tap-hold with it), picker = new double tap
 * (its `hold` = the tap-hold). `slot`: the slot edited, for the announcement.
 */
function applyPicker(next, { double = undefined, slot = null } = {}) {
  if (!canEdit() || state.selectedKey === null) return;
  const before = double === undefined ? null : currentDoubleTap();
  const hadTapHold = before?.picker?.hold !== null && before?.picker?.hold !== undefined;
  try {
    const target =
      double === undefined
        ? assignKeyPicker(reference(), state.target, state.layer, state.selectedKey, next)
        : assignKeyPair(reference(), state.target, state.layer, state.selectedKey, { main: null, double });
    commitTarget(target);
    syncEditorWithSelection();
    fixPickerSlot();
    renderAll();
    const rec = layerRecord(state.target, state.layer, state.selectedKey);
    const dt = double === undefined ? null : currentDoubleTap();
    announcePicker(() => {
      if (dt) {
        if (!dt.picker) return t(hadTapHold ? 'app.picker.announceDoubleAndTapHoldCleared' : 'app.picker.announceDoubleCleared');
        const sh = decodeAction(actionOf(keyRecords(state.target, state.layer, state.selectedKey).shadow));
        if (slot === 'tapHold') {
          if (dt.picker.hold === null || dt.picker.hold === undefined) return t('app.picker.announceTapHoldCleared');
          return t('app.picker.announceTapHold', { label: state.debug ? sh.label : plainActionLabel(sh.params.inner).hold });
        }
        // With a tap-hold, the inner hold-tap is the pair: name only its tap side (the double tap).
        const inner = sh.params.inner ?? sh;
        const pair = inner.known && inner.type === BEHAVIOUR.HOLD_TAP;
        if (state.debug) return t('app.picker.announceDouble', { label: pair ? (inner.params.tap?.label ?? sh.label) : sh.label });
        return t('app.picker.announceDouble', { label: pair ? plainActionLabel(inner).main : plainActionLabel(inner).full });
      }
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
    if (state.pickerSlot === 'double') {
      applyPicker(null, { double: applyDoubleTile(currentDoubleTap(), tile, editorCtx()) });
      return;
    }
    if (state.pickerSlot === 'tapHold') {
      applyPicker(null, { double: applyTapHoldTile(currentDoubleTap(), tile, editorCtx()), slot: 'tapHold' });
      return;
    }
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

/**
 * « Choose the double tap » button of the tap-hold notice: same as a click on
 * « Double tap »; the button goes away with the notice, focus goes to that slot.
 */
function onPickerChooseDouble() {
  onPickerSlot('double');
  $('#kp-slot-double')?.focus();
}

function onPickerClear(slot) {
  const p = currentPicker();
  if (!p) return;
  state.pickerSlot = 'tap';
  try {
    // ✕ on « Double tap » clears its tap-hold too; ✕ on « Tap-hold » keeps the double tap.
    if (slot === 'double') applyPicker(null, { double: null });
    else if (slot === 'tapHold') applyPicker(null, { double: clearTapHold(currentDoubleTap()), slot: 'tapHold' });
    else applyPicker(clearSlot(p, slot));
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
  // The ✕ button goes away with the content: focus goes to the "Tap" slot.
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

/** Modifier chip of the « Hold » slot (key hold). */
function onPickerHoldModifier(mod) {
  const p = currentPicker();
  if (!p) return;
  try {
    applyPicker(toggleHoldModifier(p, mod));
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
}

/** Modifier chip of the « Tap-hold » slot (key hold). */
function onPickerTapHoldModifier(mod) {
  const dt = currentDoubleTap();
  if (!dt) return;
  try {
    applyPicker(null, { double: toggleTapHoldModifier(dt, mod), slot: 'tapHold' });
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
}

function onPickerDoubleModifier(mod) {
  const dt = currentDoubleTap();
  if (!dt) return;
  try {
    applyPicker(null, { double: toggleDoubleModifier(dt, mod) });
  } catch (e) {
    state.pickerError = errorLabel(e);
    renderDetails();
  }
}

/**
 * « Delay (ms) » control: the same term in every term field of the selected
 * key (hold-tap, wire and second-set wrappers), through `commitTarget` (undo,
 * change list); 200 ms by default.
 */
function onPickerDelay(ms) {
  if (!canEdit() || state.selectedKey === null) return;
  try {
    commitTarget(assignKeyPair(reference(), state.target, state.layer, state.selectedKey, { delay: ms }));
    state.pickerError = null;
    syncEditorWithSelection();
    renderAll();
    announcePicker(() => t('app.picker.announceDelay', { ms }));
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

// ---------------------------------------------------------------------------
// Drag and drop of a library tile onto a board key
// ---------------------------------------------------------------------------

// Private type: the drag carries a tile id, never text a field could receive.
const TILE_DRAG_TYPE = 'application/x-naya-tile';
// Tile being dragged: the data is not readable during `dragover`, only its types.
let draggedTile = null;
let dropTargetButton = null;

function setDropTarget(btn) {
  if (dropTargetButton && dropTargetButton !== btn) dropTargetButton.classList.remove('drop-target');
  dropTargetButton = btn;
  // Added again on every `dragover`: a render in between may reset `className`.
  btn?.classList.add('drop-target');
}

function endTileDrag() {
  draggedTile = null;
  setDropTarget(null);
}

function onLibraryDragstart(e) {
  const btn = e.target?.closest?.('button.tile[data-tile]');
  const tile = btn && canEdit() ? libraryCatalog().tiles.find((x) => x.id === btn.dataset.tile) : null;
  if (!tile) {
    e.preventDefault();
    return;
  }
  draggedTile = tile;
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData(TILE_DRAG_TYPE, tile.id);
}

/** Board key under the pointer that accepts the dragged tile, or null. */
function acceptingKey(e) {
  if (!draggedTile || !e.dataTransfer?.types?.includes(TILE_DRAG_TYPE)) return null;
  const btn = e.target?.closest?.('button.key[data-key]');
  if (!btn || btn.disabled) return null;
  const index = Number(btn.dataset.key);
  const s = tileDropStatus({ target: state.target, layer: state.layer, index, tile: draggedTile, editable: canEdit() });
  return s.ok ? { btn, index } : null;
}

function onBoardDragover(e) {
  // Stale state: a drag without our type means the previous one never got `dragend`.
  if (draggedTile && !e.dataTransfer?.types?.includes(TILE_DRAG_TYPE)) endTileDrag();
  const key = acceptingKey(e);
  setDropTarget(key?.btn ?? null);
  if (!key) return;
  // Accepting the drop: without `preventDefault`, the browser refuses it.
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
}

function onBoardDragleave(e) {
  // Chrome often reports a null `relatedTarget` between children: keep the ring then,
  // the next `dragover` (or the drag's end) settles it.
  const to = e.relatedTarget;
  if (dropTargetButton && to && !dropTargetButton.contains(to)) setDropTarget(null);
}

/** Drop: same path as selecting the key then clicking the tile (validation, undo, announcement). */
function onBoardDrop(e) {
  const key = acceptingKey(e);
  const tile = draggedTile;
  endTileDrag();
  if (!key) return;
  e.preventDefault();
  selectKey(key.index);
  onPickerTile(tile);
}

function revertKey() {
  const ref = reference();
  if (!ref || !state.target || actionsLocked()) return;
  const refRec = layerRecord(ref, state.layer, state.selectedKey);
  if (!refRec) return;
  // The key and its double tap (second-set record 0x52+k) go back together.
  const refShadow = layerRecord(ref, state.layer, secondSlotIndex(state.selectedKey));
  const hasShadow = Boolean(refShadow && layerRecord(state.target, state.layer, refShadow.index));
  const next = state.target.clone();
  const l = next.layer(state.layer);
  l.records = l.records.map((r) => (r.index === refRec.index ? refRec : hasShadow && r.index === refShadow.index ? refShadow : r));
  commitTarget(next);
  syncEditorWithSelection();
  renderAll();
}

// ---------------------------------------------------------------------------
// "Find a key" mode (nothing is sent to the keyboard)
// ---------------------------------------------------------------------------

const FIND_LISTENER_OPTIONS = { capture: true };

const canFind = () => Boolean(state.target) && !state.busy;

let findStatusFrame = 0;
let findStatusView = null;

/**
 * Mode message in the `aria-live` region. The text is cleared then rewritten on
 * the next frame: the same result obtained twice in a row is announced again.
 * `view`: function returning the text (called again on locale change), or null.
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
  // Focus on a non-interactive container: Enter, Space and Tab no longer hit the button.
  $('#keymap-grid').focus({ preventScroll: true });
}

/**
 * Leaves the mode and clears highlighting. No-op if the mode is inactive.
 * Focus returns to the button only if it was in the grid (exit with Escape):
 * a click on a tab or a dialog keeps control of focus.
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
 * Key received by the browser: block its default effect (as far as the
 * browser allows), then look up its HID usage on layer 0. `event.code` is the
 * physical position, without modifiers: Shift+A therefore looks up A. Escape
 * without modifiers leaves the mode; typing in a field or an open dialog is
 * not captured.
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
    // The editor must not silently target the same position on layer 0.
    clearSelection();
    selectLayer(0);
  } else {
    renderKeymap();
  }
}

/** Key release is blocked too: Space activates a button on release. */
function onFindKeyup(e) {
  if (findDecision(e) === 'pass') return;
  e.preventDefault();
  e.stopPropagation();
}

/** Fixed label (in the HTML); the active state goes through `aria-pressed` and styling. */
function renderFindControls() {
  const btn = $('#btn-find');
  if (!btn) return;
  const disabled = !canFind();
  if (btn.disabled !== disabled) btn.disabled = disabled;
  const pressed = String(state.findMode);
  if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
  // Description: short help in normal mode, full help in debug mode.
  setAttr(btn, 'aria-describedby', state.debug ? 'find-help' : 'find-help-short');
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderAll() {
  renderDebug();
  renderConnection();
  renderHistoryControls();
  renderDevice();
  renderProfile();
  renderBackup();
  renderMacroProbe();
  renderFlash();
}

function renderDebug() {
  document.body.classList.toggle('debug', state.debug);
  const toggle = $('#debug-toggle');
  if (toggle.checked !== state.debug) toggle.checked = state.debug;
}

/**
 * Theme (System / Light / Dark): `data-theme` attribute of <html>, absent for
 * "System theme" (the stylesheet then follows prefers-color-scheme). The inline
 * <head> script already sets the stored attribute before rendering.
 */
function applyTheme(choice) {
  const attr = themeAttribute(choice);
  if (attr) document.documentElement.setAttribute('data-theme', attr);
  else document.documentElement.removeAttribute('data-theme');
  syncThemePicker($('#theme-picker'), choice);
}

function chooseTheme(choice) {
  // Storage refused: the choice applies to this page only.
  saveThemeSetting(safeLocalStorage(), choice);
  applyTheme(choice);
}

/** Theme radio group: arrows, Home and End select the neighbour and focus it. */
function onThemeKeydown(e) {
  // Alt+←, Ctrl+…: browser shortcuts, not a theme choice.
  if (hasCommandModifier(e)) return;
  const current = document.activeElement?.dataset?.theme;
  const next = current ? nextThemeChoice(current, e.key) : null;
  if (!next) return;
  e.preventDefault();
  chooseTheme(next);
  e.currentTarget.querySelector(`[data-theme="${next}"]`)?.focus();
}

/** Locale from the stored setting, else from the browser languages, else English. */
function preferredLocale() {
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean);
  return resolveLocale({ stored: loadLocaleSetting(safeLocalStorage()), languages });
}

/** Static HTML, `<html lang>` and selectors in the current locale. */
function applyLocale() {
  document.documentElement.lang = getLocale();
  applyStaticTranslations();
  syncLocalePicker($('#locale-picker'), getLocale());
  const theme = $('#theme-picker [aria-checked="true"]')?.dataset.theme ?? loadThemeSetting(safeLocalStorage());
  syncThemePicker($('#theme-picker'), theme);
}

function chooseLocale(locale) {
  // Storage refused: the choice applies to this page only.
  saveLocaleSetting(safeLocalStorage(), locale);
  setLocale(locale);
}

/** Language radio group: arrows, Home and End select the neighbour and focus it. */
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
 * Locale change: everything is redrawn without reloading the page or touching
 * state (profile, changes); focus returns to the element with the same id if
 * it was rebuilt.
 */
function onLocaleChanged() {
  const previousId = document.activeElement?.id;
  applyLocale();
  renderAll();
  // Status texts kept as functions or objects: rewritten in the new locale.
  renderStatus();
  renderError();
  renderLiveTexts();
  renderFlashSummary();
  scheduleLogRender();
  if (findStatusView) setFindStatus(findStatusView);
  if (pickerStatusView && $('#picker-status').textContent) $('#picker-status').textContent = pickerStatusView();
  if (historyStatusView && $('#history-status').textContent) $('#history-status').textContent = historyStatusView();
  const active = document.activeElement;
  if (previousId && (!active || active === document.body || !active.isConnected)) document.getElementById(previousId)?.focus();
}

/**
 * "Debug mode" toggle: stores the choice and redraws everything. If the
 * focused element is gone (debug-only content), focus returns to the toggle.
 */
function onDebugToggle(e) {
  state.debug = e.target.checked;
  // Storage refused: the choice applies to this page only.
  saveDebugSetting(safeLocalStorage(), state.debug);
  if (!state.debug) {
    $('#device').open = false;
    // Simulation only exists in debug mode: it never stays active, nor shown, in normal mode.
    state.simulation = null;
  }
  applyFlashOptions({ type: 'debug', debug: state.debug });
  const previousId = document.activeElement?.id;
  renderAll();
  // Element rebuilt by the render: focus goes to the one with the same id.
  if (previousId && document.activeElement === document.body) document.getElementById(previousId)?.focus();
  const active = document.activeElement;
  if (!active || active === document.body || !active.isConnected || !active.getClientRects().length) $('#debug-toggle').focus();
  // Find mode active: the last result is rewritten in the vocabulary of the chosen mode.
  if (state.findMode && state.found && state.target?.layer(0)) {
    const found = state.found;
    setFindStatus(() => findMessage(found, { plain: !state.debug }));
  }
}

function renderConnection() {
  const connected = Boolean(state.session);
  const serial = serialUsable();
  const connect = $('#btn-connect');
  connect.disabled = connected || state.busy || !serial;
  // Web Serial missing: the disabled button points at the notice explaining why.
  setAttr(connect, 'title', serial ? null : t('app.support.connectUnavailable'));
  setAttr(connect, 'aria-describedby', serial ? null : 'serial-support');
  $('#btn-demo').disabled = connected || state.busy;
  $('#btn-disconnect').hidden = !connected;
  $('#btn-disconnect').disabled = state.busy;
  $('#btn-reread').hidden = !connected;
  $('#btn-reread').disabled = actionsLocked() || !state.session?.fw;
  $('#demo-banner').hidden = state.mode !== 'demo';
  document.body.classList.toggle('busy', state.busy);
  document.body.setAttribute('aria-busy', state.busy ? 'true' : 'false');
}

/** Top bar: compact device summary; full details are in the "Device" panel. */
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
  // Welcome screen (connection help) until a profile is read; the rail has nothing to show then.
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
// LED: colours per map (one per layer) and light bars
// ---------------------------------------------------------------------------

const LED_HANDLERS = {
  onSelectMap(index) {
    state.ledMap = index;
    state.ledError = null;
    renderLed();
    $(`#led-map-${index}`)?.focus();
  },
  onSelectLed(index, { fromBoard = false } = {}) {
    // Board: a second click deselects; list: the chosen value (empty = none).
    state.ledSelected = fromBoard && state.ledSelected === index ? null : index;
    state.ledError = null;
    renderLed();
    // After a click on the board, focus goes to the colour selector; from the
    // list it stays there (arrows on a closed list fire `change`).
    if (fromBoard && state.ledSelected !== null) $('#led-color-sel')?.focus();
  },
  onColor(leds, hex) {
    if (!canEdit()) return;
    LED_HANDLERS._change(() => applyLedColor(reference(), state.target, state.ledMap, leds, hex));
  },
  onAllColorInput(hex) {
    // Only remembered (kept across re-renders); the row's buttons apply it.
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
    LED_HANDLERS._change(() => applyLedColorToAllMaps(reference(), state.target, hex), msg('app.history.allMaps'));
  },
  /** Switch off (`00 00 96`, NayaFlow "LED OFF"): the chosen LED or a bar. */
  onOff(leds) {
    if (!canEdit()) return;
    LED_HANDLERS._change(() => applyLedOff(reference(), state.target, state.ledMap, leds), msg('app.history.ledOff', { layer: state.ledMap, count: leds.length }));
  },
  onOffWholeMap() {
    if (!canEdit()) return;
    LED_HANDLERS._change(() => applyLedOff(reference(), state.target, state.ledMap, allLedIndices(state.target, state.ledMap)), msg('app.history.ledOffLayer', { layer: state.ledMap }));
  },
  onOffAllMaps() {
    if (!canEdit()) return;
    LED_HANDLERS._change(() => applyLedOffToAllMaps(reference(), state.target), msg('app.history.ledOffAllMaps'));
  },
  onReset(leds) {
    const ref = reference();
    if (!ref || !state.target || actionsLocked()) return;
    LED_HANDLERS._change(() => resetLeds(ref, state.target, state.ledMap, leds));
  },
  /** True if the effect is accepted (the radio group then moves focus). */
  onEffect(value) {
    if (!canEdit()) return false;
    return LED_HANDLERS._change(() => applyLayerEffect(reference(), state.target, state.ledMap, value), msg('app.history.effect', { layer: state.ledMap }));
  },
  onEffectReset() {
    const ref = reference();
    if (!ref || !state.target || actionsLocked()) return;
    LED_HANDLERS._change(() => resetLayerEffect(ref, state.target, state.ledMap), msg('app.history.effect', { layer: state.ledMap }));
  },
  onRawToggle(open) {
    state.ledRawOpen = open;
  },
  /** Applies a change to the target (`label`: history label, else derived); an error is shown in the tab. True if accepted. */
  _change(fn, label = null) {
    try {
      const next = fn();
      state.ledError = null;
      if (!commitTarget(next, label)) {
        renderLed();
        return true;
      }
      renderAll();
      return true;
    } catch (e) {
      state.ledError = errorLabel(e);
      renderLed();
      return false;
    }
  },
};

/** LED tab, rebuilt on every render; focus is given back to the element with the same id. */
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
        // Debug mode: no icon. Recognised shortcut: its name in the accessible name and tooltip.
        const icon = d ? actionIconInfo(d, { debug: state.debug }) : null;
        const named = icon?.shortcut && plain ? `${icon.shortcut.label} (${plain.main})` : null;
        return {
          // Normal mode: short label from the Keymap board (empty for a transparent key or no action);
          // the full sentence is only for the tooltip and accessible name.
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
 * Gives focus back to the element with the same id. A "Restore the keyboard’s value" button
 * (or a "Switch off" button) becomes disabled once the read value is restored (or the LED is off): focus then goes to the
 * colour selector of the same LED, bar or "Whole keyboard" row, else to the selected key.
 */
function focusLedControl(id) {
  const usable = (el) => (el && !el.disabled ? el : null);
  // A "Switch off" button gets disabled once the LED is off: same fallback, to the colour selector.
  const explicit = { 'led-reset-sel': 'led-color-sel', 'led-off-sel': 'led-color-sel', 'led-all-reset': 'led-all-color', 'led-all-off': 'led-all-color', 'led-all-off-maps': 'led-all-color' };
  const suffix = ['-reset', '-off'].find((x) => id.endsWith(x));
  const fallback = explicit[id] ?? (suffix ? id.slice(0, -suffix.length) : null);
  // Effect "Restore the keyboard’s value" button: focus goes to the radio of the restored effect (the group's tab stop).
  const fallbackEl = fallback === 'led-effect' ? document.querySelector('#led-effect [tabindex="0"]') : fallback ? document.getElementById(fallback) : null;
  const el =
    usable(document.getElementById(id)) ??
    usable(fallbackEl) ??
    (state.ledSelected !== null ? usable(document.getElementById(`led-key-${state.ledSelected}`)) : null);
  el?.focus();
}

// ---------------------------------------------------------------------------
// Modules: settings (editable) and gestures
// ---------------------------------------------------------------------------

const MODULE_HANDLERS = {
  onSelectConfig(index) {
    state.moduleConfig = index;
    state.moduleError = null;
    state.gestureEdit = null;
    state.gestureError = null;
    renderModules();
    document.querySelector('.module-list-item.selected')?.focus();
  },
  onTab(tab) {
    state.moduleTab = tab;
    state.moduleError = null;
    state.gestureEdit = null;
    state.gestureError = null;
    renderModules();
    $(`#module-tab-${tab}`)?.focus();
  },
  onSetValue(config, index, value) {
    if (!canEdit()) return;
    try {
      const next = applySetting(reference(), state.target, config, index, value);
      if (index === TICK_ANGLE_INDEX) state.moduleTicks.set(config, value);
      commitTarget(next);
      state.moduleError = null;
      renderAll();
    } catch (e) {
      state.moduleError = errorLabel(e);
      renderModules();
    }
  },
  onReset(config, index, { gesture = false } = {}) {
    const ref = reference();
    if (!ref || !state.target || actionsLocked()) return;
    // A gesture half: the whole axis when one half alone would leave a refused or half-swapped pair.
    commitTarget((gesture ? restoreGesture : resetRecord)(ref, state.target, config, index));
    if (index === TICK_ANGLE_INDEX) state.moduleTicks.delete(config);
    state.moduleError = null;
    state.gestureEdit = null;
    state.gestureError = null;
    renderAll();
    // The Reset button gets disabled once the read value is restored: focus goes to the control
    // (setting) or to the gesture row.
    (document.getElementById(`ms-${config}-${index}`) ?? document.getElementById(`ges-${config}-${index}-select`))?.focus();
    if (state.gestureSelected?.config === config && state.gestureSelected.slot === index) announceGesture(config, index);
  },
  onGestureGroup(key) {
    state.moduleGestureGroup = key;
    state.gestureEdit = null;
    state.gestureError = null;
    state.moduleError = null;
    renderModules();
    $(`#module-gesture-tab-${key}`)?.focus();
  },
  /** Selects a gesture half (table row or illustration zone): the library then applies to it. */
  onGestureSelect(config, slot, { from = 'row' } = {}) {
    state.gestureSelected = { config, slot };
    // Kept for this group: coming back to it selects it again.
    const ctx = gestureContext({ reference: reference(), target: state.target, configIndex: config, slot });
    if (ctx) state.gestureByGroup.set(`${config}:${ctx.group.key}`, slot);
    state.gestureEdit = null;
    state.gestureError = null;
    state.moduleError = null;
    renderModules();
    // Focus stays where the selection was made: the row, or the illustration zone.
    document.getElementById(from === 'zone' ? `gz-${config}-${slot}` : `ges-${config}-${slot}-select`)?.focus();
  },
  /** Another Track button on the illustration: its sub-tab, then its gesture, as a click on the tab then on the row. */
  onGestureNavigate(config, groupKey, slot) {
    const nav = gestureNavigation({ reference: reference(), target: state.target, configIndex: config, groupKey, slot });
    if (!nav) return;
    state.moduleGestureGroup = nav.group;
    state.gestureSelected = nav.selection;
    state.gestureByGroup.set(`${config}:${nav.group}`, nav.selection.slot);
    state.gestureEdit = null;
    state.gestureError = null;
    state.moduleError = null;
    renderModules();
    document.getElementById(nav.focusId)?.focus();
  },
  onGestureModifier(config, slot, mod) {
    gestureChange(config, slot, (ref, target) => toggleGestureModifier(ref, target, config, slot, mod), { focus: `gp-${config}-${slot}-mod-${mod}` });
  },
  /** « Invert direction » switch: both halves of the axis, swapped (experimental) or in NayaFlow's direction. */
  onGestureInvert(config, slot, inverted) {
    gestureChange(config, slot, (ref, target) => applyGestureInvert(ref, target, config, slot, inverted), { axis: true, focus: `gp-${config}-${slot}-invert` });
  },
  onGestureClear(config, slot) {
    gestureChange(config, slot, (ref, target) => clearGestureSlot(ref, target, config, slot), { focus: `ges-${config}-${slot}-select` });
  },
  onGestureDetailToggle(open) {
    state.gestureDetailOpen = open;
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
  /** « Detailed editor » (debug mode): the old gesture form, applied with its button. */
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
      commitTarget(result.target);
      state.gestureEdit = null;
      state.moduleError = null;
      renderAll();
      document.getElementById(`ged-${edit.config}-${edit.slot}-apply`)?.focus();
    } catch (e) {
      edit.error = errorLabel(e);
      renderModules();
    }
  },
  /** Combined value selector of the « Detailed editor » (debug mode). */
  onCombined(config, gestureKey, valueKey) {
    if (!canEdit()) return;
    MODULE_HANDLERS._change(() => applyCombinedValue(reference(), state.target, config, gestureKey, valueKey));
  },
  /** Applies a change to the target; an error is shown in the tab. */
  _change(fn) {
    try {
      commitTarget(fn());
      state.gestureEdit = null;
      state.moduleError = null;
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

// ---------------------------------------------------------------------------
// Modules: graphical gesture picker (selected row, panel and action library)
// ---------------------------------------------------------------------------

/**
 * Selected gesture half (`{ ctx, picker, error }`), derived from the target:
 * only if it belongs to the displayed config and gestures tab, else null.
 */
function currentGesturePick() {
  const ref = reference();
  if (!ref || !state.target || state.moduleTab !== 'gestures') return null;
  const config = state.moduleConfig;
  const groups = gestureModel({ reference: ref, target: state.target, configIndex: config }).groups;
  const displayed = groups.find((g) => g.key === state.moduleGestureGroup) ?? groups[0];
  // Always a gesture selected (panel filled): the current one, the one chosen before in this group, else the first editable one.
  const resolved = resolveGestureSelection({
    groups,
    displayedGroup: state.moduleGestureGroup,
    config,
    selection: state.gestureSelected,
    remembered: displayed ? state.gestureByGroup.get(`${config}:${displayed.key}`) : null,
  });
  if (!resolved) return null;
  if (state.gestureSelected?.config !== config || state.gestureSelected.slot !== resolved.slot) state.gestureSelected = { config, slot: resolved.slot };
  const ctx = gestureContext({ reference: ref, target: state.target, configIndex: config, slot: resolved.slot });
  if (!ctx) return null;
  return { ctx, picker: gesturePickerOf(state.target, config, resolved.slot), error: state.gestureError };
}

/** Announces the action of a gesture half in the global `role=status` region (Restore). */
function announceGesture(config, slot) {
  const step = gestureEditStep({
    reference: reference(),
    target: state.target,
    selection: { config, slot },
    displayedGroup: state.moduleGestureGroup,
    editable: true,
    edit: (_r, t2) => t2,
    moduleName: moduleNameOf,
    debug: () => state.debug,
  });
  if (step.status !== 'skipped') announceHistory(step.announce);
}

/**
 * Gesture edit applied at once (no draft): the pure step of the gesture model
 * (`gestureEditStep`: displayed group, editable, translated label and
 * announcement), then `commitTarget`. Nothing changes: nothing recorded.
 */
function gestureChange(config, slot, edit, { tileId = null, axis = false, focus = null } = {}) {
  const step = gestureEditStep({
    reference: reference(),
    target: state.target,
    selection: { config, slot },
    displayedGroup: state.moduleGestureGroup,
    editable: canEdit() && state.moduleConfig === config && state.moduleTab === 'gestures',
    edit,
    tileId,
    axis,
    moduleName: moduleNameOf,
    debug: () => state.debug,
  });
  if (step.status === 'skipped') return;
  if (step.status === 'error') {
    state.gestureError = errorLabel(step.error);
    renderModules();
    // As on success: the re-render replaced the triggering control, focus goes back to it.
    if (focus) document.getElementById(focus)?.focus();
    return;
  }
  state.gestureError = null;
  state.moduleError = null;
  if (step.status === 'changed') {
    commitTarget(step.next, lazy(step.label));
    state.gestureEdit = null;
  }
  renderAll();
  if (focus) document.getElementById(focus)?.focus();
  announceHistory(step.announce);
}

function onGestureTile(tile) {
  const sel = state.gestureSelected;
  if (!sel) return;
  gestureChange(sel.config, sel.slot, (ref, target, config, slot) => applyGestureTile(ref, target, config, slot, tile), { tileId: tile.id });
}

/** Why no gesture tile is usable (or null). */
function gestureLibraryDisabledReason(pick) {
  if (!state.target) return t('app.library.noProfile');
  if (state.busy) return t('app.library.busy');
  if (!canEdit()) return t('app.library.readOnly');
  if (!pick) return t('gesturePicker.reasons.chooseGesture');
  return null;
}

function gestureLibraryProps(pick = currentGesturePick()) {
  return {
    catalog: gesturePickerCatalog(),
    idPrefix: 'glib',
    tab: state.gestureLibraryTab,
    query: state.gestureLibraryQuery,
    closed: state.gestureLibraryClosed,
    picker: pick?.picker ?? NO_GESTURE_PICKER,
    activeSlot: 'tap',
    ctx: null,
    disabledReason: gestureLibraryDisabledReason(pick),
    statusOf: (tile) => gestureTileStatus(pick?.picker, tile, pick?.ctx),
    isCurrent: (tile) => isCurrentGestureTile(pick?.picker, tile, pick?.ctx),
    targetHint: pick ? t('gesturePicker.view.target', { name: gestureHalfName(pick.ctx) }) : t('gesturePicker.view.targetNone'),
    note: { text: t('gesturePicker.view.unavailableNote'), title: t('gesturePicker.view.unavailableTitle') },
    debug: state.debug,
    onTab: (key, { focus }) => {
      state.gestureLibraryTab = key;
      state.gestureLibraryQuery = '';
      renderModules();
      if (focus) $(`#glib-tab-${key}`)?.focus();
    },
    onQuery: (q) => {
      state.gestureLibraryQuery = q;
      // Only the body is redrawn: the field keeps focus and caret.
      $('#glib-panel')?.replaceWith(libraryBodyView(gestureLibraryProps()));
      for (const tab of document.querySelectorAll('#gesture-library [role="tab"]')) tab.setAttribute('aria-selected', String(!q.trim() && tab.id === `glib-tab-${state.gestureLibraryTab}`));
    },
    onTile: onGestureTile,
    onToggleGroup: (key, open) => {
      if (open) state.gestureLibraryClosed.delete(key);
      else state.gestureLibraryClosed.add(key);
    },
  };
}

/**
 * Modules tab, rebuilt on every render: focus is given back to the element
 * with the same id (slider, checkbox, button) or to the same library tile, so
 * the place is not lost; the library keeps its scroll position.
 */
function renderModules() {
  const container = $('#view-modules');
  const ref = reference();
  if (!ref || !state.target) return;
  const usable = moduleConfigEntries(ref).some((e) => e.index === state.moduleConfig && e.info);
  if (!usable) state.moduleConfig = defaultModuleConfig(ref);
  const active = document.activeElement;
  const focusedId = active && container.contains(active) ? active.id : null;
  const tileId = active && container.contains(active) ? active.dataset?.tile ?? null : null;
  const scroll = $('#glib-panel')?.scrollTop ?? 0;
  const changed = changedRecordsByArea(differences(), 'moduleConfig');
  const pick = currentGesturePick();
  // « Detailed editor » (debug mode): old form opened on the selected half.
  if (state.debug && pick?.ctx.half.editable) {
    if (state.gestureEdit?.config !== pick.ctx.config || state.gestureEdit.slot !== pick.ctx.slot) state.gestureEdit = openGestureEditor(state.target, pick.ctx.config, pick.ctx.slot);
  } else state.gestureEdit = null;
  const showLibrary = state.moduleTab === 'gestures' && gestureModel({ reference: ref, target: state.target, configIndex: state.moduleConfig }).groups.length > 0;
  const libraryView = showLibrary
    ? h('aside', { id: 'gesture-library', class: 'action-library gesture-library', 'aria-labelledby': 'glib-title' }, actionLibraryView(gestureLibraryProps(pick)))
    : null;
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
      gesturePick: pick,
      gestureEdit: state.gestureEdit,
      gestureDetailOpen: state.gestureDetailOpen,
      libraryView,
      handlers: MODULE_HANDLERS,
      debug: state.debug,
    }),
  );
  for (const sel of ['#module-tabs', '#module-gesture-tabs']) {
    const tabs = $(sel);
    if (tabs) setupTabsKeyboard(tabs);
  }
  // Hover link between rows and illustration zones: kept across the redraw.
  const panel = $('#module-gesture-panel');
  if (panel) restoreGestureHover(panel);
  const body = $('#glib-panel');
  if (body) body.scrollTop = scroll;
  if (tileId && libraryView) {
    const tile = libraryView.querySelector(`[data-tile="${CSS.escape(tileId)}"]`);
    if (tile) {
      for (const b of libraryView.querySelectorAll('button.tile[data-tile]')) b.setAttribute('tabindex', b === tile ? '0' : '-1');
      tile.focus();
    }
  } else if (focusedId) document.getElementById(focusedId)?.focus();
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

// Board coordinates as percentages (the drawing follows the available width).
const pctX = (v) => `${((v / BOARD.width) * 100).toFixed(3)}%`;
const pctY = (v) => `${((v / BOARD.height) * 100).toFixed(3)}%`;
const boxStyle = ({ x, y, w, h: ht }) => ({ left: pctX(x), top: pctY(y), width: pctX(w), height: pctY(ht) });

// Label centred at the height of NayaFlow's label for this outline.
const labelStyle = (k) => ({ top: `${(k.labelY * 100).toFixed(1)}%` });

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

/**
 * Action icon in `el` (`{ id, layer }`), or none (`null`). The current icon
 * is recorded in `data-icon`: it is redrawn only when it changes, and removed
 * explicitly (an SVG has no text, `setText` would not see it).
 */
function setIcon(el, info) {
  // The locale is part of the key: the icon (texts included) is redrawn on locale change.
  const key = info ? `${getLocale()}:${info.id}:${info.layer ?? ''}:${info.side ?? ''}` : null;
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
 * Board: the geometry never changes, so it is built once (74 buttons, SVG
 * outlines, module slots) then updated in place by `renderKeymap`. Horizontal
 * scroll and focus are thus preserved.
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
    // Double tap marker: decorative, the state is in the accessible name.
    const dt = h('span', { class: 'k-dt', hidden: true, 'aria-hidden': 'true' }, actionIconContent({ id: 'double-tap' }));
    const btn = h(
      'button',
      { type: 'button', class: 'key', style: boxStyle(k), dataset: { key: String(k.index) }, tabindex: '-1', onclick: () => selectKey(k.index) },
      // Two identical paths: the ring (selection, search) behind, the key in front.
      svg(
        'svg',
        { class: 'k-shape', viewBox: `0 0 ${k.w} ${k.h}`, 'aria-hidden': 'true', focusable: 'false' },
        svg('path', { class: 'k-ring', d: k.path }),
        svg('path', { class: 'k-body', d: k.path }),
      ),
      h('span', { class: 'k-label', style: labelStyle(k), 'aria-hidden': 'true' }, icon, main, hold, base, h('span', { class: 'k-index debug-only' }, hexIndex(k.index))),
      dt,
    );
    keys.set(k.index, { btn, main, icon, hold, base, dt });
    return btn;
  };
  const moduleSlot = (m) => {
    const value = h('span', {});
    const el = h('span', { class: 'module-slot', style: boxStyle(m), role: 'img' }, value, h('span', { class: 'k-index' }, hexIndex(m.index)));
    slots.set(m.index, { el, value });
    return el;
  };
  // Module rows: labels updated by `renderKeymap` (locale change).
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
 * Updates a board key in place (labels, classes, states, accessible name).
 * Normal mode: readable label only (no index or bytes), no colour per
 * category (except grey for transparent or no-action keys); a dual-action
 * key shows the hold action on a 2nd line.
 */
function updateKeyButton(entry, i, { rec, shadowRec = null, modified, isFound, baseLabel }) {
  const { btn, main: mainEl, icon: iconEl, hold: holdEl, base: baseEl, dt: dtEl } = entry;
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
    dtEl.hidden = true;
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
  // Icon of the matching tile (Vol+, →, layer…) instead of the text, which stays in the accessible name and tooltip.
  // Debug mode: no icon, the label stays visible.
  const icon = actionIconInfo(d, { debug });
  const holdIcon = holdIconInfo(d, { debug });
  // Recognised shortcut (Ctrl+C…): "Copy (Ctrl+C)" in the accessible name and tooltip.
  const named = icon?.shortcut && cat === 'key' ? `${icon.shortcut.label} (${plain.main})` : null;
  // Long labels ("KP_ASTERISK", "Ctrl+Shift+Tab"): smaller font to fit in the key.
  const length = [...shown].length;
  const size = icon ? ' k-has-icon' : length > 7 ? ' k-long2' : length > 4 ? ' k-long' : '';
  // Normal mode: no colour per category, except grey (transparent, no action) and alert (unknown action).
  const shownCat = debug || cat === 'trans' || cat === 'none' || cat === 'unknown' ? cat : 'key';
  btn.disabled = false;
  btn.className = `key cat-${shownCat}${size}${modified ? ' modified' : ''}${isFound ? ' found' : ''}`;
  setText(mainEl, shown);
  mainEl.hidden = Boolean(icon);
  setIcon(iconEl, icon);
  iconEl.hidden = !icon;
  holdEl.hidden = debug || !plain.hold;
  // Hold on a layer: "⤓" then the layers icon and the number.
  setIcon(holdEl, holdIcon);
  if (!holdIcon) setText(holdEl, debug || !plain.hold ? '' : plain.hold);
  baseEl.hidden = baseLabel === null;
  setText(baseEl, baseLabel === null ? '' : `⌂ ${baseLabel}`);
  // Double tap: marker, and its action in the accessible name and tooltip.
  const shadowDecoded = d.behaviour === 'double_tap' && shadowRec ? decodeAction(actionOf(shadowRec)) : null;
  // Marker only for a real double tap (both records wrapped), not for an inconsistent pair. A hold-tap
  // inside is the double tap (tap side) with its tap-hold (hold side): its own state line.
  const dtDecoded = shadowDecoded?.behaviour === 'double_tap' && shadowDecoded.known ? shadowDecoded : null;
  const dtInner = dtDecoded?.params.inner ?? null;
  const tapHoldInner = dtInner?.known && dtInner.type === BEHAVIOUR.HOLD_TAP ? plainActionLabel(dtInner) : null;
  dtEl.hidden = !dtDecoded;
  const dtLine = dtDecoded
    ? t('app.keymap.stateDoubleTap', { label: debug ? dtDecoded.label : tapHoldInner ? tapHoldInner.main : plainActionLabel(dtInner).full })
    : null;
  const tapHoldLine = !debug && tapHoldInner?.hold ? t('app.keymap.stateTapHold', { label: tapHoldInner.hold }) : null;
  setAttr(btn, 'aria-pressed', String(state.selectedKey === i));
  const baseLine = baseLabel !== null ? t('app.keymap.stateBase', { label: baseLabel }) : null;
  const states = [dtLine, tapHoldLine, baseLine, modified ? t('app.keymap.stateModified') : null, isFound ? t('app.keymap.stateFound') : null]
    .filter(Boolean)
    .map((s) => `, ${s}`)
    .join('');
  if (!debug) {
    // Accessible name: visible label first (WCAG 2.5.3), then position and full action.
    const label = named
      ? [named, pos].join(', ')
      : (plain.main && plain.main !== plain.full ? [plain.main, pos, plain.full] : [plain.main || plain.full, pos]).join(', ');
    setAttr(btn, 'aria-label', `${label}${states}`);
    setAttr(btn, 'title', `${pos}\n${named ?? plain.full}${dtLine !== null ? `\n${dtLine}` : ''}${tapHoldLine !== null ? `\n${tapHoldLine}` : ''}${baseLine !== null ? `\n${baseLine}` : ''}`);
    return;
  }
  // Accessible name: visible label first (WCAG 2.5.3), then index,
  // position, category and full action, layer 0 reminder, states.
  setAttr(btn, 'aria-label', `${t('app.keymap.keyLabelDebug', { main, index: hexIndex(i), pos, category: CATEGORY_NAMES[cat], action: d.label })}${states}`);
  setAttr(
    btn,
    'title',
    `${hexIndex(i)} · ${pos}\n${d.label}${sub ? ` (${sub})` : ''} · ${CATEGORY_NAMES[cat]}` +
      `${dtLine !== null ? `\n${dtLine}` : ''}${tapHoldLine !== null ? `\n${tapHoldLine}` : ''}${baseLine !== null ? `\n${baseLine}` : ''}\n${toHex(rec.raw)}${shadowRec && dtDecoded ? `\n${toHex(shadowRec.raw)}` : ''}`,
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
 * Roving tabindex: a single key has `tabindex=0` (the focused one, else the
 * selected one, else the first available), the others `-1`; Tab enters and
 * leaves the board in one step, arrows move within it.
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
  // Layer 0 reminder on the other layers, for orientation.
  const base = state.layer !== 0 ? new Map((state.target.layer(0)?.records ?? []).map((r) => [r.index, r])) : null;
  const found = state.findMode && state.found && state.layer === 0 ? new Set(state.found.positions) : new Set();
  for (const k of KEY_LAYOUT) {
    const i = k.index;
    const baseRec = base?.get(i);
    updateKeyButton(board.keys.get(i), i, {
      rec: byIndex.get(i),
      shadowRec: byIndex.get(secondSlotIndex(i)) ?? null,
      // A changed double tap (second-set record) marks its key too.
      modified: changed.has(i) || changed.has(secondSlotIndex(i)),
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

/** Label of the layer-0 key recalled by "⌂". */
function baseKeyLabel(d) {
  if (state.debug) return shortActionLabel(d).main;
  const p = plainActionLabel(d);
  return p.main || p.full;
}

const ARROW_DIRECTIONS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** Arrows between keys, from the geometry (not in find mode, which captures everything). */
function onKeymapGridKeydown(e) {
  if (state.findMode || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const dir = ARROW_DIRECTIONS[e.key];
  const from = e.target?.closest?.('button.key[data-key]');
  if (!dir || !from || !board) return;
  e.preventDefault();
  // Absent keys (disabled buttons) do not take focus: keep going in the same direction.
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

/** A click or Tab focuses a key: it becomes the tab stop. */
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
  // The open help popover belongs to the panel about to be replaced: closed first (no listener left behind).
  closeHintPopover();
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
  const shadowOf = (profile) => layerRecord(profile, state.layer, secondSlotIndex(state.selectedKey));
  const [shadow, refShadow] = [shadowOf(state.target), shadowOf(reference())];
  const modified = Boolean(refRec && toHex(refRec.raw) !== toHex(rec.raw)) || Boolean(shadow && refShadow && toHex(shadow.raw) !== toHex(refShadow.raw));
  const focusedId = document.activeElement?.id;
  const picker = currentPicker();
  const doubleTap = currentDoubleTap();
  const delay = keyDelayOf({ reference: reference(), target: state.target, layer: state.layer, index: state.selectedKey });
  fixPickerSlot();
  const d = decodeAction(actionOf(rec));
  replace(
    el,
    keyFactsView({
      layer: state.layer,
      record: rec,
      refRecord: refRec,
      debug: state.debug,
      // Normal mode: the action rendering (modifier icons + key, shortcut, layer…), as for a gesture.
      icon: state.debug ? null : comboView(actionParts(d)),
      refIcon: state.debug || !refRec ? null : comboView(actionParts(decodeAction(actionOf(refRec)))),
    }),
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
            doubleTap,
            onToggleDoubleModifier: onPickerDoubleModifier,
            onToggleHoldModifier: onPickerHoldModifier,
            onToggleTapHoldModifier: onPickerTapHoldModifier,
            onChooseDouble: onPickerChooseDouble,
            delay,
            onDelay: onPickerDelay,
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
  // Focus restored by code, not moved by the user: a help icon (`*-info-btn`, `*-warn-btn`) does not reopen its popover.
  if (focusedId && (focusedId.startsWith('ed-') || focusedId.startsWith('kp-'))) focusQuietly(document.getElementById(focusedId));
}

/** Why no tile is usable (or null). */
function libraryDisabledReason() {
  if (!state.target) return t('app.library.noProfile');
  if (state.selectedKey === null) return t('app.library.chooseKey');
  if (!layerRecord(state.target, state.layer, state.selectedKey)) return t('app.library.missing');
  if (state.busy) return t('app.library.busy');
  if (!canEdit()) return t('app.library.readOnly');
  return null;
}

function libraryProps() {
  const none = { supported: false, tap: null, mods: [], hold: null };
  // « Double tap » / « Tap-hold » slots: the library fills the double-tap picker (tap-hold = its hold).
  const dt = state.pickerSlot === 'double' || state.pickerSlot === 'tapHold' ? currentDoubleTap() : null;
  return {
    catalog: libraryCatalog(),
    tab: state.libraryTab,
    query: state.libraryQuery,
    closed: state.libraryClosed,
    picker: dt ? (dt.picker ?? none) : (currentPicker() ?? none),
    activeSlot: state.pickerSlot,
    statusOf: dt ? (tile) => (state.pickerSlot === 'tapHold' ? tapHoldTileStatus(dt, tile, editorCtx()) : doubleTileStatus(dt, tile, editorCtx())) : null,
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
      // Only the body is redrawn: the field keeps focus and caret.
      $('#lib-panel')?.replaceWith(libraryBodyView(libraryProps()));
      for (const tab of document.querySelectorAll('#action-library [role="tab"]')) tab.setAttribute('aria-selected', String(!q.trim() && tab.id === `lib-tab-${state.libraryTab}`));
    },
    onTile: onPickerTile,
    draggable: canEdit(),
    onToggleGroup: (key, open) => {
      if (open) state.libraryClosed.delete(key);
      else state.libraryClosed.add(key);
    },
  };
}

/** Action library: redrawn keeping focus (same tile, same tab) and scroll position. */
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
    modifiers: KEY_MODIFIERS,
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

/** Readable name of a module config ("Touch"), for the list of changes. */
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
  // A failed flash report stays visible even if the readback failed.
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
  const groups = state.debug ? null : changeGroups(differences(), { reference: ref, target: state.target, moduleName: moduleNameOf });
  replace($('#flash-plan'), planView({ dirty, ...info, groups, debug: state.debug }));
  const simulate = simulateChecked();
  const btn = $('#btn-flash');
  // Icon and label: "Simulate the write" or "Write to keyboard…" (replaced only when they change).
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
// "Changes to write" dialog and "Device" panel
// ---------------------------------------------------------------------------

const changesDialogOpen = () => isDialogOpen($('#changes-dialog'));

/** Did the last flash end badly? (failed report) */
const flashFailed = () => Boolean(state.report && !state.report.ok);

/**
 * "Changes (n)" button in the top bar: n = number of differences with
 * the read (`differences()`), not plan commands. Neutral when n = 0 but
 * enabled while the dialog content is visible: a failed flash report must stay
 * reachable. A failed flash is flagged on the button (alert style and
 * "write failed" mention).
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
  btn.setAttribute('aria-expanded', String(changesDialogOpen()));
  syncChangesDialogLock($('#btn-changes-close'), changesDialogLocked());
  // Nothing left to show (disconnection): the dialog closes.
  if (!available && changesDialogOpen()) closeChangesDialogNow();
}

const changesDialogParts = () => ({ dialog: $('#changes-dialog'), title: $('#flash-title'), button: $('#btn-changes'), content: $('#flash'), main: $('#main') });

/** Operation running (a write): the user cannot close the dialog, its report will be shown. */
const changesDialogLocked = () => state.busy;

function openChangesDialogNow() {
  // As before any dialog: find mode must not capture input in it.
  exitFindMode();
  if (openChangesDialog(changesDialogParts())) renderDialogMessages();
}

/** Closes without condition (also used when nothing is left to show). */
function closeChangesDialogNow() {
  closeChangesDialog(changesDialogParts());
  renderDialogMessages();
}

function onChangesToggle() {
  if (!changesDialogOpen()) openChangesDialogNow();
  else if (!changesDialogLocked()) closeChangesDialogNow();
}

/** Close paths: Esc (native `cancel`), ×, backdrop click, refused while locked; all end with the `close` event. */
function setupChangesDialog() {
  setupChangesDialogClose({
    dialog: $('#changes-dialog'),
    closeButton: $('#btn-changes-close'),
    isLocked: changesDialogLocked,
    onClose: closeChangesDialogNow,
    onAfterClose: () => {
      afterChangesDialogClose(changesDialogParts());
      renderDialogMessages();
    },
  });
}

/**
 * "Device" panel (`<details>`): closed by Escape (focus back to
 * the summary), by a click elsewhere, or when focus moves outside the panel.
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
  // `relatedTarget` null (click on panel text, window left): the panel stays open.
  details.addEventListener('focusout', (e) => {
    if (details.open && e.relatedTarget && !details.contains(e.relatedTarget)) details.open = false;
  });
}

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

/**
 * Arrows between tabs (roving tabindex). Orientation read from the list:
 * up/down if `aria-orientation="vertical"` (view rail), left/right otherwise.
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

/** Web Serial usable on this page: API present and secure context (https or localhost). */
function serialUsable() {
  return isWebSerialAvailable() && Boolean(globalThis.isSecureContext);
}

function showSupportNotice() {
  const el = $('#serial-support');
  if (serialUsable()) {
    el.hidden = true;
    return;
  }
  // Detected cause first, then the three conditions.
  let cause;
  if (location.protocol === 'file:') cause = msg('app.support.file');
  else if (!window.isSecureContext) cause = msg('app.support.insecure');
  else cause = msg('app.support.noSerial');
  // Text written here: the static HTML translation must no longer replace it.
  delete el.dataset.i18n;
  setLiveText('#serial-support', () => t('app.support.notice', { cause }));
  el.classList.add('bad');
  el.hidden = false;
}

function init() {
  // Locale before any render: static HTML and views are written in this locale.
  setLocale(preferredLocale());
  // Static HTML button icons (before translations, which only touch labels).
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
  // Initial state forced (some browsers restore checkboxes on reload):
  // simulation unchecked, backup before flash per the stored setting.
  applyFlashOptions({ type: 'init', storedAutoBackup: loadAutoBackupSetting(safeLocalStorage()) });
  $('#chk-simulate').addEventListener('change', renderFlash);
  // Storage refused: the choice applies to this page only.
  $('#chk-auto-backup').addEventListener('change', (e) => saveAutoBackupSetting(safeLocalStorage(), e.target.checked));
  $('#btn-flash').addEventListener('click', onFlashClick);
  $('#btn-flash-confirm').addEventListener('click', onFlashConfirm);
  $('#btn-find').addEventListener('click', onFindToggle);
  $('#debug-toggle').addEventListener('change', onDebugToggle);
  // Stored theme: buttons built with the active choice (the <html> attribute is already set by the <head> script).
  const themeChoice = loadThemeSetting(safeLocalStorage());
  replace($('#theme-picker'), ...themePickerView(themeChoice, chooseTheme));
  applyTheme(themeChoice);
  $('#theme-picker').addEventListener('keydown', onThemeKeydown);
  // Choice made in another tab (or storage cleared: key null): apply it here.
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
    // Clipboard refused: select the log for a manual copy.
    $('#log-panel').open = true;
    $('#log').textContent = logText();
    const selected = selectContents($('#log'));
    setLiveText('#log-status', () => t(selected ? 'app.log.copyRefusedSelected' : 'app.log.copyRefused'));
  });
  $('#btn-probe-macros').addEventListener('click', onProbeMacros);
  $('#btn-probe-copy').addEventListener('click', onProbeCopy);
  $('#btn-clear-log').addEventListener('click', () => {
    logEntries.length = 0;
    $('#log').textContent = '';
    setLiveText('#log-status', () => t('app.log.cleared'));
  });
  for (const v of VIEWS) {
    $(`#tab-${v}`).addEventListener('click', () => {
      if (v !== 'keymap') exitFindMode();
      // Each view opens at the top of the main area (which scrolls on its own).
      if (state.view !== v) $('#main').scrollTop = 0;
      state.view = v;
      renderProfile();
    });
  }
  $('#btn-changes').addEventListener('click', onChangesToggle);
  $('#btn-undo').addEventListener('click', onUndoClick);
  $('#btn-redo').addEventListener('click', onRedoClick);
  document.addEventListener('keydown', onHistoryKeydown);
  setupChangesDialog();
  setupDevicePanel();
  setupTabsKeyboard($('#view-tabs'));
  setupTabsKeyboard($('#layer-tabs'));
  $('#keymap-grid').addEventListener('keydown', onKeymapGridKeydown);
  $('#keymap-grid').addEventListener('focusin', onKeymapGridFocusin);
  $('#action-library').addEventListener('dragstart', onLibraryDragstart);
  $('#keymap-grid').addEventListener('dragover', onBoardDragover);
  $('#keymap-grid').addEventListener('dragleave', onBoardDragleave);
  $('#keymap-grid').addEventListener('drop', onBoardDrop);
  document.addEventListener('dragend', endTileDrag);
  // `dragend` may never fire if a re-render detached the source tile.
  document.addEventListener('drop', endTileDrag);

  window.addEventListener('beforeunload', (e) => {
    if (state.session?.busy || state.busy || isDirty()) {
      // `preventDefault()` is the standard form. `returnValue = ''` is deprecated but
      // still needed for Chrome/Edge < 119, the only targeted browsers (Web Serial).
      e.preventDefault();
      e.returnValue = '';
    }
  });
  renderAll();
}

init();
