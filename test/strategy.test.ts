import test from 'node:test';
import assert from 'node:assert/strict';
import { pair, construct, easternDate } from '../src/strategies/overnight.js';
import { configSchema, snapshotSchema, defaultConfig, type Calendar } from '../src/model.js';
import { SimulationBroker } from '../src/brokers/simulation.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { snapshot, simulationConfig, calendar, start, alert } from './helpers.js';

test('documented base Levels 3/4 are compatible and action alone determines eligibility', () => {
  const s = snapshot(); s.data[0]!.alert!.level = 'Level 3'; s.data[1]!.alert!.level = 'Level 4';
  const c = simulationConfig(); c.strategySettings.supportedLevels = [...defaultConfig.strategySettings.supportedLevels];
  assert.deepEqual(pair(s, c, calendar, start).quantities, { SPX: 4, RUT: 4 });
  s.data[1]!.alert!.action = 'SKIP'; s.data[1]!.alert!.appAction = 'TRADE';
  assert.deepEqual(pair(s, c, calendar, start).quantities, { SPX: 8, RUT: 0 });
});

for (const [spx, rut, actionSPX, actionRUT, expected] of [
  [8, 8, 'TRADE', 'TRADE', [4, 4]], [5, 3, 'TRADE', 'TRADE', [2, 1]],
  [1, 1, 'TRADE', 'TRADE', [0, 0]], [8, 0, 'TRADE', 'TRADE', [8, 0]],
  [8, 8, 'TRADE', 'SKIP', [8, 0]], [8, 8, 'SKIP', 'TRADE', [0, 8]],
  [8, 8, 'SKIP', 'SKIP', [0, 0]],
] as const) test(`allocation ${spx}/${rut} ${actionSPX}/${actionRUT}`, () => {
  const s = snapshot(); s.data[0]!.alert!.action = actionSPX; s.data[1]!.alert!.action = actionRUT;
  const c = simulationConfig(); c.strategySettings.quantities = { SPX: spx, RUT: rut };
  const plan = pair(s, c, calendar, start);
  assert.deepEqual([plan.quantities.SPX, plan.quantities.RUT], expected);
});
test('schema rejects fractional/negative quantities, invalid mode/environment combinations, unknown strategies and broker pricing mismatch', () => {
  for (const quantity of [-1, 0.5, NaN, Infinity]) assert.equal(configSchema.safeParse({ ...defaultConfig, strategySettings: { ...defaultConfig.strategySettings, quantities: { SPX: quantity, RUT: 0 } } }).success, false);
  for (const patch of [{ mode: 'SIMULATION', liveEnabled: true }, { environment: 'sandbox' }, { strategy: 'breach' },
    { broker: 'tastytrade', strategySettings: { ...defaultConfig.strategySettings, pricing: { kind: 'MARKET' } } }, { strategySettings: { ...defaultConfig.strategySettings, pricing: { kind: 'LIMIT', credit: 1.95 } } },
    { strategySettings: { ...defaultConfig.strategySettings, pricing: { kind: 'LADDER', start: 1.95, decrement: 0.05, intervalSeconds: 5, floors: { SPX: 1.4, RUT: 1.35 } } } }])
    assert.equal(configSchema.safeParse({ ...defaultConfig, ...patch }).success, false);
});
test('snapshot validates action, version, symbol, date, duplicate and level shapes', () => {
  const variants: unknown[] = [{ ...snapshot(), version: 2 }, { ...snapshot(), data: [snapshot().data[0], snapshot().data[0]] }];
  for (const patch of [{ action: 'trade' }, { action: null }, { alertDate: '2026-02-30' }, { level: 'Level 2B' }])
    variants.push({ ...snapshot(), data: [{ symbol: 'SPX', alert: { ...alert('SPX'), ...patch } }] });
  variants.forEach(s => assert.equal(snapshotSchema.safeParse(s).success, false));
});
test('missing, stale and different-expiration counterparts never count as SKIP even with quantity zero', () => {
  for (const patch of [null, { ...alert('RUT'), alertDate: '2026-11-30' }, { ...alert('RUT'), expirationDate: '2026-12-03' }]) {
    const s = snapshot(); s.data[1]!.alert = patch;
    const c = simulationConfig(); c.strategySettings.quantities.RUT = 0;
    assert.throws(() => pair(s, c, calendar, start), /PAIR_UNRESOLVED/);
  }
});
test('settled, expired, unknown level and inverted strikes block the whole pair', () => {
  for (const patch of [{ status: 'settled' }, { expiresAt: '2026-12-01T20:00:00Z' }, { level: 'Level 99' },
    { strikes: { putBuy: 6005, putSell: 6000, callSell: 6100, callBuy: 6105 } }]) {
    const s = snapshot(); Object.assign(s.data[1]!.alert!, patch);
    assert.throws(() => pair(s, simulationConfig(), calendar, start));
  }
});
test('DST, holiday gap, early close, Friday/Monday and expiration-day checks use calendar sessions', () => {
  for (const session of calendar.sessions) {
    const s = snapshot(); for (const r of s.data) Object.assign(r.alert!, { alertDate: session.date, expirationDate: session.next,
      expiresAt: `${session.next}T21:00:00Z` });
    assert.doesNotThrow(() => pair(s, simulationConfig(), calendar, Date.parse(session.close) + 60000));
    assert.throws(() => pair(s, simulationConfig(), calendar, Date.parse(session.close) + 21 * 60000), /ENTRY_DEADLINE/);
    assert.throws(() => pair(s, simulationConfig(), calendar, Date.parse(`${session.next}T15:00:00Z`)), /NOT_CURRENT/);
  }
  assert.equal(easternDate(Date.parse('2026-12-02T01:00:00Z')), '2026-12-01');
  assert.throws(() => pair(snapshot(), simulationConfig(), { simulationOnly: true, sessions: [] } as Calendar, start));
});
test('four exact PM contracts, valid quote evidence and permissions are required', async () => {
  const store = new LocalStore(':memory:'); const b = new SimulationBroker(store); const c = simulationConfig();
  const evidence = await b.preflight(alert('SPX'), c, start);
  const built = construct(alert('SPX'), 4, c, evidence, start, 'fixture');
  assert.equal(built.order.legs.length, 4); assert.equal(built.order.credit, null);
  assert.deepEqual(built.order.legs.map(l => l.quantity), [4, 4, 4, 4]);
  for (const changes of [{ settlement: 'AM' }, { bid: -1 }, { ask: 0 }, { quotedAt: start + 1000 }, { quotedAt: NaN }, { quotedAt: 0 },
    { realtime: false }, { root: 'SPX' }, { expiration: '2026-12-03' }, { tradableUntil: start - 1 }]) {
    const e = structuredClone(evidence); Object.assign(e.contracts[0]!, changes);
    assert.throws(() => construct(alert('SPX'), 4, c, e, start, 'fixture'));
  }
  for (const patch of [{ permissions: false }, { existingExposure: true }, { buyingPower: NaN }, { feesPerCondor: -1 }])
    assert.throws(() => construct(alert('SPX'), 4, c, { ...evidence, ...patch }, start, 'fixture'));
  store.close();
});
test('tasty ladder reserves risk at the floor and rejects invalid ticks', async () => {
  const store = new LocalStore(':memory:'); const b = new SimulationBroker(store); const c = simulationConfig();
  c.broker = 'tastytrade'; c.strategySettings.pricing = { kind: 'LADDER', start: 1.95, decrement: 0.05, intervalSeconds: 5, floors: { SPX: 1.4, RUT: 1.35 } };
  const evidence = await b.preflight(alert('SPX'), c, start);
  assert.equal(construct(alert('SPX'), 4, c, evidence, start, 'fixture').loss, 1456);
  c.strategySettings.pricing.decrement = 0.03;
  assert.throws(() => construct(alert('SPX'), 4, c, evidence, start, 'fixture'), /TICK/);
  store.close();
});
