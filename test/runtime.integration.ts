import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signed, notification, secrets } from './helpers.js';
import { defaultConfig } from '../src/model.js';

test('real workerd SQLite DO: auth, atomic concurrent updates, receipts, alarms and restart persistence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uta-do-'));
  const options = { modules: true, scriptPath: 'dist/worker.mjs', compatibilityDate: '2026-07-01',
    durableObjects: { COORDINATOR: { className: 'CoordinatorObject', useSQLite: true } },
    durableObjectsPersist: dir, bindings: { CONTROL_TOKEN: secrets.controlToken,
      WEBHOOK_SIGNING_SECRET: secrets.webhookSecret, WEBHOOK_ID: secrets.webhookId },
  };
  let mf = new Miniflare(options);
  const command = async (body: unknown, token = secrets.controlToken) => mf.dispatchFetch('https://simulation.invalid/control', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  try {
    assert.equal((await command({ command: 'pause' }, 'bad')).status, 401);
    const changed = await Promise.all(Array.from({ length: 8 }, () => command({ command: 'configure', config: defaultConfig, expectedRevision: 1 })));
    assert.equal(changed.filter(r => r.status === 200).length, 1);
    const now = Date.now();
    const req = await signed(notification('durable-update', now), now);
    const body = await req.text(); const headers: Record<string, string> = {};
    req.headers.forEach((value, name) => { headers[name] = value; });
    const receipts = await Promise.all(Array.from({ length: 20 }, () => mf.dispatchFetch(req.url, { method: 'POST', body, headers })));
    assert.ok(receipts.every(r => r.status === 200));
    await mf.dispose(); mf = new Miniflare(options);
    const response = await command({ command: 'status' }); const status = await response.json() as { config: { revision: number }; receipts: unknown[] };
    assert.equal(status.config.revision, 2); assert.equal(status.receipts.length, 1);
    const replay = await mf.dispatchFetch(req.url, { method: 'POST', body, headers });
    assert.equal((await replay.json() as { duplicate: boolean }).duplicate, true);
    // Restart can interrupt work after its durable 120-second lease is claimed.
    // Let that lease expire naturally; do not reset it or manually invoke runDue.
    // CI startup/scheduling differs from local workerd, so allow 30 seconds of grace.
    const recoveryDeadline = Date.now() + 150000;
    let observed = false;
    while (Date.now() < recoveryDeadline) {
      const r = await command({ command: 'diagnostics' });
      const d = await r.json() as { deadLetters: number; diagnostic: { code: string } | null };
      if (d.deadLetters > 0) {
        assert.equal(d.diagnostic?.code, 'FEED_SECRET_MISSING'); observed = true; break;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    assert.ok(observed, 'persistent alarm must execute acknowledged pending work');
    const history = await (await command({ command: 'alert-history', limit: 1 })).json() as {
      notifications: number; items: { sequence: number; receipt: { status: string; reason: string } }[]; nextCursor: number; hasMore: boolean };
    assert.equal(history.notifications, 1); assert.equal(history.items.length, 1);
    assert.equal(history.items[0]!.receipt.status, 'DEAD'); assert.equal(history.items[0]!.receipt.reason, 'FEED_SECRET_MISSING');
    const next = await (await command({ command: 'alert-history', after: history.nextCursor, limit: 1 })).json() as { items: unknown[] };
    assert.equal(next.items.length, 0); // Real SQLite DO range pagination, not an in-memory slice.
    assert.equal((await command({ command: 'alert-history' }, 'bad')).status, 401);
  } finally { await mf.dispose(); await rm(dir, { recursive: true, force: true }); }
});
