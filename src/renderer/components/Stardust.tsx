import { useEffect, useRef } from 'react';
import { artUrl, type Palette } from '../lib/color';
import { usePalette } from '../state/palette';
import { engine, useCurrentTrack } from '../state/player';

const GRID = 200;
const BANDS = 128;
const TEXTURE = 256;

const VERTEX = `
precision highp float;
attribute vec2 cell;
attribute float seed;
uniform sampler2D art, previous, audio;
uniform float time, blend, alive, shock, punch, grain;
uniform vec2 centre, viewport, tilt;
uniform float size;
varying vec3 colour;
varying float fade;

float rand(float n) { return fract(sin(n) * 43758.5453); }

void main() {
  vec2 p = cell - 0.5;
  float r = length(p) * 1.414;
  float band = texture2D(audio, vec2(r * 0.72 + 0.015, 0.5)).r * alive;

  float turn = clamp(blend * 1.6 - seed * 0.6, 0.0, 1.0);
  vec3 from = texture2D(previous, cell).rgb;
  vec3 to = texture2D(art, cell).rgb;
  vec3 base = mix(from, to, turn);
  float light = dot(base, vec3(0.299, 0.587, 0.114));

  float ripple = exp(-pow((r - shock) * 8.0, 2.0)) * punch * alive;
  vec3 pos = vec3(p.x, -p.y, (light - 0.5) * 0.07 * alive + band * band * 0.3 + ripple * 0.15);
  pos.xy += p * (band * band * 0.09 + ripple * 0.07);
  pos.xy += 0.0035 * vec2(sin(time * 1.7 + seed * 41.0), cos(time * 2.1 + seed * 29.0)) * (0.2 + band * 4.0) * alive;

  float loose = step(0.972, rand(seed * 7.13));
  pos += loose * alive * (0.1 + band * 0.45) * vec3(
    sin(time * 0.45 + seed * 90.0), cos(time * 0.38 + seed * 70.0), 1.4 * sin(time * 0.27 + seed * 50.0));

  float burst = sin(blend * 3.14159);
  pos += burst * burst * (vec3(rand(seed * 1.3), rand(seed * 2.7), rand(seed * 4.1)) - 0.5) * 1.5;

  float cy = cos(tilt.x), sy = sin(tilt.x), cx = cos(tilt.y), sx = sin(tilt.y);
  pos = vec3(cy * pos.x + sy * pos.z, pos.y, -sy * pos.x + cy * pos.z);
  pos = vec3(pos.x, cx * pos.y - sx * pos.z, sx * pos.y + cx * pos.z);

  float camera = 2.1;
  float depth = camera / max(0.4, camera - pos.z);
  vec2 pixel = centre + vec2(pos.x, -pos.y) * depth * size;
  gl_Position = vec4(pixel.x / viewport.x * 2.0 - 1.0, 1.0 - pixel.y / viewport.y * 2.0, -pos.z * 0.4, 1.0);
  gl_PointSize = grain * depth * (1.0 + band * 0.55 + loose * alive * 0.6);
  colour = base * (1.0 + band * 0.45 + ripple * 0.55);
  fade = 1.0 - loose * alive * 0.35;
}`;

const FRAGMENT = `
precision highp float;
uniform float alive;
varying vec3 colour;
varying float fade;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float mask = mix(1.0, smoothstep(0.52, 0.36, d), alive);
  if (mask < 0.05) discard;
  gl_FragColor = vec4(colour, fade * mask);
}`;

function compile(gl: WebGLRenderingContext): WebGLProgram | null {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  console.error(gl.getProgramInfoLog(program));
  return null;
}

function texture(gl: WebGLRenderingContext, unit: number): WebGLTexture {
  const result = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, result);
  for (const [key, value] of [
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
  ]) gl.texParameteri(gl.TEXTURE_2D, key, value);
  return result;
}

function picture(artId: string | null | undefined, palette: Palette): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEXTURE;
  const context = canvas.getContext('2d')!;
  const fallback = () => {
    const wash = context.createLinearGradient(0, 0, TEXTURE, TEXTURE);
    palette.forEach((c, i) => wash.addColorStop(i / 3, `rgb(${c.join(' ')})`));
    context.fillStyle = wash;
    context.fillRect(0, 0, TEXTURE, TEXTURE);
    context.fillStyle = 'rgba(255,255,255,0.85)';
    context.beginPath();
    context.arc(TEXTURE / 2, TEXTURE / 2, TEXTURE * 0.2, 0, Math.PI * 2);
    context.fill();
    context.globalCompositeOperation = 'source-over';
    context.fillStyle = wash;
    context.beginPath();
    context.arc(TEXTURE * 0.58, TEXTURE * 0.43, TEXTURE * 0.17, 0, Math.PI * 2);
    context.fill();
    return canvas;
  };
  if (!artId) return Promise.resolve(fallback());
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const side = Math.min(image.width, image.height);
      context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, TEXTURE, TEXTURE);
      resolve(canvas);
    };
    image.onerror = () => resolve(fallback());
    image.src = artUrl(artId, 512);
  });
}

export function Stardust({ words, onUnsupported }: { words: boolean; onUnsupported: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const track = useCurrentTrack();
  const load = useRef<(artId: string | null | undefined) => void>(() => {});
  const wordsRef = useRef(words);
  wordsRef.current = words;

  useEffect(() => {
    const element = canvas.current!;
    const gl = element.getContext('webgl', { antialias: false, alpha: true, premultipliedAlpha: false });
    const program = gl && gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) >= 3 ? compile(gl) : null;
    if (!gl || !program) {
      onUnsupported();
      return;
    }
    gl.useProgram(program);

    const points = new Float32Array(GRID * GRID * 3);
    for (let y = 0, i = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        points[i++] = (x + 0.5) / GRID;
        points[i++] = (y + 0.5) / GRID;
        points[i++] = Math.random();
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    const cell = gl.getAttribLocation(program, 'cell');
    const seed = gl.getAttribLocation(program, 'seed');
    gl.enableVertexAttribArray(cell);
    gl.vertexAttribPointer(cell, 2, gl.FLOAT, false, 12, 0);
    gl.enableVertexAttribArray(seed);
    gl.vertexAttribPointer(seed, 1, gl.FLOAT, false, 12, 8);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);

    const current = texture(gl, 0);
    const previous = texture(gl, 1);
    const spectrum = texture(gl, 2);
    const u = Object.fromEntries(
      ['art', 'previous', 'audio', 'time', 'blend', 'alive', 'shock', 'punch', 'grain', 'centre', 'viewport', 'tilt', 'size']
        .map((name) => [name, gl.getUniformLocation(program, name)]),
    );
    gl.uniform1i(u.art, 0);
    gl.uniform1i(u.previous, 1);
    gl.uniform1i(u.audio, 2);

    let shownPicture: HTMLCanvasElement | null = null;
    let request = 0;
    let blend = 1;
    const upload = (target: WebGLTexture, unit: number, source: HTMLCanvasElement) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
    };
    load.current = (artId) => {
      const mine = ++request;
      void picture(artId, usePalette.getState().palette).then((next) => {
        if (mine !== request) return;
        upload(previous, 1, shownPicture ?? next);
        upload(current, 0, next);
        blend = shownPicture ? 0 : 0.5;
        shownPicture = next;
      });
    };

    const bins = new Uint8Array(engine.analyser.frequencyBinCount);
    const levels = new Uint8Array(BANDS);
    const smooth = new Float32Array(BANDS);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pointer = { x: 0, y: 0 };
    const view = { x: 0, y: 0, size: 0, tiltX: 0, tiltY: 0 };
    const onMove = (e: PointerEvent) => {
      pointer.x = e.clientX / window.innerWidth - 0.5;
      pointer.y = e.clientY / window.innerHeight - 0.5;
    };
    window.addEventListener('pointermove', onMove);

    let alive = 0;
    let shock = 2;
    let punch = 0;
    let average = 0;
    let clock = 0;
    let last = performance.now();
    let frame = 0;

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (document.hidden || !shownPicture) return;
      const playing = engine.playing && !calm;
      alive += ((playing ? 1 : 0) - alive) * Math.min(1, dt * 3);
      clock += dt;
      if (blend < 1) blend = Math.min(1, blend + dt / 1.7);

      engine.analyser.getByteFrequencyData(bins);
      const nyquist = engine.analyser.context.sampleRate / 2;
      for (let i = 0; i < BANDS; i++) {
        const from = Math.floor(((35 * (14000 / 35) ** (i / BANDS)) / nyquist) * bins.length);
        const to = Math.max(from + 1, Math.floor(((35 * (14000 / 35) ** ((i + 1) / BANDS)) / nyquist) * bins.length));
        let peak = 0;
        for (let b = from; b < to; b++) peak = Math.max(peak, bins[b]);
        const value = Math.min(1, (peak / 255) * (0.85 + (i / BANDS) * 0.5));
        smooth[i] = value > smooth[i] ? smooth[i] * 0.4 + value * 0.6 : smooth[i] * 0.86 + value * 0.14;
        levels[i] = smooth[i] * 255;
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, spectrum);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, BANDS, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, levels);

      let bass = 0;
      for (let i = 0; i < 12; i++) bass += smooth[i];
      bass /= 12;
      if (playing && bass > average * 1.14 + 0.04 && shock > 0.45) {
        shock = 0;
        punch = Math.min(1, 0.35 + (bass - average) * 3);
      }
      average += (bass - average) * 0.06;
      shock += dt * 1.5;

      const width = element.clientWidth;
      const height = element.clientHeight;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
        element.width = Math.round(width * ratio);
        element.height = Math.round(height * ratio);
        view.size = 0;
      }
      const target = wordsRef.current
        ? { x: width * 0.27, y: height * 0.4, size: Math.min(height * 0.5, width * 0.38) }
        : { x: width * 0.5, y: height * 0.4, size: Math.min(height * 0.56, width * 0.5) };
      const ease = view.size ? Math.min(1, dt * 5) : 1;
      view.x += (target.x - view.x) * ease;
      view.y += (target.y - view.y) * ease;
      view.size += (target.size - view.size) * ease;
      view.tiltX += (pointer.x * 0.55 + Math.sin(clock * 0.23) * 0.2 * alive - view.tiltX) * Math.min(1, dt * 3);
      view.tiltY += (pointer.y * 0.4 + Math.cos(clock * 0.19) * 0.1 * alive - view.tiltY) * Math.min(1, dt * 3);

      gl.viewport(0, 0, element.width, element.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(u.time, clock);
      gl.uniform1f(u.blend, blend);
      gl.uniform1f(u.alive, alive);
      gl.uniform1f(u.shock, shock);
      gl.uniform1f(u.punch, punch);
      gl.uniform1f(u.size, view.size * ratio);
      gl.uniform1f(u.grain, (view.size / GRID) * ratio * (1.5 - alive * 0.42));
      gl.uniform2f(u.centre, view.x * ratio, view.y * ratio);
      gl.uniform2f(u.viewport, element.width, element.height);
      gl.uniform2f(u.tilt, view.tiltX, view.tiltY);
      gl.drawArrays(gl.POINTS, 0, GRID * GRID);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      load.current = () => {};
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, []);

  const artKey = track?.artId ?? track?.albumKey;
  useEffect(() => load.current(track?.artId), [artKey]);

  return <canvas ref={canvas} className="stardust" aria-hidden />;
}
