import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStore } from '../src/runtime/local-store.js';
import { SimulationLab } from '../src/lab/service.js';
import { exampleLabConfig, labConfigSchema, labEventSchema, type LabConfig, type LabEvent } from '../src/lab/model.js';
import { labRequest, labSignature } from '../src/lab/http.js';

const now = Date.parse('2026-12-06T17:00:00Z');
const config = (): LabConfig => ({ ...exampleLabConfig(), paused: false, maxExposureUsd: 15,
  strategies: [{ ...exampleLabConfig().strategies[0]!, enabled: true }] });
const event = (id = 'one'): LabEvent => ({ id, sourceTradeId: id, feed: 'practice', synthetic: true,
  occurredAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), instrument: 'STOCK', symbol: 'DEMO', action: 'BUY', price: 10 });
const secrets = { LAB_ACCESS_KEY: 'simulation-lab-access-fixture-not-real', LAB_WEBHOOK_SECRET: 'simulation-lab-webhook-fixture-not-real' };

test('shared limit is atomic across concurrent events and simultaneous matching strategies', async () => {
  const store = new LocalStore(':memory:'); const lab = new SimulationLab(store, () => now);
  try {
    const c = config(); c.strategies.push({ ...c.strategies[0]!, id: 'another', name: 'Another rule' });
    await lab.configure(c, 1);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => lab.receive(event(String(i)))));
    const decisions = results.flatMap(r => r.receipt.decisions);
    assert.equal(decisions.filter(d => d.status === 'SIMULATED_FILL').length, 1);
    assert.equal(decisions.filter(d => d.reason === 'SHARED_LIMIT').length, 19);
    assert.equal((await lab.snapshot()).reservedCents, 1000);
    assert.equal(results[0]!.receipt.decisions[0]!.strategyId, 'another');
  } finally { store.close(); }
});

test('receipts, source guards and reservations survive restart and reject changed replay payloads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uta-lab-')); let store = new LocalStore(join(dir, 'test.sqlite'));
  try {
    let lab = new SimulationLab(store, () => now); await lab.configure(config(), 1);
    const first = await lab.receive(event()); store.close(); store = new LocalStore(join(dir, 'test.sqlite')); lab = new SimulationLab(store, () => now);
    assert.deepEqual(await lab.receive(event()), { duplicate: true, receipt: first.receipt });
    await assert.rejects(lab.receive({ ...event(), price: 1 }), /EVENT_ID_CONFLICT/);
    const changedId = await lab.receive({ ...event('new'), sourceTradeId: 'one' });
    assert.equal(changedId.receipt.decisions[0]!.reason, 'SOURCE_ALREADY_CONSUMED');
    assert.equal((await lab.snapshot()).reservedCents, 1000);
  } finally { store.close(); await rm(dir, { recursive: true, force: true }); }
});

test('paused alerts are consumed; later enabling a rule does not backfill them', async () => {
  const store = new LocalStore(':memory:'); const lab = new SimulationLab(store, () => now);
  try {
    const c = await lab.configure({ ...config(), paused: true }, 1);
    assert.equal((await lab.receive(event())).receipt.decisions[0]!.reason, 'INSTALLATION_PAUSED');
    await lab.configure({ ...c, paused: false }, c.revision);
    assert.equal((await lab.receive(event())).duplicate, true);
    assert.equal((await lab.receive({ ...event('another'), sourceTradeId: 'one' })).receipt.decisions[0]!.reason, 'SOURCE_ALREADY_CONSUMED');
    assert.equal((await lab.snapshot()).reservedCents, 0);
  } finally { store.close(); }
});

test('configuration is strictly simulation-only with revisions and persistent reservations', async () => {
  const store = new LocalStore(':memory:'); const lab = new SimulationLab(store, () => now);
  try {
    const updates = await Promise.allSettled(Array.from({ length: 8 }, () => lab.configure(config(), 1)));
    assert.equal(updates.filter(x => x.status === 'fulfilled').length, 1);
    await lab.receive(event());
    const c = (await lab.snapshot()).config;
    await assert.rejects(lab.configure({ ...c, maxExposureUsd: 5 }, 2), /LIMIT_BELOW_RESERVED/);
    assert.equal(labConfigSchema.safeParse({ ...c, mode: 'LIVE' }).success, false);
    assert.equal(labConfigSchema.safeParse({ ...c, brokerToken: 'not-a-secret' }).success, false);
    assert.equal(labConfigSchema.safeParse({ ...c, strategies: [c.strategies[0], c.strategies[0]] }).success, false);
    assert.equal(labConfigSchema.safeParse({ ...c, strategies: [{ ...c.strategies[0], action: 'SELL' }] }).success, false);
  } finally { store.close(); }
});

test('options use 100 multiplier, enforce expiry, and stale or non-synthetic inputs are rejected', async () => {
  const store = new LocalStore(':memory:'); const lab = new SimulationLab(store, () => now);
  try {
    await lab.configure({ ...config(), maxExposureUsd: 200, strategies: [{ ...config().strategies[0]!, instrument: 'OPTION', maxOrderUsd: 150 }] }, 1);
    const option = { ...event(), instrument: 'OPTION', expirationDate: '2026-12-08', price: 1 };
    assert.equal((await lab.receive(option)).receipt.decisions[0]!.reservedCents, 10000);
    await assert.rejects(lab.receive({ ...option, id: 'expired', expirationDate: '2026-12-06' }), /EXPIRATION/);
    await assert.rejects(lab.receive({ ...event('old'), occurredAt: new Date(now - 301000).toISOString() }), /STALE/);
    await assert.rejects(lab.receive({ ...event('expired'), expiresAt: new Date(now).toISOString() }), /EXPIRED/);
    assert.equal(labEventSchema.safeParse({ ...event(), synthetic: false }).success, false);
    assert.equal(labEventSchema.safeParse({ ...option, expirationDate: undefined }).success, false);
    assert.equal(labEventSchema.safeParse({ ...event(), instrument: 'FUTURE' }).success, false);
  } finally { store.close(); }
});

test('browser sessions require origin, keep key out of responses, expire and rotate with the private key', async () => {
  const store = new LocalStore(':memory:'); const lab = new SimulationLab(store, () => now);
  const origin = 'https://lab.invalid';
  const req = (path: string, method = 'GET', body?: unknown, headers?: Record<string, string>) => new Request(origin + path, { method, headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    assert.equal((await labRequest(req('/api/lab/state'), lab, secrets, now)).status, 401);
    assert.equal((await labRequest(req('/api/lab/login', 'POST', { key: secrets.LAB_ACCESS_KEY }, { origin: 'https://other.invalid' }), lab, secrets, now)).status, 403);
    const login = await labRequest(req('/api/lab/login', 'POST', { key: secrets.LAB_ACCESS_KEY }, { origin }), lab, secrets, now);
    assert.equal(login.status, 200); assert.doesNotMatch(await login.text(), new RegExp(secrets.LAB_ACCESS_KEY));
    const cookie = login.headers.get('set-cookie')!; assert.match(cookie, /HttpOnly; SameSite=Strict/); assert.match(cookie, /Secure/);
    const session = cookie.split(';')[0]!;
    assert.equal((await labRequest(req('/api/lab/state', 'GET', undefined, { cookie: session }), lab, secrets, now)).status, 200);
    assert.equal((await labRequest(req('/api/lab/command', 'POST', { command: 'status' }, { cookie: session, origin: 'https://other.invalid' }), lab, secrets, now)).status, 403);
    assert.equal((await labRequest(req('/api/lab/state', 'GET', undefined, { cookie: session }), lab, secrets, now + 9 * 3600000)).status, 401);
    assert.equal((await labRequest(req('/api/lab/state', 'GET', undefined, { cookie: session }), lab, { ...secrets, LAB_ACCESS_KEY: secrets.LAB_ACCESS_KEY + 'changed' }, now)).status, 401);
    assert.equal((await labRequest(req('/api/lab/logout', 'POST', {}, { cookie: session, origin }), lab, secrets, now)).status, 200);
    assert.equal((await labRequest(req('/api/lab/state', 'GET', undefined, { cookie: session }), lab, secrets, now)).status, 401);
    assert.equal((await labRequest(req('/api/lab/state', 'GET', undefined, { authorization: `Bearer ${secrets.LAB_ACCESS_KEY}` }), lab, secrets, now)).status, 200);
    const response = await labRequest(req('/api/lab/command', 'POST', { command: 'activate-live' }, { authorization: `Bearer ${secrets.LAB_ACCESS_KEY}` }), lab, secrets, now);
    assert.equal(response.status, 400);
    assert.equal((await labRequest(req('/api/lab/state'), lab, {}, now)).status, 503);
  } finally { store.close(); }
});

test('synthetic webhook verifies raw-body signature and timestamp before durable receipt', async () => {
  const store = new LocalStore(':memory:'); const lab = new SimulationLab(store, () => now);
  try {
    const body = JSON.stringify(event()), signature = await labSignature(secrets.LAB_WEBHOOK_SECRET, `${now}.${body}`);
    const send = (raw = body, stamp = now) => labRequest(new Request('https://lab.invalid/api/lab/webhook', { method: 'POST', body: raw,
      headers: { 'x-lab-timestamp': String(stamp), 'x-lab-signature': signature } }), lab, secrets, now);
    assert.equal((await send(body + ' ')).status, 401);
    assert.equal((await send(body, now - 301000)).status, 401);
    const first = await send(); assert.equal(first.status, 200);
    assert.equal((await (await send()).json() as { duplicate: boolean }).duplicate, true);
    assert.equal((await lab.snapshot()).receiptCount, 1);
  } finally { store.close(); }
});
