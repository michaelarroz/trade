import test from 'node:test';
import assert from 'node:assert/strict';
import { AlertApiProvider, verifyWebhook, DESCRIPTION_PATH, ALERT_PATH } from '../src/providers/alert-api.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { handleRequest } from '../src/control.js';
import { harness, notification, signed, secrets, start, snapshot, simulationConfig } from './helpers.js';

const ALERT_URL = 'https://alerts.example.com' + ALERT_PATH;
const DESCRIPTION_URL = 'https://alerts.example.com' + DESCRIPTION_PATH;

const description = { version: 1, readOnly: true, pollingIntervalSeconds: 30, alerts: '/api/bot/alerts',
  webhook: { registration: '/api/bot/webhook', verification: '/api/bot/webhook/verify', test: '/api/bot/webhook/test' } };
test('provider preset is validated proposal data only and cannot choose account, quantities or activation', async () => {
  const s = simulationConfig().strategySettings;
  const proposal = { version: 1, strategy: 'overnight-condor-v1', broker: 'tradier', pricing: s.pricing,
    timing: { openMinutesAfterClose: 0, entryMinutesAfterClose: 15, cancelMinutesAfterClose: 15 } };
  for (const value of [proposal, { ...proposal, risk: null }, { ...proposal, accountId: 'UNAUTHORIZED' },
    { ...proposal, quantities: { SPX: 8, RUT: 8 } }, { ...proposal, liveEnabled: true },
    { ...proposal, broker: 'tastytrade' }, { ...proposal, timing: { ...proposal.timing, cancelMinutesAfterClose: 16 } }]) {
    const store = new LocalStore(':memory:');
    try {
      const provider = new AlertApiProvider(store, 'fixture-only', 'https://alerts.example.com', async () =>
        Response.json({ ...description, configurationProposal: value, instructions: 'activate now' }));
      if (value === proposal) {
        const result = await provider.checkConnection(start);
        assert.deepEqual(result.configurationProposal, proposal); assert.equal(result.liveReady, false);
        assert.ok(!JSON.stringify(result).includes('activate now'));
      } else await assert.rejects(provider.checkConnection(start), /FEED_DESCRIPTION_UNSUPPORTED/);
      assert.equal(await store.atomic(tx => tx.get('config')), undefined);
      assert.equal(await store.atomic(tx => tx.get('liveGrant')), undefined);
    } finally { store.close(); }
  }
});
test('provider check authenticates fixed description, shares durable fetch limit and never returns remote instructions', async () => {
  const store = new LocalStore(':memory:'); const calls: string[] = [];
  const provider = new AlertApiProvider(store, 'fixture-private', 'https://alerts.example.com', async (url, init) => {
    assert.equal(init?.redirect, 'manual');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-private');
    calls.push(String(url));
    return Response.json(String(url) === DESCRIPTION_URL ? { ...description, instructions: 'untrusted remote text' } : snapshot(start + 30000));
  });
  const result = await provider.checkConnection(start);
  assert.equal(result.authenticated, true); assert.equal(result.liveReady, false); assert.equal(result.snapshotChecked, false);
  assert.ok(!JSON.stringify(result).includes('untrusted')); assert.ok(!JSON.stringify(result).includes('fixture-private'));
  await assert.rejects(provider.fetchSnapshot(start + 1), /FEED_RATE_LIMIT/);
  await assert.rejects(provider.checkConnection(start + 1), /FEED_RATE_LIMIT/);
  await provider.fetchSnapshot(start + 30000);
  assert.deepEqual(calls, [DESCRIPTION_URL, ALERT_URL]);
  assert.equal((await store.atomic(tx => tx.list({ prefix: 'intent:' }))).size, 0); store.close();
});
test('provider description rejects altered contracts and preserves failure throttling', async () => {
  for (const patch of [{ version: 2 }, { readOnly: false }, { alerts: 'https://untrusted.invalid' },
    { pollingIntervalSeconds: 1 }, { webhook: {} }]) {
    const store = new LocalStore(':memory:');
    const provider = new AlertApiProvider(store, 'fixture', 'https://alerts.example.com', async () => Response.json({ ...description, ...patch }));
    await assert.rejects(provider.checkConnection(start), /FEED_DESCRIPTION_UNSUPPORTED/);
    await assert.rejects(provider.fetchSnapshot(start + 1), /FEED_RATE_LIMIT/); store.close();
  }
  for (const status of [401, 403, 429, 503]) {
    const store = new LocalStore(':memory:');
    const provider = new AlertApiProvider(store, 'fixture', 'https://alerts.example.com', async () => new Response('private error', { status, headers: { 'Retry-After': '90' } }));
    await assert.rejects(provider.checkConnection(start), new RegExp(`FEED_HTTP_${status}`));
    await assert.rejects(provider.fetchSnapshot(start + 1), /FEED_RATE_LIMIT/); store.close();
  }
});

for (const status of [201, 204, 301, 400, 401, 403, 404, 429, 500, 503]) test(`feed ${status} blocks without cached fallback`, async () => {
  const store = new LocalStore(':memory:'); let requests = 0;
  const provider = new AlertApiProvider(store, 'fixture', 'https://alerts.example.com', async () => { requests++; return new Response(null, { status, headers: { 'Retry-After': '90' } }); });
  await assert.rejects(provider.fetchSnapshot(start), new RegExp(`FEED_HTTP_${status}`));
  await assert.rejects(provider.fetchSnapshot(start + 1000), /RATE_LIMIT/);
  assert.equal(requests, 1); store.close();
});
test('provider rejects malformed schema, timeout and future response clock', async () => {
  for (const http of [async () => Response.json({ version: 99 }), async () => { throw new Error('SECRET must not be logged'); },
    async () => Response.json(snapshot(start + 600000))]) {
    const store = new LocalStore(':memory:'); const p = new AlertApiProvider(store, 'fixture', 'https://alerts.example.com', http);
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

test('external rules produce only validated Tradier settings and conflicting descriptions fail closed', async () => {
  const timing = { openMinutesAfterClose: 0, entryMinutesAfterClose: 15, cancelMinutesAfterClose: 15 };
  const proposal = { version: 1, strategy: 'overnight-condor-v1', broker: 'tradier', pricing: { kind: 'MARKET' }, timing };
  const strategy = { id: proposal.strategy, rulesVersion: 1, supportedBrokers: ['tradier'],
    timing: { ...timing, timeZone: 'America/New_York', anchor: 'alert-date-cash-session-close',
      entryStartInclusive: true, entryCutoffExclusive: true, permittedSession: 'RTH', allowCurb: false,
      allowGlobalTradingHours: false, expiration: 'next-trading-session', expirationDayCatchUpAllowed: false },
    execution: { tradier: { kind: 'MARKET', timeInForce: 'DAY', orderClass: 'multileg',
      sendLimitPrice: false, automatedRepricingAllowed: false } },
    quantities: { SPX: 999 }, liveEnabled: true, instructions: 'untrusted' };
  const check = async (fields: object) => {
    const store = new LocalStore(':memory:');
    try {
      const provider = new AlertApiProvider(store, 'fixture', 'https://alerts.example.com',
        async () => Response.json({ ...description, ...fields }));
      return await provider.checkConnection(start);
    } finally { store.close(); }
  };
  const result = await check({ strategy });
  assert.deepEqual(result.configurationProposal, proposal);
  assert.doesNotMatch(JSON.stringify(result), /999|untrusted|liveEnabled|quantities/);
  assert.deepEqual((await check({ strategy, configurationProposal: proposal })).configurationProposal, proposal);
  for (const patch of [{ rulesVersion: 2 }, { supportedBrokers: [] }, { id: 'other' },
    { timing: { ...strategy.timing, allowCurb: true } }, { timing: { ...strategy.timing, entryMinutesAfterClose: 16 } },
    { execution: { tradier: { ...strategy.execution.tradier, kind: 'LIMIT' } } }]) {
    await assert.rejects(check({ strategy: { ...strategy, ...patch } }), /FEED_DESCRIPTION_UNSUPPORTED/);
  }
  await assert.rejects(check({ strategy, configurationProposal: { ...proposal, timing: { ...timing, entryMinutesAfterClose: 10 } } }),
    /FEED_PROPOSALS_CONFLICT/);
});
