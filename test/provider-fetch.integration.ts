import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare, Response as RuntimeResponse } from 'miniflare';
import { build } from 'esbuild';
import { secrets } from './helpers.js';

for (const httpStatus of [200, 302]) test(`workerd native provider fetch handles HTTP ${httpStatus} without following redirects`, async () => {
  const calls: string[] = [];
  const outboundService = async (request: { url: string }) => {
    calls.push(request.url);
    assert.equal(request.url, 'https://alerts.example.com/api/bot/alerts');
    return new RuntimeResponse(JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), pollingIntervalSeconds: 30,
      data: [{ symbol: 'SPX', alert: null }, { symbol: 'RUT', alert: null }] }),
    { status: httpStatus, headers: { 'Content-Type': 'application/json', Location: 'https://untrusted.invalid/steal' } });
  };
  const mf = new Miniflare({ modules: true, scriptPath: 'dist/worker.mjs', compatibilityDate: '2026-07-01',
    durableObjects: { COORDINATOR: { className: 'CoordinatorObject', useSQLite: true } }, outboundService,
    bindings: { CONTROL_TOKEN: secrets.controlToken, TRADE_ALERT_API_KEY: 'synthetic-test-provider-key',
      TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com' } });
  try {
    const response = await mf.dispatchFetch('https://simulation.invalid/control', { method: 'POST',
      headers: { Authorization: `Bearer ${secrets.controlToken}` }, body: JSON.stringify({ command: 'baseline' }) });
    const body = await response.json(); assert.equal(response.status, httpStatus === 200 ? 200 : 400, JSON.stringify(body));
    assert.deepEqual(body, httpStatus === 200 ? { baselined: true, ordersPlaced: 0 } : { error: 'FEED_HTTP_302' });
    assert.equal(calls.length, 1);
  } finally { await mf.dispose(); }
});

for (const httpStatus of [200, 302]) test(`workerd broker clients handle HTTP ${httpStatus} without following redirects`, async () => {
  const calls: string[] = [];
  const outboundService = async (request: { url: string }) => {
    calls.push(request.url);
    const payloads: Record<string, unknown> = {
      'https://api.tradier.com/v1/user/profile': { profile: { account: { account_number: 'synthetic-account' } } },
      'https://api.tastyworks.com/oauth/token': { access_token: 'synthetic-access', expires_in: 900 },
      'https://api.tastyworks.com/customers/me/accounts': { data: { items: [] } },
    };
    assert.ok(request.url in payloads, 'No request may follow the untrusted redirect');
    return new RuntimeResponse(JSON.stringify(payloads[request.url]), { status: request.url.endsWith('/oauth/token') ? 200 : httpStatus,
      headers: { 'Content-Type': 'application/json', Location: 'https://untrusted.invalid/steal' } });
  };
  const bundle = await build({ stdin: { contents: `
    import {TradierConnection,TastytradeConnection} from './src/brokers/connections.ts';
    export default {async fetch(request) {
      try {
        const broker = new URL(request.url).pathname === '/tradier'
          ? new TradierConnection('production','synthetic-token')
          : new TastytradeConnection('production','synthetic-client','synthetic-refresh');
        await broker.accounts(); return Response.json({ok:true});
      } catch(e) {return Response.json({error:e.message},{status:400});}
    }};`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'browser' });
  const mf = new Miniflare({ modules: true, script: bundle.outputFiles[0]!.text, compatibilityDate: '2026-07-01', outboundService });
  try {
    for (const broker of ['tradier', 'tastytrade']) {
      const response = await mf.dispatchFetch('https://simulation.invalid/' + broker);
      const body = await response.json();
      assert.equal(response.status, httpStatus === 200 ? 200 : 400, JSON.stringify(body));
      assert.deepEqual(body, httpStatus === 200 ? { ok: true } : { error: broker.toUpperCase() + '_HTTP_302' });
    }
    assert.equal(calls.length, 3);
  } finally { await mf.dispose(); }
});
