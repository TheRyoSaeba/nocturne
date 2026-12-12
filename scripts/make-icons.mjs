import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const png = (svg, size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();

const mark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="12 16 168 168">
  <defs>
    <linearGradient id="tone" gradientUnits="userSpaceOnUse" x1="22" y1="30" x2="176" y2="168">
      <stop offset="0" stop-color="#4fe8cd"/><stop offset="0.34" stop-color="#3f97ff"/>
      <stop offset="0.66" stop-color="#8f5cff"/><stop offset="1" stop-color="#ff5fac"/>
    </linearGradient>
  </defs>
  <g fill="url(#tone)">
    <path d="M94.48 22.02A78 78 0 1 0 167.4 131.4A66 66 0 1 1 94.48 22.02Z"/>
    <rect x="105" y="69" width="13" height="34" rx="6.5"/><rect x="123" y="54" width="13" height="64" rx="6.5"/>
    <rect x="141" y="63" width="13" height="46" rx="6.5"/><rect x="159" y="73" width="13" height="26" rx="6.5"/>
  </g>
</svg>`;

const glyphs = {
  play: '<path d="M10 7.2v17.6a1 1 0 0 0 1.5.86l14-8.8a1 1 0 0 0 0-1.72l-14-8.8A1 1 0 0 0 10 7.2Z"/>',
  pause: '<rect x="8.5" y="7" width="5.4" height="18" rx="1.6"/><rect x="18.1" y="7" width="5.4" height="18" rx="1.6"/>',
  prev: '<rect x="7" y="8" width="3.4" height="16" rx="1.2"/><path d="M25 8.9v14.2a.9.9 0 0 1-1.4.76L12.5 16.8a.9.9 0 0 1 0-1.52l11.1-7.14a.9.9 0 0 1 1.4.76Z"/>',
  next: '<rect x="21.6" y="8" width="3.4" height="16" rx="1.2"/><path d="M7 8.9v14.2a.9.9 0 0 0 1.4.76l11.1-7.06a.9.9 0 0 0 0-1.52L8.4 8.14A.9.9 0 0 0 7 8.9Z"/>',
};

await mkdir('build', { recursive: true });
await mkdir('src/assets', { recursive: true });
await writeFile('build/icon.png', png(mark, 1024));
await writeFile('src/assets/icon.png', png(mark, 256));
await writeFile('src/assets/tray.png', png(mark, 32));
for (const [name, shape] of Object.entries(glyphs)) {
  for (const [tone, colour] of [['light', '#ffffff'], ['dark', '#1f1f1f']]) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="${colour}">${shape}</svg>`;
    await writeFile(`src/assets/thumb-${name}-${tone}.png`, png(svg, 32));
  }
}
console.log('Icons written');
