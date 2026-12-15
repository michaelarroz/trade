import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Coordinator } from '../src/coordinator.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { SimulationBroker } from '../src/brokers/simulation.js';
import { control } from '../src/control.js';
import { noticeFeed, saveNotice, type MemberNotice } from '../src/notices.js';
import { harness, notification, calendar } from './helpers.js';
import { liveHarness } from './live-helpers.js';
import { BrokerOrderRejected } from '../src/brokers/rejections.js';
import { createEngine } from '../src/runtime/engine.js';

async function submit(h: Awaited<ReturnType<typeof harness>>) {
  await h.engine.receive(notification('notice-signal', h.now()), 'fixture'); await h.engine.runDue();
  h.advance(); await h.engine.runDue(); h.advance(); await h.engine.runDue();
}
for (const broker of ['tradier', 'tastytrade'] as const) test(`${broker} reported buying-power rejection creates a sizing notice without retry or balance monitoring`, async () => {
  const h = await liveHarness(broker);
  try {
    await h.activate(); h.setRejectSubmit(true); await h.notify(); h.advance(); await h.engine.runDue(30);
    let s = await h.engine.snapshot();
    assert.equal(s.intents[0]!.state, 'REJECTED'); assert.equal(h.orders.size, 0);
    assert.equal(s.notices.items.length, 1); assert.equal(s.notices.items[0]!.kind, 'INSUFFICIENT_BUYING_POWER');
    assert.equal(s.notices.items[0]!.account, '***1234'); assert.equal(s.notices.items[0]!.details.reasonVerified, true);
    assert.match(s.notices.items[0]!.message, /review your contract quantities/);
    const balances = h.calls.filter(c => c.path.endsWith('/balances')).length;
    // Synthetic crash point: broker rejection is already durable, coordinator update was not committed.
    await h.store.atomic(async tx => {
      const i = s.intents[0]!; await tx.put(`intent:${i.id}`, { ...i, state: 'SUBMITTING' });
      for (const key of (await tx.list({ prefix: 'notice:' })).keys()) await tx.delete(key);
      await tx.delete('noticeSequence');
    });
    const restarted = await createEngine(h.store, h.secrets, h.http, h.now);
    h.advance(); await restarted.recovery(); await restarted.runDue(30);
    h.advance(); await restarted.runDue(30);
    s = await restarted.snapshot();
    assert.equal(s.notices.items.length, 1); assert.equal(s.intents[0]!.state, 'REJECTED');
    assert.equal(h.calls.filter(c => c.method === 'POST' && c.path.endsWith('/orders') && c.body?.preview !== 'true').length, 1);
    assert.equal(h.calls.filter(c => c.path.endsWith('/balances')).length, balances);
    assert.deepEqual(s.config.strategySettings.quantities, h.config.strategySettings.quantities);
  } finally { h.store.close(); }
});
for (const broker of ['tradier', 'tastytrade'] as const) test(`${broker} rejection discovered during normal order reconciliation reports the broker reason`, async () => {
  const h = await liveHarness(broker);
  try {
    await h.activate(); await h.notify(); h.advance(); await h.engine.runDue(30);
    const i = (await h.engine.snapshot()).intents[0]!, raw = h.orders.get(i.orders[0]!.id)!;
    raw.status = 'rejected';
    raw[broker === 'tradier' ? 'reason_description' : 'reject-reason'] = broker === 'tradier' ? 'InitialMargin' : 'margin_check_failed';
    h.advance(); await h.engine.runDue(30); h.advance(); await h.engine.runDue(30);
    const s = await h.engine.snapshot(); assert.equal(s.intents[0]!.state, 'REJECTED');
    assert.equal(s.notices.items.length, 1); assert.equal(s.notices.items[0]!.kind, 'INSUFFICIENT_BUYING_POWER');
    assert.equal(s.notices.items[0]!.details.requestedContracts, 8);
  } finally { h.store.close(); }
});
test('buying power is checked at entry, not activation, without generating a broker-rejection notice', async () => {
  const h = await liveHarness();
  try {
    h.setBuyingPower(0);
    await h.activate(); await h.notify(); h.advance(); await h.engine.runDue(30);
    const s = await h.engine.snapshot();
    assert.equal(s.notices.items.length, 0);
    assert.equal(s.config.liveEnabled, true); assert.equal(s.config.paused, false);
    assert.equal((s.diagnostic as { code: string }).code, 'COMBINED_BUYING_POWER');
    assert.equal(h.orders.size, 0);
  } finally { h.store.close(); }
});
test('broker rejection of a replacement stops further attempts and retains deadline cancellation', async () => {
  const h = await liveHarness('tastytrade');
  try {
    await h.activate(); await h.notify(); h.advance(); await h.engine.runDue(30);
    h.setRejectReplace(true); h.advance(); await h.engine.runDue(30);
    let s = await h.engine.snapshot();
    assert.equal(s.intents[0]!.repricingBlocked, true);
    assert.equal(s.notices.items[0]!.details.replacement, true);
    assert.ok(s.tasks.some(t => t.kind === 'cancel'));
    h.setRejectReplace(false);
    h.advance(); await h.engine.recovery(); await h.engine.runDue(30);
    h.advance(); await h.engine.runDue(30);
    assert.equal(h.calls.filter(c => c.method === 'PUT').length, 1);
    h.advance(13 * 60000); await h.engine.runDue(30); h.advance(); await h.engine.runDue(30);
    s = await h.engine.snapshot(); assert.equal(s.intents[0]!.state, 'CANCELED');
    assert.equal(h.calls.filter(c => c.method === 'DELETE').length, 1);
  } finally { h.store.close(); }
});
test('fill notices distinguish partial, unknown price, price update and full fill; repeated reads deduplicate', async () => {
  const h = await harness();
  try {
    await submit(h);
    assert.equal((await h.engine.snapshot()).notices.items.length, 0); // Accepted is not filled.
    const i = (await h.engine.snapshot()).intents[0]!, order = i.orders[0]!;
    await h.broker.setEvidence(order.id, { status: 'PARTIALLY_FILLED', filled: 2, fillPrice: null });
    h.advance(); await h.engine.runDue();
    let feed = (await h.engine.snapshot()).notices;
    assert.equal(feed.items.length, 1);
    assert.equal(feed.items[0]!.details.averageNetFillPrice, null);
    assert.equal(feed.items[0]!.details.filledContracts, 2);
    assert.equal(feed.items[0]!.details.fillStatus, 'PARTIAL');
    assert.equal(feed.items[0]!.account, '***TION');
    assert.equal(feed.items[0]!.simulated, true);
    h.advance(); await h.engine.runDue();
    assert.equal((await h.engine.snapshot()).notices.cursor, feed.cursor);
    await h.broker.setEvidence(order.id, { fillPrice: 1.6 }); h.advance(); await h.engine.runDue();
    await h.broker.setEvidence(order.id, { status: 'FILLED', filled: 4, fillPrice: 1.7 }); h.advance(); await h.engine.runDue();
    feed = (await h.engine.snapshot()).notices;
    assert.equal(feed.items.length, 3);
    const full = feed.items.at(-1)!;
    assert.equal(full.details.fillStatus, 'COMPLETE'); assert.equal(full.details.averageNetFillPrice, 1.7);
    assert.equal(full.details.orderType, 'MARKET'); assert.equal(full.details.submittedLimit, null);
    assert.equal(full.details.requestedContracts, 4); assert.equal(full.details.quantityUnit, 'FOUR_LEG_SPREADS');
    const fills = await control(h.engine, { command: 'fills' }) as { account: string; symbol: string; fillPrice: number }[];
    assert.equal(fills[0]!.account, '***TION'); assert.equal(fills[0]!.symbol, i.alert.symbol); assert.equal(fills[0]!.fillPrice, 1.7);
    const text = JSON.stringify(await control(h.engine, { command: 'diagnostics' }));
    assert.ok(!text.includes('SIMULATION')); assert.match(text, /ON_READ/);
  } finally { h.store.close(); }
});
test('broker-rejected submission persists across SQLite restart and sizing changes without retry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-notices-')); const path = join(dir, 'state.sqlite');
  const h = await harness(path);
  h.broker.submit = async () => { throw new BrokerOrderRejected('INSUFFICIENT_BUYING_POWER'); };
  await submit(h);
  const before = await h.engine.snapshot();
  assert.equal(before.intents.length, 2); assert.ok(before.intents.every(i => i.state === 'REJECTED')); assert.equal(before.notices.items.length, 2);
  assert.match(before.notices.items[0]!.message, /review your contract quantities/);
  assert.deepEqual(before.config.strategySettings.quantities, { SPX: 8, RUT: 8 });
  h.store.close();
  const store = new LocalStore(path);
  try {
    const broker = new SimulationBroker(store);
    // The reopened provider also uses the reopened ledger.
    const { AlertApiProvider } = await import('../src/providers/alert-api.js');
    const restarted = new Coordinator(store, new AlertApiProvider(store, 'simulation-provider-fixture', 'https://alerts.example.com', h.http), broker, calendar, h.now);
    assert.deepEqual((await restarted.snapshot()).notices, before.notices);
    const config = await restarted.config();
    await restarted.configure({ ...config, strategySettings: { ...config.strategySettings, quantities: { SPX: 1, RUT: 1 } } }, config.revision);
    h.advance(); await restarted.recovery(); await restarted.runDue();
    h.advance(); await restarted.receive(notification('same-alert-again', h.now()), 'other'); await restarted.runDue();
    assert.equal((await restarted.snapshot()).intents.length, 2);
    assert.equal((await restarted.snapshot()).notices.items.length, 2);
    assert.equal(await store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 0);
  } finally { store.close(); await rm(dir, { recursive: true, force: true }); }
});
test('insufficient buying power at dispatch blocks without a broker submission', async () => {
  const h = await harness();
  try {
    await h.engine.receive(notification('dispatch-funds', h.now()), 'fixture'); await h.engine.runDue();
    const original = h.broker.preflight.bind(h.broker);
    h.broker.preflight = async (...args) => ({ ...await original(...args), buyingPower: 0 });
    h.advance(); await h.engine.runDue(); h.advance(); await h.engine.runDue();
    const s = await h.engine.snapshot();
    assert.ok(s.intents.every(i => i.state === 'BLOCKED'));
    assert.equal(s.notices.items.length, 0);
    assert.equal(await h.store.atomic(async tx => (await tx.list({ prefix: 'simorder:' })).size), 0);
  } finally { h.store.close(); }
});
test('uncertain broker submission is never mislabeled as insufficient funds or a fill', async () => {
  const h = await harness();
  try {
    h.broker.failAfterAccept = true; h.broker.hideHistory = true; await submit(h);
    assert.equal((await h.engine.snapshot()).notices.items.length, 0);
    assert.ok((await h.engine.snapshot()).intents.some(i => i.state === 'UNKNOWN'));
  } finally { h.store.close(); }
});
test('a broker rejection produces a notice without inventing its cause or removing prior fills', async () => {
  const h = await harness();
  try {
    await submit(h); const i = (await h.engine.snapshot()).intents[0]!;
    await h.broker.setEvidence(i.orders[0]!.id, { status: 'REJECTED', filled: 1, fillPrice: 1.5 });
    h.advance(); await h.engine.runDue(); h.advance(); await h.engine.runDue();
    const notices = (await h.engine.snapshot()).notices.items;
    assert.equal(notices.filter(n => n.kind === 'ORDER_REJECTED').length, 1);
    assert.equal(notices.filter(n => n.kind === 'INSUFFICIENT_BUYING_POWER').length, 0);
    assert.equal(notices.find(n => n.kind === 'ORDER_REJECTED')!.details.filledContracts, 1);
    assert.equal(notices.find(n => n.kind === 'ORDER_REJECTED')!.details.reasonVerified, false);
  } finally { h.store.close(); }
});
test('bounded notice feed has monotonic cursors and transaction rollback preserves both notice and cursor', async () => {
  const store = new LocalStore(':memory:');
  const make = (id: string): Omit<MemberNotice, 'sequence'> => ({ id, observedAt: '2026-12-01T21:01:00Z',
    kind: 'FILL', simulated: true, broker: 'tradier', account: '***1234', message: 'Synthetic fixture', details: {} });
  try {
    await assert.rejects(store.atomic(async tx => { await saveNotice(tx, make('rollback')); throw new Error('crash'); }));
    assert.equal((await store.atomic(noticeFeed)).cursor, 0);
    for (let n = 0; n < 105; n++) await store.atomic(tx => saveNotice(tx, make(String(n))));
    const feed = await store.atomic(noticeFeed);
    assert.equal(feed.items.length, 100); assert.equal(feed.cursor, 105); assert.equal(feed.retainedFrom, 6);
    await store.atomic(tx => saveNotice(tx, make('104')));
    assert.equal((await store.atomic(noticeFeed)).cursor, 105);
    assert.equal(feed.automaticDeliveryConfigured, false);
  } finally { store.close(); }
});
