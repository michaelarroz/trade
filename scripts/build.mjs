import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
await mkdir('dist', { recursive: true });
const result = await build({ entryPoints: ['src/runtime/worker.ts'], outfile: 'dist/worker.mjs',
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022', metafile: true, minify: true });
await build({ entryPoints: ['src/cli.ts'], outfile: 'dist/cli.mjs', bundle: true,
  format: 'esm', platform: 'node', target: 'node22', packages: 'external' });
await build({ entryPoints: ['src/paper/worker.ts'], outfile: 'dist/paper-worker.mjs', bundle: true,
  format: 'esm', platform: 'browser', target: 'es2022', minify: true });
const { readFile } = await import('node:fs/promises');
const worker = await readFile('dist/worker.mjs');
await writeFile('dist/build-report.json', JSON.stringify({ workerBytes: worker.length, gzipBytes: gzipSync(worker).length,
  inputs: Object.keys(result.metafile.inputs).length, liveExecutionAvailable: true, liveEnabledByDefault: false }, null, 2) + '\n');
console.log('Built live-capable Worker and CLI; explicit member activation is required.');
await import('./lab-build.mjs');
