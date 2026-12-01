import test from 'node:test';
import assert from 'node:assert/strict';
import { TradierConnection, TastytradeConnection, tradierForm, tastyBody } from '../src/brokers/connections.js';
import type { OrderArgs } from '../src/model.js';

const order: OrderArgs = { index: 'SPX', expiration: '2026-12-02', quantity: 4, accountId: 'TEST1234', broker: 'tradier',
  environment: 'sandbox', correlation: 'fixture-correlation', credit: null,
  legs: ['put-buy', 'put-sell', 'call-sell', 'call-buy'].map((s, n) => ({ symbol: `fixture-${s}`, quantity: 4, side: n === 0 || n === 3 ? 'Buy to Open' : 'Sell to Open' })) };
test('Tradier always builds a single market Day preview; tasty uses a four-leg net-credit limit', () => {
  const form = tradierForm(order); assert.equal(form.get('type'), 'market'); assert.equal(form.has('price'), false);
  assert.equal(form.get('preview'), 'true'); assert.equal(form.get('class'), 'multileg'); assert.equal(form.get('quantity[3]'), '4');
  assert.throws(() => tradierForm({ ...order, credit: 1.95 }), /MARKET_ONLY/);
  assert.throws(() => tastyBody(order), /LIMIT_REQUIRED/);
  const body = tastyBody({ ...order, broker: 'tastytrade', credit: 1.95 });
  assert.equal(body['price-effect'], 'Credit'); assert.equal(body['external-identifier'], order.correlation); assert.equal(body.legs.length, 4);
});
test('Tradier normalizes accounts, checks explicit selection and uses preview=true only', async () => {
  for (const account of [{ account_number: 'TEST1234' }, [{ account_number: 'TEST1234' }, { account_number: 'TEST9999' }]]) {
    const calls: string[] = [];
    const broker = new TradierConnection('sandbox', 'fixture', async (url, init) => {
      calls.push(String(url));
      if (String(url).endsWith('/user/profile')) return Response.json({ profile: { account } });
      if (String(url).endsWith('/balances')) return Response.json({ balances: { total_cash: 10000 } });
      assert.equal(init?.method, 'POST'); assert.equal(new URLSearchParams(String(init?.body)).get('preview'), 'true');
      return Response.json({ order: { result: true, fees: 4, margin_change: 500 } });
    });
    assert.equal((await broker.connect('TEST1234')).account, '***1234');
    await assert.rejects(broker.connect('WRONG'), /NOT_AUTHORIZED/);
    assert.equal((await broker.preview(order)).validated, true); assert.ok(calls.every(u => u.startsWith('https://sandbox.tradier.com/')));
    await assert.rejects(broker.submit(), /COMPILED_OUT/);
  }
});
test('Tradier broker errors, invalid tokens, quota exhaustion and environment mismatch fail closed', async () => {
  for (const response of [new Response(null, { status: 401 }), Response.json({ errors: { error: 'private-secret' } }),
    Response.json({}, { headers: { 'X-Ratelimit-Available': '0' } })]) {
    const b = new TradierConnection('sandbox', 'private-secret', async () => response);
    await assert.rejects(b.accounts(), e => e instanceof Error && !e.message.includes('private-secret'));
  }
  const b = new TradierConnection('production', 'fixture', async () => { throw new Error('network must not be called'); });
  await assert.rejects(b.preview(order), /IDENTITY_MISMATCH/);
});
test('tastytrade coalesces refresh, uses Bearer/User-Agent, refreshes near expiry and retries read 401 once', async () => {
  let now = 1000, refreshes = 0, denied = false;
  const b = new TastytradeConnection('sandbox', 'fixture-client', 'fixture-refresh', async (url, init) => {
    const headers = new Headers(init?.headers); assert.equal(headers.get('User-Agent'), 'universal-trade-agent/0.1.0');
    if (String(url).endsWith('/oauth/token')) { refreshes++; return Response.json({ access_token: `fixture-access-${refreshes}`, expires_in: 900 }); }
    assert.match(headers.get('Authorization')!, /^Bearer fixture-access-/);
    if (denied) { denied = false; return new Response(null, { status: 401 }); }
    if (String(url).endsWith('/balances')) return Response.json({ data: { cash: '1000' } });
    return Response.json({ data: { items: [{ account: { 'account-number': 'TEST1234', 'is-closed': false }, 'authority-level': 'owner' }] } });
  }, () => now);
  await Promise.all([b.accounts(), b.accounts(), b.accounts()]); assert.equal(refreshes, 1);
  now += 850000; await b.accounts(); assert.equal(refreshes, 2);
  denied = true; await b.accounts(); assert.equal(refreshes, 3);
  assert.equal((await b.connect('TEST1234')).connected, true);
  await assert.rejects(b.submit(), /COMPILED_OUT/); await assert.rejects(b.replace(), /COMPILED_OUT/);
});
test('tastytrade history walks all pages with Eastern-safe lower bound', async () => {
  const pages: number[] = [];
  const b = new TastytradeConnection('sandbox', 'fixture', 'fixture', async url => {
    const u = new URL(String(url));
    if (u.pathname === '/oauth/token') return Response.json({ access_token: 'fixture' });
    if (u.pathname.endsWith('/balances')) return Response.json({ data: {} });
    if (u.pathname === '/customers/me/accounts') return Response.json({ data: { items: [{ account: { 'account-number': 'TEST1234', 'is-closed': false }, 'authority-level': 'owner' }] } });
    const p = Number(u.searchParams.get('page-offset')); pages.push(p); assert.equal(u.searchParams.get('start-date'), '2026-11-29');
    return Response.json({ data: { items: [{ id: p, 'external-identifier': p === 2 ? 'target' : 'other' }] }, pagination: { 'page-offset': p, 'total-pages': 3 } });
  });
  const result = await b.history('TEST1234', Date.parse('2026-12-01T21:00:00Z'));
  assert.equal(result.length, 3); assert.deepEqual(pages, [0, 1, 2]);
});
