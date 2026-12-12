import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { validateBundle } from './install.mjs';

// Read-only acceptance check. Never executes downloaded code or sends credentials.
export async function verifyDeployment(origin, fetcher = fetch) {
  const site = new URL(origin);
  assert.ok(site.protocol === 'https:' && site.pathname === '/' && !site.username && !site.password && !site.search && !site.hash,
    'Supply only the public HTTPS instructions-site origin');
  const get = async (path, limit = 2 * 1024 * 1024) => {
    assert.ok(path.startsWith('/') && !path.startsWith('//'));
    const url = new URL(path, site);
    assert.equal(url.origin, site.origin);
    assert.ok(!url.search && !url.hash);
    const response = await fetcher(url, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200, `${path}: expected 200 without redirects`);
    assert.ok(response.body, `${path}: empty response`);
    const chunks = []; let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length; assert.ok(size <= limit, `${path}: response too large`); chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  };
  const latest = JSON.parse(await get('/api/v1/manifest.json'));
  assert.equal(latest.apiVersion, 1);
  assert.equal(latest.service, 'universal-trade-agent-instructions');
  assert.match(latest.releaseId, /^[a-f0-9]{64}$/);
  const prefix = `/api/v1/releases/${latest.releaseId}/`;
  assert.equal(latest.manifest, prefix + 'manifest.json');
  const pinned = JSON.parse(await get(latest.manifest));
  assert.deepEqual(pinned, latest, 'Latest and pinned manifests differ');
  const discovery = (await get('/llms.txt')).toString();
  assert.ok(discovery.includes(latest.manifest), 'Discovery does not identify the pinned release');
  const failures = []; const verified = new Map();
  for (const [name, meta] of Object.entries(pinned.resources)) {
    try {
      assert.ok(meta.href.startsWith(prefix), 'Resource is not pinned');
      const bytes = await get(meta.href, name === 'installation.json' ? 16 * 1024 * 1024 : undefined);
      assert.equal(bytes.length, meta.bytes, 'Byte count mismatch');
      assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.sha256, 'Checksum mismatch');
      verified.set(name, bytes);
    } catch (error) { failures.push({ resource: name, error: error.message }); }
  }
  if (verified.has('installation.json')) {
    const bundle = JSON.parse(verified.get('installation.json'));
    assert.equal(bundle.releaseId, pinned.releaseId);
    validateBundle(bundle);
  }
  const html = (await get('/')).toString();
  for (const [, href] of html.matchAll(/href="(\/guides\/[^"#]+)"/g)) {
    try { await get(href); } catch (error) { failures.push({ resource: href, error: error.message }); }
  }
  for (const path of ['/mcp', '/control', '/webhooks/trade-alerts', '/api/v1/missing-acceptance-resource.json']) {
    let response = await fetcher(new URL(path, site), { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(30_000) });
    // Static hosts may canonicalize a missing extensionless route before 404.
    // Only follow that exact same-origin slash redirect; never a homepage rewrite.
    if ([301, 302, 307, 308].includes(response.status) && response.headers.get('location')) {
      const next = new URL(response.headers.get('location'), site);
      if (next.href === new URL(path + '/', site).href) {
        await response.body?.cancel();
        response = await fetcher(next, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(30_000) });
      }
    }
    await response.body?.cancel();
    if (response.status !== 404) failures.push({ resource: path, error: `Expected absent endpoint (404), received ${response.status}` });
  }
  return { origin: site.origin, releaseId: pinned.releaseId, verifiedResources: verified.size,
    passed: failures.length === 0, failures, deployedByThisCheck: false, brokerCalls: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert.equal(process.argv.length, 3, 'Usage: npm run verify:deployment -- https://YOUR_SITE');
    const result = await verifyDeployment(process.argv[2]);
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
