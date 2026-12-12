import type { BackdropStyle } from '../../shared/backdrop';
import { FOOTER, HEADER, VERTEX } from './common';
import { acid } from './scenes/acid';
import { aero } from './scenes/aero';
import { artwork } from './scenes/artwork';
import { lettering, vapor } from './scenes/vapor';

export type SceneStyle = Exclude<BackdropStyle, 'media'>;

export interface Frame {
  time: number;
  scroll: number;
  bass: number;
  mid: number;
  high: number;
  pulse: number;
  glitch: number;
  seed: number;
  bands: Float32Array;
  intensity: number;
  light: number;
  veil: number;
  colors: Float32Array;
}

const SOURCES: Record<SceneStyle, string> = {
  artwork: `#define FINISH(c) (c)\n${artwork}`,
  acid: `#define FINISH(c) readable(c)\n${acid}`,
  aero: `#define FINISH(c) readable(c)\n${aero}`,
  vapor: `#define FINISH(c) readable(c)\n${vapor}`,
};

const NAMES = [
  'uRes', 'uTime', 'uScroll', 'uBass', 'uMid', 'uHigh', 'uPulse', 'uGlitch', 'uSeed', 'uIntensity', 'uLight', 'uVeil',
  'uC0', 'uC1', 'uC2', 'uC3', 'uBands', 'uArt',
] as const;

interface Program {
  program: WebGLProgram;
  at: Record<(typeof NAMES)[number], WebGLUniformLocation | null> | null;
}

export type Readiness = 'ready' | 'building' | 'failed';

export class SceneGL {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs = new Map<SceneStyle, Program | null>();
  private lost = false;
  private queries: WebGLQuery[] = [];
  cost = 0;

  private constructor(
    readonly canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
    readonly software: boolean,
  ) {
    this.gl = gl;
    this.setUp();
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.programs.clear();
      this.queries = [];
      this.setUp();
    });
  }

  static create(canvas: HTMLCanvasElement): SceneGL | null {
    const wanted: WebGLContextAttributes = { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' };
    const fast = canvas.getContext('webgl2', { ...wanted, failIfMajorPerformanceCaveat: true });
    const gl = fast ?? canvas.getContext('webgl2', wanted);
    return gl ? new SceneGL(canvas, gl, !fast) : null;
  }

  private setUp(): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, lettering());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private build(style: SceneStyle): Program {
    const { gl } = this;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram()!;
    const vertex = compile(gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl.FRAGMENT_SHADER, `${HEADER}${SOURCES[style]}${FOOTER}`);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, 'a');
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    return { program, at: null };
  }

  prepare(style: SceneStyle): Readiness {
    if (this.lost) return 'building';
    const { gl } = this;
    let entry = this.programs.get(style);
    if (entry === null) return 'failed';
    if (!entry) {
      entry = this.build(style);
      this.programs.set(style, entry);
    }
    if (entry.at) return 'ready';
    const parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    if (parallel && !gl.getProgramParameter(entry.program, parallel.COMPLETION_STATUS_KHR)) return 'building';
    if (!gl.getProgramParameter(entry.program, gl.LINK_STATUS)) {
      if (gl.isContextLost()) return 'building';
      console.error(style, gl.getProgramInfoLog(entry.program));
      this.programs.set(style, null);
      return 'failed';
    }
    const { program } = entry;
    entry.at = Object.fromEntries(NAMES.map((n) => [n, gl.getUniformLocation(program, n === 'uBands' ? 'uBands[0]' : n)])) as Program['at'];
    return 'ready';
  }

  draw(style: SceneStyle, frame: Frame): boolean {
    if (this.prepare(style) !== 'ready') return false;
    const { gl, canvas } = this;
    const entry = this.programs.get(style)!;
    const at = entry.at!;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(entry.program);
    gl.uniform2f(at.uRes, canvas.width, canvas.height);
    gl.uniform1f(at.uTime, frame.time);
    gl.uniform1f(at.uScroll, frame.scroll);
    gl.uniform1f(at.uBass, frame.bass);
    gl.uniform1f(at.uMid, frame.mid);
    gl.uniform1f(at.uHigh, frame.high);
    gl.uniform1f(at.uPulse, frame.pulse);
    gl.uniform1f(at.uGlitch, frame.glitch);
    gl.uniform1f(at.uSeed, frame.seed);
    gl.uniform1f(at.uIntensity, frame.intensity);
    gl.uniform1f(at.uLight, frame.light);
    gl.uniform1f(at.uVeil, frame.veil);
    gl.uniform3fv(at.uC0, frame.colors.subarray(0, 3));
    gl.uniform3fv(at.uC1, frame.colors.subarray(3, 6));
    gl.uniform3fv(at.uC2, frame.colors.subarray(6, 9));
    gl.uniform3fv(at.uC3, frame.colors.subarray(9, 12));
    gl.uniform1fv(at.uBands, frame.bands);
    gl.uniform1i(at.uArt, 0);
    this.timed(() => gl.drawArrays(gl.TRIANGLES, 0, 3));
    return true;
  }

  private timed(run: () => void): void {
    const { gl } = this;
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number } | null;
    if (!timer) return run();
    while (this.queries.length && gl.getQueryParameter(this.queries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = this.queries.shift()!;
      const ms = (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6;
      this.cost += (Math.min(ms, 40) - this.cost) * 0.04;
      gl.deleteQuery(query);
    }
    if (this.queries.length >= 4) return run();
    const query = gl.createQuery()!;
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    run();
    gl.endQuery(timer.TIME_ELAPSED_EXT);
    this.queries.push(query);
  }
}
