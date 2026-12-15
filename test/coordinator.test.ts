import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Coordinator, type Intent } from '../src/coordinator.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { AlertApiProvider } from '../src/providers/alert-api.js';
import { SimulationBroker } from '../src/brokers/simulation.js';
import { harness, notification, snapshot, calendar } from './helpers.js';
import { key, schedule, type Task } from '../src/storage.js';

async function signal(h: Awaited<ReturnType<typeof harness>>) {
  await h.engine.receive(notification('signal', h.now()), 'fixture'); await h.engine.runDue();
}
async function submitted(h: Awaited<ReturnType<typeof harness>>) {
  await signal(h); h.advance(); await h.engine.runDue(); h.advance(); await h.engine.runDue();
}
test('frozen pair survives settings changes and never reallocates after feed denial', async () => {
  const h = await harness(); await signal(h);
  const c = await h.engine.config(); await h.engine.configure({ ...c, strategySettings: { ...c.strategySettings, quantities: { SPX: 0, RUT: 100 } } }, c.revision);
  h.advance(); await h.engine.runDue(); h.setStatus(403); h.advance(); await h.engine.runDue();
  const s = await h.engine.snapshot(); assert.deepEqual(s.intents.map(i => i.order.quantity), [4, 4]);
  assert.equal(s.intents.filter(i => i.state === 'WORKING').length, 1);
  assert.equal(s.intents.filter(i => i.state === 'BLOCKED').length, 1); h.store.close();
});
test('missing counterpart can arrive later; exhausted pair work remains dead-lettered', async () => {
  const h = await harness(); const incomplete = snapshot(); incomplete.data[1]!.alert = null; h.setSnapshot(incomplete);
  await signal(h); assert.equal((await h.engine.snapshot()).intents.length, 0);
  h.setSnapshot(snapshot()); h.advance(); await h.engine.runDue(); assert.equal((await h.engine.snapshot()).intents.length, 2); h.store.close();
  const j = await harness(); j.setSnapshot(incomplete); await signal(j);
  for (let n = 0; n < 6; n++) { j.advance(); await j.engine.runDue(); }
  assert.equal((await j.engine.snapshot()).deadLetters.length, 0);
  j.advance(20 * 60000); await j.engine.runDue();
  assert.equal((await j.engine.snapshot()).intents.length, 0); assert.equal((await j.engine.snapshot()).deadLetters.length, 1); j.store.close();
});
test('previous-session feed waits durably for rollover without a second notification', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uta-rollover-')); const path = join(dir, 'state.sqlite');
  const h = await harness(path);
  const old = snapshot();
  for (const r of old.data) Object.assign(r.alert!, { alertDate: '2026-11-30', expirationDate: '2026-12-01', expiresAt: '2026-12-01T21:00:00Z' });
  h.setSnapshot(old); await signal(h);
  let s = await h.engine.snapshot();
  assert.equal(s.intents.length, 0); assert.equal(s.deadLetters.length, 0);
  assert.equal(s.receipts.find(r => r.body.id === 'signal')!.status, 'PENDING');
  assert.equal(s.receipts.find(r => r.body.id === 'signal')!.evaluation!.alerts[0]!.alert!.alertDate, '2026-11-30');
  assert.equal(s.tasks[0]!.at, h.now() + 30000);
  h.store.close();
  const store = new LocalStore(path);
  try {
    const broker = new SimulationBroker(store);
    const engine = new Coordinator(store, new AlertApiProvider(store, 'simulation-provider-fixture', 'https://alerts.example.com', h.http), broker, calendar, h.now);
    const mixed = snapshot(); mixed.data[1] = old.data[1]!; h.setSnapshot(mixed);
    for (let n = 0; n < 7; n++) { h.advance(); await engine.runDue(); }
    s = await engine.snapshot(); assert.equal(s.intents.length, 0); assert.equal(s.deadLetters.length, 0);
    h.setSnapshot(snapshot()); h.advance(); await engine.runDue();
    s = await engine.snapshot(); assert.deepEqual(s.intents.map(i => i.order.quantity), [4, 4]);
    assert.equal(s.receipts.find(r => r.body.id === 'signal')!.status, 'DONE');
    h.advance(); await engine.runDue(); h.advance(); await engine.runDue();
    assert.equal(await store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 2);
    assert.deepEqual(await engine.receive(notification('signal'), 'fixture'), { duplicate: true });
    assert.equal((await engine.snapshot()).intents.length, 2);
  } finally { store.close(); await rm(dir, { recursive: true, force: true }); }
});
test('rollover retries preserve SKIP, baseline guards and the entry deadline', async () => {
  for (const outcome of ['skip', 'baseline', 'deadline', 'unresolved'] as const) {
    const h = await harness();
    try {
      if (outcome === 'baseline') { await h.engine.baseline(); h.advance(); }
      const old = snapshot();
      for (const r of old.data) Object.assign(r.alert!, { alertDate: '2026-11-30', expirationDate: '2026-12-01' });
      h.setSnapshot(old); await signal(h);
      const current = snapshot(); if (outcome === 'skip') current.data.forEach(r => { r.alert!.action = 'SKIP'; });
      if (outcome !== 'unresolved') h.setSnapshot(current);
      h.advance(outcome === 'deadline' || outcome === 'unresolved' ? 20 * 60000 : 30000); await h.engine.runDue();
      const s = await h.engine.snapshot(); assert.equal(s.intents.length, 0); assert.equal(s.tasks.length, 0);
      assert.equal(await h.store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 0);
      assert.equal(s.receipts.find(r => r.body.id === 'signal')!.status, outcome === 'skip' ? 'DONE' : 'DEAD');
      if (outcome === 'deadline' || outcome === 'unresolved') assert.equal(s.receipts.find(r => r.body.id === 'signal')!.reason, 'ENTRY_DEADLINE');
      if (outcome === 'baseline') assert.equal(s.receipts.find(r => r.body.id === 'signal')!.reason, 'TRADE_ALREADY_CONSUMED');
    } finally { h.store.close(); }
  }
});
test('baseline consumes existing IDs; revisions cannot open a position', async () => {
  const h = await harness(); await h.engine.baseline(); h.advance(); await signal(h);
  assert.equal((await h.engine.snapshot()).intents.length, 0);
  const s = snapshot(); s.data.forEach(r => { r.alert!.eventId += '-revised'; }); h.setSnapshot(s);
  await h.engine.receive(notification('revision', h.now()), 'revision'); h.advance(); await h.engine.runDue();
  assert.equal((await h.engine.snapshot()).intents.length, 0); h.store.close();
});
test('settings changed during preflight abort the entire plan', async () => {
  const h = await harness(); const original = h.broker.preview.bind(h.broker); let changed = false;
  h.broker.preview = async args => {
    if (!changed) { changed = true; const c = await h.engine.config(); await h.engine.configure({ ...c, strategySettings: { ...c.strategySettings, quantities: { SPX: 0, RUT: 0 } } }, c.revision); }
    return original(args);
  };
  await signal(h); assert.equal((await h.engine.snapshot()).intents.length, 0); h.store.close();
});
test('combined buying-power failure blocks both allocations without resizing', async () => {
  const h = await harness(); const original = h.broker.preflight.bind(h.broker);
  h.broker.preflight = async (...args) => ({ ...await original(...args), buyingPower: 3000 });
  await signal(h); const s = await h.engine.snapshot(); assert.equal(s.intents.length, 0);
  assert.equal((s.diagnostic as { code: string }).code, 'COMBINED_BUYING_POWER'); h.store.close();
});
test('crash after POST, empty eventual history and restart recover without another submission', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uta-restart-')); const path = join(dir, 'state.sqlite');
  const h = await harness(path); h.broker.failAfterAccept = true; await submitted(h);
  assert.equal((await h.engine.snapshot()).intents.length, 2);
  const count = await h.store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size); assert.equal(count, 2);
  h.store.close();
  const store = new LocalStore(path); const broker = new SimulationBroker(store); broker.hideHistory = true;
  const engine = new Coordinator(store, new AlertApiProvider(store, 'simulation-provider-fixture', 'https://alerts.example.com', h.http), broker, calendar, h.now);
  await engine.recovery(); h.advance(); await engine.runDue();
  assert.ok((await engine.snapshot()).intents.some(i => i.state === 'UNKNOWN'));
  broker.hideHistory = false; h.advance(); await engine.runDue();
  assert.ok((await engine.snapshot()).intents.every(i => i.state === 'WORKING'));
  assert.equal(await store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 2);
  store.close(); await rm(dir, { recursive: true, force: true });
});
test('crash before POST but after SUBMITTING never authorizes an automatic retry', async () => {
  const h = await harness(); await signal(h);
  await h.store.atomic(async tx => {
    for (const [k, i] of await tx.list<Intent>({ prefix: 'intent:' })) await tx.put(k, { ...i, state: 'SUBMITTING' });
  });
  await h.engine.recovery();
  for (let n = 0; n < 7; n++) { h.advance(); await h.engine.runDue(); }
  const s = await h.engine.snapshot(); assert.ok(s.intents.every(i => i.state === 'UNKNOWN'));
  assert.equal(await h.store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 0); h.store.close();
});
test('concurrent workers and broker switching cannot replay opening allocations', async () => {
  const h = await harness();
  const second = new Coordinator(h.store, h.provider, h.broker, calendar, h.now);
  await Promise.all([h.engine.receive(notification(), 'same'), second.receive(notification(), 'same')]);
  await Promise.all([h.engine.runDue(), second.runDue()]);
  h.advance(); await Promise.all([h.engine.runDue(), second.runDue()]);
  h.advance(); await h.engine.runDue();
  const beforeSwitch = await h.engine.config();
  await assert.rejects(h.engine.configure({ ...beforeSwitch, accountId: 'ANOTHER' }, beforeSwitch.revision), /RECONCILE_BEFORE_CONNECTION_CHANGE/);
  for (const i of (await h.engine.snapshot()).intents) await h.engine.cancelOwned(i.id);
  await h.engine.runDue(30);
  const c = await h.engine.config(); await h.engine.configure({ ...c, accountId: 'ANOTHER', broker: 'tastytrade', strategySettings: { ...c.strategySettings,
    pricing: { kind: 'LADDER', start: 1.95, decrement: 0.05, intervalSeconds: 5, floors: { SPX: 1.4, RUT: 1.35 } } } }, c.revision);
  const s = snapshot(); s.data.forEach(r => { r.alert!.eventId += '-new'; }); h.setSnapshot(s);
  h.advance(); await h.engine.receive(notification('switched', h.now()), 'switch'); await h.engine.runDue();
  assert.equal((await h.engine.snapshot()).intents.length, 2);
  assert.equal(await h.store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 2); h.store.close();
});
test('pause keeps reconciliation and deadline cancellation; zero quantity does not cancel', async () => {
  const h = await harness(); await submitted(h); await h.engine.pause(true);
  const c = await h.engine.config(); await h.engine.configure({ ...c, strategySettings: { ...c.strategySettings, quantities: { SPX: 0, RUT: 0 } } }, c.revision);
  h.advance(); await h.engine.runDue(); assert.ok((await h.engine.snapshot()).intents.every(i => i.state === 'WORKING'));
  h.advance(25 * 60000); await h.engine.runDue(30);
  assert.ok((await h.engine.snapshot()).intents.every(i => i.state === 'CANCELED')); h.store.close();
});
test('expiration-day recovery and delayed tasks cannot submit', async () => {
  const h = await harness(); await signal(h); h.advance(86400000); await h.engine.runDue(20);
  assert.ok((await h.engine.snapshot()).intents.every(i => i.state === 'BLOCKED'));
  assert.equal(await h.store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 0); h.store.close();
});
test('tastytrade step-down accounts for partial fills, records lineage and stops at floor/deadline', async () => {
  const h = await harness(); const c = await h.engine.config();
  await h.engine.configure({ ...c, broker: 'tastytrade', strategySettings: { ...c.strategySettings, quantities: { SPX: 8, RUT: 0 }, pricing: { kind: 'LADDER',
    start: 1.95, decrement: 0.05, intervalSeconds: 5, floors: { SPX: 1.4, RUT: 1.35 } } } }, c.revision);
  await signal(h); h.advance(); await h.engine.runDue();
  let i = (await h.engine.snapshot()).intents[0]!; const initial = i.orders[0]!;
  await h.broker.setEvidence(initial.id, { status: 'PARTIALLY_FILLED', filled: 3, fillPrice: 1.95 });
  for (let n = 0; n < 16; n++) { h.advance(); await h.engine.runDue(30); }
  i = (await h.engine.snapshot()).intents[0]!;
  assert.equal(i.orders.at(-1)!.credit, 1.4);
  assert.ok(i.orders.slice(1).every(o => o.quantity === 5));
  assert.ok(i.orders.every(o => o.credit! >= 1.4)); assert.equal(i.orders.reduce((n, o) => n + o.filled, 0), 3);
  h.advance(30 * 60000); await h.engine.runDue(30); i = (await h.engine.snapshot()).intents[0]!;
  assert.equal(i.state, 'CANCELED'); assert.equal(i.orders[0]!.fillPrice, 1.95); h.store.close();
});
test('fill racing a cancellation remains FILLED and never becomes a canceled fill', async () => {
  const h = await harness(); await submitted(h); const i = (await h.engine.snapshot()).intents[0]!;
  h.broker.cancel = async id => { const order = await h.broker.get(id); await h.broker.setEvidence(id, { status: 'FILLED', filled: order.quantity, fillPrice: 1.6 }); };
  await h.engine.cancelOwned(i.id); await h.engine.runDue();
  assert.equal((await h.engine.intent(i.id)).state, 'FILLED'); h.store.close();
});
test('persistent task queue retains independent deadlines across transaction failures', async () => {
  const h = await harness();
  await h.store.atomic(async tx => {
    await schedule(tx, { id: 'a', kind: 'reconcile', at: h.now() + 1000, created: h.now(), attempts: 0 });
    await schedule(tx, { id: 'b', kind: 'cancel', at: h.now() + 5000, created: h.now(), attempts: 0 });
    await schedule(tx, { id: 'a', kind: 'reconcile', at: h.now() + 9000, created: h.now(), attempts: 0 });
  });
  await assert.rejects(h.store.atomic(async tx => { await tx.delete('task:a'); throw new Error('crash'); }));
  assert.equal((await h.store.atomic(tx => tx.get<Task>('task:a')))!.at, h.now() + 1000);
  assert.equal((await h.store.atomic(tx => tx.list({ prefix: 'task:' }))).size, 2);
  assert.equal(key('source', 'a:b'), 'source:a%3Ab'); h.store.close();
});
test('missing acknowledgement ID recovers by correlation without resubmitting', async () => {
  const h = await harness(); const submit = h.broker.submit.bind(h.broker);
  h.broker.submit = async args => ({ ...await submit(args), id: '' });
  await submitted(h); h.advance(); await h.engine.runDue();
  assert.ok((await h.engine.snapshot()).intents.every(i => i.state === 'WORKING'));
  assert.equal(await h.store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 2); h.store.close();
});
test('Filled status with incomplete fill details is reconciled, never reported as a complete fill', async () => {
  const h = await harness(); await submitted(h); const i = (await h.engine.snapshot()).intents[0]!;
  const o = i.orders[0]!; await h.broker.setEvidence(o.id, { status: 'FILLED', filled: 0 });
  h.advance(); await h.engine.runDue(); assert.equal((await h.engine.intent(i.id)).state, 'UNKNOWN');
  await h.broker.setEvidence(o.id, { status: 'FILLED', filled: o.quantity, fillPrice: 1.7 });
  h.advance(); await h.engine.runDue(); assert.equal((await h.engine.intent(i.id)).state, 'FILLED'); h.store.close();
});
test('uncertain replacement recovers its lineage without sending another replacement', async () => {
  const h = await harness(); const c = await h.engine.config();
  await h.engine.configure({ ...c, broker: 'tastytrade', strategySettings: { ...c.strategySettings, quantities: { SPX: 8, RUT: 0 },
    pricing: { kind: 'LADDER', start: 1.95, decrement: 0.05, intervalSeconds: 5, floors: { SPX: 1.4, RUT: 1.35 } } } }, c.revision);
  const original = h.broker.replace.bind(h.broker); let replacements = 0;
  h.broker.replace = async (...args) => { replacements++; await original(...args); throw new Error('response lost'); };
  await signal(h); h.advance(); await h.engine.runDue(); h.advance(); await h.engine.runDue();
  await h.engine.pause(true); h.advance(); await h.engine.runDue();
  const i = (await h.engine.snapshot()).intents[0]!;
  assert.equal(replacements, 1); assert.equal(i.orders.length, 2); assert.equal(i.pendingCorrelation, undefined);
  assert.equal(i.orders.at(-1)!.credit, 1.9); h.store.close();
});
