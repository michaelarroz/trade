import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
let errors = 0;
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (path === 'scripts/lint.mjs') continue;
    if (entry.isDirectory()) { await walk(path); continue; }
    if (!/\.(tsx?|mjs)$/.test(path)) continue;
    const source = await readFile(path, 'utf8');
    if (/\bas any\b|@ts-ignore|@ts-nocheck|[ \t]+$/m.test(source)) { console.error(`Lint violation: ${path}`); errors++; }
  }
}
for (const dir of ['src', 'test', 'scripts']) await walk(dir);
if (errors) process.exitCode = 1; else console.log('Source hygiene passed; strict TypeScript is checked separately.');
