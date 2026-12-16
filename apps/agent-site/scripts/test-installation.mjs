import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractBundle } from './install.mjs';

// Exercise the published package, outside the source checkout and without .git.
const output = resolve(dirname(fileURLToPath(import.meta.url)), '../out');
const manifest = JSON.parse(await readFile(join(output, 'api/v1/manifest.json'), 'utf8'));
const bundle = JSON.parse(await readFile(join(output, manifest.installation.bundle.href), 'utf8'));
const directory = await mkdtemp(join(tmpdir(), 'uta-api-installation-'));
try {
  await extractBundle(bundle, directory);
  assert.ok(!(await readdir(directory)).includes('.git'));
  assert.ok(process.env.npm_execpath, 'Run this check with npm run test:installation');
  for (const args of [['ci'], ['run', 'validate'], ['run', 'test:runtime'], ['run', 'demo'],
    ['run', 'cli', '--', 'setup'], ['run', 'cli', '--', 'deployment-plan', 'member-release-check'],
    ['exec', '--', 'wrangler', 'deploy', '--dry-run', '--config', '.local/worker.json']]) {
    const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd: directory, stdio: 'inherit', timeout: 180_000,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    assert.equal(result.status, 0, `Extracted installation failed: npm ${args.join(' ')}`);
  }
  const draft = JSON.parse(await readFile(join(directory, '.local/config.json'), 'utf8'));
  assert.equal(draft.mode, 'LIVE');
  assert.equal(draft.broker, 'tradier');
  assert.equal(draft.accountId, null);
  assert.ok(draft.paused && !draft.liveEnabled);
  assert.deepEqual(draft.strategySettings.quantities, { SPX: 0, RUT: 0 });
  console.log('Fresh API bundle passed dependency installation, validation, runtime tests and simulation without Git metadata.');
} finally {
  await rm(directory, { recursive: true, force: true });
}
