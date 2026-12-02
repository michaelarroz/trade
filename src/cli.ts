#!/usr/bin/env node
import { mkdir, readFile, writeFile, chmod, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { configSchema, defaultConfig, safeError, requireThat, type Calendar, masked } from './model.js';
import { commandSchema, handleRequest, readiness } from './control.js';
import { LocalStore } from './runtime/local-store.js';
import { Coordinator } from './coordinator.js';
import { InfolyticsProvider, readBounded } from './providers/infolytics.js';
import { SimulationBroker } from './brokers/simulation.js';
import { TradierConnection, TastytradeConnection } from './brokers/connections.js';
import { strategyRegistry } from './strategies/registry.js';

const dir = resolve('.local');
const secretNames = ['CONTROL_TOKEN', 'TRADE_ALERT_API_KEY', 'WEBHOOK_SIGNING_SECRET', 'WEBHOOK_ID',
  'WEBHOOK_VERIFICATION_TOKEN', 'TRADIER_ACCESS_TOKEN', 'TASTYTRADE_CLIENT_SECRET', 'TASTYTRADE_REFRESH_TOKEN'] as const;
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
  const data: unknown = JSON.parse(await readBounded(response, 2 * 1024 * 1024));
  if (!response.ok) { out(data); process.exitCode = 1; return null; }
  return data;
}
async function webhook(action: string, args: string[], secret: Record<string, string>) {
  requireThat(secret.TRADE_ALERT_API_KEY, 'FEED_SECRET_MISSING');
  const request = async (suffix = '', method = 'GET', body?: unknown) => {
    const r = await fetch(`https://app.infolytics.io/api/bot/webhook${suffix}`, { method, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${secret.TRADE_ALERT_API_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    requireThat(r.ok, `WEBHOOK_MANAGEMENT_HTTP_${r.status}`);
    return r.status === 204 ? {} : z.record(z.string(), z.unknown()).parse(JSON.parse(await readBounded(r)));
  };
  if (action === 'status') {
    const r = await request(); out({ webhookId: r.webhookId, status: r.status, url: r.url, verifiedAt: r.verifiedAt }); return;
  }
  if (action === 'register') {
    const url = new URL(args[0] ?? '');
    requireThat(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && (!url.port || url.port === '443'), 'INVALID_CALLBACK');
    const existing = await request();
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
    out({ name: 'Universal Trade Agent', mode: 'SIMULATION', commands: [
      'setup', 'secret NAME', 'serve', 'strategies', 'strategy-guide [STRATEGY_ID]', 'provider-check', 'select-strategy infolytics-overnight-v1',
      'select-broker tradier|tastytrade sandbox|production ACCOUNT_ID', 'connections',
      'preview CONFIG.json', 'configure CONFIG.json', 'quantities SPX RUT REVISION', 'pause', 'resume',
      'baseline', 'recover', 'status', 'latest-alerts', 'working-orders', 'fills', 'diagnostics', 'export',
      'cancel OPAQUE_INTENT_ID', 'webhook status|register URL [--replace-existing]|verify|test|delete --confirm',
      'upgrade', 'uninstall'], output: 'JSON is always secret-free; --json is accepted.', readiness: readiness() }); return;
  }
  if (cmd === 'setup') {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const current = await secrets();
    if (!current.CONTROL_TOKEN) await saveSecrets({ ...current, CONTROL_TOKEN: randomBytes(32).toString('hex') });
    try { await writeFile(resolve(dir, 'config.json'), JSON.stringify(defaultConfig, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    out({ setup: true, mode: 'SIMULATION', liveEnabled: false,
      disclaimer: 'Independent project; not officially owned or endorsed by strategy providers or brokers. We are not financial advisers. You control your own agent, setup and trading decisions, at your own risk. Read DISCLAIMER.md.',
      next: 'npm run cli -- serve', readiness: readiness() }); return;
  }
  if (cmd === 'strategy-guide') {
    const selected = args[0] ?? configSchema.parse(await readJson(resolve(dir, 'config.json'))).strategy;
    const strategy = z.enum(Object.keys(strategyRegistry) as [keyof typeof strategyRegistry]).parse(selected);
    out(strategyRegistry[strategy].setup); return;
  }
  const secret = await secrets();
  if (cmd === 'secret') {
    const name = z.enum(secretNames).parse(args[0]); const value = await hiddenInput(); requireThat(value, 'EMPTY_SECRET');
    await saveSecrets({ ...secret, [name]: value }); out({ stored: name, value: '[REDACTED]' }); return;
  }
  if (cmd === 'serve') {
    requireThat(secret.CONTROL_TOKEN && secret.CONTROL_TOKEN.length >= 32, 'RUN_SETUP_FIRST');
    const store = new LocalStore(resolve(dir, 'state.sqlite'));
    const calendar: Calendar = { simulationOnly: true, sessions: [] };
    const engine = new Coordinator(store, new InfolyticsProvider(store, secret.TRADE_ALERT_API_KEY ?? ''), new SimulationBroker(store), calendar);
    const server = createServer(async (req, res) => {
      try {
        let size = 0; const chunks: Buffer[] = [];
        for await (const chunk of req) { size += chunk.length; requireThat(size <= 32768, 'BODY_TOO_LARGE'); chunks.push(Buffer.from(chunk)); }
        const request = new Request(`http://127.0.0.1:8787${req.url}`, { method: req.method,
          headers: req.headers as Record<string, string>, ...(['GET', 'HEAD'].includes(req.method ?? '') ? {} : { body: Buffer.concat(chunks) }) });
        const response = await handleRequest(request, engine, { controlToken: secret.CONTROL_TOKEN!,
          webhookSecret: secret.WEBHOOK_SIGNING_SECRET ?? '', webhookId: secret.WEBHOOK_ID ?? '' });
        res.writeHead(response.status, { 'Content-Type': 'application/json' }); res.end(await response.text());
      } catch { res.writeHead(400); res.end('{"error":"INVALID_REQUEST"}'); }
    });
    const timer = setInterval(() => { void engine.runDue().catch(() => undefined); }, 1000);
    server.listen(8787, '127.0.0.1', () => out({ listening: 'http://127.0.0.1:8787', simulation: true, note: 'Local recovery requires this process to remain running.' }));
    process.once('SIGINT', () => { clearInterval(timer); server.close(); }); return;
  }
  if (cmd === 'webhook') { await webhook(args[0] ?? 'status', args.slice(1), secret); return; }
  if (cmd === 'connections') {
    const config = configSchema.parse(await readJson(resolve(dir, 'config.json')));
    requireThat(config.accountId, 'SELECT_ACCOUNT_FIRST');
    const connection = config.broker === 'tradier'
      ? new TradierConnection(config.environment, secret.TRADIER_ACCESS_TOKEN ?? '')
      : new TastytradeConnection(config.environment, secret.TASTYTRADE_CLIENT_SECRET ?? '', secret.TASTYTRADE_REFRESH_TOKEN ?? '');
    out(await connection.connect(config.accountId)); return;
  }
  if (cmd === 'select-broker' || cmd === 'select-strategy') {
    const config = configSchema.parse(await readJson(resolve(dir, 'config.json')));
    const next = configSchema.parse(cmd === 'select-strategy' ? { ...config, strategy: args[0] } :
      { ...config, broker: args[0], environment: args[1], accountId: args[2], strategySettings: { ...config.strategySettings, pricing: { kind: 'UNSET' } }, paused: true });
    await writeFile(resolve(dir, 'config.json'), JSON.stringify(next, null, 2), { mode: 0o600 });
    out({ savedDraft: true, broker: next.broker, environment: next.environment, accountId: masked(next.accountId),
      next: 'Review .local/config.json, then preview and configure it against the running instance.' }); return;
  }
  let payload: unknown = { command: cmd };
  if (cmd === 'configure' || cmd === 'preview') {
    const config = configSchema.parse(await readJson(resolve(args[0] ?? '.local/config.json')));
    payload = { command: cmd, config, expectedRevision: config.revision };
  } else if (cmd === 'quantities') payload = { command: cmd, SPX: Number(args[0]), RUT: Number(args[1]), expectedRevision: Number(args[2]) };
  else if (cmd === 'cancel') payload = { command: cmd, intentId: args[0] };
  const result = await controlRequest(commandSchema.parse(payload), secret);
  if (result !== null) out(result);
}
void main().catch(e => { out({ error: safeError(e) }); process.exitCode = 1; });
