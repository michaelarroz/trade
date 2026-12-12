import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { Client, StreamableHTTPClientTransport, UnauthorizedError, auth,
  type OAuthClientProvider, type StoredOAuthClientInformation, type StoredOAuthTokens,
  type OAuthDiscoveryState, type FetchLike, type CallToolResult } from '@modelcontextprotocol/client';

// Independent protocol client, real Worker/SQLite, synthetic credentials only.
// All HTTP is intercepted here; no request may reach a broker or external site.
test('official MCP client discovers OAuth, links, calls tools and disconnects a paused bot', async () => {
  const site = 'https://simulation.invalid';
  const callback = 'https://client.example.test/oauth/callback';
  const owner = 'synthetic-owner-key-for-sdk-acceptance-000000';
  const mf = new Miniflare({ modules: true, scriptPath: 'dist/worker.mjs', compatibilityDate: '2026-07-01',
    durableObjects: { COORDINATOR: { className: 'CoordinatorObject', useSQLite: true } },
    bindings: { CONTROL_TOKEN: 'synthetic-control-token-for-sdk-acceptance-0000',
      AGENT_ORIGIN: site, AGENT_OWNER_KEY: owner, AGENT_REDIRECT_URIS: JSON.stringify([callback]) } });
  const requests: string[] = [];
  const localFetch: FetchLike = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, site, 'No external HTTP is allowed in this test');
    requests.push(`${request.method} ${url.pathname}`);
    const requestHeaders: Record<string, string> = {};
    request.headers.forEach((value, name) => { requestHeaders[name] = value; });
    const response = await mf.dispatchFetch(request.url, { method: request.method, headers: requestHeaders,
      redirect: 'manual', ...(request.body ? { body: await request.arrayBuffer() } : {}) });
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, name) => { responseHeaders[name] = value; });
    return new Response([204, 304].includes(response.status) ? null : await response.arrayBuffer(),
      { status: response.status, headers: responseHeaders });
  };
  const clients = new Map<string, StoredOAuthClientInformation>();
  let tokens: StoredOAuthTokens | undefined;
  let discovery: OAuthDiscoveryState | undefined;
  let verifier = '';
  let authorizeUrl: URL | undefined;
  const state = 'synthetic-callback-csrf-state';
  const provider: OAuthClientProvider = {
    redirectUrl: callback,
    clientMetadata: { client_name: 'Independent test client', redirect_uris: [callback],
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], scope: 'bot:read bot:manage offline_access' },
    clientInformation: ctx => clients.get(ctx?.issuer ?? site),
    saveClientInformation: (info, ctx) => { clients.set(ctx?.issuer ?? site, info); },
    tokens: () => tokens,
    saveTokens: value => { tokens = value; },
    state: () => state,
    saveDiscoveryState: value => { discovery = value; },
    discoveryState: () => discovery,
    saveCodeVerifier: value => { verifier = value; },
    codeVerifier: () => verifier,
    redirectToAuthorization: url => { authorizeUrl = url; },
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(site + '/mcp'), { authProvider: provider, fetch: localFetch });
  const client = new Client({ name: 'tradebot-acceptance', version: '1.0.0' });
  const decode = (result: CallToolResult) => {
    assert.ok(!result.isError, JSON.stringify(result));
    const text = result.content.find(item => item.type === 'text');
    assert.ok(text && text.type === 'text');
    return JSON.parse(text.text);
  };
  const consentAndExchange = async (connection: StreamableHTTPClientTransport) => {
    assert.ok(authorizeUrl);
    assert.equal(authorizeUrl.origin, site);
    const consent = await localFetch(authorizeUrl);
    assert.equal(consent.status, 200);
    const nonce = (await consent.text()).match(/name="nonce" value="([a-f0-9]+)"/)?.[1];
    assert.ok(nonce);
    // This is synthetic test consent, never an approval on behalf of a member.
    const authorized = await localFetch(site + '/agent/authorize', { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: site, Cookie: `__Host-tradebot-review=${nonce}` },
      body: new URLSearchParams({ nonce, owner_key: owner }) });
    assert.equal(authorized.status, 303);
    const returned = new URL(authorized.headers.get('location')!);
    assert.equal(returned.origin + returned.pathname, callback);
    assert.equal(returned.searchParams.get('state'), state);
    await connection.finishAuth(returned.searchParams);
  };
  try {
    const first = transport();
    await assert.rejects(client.connect(first), UnauthorizedError);
    await consentAndExchange(first);
    const connected = transport();
    await client.connect(connected);
    const catalog = await client.listTools();
    assert.ok(catalog.tools.some(tool => tool.name === 'tradebot_status'));
    assert.ok(!catalog.tools.some(tool => /place_order|deploy|shell/.test(tool.name)));
    const initial = decode(await client.callTool({ name: 'tradebot_status', arguments: {} }));
    assert.equal(initial.config.paused, true);
    assert.equal(initial.config.liveEnabled, false);
    assert.equal(initial.config.accountId, null);
    const readOnlyDenied = await client.callTool({ name: 'tradebot_pause', arguments: {} });
    assert.equal(readOnlyDenied.isError, true);
    assert.ok(readOnlyDenied._meta?.['mcp/www_authenticate']);
    // Hosts such as ChatGPT use the tool's scope challenge to obtain new consent.
    // Refreshing an existing read-only token must not silently widen its scope.
    assert.equal(await auth(provider, { serverUrl: site + '/mcp', fetchFn: localFetch,
      scope: 'bot:read bot:manage offline_access', forceReauthorization: true }), 'REDIRECT');
    await consentAndExchange(connected);
    const proposed = decode(await client.callTool({ name: 'tradebot_propose_settings', arguments: {
      expectedRevision: initial.config.revision,
      settings: { ...initial.config.strategySettings, quantities: { SPX: 1, RUT: 0 } },
    } }));
    assert.equal(proposed.applied, false);
    const pending = decode(await client.callTool({ name: 'tradebot_proposal_status', arguments: { proposalId: proposed.proposalId } }));
    assert.equal(pending.state, 'PENDING');
    const unchanged = decode(await client.callTool({ name: 'tradebot_status', arguments: {} }));
    assert.deepEqual(unchanged.config, initial.config);
    const oldRefresh = tokens!.refresh_token;
    assert.equal(await auth(provider, { serverUrl: site + '/mcp', fetchFn: localFetch }), 'AUTHORIZED');
    assert.notEqual(tokens!.refresh_token, oldRefresh);
    assert.ok(tokens!.scope?.includes('bot:manage'));
    decode(await client.callTool({ name: 'tradebot_pause', arguments: {} }));
    const disconnected = decode(await client.callTool({ name: 'tradebot_disconnect', arguments: {} }));
    assert.equal(disconnected.disconnected, true);
    const denied = await localFetch(site + '/mcp', { headers: { Authorization: `Bearer ${tokens!.access_token}` } });
    assert.equal(denied.status, 401);
    assert.ok(requests.includes('POST /agent/register'));
    assert.ok(requests.includes('GET /.well-known/oauth-protected-resource'));
    assert.ok(requests.includes('POST /agent/token'));
  } finally { await client.close(); await mf.dispose(); }
});
