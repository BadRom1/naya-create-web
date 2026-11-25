// 5. Accusés, 6. Bout en bout avec le faux clavier, et rejeu des flashs capturés.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toHex } from '../src/protocol/bytes.js';
import { encodeHoldTap, encodeKey, encodeTrans } from '../src/protocol/records.js';
import { PlanError, diffToWritePlan, setKey, setModuleSetting } from '../src/model/profile.js';
import { Session } from '../src/device/session.js';
import { FakeKeyboard } from '../src/device/fake-keyboard.js';
import { loadFixture, readEpisodes } from './helpers/fixtures.js';
import { FAST_TIMING, LEFT_USB, ReplayTransport } from './helpers/replay-transport.js';

const original = readEpisodes('lecture')[0].profile;
const WRITE_CMDS = [0x1004, 0x100c, 0x100e];
const isWrite = (f) => (f.type === 0x30 && WRITE_CMDS.includes(f.cmd)) || (f.type === 0xfe && f.cmd === 0x100a);

async function connected(seed = 1, timing = FAST_TIMING) {
  const fake = new FakeKeyboard({ profile: original, seed });
  const session = new Session(fake, { usbInfo: LEFT_USB, timing });
  await session.detect();
  await session.readProfile();
  assert.equal(session.canWrite(), true, session.writeBlockers().join(' ; '));
  return { fake, session };
}

function twoCommandTarget(profile) {
  let t = setKey(profile, 2, 16, encodeKey({ usage: 0x0e, mods: 0x03 }));
  t = setModuleSetting(t, 1, 0x01, 35);
  return t;
}

test('6. bout en bout : détection → lecture → édition → plan → flash → relecture → délais', async () => {
  const { fake, session } = await connected(11);
  let target = twoCommandTarget(session.profile);
  target = setKey(target, 1, 8, encodeHoldTap({ layer: 2, tap: { usage: 0x2a } }));
  target = setKey(target, 2, 30, encodeTrans());
  const plan = diffToWritePlan(session.profile, target);
  assert.equal(plan.length, 3);

  const before = fake.received.length;
  const sim = await session.flash(plan, { simulate: true });
  assert.equal(fake.received.length, before, 'la simulation n’envoie rien');
  assert.equal(sim.simulated, true);

  const report = await session.flash(plan, { target });
  assert.equal(report.ok, true, JSON.stringify(report.failure ?? report.verification));
  assert.equal(report.verification.identical, true);
  assert.deepEqual(report.activityTimeouts, { set: true, readBack: '90 5f 01 00 e0 93 04 00 30 75 00 00', unchanged: true });

  const sent = fake.received.slice(before);
  const writes = sent.filter(isWrite).map((f) => toHex(f.raw));
  assert.deepEqual(writes.slice(0, 3), sim.frames, 'la simulation donne les trames réellement envoyées');
  assert.equal(writes[3], 'aa 00 50 00 fe 0f 10 0a 00 90 5f 01 00 e0 93 04 00 30 75 00 00 e6 04');
  // I3 : la simulation annonce aussi la trame SET ACTIVITY TIMEOUTS de fin de flash.
  assert.equal(sim.followUp.frame, writes[3]);
  assert.match(sim.followUp.description, /après relecture identique/);
  assert.equal(writes.length, 4);
  // Ordre : écritures, relecture complète, SET puis GET ACTIVITY TIMEOUTS.
  const kinds = sent.map((f) => `${f.type.toString(16)}:${f.cmd.toString(16)}`);
  assert.deepEqual(kinds.slice(0, 4), ['30:1004', '30:1004', '30:100c', '30:1001'], 'écritures puis relecture');
  assert.deepEqual(
    plan.map((c) => [c.cmd, c.index]),
    [
      [0x1004, 1],
      [0x1004, 2],
      [0x100c, 1],
    ],
  );
  assert.deepEqual(kinds.slice(-2), ['fe:100a', 'fe:100b']);

  assert.deepEqual(fake.currentProfile().streams().layers, target.streams().layers);
  assert.deepEqual(session.profile.streams().moduleConfigs, target.streams().moduleConfigs);
  assert.equal(session.canWrite(), true);
  await session.close();
  assert.equal(fake.closed, true);
});

const FAULTS = [
  ['ID ≠ 00', { kind: 'wrong-id' }, /ID 0x1/],
  ['STATUS Busy', { kind: 'status', status: 0x12 }, /Busy/],
  ['STATUS Save Failed', { kind: 'status', status: 0x15 }, /Save Failed/],
  ['DATA avec un octet de trop', { kind: 'bad-ack-data', data: [2, 0] }, /DATA 02 00/],
  ['DATA d’un autre index', { kind: 'bad-ack-data', data: [1] }, /DATA 01/],
  ['CMD différente', { kind: 'wrong-cmd', respondCmd: 0x1003 }, /inattendue/],
  ['SRC différente', { kind: 'wrong-src' }, /inattendue/],
  ['pas de réponse', { kind: 'no-response' }, /délai/],
];

for (const [name, fault, reason] of FAULTS) {
  test(`5. accusé rejeté (${name}) : arrêt immédiat, plus aucune écriture, relecture`, async () => {
    const { fake, session } = await connected(21, { ...FAST_TIMING, responseTimeoutMs: 60 });
    const target = twoCommandTarget(session.profile);
    const plan = diffToWritePlan(session.profile, target);
    assert.deepEqual(
      plan.map((c) => c.cmd),
      [0x1004, 0x100c],
    );
    fake.injectFault({ ...fault, type: 0x30, cmd: 0x1004 });
    const before = fake.received.length;
    const report = await session.flash(plan, { target });

    assert.equal(report.ok, false);
    assert.equal(report.failure.command, 0);
    assert.match(report.failure.reason, reason);
    const sent = fake.received.slice(before);
    assert.equal(sent.filter(isWrite).length, 1, 'une seule écriture envoyée');
    assert.ok(sent.slice(1).some((f) => f.type === 0x30 && f.cmd === 0x1001), 'relecture effectuée');
    assert.ok(!sent.some((f) => f.type === 0xfe && f.cmd === 0x100a), 'pas de SET ACTIVITY TIMEOUTS');
    // L'écriture n'a pas été appliquée : la relecture diffère de la cible.
    assert.ok(report.readback.differences.length >= 2);
    assert.equal(session.writeLocked, true);
    assert.equal(session.canWrite(), false);
    await assert.rejects(session.flash(plan, { target }), /écriture interdite/);
  });
}

test('relecture différente de la cible après accusés corrects : pas de SET, verrouillage', async () => {
  const { fake, session } = await connected(31);
  const target = twoCommandTarget(session.profile);
  const plan = diffToWritePlan(session.profile, target);
  // Le faux clavier accuse la config sans l'appliquer.
  fake.injectFault({ kind: 'status', type: 0x30, cmd: 0x100c, status: 0x00 });
  const before = fake.received.length;
  const report = await session.flash(plan, { target });
  assert.equal(report.ok, false);
  assert.equal(report.failure, null);
  assert.equal(report.verification.identical, false);
  assert.deepEqual(
    report.verification.differences.map((d) => [d.area, d.index, d.record]),
    [['moduleConfig', 1, 1]],
  );
  assert.ok(!fake.received.slice(before).some((f) => f.type === 0xfe && f.cmd === 0x100a));
  assert.equal(session.canWrite(), false);
});

test('flash réel refusé : sans cible, plan périmé, lecture seule', async () => {
  const { session } = await connected(41);
  const target = twoCommandTarget(session.profile);
  const plan = diffToWritePlan(session.profile, target);
  await assert.rejects(session.flash(plan), /cible/);
  const other = setKey(session.profile, 2, 16, encodeKey({ usage: 0x0f }));
  await assert.rejects(session.flash(plan, { target: other }), /ne correspond pas/);

  const ro = new Session(new FakeKeyboard({ profile: original }), { timing: FAST_TIMING });
  await ro.detect();
  await ro.readProfile();
  await assert.rejects(ro.flash(plan, { target }), /PID USB/);
  // La simulation reste possible en lecture seule.
  assert.equal((await ro.flash(plan, { simulate: true })).frames.length, 2);
});

test('close() attend la fin de l’opération en cours ; busy pendant ce temps', async () => {
  const fake = new FakeKeyboard({ profile: original });
  const s = new Session(fake, { usbInfo: LEFT_USB, timing: FAST_TIMING });
  await s.detect();
  const reading = s.readProfile();
  assert.equal(s.busy, true);
  await s.close();
  assert.equal(s.busy, false);
  assert.ok((await reading).layers.length === 3);
  assert.equal(fake.closed, true);
  await assert.rejects(s.readProfile(), /fermée/);
});

for (const name of ['ecriture', 'retour']) {
  test(`rejeu de strace-${name} : la session émet exactement les trames de NayaFlow`, async () => {
    const frames = loadFixture(name);
    const transport = new ReplayTransport(frames);
    const session = new Session(transport, { usbInfo: LEFT_USB, timing: FAST_TIMING });
    await session.detect();
    await session.readProfile();
    const reads = readEpisodes(name);
    const targets = name === 'retour' ? [original] : reads.slice(1).map((r) => r.profile);
    let refused = 0;
    for (const [i, target] of targets.entries()) {
      if (name === 'ecriture' && i === 2) {
        // Flash 3 : couleur 00 00 64 jamais lue sur le clavier à ce moment-là,
        // donc non inscriptible en v1 (I1). Le rejeu s'arrête ici.
        assert.throws(() => diffToWritePlan(session.profile, target), (e) => e instanceof PlanError && /00 00 64 non observée/.test(e.message));
        refused++;
        break;
      }
      const plan = diffToWritePlan(session.profile, target);
      const report = await session.flash(plan, { target });
      assert.equal(report.ok, true, JSON.stringify(report));
    }
    const rest = frames.slice(transport.cursor).filter((f) => f.dir === 'H>K' && !(f.frame.type === 0xfe && f.frame.cmd === 0x1006));
    if (name === 'retour') {
      // Il ne reste dans la capture que des requêtes de batterie (non émises par la session).
      assert.equal(rest.length, 0);
    } else {
      assert.equal(refused, 1);
      assert.equal(rest[0].frame.cmd, 0x100e, 'la capture continue par l’écriture LED du flash 3');
    }
    assert.equal(session.canWrite(), true);
  });
}
