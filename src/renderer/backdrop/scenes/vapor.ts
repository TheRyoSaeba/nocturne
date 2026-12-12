export function lettering(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1024;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '900 150px "Yu Mincho", "MS Mincho", serif';
  [...'夜想曲'].forEach((ch, i) => c.fillText(ch, 164, 190 + i * 210));
  c.font = '700 54px "Yu Gothic UI", "Meiryo", sans-serif';
  [...'ノクターン'].forEach((ch, i) => c.fillText(ch === 'ー' ? '丨' : ch, 48, 140 + i * 72));
  c.fillRect(46, 520, 4, 300);
  return canvas;
}

export const vapor = `
const float HZ = 0.35;

vec3 sky(vec2 uv, float asp) {
  float h = clamp((uv.y - HZ) / (1.0 - HZ), 0.0, 1.0);
  vec3 low = mix(uC0, uC3, 0.45);
  vec3 dark = mix(low * 0.86, uC0 * 0.72, smoothstep(0.0, 0.17, h));
  dark = mix(dark, uC2 * 0.55, smoothstep(0.12, 0.45, h));
  dark = mix(dark, vec3(0.115, 0.042, 0.29), smoothstep(0.38, 0.72, h));
  dark = mix(dark, vec3(0.038, 0.016, 0.13), smoothstep(0.65, 1.0, h));
  vec3 pale = mix(mix(uC3, vec3(1.0), 0.55), mix(uC0, vec3(1.0), 0.52), smoothstep(0.0, 0.3, h));
  pale = mix(pale, mix(uC2, vec3(1.0), 0.6), smoothstep(0.25, 0.65, h));
  pale = mix(pale, mix(uC1, vec3(1.0), 0.62), smoothstep(0.6, 1.0, h));
  vec3 col = mix(dark, pale, uLight);
  vec2 g = vec2(uv.x * asp, uv.y) * 46.0;
  vec2 cell = floor(g);
  vec2 at = fract(g) - 0.5 - (vec2(hash21(cell), hash21(cell + 9.0)) - 0.5) * 0.7;
  float star = step(0.93, hash21(cell + 4.0)) * smoothstep(0.09, 0.0, length(at));
  col += star * smoothstep(0.35, 0.75, h) * (1.0 - uLight) * (0.6 + 0.4 * sin(uTime * 1.1 + hash21(cell) * 9.0));
  return col;
}

float sunAt(vec2 q, float r, float t, out vec3 tint) {
  float gy = q.y / r;
  tint = mix(vec3(1.0, 0.12, 0.56), uC0, smoothstep(-0.9, -0.15, gy));
  tint = mix(tint, uC3, smoothstep(-0.25, 0.75, gy));
  tint = mix(tint, mix(uC3, vec3(1.0), 0.45), smoothstep(0.55, 1.0, gy));
  float body = cover(length(q) - r);
  if (gy < 0.18) {
    float slot = fract((gy - t * 0.045) * 6.5);
    float open = mix(0.06, 0.62, clamp((0.18 - gy) / 1.1, 0.0, 1.0));
    float px = 6.5 / (r * uRes.y);
    body *= smoothstep(open - px, open + px, slot) * (1.0 - smoothstep(1.0 - px, 1.0, slot));
  }
  return body;
}

float palm(vec2 p, vec2 foot, vec2 head, float lean, float size, float t) {
  float sway = sin(t * 0.55 + foot.x * 4.0) * 0.009 + sin(t * 1.3 + foot.x) * 0.002;
  head.x += sway;
  vec2 bend = (foot + head) * 0.5 + vec2(lean, 0.0);
  float d = 1e3;
  if (abs(p.x - bend.x) < abs(head.x - foot.x) + abs(lean) + 0.05 && p.y < head.y + 0.03) {
    vec2 a = foot;
    for (int i = 1; i <= 7; i++) {
      float s = float(i) / 7.0;
      vec2 b = mix(mix(foot, bend, s), mix(bend, head, s), s);
      float ringed = 1.0 + 0.16 * step(0.55, fract(s * 17.0));
      d = min(d, sdSeg(p, a, b) - mix(0.017, 0.0085, s) * size * ringed);
      a = b;
    }
  }
  if (length(p - head) > 0.27 * size) return d;
  for (int i = 0; i < 7; i++) {
    float k = float(i);
    float ang = 0.2 + k * 0.455 + sin(k * 7.0) * 0.12;
    vec2 dir = vec2(cos(ang), sin(ang) * 0.85 + 0.12);
    float reach = (0.17 + 0.05 * hash11(k * 3.0 + foot.x * 9.0)) * size;
    float droop = (0.09 + 0.09 * abs(cos(ang))) * size;
    float wave = sin(t * 0.9 + k * 1.9 + foot.x) * 0.006;
    vec2 a = head;
    for (int j = 1; j <= 7; j++) {
      float s = float(j) / 7.0;
      vec2 b = head + dir * reach * s + vec2(wave * s, -droop * s * s);
      vec2 ab = b - a;
      float along = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
      float u = (float(j - 1) + along) / 7.0;
      vec2 off = p - a - ab * along;
      float under = step(cross(vec3(ab, 0.0), vec3(off, 0.0)).z * sign(ab.x), 0.0);
      float comb = abs(fract(u * 15.0 - length(off) * 34.0) - 0.5) * 2.0;
      float width = size * 0.03 * pow(max(sin(min(u * 0.93 + 0.06, 1.0) * PI), 0.0), 0.8) * mix(0.55, 1.0, under) * (0.3 + 0.7 * comb);
      d = min(d, length(off) - max(width, 0.0016 * (1.0 - u)));
      a = b;
    }
  }
  return d;
}

float ridgeLine(float x, float asp) {
  float cell = 0.082;
  float i = floor(x / cell);
  float f = x / cell - i;
  float a = hash11(i + 40.0), b = hash11(i + 41.0);
  float clear = smoothstep(0.17, 0.5, abs(x));
  float ia = clamp(abs((i) * cell) / (asp * 0.5), 0.0, 1.0) * 15.0;
  float ib = clamp(abs((i + 1.0) * cell) / (asp * 0.5), 0.0, 1.0) * 15.0;
  a = a * a * 0.11 + uBands[int(ia)] * 0.085;
  b = b * b * 0.11 + uBands[int(ib)] * 0.085;
  return HZ - 0.5 + (mix(a, b, f) + 0.02) * clear - 0.002;
}

vec3 scene(vec2 uv, vec2 p) {
  float t = uTime;
  float asp = uRes.x / uRes.y;
  float night = 1.0 - uLight;
  float power = 0.3 + uIntensity;

  float roll = fract(t * 0.06);
  float tape = smoothstep(0.03, 0.0, abs(uv.y - roll * 1.3 + 0.1)) * uIntensity;
  p.x += tape * 0.008 * sin(uv.y * 700.0 + t * 1.2);

  vec3 col = sky(uv, asp);

  vec2 sunMid = vec2(0.0, HZ - 0.5 + 0.175);
  float r = 0.2 * (1.0 + 0.045 * uBass + 0.01 * uPulse);
  vec2 sq = p - sunMid;
  float out_ = max(length(sq) - r, 0.0);
  col += mix(uC0, uC3, 0.25) * (exp(-out_ * 15.0) * 0.34 + exp(-out_ * 4.0) * 0.1) * power * night;
  vec3 tint, unused;
  float shift = 0.0035 * power;
  float mid = sunAt(sq, r, t, tint);
  float red = sunAt(sq + vec2(shift, 0.0), r, t, unused);
  float blue = sunAt(sq - vec2(shift, 0.0), r, t, unused);
  col = mix(col, mix(tint, mix(tint, vec3(1.0), 0.16), uLight), mid);
  col += (vec3(1.0, 0.0, 0.2) * max(red - mid, 0.0) + vec3(0.0, 0.7, 1.0) * max(blue - mid, 0.0)) * 0.55 * night;

  float show = 1.0 - 0.72 * uVeil;

  vec2 dq = p - vec2(-asp * 0.5 + 0.34, 0.235 + 0.012 * sin(t * 0.5));
  if (dot(dq, dq) < 0.02) {
    float spin = t * 0.2;
    float edge = 1e3;
    float size = 0.082 * (1.0 + 0.08 * uBass);
    vec2 top = vec2(0.0, size * 1.25), low = -top;
    for (int i = 0; i < 4; i++) {
      float a = spin + float(i) * PI * 0.5;
      vec2 here = vec2(cos(a) * size, sin(a) * size * 0.28);
      vec2 next = vec2(cos(a + PI * 0.5) * size, sin(a + PI * 0.5) * size * 0.28);
      edge = min(edge, min(sdSeg(dq, here, next), min(sdSeg(dq, here, top), sdSeg(dq, here, low))));
    }
    col = mix(col, mix(uC1, uC2 * 0.7, uLight), cover(edge - 0.0016) * show);
    col += uC1 * exp(-edge * 120.0) * 0.22 * night * show;
  }

  float line = ridgeLine(p.x, asp);
  if (p.y < line + 0.006 && uv.y > HZ) {
    float inside = cover(p.y - line);
    vec3 rock = mix(vec3(0.075, 0.022, 0.19), mix(uC2, vec3(1.0), 0.66), uLight);
    rock = mix(rock, mix(uC2 * 0.34, mix(uC0, vec3(1.0), 0.6), uLight), smoothstep(0.1, 0.0, uv.y - HZ));
    float cell = 0.082;
    float fx = abs(fract(p.x / cell + 0.5) - 0.5) * cell;
    float up = (p.y - (HZ - 0.5)) / max(line - (HZ - 0.5), 0.001);
    float diag = abs(fract(p.x / cell - up * 0.5) - 0.5) * cell * 0.8;
    float rung = abs(fract(up * 3.0 + 0.5) - 0.5) * (line - (HZ - 0.5)) / 3.0;
    float wire = max(cover(fx - 0.0007), max(cover(diag - 0.0006), cover(rung - 0.0006)));
    vec3 neon = mix(uC1, uC2 * 0.65, uLight);
    rock = mix(rock, neon, wire * 0.5);
    col = mix(col, rock, inside);
    col = mix(col, neon, cover(abs(p.y - line) - 0.0018));
    col += neon * exp(-abs(p.y - line) * 130.0) * 0.28 * night;
  }

  if (uv.y <= HZ) {
    float depth = max(HZ - uv.y, 0.0006);
    float z = 0.11 / (depth + 0.012);
    float x = p.x * z * 9.0;
    float zz = z * 2.3 + uScroll;
    float pxz = 0.11 / ((depth + 0.012) * (depth + 0.012)) * 2.3 / uRes.y;
    float pxx = z * 9.0 / uRes.y;
    float lz = 1.0 - smoothstep(0.0, pxz * 1.3 + 0.012, abs(fract(zz + 0.5) - 0.5) - 0.018);
    float lx = 1.0 - smoothstep(0.0, pxx * 1.3 + 0.012, abs(fract(x + 0.5) - 0.5) - 0.016);
    float fade = smoothstep(0.0, 0.07, depth);
    float grid = max(lz * clamp(1.6 - pxz * 2.2, 0.0, 1.0), lx) * fade;
    vec3 ground = mix(mix(vec3(0.10, 0.02, 0.21), vec3(0.028, 0.008, 0.085), smoothstep(0.0, 0.3, depth)),
                      mix(uC2, vec3(1.0), 0.72), uLight);
    vec3 neon = mix(mix(uC0, uC1, smoothstep(0.02, 0.3, depth)), mix(uC0, uC2, 0.55) * 0.82, uLight);
    vec3 floorCol = mix(ground, neon, grid * min(0.62 + 0.3 * uBass + 0.2 * uIntensity, 1.0));
    floorCol += neon * (exp(-abs(fract(zz + 0.5) - 0.5) * 9.0) + exp(-abs(fract(x + 0.5) - 0.5) * 11.0)) * 0.09 * fade * night * power;
    float smear = exp(-p.x * p.x * 22.0) * exp(-depth * 6.5) * (0.55 + 0.45 * sin(depth * 300.0 / (0.5 + depth * 4.0) - t * 1.8));
    floorCol += mix(uC3, uC0, depth * 3.0) * smear * 0.52 * (1.0 - uLight * 0.6);
    floorCol = mix(floorCol, mix(uC0, mix(uC0, vec3(1.0), 0.6), uLight), exp(-depth * 42.0) * 0.75);
    col = floorCol + mix(uC1, vec3(1.0), 0.4) * exp(-depth * 460.0) * 0.45;
  }

  float cx = -asp * 0.5 + 0.2;
  vec2 c = p - vec2(cx, -0.335);
  if (abs(c.x) < 0.075 && c.y > -0.012 && c.y < 0.34) {
    float half_ = 0.034 - 0.006 * clamp(c.y / 0.3, 0.0, 1.0);
    float shaft = max(abs(c.x) - half_, max(0.028 - c.y, c.y - 0.29));
    float plinth = max(abs(c.x) - 0.056, abs(c.y - 0.007) - 0.012);
    float torus = max(abs(c.x) - 0.045, abs(c.y - 0.027) - 0.008);
    float neck = max(abs(c.x) - 0.04, abs(c.y - 0.294) - 0.006);
    float slab = max(abs(c.x) - 0.056, abs(c.y - 0.314) - 0.01);
    float curl = min(length(c - vec2(-0.041, 0.296)), length(c - vec2(0.041, 0.296))) - 0.014;
    float stone = min(min(shaft, plinth), min(min(torus, neck), min(slab, curl)));
    float side = clamp(c.x / half_, -1.0, 1.0);
    float roundness = sqrt(1.0 - side * side * 0.92);
    float flute = 0.82 + 0.18 * abs(cos(asin(side) * 6.0));
    vec3 marble = mix(uC2 * 0.62, mix(uC0, vec3(1.0), 0.72), clamp(0.5 - side * 0.75, 0.0, 1.0)) * (0.55 + 0.45 * roundness);
    if (shaft <= min(plinth, min(torus, min(neck, slab)))) marble *= flute;
    marble *= 0.93 + 0.14 * fbm(c * vec2(60.0, 22.0) + 3.0);
    marble = mix(marble, mix(marble, vec3(1.0), 0.2), uLight);
    float volute = abs(min(length(c - vec2(-0.041, 0.296)), length(c - vec2(0.041, 0.296))) - 0.0065) - 0.0016;
    marble = mix(marble, uC2 * 0.5, cover(volute));
    col = mix(col, marble, cover(stone));
  }
  vec2 ball = p - vec2(cx, 0.052 + 0.014 * sin(t * 0.8));
  float br = 0.047 * (1.0 + 0.1 * uBass + 0.012 * uPulse);
  float bl = length(ball) / br;
  if (bl < 1.1) {
    vec3 n = vec3(ball / br, sqrt(max(1.0 - bl * bl, 0.0)));
    vec3 ref = reflect(vec3(0.0, 0.0, -1.0), n);
    vec3 mirror = ref.y > 0.0 ? mix(uC0, uC2 * 0.5, smoothstep(0.0, 0.8, ref.y)) : vec3(0.1, 0.03, 0.22);
    if (ref.y < 0.0) {
      vec2 tiles = vec2(ref.x, 1.0) / (-ref.y + 0.3) * 1.6 + vec2(t * 0.07, t * 0.05);
      mirror = mix(mirror, uC1, max(step(0.9, fract(tiles.x)), step(0.9, fract(tiles.y))) * smoothstep(0.1, 0.45, -ref.y));
    }
    mirror += exp(-abs(ref.y) * 14.0) * mix(uC3, vec3(1.0), 0.4);
    mirror += pow(max(dot(n, normalize(vec3(-0.5, 0.62, 0.6))), 0.0), 40.0);
    col = mix(col, mirror, cover(length(ball) - br));
  }

  vec3 shade = mix(vec3(0.05, 0.008, 0.11), uC2 * 0.42, uLight);
  float tree = min(palm(p, vec2(asp * 0.5 - 0.09, -0.5), vec2(asp * 0.5 - 0.2, 0.05), 0.05, 1.12, t),
                   palm(p, vec2(asp * 0.5 - 0.015, -0.5), vec2(asp * 0.5 - 0.055, -0.135), 0.035, 0.78, t));
  float leaf = cover(tree);
  col += uC0 * exp(-max(tree, 0.0) * 190.0) * 0.3 * (1.0 - leaf) * night;
  col = mix(col, shade, leaf);
  col += uC0 * smoothstep(-0.0065, -0.0005, tree) * leaf * 0.35 * night;

  vec2 box = vec2(0.105, 0.42);
  vec2 at = (p - vec2(-asp * 0.5 + 0.085, 0.175)) / box + 0.5;
  if (at.x > -0.1 && at.x < 1.1 && at.y > 0.0 && at.y < 1.0) {
    vec2 uva = vec2(at.x, 1.0 - at.y);
    float back = textureLod(uArt, uva + vec2(0.055, 0.004), 0.0).a;
    float front = textureLod(uArt, uva, 0.0).a;
    col = mix(col, mix(uC1, uC2, uLight), back * 0.55 * show * show);
    col = mix(col, mix(mix(uC0, vec3(1.0), 0.55), uC0 * 0.72, uLight), front * 0.82 * show * show);
  }

  float scan = 0.5 + 0.5 * sin(uv.y * uRes.y * PI * 0.5);
  col *= 1.0 - scan * 0.11 * uIntensity * (1.0 - uLight * 0.6);
  col += tape * 0.035;
  return col;
}
`;
