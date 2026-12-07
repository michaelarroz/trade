import { type Alert, type Calendar, type Config, type Index, type Snapshot, defaultConfig } from '../src/model.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { Coordinator } from '../src/coordinator.js';
import { AlertApiProvider, type Fetcher } from '../src/providers/alert-api.js';
import { SimulationBroker } from '../src/brokers/simulation.js';
import calendarData from '../fixtures/calendar.json';

export const start = Date.parse('2026-12-01T21:01:00Z');
export const calendar = calendarData as Calendar;
export function alert(symbol: Index, action: Alert['action'] = 'TRADE'): Alert {
  return { eventId: `fixture-${symbol}-event`, sourceTradeId: `fixture-${symbol}-source`, symbol,
    alertDate: '2026-12-01', expirationDate: '2026-12-02', level: 'Level 2', status: 'open', action,
    strikes: symbol === 'SPX' ? { putBuy: 6000, putSell: 6005, callSell: 6100, callBuy: 6105 }
      : { putBuy: 2000, putSell: 2005, callSell: 2100, callBuy: 2105 }, reason: 'APP_TRADE', expiresAt: '2026-12-02T21:00:00Z' };
}
export function snapshot(now = start): Snapshot {
  return { version: 1, generatedAt: new Date(now).toISOString(), pollingIntervalSeconds: 30,
    data: [{ symbol: 'SPX', alert: alert('SPX') }, { symbol: 'RUT', alert: alert('RUT') }] };
}
export function simulationConfig(): Config {
  return { ...structuredClone(defaultConfig), paused: false, accountId: 'SIMULATION', strategySettings: { ...defaultConfig.strategySettings, quantities: { SPX: 8, RUT: 8 },
    pricing: { kind: 'MARKET' }, timing: { openMinutesAfterClose: 0, entryMinutesAfterClose: 20, cancelMinutesAfterClose: 25 },
    risk: { maxQuoteAgeSeconds: 15, maxContracts: 20, maxDefinedLoss: 10000, maxFees: 100, buyingPowerReserve: 1000 } } };
}
export async function signed(body: unknown, now = start, secret = 'whsec_simulation_fixture_only') {
  const raw = JSON.stringify(body), timestamp = String(Math.floor(now / 1000));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${raw}`));
  return new Request('https://simulation.invalid/webhooks/trade-alerts', { method: 'POST', body: raw,
    headers: { 'x-trade-alert-id': (body as { id: string }).id, 'x-trade-alert-timestamp': timestamp,
      'x-trade-alert-signature': 'v1=' + [...new Uint8Array(signature)].map(v => v.toString(16).padStart(2, '0')).join('') } });
}
export function notification(id = 'fixture-notification', now = start) {
  return { id, webhookId: 'simulation-webhook', type: 'trade_alert.updated' as const, symbol: 'SPX' as const,
    eventId: 'fixture-SPX-event', occurredAt: new Date(now).toISOString(), apiPath: '/api/bot/alerts' as const };
}
export const secrets = { controlToken: 'simulation-control-fixture-not-a-real-secret', webhookSecret: 'whsec_simulation_fixture_only', webhookId: 'simulation-webhook' };
export async function harness(path = ':memory:', autoFill = false) {
  const store = new LocalStore(path);
  let now = start;
  let current: Snapshot = { ...snapshot(now), data: [] };
  let status = 200, calls = 0;
  const http: Fetcher = async (_url, init) => {
    calls++; if (init?.headers && new Headers(init.headers).get('Authorization') !== 'Bearer simulation-provider-fixture') throw new Error('missing auth');
    return Response.json({ ...current, generatedAt: new Date(now).toISOString() }, { status });
  };
  const provider = new AlertApiProvider(store, 'simulation-provider-fixture', 'https://alerts.example.com', http);
  const broker = new SimulationBroker(store, autoFill);
  const engine = new Coordinator(store, provider, broker, calendar, () => now);
  await engine.configure({ ...simulationConfig(), paused: true }, 1);
  await engine.baseline(); now += 30000; current = snapshot(now);
  await engine.receive({ id: 'test', type: 'webhook.test', webhookId: 'simulation-webhook' }, 'fixture-test');
  await engine.pause(false);
  return { store, provider, broker, engine, http, now: () => now, advance: (ms = 30000) => { now += ms; },
    setSnapshot: (s: Snapshot) => { current = s; }, setStatus: (s: number) => { status = s; }, calls: () => calls };
}
