export const artwork = `
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 q = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(q * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 a0 = x - floor(x + 0.5);
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float glow(vec2 q, vec2 at, float size) {
  vec2 d = q - at;
  return exp(-dot(d, d) / (size * size));
}

vec3 scene(vec2 uv, vec2 p) {
  float aspect = uRes.x / uRes.y;
  float t = uTime * 0.055;
  float strength = 0.35 + uIntensity;
  float energy = uBass;
  vec2 q = p + 0.34 * vec2(snoise(p * 0.9 + vec2(t, -t * 0.6)), snoise(p * 0.9 + vec2(-t * 0.7, t) + 4.2));
  float swell = 1.0 + energy * 0.34;
  float w = aspect * 0.5;

  float a = glow(q, vec2(-w * 0.72 + 0.2 * sin(t * 1.9), 0.30 + 0.14 * cos(t * 1.4)), 0.56 * swell);
  float b = glow(q, vec2(w * 0.70 + 0.18 * cos(t * 1.3), 0.36 + 0.16 * sin(t * 2.1)), 0.50 * swell);
  float c = glow(q, vec2(w * 0.38 + 0.26 * sin(t * 1.1 + 2.0), -0.44 + 0.12 * cos(t * 1.7)), 0.54 * swell);
  float d = glow(q, vec2(-w * 0.42 + 0.22 * cos(t * 1.6 + 1.0), -0.40 + 0.16 * sin(t * 1.2)), 0.46 * swell);

  float wa = a * a * a, wb = b * b * b, wc = c * c * c, wd = d * d * d;
  vec3 hue = (uC0 * wa + uC1 * wb + uC2 * wc + uC3 * wd) / (wa + wb + wc + wd + 0.0001);
  float presence = clamp(a + b + c + d, 0.0, 1.0);
  vec3 base = uC0 * 0.1 + vec3(0.015, 0.012, 0.035);
  vec3 col = mix(base, hue, clamp(presence * 0.82 * strength, 0.0, 1.0)) * (0.94 + energy * 0.3);

  float ribbon = 1.0 - abs(snoise(vec2(q.x * 1.1 + t * 1.6, q.y * 2.1 - t)));
  col += pow(ribbon, 9.0) * (0.045 * strength + energy * 0.14) * mix(uC1, uC2, uv.x);
  col = mix(vec3(luma(col)), col, 1.0 + 0.18 * strength);

  col *= 1.0 - 0.26 * glow(p, vec2(0.0, -0.02), 0.52);
  col = col / (1.0 + col * 0.34);
  col /= 1.0 + max(0.0, luma(col) - 0.2) * 2.1;
  vec3 pastel = mix(vec3(0.975, 0.968, 0.992), hue, clamp(presence * (0.40 + energy * 0.12) * strength, 0.0, 1.0));
  pastel += pow(ribbon, 9.0) * 0.08;
  return mix(col, pastel, uLight);
}
`;
