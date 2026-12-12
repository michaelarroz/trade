import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { parseBrokerImport } from '../src/runtime/broker-import.js';

test('broker input validates private token fields without accepting passwords or settings', () => {
  assert.throws(() => parseBrokerImport('tradier', new URLSearchParams({ accessToken: 'short' })));
  assert.throws(() => parseBrokerImport('tradier', new URLSearchParams({ accessToken: 'synthetic-token\nextra-header' })));
  assert.throws(() => parseBrokerImport('tastytrade', new URLSearchParams({ clientSecret: 'synthetic-client-secret-only' })));
  assert.deepEqual(parseBrokerImport('tradier', new URLSearchParams({ accessToken: '  synthetic-tradier-private-token  ' })),
    { TRADIER_ACCESS_TOKEN: 'synthetic-tradier-private-token' });
});

for (const broker of ['tradier', 'tastytrade'] as const) {
  test(`${broker} private CLI window saves only chosen credentials and preserves account/risk settings`, { timeout: 10000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tradebot-broker-import-'));
    const cli = resolve('dist/cli.mjs');
    let child: ReturnType<typeof spawn> | undefined;
    try {
      await promisify(execFile)(process.execPath, [cli, 'setup'], { cwd: dir });
      const configFile = join(dir, '.local/config.json'), secretFile = join(dir, '.local/secrets.json');
      const config = await readFile(configFile, 'utf8');
      const original = JSON.parse(await readFile(secretFile, 'utf8'));
      // An identical existing token is allowed; changing it needs separate review.
      if (broker === 'tradier') original.TRADIER_ACCESS_TOKEN = 'synthetic-tradier-private-token';
      original.TRADE_ALERT_API_KEY = 'synthetic-unrelated-feed-key';
      await writeFile(secretFile, JSON.stringify(original), { mode: 0o600 });
      child = spawn(process.execPath, [cli, 'broker-import', broker], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '', errors = '';
      child.stdout!.on('data', value => { output += value.toString(); });
      child.stderr!.on('data', value => { errors += value.toString(); });
      const exited = new Promise<number | null>(resolve => child!.once('exit', resolve));
      let url = '';
      for (let attempt = 0; attempt < 200 && !url; attempt++) {
        url = output.match(/"privateSetupUrl": "(http:\/\/127\.0\.0\.1:\d+\/)"/)?.[1] ?? '';
        if (!url) await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.ok(url);
      const page = await fetch(url), html = await page.text();
      assert.match(html, /type="password"/); assert.ok(!html.includes('<textarea'));
      const csrf = html.match(/name="csrf" value="([a-f0-9]+)"/)?.[1]; assert.ok(csrf);
      const cookie = page.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie);
      const values: Record<string, string> = broker === 'tradier' ? { accessToken: 'synthetic-tradier-private-token' }
        : { clientSecret: 'synthetic-tasty-client-secret', refreshToken: 'synthetic-tasty-refresh-token' };
      const submit = (data: Record<string, string>, origin = new URL(url).origin) => fetch(new URL('/import', url), {
        method: 'POST', headers: { Origin: origin, Cookie: cookie }, body: new URLSearchParams({ csrf, ...data }),
      });
      assert.equal((await submit(values, 'https://foreign.example.com')).status, 403);
      assert.equal((await submit({ ...values, liveEnabled: 'true' })).status, 403);
      if (broker === 'tradier') {
        const rejected = await submit({ accessToken: 'synthetic-different-private-token' });
        assert.equal(rejected.status, 400); assert.ok(!(await rejected.text()).includes('synthetic-different'));
        assert.deepEqual(JSON.parse(await readFile(secretFile, 'utf8')), original);
      }
      const saved = await submit(values); assert.equal(saved.status, 200);
      const resultHtml = await saved.text(); assert.match(resultHtml, /Connection saved privately/);
      assert.equal(await exited, 0);
      const stored = JSON.parse(await readFile(secretFile, 'utf8'));
      assert.deepEqual(stored, { ...original, ...parseBrokerImport(broker, new URLSearchParams(values)) });
      assert.equal((await stat(secretFile)).mode & 0o077, 0);
      assert.equal(await readFile(configFile, 'utf8'), config);
      for (const value of Object.values(values)) assert.ok(![output, errors, resultHtml].some(text => text.includes(value)));
      assert.match(output, /"brokerImport": "saved"/); assert.match(output, /"uploaded": false/);
    } finally { child?.kill(); await rm(dir, { recursive: true, force: true }); }
  });
}
