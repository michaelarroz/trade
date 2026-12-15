import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalStore } from '../src/runtime/local-store.js';
import { PaperRuntime, type PaperSecrets } from '../src/paper/runtime.js';
import { snapshot } from './helpers.js';
import { calendarCsvFixture } from './calendar-fixture.js';
import { CBOE_HOLIDAYS_URL } from '../src/brokers/session-calendar.js';
import type { Fetcher } from '../src/providers/alert-api.js';

const env: PaperSecrets = { SANDBOX_ACCOUNT: 'VATEST8492', SANDBOX_ACCESS_TOKEN: 'synthetic-sandbox-token', PAPER_CONTROL_TOKEN: 'synthetic-paper-control-token-00000000',
  TRADE_ALERT_API_KEY: 'synthetic-feed-token', TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com', PAPER_SPX_QUANTITY: '8', PAPER_RUT_QUANTITY: '8' };
function fixture() {
  let now = Date.parse('2026-12-01T21:01:00Z'), loseResponse = false, hide = false;
  const store = new LocalStore(':memory:'); const feed = snapshot(); feed.data.forEach(r => { r.alert!.action = 'SKIP'; });
  const orders: Record<string, unknown>[] = [], mutations: { method: string; url: string; form: URLSearchParams }[] = [];
  const http: Fetcher = async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? 'GET', form = new URLSearchParams(String(init?.body ?? ''));
    if (url.href === CBOE_HOLIDAYS_URL) return new Response(calendarCsvFixture);
    if (url.origin === env.TRADE_ALERT_API_ORIGIN) return Response.json({ ...feed, generatedAt: new Date(now).toISOString() });
    assert.equal(url.origin, 'https://sandbox.tradier.com');
    assert.equal(new Headers(init?.headers).get('Authorization'), `Bearer ${env.SANDBOX_ACCESS_TOKEN}`);
    if (url.pathname.endsWith('/user/profile')) return Response.json({ profile: { account: { account_number: env.SANDBOX_ACCOUNT } } });
    if (url.pathname.endsWith('/balances')) return Response.json({ balances: {} });
    if (url.pathname.endsWith('/calendar')) return Response.json({ calendar: { days: { day: url.searchParams.get('month') === '12' ?
      ['2026-12-01', '2026-12-02', '2026-12-03'].map(date => ({ date, status: 'open', open: { end: '16:00' } })) : [] } } });
    if (url.pathname.endsWith('/chains')) {
      const a = feed.data.find(r => r.symbol === url.searchParams.get('symbol'))!.alert!;
      return Response.json({ options: { option: [a.strikes.putBuy, a.strikes.putSell, a.strikes.callSell, a.strikes.callBuy].map((strike, n) => ({
        symbol: `${a.symbol}W${a.expirationDate.replaceAll('-', '')}${n}`, root_symbol: `${a.symbol}W`, expiration_date: a.expirationDate,
        option_type: n < 2 ? 'put' : 'call', strike, contract_size: 100 })) } });
    }
    if (method === 'POST' && form.get('preview') === 'true') return Response.json({ order: { result: true, commission: 0, fees: 0, margin_change: 2000 } });
    if (method === 'POST') {
      mutations.push({ method, url: url.href, form });
      const id = String(orders.length + 1);
      orders.push({ id, status: 'open', tag: form.get('tag'), leg: [0,1,2,3].map(n => ({ option_symbol: form.get(`option_symbol[${n}]`),
        quantity: Number(form.get(`quantity[${n}]`)), side: form.get(`side[${n}]`), exec_quantity: 0 })) });
      if (loseResponse) throw Error('lost response'); return Response.json({ order: { id } });
    }
    if (method === 'DELETE') { mutations.push({ method, url: url.href, form }); orders.find(o => o.id === url.pathname.split('/').at(-1))!.status = 'canceled'; return Response.json({ order: { status: 'ok' } }); }
    if (url.pathname.endsWith('/orders')) return Response.json({ orders: { order: hide ? [] : orders } });
    return Response.json({ order: orders.find(o => o.id === url.pathname.split('/').at(-1)) });
  };
  const make = () => new PaperRuntime(store, env, () => now, http);
  return { store, feed, orders, mutations, make, advance: (ms = 30000) => { now += ms; }, lose: () => { loseResponse = true; }, hide: (value: boolean) => { hide = value; } };
}
test('paper SKIP override uses sandbox market orders, correct allocation, actual fill evidence and daily deduplication', async () => {
  const h = fixture();
  try {
    let runtime = h.make(); await runtime.start(); assert.equal(h.mutations.length, 2);
    assert.ok(h.mutations.every(m => m.form.get('type') === 'market' && !m.form.has('preview') && m.form.get('quantity[0]') === '4'));
    assert.ok((await runtime.status()).orders.every(o => o.originalAction === 'SKIP' && !o.evidence));
    h.orders.forEach(o => { o.status = 'filled'; (o.leg as Record<string, unknown>[]).forEach(l => { l.exec_quantity = 4; l.avg_fill_price = l.side === 'sell_to_open' ? 2 : 1; }); });
    runtime = h.make(); h.advance(); await runtime.tick(); await runtime.tick();
    assert.equal(h.mutations.length, 2); assert.ok((await runtime.status()).orders.every(o => o.evidence?.filled === 4 && o.evidence.fillPrice === 2));
    h.advance(86400000); h.feed.data.forEach(r => { r.alert!.sourceTradeId += '-next'; r.alert!.eventId += '-next'; r.alert!.alertDate = '2026-12-02'; r.alert!.expirationDate = '2026-12-03'; r.alert!.expiresAt = '2026-12-03T21:00:00Z'; });
    await runtime.tick(); assert.equal(h.mutations.length, 4);
    await runtime.pause(); h.advance(); await runtime.tick(); assert.equal(h.mutations.length, 4);
  } finally { h.store.close(); }
});
test('lost sandbox acknowledgement is reconciled without another POST; unfilled orders cancel at deadline', async () => {
  const h = fixture();
  try {
    h.lose(); h.hide(true); let runtime = h.make(); await runtime.start(); assert.equal(h.mutations.length, 2);
    h.advance(); await runtime.tick(); runtime = h.make(); h.advance(); await runtime.tick(); assert.equal(h.mutations.length, 2);
    h.hide(false); h.advance(15 * 60000); await runtime.tick();
    assert.equal(h.mutations.filter(m => m.method === 'POST').length, 2); assert.equal(h.mutations.filter(m => m.method === 'DELETE').length, 2);
    h.advance(); await runtime.tick(); assert.ok((await runtime.status()).orders.every(o => o.state === 'CANCELED'));
  } finally { h.store.close(); }
});
test('paper rejects production accounts and stale/settled alerts; pausing prevents new orders', async () => {
  for (const change of ['stale', 'settled', 'past-window']) {
    const h = fixture();
    try {
      if (change === 'stale') h.feed.data.forEach(r => { r.alert!.alertDate = '2026-11-30'; });
      if (change === 'settled') h.feed.data.forEach(r => { r.alert!.status = 'settled'; });
      if (change === 'past-window') h.advance(16 * 60000);
      const runtime = h.make(); await runtime.start(); assert.equal(h.mutations.length, 0);
      await runtime.pause(); h.feed.data.forEach(r => { r.alert!.alertDate = '2026-12-01'; r.alert!.status = 'open'; });
      h.advance(); await runtime.tick(); assert.equal(h.mutations.length, 0);
      assert.throws(() => new PaperRuntime(h.store, { ...env, SANDBOX_ACCOUNT: 'PRODUCTION' }), /SANDBOX_ACCOUNT_REQUIRED/);
    } finally { h.store.close(); }
  }
});
test('starting before the window arms a durable wakeup at cash close without submitting early', async () => {
  const h = fixture(); let alarm: number | undefined;
  const atomic = h.store.atomic.bind(h.store);
  h.store.atomic = fn => atomic(tx => fn({ ...tx, setAlarm: async at => { alarm = at; }, deleteAlarm: async () => { alarm = undefined; } }));
  try {
    h.advance(-10 * 60000); await h.make().start();
    assert.equal(h.mutations.length, 0); assert.equal(alarm, Date.parse('2026-12-01T21:00:00Z'));
    h.advance(10 * 60000); await h.make().tick(); assert.equal(h.mutations.length, 2);
    assert.ok(alarm! > Date.parse('2026-12-01T21:01:00Z'));
  } finally { h.store.close(); }
});
