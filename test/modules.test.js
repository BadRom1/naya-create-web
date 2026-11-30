// Module settings (Touch, Track, Tune): replay of the real frames of
// strace-modules.txt (fixture `modules`), refusals, ticks ↔ angle conversions,
// whitelist, fake keyboard and UI model.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { concatBytes, toHex } from '../src/protocol/bytes.js';
import { STATUS, decodeFrame, encodeFrame } from '../src/protocol/frame.js';
import { WhitelistError, assertAllowed } from '../src/protocol/whitelist.js';
import { PlanError, Profile, diffToWritePlan, setModuleSetting } from '../src/model/profile.js';
import {
  MODULE_TYPE,
  TICK_ANGLES,
  angleToTicks,
  decodeSetting,
  encodeSetting,
  gestureSlotName,
  moduleConfigTypes,
  moduleRecordName,
  settingDefs,
  settingWriteProblems,
  ticksToAngle,
} from '../src/model/module-settings.js';
import { Session, planToFrames } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { applySetting, defaultModuleConfig, gestureModel, moduleConfigEntries, resetRecord, settingRows } from '../src/ui/module-editor-model.js';
import { loadFixture, moduleEpisodes, readEpisodes, withModuleRead } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { errorMessage, setLocale } from '../src/i18n/index.js';
import { fr } from './helpers/i18n.js';

// Expected texts are in French (the UI's original language).
setLocale('fr');

const base = readEpisodes('lecture')[0].profile; // firmware 0.3.41.0, layers and LEDs from the read capture
const eps = moduleEpisodes();
const reads = eps.filter((e) => e.kind === 'read').map((r) => withModuleRead(base, r));
const flashes = eps.filter((e) => e.kind === 'write');
const frames = (plan, device) => planToFrames(plan, { moduleConfigTypes: moduleConfigTypes(device) }).map((f) => toHex(f));
const TYPES = new Map([[0, 0x80], [1, 0x00], [2, 0x01], [3, 0x02]]);

function refuses(device, target, pattern) {
  assert.throws(
    () => diffToWritePlan(device, target),
    (e) => e instanceof PlanError && pattern.test(errorMessage(e, 'fr')),
  );
}

/** Copy of a profile with one config record replaced by `raw` (unchecked). */
function withConfigRecord(profile, config, index, raw) {
  const s = profile.streams();
  return Profile.fromStreams({
    ...s,
    moduleConfigs: s.moduleConfigs.map((c) => {
      if (c.index !== config) return c;
      const recs = Profile.fromStreams({ ...s, moduleConfigs: [c] }).moduleConfigs[0].records;
      return { index: config, stream: concatBytes(...recs.map((r) => (r.index === index ? raw : r.raw))) };
    }),
  });
}

/** Copy of a profile whose config list gives other types (3rd byte of the entries). */
function withListTypes(profile, types) {
  const raw = profile.moduleConfigList.raw.slice();
  for (const e of profile.moduleConfigList.entries) {
    const at = raw.findIndex((_, i) => raw.subarray(i, i + e.raw.length).every((b, k) => b === e.raw[k]));
    if (e.index in types) raw[at + 2] = types[e.index];
  }
  return Profile.fromStreams({ ...profile.streams(), moduleConfigList: raw });
}

// --- The capture ------------------------------------------------------------

test('modules fixture: 7 reads, 6 flashes, 8 acknowledged writes (same CMD, STATUS 00, DATA = [config])', () => {
  assert.equal(reads.length, 7);
  assert.equal(flashes.length, 6);
  assert.deepEqual(flashes.map((f) => f.frames.length), [1, 1, 1, 1, 1, 3]);
  for (const f of flashes.flatMap((x) => x.frames)) {
    const cfg = f.frame.data[0];
    assert.equal(f.frame.id, 0);
    assert.equal(f.frame.status, 0);
    assert.equal(f.ack, toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(cfg) })));
  }
  // Order of reads and writes in the capture: read, flash, read, …
  assert.deepEqual(eps.map((e) => e.kind).join(' '), 'read write read write read write read write read write read write read');
});

test('config list: type read from the entry (1 TOUCH, 2 TRACK, 3 TUNE, 0 empty), 40 records per config', () => {
  for (const p of reads) {
    assert.deepEqual([...moduleConfigTypes(p)], [[0, 0x80], [1, 0x00], [2, 0x01], [3, 0x02]]);
    for (const c of p.moduleConfigs) {
      assert.deepEqual(c.records.map((r) => r.index), Array.from({ length: 40 }, (_, i) => i));
    }
  }
  // Settings read before any flash.
  const settings = (p, cfg, n) => p.moduleConfig(cfg).records.slice(0, n).map((r) => r.value);
  assert.deepEqual(settings(reads[0], 1, 5), [1, 30, 20, 1, 0]);
  assert.deepEqual(settings(reads[0], 2, 5), [10, 10, 50, 1, 0]);
  assert.deepEqual(settings(reads[0], 3, 8), [10, 1, 50, 1, 0, 10, 100, 1]);
});

test('flashes 1 to 4: diffToWritePlan(read before, read after) reproduces the frames byte for byte, checksum included', () => {
  for (let i = 0; i < 4; i++) {
    const plan = diffToWritePlan(reads[i], reads[i + 1]);
    assert.deepEqual(frames(plan, reads[i]), flashes[i].frames.map((f) => f.hex), `flash ${i + 1}`);
  }
  // Flash 2: Touch, pointer acceleration disabled. CHK = XOR from CMD_HI to the end of DATA.
  const body = [0x10, 0x0c, 0x00, 0x01, 0x03, 0x01, 0x01, 0x00];
  const chk = body.reduce((a, b) => a ^ b, 0);
  assert.equal(chk, 0x1e);
  const expected = toHex(Uint8Array.from([0xaa, 0x00, 0x50, 0x00, 0x30, 0x08, ...body, chk, 0x04]));
  assert.equal(expected, 'aa 00 50 00 30 08 10 0c 00 01 03 01 01 00 1e 04');
  assert.deepEqual(frames(diffToWritePlan(reads[1], reads[2]), reads[1]), [expected]);
});

test('flashes 5 and 6: reproduced byte for byte, Tune gesture 0x08 included (configs 1, 2 then 3)', () => {
  // Flash 5: 07 01 01 00 (ticks disabled) and 08 01 04 68 00 07 00 (gesture TAP_1 → F13).
  assert.equal(flashes[4].frames[0].hex, 'aa 00 50 00 30 0f 10 0c 00 03 07 01 01 00 08 01 04 68 00 07 00 7a 04');
  assert.deepEqual(frames(diffToWritePlan(reads[4], reads[5]), reads[4]), flashes[4].frames.map((f) => f.hex));
  const plan6 = diffToWritePlan(reads[5], reads[6]);
  assert.deepEqual(plan6.map((c) => c.index), [1, 2, 3]);
  assert.deepEqual(frames(plan6, reads[5]), flashes[5].frames.map((f) => f.hex));
});

test('written bytes come from the table: ticks 100 → 3, 25 → 14, 36 → 10; toggles 1/0', () => {
  assert.equal(encodeSetting(MODULE_TYPE.TUNE, 0x05, 100), 3); // flash 4
  assert.equal(encodeSetting(MODULE_TYPE.TUNE, 0x05, 25), 14); // flash 6
  assert.equal(encodeSetting(MODULE_TYPE.TUNE, 0x05, 36), 10); // NayaFlow database → keyboard
  assert.equal(reads[4].moduleConfig(3).records[5].value, 3);
  assert.equal(reads[6].moduleConfig(3).records[5].value, 14);
  // Replaying the UI values gives the same plans as the capture (flash 4: Tune).
  let t = reads[3];
  for (const [i, v] of [[0x00, 41], [0x01, 19], [0x02, 47], [0x03, 0], [0x05, 100], [0x06, 61]]) t = applySetting(reads[3], t, 3, i, v);
  assert.deepEqual(frames(diffToWritePlan(reads[3], t), reads[3]), flashes[3].frames.map((f) => f.hex));
});

// --- Ticks ↔ angle conversions ------------------------------------------------

test('ticks ↔ angle: truncation on write, floor on display', () => {
  assert.deepEqual([100, 25, 36, 72, 170, 5, 7].map(ticksToAngle), [3, 14, 10, 5, 2, 72, 51]);
  assert.deepEqual([10, 14, 3, 72, 3].map(angleToTicks), [36, 25, 120, 5, 120]);
  // Display clamped to the slider limits (5-170): angle 2 (170 ticks) would give 180.
  assert.equal(angleToTicks(2), 170);
  assert.equal(ticksToAngle(angleToTicks(2)), 2);
  assert.equal(angleToTicks(1), 170);
  assert.equal(angleToTicks(100), 5);
  for (const a of TICK_ANGLES) {
    const t = angleToTicks(a);
    assert.ok(t >= 5 && t <= 170, `angle ${a}`);
    assert.equal(ticksToAngle(t), a, `angle ${a} → ${t} ticks → same angle`);
  }
  assert.equal(angleToTicks(0), null);
  assert.equal(decodeSetting(MODULE_TYPE.TUNE, 0x05, 10), 36);
  assert.equal(decodeSetting(MODULE_TYPE.TUNE, 0x06, 10), 10);
  assert.ok(TICK_ANGLES.has(72) && TICK_ANGLES.has(2) && !TICK_ANGLES.has(61) && !TICK_ANGLES.has(71) && !TICK_ANGLES.has(1));
  for (const a of TICK_ANGLES) assert.ok(a < 0x80);
});

test('ticks that do not change the angle: no write', () => {
  const dev = reads[4]; // after flash 4, Tune: angle 3 (100 ticks)
  for (const ticks of [100, 101, 110, 120]) {
    assert.equal(ticksToAngle(ticks), 3);
    assert.deepEqual(diffToWritePlan(dev, applySetting(dev, dev, 3, 0x05, ticks)), [], `${ticks} ticks`);
  }
  assert.equal(diffToWritePlan(dev, applySetting(dev, dev, 3, 0x05, 90)).length, 1); // angle 4
});

// --- Refusals ------------------------------------------------------------------

test('refusal: out of range, non-integer, byte ≥ 0x80, unreachable angle', () => {
  const p = reads[0];
  assert.throws(() => setModuleSetting(p, 1, 0x00, 0), fr(/hors des bornes 1-100/));
  assert.throws(() => setModuleSetting(p, 1, 0x01, 101), fr(/hors des bornes 1-100/));
  assert.throws(() => setModuleSetting(p, 3, 0x06, 101), fr(/hors des bornes 0-100/));
  assert.equal(diffToWritePlan(p, setModuleSetting(p, 3, 0x06, 0)).length, 1); // tick strength: 0 allowed
  assert.throws(() => setModuleSetting(p, 1, 0x03, 2), fr(/hors des bornes 0-1/));
  assert.throws(() => setModuleSetting(p, 1, 0x00, 1.5), fr(/octet 1.5 invalide/));
  assert.throws(() => setModuleSetting(p, 1, 0x00, 0x90), fr(/≥ 0x80/));
  assert.throws(() => setModuleSetting(p, 3, 0x05, 61), fr(/angle 61° inatteignable/));
  assert.throws(() => encodeSetting(MODULE_TYPE.TUNE, 0x05, 4), fr(/hors des bornes 5-170/));
  assert.throws(() => encodeSetting(MODULE_TYPE.TUNE, 0x05, 171), fr(/hors des bornes/));
  assert.throws(() => encodeSetting(MODULE_TYPE.TOUCH, 0x00, 2.5), fr(/non entière/));
  assert.throws(() => applySetting(p, p, 1, 0x00, Number.NaN), fr(/non entière/));
  // Same refusals at plan time when the target is built without going through editing.
  refuses(p, withConfigRecord(p, 1, 0x00, Uint8Array.of(0x00, 1, 1, 0)), /config 1, enregistrement 0x00 \(Vitesse du pointeur\) : 0 hors des bornes/);
  refuses(p, withConfigRecord(p, 3, 0x05, Uint8Array.of(0x05, 1, 1, 61)), /angle 61°/);
  refuses(p, withConfigRecord(p, 1, 0x01, Uint8Array.of(0x01, 1, 1, 0xc8)), /≥ 0x80/);
});

test('refusal: MODE (0x04), gesture slots, config 0', () => {
  const p = reads[0];
  for (const cfg of [1, 2, 3]) {
    assert.throws(() => setModuleSetting(p, cfg, 0x04, 0), fr(/MODE \(0x04\) n'est jamais écrit/));
    refuses(p, withConfigRecord(p, cfg, 0x04, Uint8Array.of(0x04, 1, 1, 1)), /MODE \(0x04\)/);
  }
  refuses(p, withConfigRecord(p, 1, 0x05, Uint8Array.of(0x05, 0x0e, 0x00)), /0x05 \(TAP_1\) : en lecture seule/);
  refuses(p, withConfigRecord(p, 2, 0x0f, Uint8Array.of(0x0f, 0x0e, 0x00)), /0x0f \(sans nom\) : emplacement masqué dans NayaFlow/);
  refuses(p, withConfigRecord(p, 3, 0x08, Uint8Array.of(0x08, 0x0e, 0x00)), /0x08 \(TAP_1\) : action non inscriptible dans un geste : Transparente/);
  refuses(p, withConfigRecord(p, 0, 0x00, Uint8Array.of(0x00, 1, 1, 5)), /config 0 n'est jamais écrite/);
  assert.throws(() => setModuleSetting(p, 0, 0x00, 5), fr(/config 0 n'est jamais écrite/));
});

test('refusal: the type comes from the list, never from the config index', () => {
  // Crafted profile: config 1 carries the Tune data and the list says TUNE;
  // config 3 carries the Touch data and the list says TOUCH.
  const s = reads[0].streams();
  const stream = (i) => s.moduleConfigs.find((c) => c.index === i).stream;
  const swapped = withListTypes(
    Profile.fromStreams({
      ...s,
      moduleConfigs: s.moduleConfigs.map((c) => (c.index === 1 ? { index: 1, stream: stream(3) } : c.index === 3 ? { index: 3, stream: stream(1) } : c)),
    }),
    { 1: MODULE_TYPE.TUNE, 3: MODULE_TYPE.TOUCH },
  );
  assert.deepEqual([...moduleConfigTypes(swapped)], [[0, 0x80], [1, 0x02], [2, 0x01], [3, 0x00]]);
  // 0x05 (ticks) is a setting of config 1, now a Tune…
  const plan = diffToWritePlan(swapped, applySetting(swapped, swapped, 1, 0x05, 25));
  assert.deepEqual(frames(plan, swapped), [toHex(encodeFrame({ src: 0, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.of(1, 5, 1, 1, 14) }))]);
  // … and a gesture slot of config 3, now a Touch.
  refuses(swapped, withConfigRecord(swapped, 3, 0x05, Uint8Array.of(0x05, 1, 1, 10)), /config 3, enregistrement 0x05 \(TAP_1\) : en lecture seule/);
  assert.throws(() => setModuleSetting(swapped, 3, 0x06, 10), fr(/emplacement de geste d'un module Touch/));
  // The whitelist follows the same types.
  assert.throws(() => planToFrames(plan, { moduleConfigTypes: TYPES }), fr(/config 1, enregistrement 0x05 \(TAP_1\) : en lecture seule/));
  // Unknown type in the list: nothing is written.
  const odd = withListTypes(reads[0], { 2: 0x05 });
  assert.throws(() => setModuleSetting(odd, 2, 0x00, 5), fr(/type 0x05 sans réglage connu/));
  refuses(odd, withConfigRecord(odd, 2, 0x00, Uint8Array.of(0x00, 1, 1, 5)), /type 0x05 sans réglage connu/);
});

test('refusal: an existing record that is not 01 01', () => {
  // Setting 0x01 of config 1 read in another form (TYPE 01 LEN 2, crafted).
  const odd = withConfigRecord(reads[0], 1, 0x01, Uint8Array.of(0x01, 0x01, 0x02, 0x1e, 0x00));
  assert.throws(() => setModuleSetting(odd, 1, 0x01, 40), fr(/un réglage doit être \[index\] 01 01 \[valeur\]/));
  refuses(odd, withConfigRecord(odd, 1, 0x01, Uint8Array.of(0x01, 1, 1, 40)), /seuls les réglages \(\[index\] 01 01 \[valeur\]\) sont inscriptibles/);
});

// --- Whitelist ------------------------------------------------------------------

const writeFrame = (data) => ({ src: 0x00, dst: 0x50, id: 0, type: 0x30, cmd: 0x100c, status: 0, data: Uint8Array.from(data) });
const CTX = { writeEnabled: true, moduleConfigTypes: TYPES };

test('whitelist: every H>K frame of the modules and gestes captures passes', () => {
  let n = 0;
  for (const name of ['modules', 'gestes']) {
    for (const f of loadFixture(name)) {
      if (f.dir !== 'H>K') continue;
      assertAllowed(f.frame, CTX);
      n++;
    }
  }
  assert.equal(n, 7 + 28 + 8 + (5 + 20 + 7));
});

test('whitelist: WRITE MODULE CONFIG DATA content', () => {
  assertAllowed(writeFrame([1, 0x03, 1, 1, 0x00]), CTX);
  assertAllowed(writeFrame([3, 0x05, 1, 1, 14, 0x07, 1, 1, 1]), CTX);
  const deny = (data, pattern, ctx = CTX) => assert.throws(() => assertAllowed(writeFrame(data), ctx), (e) => e instanceof WhitelistError && pattern.test(errorMessage(e, 'fr')));
  deny([1, 0x03, 1, 1, 0x00], /types des configs non lus/, { writeEnabled: true });
  deny([0, 0x00, 1, 1, 5], /config 0 n'est jamais écrite/);
  deny([4, 0x00, 1, 1, 5], /absent de la liste des configs/);
  deny([1, 0x04, 1, 1, 0], /MODE/);
  deny([1, 0x05, 1, 1, 1], /0x05 \(TAP_1\) : en lecture seule/);
  deny([1, 0x11, 0x03, 0x00], /action non inscriptible dans un geste/);
  assertAllowed(writeFrame([1, 0x11, 0x01, 0x04, 0x68, 0x00, 0x07, 0x00, 0x19, 0x07, 0x00]), CTX);
  deny([2, 0x00, 1, 1, 101], /hors des bornes/);
  deny([3, 0x05, 1, 1, 61], /inatteignable/);
  deny([1, 0x02, 1, 1, 5, 0x01, 1, 1, 5], /strictement croissants/);
  deny([1, 0x02, 1, 1, 5, 0x02, 1, 1, 6], /strictement croissants/);
  deny([1], /au moins un réglage/);
  deny([1, 0x00, 1, 1], /tronqué/);
  deny([1, 0x00, 1], /tronqué/);
  deny([1, 0x00, 0x07, 0x00], /réglage \[index\] 01 01 \[valeur\] attendu/);
  deny([1, 0x13, 0x07, 0x00, 0x13, 0x07, 0x00], /strictement croissants/);
  deny([1, 0x01, 0x01, 0x02, 30, 0], /réglage \[index\] 01 01 \[valeur\] attendu/);
  deny([1, 0x00, 1, 1, 5], /écriture non activée/, { moduleConfigTypes: TYPES });
});

// --- Fake keyboard: end-to-end flash ---------------------------------------------

test('fake keyboard: flash of the three modules (configs 1, 2 then 3), identical readback', async () => {
  const fake = new FakeKeyboard({ profile: reads[0], seed: 5 });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  let target = session.profile;
  const ref = session.profile;
  target = applySetting(ref, target, 3, 0x05, 25);
  target = applySetting(ref, target, 1, 0x03, 0);
  target = applySetting(ref, target, 2, 0x01, 31);
  target = applySetting(ref, target, 3, 0x07, 0);
  const plan = diffToWritePlan(session.profile, target);
  assert.deepEqual(plan.map((c) => [c.cmd, c.index, toHex(c.data)]), [
    [0x100c, 1, '01 03 01 01 00'],
    [0x100c, 2, '02 01 01 01 1f'],
    [0x100c, 3, '03 05 01 01 0e 07 01 01 00'],
  ]);
  const report = await session.flash(plan, { target });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(fake.currentProfile().streams().moduleConfigs, target.streams().moduleConfigs);
  await session.close();
});

test('fake keyboard: config write refused beyond index 0x27', async () => {
  const fake = new FakeKeyboard({ profile: reads[0] });
  const replies = [];
  fake.setOnData((c) => replies.push(...c));
  await fake.write(encodeFrame(writeFrame([1, 0x28, 1, 1, 5])));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(toHex(Uint8Array.from(replies)), toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x100c, status: STATUS.INVALID_FORMAT, data: Uint8Array.of(1) })));
  assert.equal(fake.currentProfile().moduleConfig(1).records.length, 40);
});

// --- Table and names --------------------------------------------------------------

test('settings table: NayaFlow order, UI bounds and defaults, MODE read-only', () => {
  const summary = (t) => settingDefs(t).map((d) => `${d.index}:${d.control}:${d.min}-${d.max}:${d.defaultValue}`);
  assert.deepEqual(summary(MODULE_TYPE.TOUCH), ['1:slider:1-100:50', '0:slider:1-100:10', '2:slider:1-100:50', '3:toggle:0-1:1', '4:readonly:null-null:null']);
  assert.deepEqual(summary(MODULE_TYPE.TRACK), ['1:slider:1-100:10', '0:slider:1-100:10', '2:slider:1-100:50', '3:toggle:0-1:1', '4:readonly:null-null:null']);
  assert.deepEqual(summary(MODULE_TYPE.TUNE), [
    '1:slider:1-100:10',
    '0:slider:1-100:10',
    '2:slider:1-100:50',
    '3:toggle:0-1:1',
    '5:slider:5-170:72',
    '6:slider:0-100:75',
    '7:toggle:0-1:1',
    '4:readonly:null-null:null',
  ]);
  assert.deepEqual(settingDefs(MODULE_TYPE.EMPTY), []);
  assert.deepEqual(settingWriteProblems({ configIndex: 1, typeByte: 0, index: 0x01, value: 50 }), []);
});

test('gesture slot names, by type', () => {
  assert.equal(gestureSlotName(MODULE_TYPE.TOUCH, 0x05), 'TAP_1');
  assert.equal(gestureSlotName(MODULE_TYPE.TOUCH, 0x1e), 'RIGHT_4');
  assert.equal(gestureSlotName(MODULE_TYPE.TOUCH, 0x1f), null);
  assert.equal(gestureSlotName(MODULE_TYPE.TRACK, 0x05), 'UP');
  assert.equal(gestureSlotName(MODULE_TYPE.TRACK, 0x0e), 'BUTTON_4');
  assert.equal(gestureSlotName(MODULE_TYPE.TRACK, 0x10), null); // Track 0x10-0x13: unnamed
  assert.equal(gestureSlotName(MODULE_TYPE.TUNE, 0x08), 'TAP_1');
  assert.equal(gestureSlotName(MODULE_TYPE.TUNE, 0x14), 'PINCH_IN_2');
  assert.equal(gestureSlotName(MODULE_TYPE.TUNE, 0x23), 'COUNTER_CLOCKWISE_ROTATE');
  assert.equal(moduleRecordName(MODULE_TYPE.TUNE, 0x05), 'TICK_ANGLE');
  assert.equal(moduleRecordName(MODULE_TYPE.TOUCH, 0x04), 'MODE');
  assert.equal(moduleRecordName(MODULE_TYPE.TOUCH, 0x05), 'TAP_1');
});

// --- UI model ---------------------------------------------------------------------

test('UI: config list Touch, Track, Tune then empty; default config = Touch', () => {
  const entries = moduleConfigEntries(reads[0]);
  assert.deepEqual(entries.map((e) => e.label), ['Touch — config 1', 'Track — config 2', 'Tune — config 3', 'Config 0 — vide']);
  assert.equal(defaultModuleConfig(reads[0]), 1);
  // Crafted types: the order follows the type, not the index.
  assert.deepEqual(moduleConfigEntries(withListTypes(reads[0], { 1: 2, 3: 0 })).map((e) => e.index), [3, 2, 1, 0]);
});

test('UI: setting rows (value, read, modified, angle), Reset = read value', () => {
  const ref = reads[0];
  let target = applySetting(ref, ref, 3, 0x05, 100);
  target = applySetting(ref, target, 3, 0x07, 0);
  const rows = settingRows({ reference: ref, target, configIndex: 3, chosenTicks: 100 });
  const byIndex = new Map(rows.map((r) => [r.index, r]));
  assert.deepEqual(rows.map((r) => r.index), [1, 0, 2, 3, 5, 6, 7, 4]);
  const ticks = byIndex.get(5);
  assert.deepEqual([ticks.value, ticks.angle, ticks.readValue, ticks.readAngle, ticks.modified], [100, 3, 36, 10, true]);
  // Without the chosen number (or if it no longer matches the angle): displayed from the angle.
  assert.equal(settingRows({ reference: ref, target, configIndex: 3 }).find((r) => r.index === 5).value, 120);
  assert.equal(settingRows({ reference: ref, target, configIndex: 3, chosenTicks: 90 }).find((r) => r.index === 5).value, 120);
  assert.deepEqual([byIndex.get(7).byte, byIndex.get(7).readByte, byIndex.get(7).modified], [0, 1, true]);
  assert.equal(byIndex.get(4).control, 'readonly');
  assert.equal(byIndex.get(4).editable, false);
  assert.equal(byIndex.get(1).modified, false);

  // Reset: copies the read back, even outside the NayaFlow bounds.
  const reset = resetRecord(ref, target, 3, 0x05);
  assert.equal(reset.moduleConfig(3).records[5].value, 10);
  assert.deepEqual(diffToWritePlan(ref, resetRecord(ref, reset, 3, 0x07)), []);
  const weird = withConfigRecord(ref, 1, 0x00, Uint8Array.of(0x00, 1, 1, 0)); // 0: outside 1-100
  const row = settingRows({ reference: weird, target: weird, configIndex: 1 }).find((r) => r.index === 0);
  assert.match(row.warning, /hors des bornes 1-100/);
  const moved = applySetting(weird, weird, 1, 0x00, 40);
  assert.deepEqual(diffToWritePlan(weird, resetRecord(weird, moved, 1, 0x00)), []);
});

test('UI: gestures grouped like NayaFlow, hidden slots apart', () => {
  const tune = gestureModel({ reference: reads[0], target: reads[0], configIndex: 3 });
  assert.deepEqual(tune.groups.map((g) => g.label), ['Molette', '1 doigt', '2 doigts', '3 doigts']);
  const tap1 = tune.groups[1].gestures.find((g) => g.key === 'tap:tune:1_finger').halves[0];
  assert.deepEqual([tap1.slot, tap1.name, tap1.action, tap1.editable], [0x08, 'TAP_1', 'LCTRL+SPACE', true]);
  // Hidden slots: releases, 4 fingers, empty slots (never mistaken for bluetooth).
  assert.ok(tune.hidden.includes(0x09) && tune.hidden.includes(0x1c) && tune.hidden.includes(0x24));
  const shown = tune.groups.flatMap((g) => g.gestures.flatMap((x) => x.halves.map((y) => y.action)));
  assert.ok(!shown.some((a) => /bluetooth/i.test(a)));
  const track = gestureModel({ reference: reads[0], target: reads[0], configIndex: 2 });
  assert.deepEqual(track.groups.map((g) => g.label), ['Axes', 'Bouton 1', 'Bouton 2', 'Bouton 3', 'Bouton 4']);
  const vertical = track.groups[0].gestures[0];
  assert.deepEqual(vertical.combined, { key: 'pointer_vertical', inverted: false, label: 'Déplacement vertical du pointeur' });
  assert.match(vertical.halves[0].action, /^Souris : déplacement Y -1$/);
  assert.deepEqual(gestureModel({ reference: reads[0], target: reads[0], configIndex: 0 }), { groups: [], hidden: [] });
});

test('UI: the chosen tick count is no longer shown once written (the read byte is authoritative)', () => {
  const ref = reads[0]; // Tune: angle 10 (36 ticks)
  const target = applySetting(ref, ref, 3, 0x05, 100); // angle 3
  const ticks = (reference, t, chosen) => settingRows({ reference, target: t, configIndex: 3, chosenTicks: chosen }).find((r) => r.index === 5);
  assert.equal(ticks(ref, target, 100).value, 100); // modified, not written: the choice is shown
  // After a successful flash, the readback becomes reference and target: no modification left.
  const readback = target.clone();
  const row = ticks(readback, readback, 100);
  assert.equal(row.modified, false);
  assert.equal(row.value, 120); // Math.floor(360 / 3)
  // Choosing 110 ticks (same angle 3) on this read writes nothing and shows the read.
  const same = applySetting(readback, readback, 3, 0x05, 110);
  assert.deepEqual(diffToWritePlan(readback, same), []);
  assert.equal(ticks(readback, same, 110).value, 120);
});

test('UI: 170 ticks → angle 2 → read back, shown as 170 (within the slider bounds)', () => {
  const ref = reads[0];
  const target = applySetting(ref, ref, 3, 0x05, 170);
  assert.equal(target.moduleConfig(3).records[5].value, 2);
  const row = settingRows({ reference: target, target, configIndex: 3 }).find((r) => r.index === 5);
  assert.deepEqual([row.value, row.angle, row.warning], [170, 2, null]);
  assert.ok(row.value <= row.def.max && row.value >= row.def.min);
});


// Regression test for the first real setting flash done with this tool
// (26/11/2026, Create Left, firmware 0.3.41.0): Touch pointer speed (config 1,
// index 0x00) changed from 1 to 2, then back to 1. Write frames and acks copied
// from the page log; they contain no UUID.
const REAL_SETTING_FLASH = {
  write: 'aa 00 50 00 30 08 10 0c 00 01 00 01 01 02 1f 04',
  restore: 'aa 00 50 00 30 08 10 0c 00 01 00 01 01 01 1c 04',
  ack: 'aa 50 00 00 30 04 10 0c 00 01 1d 04',
};

test('real setting flash: the plan reproduces the frames written to the real keyboard', () => {
  const two = setModuleSetting(base, 1, 0x00, 2);
  assert.deepEqual(frames(diffToWritePlan(base, two), base), [REAL_SETTING_FLASH.write]);
  assert.deepEqual(frames(diffToWritePlan(two, base), two), [REAL_SETTING_FLASH.restore]);
  const ack = decodeFrame(Uint8Array.from(REAL_SETTING_FLASH.ack.split(' '), (h) => parseInt(h, 16)));
  assert.deepEqual(
    { src: ack.src, id: ack.id, cmd: ack.cmd, status: ack.status, data: toHex(ack.data) },
    { src: 0x50, id: 0, cmd: 0x100c, status: 0, data: '01' },
  );
});
