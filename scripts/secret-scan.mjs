import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
const patterns = [ /ibk_[a-f0-9]{64}/, /(?:sk-proj-|sk-live-)[A-Za-z0-9_-]{20,}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /AKIA[0-9A-Z]{16}/,
  /(?:signingSecret|access_token|refresh_token)\s*[=:]\s*["'][A-Za-z0-9_-]{35,}/,
  /\/Users\/[A-Za-z0-9._-]+\// ];
let paths;
try { paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n'); }
catch { paths = []; const walk = async dir => { for (const e of await readdir(dir, { withFileTypes: true })) {
  if (['node_modules', '.local', '.wrangler', 'dist', '.git', '.next', 'out'].includes(e.name)) continue;
  const p = join(dir, e.name); if (e.isDirectory()) await walk(p); else paths.push(p);
} }; await walk('.'); }
let failed = false;
for (const path of new Set(paths.filter(Boolean))) {
  if (path === 'scripts/secret-scan.mjs' || path === 'package-lock.json') continue;
  if (/(?:^|\/)(?:\.env(?:\.|$)|secrets\.json$)|\.(?:pem|key)$/.test(path)) { console.error(`Forbidden file: ${path}`); failed = true; }
  const source = await readFile(path, 'utf8');
  if (patterns.some(p => p.test(source))) { console.error(`Potential secret/private path: ${path} (value suppressed)`); failed = true; }
}
if (failed) process.exitCode = 1; else console.log('Secret and private-path scan passed. This supplements review; it is not a guarantee.');
