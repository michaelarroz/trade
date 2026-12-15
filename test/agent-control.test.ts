import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/control.js';
import { agentToolDefinitions } from '../src/agent/http.js';
import { backup, restore } from '../src/runtime/archive.js';
import { harness, secrets } from './helpers.js';
import { LocalStore } from '../src/runtime/local-store.js';

const site = 'https://simulation.invalid';
const callback = 'https://agent.example.com/callback';
const agentSecrets = { ...secrets, AGENT_ORIGIN: site, AGENT_OWNER_KEY: 'synthetic-owner-key-for-tests-only-00000000', AGENT_REDIRECT_URIS: JSON.stringify([callback]) };
const verifier = 'synthetic-verifier-for-pkce-tests-000000000000000';
async function pkce(value: string) { const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))); return Buffer.from(bytes).toString('base64url'); }
async function fixture(scope = 'bot:read bot:manage') {
  const h = await harness();
  const request = (path: string, init: RequestInit = {}, override = agentSecrets) => handleRequest(new Request(site + path, init), h.engine, override, h.now());
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const form = (path: string, body: Record<string, string>, headers: Record<string, string> = {}) => request(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body).toString() });
  const registered = await post('/agent/register', { redirect_uris: [callback], token_endpoint_auth_method: 'none', client_uri: 'https://agent.example.com', software_version: 'synthetic-test-client' });
  assert.equal(registered.status, 201); const { client_id } = await registered.json() as { client_id: string };
  const params = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: callback, state: 'fixture-state', code_challenge: await pkce(verifier), code_challenge_method: 'S256', resource: site + '/mcp', scope });
  const consent = await request('/agent/authorize?' + params);
  assert.equal(consent.headers.get('Referrer-Policy'), 'strict-origin');
  const consentHtml = await consent.text();
  assert.ok(!consentHtml.includes(agentSecrets.AGENT_OWNER_KEY));
  const nonce = consentHtml.match(/name="nonce" value="([a-f0-9]+)"/)![1]!;
  const cookies = { Origin: site, Cookie: `__Host-tradebot-review=${nonce}` };
  for (const Origin of ['null', 'https://evil.invalid']) {
    assert.equal((await form('/agent/authorize', { nonce, owner_key: agentSecrets.AGENT_OWNER_KEY }, { ...cookies, Origin })).status, 403);
  }
  assert.equal((await form('/agent/authorize', { nonce, owner_key: agentSecrets.AGENT_OWNER_KEY }, { Cookie: cookies.Cookie })).status, 400);
  const approval = await form('/agent/authorize', { nonce, owner_key: agentSecrets.AGENT_OWNER_KEY }, cookies);
  assert.equal(approval.status, 303); const redirect = new URL(approval.headers.get('location')!);
  assert.equal(approval.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(redirect.origin + redirect.pathname, callback); assert.equal(redirect.searchParams.get('state'), 'fixture-state'); assert.equal(redirect.searchParams.get('iss'), site);
  const exchange = { grant_type: 'authorization_code', code: redirect.searchParams.get('code')!, code_verifier: verifier, client_id, redirect_uri: callback, resource: site + '/mcp' };
  assert.equal((await form('/agent/token', { ...exchange, code_verifier: 'wrong-verifier-but-long-enough-to-be-valid-shape-000' })).status, 400);
  assert.equal((await form('/agent/token', { ...exchange, redirect_uri: 'https://evil.invalid/callback' })).status, 400);
  const tokenResponse = await form('/agent/token', exchange); assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json() as { access_token: string; refresh_token: string };
  const rpc = (method: string, params?: unknown, access = tokens.access_token) => post('/mcp', { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }, { Authorization: `Bearer ${access}`, Accept: 'application/json, text/event-stream' });
  const call = async (name: string, args = {}) => (await (await rpc('tools/call', { name, arguments: args })).json()) as { result: { isError?: boolean; content: { text: string }[] } };
  const review = async (path: string) => {
    const page = await request(path); assert.equal(page.headers.get('Referrer-Policy'), 'strict-origin');
    const html = await page.text(); const nonce = html.match(/name="nonce" value="([a-f0-9]+)"/)![1]!;
    const opened = await form(path, { nonce, owner_key: agentSecrets.AGENT_OWNER_KEY }, { Origin: site, Cookie: `__Host-tradebot-review=${nonce}` });
    const content = await opened.text(); const next = content.match(/name="nonce" value="([a-f0-9]+)"/)?.[1];
    return { opened, content, confirm: () => form(path, { nonce: next!, owner_key: agentSecrets.AGENT_OWNER_KEY }, { Origin: site, Cookie: `__Host-tradebot-review=${next}` }) };
  };
  return { ...h, request, post, form, rpc, call, tokens, exchange, client_id, review };
}

test('agent connection is opt-in; OAuth discovery and origin/redirect boundaries fail closed', async () => {
  const h = await harness();
  try {
    assert.equal((await handleRequest(new Request(site + '/mcp'), h.engine, secrets)).status, 404);
    const metadata = await handleRequest(new Request(site + '/.well-known/oauth-protected-resource'), h.engine, agentSecrets);
    assert.equal((await metadata.json() as { resource: string }).resource, site + '/mcp');
    assert.equal((await handleRequest(new Request('https://other.invalid/mcp'), h.engine, agentSecrets)).status, 403);
    assert.equal((await handleRequest(new Request(site + '/mcp', { headers: { Origin: 'https://evil.invalid' } }), h.engine, agentSecrets)).status, 403);
    const denied = await handleRequest(new Request(site + '/agent/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://evil.invalid/cb'] }) }), h.engine, agentSecrets);
    assert.equal(denied.status, 400);
    const noAuth = await handleRequest(new Request(site + '/mcp'), h.engine, agentSecrets);
    assert.equal(noAuth.status, 401); assert.match(noAuth.headers.get('WWW-Authenticate')!, /oauth-protected-resource/);
  } finally { h.store.close(); }
});

test('owner sign-in errors identify lost browser sessions and expiry without leaking submitted keys', async () => {
  const h = await fixture();
  try {
    const before = await h.engine.config();
    const params = new URLSearchParams({ response_type: 'code', client_id: h.client_id, redirect_uri: callback,
      state: 'synthetic-error-check', code_challenge: await pkce(verifier), code_challenge_method: 'S256', resource: site + '/mcp', scope: 'bot:read' });
    const consent = await h.request('/agent/authorize?' + params);
    const nonce = (await consent.text()).match(/name="nonce" value="([a-f0-9]+)"/)![1]!;
    const body = { nonce, owner_key: agentSecrets.AGENT_OWNER_KEY };
    const lost = await h.form('/agent/authorize', body, { Origin: site });
    const lostHtml = await lost.text();
    assert.equal(lost.status, 400); assert.match(lostHtml, /REVIEW_BROWSER_MISMATCH/);
    assert.ok(!lostHtml.includes(body.owner_key)); assert.ok(!lostHtml.includes(nonce));
    assert.ok(!lostHtml.includes('Check your bot and broker'));
    const cookies = { Origin: site, Cookie: `__Host-tradebot-review=${nonce}` };
    h.advance(600_001);
    const expired = await h.form('/agent/authorize', body, cookies);
    const expiredHtml = await expired.text();
    assert.equal(expired.status, 400); assert.match(expiredHtml, /AGENT_RECORD_EXPIRED/);
    assert.ok(!expiredHtml.includes(body.owner_key)); assert.ok(!expiredHtml.includes(nonce));
    assert.deepEqual(await h.engine.config(), before);
  } finally { h.store.close(); }
});

test('browser consent finishes on the same origin before navigating to its exact OAuth callback', async () => {
  const h = await fixture();
  try {
    const params = new URLSearchParams({ response_type: 'code', client_id: h.client_id, redirect_uri: callback,
      state: 'synthetic-browser-state', code_challenge: await pkce(verifier), code_challenge_method: 'S256', resource: site + '/mcp', scope: 'bot:read' });
    const consent = await h.request('/agent/authorize?' + params);
    const nonce = (await consent.text()).match(/name="nonce" value="([a-f0-9]+)"/)![1]!;
    const body = { nonce, owner_key: agentSecrets.AGENT_OWNER_KEY };
    const headers = { Origin: site, Cookie: `__Host-tradebot-review=${nonce}`, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };
    const accepted = await h.form('/agent/authorize', body, headers);
    assert.equal(accepted.status, 200); assert.equal(accepted.headers.get('location'), null);
    assert.equal(accepted.headers.get('Referrer-Policy'), 'no-referrer');
    assert.match(accepted.headers.get('Content-Security-Policy')!, /form-action 'self';/);
    const html = await accepted.text();
    assert.match(html, /http-equiv="refresh"/); assert.ok(!html.includes('<script'));
    assert.ok(!html.includes(body.owner_key)); assert.ok(!html.includes(nonce));
    const returned = new URL(html.match(/href="([^"]+)"/)![1]!.replaceAll('&amp;', '&'));
    assert.equal(returned.origin + returned.pathname, callback);
    assert.equal(returned.searchParams.get('state'), params.get('state')); assert.equal(returned.searchParams.get('iss'), site);
    const exchange = await h.form('/agent/token', { grant_type: 'authorization_code', code: returned.searchParams.get('code')!,
      code_verifier: verifier, client_id: h.client_id, redirect_uri: callback, resource: site + '/mcp' });
    assert.equal(exchange.status, 200);
    assert.equal((await h.form('/agent/authorize', body, headers)).status, 400);
  } finally { h.store.close(); }
});

test('OAuth PKCE codes are single-use and access is scoped, expiring, revocable and bound to owner key', async () => {
  const h = await fixture('bot:read');
  try {
    assert.equal((await h.form('/agent/token', h.exchange)).status, 400);
    const status = await h.call('tradebot_status'); assert.equal(status.result.isError, undefined);
    const output = status.result.content[0]!.text; assert.ok(!output.includes(agentSecrets.AGENT_OWNER_KEY)); assert.ok(!output.includes('"accountId":"SIMULATION"'));
    assert.equal((await h.call('tradebot_pause')).result.isError, true);
    assert.equal((await h.request('/agent/api', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${h.tokens.access_token}` }, body: JSON.stringify({ name: 'tradebot_status' }) }, { ...agentSecrets, AGENT_OWNER_KEY: 'rotated-synthetic-owner-key-0000000000' })).status, 401);
    const disconnected = await h.call('tradebot_disconnect'); assert.equal(JSON.parse(disconnected.result.content[0]!.text).disconnected, true);
    assert.equal((await h.rpc('tools/list')).status, 401);
  } finally { h.store.close(); }
  const expired = await fixture();
  try { expired.advance(3600_001); assert.equal((await expired.rpc('tools/list')).status, 401); }
  finally { expired.store.close(); }
});

test('refresh rotation rejects replay and revokes its token family', async () => {
  const h = await fixture();
  try {
    const args = { grant_type: 'refresh_token', refresh_token: h.tokens.refresh_token, client_id: h.client_id, resource: site + '/mcp' };
    assert.equal((await h.form('/agent/token', { ...args, resource: 'https://other.invalid/mcp' })).status, 400);
    const rotated = await h.form('/agent/token', args); assert.equal(rotated.status, 200);
    const next = await rotated.json() as { access_token: string };
    assert.equal((await h.rpc('ping', undefined, next.access_token)).status, 200);
    assert.equal((await h.form('/agent/token', args)).status, 400);
    assert.equal((await h.rpc('ping', undefined, next.access_token)).status, 401);
  } finally { h.store.close(); }
});

test('MCP negotiates tools and notifications; it exposes no arbitrary orders or owner approval tool', async () => {
  const h = await fixture();
  try {
    const initial = await (await h.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'synthetic-client', version: '1' } })).json() as { result: { protocolVersion: string } };
    assert.equal(initial.result.protocolVersion, '2025-11-25');
    const listed = await (await h.rpc('tools/list')).json() as { result: { tools: { name: string }[] } };
    assert.deepEqual(listed.result.tools.map(t => t.name), agentToolDefinitions.map(t => t.name));
    assert.ok(!listed.result.tools.some(t => /approve|execute|place_order|secret|shell/.test(t.name)));
    assert.equal((await h.call('place_order')).result.isError, true);
    assert.equal((await h.call('tradebot_status', { accountId: 'arbitrary' })).result.isError, true);
    const notify = await h.post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { Authorization: `Bearer ${h.tokens.access_token}`, Accept: 'application/json, text/event-stream' });
    assert.equal(notify.status, 202);
    assert.equal((await h.post('/mcp', { jsonrpc: '2.0', method: 'tools/call', params: { name: 'tradebot_pause', arguments: {} } }, { Authorization: `Bearer ${h.tokens.access_token}`, Accept: 'application/json, text/event-stream' })).status, 400);
  } finally { h.store.close(); }
});

test('read-only phone agents can page alert history but cannot inject settings into that read', async () => {
  const h = await fixture('bot:read');
  try {
    const before = await h.engine.config();
    const read = await h.call('tradebot_alert_history', { after: 0, limit: 1 });
    assert.equal(read.result.isError, undefined);
    const page = JSON.parse(read.result.content[0]!.text);
    assert.equal(page.items.length, 1); assert.equal(page.retention, 'NO_AUTOMATIC_EXPIRY');
    assert.equal((await h.call('tradebot_alert_history', { limit: 101 })).result.isError, true);
    assert.equal((await h.call('tradebot_alert_history', { liveEnabled: true })).result.isError, true);
    assert.deepEqual(await h.engine.config(), before);
  } finally { h.store.close(); }
});

test('settings need private owner review, one atomic approval, and preserve configuration/activation guards', async () => {
  const h = await fixture();
  try {
    const before = await h.engine.config();
    const proposal = await h.call('tradebot_propose_settings', { expectedRevision: before.revision, settings: { ...before.strategySettings, quantities: { SPX: 2, RUT: 1 } } });
    const body = JSON.parse(proposal.result.content[0]!.text) as { ownerReviewUrl: string; applied: boolean }; assert.equal(body.applied, false);
    assert.deepEqual((await h.engine.config()).strategySettings.quantities, before.strategySettings.quantities);
    const path = new URL(body.ownerReviewUrl).pathname;
    const proposalId = path.split('/').at(-1)!;
    assert.equal(JSON.parse((await h.call('tradebot_proposal_status', { proposalId })).result.content[0]!.text).state, 'PENDING');
    const anonymous = await (await h.request(path)).text(); assert.ok(!anonymous.includes('SPX')); assert.ok(!anonymous.includes('SIMULATION'));
    assert.equal((await h.form(path, { nonce: 'a'.repeat(64), owner_key: agentSecrets.AGENT_OWNER_KEY }, { Origin: 'https://evil.invalid' })).status, 403);
    const review = await h.review(path); assert.match(review.content, /Confirm the exact change/); assert.ok(!review.content.includes('"accountId": "SIMULATION"'));
    const applied = await Promise.all([review.confirm(), review.confirm()]); assert.equal(applied.filter(r => r.status === 200).length, 1);
    const after = await h.engine.config(); assert.equal(after.revision, before.revision + 1); assert.equal(after.paused, true); assert.equal(after.liveEnabled, false); assert.deepEqual(after.strategySettings.quantities, { SPX: 2, RUT: 1 });
    assert.equal(JSON.parse((await h.call('tradebot_proposal_status', { proposalId })).result.content[0]!.text).state, 'DONE');
    assert.equal((await h.call('tradebot_propose_settings', { expectedRevision: before.revision, settings: before.strategySettings })).result.isError, true);
  } finally { h.store.close(); }
});

test('stale/rescinded approval cannot resume, and activation cannot bypass preflight', async () => {
  const h = await fixture();
  try {
    assert.equal((await h.call('tradebot_propose_activation')).result.isError, true);
    await h.call('tradebot_pause'); assert.equal((await h.engine.config()).paused, true);
    const proposed = await h.call('tradebot_propose_resume'); const path = new URL(JSON.parse(proposed.result.content[0]!.text).ownerReviewUrl).pathname;
    const review = await h.review(path); await h.call('tradebot_pause');
    assert.equal((await review.confirm()).status, 400); assert.equal((await h.engine.config()).paused, true);
    const newer = await h.call('tradebot_propose_resume'); const newerPath = new URL(JSON.parse(newer.result.content[0]!.text).ownerReviewUrl).pathname;
    const next = await h.review(newerPath); await h.form('/agent/revoke', { token: h.tokens.refresh_token });
    assert.equal((await next.confirm()).status, 400); assert.equal((await h.engine.config()).paused, true);
  } finally { h.store.close(); }
});

test('backup excludes connector grants and private approval capabilities', async () => {
  const h = await fixture(); const restored = new LocalStore(':memory:');
  try {
    const archive = await backup(h.store, secrets.controlToken); await restore(restored, secrets.controlToken, archive);
    assert.equal((await restored.atomic(tx => tx.list({ prefix: 'agent:' }))).size, 0);
  } finally { restored.close(); h.store.close(); }
});
