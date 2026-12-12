import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

test('one local setup window waits for agent checks between broker and provider entry', { timeout: 15000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tradebot-guided-connection-'));
  const cli = resolve('dist/cli.mjs');
  const invoke = (...args: string[]) => promisify(execFile)(process.execPath, [cli, ...args], { cwd: dir });
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await invoke('setup');
    const configPath = join(dir, '.local/config.json'), secretPath = join(dir, '.local/secrets.json');
    const config = await readFile(configPath, 'utf8');
    child = spawn(process.execPath, [cli, 'connection-setup', 'tradier'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout!.on('data', data => { output += data.toString(); });
    child.stderr!.on('data', data => { errors += data.toString(); });
    const exited = new Promise<number | null>(resolve => child!.once('exit', resolve));
    let url = '';
    for (let attempt = 0; attempt < 200 && !url; attempt++) {
      url = output.match(/"privateSetupUrl": "(http:\/\/127\.0\.0\.1:\d+\/)"/)?.[1] ?? '';
      if (!url) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(url);
    const sessionPath = join(dir, '.local/connection-setup-session.json');
    assert.equal((await stat(sessionPath)).mode & 0o077, 0);
    const session = JSON.parse(await readFile(sessionPath, 'utf8'));
    assert.ok(!output.includes(session.advanceToken));
    const form = async () => {
      const response = await fetch(url), html = await response.text();
      const csrf = html.match(/name="csrf" value="([a-f0-9]+)"/)?.[1]; assert.ok(csrf);
      const cookie = response.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie);
      assert.ok(!html.includes(session.advanceToken)); return { csrf, cookie, html };
    };
    const submit = (auth: { csrf: string; cookie: string }, values: Record<string, string>) => fetch(new URL('/import', url), {
      method: 'POST', redirect: 'manual', headers: { Origin: new URL(url).origin, Cookie: auth.cookie },
      body: new URLSearchParams({ csrf: auth.csrf, ...values }),
    });
    const broker = await form(); assert.match(broker.html, /Tradier API access token/);
    await assert.rejects(invoke('connection-setup-next', 'broker'));
    const brokerKey = 'synthetic-unified-broker-token';
    assert.equal((await submit(broker, { accessToken: brokerKey })).status, 303);
    const waiting = await (await fetch(url)).text();
    assert.match(waiting, /Wait for your agent/); assert.ok(!waiting.includes('<form'));
    assert.ok(!waiting.includes(brokerKey));
    assert.equal((await fetch(new URL('/advance', url), { method: 'POST', headers: { Cookie: broker.cookie, Origin: new URL(url).origin } })).status, 403);
    await assert.rejects(invoke('connection-setup-next', 'provider'));
    assert.equal((await submit(broker, { accessToken: brokerKey })).status, 409);
    assert.equal(JSON.parse(await readFile(secretPath, 'utf8')).TRADIER_ACCESS_TOKEN, brokerKey);
    assert.equal(JSON.parse((await invoke('connection-setup-next', 'broker')).stdout).state, 'next-ready');
    await assert.rejects(invoke('connection-setup-next', 'broker'));
    const provider = await form(); assert.match(provider.html, /Private connection block/);
    assert.notEqual(provider.csrf, broker.csrf);
    const providerKey = 'synthetic-unified-provider-key';
    const block = { format: 'open-source-tradebot-connection-v1', strategy: 'overnight-condor-v1',
      apiOrigin: 'https://alerts.example.com', apiKey: providerKey,
      endpoints: { description: 'https://alerts.example.com/api/bot', alerts: 'https://alerts.example.com/api/bot/alerts',
        webhook: 'https://alerts.example.com/api/bot/webhook', verify: 'https://alerts.example.com/api/bot/webhook/verify',
        test: 'https://alerts.example.com/api/bot/webhook/test' } };
    assert.equal((await submit(provider, { connection: JSON.stringify(block) })).status, 303);
    assert.match(await (await fetch(url)).text(), /Wait for your agent/);
    assert.equal(JSON.parse((await invoke('connection-setup-next', 'provider')).stdout).state, 'complete');
    const done = await (await fetch(url)).text(); assert.match(done, /Connections saved privately/);
    assert.equal(await exited, 0);
    assert.equal(await readFile(configPath, 'utf8'), config);
    const secrets = JSON.parse(await readFile(secretPath, 'utf8'));
    assert.equal(secrets.TRADE_ALERT_API_KEY, providerKey); assert.equal(secrets.TRADIER_ACCESS_TOKEN, brokerKey);
    for (const value of [providerKey, brokerKey, session.advanceToken]) assert.ok(![output, errors, done].some(text => text.includes(value)));
    assert.match(output, /"setupStep": "broker"/); assert.match(output, /"setupStep": "provider"/);
    assert.match(output, /"connectionSetup": "saved"/);
    await assert.rejects(stat(sessionPath));
  } finally { child?.kill(); await rm(dir, { recursive: true, force: true }); }
});
