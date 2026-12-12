export const acid = `
vec3 ink(float k) {
  k = mod(k, 4.0);
  return k < 1.0 ? uC0 : k < 2.0 ? uC1 : k < 3.0 ? uC2 : uC3;
}

vec3 chrome(vec3 r, float t) {
  float swim = 0.16 * sin(r.x * 3.2 + t * 0.33) + 0.07 * sin(r.x * 7.0 - t * 0.21);
  float up = r.y + swim;
  vec3 above = mix(vec3(0.96, 0.98, 1.0), uC2, smoothstep(0.05, 0.42, up));
  above = mix(above, uC3 * 0.85, smoothstep(0.36, 0.75, up));
  above = mix(above, vec3(0.05, 0.0, 0.14), smoothstep(0.68, 1.0, up));
  vec3 below = mix(vec3(0.02, 0.0, 0.05), uC3 * 0.55, smoothstep(-0.12, -0.42, up));
  below = mix(below, uC1, smoothstep(-0.4, -0.62, up));
  below = mix(below, uC0, smoothstep(-0.66, -0.86, up));
  below = mix(below, vec3(1.0), smoothstep(-0.88, -0.98, up));
  vec3 col = mix(below, above, smoothstep(-0.012, 0.012, up));
  float lamp = smoothstep(0.075, 0.03, abs(r.x + 0.55 + swim * 0.6)) * smoothstep(-0.05, 0.2, r.y) * smoothstep(0.8, 0.55, r.y);
  float thin = smoothstep(0.035, 0.012, abs(r.x - 0.62 - swim * 0.4)) * smoothstep(0.7, 0.2, abs(r.y));
  col = mix(col, vec3(1.0), lamp * 0.92);
  col = mix(col, uC0, thin * 0.9);
  return col;
}

float metal(vec2 q, float t, float asp, out vec2 slope) {
  float f = 0.0;
  slope = vec2(0.0);
  float w = asp * 0.5;
  float swell = 1.0 + 0.2 * uBass + 0.04 * uPulse;
  for (int i = 0; i < 7 + Z; i++) {
    float k = float(i);
    vec3 b = k < 1.0 ? vec3(-w * 0.80, 0.14, 0.150) : k < 2.0 ? vec3(-w * 0.62, 0.02, 0.085)
      : k < 3.0 ? vec3(w * 0.78, -0.17, 0.165) : k < 4.0 ? vec3(w * 0.54, -0.31, 0.095)
      : k < 5.0 ? vec3(w * 0.16, 0.43, 0.062) : k < 6.0 ? vec3(-w * 0.16, -0.46, 0.105)
      : vec3(-w * 0.70, 0.27, 0.045);
    vec2 at = b.xy + 0.075 * vec2(sin(t * 0.29 + k * 2.1), cos(t * 0.23 + k * 1.3));
    float r = b.z * swell * (0.78 + 0.34 * uIntensity);
    vec2 d = q - at;
    float dd = dot(d, d) + 1e-4;
    float g = r * r / dd;
    f += g * g;
    slope += -4.0 * g * g / dd * d;
  }
  return f;
}

vec3 scene(vec2 uv, vec2 p) {
  float t = uTime;
  float asp = uRes.x / uRes.y;
  float power = 0.25 + uIntensity * 0.95;
  float g = uGlitch * (0.3 + uIntensity);
  vec2 home = p;

  float rows = 16.0 + floor(hash11(uSeed * 3.1) * 26.0);
  float row = floor((uv.y + hash11(uSeed) * 0.3) * rows);
  float pick = hash21(vec2(row, uSeed));
  float torn = step(pick, 0.2 * g);
  p.x += torn * (hash11(pick * 71.0 + uSeed) - 0.5) * 0.3 * g;
  vec2 cell = floor(uv * vec2(8.0, 13.0));
  float block = step(hash21(cell + uSeed * 1.7), 0.07 * g) ;
  if (block > 0.5) p = (floor(p * 42.0) + 0.5) / 42.0 + vec2(0.05 * g, 0.0);
  float tear = smoothstep(0.022, 0.0, abs(fract(uv.y * 0.8 + t * 0.041) - 0.5));
  p.x += tear * 0.016 * uIntensity * sin(uv.y * 900.0);

  vec2 q = p * 1.15;
  float flow = t * 0.42;
  vec2 w1 = vec2(fbm(q + vec2(0.0, flow * 0.055)), fbm(q + vec2(5.2, -flow * 0.047)));
  vec2 w2 = vec2(fbm(q + 2.1 * w1 + vec2(1.7, 9.2) + flow * 0.032), fbm(q + 2.1 * w1 + vec2(8.3, 2.8) - flow * 0.038));
  float f = fbm(q + 1.9 * w2);
  float bands = f * 13.0 + w1.x * 2.0 - flow * 0.06;
  float id = floor(bands);
  float aa = max(fwidth(bands), 0.001);
  float thick = 0.055 + 0.05 * uBass + 0.02 * uIntensity;
  float split = dFdx(bands) * (1.6 + 14.0 * g);
  float lg = 1.0 - smoothstep(thick, thick + aa, abs(fract(bands + 0.5) - 0.5));
  float lr = 1.0 - smoothstep(thick, thick + aa, abs(fract(bands + split + 0.5) - 0.5));
  float lb = 1.0 - smoothstep(thick, thick + aa, abs(fract(bands - split + 0.5) - 0.5));

  float m5 = mod(id, 6.0);
  vec3 deep = vec3(0.026, 0.008, 0.062);
  vec3 base = mix(deep, uC3 * 0.14, smoothstep(0.25, 0.85, w2.y));
  if (m5 == 1.0) base = mix(base, uC3 * 0.52, 0.75);
  if (m5 == 4.0) base = mix(base, uC1 * 0.3, 0.7 * power);
  vec3 lineInk = mix(ink(mod(id, 3.0)), uC0, step(0.64, w1.y));
  float near = 0.5 + 0.5 * smoothstep(0.1, 0.62, length(home * vec2(0.8, 1.1)));
  vec3 col = base;
  col = mix(col, lineInk, lg * 0.95 * near * min(power * 1.15, 1.0));
  col += lr * vec3(1.0, 0.02, 0.36) * 0.34 * near * power * (1.0 - lg);
  col += lb * vec3(0.0, 0.82, 1.0) * 0.3 * near * power * (1.0 - lg);

  float patchMask = smoothstep(0.56, 0.74, w1.x) * power;
  vec2 dots = rot(0.5) * p * 62.0;
  float dot_ = 1.0 - smoothstep(-0.1, 0.1, length(fract(dots) - 0.5) - 0.4 * smoothstep(0.3, 0.9, w2.x));
  col = mix(col, uC1, dot_ * patchMask * 0.55 * near);

  vec3 paper = vec3(0.955, 0.950, 0.915);
  vec3 sheet = paper;
  if (m5 == 1.0) sheet = mix(paper, uC3, 0.2);
  if (m5 == 4.0) sheet = mix(paper, uC0, 0.55);
  sheet = mix(sheet, mix(lineInk * 0.72, uC3, step(0.64, w1.y)), lg * 0.62 * near * min(power, 1.0));
  sheet = mix(sheet, uC1, dot_ * patchMask * 0.5 * near);
  col = mix(col, sheet, uLight);

  vec2 bq = p - vec2(-asp * 0.5 + 0.63, 0.325);
  float ba = atan(bq.y, bq.x) + t * 0.07;
  float spikes = 0.135 * (1.0 + 0.3 * pow(abs(cos(ba * 8.0)), 6.0) + 0.03 * uPulse);
  float burst = length(bq) - spikes;
  col = mix(col, mix(uC0, uC3 * 0.8, uLight), fill(abs(burst) - 0.0028) * 0.9 * min(power, 1.0));
  col = mix(col, mix(uC1, uC1 * 0.9, uLight), fill(abs(burst + 0.03) - 0.0012) * 0.6);

  vec2 slope;
  vec2 mq = p + 0.028 * (vec2(vnoise(p * 7.0 + t * 0.21), vnoise(p * 7.0 + 4.0 - t * 0.19)) - 0.5) * 2.0;
  float field = metal(mq, t, asp, slope);
  float edge = max(fwidth(field), 0.002);
  float solid = smoothstep(1.0 - edge, 1.0 + edge, field);
  float halo = smoothstep(0.34, 1.0, field) * (1.0 - solid);
  col = mix(col, mix(uC0, uC1, uLight), halo * halo * 0.5 * power);
  col = mix(col, deep, smoothstep(0.78, 0.86, field) * (1.0 - solid) * (1.0 - uLight * 0.4));
  if (solid > 0.0) {
    float safe = max(field, 1.0001);
    float high = sqrt(clamp(1.0 - 1.0 / safe, 0.0004, 1.0));
    vec2 climb = slope * 0.06 / (2.0 * high * safe * safe);
    climb += 0.34 * (vec2(vnoise(mq * 9.0 - t * 0.1), vnoise(mq * 9.0 + 7.0 + t * 0.09)) - 0.5);
    vec3 n = normalize(vec3(-climb, 1.0));
    vec3 r = reflect(vec3(0.0, 0.0, -1.0), n);
    vec3 metalCol = chrome(r, t);
    metalCol += pow(max(dot(n, normalize(vec3(-0.45, 0.6, 0.66))), 0.0), 70.0);
    float turn = smoothstep(0.62, 0.28, n.z);
    metalCol = mix(metalCol, mix(deep, uC3 * 0.5, 0.5) + uC0 * 0.16, turn);
    metalCol = mix(metalCol, mix(metalCol, vec3(1.0), 0.3), uLight);
    col = mix(col, metalCol, solid);
  }

  vec2 oc = vec2(-asp * 0.5 + 0.25, -0.255);
  vec2 od = home - oc + vec2(torn * 0.04 * g, 0.0);
  float orbR = 0.19 * (1.0 + 0.035 * uBass + 0.008 * uPulse);
  float rd = length(od) / orbR;
  if (rd < 1.02) {
    vec2 s = od / orbR * (0.42 + 0.58 * rd * rd);
    s = rot(t * 0.055) * s * 4.6;
    float check = sin(s.x * PI) * sin(s.y * PI);
    float ca = max(fwidth(check), 0.02);
    float k = smoothstep(-ca, ca, check);
    float z = sqrt(max(1.0 - rd * rd, 0.0));
    vec3 dark = mix(vec3(0.02, 0.0, 0.05), uC0 * 0.92, k) * (0.25 + 0.75 * z);
    dark += uC1 * pow(1.0 - z, 3.0) * 0.8;
    vec3 lite = mix(vec3(0.98), uC3 * 0.85, k * 0.85) * (0.82 + 0.18 * z);
    vec3 orbCol = mix(dark, lite, uLight);
    orbCol += vec3(1.0) * pow(max(1.0 - length(od / orbR - vec2(-0.36, 0.42)) * 2.1, 0.0), 2.0) * 0.8;
    col = mix(col, orbCol, fill(length(od) - orbR));
  }
  col = mix(col, mix(uC1, uC3, uLight), fill(abs(length(od) - orbR * 1.16) - 0.0016) * 0.8);

  vec2 gc = vec2(asp * 0.5 - 0.27, 0.215);
  vec2 gd = p - gc;
  float gr = 0.158 * (1.0 + 0.045 * uBass);
  float gl = length(gd);
  if (gl < gr * 1.02) {
    float z = sqrt(max(gr * gr - gl * gl, 0.0));
    vec3 wire = mix(uC2, uC3 * 0.75, uLight);
    for (int side = 0; side < 2 + Z; side++) {
      vec3 s = vec3(gd, side == 0 ? z : -z) / gr;
      s.yz = rot(0.46) * s.yz;
      s.xz = rot(t * 0.17) * s.xz;
      float lon = sin(atan(s.x, s.z) * 7.0);
      float lat = sin(asin(clamp(s.y, -1.0, 1.0)) * 9.0);
      float a1 = 1.0 - smoothstep(0.0, fwidth(lon) * 1.4 + 0.02, abs(lon));
      float a2 = 1.0 - smoothstep(0.0, fwidth(lat) * 1.4 + 0.02, abs(lat));
      col = mix(col, wire, max(a1 * step(abs(s.y), 0.97), a2) * (side == 0 ? 0.85 : 0.28) * fill(gl - gr));
    }
  }
  col = mix(col, mix(uC2, uC3 * 0.75, uLight), fill(abs(gl - gr) - 0.0016) * 0.9);
  vec2 orbit = rot(-0.38) * gd;
  float ring = length(orbit * vec2(1.0, 3.3)) - gr * 1.52;
  col = mix(col, mix(uC0, uC1, uLight), fill(abs(ring) - 0.0045) * step(-0.2, -orbit.y + step(gr, gl) * 1.0) * 0.9);

  for (int i = 0; i < 8 + Z; i++) {
    float k = float(i);
    vec2 at = vec2((hash11(k * 3.3 + 0.7) - 0.5) * asp * 0.94, (hash11(k * 7.9 + 0.2) - 0.5) * 0.86);
    vec2 d = abs(p - at);
    float size = (0.016 + 0.022 * hash11(k * 1.9)) * (0.75 + 0.25 * sin(t * (0.9 + 0.2 * k) + k) + 0.9 * uHigh);
    float star = sqrt(d.x) + sqrt(d.y) - sqrt(size);
    float lit = 1.0 - smoothstep(-0.02, 0.02, star);
    col = mix(col, mix(i % 2 == 0 ? vec3(1.0) : uC0, uC3, uLight), lit * min(power, 1.0));
  }

  vec3 mark = mix(uC0, uC3 * 0.7, uLight);
  for (int i = 0; i < 3 + Z; i++) {
    vec2 at = i == 0 ? vec2(-asp * 0.5 + 0.07, 0.09) : i == 1 ? vec2(asp * 0.5 - 0.075, -0.385) : vec2(asp * 0.17, -0.3);
    vec2 d = home - at;
    float hair = min(sdSeg(d, vec2(-0.028, 0.0), vec2(0.028, 0.0)), sdSeg(d, vec2(0.0, -0.028), vec2(0.0, 0.028)));
    hair = min(hair, abs(length(d) - 0.014));
    col = mix(col, mark, cover(hair - 0.0012) * 0.85);
  }
  vec2 bar = home - vec2(asp * 0.5 - 0.045, 0.02);
  if (abs(bar.x) < 0.017 && abs(bar.y) < 0.105) {
    col = mix(col, mark, step(0.46, hash11(floor(bar.y * 240.0) + 11.0)) * 0.75);
  }

  float streak = step(hash21(vec2(floor(uv.x * 260.0), uSeed)), 0.04 * g);
  float from = hash21(vec2(floor(uv.x * 260.0), uSeed + 3.0));
  col = mix(col, ink(hash11(uSeed) * 4.0), streak * smoothstep(from, from - 0.02, uv.y) * smoothstep(from - 0.35, from - 0.02, uv.y) * 0.8);
  col = mix(col, col.brg, torn * step(0.55, hash11(pick * 13.0)) * 0.55);
  col = mix(col, col.gbr * 0.9, block * 0.6);
  float scan = 0.5 + 0.5 * sin(uv.y * uRes.y * PI * 0.5);
  col *= 1.0 - (0.1 * scan + 0.14 * tear * step(0.5, fract(uv.x * 40.0 + t))) * uIntensity * (1.0 - uLight * 0.7);
  return col;
}
`;
