import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
await mkdir('dist', { recursive: true });
const result = await build({ entryPoints: ['src/runtime/worker.ts'], outfile: 'dist/worker.mjs',
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022', metafile: true, minify: true });
await build({ entryPoints: ['src/cli.ts'], outfile: 'dist/cli.mjs', bundle: true,
  format: 'esm', platform: 'node', target: 'node22', packages: 'external' });
const { readFile } = await import('node:fs/promises');
const worker = await readFile('dist/worker.mjs');
await writeFile('dist/build-report.json', JSON.stringify({ workerBytes: worker.length, gzipBytes: gzipSync(worker).length,
  inputs: Object.keys(result.metafile.inputs).length, liveEnabled: false }, null, 2) + '\n');
console.log('Built simulation Worker and CLI; live execution is disabled.');
