import test from 'node:test';
import assert from 'node:assert/strict';
import { AlertApiProvider, providerOrigin } from '../src/providers/alert-api.js';
import { createEngine } from '../src/runtime/engine.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { defaultConfig } from '../src/model.js';
import { key } from '../src/storage.js';
import { backup, restore } from '../src/runtime/archive.js';
import { liveHarness } from './live-helpers.js';
import { snapshot, start } from './helpers.js';

test('provider requires an approved HTTPS DNS origin and never sends a key to invalid destinations', async () => {
  for (const origin of ['', 'http://alerts.example.com', 'https://user:pass@alerts.example.com',
    'https://alerts.example.com/path', 'https://alerts.example.com?key=value', 'https://alerts.example.com/#fragment',
    'https://alerts.example.com:8443', 'https://localhost', 'https://host.internal', 'https://127.0.0.1', 'https://[::1]']) {
    const store = new LocalStore(':memory:'); let calls = 0;
    try {
      const provider = new AlertApiProvider(store, 'fixture-only', origin, async () => { calls++; return Response.json(snapshot()); });
      await assert.rejects(provider.fetchSnapshot(start), /PROVIDER_ORIGIN/);
      assert.equal(calls, 0);
    } finally { store.close(); }
  }
  assert.equal(providerOrigin('https://alerts.example.com/'), 'https://alerts.example.com');
});

test('API reads use the configured origin, fixed contract path and no redirect following', async () => {
  for (const origin of ['https://feed-a.example.com', 'https://feed-b.example.com']) {
    const store = new LocalStore(':memory:');
    try {
      const provider = new AlertApiProvider(store, 'fixture-only', origin, async (url, init) => {
        assert.equal(url, origin + '/api/bot/alerts');
        assert.equal(init?.redirect, 'manual');
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-only');
        return Response.json(snapshot(start));
      });
      assert.equal((await provider.fetchSnapshot(start)).version, 1);
    } finally { store.close(); }
  }
});

test('changing provider origin revokes live approval without deleting existing trade guards', async () => {
  const h = await liveHarness();
  try {
    await h.activate(); await h.notify();
    const before = await h.store.atomic(tx => tx.list({ prefix: 'guard:' }));
    assert.ok(before.size > 0);
    const restarted = await createEngine(h.store, { ...h.secrets, TRADE_ALERT_API_ORIGIN: 'https://another.example.com' }, h.http, h.now);
    assert.equal((await restarted.config()).liveEnabled, false);
    assert.equal((await restarted.config()).paused, true);
    assert.equal(await h.store.atomic(tx => tx.get('baseline')), undefined);
    assert.deepEqual(await h.store.atomic(tx => tx.list({ prefix: 'guard:' })), before);
  } finally { h.store.close(); }
});

test('legacy configurations and guards reject startup and restore without rewriting the ledger', async () => {
  const token = 'fixture-control-token-not-a-real-secret';
  for (const entries of [
    new Map<string, unknown>([['config', { ...defaultConfig, schemaVersion: 1, strategy: 'legacy-policy' }]]),
    new Map<string, unknown>([['config', defaultConfig], [key('guard', 'legacy-provider:legacy-policy', 'SPX', '2026-12-02'), 'BASELINE']]),
    new Map<string, unknown>([['config', defaultConfig], ['storageSchema', 1]]),
  ]) {
    const store = new LocalStore(':memory:'), target = new LocalStore(':memory:');
    try {
      await store.atomic(async tx => { for (const [name, value] of entries) await tx.put(name, value); });
      await assert.rejects(createEngine(store, { CONTROL_TOKEN: token }), /LEGACY_LEDGER_REQUIRES_REVIEW/);
      assert.deepEqual(await store.atomic(tx => tx.list({ prefix: '' })), entries);
      const archive = await backup(store, token);
      await assert.rejects(restore(target, token, archive), /LEGACY_LEDGER_REQUIRES_REVIEW/);
      assert.equal((await target.atomic(tx => tx.list({ prefix: '' }))).size, 0);
    } finally { store.close(); target.close(); }
  }
});
