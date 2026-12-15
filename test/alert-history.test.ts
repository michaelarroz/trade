import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { historyPage, initializeHistory, archiveReceipt, archiveSnapshot } from '../src/alert-history.js';
import { type Receipt } from '../src/coordinator.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { createEngine } from '../src/runtime/engine.js';
import { backup, restore } from '../src/runtime/archive.js';
import { harness, notification, snapshot, secrets } from './helpers.js';

test('permanent SKIP history survives receipt cleanup, restart and encrypted restore without replay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-history-')); const path = join(dir, 'state.sqlite');
  const h = await harness(path);
  const feed = snapshot(); feed.data.forEach(r => { r.alert!.action = 'SKIP'; }); h.setSnapshot(feed);
  const body = notification('permanent-skip', h.now());
  await h.engine.receive(body, 'skip-hash'); await h.engine.runDue();
  const first = await h.store.atomic(tx => historyPage(tx));
  assert.ok(first.items.some(e => e.kind === 'snapshot' && e.snapshot.data.every(r => r.alert?.action === 'SKIP') && e.snapshot.data.length === 2));
  assert.ok(first.items.some(e => e.kind === 'notification' && e.receipt.body.id === body.id && e.receipt.status === 'DONE'));
  h.advance(8 * 86400000);
  await h.engine.receive({ id: 'cleanup-only', type: 'webhook.test', webhookId: 'simulation-webhook' }, 'test');
  assert.equal((await h.engine.snapshot()).receipts.some(r => r.body.id === body.id), false);
  assert.deepEqual(await h.store.atomic(tx => historyPage(tx)), first);
  assert.deepEqual(await h.engine.receive(body, 'skip-hash'), { duplicate: true });
  await assert.rejects(h.engine.receive(body, 'changed-hash'), /WEBHOOK_ID_REUSED/);
  assert.equal((await h.engine.snapshot()).tasks.length, 0);
  h.store.close();
  const store = new LocalStore(path); const target = new LocalStore(':memory:');
  try {
    assert.deepEqual(await store.atomic(tx => historyPage(tx)), first);
    await createEngine(target, { CONTROL_TOKEN: secrets.controlToken }); // Fresh hosted runtime initializes an empty archive.
    await restore(target, secrets.controlToken, await backup(store, secrets.controlToken));
    assert.deepEqual(await target.atomic(tx => historyPage(tx)), first);
    assert.equal((await target.atomic(tx => tx.list({ prefix: 'task:' }))).size, 0);
  } finally { store.close(); target.close(); await rm(dir, { recursive: true, force: true }); }
});

test('full observed versions remain available while repeat polls deduplicate and paused alerts are retained', async () => {
  const h = await harness();
  try {
    await h.engine.pause(true);
    for (let n = 0; n < 3; n++) {
      const feed = snapshot(); feed.data[0]!.alert!.action = n ? 'SKIP' : 'TRADE';
      feed.data[0]!.alert!.eventId = n ? 'revised' : 'initial';
      h.setSnapshot(feed); h.advance();
      await h.engine.receive(notification(`observed-${n}`, h.now()), `hash-${n}`); await h.engine.runDue();
    }
    const page = await h.store.atomic(tx => historyPage(tx));
    assert.equal(page.notifications, 3); assert.equal(page.snapshots, 3); // Initial empty baseline plus two distinct full versions.
    assert.ok(page.items.filter(e => e.kind === 'notification').every(e => e.kind === 'notification' && e.receipt.reason === 'PAUSED'));
    assert.equal((await h.engine.snapshot()).intents.length, 0);
    assert.equal((await h.engine.snapshot()).latest!.data[0]!.alert!.action, 'SKIP');
    assert.ok(page.items.some(e => e.kind === 'snapshot' && e.snapshot.data[0]?.alert?.action === 'TRADE'));
  } finally { h.store.close(); }
});

test('additive history upgrade retains existing receipts and latest only, without changing settings or scheduling work', async () => {
  const store = new LocalStore(':memory:');
  try {
    const receipt: Receipt = { body: notification('legacy'), received: 1, hash: 'legacy', status: 'DEAD', reason: 'NOT_CURRENT_PRIOR_DAY_SESSION' };
    await store.atomic(async tx => { await tx.put('receipt:legacy', receipt); await tx.put('latest', snapshot());
      await tx.put('config', { unchanged: true }); await initializeHistory(tx, 2); await initializeHistory(tx, 3); });
    const page = await store.atomic(tx => historyPage(tx));
    assert.equal(page.total, 2); assert.ok(page.items.every(e => e.retainedOnUpgrade));
    assert.deepEqual(await store.atomic(tx => tx.get('config')), { unchanged: true });
    assert.equal((await store.atomic(tx => tx.list({ prefix: 'task:' }))).size, 0);
  } finally { store.close(); }
});

test('history paging is bounded, stable and rolls back atomically', async () => {
  const store = new LocalStore(':memory:');
  try {
    await store.atomic(async tx => {
      await initializeHistory(tx, 1);
      for (let n = 0; n < 125; n++) await archiveReceipt(tx, { body: notification(`page-${n}`), received: n, hash: String(n), status: 'DONE' });
    });
    const first = await store.atomic(tx => historyPage(tx, { limit: 100 }));
    const second = await store.atomic(tx => historyPage(tx, { after: first.nextCursor, limit: 100 }));
    assert.equal(first.items.length, 100); assert.equal(first.hasMore, true);
    assert.equal(second.items.length, 25); assert.equal(second.hasMore, false);
    assert.equal(new Set([...first.items, ...second.items].map(e => e.sequence)).size, 125);
    for (const input of [{ limit: 101 }, { after: -1 }, { after: 1.2 }, { arbitrary: true }]) await assert.rejects(store.atomic(tx => historyPage(tx, input)));
    await assert.rejects(store.atomic(async tx => { await archiveSnapshot(tx, snapshot(), 10); throw Error('rollback'); }));
    assert.equal((await store.atomic(tx => historyPage(tx))).total, 125);
  } finally { store.close(); }
});

test('more than 10,000 archived notifications do not block new receipts; oversized backups never truncate history', async () => {
  const h = await harness();
  try {
    await h.store.atomic(async tx => {
      for (let n = 0; n < 10001; n++) await archiveReceipt(tx, { body: notification(`old-${n}`), received: 1, hash: String(n), status: 'DONE' });
    });
    await h.engine.pause(true);
    await h.engine.receive(notification('new', h.now()), 'new'); await h.engine.runDue();
    assert.equal((await h.engine.snapshot()).alertHistory.notifications, 10002);
    await assert.rejects(backup(h.store, secrets.controlToken), /BACKUP_CAPACITY_REQUIRES_OFFLINE_EXPORT/);
    assert.equal((await h.engine.snapshot()).alertHistory.notifications, 10002);
    assert.equal((await h.engine.snapshot()).intents.length, 0);
  } finally { h.store.close(); }
});
