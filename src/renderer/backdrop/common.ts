export const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

export const HEADER = `#version 300 es
precision highp float;
precision highp int;
out vec4 outColor;

uniform vec2 uRes;
uniform float uTime;
uniform float uScroll;
uniform float uBass, uMid, uHigh, uPulse;
uniform float uGlitch, uSeed;
uniform float uIntensity;
uniform float uLight;
uniform float uVeil;
uniform vec3 uC0, uC1, uC2, uC3;
uniform float uBands[16];
uniform sampler2D uArt;

#define PI 3.14159265
#define TAU 6.2831853
#define Z min(int(uRes.x), 0)

float hash11(float n) { n = fract(n * 0.1031); n *= n + 33.33; n *= n + n; return fract(n); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4 + Z; i++) { v += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
  return v;
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float fill(float d) { float w = max(fwidth(d) * 0.7, 1e-5); return 1.0 - smoothstep(-w, w, d); }
float cover(float d) { float w = 1.0 / uRes.y; return 1.0 - smoothstep(-w, w, d); }
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
`;

export const FOOTER = `
vec3 readable(vec3 col) {
  vec3 dim = col * (1.0 - uVeil * 0.26);
  float y = luma(dim);
  float cap = mix(0.95, 0.4, uVeil);
  float knee = cap * 0.68;
  if (y > knee) dim *= (knee + (y - knee) / (1.0 + (y - knee) / (cap - knee))) / y;

  vec3 pale = mix(col, vec3(1.0), uVeil * 0.34);
  float yl = luma(pale);
  float base = mix(0.3, 0.66, uVeil);
  float soft = base + 0.2;
  if (yl < soft) {
    float lifted = base + 0.2 * smoothstep(0.0, soft, yl);
    pale = mix(pale, vec3(1.0), clamp((lifted - yl) / max(1.0 - yl, 0.001), 0.0, 1.0));
  }
  return mix(dim, pale, uLight);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2((uv.x - 0.5) * uRes.x / uRes.y, uv.y - 0.5);
  vec3 col = FINISH(scene(uv, p));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  outColor = vec4(col + (grain - 0.5) / 160.0, 1.0);
}`;
