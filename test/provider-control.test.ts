import test from 'node:test';
import assert from 'node:assert/strict';
import { InfolyticsProvider, verifyWebhook } from '../src/providers/infolytics.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { handleRequest } from '../src/control.js';
import { harness, notification, signed, secrets, start, snapshot } from './helpers.js';

for (const status of [201, 204, 301, 400, 401, 403, 404, 429, 500, 503]) test(`feed ${status} blocks without cached fallback`, async () => {
  const store = new LocalStore(':memory:'); let requests = 0;
  const provider = new InfolyticsProvider(store, 'fixture', async () => { requests++; return new Response(null, { status, headers: { 'Retry-After': '90' } }); });
  await assert.rejects(provider.fetchSnapshot(start), new RegExp(`FEED_HTTP_${status}`));
  await assert.rejects(provider.fetchSnapshot(start + 1000), /RATE_LIMIT/);
  assert.equal(requests, 1); store.close();
});
test('provider rejects malformed schema, timeout and future response clock', async () => {
  for (const http of [async () => Response.json({ version: 99 }), async () => { throw new Error('SECRET must not be logged'); },
    async () => Response.json(snapshot(start + 600000))]) {
    const store = new LocalStore(':memory:'); const p = new InfolyticsProvider(store, 'fixture', http);
    await assert.rejects(p.fetchSnapshot(start), /FEED_/); store.close();
  }
});
test('webhooks verify raw bytes, timestamp, identity and body size before parsing', async () => {
  const body = notification();
  assert.equal((await verifyWebhook(await signed(body), secrets.webhookSecret, secrets.webhookId, start)).body.id, body.id);
  await assert.rejects(verifyWebhook(await signed(body, start - 301000), secrets.webhookSecret, secrets.webhookId, start), /TIMESTAMP/);
  await assert.rejects(verifyWebhook(await signed(body), 'whsec_wrong', secrets.webhookId, start), /SIGNATURE/);
  const mismatch = await signed(body); mismatch.headers.set('x-trade-alert-id', 'different');
  await assert.rejects(verifyWebhook(mismatch, secrets.webhookSecret, secrets.webhookId, start), /ID/);
  const oversize = await signed({ ...body, padding: 'x'.repeat(20000) });
  await assert.rejects(verifyWebhook(oversize, secrets.webhookSecret, secrets.webhookId, start), /BODY_TOO_LARGE/);
  const original = await signed(body);
  const changed = new Request(original.url, { method: 'POST', headers: original.headers, body: JSON.stringify(body) + ' ' });
  await assert.rejects(verifyWebhook(changed, secrets.webhookSecret, secrets.webhookId, start), /SIGNATURE/);
});
test('signed challenge/test do not queue orders; duplicate storms coalesce and ID reuse is rejected', async () => {
  const h = await harness();
  const challenge = { id: 'challenge', webhookId: secrets.webhookId, type: 'webhook.challenge', challenge: 'exact-challenge' };
  const r = await handleRequest(await signed(challenge, h.now()), h.engine, secrets, h.now());
  assert.deepEqual(await r.json(), { challenge: 'exact-challenge' }); assert.equal((await h.engine.snapshot()).tasks.length, 0);
  await Promise.all(Array.from({ length: 100 }, (_, n) => h.engine.receive(notification(`storm-${n}`, h.now()), `hash-${n}`)));
  assert.equal((await h.engine.snapshot()).tasks.length, 1);
  await h.engine.receive(notification('storm-0', h.now()), 'hash-0');
  await assert.rejects(h.engine.receive(notification('storm-0', h.now()), 'changed'), /ID_REUSED/);
  await h.engine.runDue(); assert.equal(h.calls(), 2); h.store.close();
});
test('control auth protects reads and writes, unknown fields fail, account IDs are masked', async () => {
  const h = await harness();
  for (const auth of ['', 'Bearer wrong']) {
    const r = await handleRequest(new Request('https://simulation.invalid/control', { method: 'POST', headers: { Authorization: auth }, body: '{"command":"pause"}' }), h.engine, secrets);
    assert.equal(r.status, 401);
  }
  const make = (payload: unknown) => new Request('https://simulation.invalid/control', { method: 'POST', headers: { Authorization: `Bearer ${secrets.controlToken}` }, body: JSON.stringify(payload) });
  assert.equal((await handleRequest(make({ command: 'submit', quantity: 10 }), h.engine, secrets)).status, 400);
  const r = await handleRequest(make({ command: 'status' }), h.engine, secrets);
  const text = await r.text(); assert.ok(!text.includes('"accountId":"SIMULATION"')); assert.ok(!text.includes(secrets.controlToken));
  assert.equal((await handleRequest(make({ command: 'pause' }), h.engine, secrets)).status, 200);
  assert.equal((await h.engine.config()).paused, true); h.store.close();
});
