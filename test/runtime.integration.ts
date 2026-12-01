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
    // Observe the alarm executing without any manual runDue/control mutation.
    let observed = false;
    for (let n = 0; n < 30; n++) {
      const r = await command({ command: 'diagnostics' });
      const d = await r.json() as { deadLetters: number };
      if (d.deadLetters > 0) { observed = true; break; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(observed, 'persistent alarm must execute acknowledged pending work');
  } finally { await mf.dispose(); await rm(dir, { recursive: true, force: true }); }
});
