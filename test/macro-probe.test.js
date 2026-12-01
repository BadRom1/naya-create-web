// Read-only macro probe (READ MACRO LIST 0x1005, then READ MACRO DATA 0x1007
// index 0): exact request frames, continuation, error endings, drain of late
// responses, session still usable afterwards, result text.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { encodeFrame } from '../src/protocol/frame.js';
import { MACRO_PROBE, Session } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { probeCopyText, probeSummaryLines } from '../src/ui/macro-probe.js';
import { readEpisodes } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB } from './helpers/replay-transport.js';
import { render, setLocale } from '../src/i18n/index.js';

setLocale('en');

const original = readEpisodes('lecture')[0].profile;
const isMacro = (f) => f.type === 0x30 && f.cmd >= 0x1005 && f.cmd <= 0x1008;
const hexOf = (f) => toHex(f.raw);

const LIST = 'aa 00 50 00 30 04 10 05 00 00 15 04';
const LIST_NEXT = 'aa 00 50 00 30 04 10 05 01 00 14 04';
const DATA0 = 'aa 00 50 00 30 04 10 07 00 00 17 04';
const DATA0_NEXT = 'aa 00 50 00 30 04 10 07 01 00 16 04';

async function connected({ macros = null, timing = FAST_TIMING } = {}) {
  const fake = new FakeKeyboard({ profile: original, seed: 5, macros });
  const log = [];
  const session = new Session(fake, { usbInfo: LEFT_USB, timing, onLog: (e) => log.push(e) });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  return { fake, session, log };
}

/** The session is still usable: a new read works and writing stays allowed. */
async function assertUsable(session, profileBefore) {
  assert.equal(session.busy, false);
  assert.equal(session.canWrite(), true, session.writeBlockers().map(String).join(' ; '));
  const again = await session.readProfile();
  assert.equal(again.layers.length, profileBefore.layers.length);
  assert.equal(session.canWrite(), true, session.writeBlockers().map(String).join(' ; '));
}

test('(d) exact request frames: built by the frame builder, same pattern as READ LAYER LIST', () => {
  const req = (cmd, status) => toHex(encodeFrame({ src: 0x00, dst: 0x50, id: 0, type: 0x30, cmd, status, data: [0] }));
  assert.equal(req(0x1005, 0), LIST);
  assert.equal(req(0x1005, 1), LIST_NEXT);
  assert.equal(req(0x1007, 0), DATA0);
  assert.equal(req(0x1007, 1), DATA0_NEXT);
  // READ LAYER LIST, for comparison: only CMD (and so CHK) differ.
  assert.equal(req(0x1001, 0), 'aa 00 50 00 30 04 10 01 00 00 11 04');
  assert.deepEqual(MACRO_PROBE, { timeoutMs: 1500, maxPackets: 16, drainMs: 500 });
});

test('(a) Invalid Command (0x11) to READ MACRO LIST: probe ends, no 0x1007, session usable', async () => {
  const { fake, session, log } = await connected();
  const profile = session.profile;
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 0 });

  const sent = fake.received.slice(before);
  assert.deepEqual(sent.map(hexOf), [LIST], 'only READ MACRO LIST was sent');
  assert.ok(!sent.some((f) => f.cmd === 0x1007 || f.cmd === 0x1006 || f.cmd === 0x1008));
  assert.equal(result.dataSent, false);
  assert.equal(result.steps.length, 1);
  const [step] = result.steps;
  assert.equal(step.outcome, 'status');
  assert.equal(step.status, 0x11);
  assert.equal(step.packets.length, 1);
  assert.equal(step.payload.length, 0);
  assert.deepEqual(probeSummaryLines(result), [
    'READ MACRO LIST: status 0x11 (Invalid Command), 1 packet(s), payload 0 bytes: ',
    'READ MACRO DATA not sent: the list returned no data or an error',
  ]);
  assert.deepEqual(result.frames.map((f) => f.dir), ['H>K', 'K>H']);
  assert.equal(result.frames[0].hex, LIST);
  assert.equal(result.frames[1].hex, 'aa 50 00 00 30 04 10 05 11 00 04 04');
  // Summary line in the session log, next to the raw frames.
  const events = log.filter((e) => e.kind === 'event').map((e) => render(e.message));
  assert.ok(events.includes('READ MACRO LIST: status 0x11 (Invalid Command), 1 packet(s), payload 0 bytes: '));
  assert.ok(log.some((e) => e.kind === 'frame' && e.dir === 'H>K' && e.hex === LIST));
  // Profile, reference and write state untouched.
  assert.equal(session.profile, profile);
  assert.equal(session.writeLocked, false);
  assert.deepEqual(session.readProblems, []);
  await assertUsable(session, profile);
  await session.close();
});

test('(b) no response: timeout, buffer drained (counters kept), next read works', async () => {
  const { fake, session } = await connected();
  const profile = session.profile;
  fake.injectFault({ kind: 'no-response', type: 0x30, cmd: 0x1005 });
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 40, drainMs: 20 });
  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST]);
  assert.equal(result.steps[0].outcome, 'timeout');
  assert.equal(result.steps[0].packets.length, 0);
  assert.deepEqual(probeSummaryLines(result), [
    'READ MACRO LIST: no response (timeout)',
    'READ MACRO DATA not sent: the list returned no data or an error',
  ]);
  assert.equal(result.drained, '', 'drain ran, nothing arrived');
  assert.equal(session.parser.pending, 0);
  assert.equal(session.profile, profile);
  await assertUsable(session, profile);
  await session.close();
});

test('(b) a late response lands in the drain: dropped, kept in the result, never taken for a later request', async () => {
  const { fake, session } = await connected();
  const profile = session.profile;
  fake.injectFault({ kind: 'late', type: 0x30, cmd: 0x1005, lateMs: 60 });
  const result = await session.probeMacros({ timeoutMs: 30, drainMs: 150 });
  assert.equal(result.steps[0].outcome, 'timeout');
  assert.equal(result.drained, 'aa 50 00 00 30 04 10 05 11 00 04 04', 'the late Invalid Command reply was dropped');
  assert.equal(session.stats.unexpectedFrames, 0);
  assert.match(probeCopyText(result, { fw: session.fw }), /Bytes dropped after the probe: aa 50 00 00 30 04 10 05 11/);
  await assertUsable(session, profile);
  await session.close();
});

test('(c) list over 2 packets: data request sent for index 0, raw lines collected', async () => {
  const list = Uint8Array.from({ length: 300 }, (_, i) => i & 0xff);
  const data0 = Uint8Array.of(0x00, 0x07, 0x02, 0x04, 0x00);
  const { fake, session } = await connected({ macros: { list, data: new Map([[0, data0]]) } });
  const profile = session.profile;
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 200, drainMs: 0 });

  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST, LIST_NEXT, DATA0]);
  assert.equal(result.dataSent, true);
  const [l, d] = result.steps;
  assert.equal(l.outcome, 'ok');
  assert.deepEqual(l.packets.map((p) => [p.id, p.status]), [[1, 1], [0, 0]]);
  assert.deepEqual(l.payload, list);
  assert.equal(d.outcome, 'ok');
  assert.deepEqual(d.payload, data0);
  const lines = probeSummaryLines(result);
  assert.match(lines[0], /^READ MACRO LIST: status 0x00 \(Final Packet\/Success\), 2 packet\(s\), payload 300 bytes: 00 01 02/);
  assert.equal(lines[1], 'READ MACRO DATA: status 0x00 (Final Packet/Success), 1 packet(s), payload 5 bytes: 00 07 02 04 00');
  assert.equal(lines.length, 2);
  // Every exchanged frame, in order, in the copied text.
  assert.equal(result.frames.length, 6);
  assert.deepEqual(result.frames.map((f) => f.dir), ['H>K', 'K>H', 'H>K', 'K>H', 'H>K', 'K>H']);
  const text = probeCopyText(result, { fw: session.fw });
  assert.match(text, /^Naya Create macro probe \(read only\), firmware 0\.3\.41\.0\n/);
  for (const f of result.frames) assert.ok(text.includes(`${f.dir}  ${f.hex}`));
  assert.ok(text.includes(lines[1]));
  assert.equal(result.drained, null, 'no drain after a clean probe');
  await assertUsable(session, profile);
  await session.close();
});

test('list with STATUS 00 but no payload: READ MACRO DATA not sent', async () => {
  const { fake, session } = await connected({ macros: { list: new Uint8Array(0) } });
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST]);
  assert.equal(result.steps[0].outcome, 'ok');
  assert.equal(result.dataSent, false);
  await session.close();
});

test('error STATUS on READ MACRO DATA (No Data 0x18): probe ends cleanly', async () => {
  const { fake, session } = await connected({ macros: { list: Uint8Array.of(1, 2, 3) } });
  const profile = session.profile;
  fake.injectFault({ kind: 'status', type: 0x30, cmd: 0x1007, status: 0x18 });
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  assert.equal(result.steps[1].outcome, 'status');
  assert.match(probeSummaryLines(result)[1], /^READ MACRO DATA: status 0x18 \(No Data\), 1 packet\(s\)/);
  await assertUsable(session, profile);
  await session.close();
});

test('unexpected CMD in reply: probe stopped, counted as a transmission incident (writing blocked), profile kept', async () => {
  const { fake, session } = await connected();
  const profile = session.profile;
  fake.injectFault({ kind: 'wrong-cmd', type: 0x30, cmd: 0x1005, respondCmd: 0x1001 });
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  assert.equal(result.steps[0].outcome, 'unexpected');
  assert.match(probeSummaryLines(result)[0], /^READ MACRO LIST: unexpected frame, probe stopped/);
  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST]);
  assert.equal(session.profile, profile);
  assert.equal(session.writeLocked, false);
  assert.equal(session.canWrite(), false, 'existing policy: a stray frame blocks writing until reconnection');
  await session.readProfile();
  assert.ok(session.profile);
  await session.close();
});

test('malformed reply (index byte not 00) and packet cap end the probe', async () => {
  const { fake, session } = await connected();
  fake.injectFault({ kind: 'bad-ack-data', type: 0x30, cmd: 0x1005, data: [0x05, 0x01] });
  let result = await session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  assert.equal(result.steps[0].outcome, 'malformed');
  assert.match(probeSummaryLines(result)[0], /malformed response \(index byte 05, 00 expected\)/);

  // 5 packets of 241 bytes, cap at 3.
  const big = new FakeKeyboard({ profile: original, macros: { list: new Uint8Array(241 * 5) } });
  const s2 = new Session(big, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s2.detect();
  await s2.readProfile();
  const before = big.received.length;
  result = await s2.probeMacros({ timeoutMs: 100, maxPackets: 3, drainMs: 0 });
  assert.equal(result.steps[0].outcome, 'too-many');
  assert.equal(result.dataSent, false);
  assert.deepEqual(big.received.slice(before).map(hexOf), [LIST, LIST_NEXT, LIST_NEXT]);
  assert.equal(probeSummaryLines(result)[0], 'READ MACRO LIST: still continuing after 3 packets, probe stopped');
  // The next full read still works.
  await s2.readProfile();
  assert.equal(s2.canWrite(), true, s2.writeBlockers().map(String).join(' ; '));
  await s2.close();
  await session.close();
});

test('probe refused before a complete read, and runs in the exclusive lock', async () => {
  const fake = new FakeKeyboard({ profile: original });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await session.detect();
  await assert.rejects(session.probeMacros(), (e) => e.kind === 'not-read');
  await session.readProfile();
  const read = session.readProfile();
  const probe = session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  assert.equal(session.busy, true);
  await read;
  const result = await probe;
  assert.equal(result.steps[0].status, 0x11);
  assert.ok(!fake.received.some((f) => isMacro(f) && (f.cmd === 0x1006 || f.cmd === 0x1008)));
  await session.close();
});

test('French summary', async () => {
  const { session } = await connected();
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  setLocale('fr');
  try {
    assert.equal(probeSummaryLines(result)[0], 'READ MACRO LIST : statut 0x11 (Invalid Command), 1 paquet(s), charge utile 0 octets : ');
    assert.match(probeCopyText(result, { fw: '0.3.41.0' }), /^Sonde des macros Naya Create \(lecture seule\), firmware 0\.3\.41\.0/);
  } finally {
    setLocale('en');
  }
  await session.close();
});

const KEYSCAN = toHex(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0xfe, cmd: 0x1009, status: 0, data: [0x01, 0x02] }));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

test('timeout on a continuation packet: probe stopped, drained, session usable', async () => {
  const list = new Uint8Array(300);
  const { fake, session } = await connected({ macros: { list } });
  const profile = session.profile;
  // Drop the continuation request (STATUS 01): only the first packet is answered.
  const handle = fake._handle.bind(fake);
  fake._handle = (f) => (f.cmd === 0x1005 && f.status === 1 ? fake.received.push(f) : handle(f));
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 60, drainMs: 20 });
  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST, LIST_NEXT]);
  const [step] = result.steps;
  assert.equal(step.outcome, 'timeout');
  assert.deepEqual(step.packets.map((p) => [p.id, p.status]), [[1, 1]]);
  assert.equal(result.dataSent, false);
  assert.equal(result.drained, '');
  assert.equal(result.writeStateChanged, false);
  fake._handle = handle;
  await assertUsable(session, profile);
  await session.close();
});

test('timeout on READ MACRO DATA: second step timed out, drained, session usable', async () => {
  const { fake, session } = await connected({ macros: { list: Uint8Array.of(1, 2, 3) } });
  const profile = session.profile;
  fake.injectFault({ kind: 'no-response', type: 0x30, cmd: 0x1007 });
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 60, drainMs: 20 });
  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST, DATA0]);
  assert.deepEqual(result.steps.map((s) => s.outcome), ['ok', 'timeout']);
  assert.equal(probeSummaryLines(result)[1], 'READ MACRO DATA: no response (timeout)');
  assert.equal(result.drained, '');
  await assertUsable(session, profile);
  await session.close();
});

test('continuation whose ID does not count down: malformed, drained, no data request', async () => {
  const { fake, session } = await connected({ macros: { list: new Uint8Array(241 * 3) } });
  const reply = fake._reply.bind(fake);
  // Second packet answered with ID 5 instead of 1.
  fake._reply = (req, opts = {}) => reply(req, req.cmd === 0x1005 && req.status === 1 && opts.id === 1 ? { ...opts, id: 5 } : opts);
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 20 });
  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST, LIST_NEXT]);
  const [step] = result.steps;
  assert.equal(step.outcome, 'malformed');
  assert.deepEqual(step.packets.map((p) => p.id), [2, 5]);
  assert.equal(probeSummaryLines(result)[0], 'READ MACRO LIST: malformed response (packet 1: ID 0x05 instead of 0x01), probe stopped');
  assert.equal(result.dataSent, false);
  assert.equal(result.drained, '');
  await session.close();
});

test('transport write throwing: partial result with an error step, lock released, next read works', async () => {
  const { fake, session } = await connected();
  const profile = session.profile;
  const write = fake.write.bind(fake);
  let fail = true;
  fake.write = async (bytes) => {
    if (fail) {
      fail = false;
      throw new Error('port gone');
    }
    return write(bytes);
  };
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].outcome, 'error');
  assert.match(probeSummaryLines(result)[0], /^READ MACRO LIST: error, probe stopped \(.*port gone.*\)$/);
  assert.deepEqual(result.frames, [{ dir: 'H>K', hex: LIST }], 'the frame handed to the transport is kept');
  const text = probeCopyText(result, { fw: session.fw });
  assert.ok(text.includes(`H>K  ${LIST}`));
  assert.ok(text.includes('READ MACRO LIST: error, probe stopped'));
  assert.equal(session.busy, false);
  await assertUsable(session, profile);
  await session.close();
});

test('own late 0x1005 response after the drain: dropped, writing still allowed', async () => {
  const { fake, session, log } = await connected();
  const profile = session.profile;
  fake.injectFault({ kind: 'late', type: 0x30, cmd: 0x1005, lateMs: 150 });
  const result = await session.probeMacros({ timeoutMs: 20, drainMs: 20 });
  assert.equal(result.steps[0].outcome, 'timeout');
  assert.equal(result.drained, '', 'nothing arrived during the drain');
  assert.equal(result.writeStateChanged, false);
  const events = () => log.filter((e) => e.kind === 'event').map((e) => render(e.message));
  assert.ok(events().includes('macro probe finished; profile and write state unchanged'));
  await delay(300);
  assert.equal(result.drained, 'aa 50 00 00 30 04 10 05 11 00 04 04', 'late reply added to the dropped bytes');
  assert.equal(session.stats.unexpectedFrames, 0);
  assert.ok(events().some((m) => m.startsWith('late READ MACRO LIST response outside a request, dropped')));
  await assertUsable(session, profile);
  await session.close();
});

test('foreign stray frame during the probe: writing blocked and the warning is logged', async () => {
  const { fake, session, log } = await connected();
  fake.injectFault({ kind: 'no-response', type: 0x30, cmd: 0x1005 });
  const probe = session.probeMacros({ timeoutMs: 200, drainMs: 0 });
  setTimeout(() => fake.sendNoise(encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x1001, status: 0, data: [0] })), 30);
  const result = await probe;
  assert.equal(result.steps[0].outcome, 'unexpected');
  assert.equal(result.writeStateChanged, true);
  assert.equal(session.stats.unexpectedFrames, 1);
  assert.equal(session.canWrite(), false);
  const events = log.filter((e) => e.kind === 'event').map((e) => render(e.message));
  assert.ok(events.includes('macro probe finished; an incident occurred during the probe: writing is blocked until reconnection'));
  assert.ok(!events.includes('macro probe finished; profile and write state unchanged'));
  await session.close();
});

test('own-command stray frame during the probe: dropped, not an incident', async () => {
  const { fake, session } = await connected();
  const profile = session.profile;
  fake.injectFault({ kind: 'no-response', type: 0x30, cmd: 0x1005 });
  const probe = session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  const stray = encodeFrame({ src: 0x50, dst: 0x00, id: 0, type: 0x30, cmd: 0x1007, status: 0x11, data: [0] });
  setTimeout(() => fake.sendNoise(stray), 30);
  const result = await probe;
  assert.equal(result.steps[0].outcome, 'timeout', 'the stray 0x1007 frame was not taken as an unexpected reply');
  assert.equal(result.drained, toHex(stray));
  assert.equal(result.writeStateChanged, false);
  await assertUsable(session, profile);
  await session.close();
});

test('KEYSCAN EVENT frames are kept out of the capture and of the copied text', async () => {
  const { fake, session, log } = await connected();
  fake.injectFault({ kind: 'no-response', type: 0x30, cmd: 0x1005 });
  const probe = session.probeMacros({ timeoutMs: 100, drainMs: 0 });
  setTimeout(() => fake.sendNoise(fromHexStr(KEYSCAN)), 30);
  const result = await probe;
  assert.ok(log.some((e) => e.kind === 'frame' && e.hex === KEYSCAN), 'still in the frame log');
  assert.deepEqual(result.frames, [{ dir: 'H>K', hex: LIST }]);
  assert.ok(!probeCopyText(result, { fw: session.fw }).includes(KEYSCAN));
  assert.equal(result.writeStateChanged, false);
  await session.close();
});

test('STATUS 00 with empty DATA: "empty list (no payload)", no data request, no drain', async () => {
  const { fake, session } = await connected();
  const profile = session.profile;
  fake.injectFault({ kind: 'bad-ack-data', type: 0x30, cmd: 0x1005, data: [] });
  const before = fake.received.length;
  const result = await session.probeMacros({ timeoutMs: 100, drainMs: 50 });
  assert.deepEqual(fake.received.slice(before).map(hexOf), [LIST]);
  assert.equal(result.steps[0].outcome, 'empty');
  assert.equal(result.dataSent, false);
  assert.equal(result.drained, null, 'no drain');
  assert.deepEqual(probeSummaryLines(result), [
    'READ MACRO LIST: status 0x00, empty list (no payload)',
    'READ MACRO DATA not sent: the list returned no data or an error',
  ]);
  await assertUsable(session, profile);
  await session.close();
});

function fromHexStr(hex) {
  return Uint8Array.from(hex.split(' '), (b) => parseInt(b, 16));
}
