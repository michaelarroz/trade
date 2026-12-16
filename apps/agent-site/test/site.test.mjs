import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPreviewServer } from '../scripts/preview.mjs';
import { extractBundle, install, validateBundle } from '../scripts/install.mjs';
import { verifyDeployment } from '../scripts/verify-deployment.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '../..');
const out = resolve(app, 'out');
const manifest = JSON.parse(await readFile(join(out, 'api/v1/manifest.json'), 'utf8'));
const bytesAt = href => readFile(join(out, href));
const bundle = JSON.parse(await bytesAt(manifest.installation.bundle.href));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('pinned resources and source bundle match the exact published bytes and current source', async () => {
  assert.equal(manifest.apiVersion, 1);
  assert.match(manifest.releaseId, /^[a-f0-9]{64}$/);
  assert.equal(manifest.runtime.gitRequired, false);
  assert.equal(manifest.readOnly, true);
  assert.deepEqual(JSON.parse(await bytesAt(manifest.manifest)), manifest);
  for (const resource of Object.values(manifest.resources)) {
    assert.ok(resource.href.startsWith(`/api/v1/releases/${manifest.releaseId}/`));
    assert.match(resource.href, /\.[a-z0-9]+$/, 'Published files need an extension to avoid Amplify directory redirects');
    const bytes = await bytesAt(resource.href);
    assert.equal(hash(bytes), resource.sha256, resource.href);
    assert.equal(bytes.length, resource.bytes);
  }
  assert.equal(bundle.releaseId, manifest.releaseId);
  assert.deepEqual(await bytesAt(manifest.resources.LICENSE.href), await readFile(join(root, 'LICENSE')));
  assert.deepEqual(await bytesAt('/guides/LICENSE.txt'), await readFile(join(root, 'LICENSE')));
  const entries = validateBundle(bundle);
  for (const file of entries) {
    assert.deepEqual(file.bytes, await readFile(join(root, file.path)), file.path);
    assert.doesNotMatch(file.path, /(?:^|\/)(?:\.local|\.git|\.env|node_modules|apps|dist|\.wrangler)(?:\/|$)/);
  }
});

test('public API workflow is read-only and keeps member control on the separate installation', async () => {
  const instructions = JSON.parse(await bytesAt(manifest.instructions.href));
  assert.deepEqual(instructions.supportedBrokers, ['tradier']);
  assert.equal(instructions.publicService.acceptsCredentials, false);
  assert.equal(instructions.publicService.acceptsMemberConfiguration, false);
  assert.equal(instructions.publicService.executesTrades, false);
  assert.equal(instructions.publicService.hasMcpServer, false);
  assert.equal(instructions.memberControl.path, '/control');
  assert.match(instructions.memberControl.origin, /never this public site/);
  for (const step of instructions.steps) {
    for (const href of [...(step.documents ?? []), ...[step.document, step.catalog].filter(Boolean)]) await bytesAt(href);
  }
  // The agent must discover the complete, pinned hosting guide without a human finding it.
  const hostingGuide = manifest.resources['docs/cloudflare-setup.md'];
  assert.equal(instructions.steps.find(step => step.id === 'host').document, hostingGuide.href);
  assert.equal(instructions.hosting.guide, hostingGuide.href);
  assert.ok(instructions.steps.find(step => step.id === 'read').documents.includes(hostingGuide.href));
  assert.ok((await bytesAt('/llms.txt')).toString().includes(hostingGuide.href));
  assert.deepEqual(instructions.alertConnections.required, ['authenticated_alert_api', 'signed_webhook']);
  const strategies = JSON.parse(await bytesAt(manifest.strategies.href));
  assert.deepEqual(strategies.strategies.map(strategy => strategy.id), ['overnight-condor-v1']);
  assert.deepEqual(strategies.supportedBrokers, ['tradier']);
  assert.deepEqual(strategies.strategies[0].executionModes, { tradier: 'MARKET' });
  assert.ok(bundle.files.some(file => file.path === 'wrangler.paper.jsonc'));
  assert.ok(bundle.files.some(file => file.path === 'docs/member-start.md'));
  const prompt = await bytesAt('/guides/member-agent-prompt.txt');
  assert.deepEqual(prompt, await bytesAt(manifest.resources['docs/member-agent-prompt.txt'].href));
  const html = (await bytesAt('/index.html')).toString();
  for (const step of ['tradier-accounts', 'select-tradier', 'check-feed description', 'check-feed snapshot']) {
    assert.ok(prompt.includes(step) && html.includes(step), 'Missing guided setup step ' + step);
  }
  const api = JSON.parse(await bytesAt(manifest.resources['openapi.json'].href));
  for (const [path, methods] of Object.entries(api.paths)) {
    assert.deepEqual(Object.keys(methods), ['get']);
    JSON.parse(await bytesAt(path));
  }
  const schema = JSON.parse(await bytesAt(manifest.resources['control.schema.json'].href));
  assert.ok(JSON.stringify(schema).includes('activate-live'));
  assert.ok(JSON.stringify(schema).includes('ENABLE LIVE TRADING'));
  assert.equal(JSON.parse(await bytesAt(manifest.resources['config.example.json'].href)).liveEnabled, false);
});

test('installer refuses tampering, unsafe paths and duplicate paths before writing', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'uta-installer-validation-'));
  try {
    const badHash = structuredClone(bundle);
    badHash.files[0].sha256 = '0'.repeat(64);
    await assert.rejects(extractBundle(badHash, join(temporary, 'invalid')), /CHECKSUM/);
    for (const path of ['../outside.mjs', '/outside.mjs', 'src/../../outside.ts', '.local/secrets.json', 'src/.private/secret.ts', 'src\\evil.ts']) {
      const unsafe = structuredClone(bundle); unsafe.files[0].path = path;
      assert.throws(() => validateBundle(unsafe), /UNSAFE/);
    }
    const duplicate = structuredClone(bundle); duplicate.files.push(duplicate.files[0]);
    assert.throws(() => validateBundle(duplicate), /DUPLICATE/);
    assert.deepEqual(await readdir(temporary), []);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('source installation works without Git and refuses overwrite or a symlink destination', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'uta-install-'));
  try {
    const directory = join(temporary, 'My Trading Bot');
    const result = await extractBundle(bundle, directory);
    assert.equal(result.tradingEnabled, false);
    assert.equal(result.files, bundle.files.length);
    assert.ok(!(await readdir(directory)).includes('.git'));
    assert.ok(!(await readdir(directory)).includes('.local'));
    await writeFile(join(directory, 'keep.txt'), 'member-owned state');
    await assert.rejects(extractBundle(bundle, directory), /EMPTY_REAL_DIRECTORY/);
    assert.equal(await readFile(join(directory, 'keep.txt'), 'utf8'), 'member-owned state');
    const link = join(temporary, 'link'); await symlink(directory, link, 'dir');
    await assert.rejects(extractBundle(bundle, link), /EMPTY_REAL_DIRECTORY/);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('network installer uses pinned same-origin HTTPS artifacts, verifies hash and rejects release mismatch', async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'uta-network-installer-'));
  let tamper = false;
  let mismatch = false;
  let foreignArtifact = false;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input); requests.push(url);
    assert.equal(url.origin, 'https://setup.example.test');
    assert.equal(options.redirect, 'error');
    const alteredBundle = JSON.stringify({ ...bundle, releaseId: '0'.repeat(64) });
    if (url.pathname === manifest.manifest) {
      const response = structuredClone(manifest);
      if (mismatch) response.installation.bundle.sha256 = hash(alteredBundle);
      if (foreignArtifact) response.installation.bundle.href = 'https://untrusted.example/installation.json';
      return Response.json(response);
    }
    if (url.pathname === manifest.installation.bundle.href) return new Response(tamper ? '{}' : mismatch ? alteredBundle : await bytesAt(url.pathname));
    throw new Error('Unexpected network request');
  });
  try {
    const result = await install(`https://setup.example.test${manifest.manifest}`, join(temporary, 'installed'));
    assert.equal(result.releaseId, manifest.releaseId);
    assert.equal(requests.length, 2);
    tamper = true;
    await assert.rejects(install(`https://setup.example.test${manifest.manifest}`, join(temporary, 'tampered')), /CHECKSUM/);
    tamper = false;
    mismatch = true;
    await assert.rejects(install(`https://setup.example.test${manifest.manifest}`, join(temporary, 'mismatch')), /RELEASE_MISMATCH/);
    mismatch = false;
    foreignArtifact = true;
    await assert.rejects(install(`https://setup.example.test${manifest.manifest}`, join(temporary, 'foreign')), /INVALID_ARTIFACT/);
    for (const url of ['http://setup.example.test/api/v1/manifest.json', 'https://setup.example.test/api/v1/manifest.json?key=not-a-secret', 'https://user:pass@setup.example.test/api/v1/manifest.json']) {
      await assert.rejects(install(url, join(temporary, 'unsafe')), /PUBLIC_HTTPS/);
    }
    assert.deepEqual(await readdir(temporary), ['installed']);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('public guide serves instructions and source links, never trading or member controls', async () => {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(origin);
    assert.equal(page.status, 200);
    const html = await page.text();
    const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)?.[1] ?? 'BODY_MISSING';
    const visible = body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, '').trim();
    assert.match(visible, /Set up your/);
    assert.match(visible, /Open Source Tradebot/);
    assert.doesNotMatch(visible, /Universal Trade Agent/);
    assert.match(visible, /bot repository is public/);
    assert.match(visible, /Simulation only/);
    assert.match(html, /https:\/\/github.com\/michaelarroz\/trade/);
    assert.doesNotMatch(html, /<form\b|<input\b|<textarea\b|<iframe\b/);
    assert.equal((html.match(/<button\b/g) ?? []).length, 1, 'Only the public prompt copy button is allowed');
    assert.match(html, /Copy &amp; paste into your AI agent/);
    for (const [, href] of html.matchAll(/href="(\/guides\/[^"#]+)"/g)) {
      assert.equal((await fetch(origin + href)).status, 200, href);
    }
    const discovery = await fetch(`${origin}/llms.txt`);
    assert.match(await discovery.text(), /api\/v1\/manifest.json/);
    const api = await fetch(`${origin}/api/v1/manifest.json`);
    assert.match(api.headers.get('content-type'), /application\/json/);
    assert.equal((await api.json()).releaseId, manifest.releaseId);
    for (const path of ['/control', '/webhooks/trade-alerts', '/mcp', '/api/v1/unknown.json', '/api/lab/state', '/api/lab/login', '/app.js']) {
      assert.equal((await fetch(origin + path)).status, 404, path);
    }
    assert.equal((await fetch(origin + '/api/v1/manifest.json', { method: 'POST', body: '{}' })).status, 405);
    assert.equal((await fetch(origin + '/api/v1/manifest.json?account=example')).status, 400);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('deployment verifier detects hosting redirects even when exported files exist', async () => {
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = `http://127.0.0.1:${server.address().port}`;
  let redirectLicense = false;
  const fetcher = (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://instructions.example.test');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');
    if (redirectLicense && url.pathname === manifest.resources.LICENSE.href) {
      return Promise.resolve(new Response(null, { status: 301, headers: { Location: url.pathname + '/' } }));
    }
    if (url.pathname === '/mcp') return Promise.resolve(new Response(null, { status: 301, headers: { Location: '/mcp/' } }));
    return fetch(local + url.pathname, init);
  };
  try {
    const good = await verifyDeployment('https://instructions.example.test', fetcher);
    assert.equal(good.passed, true, JSON.stringify(good.failures));
    redirectLicense = true;
    const broken = await verifyDeployment('https://instructions.example.test', fetcher);
    assert.equal(broken.passed, false);
    assert.deepEqual(broken.failures.map(failure => failure.resource), ['LICENSE']);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
