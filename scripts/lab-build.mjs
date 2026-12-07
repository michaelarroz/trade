import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
await mkdir('dist/lab-ui', { recursive: true });
await build({ entryPoints: ['src/lab/ui.tsx'], outfile: 'dist/lab-ui/app.js', bundle: true, minify: true,
  format: 'esm', platform: 'browser', target: 'es2022', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
const require = createRequire(import.meta.url);
const tailwind = join(dirname(require.resolve('@tailwindcss/cli/package.json')), 'dist/index.mjs');
execFileSync(process.execPath, [tailwind, '-i', 'src/lab/styles.css', '-o', 'dist/lab-ui/app.css', '--minify'], { stdio: 'inherit' });
await writeFile('dist/lab-ui/index.html', '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Source Tradebot — internal simulation</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
await build({ entryPoints: ['src/lab/worker.ts'], outfile: 'dist/lab-worker.mjs', bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true });
console.log('Built separate simulation-only interface and Worker. No broker transport is included.');
