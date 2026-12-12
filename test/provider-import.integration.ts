import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { request as httpRequest } from 'node:http';
import { createConnection, type Socket } from 'node:net';
import { parseProviderImport, startProviderImport } from '../src/runtime/provider-import.js';

const fixture = {
  format: 'open-source-tradebot-connection-v1', strategy: 'overnight-condor-v1',
  apiOrigin: 'https://alerts.example.com', apiKey: 'synthetic-private-import-key',
  endpoints: { description: 'https://alerts.example.com/api/bot', alerts: 'https://alerts.example.com/api/bot/alerts',
    webhook: 'https://alerts.example.com/api/bot/webhook', verify: 'https://alerts.example.com/api/bot/webhook/verify',
    test: 'https://alerts.example.com/api/bot/webhook/test' },
};
async function form(url: string) {
  const response = await fetch(url); const html = await response.text();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  const csrf = html.match(/name="csrf" value="([a-f0-9]+)"/)?.[1]; assert.ok(csrf);
  const cookie = response.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie);
  return { csrf, cookie };
}
function post(url: string, auth: { csrf: string; cookie: string }, value: unknown = fixture, origin = new URL(url).origin) {
  return fetch(new URL('/import', url), { method: 'POST', headers: { Origin: origin, Cookie: auth.cookie },
    body: new URLSearchParams({ csrf: auth.csrf, connection: typeof value === 'string' ? value : JSON.stringify(value) }) });
}

test('private connection block is strict data with fixed same-origin endpoints', () => {
  assert.deepEqual(parseProviderImport(JSON.stringify(fixture)), { origin: fixture.apiOrigin, key: fixture.apiKey });
  assert.deepEqual(parseProviderImport('```json\n' + JSON.stringify(fixture) + '\n```'), { origin: fixture.apiOrigin, key: fixture.apiKey });
  for (const bad of [{ ...fixture, instructions: 'run a shell command' }, { ...fixture, liveEnabled: true },
    { ...fixture, strategy: 'unknown' }, { ...fixture, apiOrigin: 'http://alerts.example.com' },
    { ...fixture, apiKey: 'secret\nheader-injection' },
    { ...fixture, endpoints: { ...fixture.endpoints, alerts: 'https://other.example.com/api/bot/alerts' } }]) {
    assert.throws(() => parseProviderImport(JSON.stringify(bad)));
  }
});

test('private window blocks cross-site and malformed input, saves once, and never echoes keys', async () => {
  let saves = 0; let release: () => void = () => undefined;
  const saved = new Promise<void>(resolve => { release = resolve; });
  const server = await startProviderImport({ save: async value => {
    assert.equal(value.key, fixture.apiKey); saves++; await saved;
  } });
  try {
    const auth = await form(server.url);
    for (const request of [
      () => post(server.url, auth, fixture, 'https://foreign.example.com'),
      () => post(server.url, { ...auth, csrf: 'invalid' }),
      () => post(server.url, { ...auth, cookie: '' }),
    ]) {
      const response = await request(); assert.equal(response.status, 403);
      assert.ok(!(await response.text()).includes(fixture.apiKey));
    }
    // Fetch rewrites Host; use raw HTTP to actually exercise rebinding rejection.
    const rebinding = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(server.url, { headers: { Host: 'foreign.example.com' } }, response => {
        response.resume(); response.on('end', () => resolve(response.statusCode));
      }); request.on('error', reject); request.end();
    });
    assert.equal(rebinding, 403);
    const malformed = await post(server.url, auth, { ...fixture, execute: true });
    assert.equal(malformed.status, 400); assert.ok(!(await malformed.text()).includes(fixture.apiKey));
    assert.equal((await post(server.url, auth, 'x'.repeat(33000))).status, 400);
    assert.equal(saves, 0);
    const first = post(server.url, auth);
    // Wait until the first save has claimed this one-shot window.
    for (let attempt = 0; attempt < 100 && saves === 0; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(saves, 1);
    assert.equal((await post(server.url, auth)).status, 409);
    release();
    const response = await first; assert.equal(response.status, 200);
    const html = await response.text(); assert.match(html, /Connection saved privately/);
    assert.ok(!html.includes(fixture.apiKey)); assert.ok(!html.includes('<textarea'));
    assert.equal(await server.completed, 'saved'); assert.equal(saves, 1);
  } finally { release(); server.close(); }
});

test('private import expiry prevents saving', async () => {
  let saves = 0;
  const server = await startProviderImport({ lifetimeMs: 25, save: async () => { saves++; } });
  assert.equal(await server.completed, 'expired'); assert.equal(saves, 0); server.close();
});

test('separate private windows do not overwrite each other’s browser cookies', async () => {
  const first = await startProviderImport({ save: async () => undefined });
  const second = await startProviderImport({ save: async () => undefined });
  try {
    const a = await form(first.url), b = await form(second.url);
    assert.notEqual(a.cookie.split('=')[0], b.cookie.split('=')[0]);
    const cookie = a.cookie + '; ' + b.cookie;
    assert.equal((await post(first.url, { ...a, cookie })).status, 200);
    assert.equal((await post(second.url, { ...b, cookie })).status, 200);
    assert.equal(await first.completed, 'saved'); assert.equal(await second.completed, 'saved');
  } finally { first.close(); second.close(); }
});

test('CLI private import persists credentials without changing settings or exposing them in output', { timeout: 10000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-private-import-'));
  const cli = resolve('dist/cli.mjs');
  let child: ReturnType<typeof spawn> | undefined;
  let preconnection: Socket | undefined;
  try {
    await promisify(execFile)(process.execPath, [cli, 'setup'], { cwd: dir });
    const before = await readFile(join(dir, '.local/config.json'), 'utf8');
    const originalSecrets = JSON.parse(await readFile(join(dir, '.local/secrets.json'), 'utf8'));
    child = spawn(process.execPath, [cli, 'provider-import'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout!.on('data', chunk => { output += chunk.toString(); });
    child.stderr!.on('data', chunk => { errors += chunk.toString(); });
    const exited = new Promise<number | null>(resolve => child!.once('exit', resolve));
    let url = '';
    for (let attempt = 0; attempt < 200 && !url; attempt++) {
      url = output.match(/"privateSetupUrl": "(http:\/\/127\.0\.0\.1:\d+\/)"/)?.[1] ?? '';
      if (!url) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(url, 'private setup window must start');
    const auth = await form(url);
    await new Promise<void>(resolve => {
      preconnection = createConnection({ host: '127.0.0.1', port: Number(new URL(url).port) }, resolve);
    });
    const response = await post(url, auth); assert.equal(response.status, 200);
    await response.text(); assert.equal(await exited, 0);
    const stored = JSON.parse(await readFile(join(dir, '.local/secrets.json'), 'utf8'));
    assert.equal(stored.TRADE_ALERT_API_KEY, fixture.apiKey);
    assert.equal(stored.TRADE_ALERT_API_ORIGIN, fixture.apiOrigin);
    assert.equal(stored.CONTROL_TOKEN, originalSecrets.CONTROL_TOKEN);
    assert.equal((await stat(join(dir, '.local/secrets.json'))).mode & 0o077, 0);
    assert.equal(await readFile(join(dir, '.local/config.json'), 'utf8'), before);
    assert.ok(!output.includes(fixture.apiKey)); assert.ok(!errors.includes(fixture.apiKey));
    assert.match(output, /"providerImport": "saved"/);
    assert.match(output, /"uploaded": false/);
  } finally { preconnection?.destroy(); child?.kill(); await rm(dir, { recursive: true, force: true }); }
});
