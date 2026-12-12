export const aero = `
const float SEA = 0.22;

float ridge(int i, float x) {
  if (i == 0) return SEA + 0.135 + 0.05 * sin(x * 2.3 + 1.7) + 0.02 * sin(x * 5.3 + 0.4);
  if (i == 1) return SEA + 0.048 + 0.135 * exp(-(x + 0.55) * (x + 0.55) * 2.6) + 0.016 * sin(x * 3.4 + 2.0);
  return SEA - 0.028 + 0.19 * exp(-(x - 0.7) * (x - 0.7) * 3.1) + 0.022 * sin(x * 2.2 - 0.6);
}

vec3 turbine(vec3 col, vec2 q, float x, float size, float spin, vec3 white) {
  vec2 foot = vec2(x, ridge(0, x) - 0.5 - 0.012);
  vec2 hub = foot + vec2(0.0, size);
  vec2 d = q - hub;
  if (abs(d.x) > size * 0.75 || q.y < foot.y - 0.01 || d.y > size * 0.75) return col;
  float up = clamp((q.y - foot.y) / size, 0.0, 1.0);
  float mast = abs(q.x - x) - mix(0.0052, 0.0022, up) * size * 5.0;
  float shape = max(mast, q.y - hub.y);
  for (int b = 0; b < 3 + Z; b++) {
    float a = spin + float(b) * TAU / 3.0;
    vec2 dir = vec2(cos(a), sin(a));
    float along = clamp(dot(d, dir) / (size * 0.62), 0.0, 1.0);
    float blade = length(d - dir * along * size * 0.62) - size * 0.048 * sin(3.0 * min(along + 0.14, 1.0)) - 0.0006;
    shape = min(shape, blade);
  }
  shape = min(shape, length(d) - size * 0.055);
  col = mix(col, uC0 * 0.75, cover(shape - 0.0024) * 0.45);
  return mix(col, white, cover(shape) * 0.98);
}

vec3 world(vec2 uv) {
  float asp = uRes.x / uRes.y;
  float t = uTime;
  float night = 1.0 - uLight;
  float wet = step(uv.y, SEA);
  float depth = max(SEA - uv.y, 0.0);

  vec2 s = uv;
  if (wet > 0.0) {
    s.y = SEA + depth * 1.45;
    s.x += (0.0035 + depth * 0.026) * sin(uv.y * 190.0 / (0.6 + depth * 5.0) + t * 1.5 + sin(uv.x * 11.0))
      * (1.0 + 0.7 * uBass);
  }
  vec2 q = vec2((s.x - 0.5) * asp, s.y - 0.5);
  float h = clamp((s.y - SEA) / (1.0 - SEA), 0.0, 1.0);

  vec3 zenith = uC0 * mix(1.0, 0.74, night);
  vec3 air = uC1 * mix(1.02, 0.9, night);
  vec3 horizon = mix(uC1, vec3(1.0), 0.62) * mix(1.02, 0.95, night);
  vec3 col = mix(horizon, air, smoothstep(0.0, 0.36, h));
  col = mix(col, zenith, smoothstep(0.26, 0.96, h));

  float veil1 = fbm(vec2(q.x * 1.3 - t * 0.014, q.y * 0.6 + q.x * 0.35));
  col += uC3 * smoothstep(0.45, 0.85, veil1) * smoothstep(0.35, 0.9, h) * 0.2 * night;

  vec2 puff = vec2(q.x, s.y) * 9.0;
  float crumbs = fbm(puff * vec2(1.0, 1.25) - vec2(t * 0.1, 0.0));
  crumbs += (fbm(puff * 3.1 - vec2(t * 0.22, 3.0)) - 0.47) * 0.5;
  float heap = 0.0, tops = 0.0, weights = 1e-4;
  for (int i = 0; i < 4 + Z; i++) {
    float k = float(i);
    float span = asp + 0.9;
    float cx = mod(hash11(k + 4.0) * 0.5 + k * span * 0.27 + t * (0.006 + 0.003 * hash11(k)), span) - span * 0.5;
    vec2 at = vec2(cx, i == 0 ? 0.55 : i == 1 ? 0.47 : i == 2 ? 0.66 : 0.43);
    float size = i == 0 ? 0.15 : i == 1 ? 0.19 : i == 2 ? 0.09 : 0.13;
    for (int j = 0; j < 3 + Z; j++) {
      vec2 d = vec2(q.x, s.y) - at - vec2(float(j - 1) * size * 0.72, j == 1 ? size * 0.26 : 0.0);
      d.y *= d.y < 0.0 ? 2.6 : 1.25;
      float dome = 1.0 - length(d) / (size * (j == 1 ? 0.82 : 0.62));
      heap = max(heap, dome);
      float w = pow(max(dome + 0.25, 0.0), 6.0);
      tops += w * d.y / size;
      weights += w;
    }
  }
  float mass = smoothstep(0.03, 0.36, heap + (crumbs - 0.52) * 1.45);
  float top = tops / weights;
  vec3 cloudCol = mix(mix(uC1, vec3(1.0), 0.55), vec3(1.0), smoothstep(-0.2, 0.55, top + (crumbs - 0.5) * 0.9));
  col = mix(col, cloudCol * mix(1.0, 0.88, night), mass * 0.95);

  vec2 sun = vec2(asp * 0.31, 0.33);
  vec2 sd = q - sun;
  float r = length(sd);
  float ang = atan(sd.y, sd.x);
  float rays = pow(0.5 + 0.5 * sin(ang * 9.0 + sin(ang * 4.0) * 2.0 + t * 0.06), 6.0);
  float shine = exp(-r * r * 260.0) * 1.1 + exp(-r * 7.0) * 0.45 + rays * exp(-r * 3.6) * 0.2;
  col += vec3(1.0, 0.97, 0.86) * shine * (0.5 + 0.6 * uIntensity);
  for (int i = 0; i < 5 + Z; i++) {
    float k = float(i);
    vec2 at = sun * (1.0 - (k + 1.0) * 0.36);
    float size = 0.022 + 0.04 * hash11(k + 2.0);
    float d = length(q - at);
    float disc = smoothstep(size, size * 0.82, d) * (0.4 + 0.6 * smoothstep(size * 0.3, size, d));
    vec3 tint = 0.5 + 0.5 * cos(TAU * (k * 0.19 + vec3(0.0, 0.33, 0.62)));
    col += tint * disc * 0.15 * uIntensity;
  }

  for (int i = 0; i < 3 + Z; i++) {
    float k = float(i);
    float mid = 0.60 + 0.085 * k + 0.085 * sin(q.x * (1.5 + 0.35 * k) + t * (0.11 + 0.035 * k) + k * 2.3)
      - 0.07 * q.x * (1.0 - k * 0.5);
    float wide = (0.006 + 0.026 * pow(0.5 + 0.5 * sin(q.x * 2.3 + k * 2.6 - t * 0.09), 2.0)) * (1.0 + 0.55 * uMid);
    float d = s.y - mid;
    float band = exp(-d * d / (wide * wide));
    float edge = exp(-pow((d - wide * 0.75) / (1.6 / uRes.y + 0.0009), 2.0));
    vec3 tone = i == 0 ? uC3 : i == 1 ? vec3(1.0) : mix(uC2, vec3(1.0), 0.35);
    col = mix(col, tone, band * 0.3 * (0.4 + uIntensity));
    col += edge * 0.3 * (0.35 + uIntensity) * smoothstep(-1.0, 0.2, sin(q.x * 1.7 - t * 0.13 + k));
  }

  float far = ridge(0, q.x);
  if (s.y < far + 0.01) {
    float d = far - s.y;
    vec3 hill = mix(mix(uC2, uC1, 0.52), mix(uC2, uC0, 0.55), smoothstep(0.0, 0.11, d));
    hill += exp(-pow((d - 0.007) / 0.006, 2.0)) * 0.2;
    col = mix(col, hill * mix(1.0, 0.8, night), cover(s.y - far));
  }
  vec3 white = mix(vec3(1.0), uC1, 0.08) * mix(1.0, 0.95, night);
  col = turbine(col, q, -asp * 0.095, 0.125, t * 0.55, white);
  col = turbine(col, q, -asp * 0.025, 0.09, t * 0.55 + 1.3, white);
  col = turbine(col, q, asp * 0.13, 0.104, t * 0.55 + 2.4, white);

  for (int i = 1; i < 3 + Z; i++) {
    float top = ridge(i, q.x);
    if (s.y > top + 0.01) continue;
    float d = top - s.y;
    vec3 crest = mix(uC2, vec3(1.0, 0.96, 0.35), i == 2 ? 0.36 : 0.18);
    vec3 foot = mix(uC2 * 0.46, uC0 * 0.5, i == 1 ? 0.45 : 0.2);
    vec3 hill = mix(crest, uC2 * 0.86, smoothstep(0.0, 0.035, d));
    hill = mix(hill, foot, smoothstep(0.03, 0.17, d));
    float blades = vnoise(vec2(q.x * 210.0 + sin(t * 0.7 + q.x * 9.0) * 0.6, d * 70.0));
    hill *= 0.9 + 0.2 * blades;
    hill += exp(-pow((d - 0.0065) / 0.0042, 2.0)) * (0.36 + 0.08 * uBass) * (0.4 + uIntensity);
    float gleam = exp(-pow((d - 0.05) / 0.025, 2.0)) * smoothstep(0.34, 0.0, abs(q.x - (i == 2 ? asp * 0.3 : -asp * 0.34)));
    hill += gleam * 0.22 * (0.4 + uIntensity);
    vec2 cell = floor(vec2(q.x * 62.0, d * 62.0));
    vec2 in_ = fract(vec2(q.x * 62.0, d * 62.0)) - 0.5 - (vec2(hash21(cell), hash21(cell + 7.0)) - 0.5) * 0.5;
    float daisy = step(0.9, hash21(cell + 3.0)) * step(0.01, d) * step(d, 0.085) * smoothstep(0.2, 0.1, length(in_));
    hill = mix(hill, vec3(1.0, 0.99, 0.86), daisy * (i == 2 ? 0.95 : 0.55));
    col = mix(col, hill * mix(1.0, 0.86, night), cover(s.y - top));
  }

  if (wet > 0.0) {
    vec3 sea = uC3 * mix(0.98, 0.72, night);
    col = mix(col, sea, 0.24 + depth * 1.4);
    col = mix(col, zenith * 0.85, smoothstep(0.05, 0.22, depth) * 0.5);
    vec2 gq = vec2((uv.x - 0.5) * asp * 34.0 / (0.6 + depth * 3.0), uv.y * 320.0 / (0.7 + depth * 5.0));
    float glint = smoothstep(0.7, 0.92, vnoise(gq + vec2(t * 0.16, -t * 0.07)) * vnoise(gq * vec2(0.6, 1.7) - vec2(t * 0.11, 0.0)) * 1.75);
    float path = exp(-abs((uv.x - 0.5) * asp - sun.x) * 3.4);
    col += vec3(1.0, 0.98, 0.9) * glint * (0.55 * path + 0.04);
    for (int i = 0; i < 4 + Z; i++) {
      float k = float(i);
      float life = fract(t * 0.21 + k * 0.27);
      float round_ = floor(t * 0.21 + k * 0.27);
      vec2 at = vec2((hash11(round_ * 3.1 + k) - 0.5) * asp * 0.92, 0.035 + 0.13 * hash11(round_ + k * 5.0));
      vec2 d = vec2((uv.x - 0.5) * asp - at.x, (uv.y - at.y) * 3.6);
      float rad = 0.01 + life * 0.13;
      float ring = exp(-pow((length(d) - rad) / 0.0035, 2.0)) + 0.55 * exp(-pow((length(d) - rad * 0.62) / 0.003, 2.0));
      col += vec3(0.82, 0.97, 1.0) * ring * (1.0 - life) * (1.0 - life) * (0.3 + 0.55 * uBass);
    }
    col += exp(-depth * 420.0) * 0.28;
  }
  return col;
}

vec3 scene(vec2 uv, vec2 p) {
  float asp = uRes.x / uRes.y;
  float t = uTime;

  vec2 bend = uv;
  vec2 n = vec2(0.0);
  float len = 2.0, radius = 0.0, which = 0.0;
  int count = 7 + int(uIntensity * 7.0);
  for (int i = 0; i < 14 + Z; i++) {
    if (i >= count) break;
    float k = float(i);
    float seed = hash11(k * 7.13 + 1.0);
    float r = mix(0.017, 0.092, seed * seed * seed) * (1.0 + 0.12 * uBass + 0.012 * uPulse);
    if (i == 1 || i == 2) r = 0.108 - 0.018 * float(i);
    float climb = hash11(k * 1.91 + 0.3) + t * mix(0.011, 0.028, hash11(k * 3.7));
    float y = fract(climb) * (1.0 + 2.4 * r) - 1.2 * r;
    float lane = hash11(k * 9.77 + floor(climb) * 0.37);
    float x = i % 3 == 0 ? mix(0.2, 0.8, lane) : i % 3 == 1 ? mix(0.01, 0.27, lane) : mix(0.73, 0.99, lane);
    x += 0.012 * sin(t * 0.63 + k * 2.0) + 0.006 * sin(t * 1.37 + k);
    vec2 d = (uv - vec2(x, y)) * vec2(asp, 1.0);
    d *= 1.0 + 0.035 * sin(t * 2.1 + k) * vec2(1.0, -1.0);
    float l = length(d) / r;
    if (l < 1.0) {
      len = l;
      n = d / r;
      radius = r;
      which = k;
      bend = uv - n / vec2(asp, 1.0) * r * 0.85 * (1.0 - sqrt(1.0 - l * l * 0.96)) * smoothstep(1.0, 0.9, l);
    }
  }

  vec3 col = world(bend);

  if (len < 1.0) {
    vec3 behind = col;
    float rim = pow(len, 6.0);
    float a = atan(n.y, n.x);
    vec3 film = 0.5 + 0.5 * cos(TAU * (len * 1.5 + a / TAU + which * 0.13 + vec3(0.0, 0.33, 0.66)) + t * 0.35);
    col = col * 1.04 + 0.025;
    col = mix(col, film, rim * 0.6);
    col += vec3(1.0) * pow(len, 14.0) * 0.42;
    vec2 h1 = rot(0.72) * (n - vec2(-0.40, 0.46));
    col = mix(col, vec3(1.0), (1.0 - smoothstep(0.7, 1.0, length(h1 * vec2(2.5, 5.6)))) * 0.92);
    col = mix(col, vec3(1.0), (1.0 - smoothstep(0.4, 1.0, length((n - vec2(-0.6, 0.18)) * 9.0))) * 0.85);
    vec2 h2 = n - vec2(0.3, -0.62);
    col += film * (1.0 - smoothstep(0.2, 1.0, length(rot(-0.45) * h2 * vec2(2.6, 6.0)))) * 0.4;
    col = mix(behind, col, clamp((1.0 - len) * radius * uRes.y * 0.8, 0.0, 1.0));
  }

  for (int i = 0; i < 16 + Z; i++) {
    float k = float(i);
    vec2 at = vec2(fract(hash11(k * 4.1) + sin(t * 0.05 + k) * 0.03), fract(hash11(k * 2.3 + 5.0) + t * 0.006 * (1.0 + hash11(k))));
    float size = 0.004 + 0.016 * hash11(k * 8.7);
    float d = length((uv - at) * vec2(asp, 1.0));
    float twinkle = 0.65 + 0.35 * sin(t * (0.6 + 0.13 * k) + k * 3.0);
    col += vec3(0.92, 0.99, 1.0) * smoothstep(size, size * 0.25, d) * 0.2 * twinkle * (0.35 + uIntensity + uHigh);
  }
  return col;
}
`;
