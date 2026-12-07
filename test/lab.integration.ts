import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exampleLabConfig, type LabSnapshot } from '../src/lab/model.js';

test('isolated simulation Worker persists concurrent strategies, shared reservations and replay guards in SQLite', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uta-lab-do-'));
  const key = 'simulation-access-integration-fixture';
  const options = { modules: true, scriptPath: 'dist/lab-worker.mjs', compatibilityDate: '2026-07-01',
    durableObjects: { LAB: { className: 'SimulationLabObject', useSQLite: true } }, durableObjectsPersist: dir, bindings: { LAB_ACCESS_KEY: key } };
  let mf = new Miniflare(options);
  const command = (data: unknown) => mf.dispatchFetch('https://simulation.invalid/api/lab/command', {
    method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: JSON.stringify(data),
  });
  try {
    const c = exampleLabConfig(); c.paused = false; c.maxExposureUsd = 15;
    c.strategies = [c.strategies[0]!, { ...c.strategies[0]!, id: 'another' }].map(s => ({ ...s, enabled: true }));
    assert.equal((await command({ command: 'configure', expectedRevision: 1, config: c })).status, 200);
    const now = Date.now(); const event = { id: 'test', sourceTradeId: 'source', feed: 'practice', synthetic: true, occurredAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 60000).toISOString(), instrument: 'STOCK', symbol: 'DEMO', action: 'BUY', price: 10 };
    const responses = await Promise.all(Array.from({ length: 10 }, () => command({ command: 'event', event })));
    assert.ok(responses.every(r => r.status === 200));
    await mf.dispose(); mf = new Miniflare(options);
    const status = await (await command({ command: 'status' })).json() as LabSnapshot;
    assert.equal(status.config.strategies.length, 2); assert.equal(status.reservedCents, 1000); assert.equal(status.receiptCount, 1);
    assert.equal(status.receipts[0]!.decisions.filter(d => d.status === 'SIMULATED_FILL').length, 1);
    assert.equal((await (await command({ command: 'event', event })).json() as { duplicate: boolean }).duplicate, true);
    assert.equal((await mf.dispatchFetch('https://simulation.invalid/api/lab/state')).status, 401);
  } finally { await mf.dispose(); await rm(dir, { recursive: true, force: true }); }
});
