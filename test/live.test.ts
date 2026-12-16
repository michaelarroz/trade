import test from 'node:test';
import assert from 'node:assert/strict';
import { liveHarness } from './live-helpers.js';
import { createEngine } from '../src/runtime/engine.js';
import { LiveBroker } from '../src/brokers/live.js';
import { TradierConnection } from '../src/brokers/connections.js';
import { normalizeOrder, tradierCollection } from '../src/brokers/normalize.js';
import { calendarFromSessions, easternTime, tradierSessions } from '../src/brokers/calendar.js';
import { defaultConfig } from '../src/model.js';
import { handleRequest } from '../src/control.js';
import { notification, signed, snapshot } from './helpers.js';

const realWrites = (h: Awaited<ReturnType<typeof liveHarness>>) => h.calls.filter(c => c.method === 'PUT' || c.method === 'DELETE' ||
  c.method === 'POST' && c.path.endsWith('/orders') && c.body?.preview !== 'true');
test('Tradier empty collection markers are accepted while missing or malformed collections block', () => {
  for (const value of [null, 'null', { position: null }, { position: 'null' }, { position: [] }])
    assert.deepEqual(tradierCollection(value, 'position'), []);
  for (const value of [undefined, '', {}, { position: 'unexpected' }])
    assert.throws(() => tradierCollection(value, 'position'));
});
async function submit(h: Awaited<ReturnType<typeof liveHarness>>) {
  await h.activate(); await h.notify(); h.advance(); await h.engine.runDue(30);
  const i = (await h.engine.snapshot()).intents[0]; assert.ok(i); return i;
}

test('mocked live rollover retries fresh reads, preserves activation and submits once only after current TRADE', async () => {
  const h = await liveHarness();
  try {
    await h.activate(); const config = await h.engine.config();
    const stale = snapshot(); stale.data.forEach(r => { r.alert!.alertDate = '2026-11-30'; r.alert!.expirationDate = '2026-12-01'; });
    h.setSnapshot(stale); await h.notify();
    assert.equal(realWrites(h).length, 0);
    assert.equal((await h.engine.snapshot()).deadLetters.length, 0);
    const restarted = await createEngine(h.store, h.secrets, h.http, h.now);
    h.advance(); await restarted.runDue(30); assert.equal(realWrites(h).length, 0);
    h.setSnapshot(snapshot()); h.advance(); await restarted.runDue(30);
    h.advance(); await restarted.runDue(30);
    assert.equal(realWrites(h).length, 1);
    assert.equal(realWrites(h)[0]!.body!.type, 'market');
    assert.deepEqual(await restarted.config(), config);
    assert.equal((await restarted.snapshot()).receipts.filter(r => r.body.type === 'trade_alert.updated')[0]!.status, 'DONE');
  } finally { h.store.close(); }
});

test('live activation requires exact member confirmation, complete checks, and an unchanged configuration', async () => {
  const h = await liveHarness();
  assert.equal(realWrites(h).length, 0);
  const c = await h.engine.config();
  await assert.rejects(h.engine.configure({ ...c, liveEnabled: true }, c.revision), /EXPLICIT_LIVE/);
  await assert.rejects(h.engine.pause(false), /LIVE_ACTIVATION_REQUIRED/);
  const proposal = await h.engine.prepareLive(); assert.equal(realWrites(h).length, 0);
  await assert.rejects(h.engine.activateLive(proposal.proposalId, 'yes'), /LIVE_CONFIRMATION/);
  await h.engine.configure({ ...c, strategySettings: { ...c.strategySettings, quantities: { SPX: 1, RUT: 0 } } }, c.revision);
  await assert.rejects(h.engine.activateLive(proposal.proposalId, 'ENABLE LIVE TRADING'), /EXPIRED_OR_CHANGED/);
  assert.equal((await h.engine.config()).liveEnabled, false); h.store.close();
});
test('activation does not require quotes but an unused approval still expires', async () => {
  const h = await liveHarness(); h.setQuoteOffset(-60000);
  const p = await h.engine.prepareLive();
  assert.equal(realWrites(h).length, 0);
  assert.equal(h.calls.some(c => /quotes|calendar|orders/.test(c.path)), false);
  h.advance(600001);
  await assert.rejects(h.engine.activateLive(p.proposalId, 'ENABLE LIVE TRADING'), /EXPIRED_OR_CHANGED/);
  h.store.close();
});
test('invalid quote timestamps still block order submission after activation', async () => {
  const h = await liveHarness(); h.setQuoteOffset(-60000);
  await h.activate(); await h.notify(); h.advance(); await h.engine.runDue(30);
  assert.equal(realWrites(h).length, 0);
  assert.equal((await h.engine.snapshot()).intents.length, 0);
  h.store.close();
});
test('Tradier live path submits exactly one market Day condor, verifies fills, and survives restart without resubmission', async () => {
  const h = await liveHarness(); const i = await submit(h);
  assert.equal(i.state, 'WORKING'); assert.equal(realWrites(h).length, 1);
  const wire = realWrites(h)[0]!.body!;
  assert.equal(wire.type, 'market'); assert.equal(wire.duration, 'day'); assert.equal(wire.class, 'multileg');
  assert.equal('preview' in wire, false); assert.equal('price' in wire, false);
  const raw = h.orders.get(i.orders[0]!.id)!; raw.status = 'filled';
  (raw.leg as Record<string, unknown>[]).forEach((l, n) => { l.exec_quantity = 8; l.avg_fill_price = n === 0 || n === 3 ? 1 : 1.9; });
  const restarted = await createEngine(h.store, h.secrets, h.http, h.now);
  h.advance(); await restarted.recovery(); await restarted.runDue(30);
  h.advance(); await restarted.runDue(30);
  const filled = (await restarted.snapshot()).intents[0]!;
  assert.equal(filled.state, 'FILLED'); assert.equal(filled.orders[0]!.filled, 8);
  assert.ok(Math.abs(filled.orders[0]!.fillPrice! - 1.8) < 1e-8); assert.equal(realWrites(h).length, 1);
  assert.ok((await restarted.snapshot()).tasks.some(t => t.kind === 'position'));
  const notices = (await restarted.snapshot()).notices.items;
  assert.equal(notices.length, 1); assert.equal(notices[0]!.simulated, false); // Mocked live transport, no actual broker calls.
  assert.equal(notices[0]!.account, '***1234'); assert.equal(notices[0]!.details.filledContracts, 8);
  assert.ok(Math.abs(Number(notices[0]!.details.averageNetFillPrice) - 1.8) < 1e-8);
  h.store.close();
});
test('lost live POST response stays unknown until correlation appears and never retries the submission', async () => {
  const h = await liveHarness(); h.setLoseSubmit(); h.setHideOrders(true);
  let i = await submit(h); assert.equal(i.state, 'UNKNOWN'); assert.equal(realWrites(h).length, 1);
  h.advance(); await h.engine.runDue(30); assert.equal(realWrites(h).length, 1);
  const restarted = await createEngine(h.store, h.secrets, h.http, h.now);
  h.setHideOrders(false); h.advance(); await restarted.recovery(); await restarted.runDue(30);
  i = (await restarted.snapshot()).intents[0]!; assert.equal(i.state, 'WORKING'); assert.equal(i.orders.length, 1);
  assert.equal(realWrites(h).length, 1); h.store.close();
});
test('tastytrade live ladder uses native PUT, persists new IDs, recovers a lost replacement and respects floor', async () => {
  const h = await liveHarness('tastytrade'); let i = await submit(h);
  assert.equal(i.state, 'WORKING'); assert.equal(i.orders[0]!.credit, 1.95);
  h.setLoseReplace(); h.advance(); await h.engine.runDue(1);
  i = (await h.engine.snapshot()).intents[0]!; assert.equal(i.state, 'UNKNOWN');
  const puts = () => realWrites(h).filter(c => c.method === 'PUT'); assert.equal(puts().length, 1);
  const restarted = await createEngine(h.store, h.secrets, h.http, h.now);
  h.advance(); await restarted.runDue(30); i = (await restarted.snapshot()).intents[0]!;
  assert.ok(i.orders.some(o => o.parentId === i.orders[0]!.id));
  for (let n = 0; n < 15; n++) { h.advance(); await restarted.runDue(30); }
  i = (await restarted.snapshot()).intents[0]!;
  assert.ok(puts().length > 1); assert.ok(puts().every(c => Number(c.body!.price) >= 1.4));
  assert.equal(realWrites(h).filter(c => c.method === 'POST').length, 1);
  assert.equal(i.orders.at(-1)!.credit, 1.4); h.store.close();
});
test('partial live fill stops tasty repricing; pause preserves deadline cancellation and actual fill evidence', async () => {
  const h = await liveHarness('tastytrade'); let i = await submit(h);
  const raw = h.orders.get(i.orders[0]!.id)!;
  (raw.legs as Record<string, unknown>[]).forEach((l, n) => {
    l['remaining-quantity'] = '5'; l.fills = [{ quantity: '3', 'fill-price': n === 0 || n === 3 ? '1' : '1.9', 'fill-id': `fill-${n}` }];
  });
  h.advance(); await h.engine.runDue(30); i = (await h.engine.snapshot()).intents[0]!;
  assert.equal(i.state, 'PARTIALLY_FILLED'); assert.equal(i.orders[0]!.filled, 3);
  const notice = (await h.engine.snapshot()).notices.items[0]!;
  assert.equal(notice.details.submittedLimit, 1.95);
  assert.ok(Math.abs(Number(notice.details.averageNetFillPrice) - 1.8) < 1e-8);
  assert.equal(notice.details.fillStatus, 'PARTIAL');
  assert.equal(realWrites(h).filter(c => c.method === 'PUT').length, 0);
  await h.engine.pause(true); h.advance(13 * 60000); await h.engine.runDue(30);
  h.advance(); await h.engine.runDue(30);
  i = (await h.engine.snapshot()).intents[0]!; assert.equal(i.state, 'CANCELED'); assert.equal(i.orders[0]!.filled, 3);
  assert.equal(realWrites(h).filter(c => c.method === 'DELETE').length, 1); h.store.close();
});
test('live transport refuses arbitrary submit/cancel and changed credentials disable activation', async () => {
  const h = await liveHarness(); const i = await submit(h);
  const b = new LiveBroker(h.store, await h.engine.config(), new TradierConnection('production', 'fixture', h.http), h.now);
  await assert.rejects(b.cancel('not-owned'), /NOT_OWNED/);
  await assert.rejects(b.submit({ ...i.order, correlation: 'not-an-intent' }), /DURABLE_INTENT/);
  await assert.rejects(b.submit(i.order), /DURABLE_ARGUMENTS|ALREADY_DISPATCHED/);
  const restarted = await createEngine(h.store, { ...h.secrets, TRADE_ALERT_API_KEY: 'fixture-rotated' }, h.http, h.now);
  assert.equal((await restarted.config()).liveEnabled, false); assert.equal((await restarted.config()).paused, true);
  assert.equal((await restarted.snapshot()).baseline, null); assert.equal((await restarted.snapshot()).intents.length, 1);
  assert.equal(realWrites(h).length, 1); h.store.close();
});
test('missing execution prices remain unknown; a broker acknowledgement is not a fill', async () => {
  const h = await liveHarness(); const i = await submit(h); const raw = h.orders.get(i.orders[0]!.id)!;
  raw.status = 'received'; assert.equal(normalizeOrder(raw, i.order, 'tradier').status, 'PENDING');
  raw.status = 'filled'; const unknown = normalizeOrder(raw, i.order, 'tradier'); assert.equal(unknown.status, 'UNKNOWN'); assert.equal(unknown.fillPrice, null);
  (raw.leg as Record<string, unknown>[]).forEach(l => { l.exec_quantity = 8; delete l.avg_fill_price; });
  const missingPrice = normalizeOrder(raw, i.order, 'tradier'); assert.equal(missingPrice.filled, 8); assert.equal(missingPrice.fillPrice, null);
  (raw.leg as Record<string, unknown>[]).forEach((l, n) => { l.exec_quantity = n === 0 ? 3 : 4; l.avg_fill_price = 1; });
  const uneven = normalizeOrder(raw, i.order, 'tradier');
  assert.equal(uneven.status, 'UNKNOWN'); assert.equal(uneven.filled, 3); assert.equal(uneven.fillPrice, null);
  h.store.close();
});
test('real calendar normalization honors DST and explicit holiday/early-close sessions', () => {
  assert.equal(new Date(easternTime('2026-03-06', '16:00')).toISOString(), '2026-03-06T21:00:00.000Z');
  assert.equal(new Date(easternTime('2026-03-09', '16:00')).toISOString(), '2026-03-09T20:00:00.000Z');
  const c = calendarFromSessions(tradierSessions({ calendar: { days: { day: [
    { date: '2026-11-25', status: 'open', open: { end: '16:00' } }, { date: '2026-11-26', status: 'closed' },
    { date: '2026-11-27', status: 'open', open: { end: '13:00' } }, { date: '2026-11-30', status: 'open', open: { end: '16:00' } },
  ] } } }));
  assert.equal(c.simulationOnly, false); assert.equal(c.sessions[0]!.next, '2026-11-27');
  assert.equal(c.sessions[1]!.close, '2026-11-27T18:00:00.000Z');
  assert.equal(defaultConfig.liveEnabled, false);
});

test('encrypted backup preserves trade guards and pending orders; restore is paused and cannot overwrite an installation', async () => {
  const { backup, restore } = await import('../src/runtime/archive.js');
  const { LocalStore } = await import('../src/runtime/local-store.js');
  const h = await liveHarness(); const i = await submit(h);
  const archive = await backup(h.store, h.secrets.CONTROL_TOKEN);
  assert.ok(!JSON.stringify(archive).includes(h.secrets.TRADE_ALERT_API_KEY));
  const target = new LocalStore(':memory:');
  await assert.rejects(restore(target, 'wrong-control-token-with-required-length', archive));
  const corrupt = structuredClone(archive); corrupt.ciphertext[0] = (corrupt.ciphertext[0]! + 1) % 256;
  await assert.rejects(restore(target, h.secrets.CONTROL_TOKEN, corrupt));
  await restore(target, h.secrets.CONTROL_TOKEN, archive);
  assert.equal(await target.atomic(tx => tx.get('liveGrant')), undefined);
  assert.equal((await target.atomic(tx => tx.get<{ liveEnabled: boolean }>('config')))!.liveEnabled, false);
  assert.equal((await target.atomic(tx => tx.get<{ paused: boolean }>('config')))!.paused, true);
  assert.ok(await target.atomic(tx => tx.get(`intent:${i.id}`)));
  assert.equal((await target.atomic(tx => tx.list({ prefix: 'guard:' }))).size, (await h.store.atomic(tx => tx.list({ prefix: 'guard:' }))).size);
  assert.equal((await target.atomic(tx => tx.list({ prefix: 'live-order:' }))).size, 1);
  await assert.rejects(restore(target, h.secrets.CONTROL_TOKEN, archive), /EMPTY_INSTALLATION/);
  target.close(); h.store.close();
});

test('RUT live ladder uses listed RUTW contracts and the independent 1.35 floor', async () => {
  const h = await liveHarness('tastytrade', 'RUT'); const first = await submit(h);
  assert.equal(first.alert.symbol, 'RUT'); assert.ok(first.order.legs.every(l => l.symbol.startsWith('RUTW')));
  for (let n = 0; n < 15; n++) { h.advance(); await h.engine.runDue(30); }
  const i = (await h.engine.snapshot()).intents[0]!;
  assert.equal(i.orders.at(-1)!.credit, 1.35);
  assert.ok(realWrites(h).filter(c => c.method === 'PUT').every(c => Number(c.body!.price) >= 1.35));
  h.store.close();
});

test('filled live reserves release only after expiration and two separate broker position confirmations', async () => {
  const h = await liveHarness(); const i = await submit(h); const raw = h.orders.get(i.orders[0]!.id)!;
  raw.status = 'filled'; (raw.leg as Record<string, unknown>[]).forEach(l => { l.exec_quantity = 8; l.avg_fill_price = 1; });
  h.advance(); await h.engine.runDue(30); h.advance(); await h.engine.runDue(30);
  assert.equal((await h.engine.intent(i.id)).closedAt, undefined);
  h.advance(25 * 3600000); await h.engine.runDue(30);
  assert.equal((await h.engine.intent(i.id)).closedAt, undefined);
  h.advance(300000); await h.engine.runDue(30);
  assert.ok((await h.engine.intent(i.id)).closedAt);
  assert.equal((await h.store.atomic(tx => tx.list({ prefix: 'guard:' }))).size, 1);
  h.store.close();
});

test('rebaselining after credential renewal preserves existing intent ownership and restorable guards', async () => {
  const { backup, restore } = await import('../src/runtime/archive.js');
  const { LocalStore } = await import('../src/runtime/local-store.js');
  const h = await liveHarness(); const i = await submit(h);
  h.advance(); await h.engine.baseline();
  const guards = await h.store.atomic(tx => tx.list<string>({ prefix: 'guard:' }));
  assert.ok([...guards.values()].includes(i.id));
  await h.store.atomic(tx => tx.delete('baseline'));
  h.advance(); await h.notify();
  assert.ok([...(await h.store.atomic(tx => tx.list<string>({ prefix: 'guard:' }))).values()].includes(i.id));
  const target = new LocalStore(':memory:');
  await restore(target, h.secrets.CONTROL_TOKEN, await backup(h.store, h.secrets.CONTROL_TOKEN));
  assert.ok(await target.atomic(tx => tx.get(`intent:${i.id}`)));
  assert.equal(realWrites(h).filter(c => c.method === 'POST').length, 1);
  target.close(); h.store.close();
});

test('a rejected replacement cannot release the reserve while its original order is still working', async () => {
  const h = await liveHarness('tastytrade'); const first = await submit(h);
  h.advance(); await h.engine.runDue(1);
  const replaced = await h.engine.intent(first.id); assert.equal(replaced.orders.length, 2);
  const original = h.orders.get(replaced.orders[0]!.id)!;
  original.status = 'Live'; h.orders.get(replaced.orders[1]!.id)!.status = 'Rejected';
  await h.engine.pause(true);
  h.advance(); await h.engine.runDue(30); h.advance(); await h.engine.runDue(30);
  const pending = await h.engine.intent(first.id);
  assert.equal(pending.state, 'UNKNOWN'); assert.equal(pending.reservation, first.reservation);
  assert.ok((await h.engine.snapshot()).tasks.some(t => t.kind === 'cancel'));
  await h.engine.cancelOwned(first.id); await h.engine.runDue(30);
  assert.equal(original.status, 'Cancelled');
  h.store.close();
});

test('official calendar disagreement after activation blocks dispatch without discarding the ledger', async () => {
  const h = await liveHarness();
  try {
    await h.activate();
    await h.engine.checkCalendar(); // Calendar evidence is now obtained at execution, not activation.
    await h.store.atomic(async tx => {
      const cached = await tx.get<{ at: number; schedule: { holidays: string[] } }>('cboeCalendar');
      assert.ok(cached); cached.schedule.holidays.push('2026-12-01');
      await tx.put('cboeCalendar', cached);
    });
    await h.engine.receive({ id: 'calendar-conflict', type: 'trade_alert.updated', webhookId: 'fixture-webhook',
      symbol: 'SPX', eventId: 'calendar-fixture-event', occurredAt: new Date(h.now()).toISOString(), apiPath: '/api/bot/alerts' }, 'calendar-fixture-hash');
    h.advance(30000); await h.engine.runDue();
    const state = await h.engine.snapshot();
    assert.equal(state.intents.length, 0);
    assert.equal((state.diagnostic as { code: string } | null)?.code, 'BROKER_CALENDAR_CONFLICT');
    assert.equal(h.calls.filter(c => c.method === 'POST' && c.path.endsWith('/orders') && c.body?.preview !== 'true').length, 0);
    assert.ok(state.baseline);
  } finally { h.store.close(); }
});

for (const broker of ['tradier', 'tastytrade'] as const) {
  test(`${broker} can enable after hours with an empty alert feed, without placing or replaying orders`, async () => {
    const h = await liveHarness(broker);
    try {
      h.advance(5 * 86400000); // Synthetic Sunday: no calendar fixture exists for this date.
      h.setSnapshot({ version: 1, generatedAt: new Date(h.now()).toISOString(), pollingIntervalSeconds: 30, data: [] });
      await h.activate();
      const c = await h.engine.config();
      assert.equal(c.liveEnabled, true); assert.equal(c.paused, false);
      assert.equal(h.calls.some(c => /quotes|calendar|orders|sessions/.test(c.path)), false);
      assert.equal((await h.engine.snapshot()).intents.length, 0);
      assert.equal((await h.engine.snapshot()).tasks.length, 0);
      assert.equal(realWrites(h).length, 0);
    } finally { h.store.close(); }
  });
}

test('signed paired signals survive restart and independently authorize exactly two mocked Tradier orders', async () => {
  const h = await liveHarness();
  try {
    const cfg = await h.engine.config();
    await h.engine.configure({ ...cfg, strategySettings: { ...cfg.strategySettings,
      quantities: { SPX: 8, RUT: 8 },
      timing: { openMinutesAfterClose: 0, entryMinutesAfterClose: 15, cancelMinutesAfterClose: 15 } } }, cfg.revision);
    await h.activate();
    const auth = { controlToken: h.secrets.CONTROL_TOKEN, webhookId: h.secrets.WEBHOOK_ID,
      webhookSecret: h.secrets.WEBHOOK_SIGNING_SECRET };
    const event = { ...notification('paired-event', h.now()), webhookId: auth.webhookId };
    const deliver = async (engine: typeof h.engine) => handleRequest(await signed(event, h.now(), auth.webhookSecret),
      engine, auth, h.now());
    assert.equal((await deliver(h.engine)).status, 200);
    await h.engine.runDue(1);
    assert.equal((await h.engine.snapshot()).intents.length, 2);
    const restarted = await createEngine(h.store, h.secrets, h.http, h.now);
    assert.equal((await (await deliver(restarted)).json()).duplicate, true);
    for (let step = 0; step < 6; step++) {
      h.advance(30000);
      for (let wake = 0; wake < 6; wake++) if (!await restarted.runDue(1)) break;
    }
    const orders = realWrites(h).map(call => call.body!);
    assert.deepEqual(orders.map(o => o.symbol).sort(), ['RUT', 'SPX']);
    assert.equal(new Set(orders.map(o => o.tag)).size, 2);
    for (const order of orders) {
      assert.equal(order.type, 'market'); assert.equal(order.duration, 'day');
      for (let n = 0; n < 4; n++) assert.equal(order[`quantity[${n}]`], '4');
    }
    assert.equal((await restarted.snapshot()).deadLetters.length, 0);
  } finally { h.store.close(); }
});
