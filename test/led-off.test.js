// Switched-off LED: `00 00 96` (H = 0, S = 150), the official "LED OFF" state
// of NayaFlow 1.25 (palette swatch `led-off`, colour `#xxxxxx` in its
// database), verified on the keyboard on 2026-11-30 (real flash below). Model (the only accepted out-of-range value), whitelist, write
// plan and frame, LED tab model (switch off, already off, read off, relight),
// undo / redo, change summary and rendering of the LED tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom } from './helpers/fake-dom.js';
import { fromHex, toHex } from '../src/protocol/bytes.js';
import { decodeFrame, encodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { PlanError, Profile, compareProfiles, diffToWritePlan, fromBackup, setLedValues, toBackup } from '../src/model/profile.js';
import { moduleConfigTypes } from '../src/model/module-settings.js';
import { LED_BARS, LED_OFF_VALUE, decodeLedValue, encodeLedColor, isLedOff, ledValueProblems, ledValueToHex } from '../src/model/led-colors.js';
import {
  allLedIndices,
  applyLedColor,
  applyLedColorToAllMaps,
  applyLedOff,
  applyLedOffToAllMaps,
  ledMapModel,
  resetLeds,
} from '../src/ui/led-editor-model.js';
import { ledGroups } from '../src/ui/format.js';
import { changeSummary } from '../src/ui/change-summary.js';
import { EditHistory, commitEdit } from '../src/ui/edit-history.js';
import { ledScreenView } from '../src/ui/led-view.js';
import { planToFrames } from '../src/device/session.js';
import { moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { errorMessage, msg, setLocale, t } from '../src/i18n/index.js';

setLocale('fr');

const base = readEpisodes('lecture')[0].profile;
const [BEFORE] = moduleEpisodes('couleurs')
  .filter((e) => e.kind === 'read')
  .map((r) => withModuleRead(base, r));
const frames = (plan, device = BEFORE) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));
const hx = (u) => toHex(u);
const OFF = Uint8Array.from(LED_OFF_VALUE);
const ledFrame = (data) => ({ src: 0x00, dst: 0x50, id: 0, type: 0x30, cmd: 0x100e, status: 0, data: Uint8Array.from(data) });

// --- Model ------------------------------------------------------------------------

test('model: LED_OFF_VALUE = 00 00 96, isLedOff only for exactly these 3 bytes', () => {
  assert.equal(hx(OFF), '00 00 96');
  assert.ok(Object.isFrozen(LED_OFF_VALUE));
  assert.equal(isLedOff(OFF), true);
  assert.equal(isLedOff([0x00, 0x00, 0x96]), true);
  assert.equal(isLedOff(Uint8Array.of(0x45, 0, 0, 0x96).subarray(1)), true);
  for (const v of [[0, 0, 0x97], [0, 0, 0x95], [1, 0, 0x96], [0, 1, 0x96], [0, 0, 0], [0, 0, 0x96, 0], [0, 0], null, undefined]) {
    assert.equal(isLedOff(v), false, String(v));
  }
});

test('model: decodeLedValue and ledValueToHex represent the switched-off state (no colour)', () => {
  assert.deepEqual(decodeLedValue(OFF), { hue: 0, saturation: 150, off: true });
  assert.deepEqual(decodeLedValue(Uint8Array.of(0, 0, 0x64)), { hue: 0, saturation: 100, off: false });
  assert.equal(ledValueToHex(OFF), null);
  // Other out-of-range values keep their clamped colour (they are refused elsewhere).
  assert.equal(ledValueToHex(Uint8Array.of(0, 0, 0x97)), '#ff0000');
  assert.equal(ledValueToHex(Uint8Array.of(0, 0, 0)), '#ffffff');
});

test('model: ledValueProblems accepts exactly 00 00 96, and no other out-of-range value', () => {
  assert.deepEqual(ledValueProblems(OFF), []);
  assert.match(ledValueProblems(Uint8Array.of(0, 0, 0x97)).join(), /saturation 151 hors 0\.\.100/);
  assert.match(ledValueProblems(Uint8Array.of(0, 0, 0x65)).join(), /saturation 101 hors 0\.\.100/);
  assert.match(ledValueProblems(Uint8Array.of(0x01, 0, 0x96)).join(), /saturation 150 hors 0\.\.100/);
  assert.match(ledValueProblems(Uint8Array.of(0x68, 0x01, 0x96)).join(), /teinte 360° hors 0\.\.359,saturation 150/);
  assert.match(ledValueProblems(Uint8Array.of(0x68, 0x01, 0x64)).join(), /teinte 360° hors 0\.\.359/);
  // setLedValues (single entry point of LED values) accepts it.
  assert.equal(hx(setLedValues(BEFORE, 2, [0x45], LED_OFF_VALUE).ledMap(2).records[0x45].raw), '45 00 00 96');
  assert.throws(() => setLedValues(BEFORE, 2, [0x45], [0, 0, 0x97]), /saturation 151/);
});

// --- Whitelist ------------------------------------------------------------------------

test('whitelist: WRITE LED MAP DATA accepts 00 00 96 and nothing else out of range', () => {
  const ctx = { writeEnabled: true };
  assertAllowed(ledFrame([2, 0x45, 0x00, 0x00, 0x96]), ctx);
  assertAllowed(ledFrame([2, 0x00, 0x00, 0x00, 0x96, 0x45, 0x0e, 0x01, 0x64, 0x87, 0x00, 0x00, 0x96]), ctx);
  const deny = (data, pattern) =>
    assert.throws(
      () => assertAllowed(ledFrame(data), ctx),
      (e) => e instanceof WhitelistError && pattern.test(errorMessage(e, 'fr')),
      toHex(Uint8Array.from(data)),
    );
  deny([2, 0x45, 0x00, 0x00, 0x97], /LED 0x45 : saturation 151 hors 0\.\.100/);
  deny([2, 0x45, 0x00, 0x00, 0x65], /LED 0x45 : saturation 101 hors 0\.\.100/);
  deny([2, 0x45, 0x68, 0x01, 0x64], /LED 0x45 : teinte 360° hors 0\.\.359/);
  deny([2, 0x45, 0xff, 0xff, 0xff], /LED 0x45 : teinte 65535° hors 0\.\.359 ; saturation 255 hors 0\.\.100/);
  deny([2, 0x45, 0x01, 0x00, 0x96], /LED 0x45 : saturation 150 hors 0\.\.100/);
  deny([2, 0x45, 0x00, 0x01, 0x96], /LED 0x45 : saturation 150 hors 0\.\.100/);
  // A valid off LED does not hide a bad one further on.
  deny([2, 0x45, 0x00, 0x00, 0x96, 0x46, 0x00, 0x00, 0x97], /LED 0x46 : saturation 151/);
  // Still a write: refused without writeEnabled.
  assert.throws(() => assertAllowed(ledFrame([2, 0x45, 0x00, 0x00, 0x96]), {}), WhitelistError);
});

// --- Plan and frame ------------------------------------------------------------------------

test('plan: LED 0x45 of map 2 switched off → DATA 02 45 00 00 96, frame from the encoder, allowed', () => {
  const t1 = applyLedOff(BEFORE, BEFORE, 2, [0x45]);
  const plan = diffToWritePlan(BEFORE, t1);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].cmd, 0x100e);
  assert.equal(hx(plan[0].data), '02 45 00 00 96');
  const expected = toHex(encodeFrame({ src: 0x00, dst: 0x50, id: 0, type: 0x30, cmd: 0x100e, status: 0, data: Uint8Array.of(0x02, 0x45, 0x00, 0x00, 0x96) }));
  assert.deepEqual(frames(plan), [expected]);
  assertAllowed(decodeFrame(Uint8Array.from(expected.split(' '), (b) => parseInt(b, 16))), { writeEnabled: true });
  // The read is not modified.
  assert.equal(hx(BEFORE.ledMap(2).records[0x45].value), '26 00 64');
});

test('switch off again → same object, empty plan; undo → empty plan; redo → same frame', () => {
  const t1 = applyLedOff(BEFORE, BEFORE, 2, [0x45]);
  assert.equal(applyLedOff(BEFORE, t1, 2, [0x45]), t1);
  assert.deepEqual(diffToWritePlan(t1, applyLedOff(BEFORE, t1, 2, [0x45])), []);
  const h = new EditHistory();
  assert.equal(commitEdit(h, BEFORE, t1, msg('app.history.ledOff', { layer: 2, count: 1 })), true);
  assert.equal(String(h.undoLabel), 'LED éteinte, couche 2');
  const undone = h.undo();
  assert.equal(undone.target, BEFORE);
  assert.deepEqual(diffToWritePlan(BEFORE, undone.target), []);
  const redone = h.redo();
  assert.equal(redone.target, t1);
  assert.equal(hx(diffToWritePlan(BEFORE, redone.target)[0].data), '02 45 00 00 96');
});

test('relight: a colour on a switched-off LED writes the colour; back to the read colour → empty plan', () => {
  const off = applyLedOff(BEFORE, BEFORE, 2, [0x45]);
  const red = applyLedColor(BEFORE, off, 2, [0x45], '#ff0000');
  assert.equal(hx(red.ledMap(2).records[0x45].value), '00 00 64');
  assert.equal(hx(diffToWritePlan(BEFORE, red)[0].data), '02 45 00 00 64');
  const back = applyLedColor(BEFORE, off, 2, [0x45], '#ffa200');
  assert.deepEqual(diffToWritePlan(BEFORE, back), []);
  assert.equal(back.ledMap(2).records[0x45], BEFORE.ledMap(2).records[0x45]);
});

test('read switched off: displayed as off, not modified; switch off again keeps the read record; restored after a colour', () => {
  const READ = setLedValues(BEFORE, 2, [0x45, 0x58], LED_OFF_VALUE);
  const m = ledMapModel({ reference: READ, target: READ, mapIndex: 2 });
  const row = m.keys.find((r) => r.index === 0x45);
  assert.deepEqual([row.hex, row.off, row.readHex, row.readOff, row.bytes, row.modified], [null, true, null, true, '00 00 96', false]);
  // Bar 1: only its first LED (0x58) is off → mixed, not off.
  assert.equal(m.bars[0].off, false);
  assert.equal(m.bars[0].hex, null);
  assert.equal(m.bars[0].mixed, true);
  assert.equal(m.allOff, false);
  assert.equal(applyLedOff(READ, READ, 2, [0x45]), READ);
  const colored = applyLedColor(READ, READ, 2, [0x45], '#00ff00');
  const again = applyLedOff(READ, colored, 2, [0x45]);
  assert.equal(again.ledMap(2).records.find((r) => r.index === 0x45), READ.ledMap(2).records.find((r) => r.index === 0x45));
  assert.deepEqual(diffToWritePlan(READ, again), []);
  // Raw view (debug): the off group has no colour.
  const g = ledGroups(READ.ledMap(2).records).find((x) => x.value === '00 00 96');
  assert.deepEqual([g.off, g.hex, g.count], [true, null, 2]);
  // Reapplying every displayed state changes nothing.
  let tt = READ;
  for (const r of [...m.keys, ...m.others]) tt = r.off ? applyLedOff(READ, tt, 2, [r.index]) : applyLedColor(READ, tt, 2, [r.index], r.hex);
  assert.equal(tt, READ);
});

test('bars, whole layer and all layers switched off; allOff; colour over the whole layer relights everything', () => {
  const bar = LED_BARS[0];
  const t1 = applyLedOff(BEFORE, BEFORE, 2, bar.indices);
  const plan = diffToWritePlan(BEFORE, t1);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].data.length, 1 + 24 * 4);
  assert.ok(ledMapModel({ reference: BEFORE, target: t1, mapIndex: 2 }).bars[0].off);
  const layer = applyLedOff(BEFORE, BEFORE, 2, allLedIndices(BEFORE, 2));
  assert.equal(ledMapModel({ reference: BEFORE, target: layer, mapIndex: 2 }).allOff, true);
  assert.equal(applyLedOff(BEFORE, layer, 2, allLedIndices(layer, 2)), layer);
  for (const f of frames(diffToWritePlan(BEFORE, layer))) assertAllowed(decodeFrame(Uint8Array.from(f.split(' '), (b) => parseInt(b, 16))), { writeEnabled: true });
  const all = applyLedOffToAllMaps(BEFORE, BEFORE);
  for (const { index } of all.ledMaps) assert.equal(ledMapModel({ reference: BEFORE, target: all, mapIndex: index }).allOff, true, `map ${index}`);
  assert.equal(applyLedOffToAllMaps(BEFORE, all), all);
  const relit = applyLedColorToAllMaps(BEFORE, all, '#0000ff');
  for (const { index } of relit.ledMaps) assert.ok(relit.ledMap(index).records.every((r) => hx(r.value) === hx(encodeLedColor('#0000ff'))));
  assert.deepEqual(diffToWritePlan(BEFORE, resetLeds(BEFORE, layer, 2, allLedIndices(layer, 2))), []);
});

test('change summary: switched-off LEDs on their own line', () => {
  let t1 = applyLedOff(BEFORE, BEFORE, 2, [0x45, 0x46]);
  t1 = applyLedColor(BEFORE, t1, 2, [0x47], '#0000ff');
  const lines = changeSummary(compareProfiles(BEFORE, t1), { reference: BEFORE, target: t1 });
  assert.ok(lines.includes('Couleurs, couche 2 : 2 LED éteintes'), lines.join(' | '));
  assert.ok(lines.includes('Couleurs, couche 2 : 1 LED'), lines.join(' | '));
  setLocale('en');
  try {
    const one = changeSummary(compareProfiles(BEFORE, applyLedOff(BEFORE, BEFORE, 2, [0x45])), { reference: BEFORE, target: applyLedOff(BEFORE, BEFORE, 2, [0x45]) });
    assert.deepEqual(one, ['Colors, layer 2: 1 LED switched off']);
    assert.equal(t('app.history.ledOff', { layer: 2, count: 1 }), 'LED switched off, layer 2');
  } finally {
    setLocale('fr');
  }
});

// --- Rendering of the LED tab -------------------------------------------------------------

installFakeDom();

function byId(nodes, id) {
  for (const n of [nodes].flat(Infinity)) {
    if (!n) continue;
    if (n.getAttribute?.('id') === id) return n;
    for (const c of n.walk?.() ?? []) if (c.getAttribute?.('id') === id) return c;
  }
  return null;
}
const keyLabel = () => ({ main: 'A', description: 'somewhere', full: 'A', icon: null });
const screen = ({ reference = BEFORE, target, debug = false, selected = 0x45, editable = true, handlers = new Proxy({}, { get: () => () => {} }) }) =>
  ledScreenView({ reference, target, mapIndex: 2, selected, editable, keyLabel, layerName: (i) => `Couche ${i}`, handlers, debug });

test('LED tab: switched-off key hatched, no colour, crossed bulb; detail “Éteinte”; debug shows 00 00 96', () => {
  const t1 = applyLedOff(BEFORE, BEFORE, 2, [0x45]);
  for (const locale of ['fr', 'en']) {
    setLocale(locale);
    const off = t('led.off.state');
    const view = screen({ target: t1 });
    const key = byId(view, 'led-key-69');
    assert.ok(key.classList.contains('off'));
    const body = [...key.walk()].find((n) => n.getAttribute?.('class') === 'led-body');
    assert.equal(body.getAttribute('fill'), null);
    assert.ok([...key.walk()].some((n) => n.getAttribute?.('data-icon') === 'led-off'));
    const label = [...key.walk()].find((n) => n.getAttribute?.('class') === 'led-key-label');
    assert.equal(label.style.color, undefined);
    assert.ok(label.style.top);
    assert.match(key.getAttribute('aria-label'), new RegExp(off));
    assert.match(key.getAttribute('title'), new RegExp(off));
    assert.ok([...byId(view, 'led-off-sel').walk()].length > 0);
    assert.equal(byId(view, 'led-off-sel').disabled, true);
    assert.match(byId(view, 'led-color-sel').value, /^#[0-9a-f]{6}$/);
    const panel = [view].flat(Infinity).find(Boolean);
    assert.ok(panel.textContent.includes(off));
    const debug = screen({ target: t1, debug: true });
    assert.ok([debug].flat(Infinity).find(Boolean).textContent.includes(`${off} · `));
    assert.match([debug].flat(Infinity).find(Boolean).textContent, /00 00 96/);
    // Another key keeps its colour.
    const other = byId(view, 'led-key-70');
    assert.equal(other.classList.contains('off'), false);
    assert.ok([...other.walk()].some((n) => n.getAttribute?.('class') === 'led-body' && /^#/.test(n.getAttribute('fill'))));
  }
  setLocale('fr');
  // Lit LED: the off buttons are enabled.
  const view = screen({ target: BEFORE });
  const btn = byId(view, 'led-off-sel');
  assert.ok(!btn.disabled);
  for (const b of LED_BARS) assert.ok(byId(view, `led-bar-${b.key}-off`), b.key);
  assert.ok(byId(view, 'led-all-off'));
  assert.ok(byId(view, 'led-all-off-maps'));
});

test('LED tab: mixed bar whose first LED is off shows “mixte”, not “Éteinte”; its off button stays enabled', () => {
  setLocale('fr');
  const READ = setLedValues(BEFORE, 2, [LED_BARS[0].first], LED_OFF_VALUE);
  const bar = ledMapModel({ reference: READ, target: READ, mapIndex: 2 }).bars[0];
  assert.deepEqual([bar.off, bar.mixed, bar.hex], [false, true, null]);
  const view = screen({ reference: READ, target: READ });
  const btn = byId(view, `led-bar-${LED_BARS[0].key}-off`);
  assert.ok(!btn.disabled);
  // The row of bar 1 (paragraph holding its off button): "mixte" (value and badge), never "Éteinte".
  const rowNode = [...[view].flat(Infinity).find(Boolean).walk()].find((n) => n.tagName?.toLowerCase() === 'p' && n.children.includes(btn));
  assert.ok(rowNode, 'bar row');
  const rowText = rowNode.textContent;
  assert.match(rowText, /mixte/);
  assert.doesNotMatch(rowText, /Éteinte/);
  // Whole bar off: “Éteinte”, button disabled.
  const allOff = applyLedOff(READ, READ, 2, LED_BARS[0].indices);
  const v2 = screen({ reference: READ, target: allOff });
  assert.equal(byId(v2, `led-bar-${LED_BARS[0].key}-off`).disabled, true);
});

test('LED tab: “Switch off all layers” disabled once every layer is off; no “not verified” notice left', () => {
  setLocale('fr');
  const all = applyLedOffToAllMaps(BEFORE, BEFORE);
  assert.equal(byId(screen({ target: all }), 'led-all-off-maps').disabled, true);
  assert.equal(byId(screen({ target: all }), 'led-all-off').disabled, true);
  const one = applyLedOff(BEFORE, BEFORE, 2, allLedIndices(BEFORE, 2));
  assert.ok(!byId(screen({ target: one }), 'led-all-off-maps').disabled);
  assert.equal(byId(screen({ target: one }), 'led-all-off').disabled, true);
  // Verified on the keyboard (2026-11-30): the reservation notice is gone, in both modes and languages.
  for (const locale of ['fr', 'en']) {
    setLocale(locale);
    for (const debug of [false, true]) {
      const text = [screen({ target: BEFORE, debug })].flat(Infinity).find(Boolean).textContent;
      assert.doesNotMatch(text, /pas encore vérifi|not yet (verified|checked)/, `${locale} debug=${debug}`);
    }
  }
  setLocale('fr');
});

test('import: a backup holding an LED at 00 00 97 is refused by the plan; 00 00 96 is accepted', () => {
  const backup = toBackup(BEFORE);
  const map2 = backup.raw.ledMaps.find((m) => m.index === 2);
  const patch = (value) => {
    const copy = structuredClone(backup);
    const bytes = copy.raw.ledMaps.find((m) => m.index === 2).hex.split(' ');
    const at = bytes.findIndex((b, i) => i % 4 === 0 && b === '45');
    bytes.splice(at + 1, 3, ...value);
    copy.raw.ledMaps.find((m) => m.index === 2).hex = bytes.join(' ');
    return fromBackup(JSON.stringify(copy));
  };
  assert.ok(map2);
  const bad = patch(['00', '00', '97']);
  assert.throws(
    () => diffToWritePlan(BEFORE, bad),
    (e) => e instanceof PlanError && /LED 0x45 : couleur 00 00 97 non inscriptible \(saturation 151 hors 0\.\.100\)/.test(errorMessage(e, 'fr')),
  );
  const ok = patch(['00', '00', '96']);
  assert.equal(hx(diffToWritePlan(BEFORE, ok)[0].data), '02 45 00 00 96');
});

// --- Real flash from the LED tab (2026-11-30, 16:23:25): LEDs 0x01 and 0x11 of layer 2 switched off ---
//
// Page log (Left firmware 0.3.41.0). The user saw the key switched off on the
// keyboard. Only the first packet (ID 02, LEDs 0x00-0x3B and the start of
// 0x3C) of the read-back of map 2 was kept; before the write it held
// `01 00 00 00` and `11 00 00 00`. The map is rebuilt from that packet over
// the `lecture` read (the LEDs after 0x3B are not touched by this write).
const REAL_LED_OFF = {
  write: 'aa 00 50 00 30 0c 10 0e 00 02 01 00 00 96 11 00 00 96 0c 04',
  ack: 'aa 50 00 00 30 04 10 0e 00 02 1c 04',
  afterFirstPacket:
    'aa 50 00 02 30 f5 10 0d 01 02 00 84 00 64 01 00 00 96 02 84 00 64 03 84 00 64 04 84 00 64 05 84 00 64 06 00 00 64 07 84 00 64 08 84 00 64 09 84 00 64 0a 84 00 64 0b 84 00 64 0c 84 00 64 0d 84 00 64 0e 84 00 64 0f 84 00 64 10 84 00 64 11 00 00 96 12 84 00 64 13 84 00 64 14 84 00 64 15 84 00 64 16 84 00 64 17 84 00 64 18 84 00 64 19 84 00 64 1a 84 00 64 1b 84 00 64 1c 84 00 64 1d 84 00 64 1e 84 00 64 1f 84 00 64 20 84 00 64 21 84 00 64 22 84 00 64 23 84 00 64 24 84 00 64 25 84 00 64 26 84 00 64 27 84 00 64 28 84 00 64 29 84 00 64 2a 84 00 64 2b 84 00 64 2c 84 00 64 2d 84 00 64 2e 84 00 64 2f 84 00 64 30 84 00 64 31 84 00 64 32 84 00 64 33 84 00 64 34 84 00 64 35 84 00 64 36 84 00 64 37 84 00 64 38 84 00 64 39 84 00 64 3a 84 00 64 3b 84 00 64 3c a6 04',
};

/** `base` with map 2 records 0x00-0x3B taken from a first 0x100D packet (DATA = [map] then records). */
function withFirstPacket(packetData) {
  const records = packetData.subarray(1, 1 + 0x3c * 4);
  const maps = base.streams().ledMaps.map((m) => {
    if (m.index !== 2) return m;
    const stream = Uint8Array.from(m.stream);
    for (let i = 0; i < records.length; i += 4) {
      const at = stream.findIndex((b, j) => j % 4 === 0 && b === records[i]);
      stream.set(records.subarray(i, i + 4), at);
    }
    return { index: 2, stream };
  });
  return Profile.fromStreams({ ...base.streams(), ledMaps: maps });
}

test('real flash (2026-11-30, 16:23): LEDs 0x01 and 0x11 of layer 2 switched off, frame, ack and read-back byte for byte', () => {
  const afterPacket = decodeFrame(fromHex(REAL_LED_OFF.afterFirstPacket));
  assert.deepEqual([afterPacket.cmd, afterPacket.id, afterPacket.status, afterPacket.data[0]], [0x100d, 2, 1, 2]);
  // The same packet before the write: 0x01 and 0x11 at 00 00 00, checksum from the codec.
  const beforeData = Uint8Array.from(afterPacket.data);
  for (const led of [0x01, 0x11]) beforeData.set([0, 0, 0], 1 + led * 4 + 1);
  const beforePacket = encodeFrame({ ...afterPacket, data: beforeData });
  assert.equal(toHex(beforePacket.subarray(0, -2)), REAL_LED_OFF.afterFirstPacket.slice(0, -6).replace('01 00 00 96', '01 00 00 00').replace('11 00 00 96', '11 00 00 00'));
  // XOR checksum unchanged (a6): the two 0x96 bytes cancel out.
  assert.equal(toHex(beforePacket.subarray(-2)), 'a6 04');
  const read = withFirstPacket(decodeFrame(beforePacket).data);
  assert.equal(toHex(read.ledMap(2).records.find((r) => r.index === 0x01).value), '00 00 00');
  assert.equal(toHex(read.ledMap(2).records.find((r) => r.index === 0x11).value), '00 00 00');
  // Edit from the LED tab, then the write plan.
  const target = applyLedOff(read, read, 2, [0x01, 0x11]);
  const plan = diffToWritePlan(read, target);
  assert.equal(plan.length, 1);
  assert.deepEqual(frames(plan, read), [REAL_LED_OFF.write]);
  assertAllowed(decodeFrame(fromHex(REAL_LED_OFF.write)), { writeEnabled: true });
  assert.equal(toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100e, status: 0, data: Uint8Array.of(2) })), REAL_LED_OFF.ack);
  // Read-back: 0x01 and 0x11 are switched off, nothing else moved, nothing left to write.
  const after = withFirstPacket(afterPacket.data);
  const row = (i) => ledMapModel({ reference: after, target: after, mapIndex: 2 }).keys.find((r) => r.index === i);
  for (const i of [0x01, 0x11]) assert.deepEqual([row(i).off, row(i).hex, row(i).bytes], [true, null, '00 00 96']);
  assert.equal(row(0x06).off, false);
  assert.deepEqual(diffToWritePlan(after, target), []);
});
