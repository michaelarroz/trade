import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('real CLI setup and authenticated local server keep safe defaults and reject arbitrary orders', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uta-cli-'));
  const cli = resolve('dist/cli.mjs');
  const invoke = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, ...args], { cwd: dir })).stdout) as Record<string, unknown>;
  let server: ReturnType<typeof spawn> | undefined;
  try {
    const guide = await invoke('strategy-guide', 'infolytics-overnight-v1');
    assert.equal(guide.instructionsSource, 'repository'); assert.equal(guide.liveReady, false);
    await assert.rejects(invoke('strategy-guide', 'unknown-strategy'));
    const setup = await invoke('setup'); assert.equal(setup.liveEnabled, false);
    assert.deepEqual(await invoke('strategy-guide'), guide);
    assert.equal((await stat(join(dir, '.local/secrets.json'))).mode & 0o077, 0);
    server = spawn(process.execPath, [cli, 'serve'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise<void>((res, rej) => {
      const timeout = setTimeout(() => rej(new Error('local server did not start')), 5000);
      server!.stdout!.once('data', () => { clearTimeout(timeout); res(); });
      server!.once('exit', code => { clearTimeout(timeout); rej(new Error(`server exited ${code}`)); });
    });
    const status = await invoke('status'); const config = status.config as { paused: boolean; revision: number };
    assert.equal(config.paused, true); assert.equal(config.revision, 1);
    await assert.rejects(invoke('provider-check'), (error: unknown) => {
      assert.equal(JSON.parse((error as { stdout: string }).stdout).error, 'FEED_SECRET_MISSING'); return true;
    });
    const changed = await invoke('quantities', '8', '0', '1');
    assert.deepEqual((changed.config as { strategySettings: { quantities: unknown } }).strategySettings.quantities, { SPX: 8, RUT: 0 });
    await assert.rejects(invoke('resume')); await assert.rejects(invoke('arbitrary-order'));
    const r = await fetch('http://127.0.0.1:8787/control', { method: 'POST', body: '{"command":"pause"}' });
    assert.equal(r.status, 401);
  } finally {
    if (server && server.exitCode === null) {
      const stopped = new Promise<void>(res => server!.once('exit', () => res())); server.kill('SIGTERM'); await stopped;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
