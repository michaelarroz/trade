import { z } from 'zod';
import type { Coordinator } from '../coordinator.js';
import { control, type Command } from '../control.js';
import { configSchema, masked, requireThat, safeError, type Config } from '../model.js';
import { overnightSettingsSchema } from '../strategies/overnight-settings.js';
import { digest, readBounded } from '../providers/alert-api.js';
import type { Tx } from '../storage.js';
import { historyQuery } from '../alert-history.js';

export interface AgentSecrets {
  AGENT_ORIGIN?: string;
  AGENT_OWNER_KEY?: string;
  AGENT_REDIRECT_URIS?: string;
}
const scopes = ['bot:read', 'bot:manage'] as const;
const protocols = ['2025-11-25', '2025-06-18', '2025-03-26'];
const empty = z.object({}).strict();
const settingsInput = z.object({ expectedRevision: z.number().int().positive(), settings: overnightSettingsSchema }).strict();
const intentInput = z.object({ intentId: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const proposalInput = z.object({ proposalId: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const tools = [
  ['tradebot_alert_history', 'Read permanent incoming alert notifications and observed full feed versions, including SKIP. Use nextCursor as after to read further pages. Historical records are not permission to trade or replay alerts.', historyQuery, true],
  ['tradebot_status', 'Read bot status, masked account, settings, readiness and persistent fill/buying-power notices. Use before proposing changes. Notices are read on request; this tool does not subscribe to automatic notifications.', empty, true],
  ['tradebot_working_orders', 'Read recorded bot-owned working orders, including uncertain outcomes. These are not a fresh broker position check.', empty, true],
  ['tradebot_fills', 'Read recorded fill prices, contract quantities, symbols, broker and masked account. Quantities count four-leg spreads. Simulation is labeled; unknown prices remain unknown. Submitted limits are not fill prices.', empty, true],
  ['tradebot_diagnostics', 'Read runtime diagnostics, persistent fill/buying-power notices and pending-work counts.', empty, true],
  ['tradebot_proposal_status', 'Read the state of a proposal created by this connection. APPLYING or FAILED is not permission to retry. Expired proposals require a fresh review.', proposalInput, true],
  ['tradebot_pause', 'Pause new entries immediately when the member asks. Does not cancel working orders or close positions; recovery and deadline cancellation continue.', empty, false],
  ['tradebot_deactivate', 'Disable live activation when the member asks. Does not close positions or cancel all working orders.', empty, false],
  ['tradebot_disconnect', 'Revoke only this agent connection when the member asks. This does not pause the bot or close positions; pause first if requested.', empty, false],
  ['tradebot_propose_settings', 'Propose member-chosen strategy quantities, pricing and timing. Returns an owner review link; never applies settings itself. Applying pauses trading and revokes activation.', settingsInput, false],
  ['tradebot_propose_resume', 'Prepare an owner review link to resume the existing configuration. Does not enable live trading or bypass readiness.', empty, false],
  ['tradebot_propose_activation', 'Check current preflight and prepare live activation for owner review. Does not activate or submit an order. Never use without the member requesting activation review.', empty, false],
  ['tradebot_propose_cancel', 'Prepare owner review of cancellation for one known bot-owned intent. Cancellation is not confirmed until broker reconciliation; filled positions are not closed.', intentInput, false],
] as const;

export const agentToolDefinitions = tools.map(([name, description, schema, readOnly]) => ({
  name, description, inputSchema: z.toJSONSchema(schema),
  annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: readOnly || ['tradebot_pause', 'tradebot_deactivate'].includes(name), openWorldHint: !readOnly },
  securitySchemes: [{ type: 'oauth2', scopes: readOnly || name === 'tradebot_disconnect' ? ['bot:read'] : ['bot:read', 'bot:manage'] }],
}));
const instructions = 'You manage the member’s own Open Source Tradebot installation. Use validated provider configuration as a proposal for one plain-language member review; preserve prior choices and never invent missing quantities, timing, pricing or accounts. Use status before changes. Proposals require the owner to open a private review link and approve; you cannot approve for them. Never request broker keys or the owner key in chat. Pause does not close positions. Report broker-confirmed insufficient-buying-power rejection notices and ask whether the member wants to review quantities; never resize or retry automatically. Report fills with actual price, quantity and masked account; submitted limits and acknowledgements are not fills. Recorded fills may be synthetic. Notice cursors identify updates but do not enable push delivery. Confirm real orders directly with the broker. Only Overnight Options is live-capable.';
type RecordData = { expires: number; epoch: string; kind: string; [key: string]: unknown };
type Grant = RecordData & { client: string; resource: string; scope: string; family: string };
type Review = { action: string; current: Config; proposed?: Config; intentId?: string; order?: unknown; preflight?: unknown };
type Pending = RecordData & { command: Command; review: Review; revision: number; family: string; state: 'PENDING' | 'APPLYING' | 'DONE' | 'FAILED'; result?: unknown };
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" };
function json(value: unknown, status = 200, extra: Record<string, string> = {}) { return Response.json(value, { status, headers: { ...headers, ...extra } }); }
function page(title: string, content: string, extra: Record<string, string> = {}, status = 200) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Open Source Tradebot</title><style>:root{color-scheme:dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0a0a0c;color:#f5f5f7}body{max-width:640px;margin:48px auto;padding:0 22px;line-height:1.6}h1{font-size:30px;line-height:1.15}p{color:#b7b7bf}a{color:#82b7ff}input,button{font:inherit;box-sizing:border-box;width:100%;min-height:48px;border-radius:12px;padding:12px;margin:8px 0 20px}input{background:#141416;color:white;border:1px solid #45454e}button{background:#0064d8;color:white;border:0;cursor:pointer}a:focus-visible,input:focus-visible,button:focus-visible{outline:2px solid #82b7ff;outline-offset:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#141416;padding:18px;border-radius:12px;font-size:13px}code{overflow-wrap:anywhere}label{display:block}small{color:#a1a1aa}</style><body><p>Open Source Tradebot · Your installation</p><h1>${escape(title)}</h1>${content}<p><small>Independent software. No financial advice. You control your bot and are responsible for execution, sizing and all trades in your accounts.</small></p></body></html>`,
    // no-referrer makes native form POSTs send Origin: null. Preserve the
    // origin for CSRF validation without forwarding paths or OAuth queries.
    { status, headers: { ...headers, 'Referrer-Policy': 'strict-origin', 'Content-Type': 'text/html; charset=utf-8', ...extra } });
}
function ownerForm(action: string, nonce: string, label: string) {
  return `<form method="post" action="${escape(action)}"><input type="hidden" name="nonce" value="${nonce}"><label for="owner-key">Your private owner key</label><input id="owner-key" type="password" name="owner_key" required minlength="32" maxlength="256" autocomplete="current-password"><p>Enter this only on your own bot’s address. Never share it with an agent or paste it in chat.</p><button type="submit">${escape(label)}</button></form>`;
}
function settingRows(c: Config): [string, string][] {
  const s = c.strategySettings, pricing = s.pricing;
  return [['Mode', c.mode === 'LIVE' ? 'Live trading' : 'Simulation'], ['Broker', c.broker === 'tradier' ? 'Tradier' : 'tastytrade'], ['Account', c.accountId ?? 'Not selected'],
    ['Trading', c.paused ? 'Paused' : 'Running'], ['Live activation', c.liveEnabled ? 'Enabled' : 'Disabled'],
    ['SPX base quantity', String(s.quantities.SPX)], ['RUT base quantity', String(s.quantities.RUT)], ['Allowed levels', s.supportedLevels.join(', ')],
    ['Order pricing', pricing.kind === 'MARKET' ? 'Market order — no guaranteed minimum credit' : pricing.kind === 'UNSET' ? 'Not configured' : `Credit ladder: start ${pricing.start}, reduce by ${pricing.decrement} every ${pricing.intervalSeconds} seconds; minimum SPX ${pricing.floors.SPX}, RUT ${pricing.floors.RUT}`],
    ['Timing (minutes relative to market close)', s.timing ? `Window opens ${s.timing.openMinutesAfterClose}; enter ${s.timing.entryMinutesAfterClose}; cancel ${s.timing.cancelMinutesAfterClose}. Negative values mean before close.` : 'Not configured']];
}
function reviewMarkup(review: Review) {
  const current = settingRows(review.current);
  const list = (rows: [string, string][]) => `<dl>${rows.map(([label, value]) => `<dt><strong>${escape(label)}</strong></dt><dd style="margin:0 0 16px;color:#b7b7bf">${escape(value)}</dd>`).join('')}</dl>`;
  const context = `<p>${escape(review.current.broker === 'tradier' ? 'Tradier' : 'tastytrade')} · Account ${escape(review.current.accountId ?? 'not selected')} · ${escape(review.current.mode)}</p>`;
  if (review.proposed) {
    const changed = settingRows(review.proposed).filter(([label, value]) => current.find(([key]) => key === label)?.[1] !== value);
    return context + `<h2>What will change</h2>${changed.length ? changed.map(([label, value]) => `<h3>${escape(label)}</h3><p>Current: ${escape(current.find(([key]) => key === label)?.[1] ?? '')}<br>Proposed: <strong>${escape(value)}</strong></p>`).join('') : '<p>No setting values change. Saving still pauses trading and revokes activation.</p>'}<details><summary>Review all proposed settings</summary>${list(settingRows(review.proposed))}</details>`;
  }
  const action = review.action === 'activate-live' ? 'Enable live trading' : review.action === 'resume' ? 'Resume this configuration' : 'Request cancellation of this bot-owned order';
  return context + `<h2>${action}</h2>${list(current)}${review.preflight ? `<h2>Setup connection checks</h2><p>Enabling allows future eligible trades. Order checks run when an alert is processed; these checks are not order previews or fills.</p><pre>${escape(JSON.stringify(review.preflight, null, 2))}</pre>` : ''}${review.order ? `<h2>Recorded order to cancel</h2><pre>${escape(JSON.stringify(review.order, null, 2))}</pre>` : ''}`;
}
function origin(value: string) {
  const u = new URL(value);
  requireThat(u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && u.pathname === '/' && (!u.port || u.port === '443'), 'INVALID_AGENT_ORIGIN');
  return u.origin;
}
export function validateAgentSettings(secrets: AgentSecrets) {
  const site = origin(secrets.AGENT_ORIGIN ?? '');
  requireThat((secrets.AGENT_OWNER_KEY?.length ?? 0) >= 32 && (secrets.AGENT_OWNER_KEY?.length ?? 0) <= 256, 'AGENT_OWNER_KEY_REQUIRED');
  const redirects = z.array(z.string().url().max(2048)).min(1).max(20).parse(JSON.parse(secrets.AGENT_REDIRECT_URIS ?? ''));
  for (const uri of redirects) { const u = new URL(uri); requireThat(u.protocol === 'https:' && !u.username && !u.password && !u.hash && (!u.port || u.port === '443'), 'INVALID_AGENT_REDIRECT'); }
  requireThat(new Set(redirects).size === redirects.length, 'DUPLICATE_AGENT_REDIRECT');
  return { site, redirects };
}
function fields(raw: string) {
  const p = new URLSearchParams(raw); const result: Record<string, string> = {};
  for (const [k, v] of p) { requireThat(!(k in result), 'DUPLICATE_PARAMETER'); result[k] = v; }
  return result;
}
async function equal(a: string, b: string) {
  const [x, y] = await Promise.all([digest(a), digest(b)]); let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return difference === 0;
}
async function challenge(verifier: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function isAgentPath(path: string) { return path === '/mcp' || path.startsWith('/agent/') || path.startsWith('/.well-known/oauth-'); }

export async function handleAgentRequest(request: Request, engine: Coordinator, secrets: AgentSecrets, now = Date.now()): Promise<Response> {
  if (!secrets.AGENT_ORIGIN || !secrets.AGENT_OWNER_KEY || !secrets.AGENT_REDIRECT_URIS) return json({ error: 'NOT_FOUND' }, 404);
  let site: string;
  try { site = validateAgentSettings(secrets).site; } catch { return json({ error: 'AGENT_CONNECTION_NOT_CONFIGURED' }, 503); }
  const resource = `${site}/mcp`;
  const redirects = validateAgentSettings(secrets).redirects;
  const url = new URL(request.url);
  if (url.origin !== site || (request.headers.has('Origin') && request.headers.get('Origin') !== site)) return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403);
  const epoch = await digest(JSON.stringify([site, secrets.AGENT_OWNER_KEY, redirects]));
  const key = async (value: string) => `agent:${await digest(value)}`;
  const get = async <T extends RecordData>(tx: Tx, value: string): Promise<T> => {
    const v = await tx.get<T>(await key(value));
    requireThat(v && v.epoch === epoch && v.expires > now, 'AGENT_RECORD_EXPIRED'); return v;
  };
  const capacity = async (tx: Tx, slots = 1) => {
    const entries = await tx.list<RecordData>({ prefix: 'agent:' });
    let count = 0;
    for (const [k, v] of entries) { if (v.expires <= now || v.epoch !== epoch) await tx.delete(k); else count++; }
    requireThat(count + slots <= 1024, 'AGENT_CAPACITY_REACHED');
  };
  const put = async (value: string, data: Omit<RecordData, 'epoch'>) => engine.store.atomic(async tx => {
    await capacity(tx);
    await tx.put(await key(value), { ...data, epoch });
  });
  const unauthorized = () => json({ error: 'UNAUTHORIZED' }, 401, { 'WWW-Authenticate': `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource", scope="bot:read"` });
  const grant = async (): Promise<Grant> => {
    const auth = request.headers.get('authorization') ?? ''; requireThat(/^Bearer [a-f0-9]{64}$/.test(auth), 'UNAUTHORIZED');
    return engine.store.atomic(async tx => {
      const g = await get<Grant>(tx, auth.slice(7)); requireThat(g.kind === 'access' && g.resource === resource, 'UNAUTHORIZED');
      const family = await get(tx, g.family); requireThat(!family.revoked, 'UNAUTHORIZED'); return g;
    });
  };
  const cookieName = '__Host-tradebot-review';
  const cookieHeader = (nonce: string) => ({ 'Set-Cookie': `${cookieName}=${nonce}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600` });
  const owner = async () => {
    requireThat(request.headers.get('Origin') === site, 'ORIGIN_NOT_ALLOWED');
    requireThat(request.headers.get('content-type')?.split(';')[0] === 'application/x-www-form-urlencoded', 'FORM_REQUIRED');
    const f = fields(await readBounded(request, 8192));
    const cookie = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    requireThat(f.nonce && cookie === f.nonce && /^[a-f0-9]{64}$/.test(f.nonce), 'REVIEW_BROWSER_MISMATCH');
    const valid = await equal(f.owner_key ?? '', secrets.AGENT_OWNER_KEY!);
    await engine.store.atomic(async tx => {
      const k = 'agent:owner-attempts'; const old = await tx.get<RecordData>(k);
      const attempts = old?.epoch === epoch && old.expires > now ? Number(old.attempts) : 0;
      requireThat(attempts < 10, 'OWNER_TRY_LATER');
      await tx.put(k, { kind: 'rate', epoch, expires: now + 10 * 60_000, attempts: valid ? 0 : attempts + 1 });
    });
    requireThat(valid, 'OWNER_AUTHENTICATION_FAILED'); return f;
  };
  try {
    if (url.pathname === '/.well-known/oauth-protected-resource' && request.method === 'GET') return json({ resource, authorization_servers: [site], scopes_supported: scopes });
    if (url.pathname === '/.well-known/oauth-authorization-server' && request.method === 'GET') return json({ issuer: site,
      authorization_endpoint: `${site}/agent/authorize`, token_endpoint: `${site}/agent/token`, registration_endpoint: `${site}/agent/register`, revocation_endpoint: `${site}/agent/revoke`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], scopes_supported: [...scopes, 'offline_access'], authorization_response_iss_parameter_supported: true });
    if (url.pathname === '/agent/manifest.json' && request.method === 'GET') return json({ name: 'Open Source Tradebot', mcp: resource, http: `${site}/agent/api`,
      instructions, tools: agentToolDefinitions, ownerApproval: 'Settings, resume, activation and cancellation require private owner approval. No arbitrary-order, credential, deployment or account-selection tools.' });
    if (url.pathname === '/agent/openapi.json' && request.method === 'GET') return json({ openapi: '3.1.0', info: { title: 'Personal Tradebot Agent API', version: '1.0.0' }, servers: [{ url: site }],
      paths: { '/agent/api': { post: { operationId: 'callTradebotTool', description: instructions,
        security: [{ memberOAuth: ['bot:read'] }], requestBody: { required: true, content: { 'application/json': { schema: { oneOf: agentToolDefinitions.map(t => ({ type: 'object', required: ['name', 'arguments'], additionalProperties: false, properties: { name: { const: t.name }, arguments: t.inputSchema } })) } } } },
        responses: { '200': { description: 'Tool result; a proposal link is not an applied change.' }, '400': { description: 'Invalid arguments or blocked operation.' }, '401': { description: 'OAuth connection required.' }, '403': { description: 'Origin rejected or management scope required.' } } } } },
      components: { securitySchemes: { memberOAuth: { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: `${site}/agent/authorize`, tokenUrl: `${site}/agent/token`, scopes: { 'bot:read': 'Read masked bot state', 'bot:manage': 'Pause/deactivate, disconnect, and propose owner-reviewed changes' } } } } } } });
    requireThat(!url.search || url.pathname === '/agent/authorize', 'QUERY_NOT_ALLOWED');
    if (url.pathname === '/agent/register' && request.method === 'POST') {
      const r = z.object({ redirect_uris: z.array(z.string()).min(1).max(20), client_name: z.string().max(100).optional(),
        token_endpoint_auth_method: z.literal('none').optional(), grant_types: z.array(z.enum(['authorization_code', 'refresh_token'])).optional(), response_types: z.array(z.literal('code')).optional() }).strip().parse(JSON.parse(await readBounded(request, 8192)));
      // Optional RFC 7591 presentation metadata is ignored, never fetched or used for authorization.
      requireThat(r.redirect_uris.every(v => redirects.includes(v)) && new Set(r.redirect_uris).size === r.redirect_uris.length, 'REDIRECT_NOT_APPROVED');
      const client = `client-${await digest(JSON.stringify([...r.redirect_uris].sort()))}`;
      // Only exact owner-allowlisted redirects may register; no remote metadata fetch or arbitrary redirect.
      await put(client, { kind: 'client', redirects: r.redirect_uris, expires: now + 365 * 86400_000 });
      return json({ client_id: client, redirect_uris: r.redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, 201);
    }
    if (url.pathname === '/agent/authorize' && request.method === 'GET') {
      const p = z.object({ response_type: z.literal('code'), client_id: z.string().max(100), redirect_uri: z.string().max(2048), state: z.string().min(1).max(2048),
        code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/), code_challenge_method: z.literal('S256'), resource: z.literal(resource), scope: z.string().max(100).default('bot:read') }).strip().parse(fields(url.search.slice(1)));
      const requested = p.scope.split(' '); requireThat(requested.some(s => s === 'bot:read' || s === 'bot:manage') && requested.every(s => [...scopes, 'offline_access'].includes(s as typeof scopes[number])), 'INVALID_SCOPE');
      await engine.store.atomic(async tx => { const c = await get(tx, p.client_id); requireThat(c.kind === 'client' && (c.redirects as string[]).includes(p.redirect_uri), 'REDIRECT_NOT_APPROVED'); });
      const nonce = token(); await put(nonce, { ...p, kind: 'consent', expires: now + 600_000 });
      return page('Connect your agent', `<p>You are granting this agent access to your own bot. The agent provider will receive tool results, including masked account details, settings and recorded trades. Broker credentials and your owner key are never returned.</p><p>Return address: <code>${escape(p.redirect_uri)}</code></p><p>Permissions: <strong>${escape(p.scope)}</strong>. Management permits pausing and deactivation, and proposing changes for your separate approval.</p>${ownerForm('/agent/authorize', nonce, 'Authorize this connection')}`, cookieHeader(nonce));
    }
    if (url.pathname === '/agent/authorize' && request.method === 'POST') {
      const f = await owner(); const code = token();
      const p = await engine.store.atomic(async tx => {
        const p = await get(tx, f.nonce!); requireThat(p.kind === 'consent', 'INVALID_CONSENT');
        await tx.delete(await key(f.nonce!)); await tx.put(await key(code), { ...p, kind: 'code', expires: now + 120_000 }); return p;
      });
      const target = new URL(p.redirect_uri as string); target.searchParams.set('code', code); target.searchParams.set('state', p.state as string); target.searchParams.set('iss', site);
      if (request.headers.get('Accept')?.split(',').some(value => value.trim().split(';')[0] === 'text/html')) {
        // Chrome applies the consent form's form-action policy to 303 redirects.
        // Finish that same-origin POST with a document, then navigate to the
        // already validated callback. Keep form-action 'self' and scripts off.
        const destination = escape(target.toString());
        return page('Returning to your agent', `<meta http-equiv="refresh" content="0;url=${destination}"><p>Authorization accepted. Returning to your agent.</p><p><a href="${destination}">Continue to your agent</a></p>`, { 'Referrer-Policy': 'no-referrer' });
      }
      return new Response(null, { status: 303, headers: { ...headers, Location: target.toString() } });
    }
    if (url.pathname === '/agent/token' && request.method === 'POST') {
      const p = fields(await readBounded(request, 8192)); requireThat(p.resource === resource && p.client_id, 'INVALID_RESOURCE_OR_CLIENT');
      const access = token(), refresh = token(); const newFamily = token();
      const result = await engine.store.atomic(async tx => {
        await capacity(tx, 3);
        let g: Grant;
        if (p.grant_type === 'authorization_code') {
          const c = await get(tx, p.code ?? ''); requireThat(c.kind === 'code' && c.client_id === p.client_id && c.redirect_uri === p.redirect_uri, 'INVALID_GRANT');
          requireThat(/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier ?? '') && await challenge(p.code_verifier!) === c.code_challenge, 'INVALID_PKCE');
          await tx.delete(await key(p.code!));
          g = { kind: 'access', epoch, client: p.client_id!, resource, scope: c.scope as string, family: newFamily, expires: now + 3600_000 };
          await tx.put(await key(newFamily), { kind: 'family', epoch, expires: now + 30 * 86400_000, revoked: false });
        } else {
          requireThat(p.grant_type === 'refresh_token', 'UNSUPPORTED_GRANT_TYPE');
          g = await get<Grant>(tx, p.refresh_token ?? ''); requireThat(g.kind === 'refresh' && g.client === p.client_id && g.resource === resource, 'INVALID_GRANT');
          const family = await get(tx, g.family); requireThat(!family.revoked, 'INVALID_GRANT');
          if (g.used) { await tx.put(await key(g.family), { ...family, revoked: true }); return null; }
          await tx.put(await key(p.refresh_token!), { ...g, used: true, expires: Math.min(g.expires, now + 600_000) });
        }
        const family = await get(tx, g.family);
        const expiry = Math.min(now + 3600_000, family.expires);
        await tx.put(await key(access), { ...g, kind: 'access', used: false, expires: expiry });
        await tx.put(await key(refresh), { ...g, kind: 'refresh', used: false, expires: family.expires });
        return { access_token: access, token_type: 'Bearer', expires_in: Math.floor((expiry - now) / 1000), refresh_token: refresh, scope: g.scope };
      });
      return result ? json(result) : json({ error: 'invalid_grant' }, 400);
    }
    if (url.pathname === '/agent/revoke' && request.method === 'POST') {
      const p = fields(await readBounded(request, 8192));
      await engine.store.atomic(async tx => {
        const g = await tx.get<Grant>(await key(p.token ?? '')); if (!g || g.epoch !== epoch || !['access', 'refresh'].includes(g.kind)) return;
        const family = await tx.get<RecordData>(await key(g.family)); if (family) await tx.put(await key(g.family), { ...family, revoked: true });
      }); return json({ revoked: true });
    }
    if (url.pathname.startsWith('/agent/review/')) {
      const id = url.pathname.slice('/agent/review/'.length); requireThat(/^[a-f0-9]{64}$/.test(id), 'REVIEW_NOT_FOUND');
      if (request.method === 'GET') {
        // No proposal data is revealed by a link. Authentication precedes the private review.
        const nonce = token(); await put(nonce, { kind: 'review-login', proposal: id, expires: now + 600_000 });
        return page('Review a proposed change', `<p>Sign in to view the exact proposed change. Opening this link does not approve or apply anything.</p>${ownerForm(url.pathname, nonce, 'View private review')}`, cookieHeader(nonce));
      }
      if (request.method === 'POST') {
        const f = await owner();
        const outcome = await engine.store.atomic(async tx => {
          const session = await get(tx, f.nonce!); requireThat(session.proposal === id && ['review-login', 'review-confirm'].includes(session.kind), 'INVALID_REVIEW');
          const proposal = await get<Pending>(tx, id); requireThat(proposal.kind === 'proposal', 'INVALID_PROPOSAL');
          const family = await get(tx, proposal.family); requireThat(!family.revoked, 'CONNECTION_REVOKED');
          requireThat(proposal.state === 'PENDING', 'PROPOSAL_ALREADY_CLAIMED');
          await tx.delete(await key(f.nonce!));
          if (session.kind === 'review-login') {
            const next = token(); await tx.put(await key(next), { kind: 'review-confirm', proposal: id, epoch, expires: now + 600_000 });
            return { proposal, next };
          }
          requireThat((await tx.get<{ revision: number }>('config'))?.revision === proposal.revision, 'STALE_PROPOSAL');
          await tx.put(await key(id), { ...proposal, state: 'APPLYING' }); return { proposal, next: null };
        });
        if (outcome.next) {
          return page('Confirm the exact change', `<p>This affects your own bot. Settings changes pause trading and revoke live activation; they do not change existing positions. Resume and activation can allow future automated orders.</p>${reviewMarkup(outcome.proposal.review)}${ownerForm(url.pathname, outcome.next, outcome.proposal.command.command === 'activate-live' ? 'Enable live trading' : 'Approve this exact change')}`, cookieHeader(outcome.next));
        }
        try {
          let command = outcome.proposal.command;
          if (command.command === 'cancel') {
            const intentId = command.intentId;
            const found = (await engine.snapshot()).intents;
            const matches = await Promise.all(found.map(async i => ({ id: i.id, hash: await digest(i.id) })));
            const match = matches.find(i => i.hash === intentId); requireThat(match, 'BOT_INTENT_NOT_FOUND'); command = { ...command, intentId: match.id };
          }
          let result: unknown;
          if (command.command === 'resume') { const changed = await engine.pause(false, outcome.proposal.revision); result = { ...changed, accountId: masked(changed.accountId) }; }
          else result = await control(engine, command);
          await engine.store.atomic(async tx => { const p = await get<Pending>(tx, id); await tx.put(await key(id), { ...p, state: 'DONE', result }); });
          const message = command.command === 'configure' ? 'Your settings are saved. Trading is paused and live activation is disabled. Existing positions have not been changed.' : command.command === 'cancel' ? 'Cancellation has been queued. It is not yet confirmed by the broker; filled positions remain open.' : command.command === 'activate-live' ? 'Live trading is enabled for the reviewed configuration.' : 'Your existing configuration has resumed.';
          return page('Change applied', `<p>${message}</p><p>Ask your connected agent to read the current status. Check real orders and positions directly with your broker.</p>`);
        } catch (e) {
          await engine.store.atomic(async tx => { const p = await get<Pending>(tx, id); await tx.put(await key(id), { ...p, state: 'FAILED', result: { error: safeError(e) } }); });
          return page('Change not confirmed', `<p>${escape(safeError(e))}. Check status before preparing a new request. This proposal cannot be retried.</p>`, {}, 409);
        }
      }
      return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
    }
    if (url.pathname === '/mcp' || url.pathname === '/agent/api') {
      let g: Grant; try { g = await grant(); } catch { return unauthorized(); }
      if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
      requireThat(request.headers.get('content-type')?.split(';')[0] === 'application/json', 'JSON_REQUIRED');
      if (url.pathname === '/mcp') {
        requireThat((request.headers.get('accept') ?? '').includes('application/json') && (request.headers.get('accept') ?? '').includes('text/event-stream'), 'MCP_ACCEPT_REQUIRED');
        const version = request.headers.get('mcp-protocol-version'); requireThat(!version || protocols.includes(version), 'UNSUPPORTED_PROTOCOL_VERSION');
      }
      const call = async (name: string, args: unknown) => {
        const definition = tools.find(t => t[0] === name); requireThat(definition, 'UNKNOWN_AGENT_TOOL'); definition[2].parse(args);
        requireThat(g.scope.split(' ').includes('bot:manage') || (definition[3] || name === 'tradebot_disconnect') && g.scope.split(' ').includes('bot:read'), 'INSUFFICIENT_SCOPE');
        if (name === 'tradebot_alert_history') return control(engine, { command: 'alert-history', ...historyQuery.parse(args) });
        if (name === 'tradebot_proposal_status') {
          const { proposalId } = proposalInput.parse(args);
          return engine.store.atomic(async tx => { const p = await get<Pending>(tx, proposalId); requireThat(p.kind === 'proposal' && p.family === g.family, 'PROPOSAL_NOT_OWNED');
            return { state: p.state, expiresAt: new Date(p.expires).toISOString(), result: p.result ?? null, automaticRetryAllowed: false }; });
        }
        if (name === 'tradebot_disconnect') {
          await engine.store.atomic(async tx => { const family = await get(tx, g.family); await tx.put(await key(g.family), { ...family, revoked: true }); });
          return { disconnected: true, pausedByThisAction: false, next: 'This connection is revoked. Your runtime continues under its existing settings.' };
        }
        const reads: Record<string, string> = { tradebot_status: 'status', tradebot_working_orders: 'working-orders', tradebot_fills: 'fills', tradebot_diagnostics: 'diagnostics', tradebot_pause: 'pause', tradebot_deactivate: 'deactivate-live' };
        if (reads[name]) return control(engine, { command: reads[name] });
        const config = await engine.config(); let command: Command; let evidence: unknown; let order: unknown;
        if (name === 'tradebot_propose_settings') { const input = settingsInput.parse(args); requireThat(config.revision === input.expectedRevision, 'STALE_CONFIGURATION');
          command = { command: 'configure', expectedRevision: input.expectedRevision, config: configSchema.parse({ ...config, strategySettings: input.settings, paused: true, liveEnabled: false }) };
        } else if (name === 'tradebot_propose_activation') {
          const proposal = await engine.prepareLive(); evidence = proposal; command = { command: 'activate-live', proposalId: proposal.proposalId, confirmation: 'ENABLE LIVE TRADING' };
        } else if (name === 'tradebot_propose_cancel') {
          const { intentId } = intentInput.parse(args);
          const working = await control(engine, { command: 'working-orders' }) as { id: string; order: unknown; orders: unknown; state: string }[];
          const found = working.find(i => i.id === intentId); requireThat(found, 'BOT_INTENT_NOT_FOUND');
          order = { order: found.order, recordedOrders: found.orders, state: found.state };
          command = { command: 'cancel', intentId };
        }
        else command = { command: 'resume' };
        const current = { ...config, accountId: masked(config.accountId) };
        const review = { action: command.command, current, ...(command.command === 'configure' ? { proposed: { ...command.config, accountId: masked(command.config.accountId) } } : {}),
          ...(command.command === 'cancel' ? { intentId: command.intentId, order, effect: 'Cancel only this bot-owned working order. A request is not a confirmed cancellation and cannot close filled positions.' } : {}), ...(evidence ? { preflight: evidence } : {}) };
        const id = token(); await put(id, { kind: 'proposal', command, review, revision: config.revision, family: g.family, state: 'PENDING', expires: now + 600_000 });
        return { applied: false, proposalId: id, ownerReviewUrl: `${site}/agent/review/${id}`, expiresAt: new Date(now + 600_000).toISOString(), next: 'The member must open this link on their own device, authenticate privately and approve the exact change. Never enter their owner key or approve on their behalf.' };
      };
      const raw: unknown = JSON.parse(await readBounded(request, 64 * 1024));
      if (url.pathname === '/agent/api') {
        const c = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) }).strict().parse(raw); return json(await call(c.name, c.arguments));
      }
      const rpc = z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number().int()]).optional(), method: z.string(), params: z.record(z.string(), z.unknown()).optional() }).strict().parse(raw);
      if (rpc.id === undefined) { requireThat(rpc.method === 'notifications/initialized' || rpc.method === 'notifications/cancelled', 'INVALID_NOTIFICATION'); return new Response(null, { status: 202, headers }); }
      const reply = (result: unknown) => json({ jsonrpc: '2.0', id: rpc.id, result });
      if (rpc.method === 'initialize') return reply({ protocolVersion: protocols.includes(String(rpc.params?.protocolVersion)) ? rpc.params!.protocolVersion : protocols[0], capabilities: { tools: {} }, serverInfo: { name: 'open-source-tradebot', version: '0.3.0' }, instructions });
      if (rpc.method === 'ping') return reply({});
      if (rpc.method === 'tools/list') return reply({ tools: agentToolDefinitions });
      if (rpc.method !== 'tools/call') return json({ jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'Method not found' } });
      try { const p = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}), _meta: z.record(z.string(), z.unknown()).optional() }).strict().parse(rpc.params);
        return reply({ content: [{ type: 'text', text: JSON.stringify(await call(p.name, p.arguments)) }] });
      } catch (e) { return reply({ isError: true, content: [{ type: 'text', text: safeError(e) }],
        ...(safeError(e) === 'INSUFFICIENT_SCOPE' ? { _meta: { 'mcp/www_authenticate': [`Bearer resource_metadata="${site}/.well-known/oauth-protected-resource", error="insufficient_scope", scope="bot:read bot:manage"`] } } : {}) }); }
    }
    return json({ error: 'NOT_FOUND' }, 404);
  } catch (e) {
    if (safeError(e) === 'INSUFFICIENT_SCOPE') return json({ error: 'INSUFFICIENT_SCOPE' }, 403, { 'WWW-Authenticate': `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource", error="insufficient_scope", scope="bot:read bot:manage"` });
    if (url.pathname === '/agent/token') return json({ error: 'invalid_grant' }, 400);
    if (url.pathname === '/agent/register') return json({ error: 'invalid_client_metadata' }, 400);
    if (url.pathname === '/agent/authorize' || url.pathname.startsWith('/agent/review/')) {
      const code = safeError(e);
      const explanation = code === 'OWNER_AUTHENTICATION_FAILED' ? 'The owner key was not accepted. Reopen the original link and use the key saved privately during setup.'
        : code === 'OWNER_TRY_LATER' ? 'Too many failed sign-in attempts. Wait ten minutes, then reopen the original link.'
          : code === 'REVIEW_BROWSER_MISMATCH' ? 'This page no longer matches its browser session. Start a fresh connection from your agent in this same browser. Keep only the newest sign-in page open and allow this bot’s first-party cookies.'
            : code === 'AGENT_RECORD_EXPIRED' ? 'This sign-in or review request expired, was already used, or was invalidated by changed connection settings. Start a fresh request from your agent.'
          : 'This request expired, was already used, or no longer matches your connection or settings. Ask your agent to check status before preparing a new request.';
      const next = url.pathname === '/agent/authorize'
        ? 'Sign-in was not confirmed. Return to your agent to connect again. This sign-in page does not place trades.'
        : 'Do not repeat an uncertain action. Check your bot and broker for its current state.';
      // safeError returns only application codes, never credentials or raw errors.
      return page('Request not completed', `<p>${explanation}</p><p>${next}</p><details><summary>Details for your setup agent</summary><code>${escape(code)}</code></details>`, {}, 400);
    }
    return json({ error: safeError(e) }, 400);
  }
}
