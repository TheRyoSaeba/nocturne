import '@fontsource-variable/outfit';
import './styles/card.css';
import type { CardState } from '../shared/types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const card = $('card');
const cover = $('cover');
const backdrop = $('backdrop');
const fill = $('fill');

let state: CardState | null = null;
let receivedAt = 0;
let artId: string | null | undefined;

window.card.onState((next) => {
  state = next;
  receivedAt = performance.now();
  $('title').textContent = next.title;
  $('artist').textContent = next.artist;
  card.classList.toggle('is-playing', next.playing);
  card.classList.toggle('is-visible', next.visible);
  if (next.artId !== artId) {
    artId = next.artId;
    const image = artId ? `url("art://cover/${artId}?s=200")` : '';
    cover.style.backgroundImage = image;
    backdrop.style.backgroundImage = image;
  }
  progress();
});

function progress(): void {
  if (!state?.duration) return;
  const elapsed = state.playing ? ((performance.now() - receivedAt) / 1000) * state.rate : 0;
  fill.style.width = `${Math.min(100, ((state.position + elapsed) / state.duration) * 100)}%`;
}
setInterval(progress, 250);

const on = (id: string, run: () => void) => $(id).addEventListener('click', (event) => {
  event.stopPropagation();
  run();
});
on('prev', () => window.card.command('prev'));
on('toggle', () => window.card.command('toggle'));
on('next', () => window.card.command('next'));
on('close', () => window.card.dismiss());
card.addEventListener('click', () => window.card.open());
card.addEventListener('pointerenter', () => window.card.hover(true));
card.addEventListener('pointerleave', () => window.card.hover(false));
