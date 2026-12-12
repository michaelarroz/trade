import test from 'node:test';
import assert from 'node:assert/strict';
import { configSchema, defaultConfig } from '../src/model.js';
import { assertCompatibleLedger } from '../src/runtime/compatibility.js';
import { construct } from '../src/strategies/overnight.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { SimulationBroker } from '../src/brokers/simulation.js';
import { simulationConfig, alert, start } from './helpers.js';

test('settings omit extra controls and preserve legacy null drafts without changing serialized configuration', () => {
  assert.equal('risk' in defaultConfig.strategySettings, false);
  const config = simulationConfig();
  assert.deepEqual(configSchema.parse(config), config);
  const legacy = { ...config, strategySettings: { ...config.strategySettings, risk: null } };
  assert.deepEqual(configSchema.parse(legacy), legacy);
  assert.doesNotThrow(() => assertCompatibleLedger(new Map<string, unknown>([
    ['storageSchema', 2], ['config', legacy], ['intent:saved', { config: legacy }],
  ])));
});

test('previously approved non-null limits block upgrade rather than silently disappearing from config or intents', () => {
  const config = simulationConfig();
  const legacy = { ...config, strategySettings: { ...config.strategySettings, risk: {
    maxQuoteAgeSeconds: 15, maxContracts: 20, maxDefinedLoss: 10000, maxFees: 100, buyingPowerReserve: 1000,
  } } };
  assert.equal(configSchema.safeParse(legacy).success, false);
  for (const entries of [new Map<string, unknown>([['config', legacy]]),
    new Map<string, unknown>([['config', config], ['intent:saved', { config: legacy }]])]) {
    const before = structuredClone(entries);
    assert.throws(() => assertCompatibleLedger(entries), /LEGACY_LEDGER_REQUIRES_REVIEW/);
    assert.deepEqual(entries, before);
  }
});

test('construction has no extra contract, loss, fee or elapsed quote-age cap', async () => {
  const store = new LocalStore(':memory:');
  try {
    const config = simulationConfig(); config.strategySettings.quantities = { SPX: 40, RUT: 0 };
    const evidence = await new SimulationBroker(store).preflight(alert('SPX'), config, start);
    evidence.feesPerCondor = 10;
    evidence.contracts.forEach(c => { c.quotedAt = start - 60000; });
    const built = construct(alert('SPX'), 40, config, evidence, start, 'synthetic-no-extra-controls');
    assert.equal(built.order.quantity, 40);
    assert.equal(built.fees, 400);
    assert.equal(built.loss, 20400);
    assert.equal(built.order.credit, null);
  } finally { store.close(); }
});
