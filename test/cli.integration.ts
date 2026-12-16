import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, stat, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('webhook registration recognizes null absence and protects existing or unknown callbacks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-webhook-status-'));
  const cli = resolve('dist/cli.mjs');
  const mock = join(dir, 'mock-fetch.mjs');
  const calls = join(dir, 'calls.json');
  const fixture = join(dir, 'status.json');
  const invoke = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath,
    ['--import', mock, cli, ...args], { cwd: dir })).stdout) as Record<string, unknown>;
  try {
    await writeFile(mock, `import { readFileSync, writeFileSync } from 'node:fs';
      const calls = [];
      globalThis.fetch = async (url, init) => {
        if (String(url) !== 'https://alerts.example.com/api/bot/webhook') throw new Error('UNEXPECTED_TEST_URL');
        calls.push(init.method); writeFileSync('calls.json', JSON.stringify(calls));
        if (init.method === 'GET') return Response.json(JSON.parse(readFileSync('status.json', 'utf8')));
        if (init.method !== 'POST') throw new Error('UNEXPECTED_TEST_METHOD');
        return Response.json({webhookId:'synthetic-hook',version:1,signingSecret:'whsec_synthetic_only',
          verificationToken:'synthetic-private-token',verificationExpiresAt:'2026-12-12T00:30:00Z'}, {status:201});
      };`);
    await invoke('setup');
    const secretPath = join(dir, '.local/secrets.json');
    const secrets = JSON.parse(await readFile(secretPath, 'utf8'));
    await writeFile(secretPath, JSON.stringify({ ...secrets, TRADE_ALERT_API_KEY: 'synthetic-key',
      TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com' }), { mode: 0o600 });
    await writeFile(fixture, JSON.stringify({ webhook: null }));
    assert.deepEqual(await invoke('webhook', 'status'), { webhookId: null, status: 'unregistered', url: null, verifiedAt: null });
    const registered = await invoke('webhook', 'register', 'https://bot.example.com/webhooks/trade-alerts');
    assert.equal(registered.registered, true);
    assert.deepEqual(JSON.parse(await readFile(calls, 'utf8')), ['GET', 'POST']);
    assert.ok(!JSON.stringify(registered).includes('whsec_'));
    assert.ok(!JSON.stringify(registered).includes('synthetic-private-token'));
    assert.equal(JSON.parse(await readFile(secretPath, 'utf8')).WEBHOOK_SIGNING_SECRET, 'whsec_synthetic_only');
    await writeFile(fixture, JSON.stringify({ webhookId: 'existing-hook', status: 'active', url: 'https://existing.example.com/hook' }));
    await assert.rejects(invoke('webhook', 'register', 'https://bot.example.com/webhooks/trade-alerts'));
    assert.deepEqual(JSON.parse(await readFile(calls, 'utf8')), ['GET']);
    assert.equal((await invoke('webhook', 'register', 'https://bot.example.com/webhooks/trade-alerts', '--replace-existing')).registered, true);
    for (const unknown of [{}, { webhook: {} }, { webhook: null, webhookId: 'existing' },
      { webhookId: null, status: 'active' }, { status: 'unregistered', url: 'https://existing.example.com/hook' }]) {
      await writeFile(fixture, JSON.stringify(unknown));
      await assert.rejects(invoke('webhook', 'register', 'https://bot.example.com/webhooks/trade-alerts', '--replace-existing'));
      assert.deepEqual(JSON.parse(await readFile(calls, 'utf8')), ['GET']);
    }
    for (const absent of [{ webhookId: null }, { status: 'unregistered' }]) {
      await writeFile(fixture, JSON.stringify(absent));
      assert.equal((await invoke('webhook', 'register', 'https://bot.example.com/webhooks/trade-alerts')).registered, true);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('agent-only test secret upload rejects trading credentials and nonempty/live configuration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-agent-upload-'));
  const cli = resolve('dist/cli.mjs');
  const invoke = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, ...args], { cwd: dir })).stdout) as Record<string, unknown>;
  try {
    await invoke('setup'); await invoke('select-mode', 'simulation');
    assert.equal((await invoke('setup')).mode, 'SIMULATION'); // Rerunning setup reports and preserves the existing draft.
    await invoke('deployment-plan', 'isolated-agent-test');
    const secretPath = join(dir, '.local/secrets.json');
    const configPath = join(dir, '.local/config.json');
    const initialConfig = JSON.parse(await readFile(configPath, 'utf8'));
    const initialSecrets = JSON.parse(await readFile(secretPath, 'utf8'));
    const stub = join(dir, 'node_modules/wrangler/bin'); await mkdir(stub, { recursive: true });
    await writeFile(join(stub, 'wrangler.js'), "const fs = require('node:fs'); let body = ''; process.stdin.on('data', x => body += x); process.stdin.on('end', () => fs.writeFileSync('.local/upload-fixture.json', JSON.stringify({ argv: process.argv.slice(2), values: JSON.parse(body) }), { mode: 0o600 }));");
    await assert.rejects(invoke('upload-secrets', '--agent-test'));
    await assert.rejects(invoke('upload-secrets', '--confirm'));
    const uploaded = await invoke('upload-secrets', '--agent-test', '--confirm');
    assert.deepEqual(uploaded.uploaded, ['CONTROL_TOKEN']);
    await writeFile(join(dir, 'callbacks.json'), JSON.stringify(['https://agent.example.test/callback']));
    await invoke('agent-setup', 'https://test-bot.example.test', 'callbacks.json');
    const full = await invoke('upload-secrets', '--agent-test', '--confirm');
    const captured = JSON.parse(await readFile(join(dir, '.local/upload-fixture.json'), 'utf8'));
    assert.deepEqual(Object.keys(captured.values).sort(), ['AGENT_ORIGIN', 'AGENT_OWNER_KEY', 'AGENT_REDIRECT_URIS', 'CONTROL_TOKEN']);
    assert.ok(!JSON.stringify(full).includes(captured.values.AGENT_OWNER_KEY));
    assert.ok(!JSON.stringify(captured.argv).includes(captured.values.AGENT_OWNER_KEY));
    for (const change of [{ mode: 'LIVE', environment: 'production' }, { paused: false }, { accountId: 'synthetic-account' },
      { strategySettings: { ...initialConfig.strategySettings, quantities: { SPX: 1, RUT: 0 } } }]) {
      await writeFile(configPath, JSON.stringify({ ...initialConfig, ...change }));
      await assert.rejects(invoke('upload-secrets', '--agent-test', '--confirm'));
    }
    await writeFile(configPath, JSON.stringify(initialConfig));
    for (const name of ['TRADIER_ACCESS_TOKEN', 'TASTYTRADE_REFRESH_TOKEN', 'TRADE_ALERT_API_KEY', 'WEBHOOK_SIGNING_SECRET']) {
      await writeFile(secretPath, JSON.stringify({ ...initialSecrets, [name]: 'synthetic-trading-credential' }), { mode: 0o600 });
      await assert.rejects(invoke('upload-secrets', '--agent-test', '--confirm'));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('real CLI setup and authenticated local server keep safe defaults and reject arbitrary orders', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uta-cli-'));
  const cli = resolve('dist/cli.mjs');
  const invoke = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, ...args], { cwd: dir })).stdout) as Record<string, unknown>;
  let server: ReturnType<typeof spawn> | undefined;
  try {
    const guide = await invoke('strategy-guide', 'overnight-condor-v1');
    assert.equal(guide.instructionsSource, 'repository'); assert.equal(guide.liveReady, false);
    await assert.rejects(invoke('strategy-guide', 'unknown-strategy'));
    const setup = await invoke('setup'); assert.equal(setup.liveEnabled, false);
    assert.equal(setup.mode, 'LIVE'); assert.equal(setup.environment, 'production'); assert.equal(setup.paused, true);
    assert.deepEqual(await invoke('strategy-guide'), guide);
    assert.equal((await stat(join(dir, '.local/secrets.json'))).mode & 0o077, 0);
    const draft = JSON.parse(await readFile(join(dir, '.local/config.json'), 'utf8'));
    assert.equal(draft.mode, 'LIVE'); assert.equal(draft.environment, 'production');
    assert.equal(draft.paused, true); assert.equal(draft.liveEnabled, false);
    await assert.rejects(invoke('select-mode', 'invalid'));
    const deployment = await invoke('deployment-plan', 'member-test-bot');
    assert.equal(deployment.deployed, false);
    assert.equal((await stat(join(dir, '.local/worker.json'))).mode & 0o077, 0);
    await assert.rejects(invoke('deployment-plan', 'member-test-bot'));
    await assert.rejects(invoke('upload-secrets'));
    await assert.rejects(invoke('upload-secrets', '--confirm'));
    const secretPath = join(dir, '.local/secrets.json');
    const savedSecrets = JSON.parse(await readFile(secretPath, 'utf8'));
    await writeFile(secretPath, JSON.stringify({ ...savedSecrets, TRADE_ALERT_API_KEY: 'fixture-provider-only', TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com',
      TRADIER_ACCESS_TOKEN: 'fixture-tradier-only', TASTYTRADE_REFRESH_TOKEN: 'fixture-unselected-only',
      WEBHOOK_VERIFICATION_TOKEN: 'fixture-local-only' }), { mode: 0o600 });
    const stub = join(dir, 'node_modules/wrangler/bin'); await mkdir(stub, { recursive: true });
    await writeFile(join(stub, 'wrangler.js'), "const fs = require('node:fs'); let body = ''; process.stdin.on('data', x => body += x); process.stdin.on('end', () => fs.writeFileSync('.local/upload-fixture.json', JSON.stringify({ argv: process.argv.slice(2), values: JSON.parse(body) }), { mode: 0o600 }));");
    const upload = await invoke('upload-secrets', '--confirm');
    assert.equal(upload.values, '[REDACTED]');
    const captured = JSON.parse(await readFile(join(dir, '.local/upload-fixture.json'), 'utf8'));
    assert.deepEqual(Object.keys(captured.values).sort(), ['CONTROL_TOKEN', 'TRADE_ALERT_API_KEY', 'TRADE_ALERT_API_ORIGIN', 'TRADIER_ACCESS_TOKEN']);
    assert.ok(!JSON.stringify(captured.argv).includes('fixture-'));
    assert.ok(!JSON.stringify(upload).includes('fixture-'));
    await writeFile(join(dir, 'callbacks.json'), JSON.stringify(['https://agent.example.com/callback']));
    const agent = await invoke('agent-setup', 'https://personal-bot.example.com', 'callbacks.json');
    assert.equal(agent.uploaded, false); assert.equal(agent.mcp, 'https://personal-bot.example.com/mcp');
    const ownerKey = (await readFile(join(dir, '.local/agent-owner-key.txt'), 'utf8')).trim();
    assert.equal(ownerKey.length, 64); assert.equal((await stat(join(dir, '.local/agent-owner-key.txt'))).mode & 0o077, 0);
    assert.ok(!JSON.stringify(agent).includes(ownerKey));
    await invoke('upload-secrets', '--confirm');
    const agentUpload = JSON.parse(await readFile(join(dir, '.local/upload-fixture.json'), 'utf8'));
    assert.equal(agentUpload.values.AGENT_OWNER_KEY, ownerKey); assert.ok(!JSON.stringify(agentUpload.argv).includes(ownerKey));
    const again = await invoke('agent-setup', 'https://personal-bot.example.com', 'callbacks.json');
    assert.equal(again.privateOwnerKeyFile, null); assert.equal(again.ownerKeyAlreadyConfigured, true);
    await writeFile(secretPath, JSON.stringify(savedSecrets), { mode: 0o600 });
    server = spawn(process.execPath, [cli, 'serve'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise<void>((res, rej) => {
      const timeout = setTimeout(() => rej(new Error('local server did not start')), 5000);
      server!.stdout!.once('data', () => { clearTimeout(timeout); res(); });
      server!.once('exit', code => { clearTimeout(timeout); rej(new Error(`server exited ${code}`)); });
    });
    const status = await invoke('status'); const config = status.config as { paused: boolean; revision: number };
    assert.equal(config.paused, true); assert.equal(config.revision, 1);
    assert.equal((status.config as { mode: string }).mode, 'LIVE');
    assert.equal((status.config as { liveEnabled: boolean }).liveEnabled, false); // LIVE mode is not activation.
    await assert.rejects(invoke('provider-check'), (error: unknown) => {
      assert.equal(JSON.parse((error as { stdout: string }).stdout).error, 'FEED_SECRET_MISSING'); return true;
    });
    const changed = await invoke('quantities', '8', '0', '1');
    assert.deepEqual((changed.config as { strategySettings: { quantities: unknown } }).strategySettings.quantities, { SPX: 8, RUT: 0 });
    await assert.rejects(invoke('resume')); await assert.rejects(invoke('arbitrary-order'));
    const r = await fetch('http://127.0.0.1:8787/control', { method: 'POST', body: '{"command":"pause"}' });
    assert.equal(r.status, 401);
    const archivePath = join(dir, '.local/backup.json');
    const saved = await invoke('backup', archivePath); assert.equal(saved.encrypted, true);
    assert.equal((await stat(archivePath)).mode & 0o077, 0);
    const archive = JSON.parse(await readFile(archivePath, 'utf8'));
    assert.equal(archive.format, 'uta-encrypted-state-v1'); assert.ok(archive.ciphertext.length > 16);
    await assert.rejects(invoke('backup', archivePath));
    await assert.rejects(invoke('restore', archivePath));
    await assert.rejects(invoke('activate-live', '00000000-0000-4000-8000-000000000000'));
  } finally {
    if (server && server.exitCode === null) {
      const stopped = new Promise<void>(res => server!.once('exit', () => res())); server.kill('SIGTERM'); await stopped;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test('fresh guided setup discovers accounts privately and verifies the feed without a running bot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-member-check-'));
  const cli = resolve('dist/cli.mjs'), mock = join(dir, 'mock.mjs');
  const invoke = async (...args: string[]) => {
    const result = await promisify(execFile)(process.execPath, ['--import', mock, cli, ...args], { cwd: dir });
    assert.doesNotMatch(result.stdout + result.stderr, /SYNTHETIC-|fixture-private/);
    return JSON.parse(result.stdout);
  };
  try {
    await writeFile(mock, `globalThis.fetch = async (url, init) => {
      if ((init.method ?? 'GET') !== 'GET') throw Error('Unexpected network mutation');
      if (url === 'https://api.tradier.com/v1/user/profile') return Response.json({profile:{account:
        ['SYNTHETIC-1111','SYNTHETIC-2222','SYNTHETIC-B2222'].map(account_number => ({account_number}))}});
      if (url === 'https://api.tradier.com/v1/accounts/SYNTHETIC-1111/balances') return Response.json({balances:{}});
      if (url === 'https://alerts.example.com/api/bot') return Response.json({version:1,readOnly:true,pollingIntervalSeconds:30,
        alerts:'/api/bot/alerts',webhook:{registration:'/api/bot/webhook',verification:'/api/bot/webhook/verify',test:'/api/bot/webhook/test'}});
      if (url === 'https://alerts.example.com/api/bot/alerts') return Response.json({version:1,pollingIntervalSeconds:30,
        generatedAt:new Date().toISOString(),data:[{symbol:'SPX',alert:null},{symbol:'RUT',alert:null}]});
      throw Error('Unexpected destination');
    };`);
    await invoke('setup');
    const secrets = join(dir, '.local/secrets.json'), config = join(dir, '.local/config.json');
    await writeFile(secrets, JSON.stringify({ ...JSON.parse(await readFile(secrets, 'utf8')),
      TRADIER_ACCESS_TOKEN: 'fixture-private', TRADE_ALERT_API_ORIGIN: 'https://alerts.example.com',
      TRADE_ALERT_API_KEY: 'fixture-private' }));
    assert.deepEqual((await invoke('tradier-accounts')).accounts, ['***1111','***2222','***2222']);
    for (const suffix of ['2222','4444','11']) await assert.rejects(invoke('select-tradier', suffix));
    assert.equal(JSON.parse(await readFile(config, 'utf8')).accountId, null);
    assert.equal((await invoke('select-tradier', '1111')).account, '***1111');
    assert.equal((await invoke('connections')).connected, true);
    const saved = JSON.parse(await readFile(config, 'utf8'));
    assert.equal(saved.accountId, 'SYNTHETIC-1111'); assert.ok(saved.paused && !saved.liveEnabled);
    const description = await invoke('check-feed', 'description');
    assert.equal(description.authenticated, true); assert.ok(Date.parse(description.nextFetchAt) > Date.now());
    await assert.rejects(invoke('check-feed', 'snapshot'), (e: { stdout: string }) => JSON.parse(e.stdout).error === 'FEED_RATE_LIMIT');
    // Advance the fixture's persisted throttle instead of waiting for real time.
    const { LocalStore } = await import('../src/runtime/local-store.js');
    const db = new LocalStore(join(dir, '.local/feed-setup.sqlite'));
    try { await db.atomic(tx => tx.put('provider:alert-api:nextFetch', 0)); } finally { db.close(); }
    assert.equal((await invoke('check-feed', 'snapshot')).snapshotChecked, true);
    assert.deepEqual(JSON.parse(await readFile(config, 'utf8')), saved);
    await assert.rejects(stat(join(dir, '.local/state.sqlite')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
