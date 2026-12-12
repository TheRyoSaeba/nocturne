import { useEffect, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { Track } from '../../shared/types';
import { artUrl, DEFAULT_PALETTE, paletteOf, type Palette } from '../lib/color';
import { useLibrary } from '../state/library';
import { toast } from '../state/ui';

const WIDTH = 1080;
const HEIGHT = 1350;
const FONT = "'Outfit Variable', 'Segoe UI', sans-serif";

const loadImage = (url: string) => new Promise<HTMLImageElement | null>((resolve) => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => resolve(image);
  image.onerror = () => resolve(null);
  image.src = url;
});

function line(context: CanvasRenderingContext2D, text: string, y: number, size: number, weight: number, alpha: number): void {
  let px = size;
  do {
    context.font = `${weight} ${px}px ${FONT}`;
    px -= 2;
  } while (context.measureText(text).width > WIDTH - 140 && px > size * 0.55);
  let shown = text;
  while (context.measureText(shown).width > WIDTH - 140 && shown.length > 4) shown = `${shown.slice(0, -2)}…`;
  context.fillStyle = `rgba(255,255,255,${alpha})`;
  context.fillText(shown, WIDTH / 2, y);
}

export async function drawShareCard(track: Track): Promise<Blob> {
  await Promise.all([document.fonts.load(`700 64px ${FONT}`), document.fonts.load(`400 40px ${FONT}`)]).catch(() => {});
  const [image, palette] = await Promise.all([
    track.artId ? loadImage(artUrl(track.artId, 1200)) : Promise.resolve(null),
    track.artId ? paletteOf(track.artId) : Promise.resolve<Palette | null>(null),
  ]);
  const colours = palette ?? DEFAULT_PALETTE;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d')!;

  const wash = context.createLinearGradient(0, 0, WIDTH, HEIGHT);
  wash.addColorStop(0, `rgb(${colours[0].join(' ')})`);
  wash.addColorStop(0.55, `rgb(${colours[1].join(' ')})`);
  wash.addColorStop(1, `rgb(${colours[2].join(' ')})`);
  context.fillStyle = wash;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  if (image) {
    context.filter = 'blur(90px) saturate(1.7)';
    context.drawImage(image, -270, -135, HEIGHT + 270, HEIGHT + 270);
    context.filter = 'none';
  }
  context.fillStyle = 'rgba(10,6,22,0.42)';
  context.fillRect(0, 0, WIDTH, HEIGHT);

  const size = 820;
  const x = (WIDTH - size) / 2;
  const y = 130;
  context.save();
  context.shadowColor = 'rgba(0,0,0,0.5)';
  context.shadowBlur = 80;
  context.shadowOffsetY = 36;
  context.beginPath();
  context.roundRect(x, y, size, size, 48);
  context.fillStyle = `rgb(${colours[3].join(' ')})`;
  context.fill();
  context.restore();
  context.save();
  context.beginPath();
  context.roundRect(x, y, size, size, 48);
  context.clip();
  if (image) {
    const side = Math.min(image.width, image.height);
    context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, x, y, size, size);
  } else {
    context.fillStyle = wash;
    context.fillRect(x, y, size, size);
  }
  context.restore();

  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  line(context, track.title, 1062, 68, 700, 1);
  line(context, track.artist, 1128, 42, 500, 0.8);
  line(context, track.album === 'Unknown Album' ? '' : track.album, 1180, 32, 400, 0.55);
  context.font = `500 28px ${FONT}`;
  context.letterSpacing = '10px';
  context.fillStyle = 'rgba(255,255,255,0.6)';
  context.fillText('nocturne', WIDTH / 2 + 5, 1286);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No image'))), 'image/png'));
}

export function ShareCard({ trackId }: { trackId: string }) {
  const track = useLibrary((s) => s.tracks.get(trackId));
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!track) return;
    let url = '';
    let cancelled = false;
    void drawShareCard(track).then((blob) => {
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setPicture({ blob, url });
    }).catch(() => toast('Couldn’t make the image', { kind: 'error' }));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [track]);

  if (!track) return null;
  const copy = async () => {
    if (!picture) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture.blob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('Couldn’t copy the image', { kind: 'error' });
    }
  };
  const save = async () => {
    if (!picture) return;
    const bytes = new Uint8Array(await picture.blob.arrayBuffer());
    if (await window.nocturne.saveImage(`${track.artist} - ${track.title}`, bytes)) toast('Image saved');
  };

  return (
    <div className="share">
      <div className="share-preview">{picture ? <img src={picture.url} alt={`Share card for ${track.title}`} /> : <span className="share-busy" />}</div>
      <div className="modal-actions">
        <button type="button" className="btn is-glass" disabled={!picture} onClick={() => void copy()}>
          {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="btn is-primary" disabled={!picture} onClick={() => void save()}>
          <Download size={16} /> Save
        </button>
      </div>
    </div>
  );
}
