import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('paper Worker uses isolated persisted SQLite, authenticated commands and no production activation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'paper-do-'));
  const token = 'synthetic-paper-control-token-000000000';
  const options = { modules: true, scriptPath: 'dist/paper-worker.mjs', compatibilityDate: '2026-07-01', durableObjectsPersist: dir,
    durableObjects: { PAPER: { className: 'PaperCoordinatorObject', useSQLite: true } },
    bindings: { SANDBOX_ACCOUNT: 'VATEST8492', SANDBOX_ACCESS_TOKEN: 'synthetic-sandbox', PAPER_CONTROL_TOKEN: token,
      TRADE_ALERT_API_KEY: 'synthetic-feed', TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com', PAPER_SPX_QUANTITY: '8', PAPER_RUT_QUANTITY: '8' } };
  let mf = new Miniflare(options);
  const command = (command: string, auth = token) => mf.dispatchFetch('https://paper.invalid/control', {
    method: 'POST', headers: { Authorization: `Bearer ${auth}` }, body: JSON.stringify({ command }) });
  try {
    assert.equal((await command('start', 'wrong')).status, 400);
    assert.equal((await command('activate-live')).status, 400);
    const status = await (await command('tick')).json() as { enabled: boolean; paperTrading: boolean; lastTick: number; orders: unknown[] };
    assert.equal(status.enabled, false); assert.equal(status.paperTrading, true); assert.equal(status.orders.length, 0); assert.ok(status.lastTick > 0);
    await mf.dispose(); mf = new Miniflare(options);
    const restored = await (await command('status')).json() as typeof status;
    assert.equal(restored.lastTick, status.lastTick); assert.equal(restored.enabled, false);
  } finally { await mf.dispose(); await rm(dir, { recursive: true, force: true }); }
});
