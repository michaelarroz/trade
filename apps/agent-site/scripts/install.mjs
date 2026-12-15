import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const roots = new Set(['package.json', 'package-lock.json', 'tsconfig.json', 'wrangler.jsonc', 'wrangler.lab.jsonc', 'wrangler.paper.jsonc',
  'config.schema.json', 'config.example.json', 'README.md', 'AGENTS.md', 'CLAUDE.md',
  'DISCLAIMER.md', 'SECURITY.md', 'LICENSE', '.gitignore']);

export function validateBundle(bundle) {
  if (bundle?.format !== 'uta-source-bundle-v1' || !Array.isArray(bundle.files) ||
      bundle.files.length === 0 || bundle.files.length > 1000) throw new Error('INVALID_BUNDLE');
  const seen = new Set();
  const entries = bundle.files.map(file => {
    if (typeof file.path !== 'string' || file.path.length > 250 ||
        !/^[A-Za-z0-9_./-]+$/.test(file.path) || file.path.startsWith('/') ||
        file.path.split('/').some(part => !part || part === '.' || part === '..') ||
        (!roots.has(file.path) && !/^(src|scripts|test|fixtures|docs)\/[A-Za-z0-9_-][A-Za-z0-9_./-]*\.(tsx?|css|mjs|md|json|txt)$/.test(file.path)) ||
        file.path.split('/').slice(0, -1).some(part => part.startsWith('.')) ||
        seen.has(file.path.toLowerCase())) throw new Error('UNSAFE_OR_DUPLICATE_PATH');
    seen.add(file.path.toLowerCase());
    if (file.encoding !== 'base64' || typeof file.data !== 'string' ||
        !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('INVALID_FILE');
    const bytes = Buffer.from(file.data, 'base64');
    if (bytes.toString('base64') !== file.data || hash(bytes) !== file.sha256) throw new Error('FILE_CHECKSUM_MISMATCH');
    return { path: file.path, bytes };
  });
  if (entries.reduce((total, file) => total + file.bytes.length, 0) > 12 * 1024 * 1024) throw new Error('BUNDLE_TOO_LARGE');
  for (const path of roots) if (!seen.has(path.toLowerCase())) throw new Error('INCOMPLETE_BUNDLE');
  const pkg = JSON.parse(entries.find(file => file.path === 'package.json').bytes.toString('utf8'));
  if (pkg.name !== 'universal-trade-agent') throw new Error('UNEXPECTED_PACKAGE');
  return entries;
}

export async function extractBundle(bundle, directory) {
  // Validate every path and byte before touching the destination. No code is executed.
  const entries = validateBundle(bundle);
  const destination = resolve(directory);
  const existing = await lstat(destination).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink() || (await readdir(destination)).length)) {
    throw new Error('DESTINATION_MUST_BE_AN_EMPTY_REAL_DIRECTORY');
  }
  await mkdir(destination, { recursive: true, mode: 0o700 });
  for (const file of entries) {
    const target = join(destination, file.path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, file.bytes, { flag: 'wx', mode: 0o600 });
  }
  return { directory: destination, files: entries.length, tradingEnabled: false };
}

async function download(url, limit) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !response.body) throw new Error('DOWNLOAD_FAILED');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('DOWNLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function install(manifestUrl, directory) {
  const origin = new URL(manifestUrl);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash) {
    throw new Error('PUBLIC_HTTPS_MANIFEST_REQUIRED');
  }
  const manifest = JSON.parse((await download(origin, 1024 * 1024)).toString('utf8'));
  if (manifest.apiVersion !== 1 || manifest.service !== 'universal-trade-agent-instructions' ||
      !/^[a-f0-9]{64}$/.test(manifest.releaseId)) throw new Error('UNSUPPORTED_MANIFEST');
  const artifact = manifest.installation?.bundle;
  const expectedPath = `/api/v1/releases/${manifest.releaseId}/installation.json`;
  if (artifact?.href !== expectedPath || !/^[a-f0-9]{64}$/.test(artifact.sha256)) throw new Error('INVALID_ARTIFACT');
  const bytes = await download(new URL(expectedPath, origin.origin), 16 * 1024 * 1024);
  if (hash(bytes) !== artifact.sha256) throw new Error('BUNDLE_CHECKSUM_MISMATCH');
  const bundle = JSON.parse(bytes.toString('utf8'));
  if (bundle.releaseId !== manifest.releaseId) throw new Error('RELEASE_MISMATCH');
  return { ...await extractBundle(bundle, directory), releaseId: manifest.releaseId };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--manifest' || args[2] !== '--directory') {
    console.error('Usage: node install.mjs --manifest https://YOUR_SITE/api/v1/manifest.json --directory "My Trading Bot"');
    process.exitCode = 1;
  } else {
    try { console.log(JSON.stringify(await install(args[1], args[3]))); }
    catch { console.error('Installation failed. Check the trusted HTTPS manifest, checksums and empty destination. No dependencies or trading commands were executed.'); process.exitCode = 1; }
  }
}
