import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { build as viteBuild } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

const packages = new Set();
const note = (id) => {
  const parts = id.replace(/\0/g, '').split('?')[0].replaceAll('\\', '/').split('node_modules/');
  if (parts.length < 2) return;
  const [first, second] = parts.at(-1).split('/');
  const name = first.startsWith('@') ? `${first}/${second}` : first;
  packages.add(path.resolve(parts.slice(0, -1).join('node_modules/') || '.', 'node_modules', name));
};

const node = await esbuild.build({
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  entryPoints: ['src/main/main.ts', 'src/main/scanWorker.ts', 'src/preload/preload.ts', 'src/preload/cardPreload.ts'],
  outdir: 'dist/notices',
  write: false,
  metafile: true,
  logLevel: 'error',
});
Object.keys(node.metafile.inputs).forEach(note);

await viteBuild({
  configFile: 'vite.config.mts',
  logLevel: 'error',
  build: { write: false },
  plugins: [{ name: 'collect-packages', buildEnd() { for (const id of this.getModuleIds()) note(id); } }],
});

const entries = new Map();
for (const folder of packages) {
  let info;
  try {
    info = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));
  } catch {
    continue;
  }
  const files = (await readdir(folder)).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).sort();
  const texts = await Promise.all(files.map((f) => readFile(path.join(folder, f), 'utf8')));
  const author = typeof info.author === 'string' ? info.author : info.author?.name;
  entries.set(`${info.name} ${info.version}`, [
    `${info.name} ${info.version}`,
    `License: ${info.license ?? 'see below'}`,
    ...(texts.length ? [] : author ? [`Author: ${author}`] : []),
    '',
    texts.join('\n\n').replace(/\r\n/g, '\n').trim(),
  ].join('\n').trim());
}

const list = [...entries].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text);
const divider = `\n\n${'-'.repeat(72)}\n\n`;
await writeFile('THIRD-PARTY-NOTICES.txt', `Nocturne includes the open-source software listed below.${divider}${list.join(divider)}\n`);
console.log(`Notices for ${list.length} packages`);
