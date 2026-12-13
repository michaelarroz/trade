import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../src/runtime/engine.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { defaultConfig } from '../src/model.js';
import { snapshot, start, notification, simulationConfig } from './helpers.js';

test('new member runtime starts in LIVE production mode and signed notifications cannot activate it', async () => {
  const store = new LocalStore(':memory:'); let calls = 0;
  const engine = await createEngine(store, {
    CONTROL_TOKEN: 'synthetic-control-only-32-characters',
    TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com', TRADE_ALERT_API_KEY: 'synthetic-key-only',
  }, async (url, init) => {
    calls++;
    assert.equal(String(url), 'https://alerts.example.com/api/bot/alerts');
    assert.equal(init?.method ?? 'GET', 'GET');
    return Response.json(snapshot(start));
  }, () => start);
  try {
    assert.equal(calls, 0);
    assert.deepEqual(await engine.config(), defaultConfig);
    assert.equal(defaultConfig.mode, 'LIVE'); assert.equal(defaultConfig.environment, 'production');
    assert.equal(defaultConfig.paused, true); assert.equal(defaultConfig.liveEnabled, false);
    assert.equal(defaultConfig.accountId, null);
    await engine.receive({id: 'signed-test-fixture', type: 'webhook.test', webhookId: 'fixture'}, 'synthetic-test-hash');
    await engine.receive(notification(), 'synthetic-notification-hash');
    await engine.runDue();
    assert.equal(calls, 1); // Alert baseline only; no broker transport.
    const state = await engine.snapshot();
    assert.equal(state.intents.length, 0); assert.equal(state.config.liveEnabled, false);
    await assert.rejects(engine.pause(false), /LIVE_ACTIVATION_REQUIRED/);
    await assert.rejects(engine.prepareLive(), /COMPLETE_PAUSED_LIVE_CONFIGURATION_REQUIRED/);
    assert.equal(calls, 1);
  } finally { store.close(); }
});

test('upgrades preserve an existing simulation configuration instead of silently converting it', async () => {
  const store = new LocalStore(':memory:');
  try {
    const config = {...simulationConfig(), paused: true};
    await store.atomic(tx => tx.put('config', config));
    const engine = await createEngine(store, {}, async () => { throw new Error('NO_NETWORK_EXPECTED'); });
    assert.deepEqual(await engine.config(), config);
  } finally { store.close(); }
});
