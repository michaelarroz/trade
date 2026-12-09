import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, stat, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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
    assert.deepEqual(await invoke('strategy-guide'), guide);
    assert.equal((await stat(join(dir, '.local/secrets.json'))).mode & 0o077, 0);
    await invoke('select-mode', 'live');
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
    assert.equal((status.config as { mode: string }).mode, 'SIMULATION'); // A local draft cannot activate the service.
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
