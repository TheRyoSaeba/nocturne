import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { build as viteBuild } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

await rm('dist', { recursive: true, force: true });

const node = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  minify: true,
  logLevel: 'warning',
};

await esbuild.build({ ...node, entryPoints: ['src/main/main.ts', 'src/main/scanWorker.ts'], outdir: 'dist/main' });
await esbuild.build({ ...node, entryPoints: ['src/preload/preload.ts', 'src/preload/cardPreload.ts'], outdir: 'dist/preload' });
await viteBuild({ configFile: 'vite.config.mts', logLevel: 'warn' });
await cp('src/assets', 'dist/assets', { recursive: true });

console.log('Build complete');
