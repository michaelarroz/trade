import assert from 'node:assert/strict';
import { type Config, type Snapshot, type Index } from '../src/model.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { createEngine } from '../src/runtime/engine.js';
import { type Fetcher, ALERT_PATH, DESCRIPTION_PATH } from '../src/providers/alert-api.js';
import { snapshot, simulationConfig, start } from './helpers.js';

import { calendarCsvFixture } from './calendar-fixture.js';
import { CBOE_HOLIDAYS_URL } from '../src/brokers/session-calendar.js';

const ALERT_URL = 'https://alerts.example.com' + ALERT_PATH;
const DESCRIPTION_URL = 'https://alerts.example.com' + DESCRIPTION_PATH;

export async function liveHarness(broker: Config['broker'] = 'tradier', index: Index = 'SPX') {
  const store = new LocalStore(':memory:'); let now = start;
  const config: Config = { ...simulationConfig(), mode: 'LIVE', environment: 'production', paused: true,
    accountId: 'TEST1234', broker, strategySettings: { ...simulationConfig().strategySettings, quantities: { SPX: index === 'SPX' ? 8 : 0, RUT: index === 'RUT' ? 8 : 0 },
      timing: { openMinutesAfterClose: 0, entryMinutesAfterClose: 10, cancelMinutesAfterClose: 12 },
      pricing: broker === 'tradier' ? { kind: 'MARKET' } : { kind: 'LADDER', start: 1.95, decrement: 0.05, intervalSeconds: 5, floors: { SPX: 1.4, RUT: 1.35 } } } };
  let current: Snapshot = { ...snapshot(now), data: [] };
  type Raw = Record<string, unknown>;
  const orders = new Map<string, Raw>(); const calls: { method: string; path: string; body?: Raw }[] = [];
  let nextId = 100; let loseSubmit = false, loseReplace = false, hideOrders = false, quoteOffset = 0, buyingPower = 100000;
  let rejectSubmit = false, rejectReplace = false;
  const rejected = () => Response.json(broker === 'tradier' ? { errors: { error: 'InitialMargin' } }
    : { error: { code: 'preflight_check_failure', message: 'Synthetic rejection', errors: [{ code: 'margin_check_failed', message: 'Synthetic insufficient funds' }] } },
    { status: broker === 'tradier' ? 200 : 422 });
  const listed = (root: Index) => root === 'SPX' ? ['SPXW261202P06000000', 'SPXW261202P06005000', 'SPXW261202C06100000', 'SPXW261202C06105000'] :
    ['RUTW261202P02000000', 'RUTW261202P02005000', 'RUTW261202C02100000', 'RUTW261202C02105000'];
  const symbols = listed(index);
  const tastySymbols = symbols.map(s => s.replace(`${index}W`, `${index}W  `));
  const strikes = index === 'SPX' ? [6000, 6005, 6100, 6105] : [2000, 2005, 2100, 2105];
  const calendar = [1, 2, 3].map(day => ({ date: `2026-12-0${day}`, close: `2026-12-0${day}T21:00:00Z` }));
  const http: Fetcher = async (input, init) => {
    const url = new URL(String(input)), path = url.pathname, method = init?.method ?? 'GET';
    assert.ok(['alerts.example.com', 'api.tradier.com', 'api.tastyworks.com', 'www.cboe.com'].includes(url.hostname));
    assert.equal(init?.redirect, 'manual');
    if (String(input) === CBOE_HOLIDAYS_URL) { assert.equal(new Headers(init?.headers).has('authorization'), false); return new Response(calendarCsvFixture); }
    if (String(input) === DESCRIPTION_URL) return Response.json({ version: 1, readOnly: true, pollingIntervalSeconds: 30,
      alerts: '/api/bot/alerts', webhook: { registration: '/api/bot/webhook', verification: '/api/bot/webhook/verify', test: '/api/bot/webhook/test' } });
    if (String(input) === ALERT_URL) return Response.json({ ...current, generatedAt: new Date(now).toISOString() });
    let body: Raw | undefined;
    if (init?.body) body = broker === 'tradier' ? Object.fromEntries(new URLSearchParams(String(init.body))) : JSON.parse(String(init.body)) as Raw;
    calls.push({ method, path, body });
    if (path === '/oauth/token') return Response.json({ access_token: 'fixture-access-only', expires_in: 900 });
    if (path.endsWith('/user/profile')) return Response.json({ profile: { account: { account_number: 'TEST1234' } } });
    if (path === '/customers/me/accounts') return Response.json({ data: { items: [{ account: { 'account-number': 'TEST1234', 'is-closed': false }, 'authority-level': 'owner' }] } });
    if (path.endsWith('/markets/calendar')) return Response.json({ calendar: { days: { day: url.searchParams.get('month') === '12' ? calendar.map(s => ({ date: s.date, status: 'open', open: { start: '09:30', end: '16:00' } })) : [] } } });
    if (path === '/market-time/sessions') return Response.json({ data: { items: calendar.map(s => ({ 'close-at': s.close, 'instrument-collection': 'Equity' })) } });
    if (path.endsWith('/markets/options/chains')) {
      const root = url.searchParams.get('symbol'); assert.ok(root === 'SPX' || root === 'RUT');
      return Response.json({ options: { option: listed(root).map((symbol, n) => ({ symbol, root_symbol: `${root}W`,
      expiration_date: '2026-12-02', strike: Number(symbol.slice(-8)) / 1000, option_type: n < 2 ? 'put' : 'call', contract_size: 100,
      bid: 1, ask: 2, bid_date: now - quoteOffset, ask_date: now - quoteOffset })) } }); }
    if (path === `/option-chains/${index}/nested`) return Response.json({ data: { items: [{ 'root-symbol': `${index}W`, expirations: [{ 'expiration-date': '2026-12-02', 'settlement-type': 'PM',
      strikes: strikes.map((strike, n) => ({ 'strike-price': String(strike), [n < 2 ? 'put' : 'call']: tastySymbols[n] })) }] }] } });
    if (path === '/market-data/by-type') return Response.json({ data: { items: tastySymbols.map(symbol => ({ symbol, bid: '1.0', ask: '2.0', 'updated-at': new Date(now - quoteOffset).toISOString(), 'is-trading-halted': false })) } });
    if (path.startsWith('/instruments/equity-options/')) {
      const symbol = decodeURIComponent(path.split('/').at(-1)!); const n = tastySymbols.indexOf(symbol);
      assert.ok(n >= 0); return Response.json({ data: { symbol, active: true, 'is-closing-only': false, 'settlement-type': 'PM',
        'root-symbol': `${index}W`, 'expiration-date': '2026-12-02', 'strike-price': String(strikes[n]), 'option-type': n < 2 ? 'P' : 'C',
        'shares-per-contract': 100, 'stops-trading-at': '2026-12-02T21:00:00Z' } });
    }
    if (path.endsWith('/trading-status')) return Response.json({ data: { 'account-number': 'TEST1234', 'is-closed': false,
      'is-frozen': false, 'is-closing-only': false, 'is-risk-reducing-only': false, 'is-in-margin-call': false } });
    if (path.endsWith('/balances')) return Response.json(broker === 'tradier' ? { balances: { account_number: 'TEST1234', account_type: 'margin', margin: { option_buying_power: buyingPower } } } : { data: { 'account-number': 'TEST1234', 'derivative-buying-power': String(buyingPower) } });
    if (path.endsWith('/positions')) return Response.json(broker === 'tradier' ? { positions: 'null' } : { data: { items: [] } });
    const preview = path.endsWith('/dry-run') || body?.preview === 'true';
    if (preview) {
      const quantity = broker === 'tradier' ? Number(body!['quantity[0]']) : Number((body!.legs as Raw[])[0]!.quantity);
      return Response.json(broker === 'tradier' ? { order: { result: true, commission: 0, fees: 4 * quantity, margin_change: 500 * quantity } } :
        { data: { 'buying-power-effect': { 'change-in-buying-power': String(350 * quantity), 'change-in-buying-power-effect': 'Debit' },
          'fee-calculation': { 'total-fees': String(4 * quantity), 'total-fees-effect': 'Debit' }, errors: [], warnings: [] } });
    }
    if (path.endsWith('/orders') && method === 'GET') return Response.json(broker === 'tradier' ? { orders: orders.size === 0 ? 'null' : { order: hideOrders ? [] : [...orders.values()] } } :
      { data: { items: hideOrders ? [] : [...orders.values()] }, pagination: { 'page-offset': 0, 'total-pages': 1 } });
    if (path.endsWith('/orders') && method === 'POST') {
      if (rejectSubmit) return rejected();
      const id = String(++nextId);
      const row: Raw = broker === 'tradier' ? { id, status: 'open', tag: body!.tag, leg: listed(body!.symbol as Index).map((symbol, n) => ({
        option_symbol: symbol, side: body![`side[${n}]`], quantity: Number(body![`quantity[${n}]`]), exec_quantity: 0, avg_fill_price: 0 })) } :
        { id, status: 'Live', price: body!.price, 'external-identifier': body!['external-identifier'], legs: (body!.legs as Raw[]).map(l => ({ ...l, 'remaining-quantity': l.quantity, fills: [] })) };
      orders.set(id, row); if (loseSubmit) throw new Error('mock lost submission response');
      return Response.json(broker === 'tradier' ? { order: { id, status: 'ok' } } : { data: { order: row } });
    }
    const id = path.split('/').at(-1)!; const order = orders.get(id);
    assert.ok(order, `Unmocked ${method} ${path}`);
    if (method === 'GET') return Response.json(broker === 'tradier' ? { order } : { data: order });
    if (method === 'DELETE') { order.status = broker === 'tradier' ? 'canceled' : 'Cancelled'; return Response.json({}); }
    if (method === 'PUT') {
      if (rejectReplace) return rejected();
      assert.equal(broker, 'tastytrade'); assert.equal(body!['external-identifier'], order['external-identifier']);
      assert.equal((body!.legs as Raw[])[0]!.quantity, (order.legs as Raw[])[0]!.quantity);
      const next = String(++nextId); order.status = 'Cancelled';
      const replacement = { ...structuredClone(order), id: next, status: 'Live', price: body!.price, 'replaces-order-id': id };
      orders.set(next, replacement); if (loseReplace) throw new Error('mock lost replacement response');
      return Response.json({ data: replacement });
    }
    throw new Error(`Unmocked ${method} ${path}`);
  };
  const secrets = { CONTROL_TOKEN: 'fixture-private-control-token-long-enough', TRADE_ALERT_API_KEY: 'fixture-provider', TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com', WEBHOOK_ID: 'fixture-webhook',
    WEBHOOK_SIGNING_SECRET: 'whsec_fixture_only', TRADIER_ACCESS_TOKEN: 'fixture-tradier', TASTYTRADE_CLIENT_SECRET: 'fixture-client', TASTYTRADE_REFRESH_TOKEN: 'fixture-refresh' };
  const engine = await createEngine(store, secrets, http, () => now);
  await engine.configure(config, 1); await engine.baseline(); now += 30000; current = snapshot(now);
  await engine.receive({ id: 'fixture-signed-test', type: 'webhook.test', webhookId: 'fixture-webhook' }, 'test-hash');
  const activate = async () => { const proposal = await engine.prepareLive(); await engine.activateLive(proposal.proposalId, 'ENABLE LIVE TRADING'); now += 30000; };
  const notify = async () => { await engine.receive({ id: `fixture-notify-${now}`, type: 'trade_alert.updated', webhookId: 'fixture-webhook', symbol: 'SPX',
    eventId: 'fixture-SPX-event', occurredAt: new Date(now).toISOString(), apiPath: '/api/bot/alerts' }, `hash-${now}`); await engine.runDue(30); };
  const advance = (ms = 30000) => { now += ms; };
  return { store, engine, config, http, secrets, orders, calls, activate, notify, advance, now: () => now,
    setLoseSubmit: () => { loseSubmit = true; }, setLoseReplace: () => { loseReplace = true; }, setHideOrders: (v: boolean) => { hideOrders = v; },
    setSnapshot: (v: Snapshot) => { current = v; }, setQuoteOffset: (v: number) => { quoteOffset = v; }, setBuyingPower: (v: number) => { buyingPower = v; },
    setRejectSubmit: (v: boolean) => { rejectSubmit = v; }, setRejectReplace: (v: boolean) => { rejectReplace = v; } };
}
