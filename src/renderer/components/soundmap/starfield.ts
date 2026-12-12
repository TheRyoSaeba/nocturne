export function wobble(seed: number, time: number, radius: number): [number, number] {
  return [0.3 * radius * Math.sin(time * 0.5 + seed * 40), 0.3 * radius * Math.cos(time * 0.41 + seed * 70)];
}

export const FLAG = { normal: 0, dim: 1, lit: 2, unheard: 3 } as const;

const VERTEX = `#version 300 es
precision highp float;
in vec2 corner;
in vec2 spot;
in vec3 tint;
in float seed;
in float flag;
uniform vec2 view, size;
uniform float zoom, radius, time, pass, dpr;
out vec2 q;
out float r;
out vec3 colour;
out float state;

void main() {
  vec2 drift = 0.3 * radius * vec2(sin(time * 0.5 + seed * 40.0), cos(time * 0.41 + seed * 70.0));
  vec2 centre = (spot + drift - view) * zoom + size * 0.5;
  r = max(radius * zoom, 1.6 * dpr);
  if (flag > 2.5) r *= 0.6;
  float reach = pass < 0.5 ? clamp(r * 11.0, 46.0 * dpr, 320.0 * dpr) : r * 3.2;
  q = corner * reach;
  vec2 p = centre + q;
  gl_Position = vec4(p.x / size.x * 2.0 - 1.0, 1.0 - p.y / size.y * 2.0, 0.0, 1.0);
  float twinkle = 0.86 + 0.14 * sin(time * (0.7 + seed) + seed * 6.28);
  colour = tint * (pass < 0.5 ? 1.0 : twinkle);
  state = flag;
  if (pass < 0.5) r = reach;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 q;
in float r;
in vec3 colour;
in float state;
uniform float pass, light, cloud, dpr;
out vec4 result;

void main() {
  float d = length(q);
  float dim = state > 0.5 && state < 1.5 ? 0.14 : 1.0;
  float unheard = state > 2.5 ? 1.0 : 0.0;
  float lit = state > 1.5 && state < 2.5 ? 1.0 : 0.0;
  vec3 tint = mix(colour, vec3(dot(colour, vec3(0.33))), unheard * 0.75);

  if (pass < 0.5) {
    float soft = exp(-pow(d / (r * 0.42), 2.0)) - exp(-pow(1.0 / 0.42, 2.0));
    float a = max(0.0, soft) * cloud * dim * (1.0 - unheard) * (1.0 + lit);
    result = vec4(tint * a, a * light);
    return;
  }

  float cover = smoothstep(9.0 * dpr, 12.0 * dpr, r);
  float core = (1.0 - smoothstep(r - 1.0, r + 1.0, d)) * (1.0 - cover);
  float halo = exp(-pow(d / (r * 1.3), 2.0)) * (0.5 + lit * 0.5);
  float spark = exp(-pow(d / (r * 0.5), 2.0)) * (1.0 - cover);
  float strength = dim * mix(1.0, 0.45, unheard);

  if (light > 0.5) {
    vec3 deep = tint * 0.82;
    float a = clamp(core + halo * 0.45, 0.0, 1.0) * strength;
    result = vec4(mix(deep, vec3(1.0), spark * 0.5) * a, a);
  } else {
    vec3 glow = tint * (core * 0.92 + halo * 0.75) + vec3(spark * 0.62);
    result = vec4(glow * strength, core * strength);
  }
}`;

export class StarField {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffers: Record<'spot' | 'tint' | 'seed' | 'flag', WebGLBuffer>;
  private count = 0;

  static create(canvas: HTMLCanvasElement): StarField | null {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) return null;
    try {
      return new StarField(gl);
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
    this.program = program;
    gl.useProgram(program);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const attribute = (name: string, width: number, perStar: boolean) => {
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, width, gl.FLOAT, false, 0, 0);
      if (perStar) gl.vertexAttribDivisor(at, 1);
      return buffer;
    };
    attribute('corner', 2, false);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.buffers = {
      spot: attribute('spot', 2, true),
      tint: attribute('tint', 3, true),
      seed: attribute('seed', 1, true),
      flag: attribute('flag', 1, true),
    };
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  set(name: 'spot' | 'tint' | 'seed' | 'flag', data: Float32Array): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[name]);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    if (name === 'spot') this.count = data.length / 2;
  }

  draw(o: { width: number; height: number; dpr: number; x: number; y: number; zoom: number; radius: number; time: number; light: boolean }): void {
    const gl = this.gl;
    const width = Math.round(o.width * o.dpr);
    const height = Math.round(o.height * o.dpr);
    const canvas = gl.canvas as HTMLCanvasElement;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.count) return;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    const uniform = (name: string) => gl.getUniformLocation(this.program, name);
    gl.uniform2f(uniform('view'), o.x, o.y);
    gl.uniform2f(uniform('size'), width, height);
    gl.uniform1f(uniform('zoom'), o.zoom * o.dpr);
    gl.uniform1f(uniform('radius'), o.radius);
    gl.uniform1f(uniform('time'), o.time);
    gl.uniform1f(uniform('dpr'), o.dpr);
    gl.uniform1f(uniform('light'), o.light ? 1 : 0);
    gl.uniform1f(uniform('cloud'), Math.min(0.13, 0.9 / Math.sqrt(this.count + 20)));
    for (const pass of [0, 1]) {
      gl.uniform1f(uniform('pass'), pass);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    }
  }

  destroy(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
