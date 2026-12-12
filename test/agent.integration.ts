import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultConfig } from '../src/model.js';

// Real workerd and persisted SQLite; all accounts and credentials here are synthetic.
test('hosted MCP OAuth grants and single-use owner approval survive Durable Object restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-agent-'));
  const site = 'https://simulation.invalid';
  const owner = 'synthetic-owner-key-no-real-credentials-00000';
  const callback = 'https://agent.example.com/callback';
  const opts = { modules: true, scriptPath: 'dist/worker.mjs', compatibilityDate: '2026-07-01',
    durableObjects: { COORDINATOR: { className: 'CoordinatorObject', useSQLite: true } }, durableObjectsPersist: dir,
    bindings: { CONTROL_TOKEN: 'synthetic-control-key-for-runtime-testing-0000', AGENT_ORIGIN: site, AGENT_OWNER_KEY: owner, AGENT_REDIRECT_URIS: JSON.stringify([callback]) } };
  let mf = new Miniflare(opts);
  const post = (path: string, body: unknown, extra: Record<string, string> = {}) => mf.dispatchFetch(site + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
  const form = (path: string, body: Record<string, string>, extra: Record<string, string> = {}) => mf.dispatchFetch(site + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...extra }, body: new URLSearchParams(body).toString() });
  try {
    const registered = await post('/agent/register', { redirect_uris: [callback], token_endpoint_auth_method: 'none' });
    assert.equal(registered.status, 201); const { client_id } = await registered.json() as { client_id: string };
    const verifier = 'synthetic-pkce-verifier-for-workerd-test-000000000';
    const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
    const params = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: callback, state: 'runtime-test', code_challenge: challenge, code_challenge_method: 'S256', resource: site + '/mcp', scope: 'bot:read bot:manage' });
    const consent = await mf.dispatchFetch(site + '/agent/authorize?' + params);
    assert.equal(consent.status, 200); assert.match(consent.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
    const nonce = (await consent.text()).match(/name="nonce" value="([a-f0-9]+)"/)![1]!;
    const authorize = await form('/agent/authorize', { nonce, owner_key: owner }, { Origin: site, Cookie: `__Host-tradebot-review=${nonce}`, Accept: 'text/html' });
    assert.equal(authorize.status, 200); assert.equal(authorize.headers.get('referrer-policy'), 'no-referrer');
    assert.match(authorize.headers.get('content-security-policy')!, /form-action 'self';/);
    const authorizedHtml = await authorize.text();
    assert.match(authorizedHtml, /http-equiv="refresh"/);
    const code = new URL(authorizedHtml.match(/href="([^"]+)"/)![1]!.replaceAll('&amp;', '&')).searchParams.get('code')!;
    const exchanged = await form('/agent/token', { grant_type: 'authorization_code', code, client_id, code_verifier: verifier, redirect_uri: callback, resource: site + '/mcp' });
    assert.equal(exchanged.status, 200); const { access_token } = await exchanged.json() as { access_token: string };
    const auth = { Authorization: `Bearer ${access_token}`, Accept: 'application/json, text/event-stream' };
    await mf.dispose(); mf = new Miniflare(opts);
    const read = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tradebot_status', arguments: {} } }, auth);
    assert.equal(read.status, 200); assert.ok(!(await read.text()).includes(owner));
    const proposed = await post('/agent/api', { name: 'tradebot_propose_settings', arguments: { expectedRevision: 1, settings: { ...defaultConfig.strategySettings, quantities: { SPX: 1, RUT: 0 } } } }, auth);
    const { ownerReviewUrl } = await proposed.json() as { ownerReviewUrl: string }; const path = new URL(ownerReviewUrl).pathname;
    const review = await mf.dispatchFetch(ownerReviewUrl); const loginNonce = (await review.text()).match(/name="nonce" value="([a-f0-9]+)"/)![1]!;
    const login = await form(path, { nonce: loginNonce, owner_key: owner }, { Origin: site, Cookie: `__Host-tradebot-review=${loginNonce}` });
    const confirmNonce = (await login.text()).match(/name="nonce" value="([a-f0-9]+)"/)![1]!;
    await mf.dispose(); mf = new Miniflare(opts);
    const approvals = await Promise.all(Array.from({ length: 4 }, () => form(path, { nonce: confirmNonce, owner_key: owner }, { Origin: site, Cookie: `__Host-tradebot-review=${confirmNonce}` })));
    assert.equal(approvals.filter(r => r.status === 200).length, 1);
    const state = await (await post('/agent/api', { name: 'tradebot_status', arguments: {} }, auth)).json() as { config: typeof defaultConfig };
    assert.equal(state.config.revision, 2); assert.equal(state.config.strategySettings.quantities.SPX, 1); assert.equal(state.config.paused, true); assert.equal(state.config.liveEnabled, false);
  } finally { await mf.dispose(); await rm(dir, { recursive: true, force: true }); }
});
