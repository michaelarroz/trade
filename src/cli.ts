#!/usr/bin/env node
import { mkdir, readFile, writeFile, chmod, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { z } from 'zod';
import { configSchema, defaultConfig, safeError, requireThat, masked } from './model.js';
import { commandSchema, handleRequest, readiness } from './control.js';
import { LocalStore } from './runtime/local-store.js';
import { AlertApiProvider, readBounded, providerOrigin } from './providers/alert-api.js';
import { createEngine } from './runtime/engine.js';
import { TradierConnection, TastytradeConnection } from './brokers/connections.js';
import { strategyRegistry } from './strategies/registry.js';
import { validateAgentSettings } from './agent/http.js';
import { startProviderImport } from './runtime/provider-import.js';
import { startBrokerImport } from './runtime/broker-import.js';
import { startConnectionSetup } from './runtime/connection-setup.js';

const dir = resolve('.local');
const secretNames = ['CONTROL_TOKEN', 'TRADE_ALERT_API_KEY', 'TRADE_ALERT_API_ORIGIN', 'WEBHOOK_SIGNING_SECRET', 'WEBHOOK_ID',
  'WEBHOOK_VERIFICATION_TOKEN', 'TRADIER_ACCESS_TOKEN', 'TASTYTRADE_CLIENT_SECRET', 'TASTYTRADE_REFRESH_TOKEN',
  'AGENT_ORIGIN', 'AGENT_OWNER_KEY', 'AGENT_REDIRECT_URIS'] as const;
async function readJson(path: string): Promise<unknown> { return JSON.parse(await readFile(path, 'utf8')); }
async function secrets(): Promise<Record<string, string>> {
  try {
    const path = resolve(dir, 'secrets.json');
    requireThat(((await stat(path)).mode & 0o077) === 0, 'SECRET_FILE_PERMISSIONS');
    return z.partialRecord(z.enum(secretNames), z.string()).parse(await readJson(path));
  } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; }
}
async function saveSecrets(value: Record<string, string>) {
  await mkdir(dir, { recursive: true, mode: 0o700 }); await chmod(dir, 0o700);
  const path = resolve(dir, 'secrets.json');
  await writeFile(path, JSON.stringify(value), { mode: 0o600 }); await chmod(path, 0o600);
}
async function hiddenInput(): Promise<string> {
  requireThat(process.stdin.isTTY, 'SECRET_ENTRY_REQUIRES_PRIVATE_TERMINAL');
  process.stderr.write('Enter secret (hidden), then press Enter: ');
  process.stdin.setRawMode(true); process.stdin.resume();
  return new Promise((res, rej) => {
    let value = '';
    const onData = (b: Buffer) => {
      for (const c of b.toString('utf8')) {
        if (c === '\r' || c === '\n' || c === '\u0003') {
          process.stdin.removeListener('data', onData); process.stdin.setRawMode(false); process.stdin.pause(); process.stderr.write('\n');
          if (c === '\u0003') rej(new Error('Canceled')); else res(value); return;
        }
        if (c === '\u007f') value = value.slice(0, -1); else if (c >= ' ') value += c;
      }
    };
    process.stdin.on('data', onData);
  });
}
function out(value: unknown) { process.stdout.write(JSON.stringify(value, null, 2) + '\n'); }
async function controlRequest(payload: unknown, secret: Record<string, string>) {
  const url = new URL(process.env.UTA_URL ?? 'http://127.0.0.1:8787');
  requireThat(url.protocol === 'https:' || url.protocol === 'http:' && url.hostname === '127.0.0.1', 'HTTPS_REQUIRED');
  requireThat(!url.username && !url.password && !url.search && !url.hash && url.pathname === '/', 'INVALID_CONTROL_ORIGIN');
  requireThat(secret.CONTROL_TOKEN, 'RUN_SETUP_FIRST');
  const response = await fetch(new URL('/control', url), { method: 'POST', redirect: 'error',
    headers: { Authorization: `Bearer ${secret.CONTROL_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) });
  const data: unknown = JSON.parse(await readBounded(response, 8 * 1024 * 1024));
  if (!response.ok) { out(data); process.exitCode = 1; return null; }
  return data;
}
async function webhook(action: string, args: string[], secret: Record<string, string>) {
  requireThat(secret.TRADE_ALERT_API_KEY, 'FEED_SECRET_MISSING');
  const origin = providerOrigin(secret.TRADE_ALERT_API_ORIGIN ?? '');
  const request = async (suffix = '', method = 'GET', body?: unknown) => {
    const r = await fetch(`${origin}/api/bot/webhook${suffix}`, { method, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${secret.TRADE_ALERT_API_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    requireThat(r.ok, `WEBHOOK_MANAGEMENT_HTTP_${r.status}`);
    return r.status === 204 ? {} : z.record(z.string(), z.unknown()).parse(JSON.parse(await readBounded(r)));
  };
  const readStatus = async () => {
    const raw = await request();
    if ('webhook' in raw) {
      // Only the documented null envelope establishes absence. Unknown nested
      // registration shapes must never authorize replacing an existing callback.
      requireThat(Object.keys(raw).length === 1 && raw.webhook === null, 'WEBHOOK_STATUS_UNSUPPORTED');
      return { webhookId: null, status: 'unregistered', url: null, verifiedAt: null };
    }
    const absent = raw.webhookId === null || raw.status === 'unregistered';
    if (absent) {
      requireThat((raw.webhookId === undefined || raw.webhookId === null) &&
        (raw.status === undefined || raw.status === 'unregistered') &&
        (raw.url === undefined || raw.url === null) &&
        (raw.verifiedAt === undefined || raw.verifiedAt === null), 'WEBHOOK_STATUS_UNSUPPORTED');
    } else {
      requireThat(typeof raw.webhookId === 'string' && raw.webhookId.length > 0 &&
        typeof raw.status === 'string' && raw.status.length > 0, 'WEBHOOK_STATUS_UNSUPPORTED');
    }
    return raw;
  };
  if (action === 'status') {
    const r = await readStatus(); out({ webhookId: r.webhookId, status: r.status, url: r.url, verifiedAt: r.verifiedAt }); return;
  }
  if (action === 'register') {
    const url = new URL(args[0] ?? '');
    requireThat(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && (!url.port || url.port === '443'), 'INVALID_CALLBACK');
    const existing = await readStatus();
    // Only a documented unregistered response permits replacement without an explicit flag.
    const absent = existing.webhookId === null || existing.status === 'unregistered';
    requireThat(absent || args.includes('--replace-existing'), 'EXISTING_CALLBACK_REPLACEMENT_REQUIRES_APPROVAL');
    const r = z.object({ webhookId: z.string(), signingSecret: z.string().startsWith('whsec_'),
      verificationToken: z.string(), verificationExpiresAt: z.string(), version: z.literal(1) }).parse(await request('', 'POST', { url: url.toString() }));
    await saveSecrets({ ...secret, WEBHOOK_ID: r.webhookId, WEBHOOK_SIGNING_SECRET: r.signingSecret, WEBHOOK_VERIFICATION_TOKEN: r.verificationToken });
    out({ registered: true, active: false, verificationExpiresAt: r.verificationExpiresAt,
      next: 'Securely install the signing secret and webhook ID in the receiver, restart the local receiver if used, then run webhook verify.' }); return;
  }
  if (action === 'verify') { requireThat(secret.WEBHOOK_VERIFICATION_TOKEN, 'VERIFICATION_TOKEN_MISSING');
    await request('/verify', 'POST', { verificationToken: secret.WEBHOOK_VERIFICATION_TOKEN }); out({ verified: true }); return; }
  if (action === 'test') { await request('/test', 'POST'); out({ testRequested: true, ordersPlaced: 0 }); return; }
  if (action === 'delete') { requireThat(args.includes('--confirm'), 'DELETE_REQUIRES_CONFIRM_FLAG'); await request('', 'DELETE'); out({ removed: true }); return; }
  throw new Error('Unknown webhook command');
}
async function main() {
  const [cmd = 'help', ...args] = process.argv.slice(2).filter(v => v !== '--json');
  if (cmd === 'help') {
    out({ name: 'Open Source Tradebot', defaultMode: defaultConfig.mode, supportedSetupBrokers: ['tradier'], commands: [
      'setup', 'secret NAME', 'connection-setup tradier', 'connection-setup-next broker|provider', 'provider-import', 'broker-import tradier', 'serve', 'select-mode live|simulation', 'deployment-plan WORKER_NAME', 'upload-secrets --confirm', 'strategies', 'strategy-guide [STRATEGY_ID]', 'provider-check', 'calendar-check', 'select-strategy overnight-condor-v1',
      'tradier-accounts', 'select-tradier LAST_FOUR', 'connections', 'check-feed description|snapshot',
      'preview CONFIG.json', 'configure CONFIG.json', 'quantities SPX RUT REVISION', 'pause', 'resume',
      'prepare-live', 'activate-live PROPOSAL_ID --confirm-live', 'deactivate-live', 'baseline', 'recover', 'status', 'latest-alerts', 'alert-history [AFTER_CURSOR] [LIMIT]', 'working-orders', 'fills', 'diagnostics', 'export',
      'cancel OPAQUE_INTENT_ID', 'backup FILE', 'restore FILE --confirm', 'webhook status|register URL [--replace-existing]|verify|test|delete --confirm',
      'agent-setup HTTPS_RUNTIME_ORIGIN CALLBACKS.json', 'upload-secrets --agent-test --confirm',
      'upgrade', 'uninstall'], output: 'JSON is always secret-free; --json is accepted.', readiness: readiness() }); return;
  }
  if (cmd === 'setup') {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const current = await secrets();
    if (!current.CONTROL_TOKEN) await saveSecrets({ ...current, CONTROL_TOKEN: randomBytes(32).toString('hex') });
    try { await writeFile(resolve(dir, 'config.json'), JSON.stringify(defaultConfig, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    const configured = configSchema.parse(await readJson(resolve(dir, 'config.json')));
    out({ setup: true, mode: configured.mode, environment: configured.environment, paused: configured.paused, liveEnabled: configured.liveEnabled,
      disclaimer: 'Independent project; not officially owned or endorsed by strategy providers or brokers. We are not financial advisers. You control your own agent, setup and trading decisions, at your own risk. Read DISCLAIMER.md.',
      next: 'Continue broker/account and alert API/webhook setup in this same installation. After verified checks, the member reviews settings and explicitly enables live trading.', readiness: readiness(configured) }); return;
  }
  if (cmd === 'strategy-guide') {
    const selected = args[0] ?? configSchema.parse(await readJson(resolve(dir, 'config.json'))).strategy;
    const strategy = z.enum(Object.keys(strategyRegistry) as [keyof typeof strategyRegistry]).parse(selected);
    out(strategyRegistry[strategy].setup); return;
  }
  if (cmd === 'deployment-plan') {
    const name = z.string().regex(/^[a-z][a-z0-9-]{2,50}$/).parse(args[0]);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const path = resolve(dir, 'worker.json');
    await writeFile(path, JSON.stringify({ name, main: '../src/runtime/worker.ts', compatibility_date: '2026-07-01', workers_dev: true,
      durable_objects: { bindings: [{ name: 'COORDINATOR', class_name: 'CoordinatorObject' }] },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['CoordinatorObject'] }], observability: { enabled: false },
    }, null, 2), { mode: 0o600, flag: 'wx' });
    out({ prepared: true, deployed: false, configuration: path,
      review: 'Personal HTTPS Worker, one persistent SQLite Durable Object, no frontend. Review current Cloudflare plan and quotas before approving deployment.',
      dryRun: 'npx wrangler deploy --config .local/worker.json --dry-run',
      deployAfterApproval: 'npx wrangler deploy --config .local/worker.json',
      instructions: 'docs/deployment.md' }); return;
  }
  const secret = await secrets();
  if (cmd === 'agent-setup') {
    requireThat(args.length === 2 && secret.CONTROL_TOKEN, 'AGENT_SETUP_REQUIRES_SETUP_ORIGIN_AND_CALLBACK_FILE');
    const ownerKey = secret.AGENT_OWNER_KEY ?? randomBytes(32).toString('hex');
    const agent = { AGENT_ORIGIN: args[0]!, AGENT_REDIRECT_URIS: JSON.stringify(await readJson(resolve(args[1]!))), AGENT_OWNER_KEY: ownerKey };
    const { site } = validateAgentSettings(agent);
    if (!secret.AGENT_OWNER_KEY) {
      await writeFile(resolve(dir, 'agent-owner-key.txt'), ownerKey + '\n', { flag: 'wx', mode: 0o600 });
    }
    await saveSecrets({ ...secret, ...agent });
    out({ prepared: true, uploaded: false, mcp: `${site}/mcp`, http: `${site}/agent/api`,
      privateOwnerKeyFile: secret.AGENT_OWNER_KEY ? null : resolve(dir, 'agent-owner-key.txt'), ownerKeyAlreadyConfigured: Boolean(secret.AGENT_OWNER_KEY),
      next: 'The member privately saves this key in their password manager. Never read it into agent output. After approval, upload secrets and connect each agent with OAuth automatic registration. See docs/mobile-agents.md.' }); return;
  }
  if (cmd === 'upload-secrets') {
    const agentTest = args.includes('--agent-test');
    requireThat(args.includes('--confirm') && args.length === (agentTest ? 2 : 1) &&
      args.every(arg => arg === '--confirm' || arg === '--agent-test'), 'HOSTED_SECRET_UPLOAD_REQUIRES_CONFIRMATION');
    const config = configSchema.parse(await readJson(resolve(dir, 'config.json')));
    const worker = z.object({ name: z.string().regex(/^[a-z][a-z0-9-]{2,50}$/) }).parse(await readJson(resolve(dir, 'worker.json')));
    if (agentTest) {
      requireThat(config.mode === 'SIMULATION' && config.paused && !config.liveEnabled && config.accountId === null &&
        config.strategySettings.quantities.SPX === 0 && config.strategySettings.quantities.RUT === 0, 'AGENT_TEST_REQUIRES_EMPTY_PAUSED_SIMULATION');
      requireThat(Object.keys(secret).every(name => name === 'CONTROL_TOKEN' || name.startsWith('AGENT_')), 'AGENT_TEST_MUST_NOT_HAVE_TRADING_CREDENTIALS');
    }
    const names = agentTest ? ['CONTROL_TOKEN'] : ['CONTROL_TOKEN', 'TRADE_ALERT_API_KEY', 'TRADE_ALERT_API_ORIGIN', ...(config.broker === 'tradier' ? ['TRADIER_ACCESS_TOKEN'] : ['TASTYTRADE_CLIENT_SECRET', 'TASTYTRADE_REFRESH_TOKEN'])];
    requireThat(names.every(name => secret[name]), 'REQUIRED_HOSTED_SECRETS_MISSING');
    for (const optional of ['WEBHOOK_SIGNING_SECRET', 'WEBHOOK_ID']) if (secret[optional]) names.push(optional);
    if (secret.AGENT_ORIGIN || secret.AGENT_OWNER_KEY || secret.AGENT_REDIRECT_URIS) {
      validateAgentSettings(secret); names.push('AGENT_ORIGIN', 'AGENT_OWNER_KEY', 'AGENT_REDIRECT_URIS');
    }
    if (!agentTest) providerOrigin(secret.TRADE_ALERT_API_ORIGIN ?? '');
    const values = Object.fromEntries(names.map(name => [name, secret[name]]));
    const child = spawn(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'secret', 'bulk', '--config', resolve(dir, 'worker.json')],
      { stdio: ['pipe', 'ignore', 'ignore'] });
    const finished = new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    child.stdin.on('error', () => undefined); child.stdin.end(JSON.stringify(values));
    requireThat(await finished === 0, 'HOSTED_SECRET_UPLOAD_FAILED');
    out({ uploaded: names, worker: worker.name, values: '[REDACTED]', next: agentTest
      ? 'Verify the separate test runtime is paused in simulation with no account, then follow docs/mobile-agents.md. No trading credentials were uploaded.'
      : 'Verify and test your webhook, baseline current alerts, then follow docs/live-setup.md.' }); return;
  }
  if (cmd === 'secret') {
    const name = z.enum(secretNames).parse(args[0]); const value = await hiddenInput(); requireThat(value, 'EMPTY_SECRET');
    if (name === 'TRADE_ALERT_API_ORIGIN') providerOrigin(value);
    await saveSecrets({ ...secret, [name]: value }); out({ stored: name, value: '[REDACTED]' }); return;
  }
  if (cmd === 'connection-setup-next') {
    requireThat(args.length === 1, 'SETUP_STEP_REQUIRED');
    const step = z.enum(['broker', 'provider']).parse(args[0]);
    const path = resolve(dir, 'connection-setup-session.json');
    requireThat(((await stat(path)).mode & 0o077) === 0, 'SECRET_FILE_PERMISSIONS');
    const session = z.object({ url: z.string(), advanceToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(await readJson(path));
    const url = new URL(session.url);
    requireThat(url.protocol === 'http:' && url.hostname === '127.0.0.1' && !!url.port &&
      url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password, 'INVALID_SETUP_ORIGIN');
    const response = await fetch(new URL('/advance', url), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${session.advanceToken}`, 'X-Setup-Step': step } });
    requireThat(response.ok, 'SETUP_STEP_NOT_READY');
    out(z.object({ advanced: z.literal(true), state: z.enum(['next-ready', 'complete']) }).parse(JSON.parse(await readBounded(response)))); return;
  }
  if (cmd === 'provider-import' || cmd === 'broker-import' || cmd === 'connection-setup') {
    const combined = cmd === 'connection-setup';
    const broker = cmd !== 'provider-import' ? z.enum(['tradier', 'tastytrade']).parse(args[0]) : undefined;
    requireThat(args.length === (broker ? 1 : 0) && secret.CONTROL_TOKEN, 'RUN_SETUP_FIRST');
    const checkDraft = async () => {
      const config = configSchema.parse(await readJson(resolve(dir, 'config.json')));
      requireThat(config.paused && !config.liveEnabled, 'PAUSED_SETUP_REQUIRED');
    };
    await checkDraft();
    const saveBroker = async (credentials: Record<string, string>) => {
      await checkDraft();
      const current = await secrets();
      requireThat(Object.entries(credentials).every(([name, value]) => !current[name] || current[name] === value),
        'EXISTING_BROKER_CREDENTIAL_REQUIRES_PRIVATE_REVIEW');
      await saveSecrets({ ...current, ...credentials });
    };
    const saveProvider = async ({ origin, key }: { origin: string; key: string }) => {
      await checkDraft();
      const current = await secrets();
      requireThat((!current.TRADE_ALERT_API_ORIGIN || current.TRADE_ALERT_API_ORIGIN === origin) &&
        (!current.TRADE_ALERT_API_KEY || current.TRADE_ALERT_API_KEY === key), 'EXISTING_PROVIDER_REQUIRES_PRIVATE_REVIEW');
      await saveSecrets({ ...current, TRADE_ALERT_API_ORIGIN: origin, TRADE_ALERT_API_KEY: key });
    };
    const advanceToken = randomBytes(32).toString('hex');
    const savedSteps: string[] = [];
    const importer = combined ? await startConnectionSetup({ broker: broker!, advanceToken, saveBroker, saveProvider,
      onStepSaved: async step => { savedSteps.push(step); out({ setupStep: step, savedPrivately: true, awaitingAgent: true,
        next: 'Verify this step and obtain any required member decisions. Tell the member to wait; run connection-setup-next for this step only when ready.' }); },
    }) : broker ? await startBrokerImport({ broker, save: saveBroker }) : await startProviderImport({ save: saveProvider });
    const sessionPath = resolve(dir, 'connection-setup-session.json');
    if (combined) {
      try { await writeFile(sessionPath, JSON.stringify({ url: importer.url, advanceToken }), { mode: 0o600, flag: 'wx' }); }
      catch { importer.close(); throw new Error('PRIVATE_SETUP_SESSION_ALREADY_EXISTS'); }
    }
    out({ privateSetupUrl: importer.url, expiresInSeconds: 600,
      next: combined
        ? 'Open this one local window. The member saves broker credentials, waits for the agent, then enters the alert feed when the agent opens that step. Never inspect populated forms.'
        : broker
        ? 'Open on this computer. The member enters their broker credentials privately and clicks Save connection. Do not inspect the filled form or collect its contents in chat.'
        : 'Open on this computer. The member pastes the complete private connection block and clicks Save connection. Do not inspect the filled form or collect its contents in chat.' });
    const stop = () => importer.close(); process.once('SIGINT', stop); process.once('SIGTERM', stop);
    const result = await importer.completed;
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
    if (combined) await unlink(sessionPath);
    out({ ...(combined ? { connectionSetup: result, savedSteps } : broker ? { brokerImport: result, broker } : { providerImport: result }),
      credentialsDisplayed: false, uploaded: false, liveEnabled: false }); return;
  }
  if (cmd === 'serve') {
    requireThat(secret.CONTROL_TOKEN && secret.CONTROL_TOKEN.length >= 32, 'RUN_SETUP_FIRST');
    const store = new LocalStore(resolve(dir, 'state.sqlite'));
    const engine = await createEngine(store, secret);
    const server = createServer(async (req, res) => {
      try {
        let size = 0; const chunks: Buffer[] = [];
        for await (const chunk of req) { size += chunk.length; requireThat(size <= 8 * 1024 * 1024, 'BODY_TOO_LARGE'); chunks.push(Buffer.from(chunk)); }
        const request = new Request(`http://127.0.0.1:8787${req.url}`, { method: req.method,
          headers: req.headers as Record<string, string>, ...(['GET', 'HEAD'].includes(req.method ?? '') ? {} : { body: Buffer.concat(chunks) }) });
        const response = await handleRequest(request, engine, { controlToken: secret.CONTROL_TOKEN!,
          webhookSecret: secret.WEBHOOK_SIGNING_SECRET ?? '', webhookId: secret.WEBHOOK_ID ?? '',
          AGENT_ORIGIN: secret.AGENT_ORIGIN, AGENT_OWNER_KEY: secret.AGENT_OWNER_KEY, AGENT_REDIRECT_URIS: secret.AGENT_REDIRECT_URIS });
        const responseHeaders: Record<string, string> = {}; response.headers.forEach((value, name) => { responseHeaders[name] = value; });
        res.writeHead(response.status, responseHeaders); res.end(await response.text());
      } catch { res.writeHead(400); res.end('{"error":"INVALID_REQUEST"}'); }
    });
    const timer = setInterval(() => { void engine.runDue().catch(() => undefined); }, 1000);
    server.listen(8787, '127.0.0.1', () => out({ listening: 'http://127.0.0.1:8787', note: 'Use status to check mode and activation. Local recovery requires this process to remain running.' }));
    process.once('SIGINT', () => { clearInterval(timer); server.close(); }); return;
  }
  if (cmd === 'webhook') { await webhook(args[0] ?? 'status', args.slice(1), secret); return; }
  if (cmd === 'tradier-accounts' || cmd === 'select-tradier') {
    const path = resolve(dir, 'config.json');
    const draft = configSchema.parse(await readJson(path));
    requireThat(draft.broker === 'tradier' && draft.environment === 'production' &&
      draft.paused && !draft.liveEnabled, 'PAUSED_TRADIER_SETUP_REQUIRED');
    const broker = new TradierConnection('production', secret.TRADIER_ACCESS_TOKEN ?? '');
    const accounts = await broker.accounts();
    requireThat(accounts.length && accounts.every(id => /^[A-Za-z0-9-]{5,40}$/.test(id)), 'TRADIER_PROFILE_UNVERIFIED');
    if (cmd === 'tradier-accounts') {
      out({ accounts: accounts.map(masked), selected: masked(draft.accountId), environment: draft.environment }); return;
    }
    requireThat(args.length === 1 && /^[A-Za-z0-9-]{4}$/.test(args[0]!), 'LAST_FOUR_REQUIRED');
    const matches = accounts.filter(id => id.endsWith(args[0]!));
    requireThat(matches.length === 1, 'TRADIER_ACCOUNT_MISSING_OR_AMBIGUOUS');
    const accountId = matches[0]!;
    requireThat(!draft.accountId || draft.accountId === accountId, 'ACCOUNT_CHANGE_REQUIRES_REVIEW');
    const report = await broker.connect(accountId);
    requireThat(JSON.stringify(configSchema.parse(await readJson(path))) === JSON.stringify(draft), 'DRAFT_CHANGED');
    await writeFile(path, JSON.stringify({ ...draft, accountId }, null, 2), { mode: 0o600 });
    out({ ...report, savedDraft: true, uploaded: false }); return;
  }
  if (cmd === 'check-feed') {
    const step = z.enum(['description', 'snapshot']).parse(args[0]);
    const draft = configSchema.parse(await readJson(resolve(dir, 'config.json')));
    requireThat(draft.paused && !draft.liveEnabled, 'PAUSED_SETUP_REQUIRED');
    const store = new LocalStore(resolve(dir, 'feed-setup.sqlite'));
    try {
      const provider = new AlertApiProvider(store, secret.TRADE_ALERT_API_KEY ?? '', secret.TRADE_ALERT_API_ORIGIN ?? '');
      const result = step === 'description' ? await provider.checkConnection(Date.now()) :
        { snapshotChecked: true, generatedAt: (await provider.fetchSnapshot(Date.now())).generatedAt };
      const next = await store.atomic(tx => tx.get<number>('provider:alert-api:nextFetch'));
      out({ ...result, nextFetchAt: new Date(next!).toISOString(), uploaded: false, baselined: false });
    } finally { store.close(); }
    return;
  }
  if (cmd === 'connections') {
    const config = configSchema.parse(await readJson(resolve(dir, 'config.json')));
    requireThat(config.accountId, 'SELECT_ACCOUNT_FIRST');
    const connection = config.broker === 'tradier'
      ? new TradierConnection(config.environment, secret.TRADIER_ACCESS_TOKEN ?? '')
      : new TastytradeConnection(config.environment, secret.TASTYTRADE_CLIENT_SECRET ?? '', secret.TASTYTRADE_REFRESH_TOKEN ?? '');
    out(await connection.connect(config.accountId)); return;
  }
  if (cmd === 'select-broker' || cmd === 'select-strategy' || cmd === 'select-mode') {
    const config = configSchema.parse(await readJson(resolve(dir, 'config.json')));
    if (cmd === 'select-mode') z.enum(['live', 'simulation']).parse(args[0]);
    const next = configSchema.parse(cmd === 'select-mode' ? { ...config, mode: args[0] === 'live' ? 'LIVE' : 'SIMULATION',
      environment: args[0] === 'live' ? 'production' : 'sandbox', paused: true, liveEnabled: false } : cmd === 'select-strategy' ? { ...config, strategy: args[0] } :
      { ...config, broker: args[0], environment: args[1], accountId: args[2], strategySettings: { ...config.strategySettings, pricing: { kind: 'UNSET' } }, paused: true });
    await writeFile(resolve(dir, 'config.json'), JSON.stringify(next, null, 2), { mode: 0o600 });
    out({ savedDraft: true, broker: next.broker, environment: next.environment, accountId: masked(next.accountId),
      next: 'Review .local/config.json, then preview and configure it against the running instance.' }); return;
  }
  let payload: unknown = { command: cmd };
  if (cmd === 'alert-history') payload = { command: cmd, after: Number(args[0] ?? 0), limit: Number(args[1] ?? 50) };
  if (cmd === 'backup') {
    requireThat(args.length === 1, 'BACKUP_FILE_REQUIRED');
    const archive = await controlRequest({ command: 'backup' }, secret); if (archive === null) return;
    const path = resolve(args[0]!);
    await writeFile(path, JSON.stringify(archive), { mode: 0o600, flag: 'wx' });
    out({ saved: path, encrypted: true, note: 'Keep this private and preserve your CONTROL_TOKEN separately. It is required for restore.' }); return;
  }
  if (cmd === 'restore') {
    requireThat(args.length === 2 && args[1] === '--confirm', 'RESTORE_CONFIRMATION_REQUIRED');
    payload = { command: 'restore', archive: await readJson(resolve(args[0]!)), confirm: 'RESTORE INTO EMPTY INSTALLATION' };
  }
  if (cmd === 'activate-live') {
    requireThat(args.length === 2 && args[1] === '--confirm-live', 'EXPLICIT_LIVE_CONFIRMATION_REQUIRED');
    payload = { command: cmd, proposalId: args[0], confirmation: 'ENABLE LIVE TRADING' };
  }
  if (cmd === 'configure' || cmd === 'preview') {
    const config = configSchema.parse(await readJson(resolve(args[0] ?? '.local/config.json')));
    payload = { command: cmd, config, expectedRevision: config.revision };
  } else if (cmd === 'quantities') payload = { command: cmd, SPX: Number(args[0]), RUT: Number(args[1]), expectedRevision: Number(args[2]) };
  else if (cmd === 'cancel') payload = { command: cmd, intentId: args[0] };
  const result = await controlRequest(commandSchema.parse(payload), secret);
  if (result !== null) out(result);
}
void main().catch(e => { out({ error: safeError(e) }); process.exitCode = 1; });
