// What things are made of. One extra vertex attribute (aSurf, written with
// Geo.surf(kind, a, b, c); absent = PLAIN) tells the `props` material which
// surface to draw, and the fragment shader gives it albedo detail, roughness,
// metalness and relief from the shared noise texture, mapped in world metres.
//
// The rules every kind follows:
//   * detail averages out to the vertex colour, and fades by its pixel footprint
//     (box-filtered lines, mipmapped noise), so nothing shimmers far away;
//   * light is the renderer's: a surface only says how rough, wet or bumpy it is.
//     Wet asphalt mirrors the sky because it is smooth, not because it is painted;
//   * at most four noise taps, in branches that are constant over a triangle.
//
// The kinds and their parameters: ../surf.js.
import { noiseTexture } from '../../core/noiseTex.js';
import { HS, PX, PZ, Z0, ROAD_HALF } from '../grid.js';
import { TRAM_LINE } from '../tiles.js';
import { CITY } from '../../cities/index.js';

const f = (x) => Number(x).toFixed(4);

const pars = () => /* glsl */`
uniform sampler2D tNoise;
uniform float uGlow;
varying vec4 vSurf;
float sRough = 0.86, sMetal = 0.0, sBump = 0.0, sAO = 1.0, sCan = 0.0, sGlass = 1.0, sGrass = 0.0;
vec2 sLat = vec2(0.0); // offset from the nearest street centre lines (x: of the Z-street, y: of the X-street)

vec4 sHash(vec2 p) {
  vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
// how much of a pixel w wide, d from its centre line, a line of half width hw covers
float sLine(float d, float hw, float w) {
  return clamp((min(d + w * 0.5, hw) - max(d - w * 0.5, -hw)) / w, 0.0, 1.0);
}
// the same for lines every T metres; settles to their average when they get too fine
float sGrid(float x, float T, float hw, float w) {
  w = max(w, 1e-4);
  return mix(sLine((fract(x / T + 0.5) - 0.5) * T, hw, w), 2.0 * hw / T, smoothstep(T * 0.3, T * 0.8, w));
}
float sSq(float x) { return x * x; } // (pow of a negative base is undefined)
float sFade(float fp, float size) { return 1.0 - smoothstep(size * 0.3, size, fp); }

// fallen leaves: one possible leaf per 16 cm cell
void sLeaves(vec2 p, float density, float fp, inout vec3 col, inout float h) {
  if (density < 0.01) return;
  float k = sFade(fp, 0.07);
  if (k <= 0.0) { col = mix(col, vec3(0.2, 0.135, 0.045), density * 0.18); return; } // a tint from afar
  vec4 r = sHash(floor(p / 0.16));
  vec2 d = (fract(p / 0.16) - 0.5 - (r.xy - 0.5) * 0.4) * 0.16;
  float a = r.z * 6.283;
  d = vec2(cos(a) * d.x + sin(a) * d.y, -sin(a) * d.x + cos(a) * d.y);
  float t = d.x / (0.032 + 0.016 * r.y);                         // along the leaf, -1 stalk .. 1 tip
  float w = 0.019 * (1.0 - t * t) * (1.25 - 0.45 * t) * (0.8 + 0.4 * r.x);
  float on = step(r.w, density) * (1.0 - smoothstep(-0.5, 0.5, (abs(d.y) - w) / max(fp, 0.003))) * step(abs(t), 1.0);
  vec3 leaf = mix(vec3(0.16, 0.085, 0.03), vec3(0.30, 0.20, 0.055), r.x);
  leaf = mix(leaf, vec3(0.10, 0.12, 0.04), step(0.75, r.y));
  col = mix(col, leaf, mix(density * 0.18, on, k));
  h += on * k * 0.006;
}

void ppSurface(inout vec3 col, inout float rough) {
  float kind = floor(vSurf.x + 0.5);
  vec3 an = abs(vNW);
  vec2 p = an.y > 0.6 ? vPW.xz : (an.x > an.z ? vPW.zy : vPW.xy);
  vec2 fw = max(fwidth(p), vec2(1e-5));
  float fp = max(fw.x, fw.y);
  if (kind < 0.5) {
    // no surface given: a hint of handling and dust, so it is not one dead value
    vec4 n = texture2D(tNoise, p * 0.31);
    col *= 0.93 + 0.14 * n.r;
    rough = clamp(rough + (n.g - 0.5) * 0.16, 0.0, 1.0);
    return;
  }
  // (the broad ones bring their own mip: between the pixel's long and short side)
  float lod = 8.0 + log2(fp) * 0.6 + log2(min(fw.x, fw.y)) * 0.4;
  vec4 nA = texture2D(tNoise, p * 0.83);                                          // grit, 1.2 m a tile
  vec4 nB = textureLod(tNoise, mat2(0.8, 0.6, -0.6, 0.8) * p * 0.171 + 0.31, lod - 2.55);     // patches, 6 m
  vec4 nC = textureLod(tNoise, mat2(0.92, -0.39, 0.39, 0.92) * p * 0.0231 + 0.67, lod - 5.4); // broad drift, 43 m
  float axis = floor(vSurf.y + 0.5);
  float hgt = 0.0;

  if (kind < 4.5) {
    // ---- the street: asphalt, sidewalk, setts, paint
    sLat = vec2(p.x - ${f(PX)} * floor(p.x / ${f(PX)} + 0.5),
                p.y - (${f(Z0)} - ${f(PZ)} * floor((${f(Z0)} - p.y) / ${f(PZ)} + 0.5)));
    float lat = axis > 1.5 ? sLat.y : sLat.x;
    float along = axis > 1.5 ? p.x : p.y;
    vec2 fs = axis > 1.5 ? fw.yx : fw; // footprint across, along
    float broad = (nC.r * 0.55 + nB.r * 0.45 - 0.5) * 10.0; // roughly in standard deviations
    if (kind > 1.5 && kind < 2.5) {
      // ---- sidewalk: concrete slabs behind a granite kerb
      bool yard = axis < 0.5, corner = axis > 2.5;
      float d = (corner ? min(abs(sLat.x), abs(sLat.y)) : abs(lat)) - ${f(ROAD_HALF)}; // 0 at the kerb, 4.5 at the wall
      if (yard) d = 2.0;
      bool kerb = d < 0.3;
      vec2 T = yard ? vec2(3.0) : corner ? vec2(1.12) : vec2(1.05, 1.5);
      vec2 g = yard || corner ? p : vec2(d - 0.3, along);
      if (corner) fs = fw;
      vec4 id = sHash(floor(g / T) + (kerb ? 71.0 : 0.0));
      float k = sFade(fp, 0.9);
      float joint = max(sGrid(g.x, T.x, 0.006, fs.x), sGrid(g.y, T.y, 0.006, fs.y));
      if (kerb) {
        // kerb stones: paler, speckled, their arris worn by tyres
        joint = max(sGrid(corner ? p.x + p.y : along, 1.0, 0.005, corner ? fp : fs.y), sLine(d - 0.3, 0.008, fs.x));
        col = mix(col, vec3(dot(col, vec3(0.34, 0.4, 0.26))) * vec3(1.05, 1.0, 0.93), 0.5) * (0.86 + 0.3 * nA.a * sFade(fp, 0.02) + 0.14 * nA.g);
        col *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.05, d)) * nB.g;
      } else {
        col *= mix(1.0, 0.88 + 0.2 * id.x, k * (yard ? 0.5 : 1.0));
        col *= 0.92 + 0.16 * nA.g;
      }
      // water stains and foot traffic: darker blotches, a polished middle
      float stain = smoothstep(0.46, 0.7, nB.r + (nA.r - 0.5) * 0.25);
      col *= 1.0 - 0.3 * stain;
      col *= 0.78 + 0.44 * nC.r;
      col *= 0.88 + 0.24 * nA.r;
      col = mix(col, col * vec3(1.05, 0.98, 0.88), id.w);
      // old chewing gum, trodden flat
      if (fp < 0.05) {
        vec4 gm = sHash(floor(p / 0.43) + 11.0);
        vec2 gd = (fract(p / 0.43) - 0.25 - 0.5 * gm.xy) * 0.43;
        col *= 1.0 - 0.38 * step(0.8, gm.z) * (1.0 - smoothstep(0.012, 0.02 + fp, length(gd))) * sFade(fp, 0.05);
      }
      col *= 1.0 - 0.5 * joint;
      float damp = smoothstep(0.8, 1.7, broad);
      col *= 1.0 - 0.34 * damp;
      rough = mix(0.84 - 0.1 * nB.g, 0.4, damp);
      hgt = (nA.g - 0.5) * 0.0022 * (1.0 - 0.6 * damp) - joint * 0.006;
      // dirt and shade where the wall meets the ground
      if (!yard) sAO = 0.55 + 0.45 * smoothstep(0.0, 1.1, 4.5 - d);
      col *= mix(0.8, 1.0, sAO);
      sLeaves(p, yard ? 0.05 : corner ? 0.0 : (0.05 + 0.34 * exp(-d * 2.6)) * smoothstep(0.42, 0.62, nC.g + nB.r * 0.4 - 0.2), fp, col, hgt);
      sCan = yard || corner ? 0.0 : 1.0;
      sBump = hgt;
      return;
    }
    // distance to the kerb (in a junction: to its corners)
    vec2 el = ${f(ROAD_HALF)} - abs(sLat);
    float e = axis > 2.5 ? max(el.x, el.y) : axis < 0.5 ? 6.0 : ${f(ROAD_HALF)} - abs(lat);
    // where the wheels run: two tracks a lane, polished; a dark drip line between them
    float lane = abs(lat) - 3.15;
    float track = axis > 2.5 || axis < 0.5 ? 0.35 : exp(-sSq((abs(lane) - 0.76) / 0.3));
    float drip = axis > 2.5 || axis < 0.5 ? 0.15 : exp(-sSq(lane / 0.42));
    float gutter = exp(-max(e, 0.0) * 1.7);
    float extra = kind > 3.5 ? 0.0 : vSurf.z / 255.0;
    float damp = smoothstep(0.75, 1.75, broad + gutter * 1.0 + extra * 4.0);
    float pud = smoothstep(2.0, 2.16, broad + gutter * 0.75 + extra * 3.2 + (nA.r - 0.5) * 0.3);
    vec3 paint = col;
    if (kind > 3.5) col = vec3(0.128, 0.122, 0.116); // paint lies on asphalt
    if (kind > 2.5 && kind < 3.5) {
      // ---- setts: courses across the street, each stone its own height and polish
      vec2 S = vec2(0.17, 0.115);
      vec2 g = vec2(lat, along) + (nB.rg - 0.5) * 0.035;
      float row = floor(g.y / S.y);
      vec4 rr = sHash(vec2(row, 3.0));
      float x = g.x / S.x + rr.x;
      vec4 id = sHash(vec2(floor(x), row));
      vec2 q = abs(vec2(fract(x), fract(g.y / S.y)) - 0.5) * S; // from the stone's centre, m
      vec2 half_ = S * 0.5 - 0.006 - 0.004 * id.xy;
      vec2 o = max(q - half_ + 0.02, 0.0);
      float r = length(o) - 0.02;                            // < 0 on the stone
      float k = sFade(fp, 0.09);
      float stone = mix(0.8, 1.0 - smoothstep(-0.004 - fp * 0.5, 0.004 + fp * 0.5, r), k);
      vec3 tone = col * mix(1.0, 0.72 + 0.56 * id.z, k);
      tone = mix(tone, tone * vec3(1.06, 0.97, 0.88), id.w * k);
      col = mix(vec3(0.055, 0.047, 0.036), tone, stone);
      col *= 0.86 + 0.28 * nC.r;
      col *= 0.9 + 0.2 * nA.g;
      float dome = smoothstep(0.0, 0.035, -r);
      hgt = (dome * 0.007 + (id.x - 0.5) * 0.004 * stone) * k + (nA.g - 0.5) * 0.0015;
      rough = mix(0.86, 0.5 - 0.08 * track, stone);
      col *= 1.0 - 0.34 * gutter;
      col *= 1.0 - 0.32 * damp;
      rough = mix(rough, 0.28 + 0.4 * (1.0 - stone), damp);
      // water stands in the joints first
      pud *= mix(1.0, 1.0 - 0.75 * dome * (1.0 - smoothstep(2.2, 2.9, broad + gutter * 0.75 + extra * 3.2)), k);
    } else {
      // ---- asphalt: aggregate in a dark binder
      float fine = sFade(fp, 0.03);
      col *= 0.78 + 0.44 * nA.g;
      col *= mix(1.0, 0.8 + 0.4 * nA.a, 0.6 * fine);
      col = mix(col, vec3(0.17, 0.165, 0.155), smoothstep(0.66, 0.84, nA.g) * 0.22);
      col *= 0.8 + 0.4 * nC.r;
      hgt = (nA.g - 0.5) * 0.0042 + (nA.a - 0.5) * 0.0012 * fine;
      rough = 0.88 - 0.12 * nB.g;
      // wheel tracks: worn paler and smoother
      col *= 1.0 + 0.14 * track - 0.3 * drip * smoothstep(0.35, 0.65, nB.r);
      rough -= 0.2 * track;
      hgt *= 1.0 - 0.45 * track;
      // a trench dug up and filled again: newer, darker, its edges sealed
      vec2 cell = vec2(axis > 1.5 ? 2.0 : 1.0, floor(along / 11.0));
      vec4 tr = sHash(cell * vec2(37.0, 1.0) + floor((axis > 1.5 ? p.y : p.x) / ${f(PX)}) * 5.0);
      if (tr.x > 0.4 && axis > 0.5 && axis < 2.5) {
        vec2 c = vec2((tr.y - 0.5) * 11.0, (fract(along / 11.0) - 0.5) * 11.0 - (tr.z - 0.5) * 5.0);
        vec2 s = tr.w > 0.55 ? vec2(0.5, 2.4) : vec2(1.7, 0.6);
        vec2 dd = abs(vec2(lat, 0.0) - vec2(c.x, -c.y)) - s + (nB.gr - 0.5) * 0.06;
        float bd = max(dd.x, dd.y);
        float in_ = 1.0 - smoothstep(-fp * 0.5, fp * 0.5 + 1e-4, bd);
        col *= mix(1.0, 0.74, in_);
        rough = mix(rough, 0.8, in_);
        float seal = sLine(bd, 0.025, fp) * sFade(fp, 0.3);
        col = mix(col, vec3(0.022), seal * 0.8);
        rough = mix(rough, 0.42, seal);
      }
      // cracks, some of them run with tar
      vec4 nD = texture2D(tNoise, (p + (nB.gr - 0.5) * 0.6) * 0.047 + 0.13);
      float old = smoothstep(0.5, 0.66, nC.g * 0.5 + nC.r * 0.5);
      float cr = (1.0 - smoothstep(0.02, 0.075, nD.b)) * old * sFade(fp, 0.16);
      col = mix(col, vec3(0.024, 0.023, 0.024), cr * 0.75);
      rough = mix(rough, 0.46, cr);
      hgt += cr * 0.002;
      col *= 1.0 - 0.38 * gutter;
      col *= 1.0 - 0.36 * damp;
      rough = mix(rough, 0.36, damp);
      if (${CITY.life.tram} && axis > 0.5 && axis != 2.0 && abs(p.x - ${f(TRAM_LINE.n * PX)}) < 1.2 && p.y < ${f(TRAM_LINE.z0)} && p.y > ${f(TRAM_LINE.z1)}) {
        // ---- tram rails, let into the road: polished head, dark flangeway, a strip of sealant
        float rx = abs(p.x - ${f(TRAM_LINE.n * PX)}) - 0.72;
        float bed = sLine(rx + 0.01, 0.1, fw.x), slot = sLine(rx + 0.055, 0.018, fw.x), head = sLine(rx, 0.034, fw.x);
        col = mix(col, vec3(0.035, 0.033, 0.032), bed * 0.8);
        rough = mix(rough, 0.7, bed);
        col = mix(col, vec3(0.008), slot);
        col = mix(col, vec3(0.42, 0.4, 0.38) * (0.85 + 0.3 * nA.g), head);
        rough = mix(rough, 0.3, head);
        sMetal = head;
        hgt *= 1.0 - bed;
      }
      if (kind > 3.5) {
        // ---- road paint: worn through to the stones, its edges chipped
        vec2 uv = vSurf.zw / 255.0;
        vec2 fu = max(fwidth(uv), vec2(1e-5));
        vec2 m = min(uv, 1.0 - uv) / fu;                 // pixels from the edge
        float rim = min(m.x * fp, m.y * fp);
        float wear = (nA.g * 0.7 + nA.a * 0.3 - 0.5) * 0.7 + (nB.r - 0.5) * 0.9 + (nC.r - 0.5) * 0.6 + track * 0.05 + 0.16 * smoothstep(0.05, 0.0, rim);
        float on = 1.0 - smoothstep(0.03, 0.2, wear) * 0.78;
        vec3 pc = paint * (0.72 + 0.16 * nB.g) * (0.9 + 0.2 * nA.g);
        col = mix(col, pc * (1.0 - 0.25 * damp), on * 0.92);
        rough = mix(rough, mix(0.62, 0.36, damp), on);
        hgt *= 1.0 - 0.5 * on;
      }
    }
    // standing water: the ground dark under a mirror
    col *= 1.0 - 0.5 * pud;
    rough = mix(rough, 0.05, pud);
    hgt *= 1.0 - pud;
    if (kind < 3.5) sLeaves(p, (0.02 + 0.6 * gutter * gutter) * smoothstep(0.36, 0.6, nC.g + nB.r * 0.5 - 0.25), fp, col, hgt);
    sCan = axis < 0.5 ? 0.0 : axis > 2.5 ? 0.0 : 1.0;
    sBump = hgt;
  } else if (kind < 5.5) {
    // ---- lawn: blades, tufts, dry and lush patches, clover, a mower's faint bands
    float wear = vSurf.z / 255.0;
    float fine = sFade(fp, 0.05);
    vec4 nD = texture2D(tNoise, p.yx * vec2(2.3, 1.1));
    float bl = nD.g * 0.6 + nD.a * 0.4;
    col *= mix(1.0, 0.2 + 1.6 * bl, 0.5 + 0.5 * fine);
    col *= 0.7 + 0.8 * nA.r;                                                        // tufts
    col *= 0.7 + 0.6 * nC.g;
    col = mix(col, col * vec3(1.45, 1.16, 0.75), smoothstep(0.5, 0.7, nC.r) * 0.75); // dry
    col = mix(col, col * vec3(0.62, 0.82, 0.7), smoothstep(0.52, 0.66, nB.r) * 0.7);  // clover, moss
    float mow = sin(p.x * 1.25 + (nC.g - 0.5) * 2.0);
    col *= 1.0 + 0.05 * clamp(mow * 3.0, -1.0, 1.0);
    // daisies, here and there
    vec4 ds = sHash(floor(p / 0.21) + 5.0);
    vec2 dd = (fract(p / 0.21) - 0.25 - 0.5 * ds.xy) * 0.21;
    float dz = step(0.86, ds.z) * smoothstep(0.55, 0.64, nB.g) * (1.0 - smoothstep(0.009, 0.013 + fp, length(dd))) * sFade(fp, 0.035);
    // worn to earth beside the paths and wherever people cut the corner
    float bare = smoothstep(0.6, 0.85, wear * 0.55 + nA.r * 0.45 + nB.r * 1.1 - 0.5);
    vec3 earth = vec3(0.19, 0.14, 0.09) * (0.7 + 0.6 * nA.g);
    col = mix(col, earth, bare);
    col = mix(col, vec3(0.75, 0.74, 0.68), dz * (1.0 - bare));
    sLeaves(p, 0.09 * smoothstep(0.45, 0.6, nC.g), fp, col, hgt);
    rough = 0.9;
    sGrass = 1.0 - bare;
    sBump = ((bl - 0.5) * 0.012 + (nA.r - 0.5) * 0.03) * mix(0.35, 1.0, fine) * (1.0 - 0.6 * bare);
  } else if (kind < 6.5) {
    // ---- gravel over packed earth: pale stones, trodden bare in the middle
    vec4 nD = texture2D(tNoise, p * 1.9);
    float k = sFade(fp, 0.05);
    float peb = smoothstep(0.05, 0.4, nD.b);
    col *= mix(1.0, 0.62 + 0.36 * peb + 0.24 * nD.r, k);
    col *= 0.86 + 0.28 * nA.g;
    col = mix(col, vec3(0.2, 0.15, 0.1), smoothstep(0.48, 0.7, nB.r) * 0.42);
    col *= 0.86 + 0.26 * nC.r;
    float damp = smoothstep(0.56, 0.66, nC.r * 0.5 + nB.g * 0.5);
    col *= 1.0 - 0.3 * damp;
    rough = mix(0.92, 0.62, damp);
    sLeaves(p, 0.14 * smoothstep(0.4, 0.6, nC.g), fp, col, hgt);
    sBump = hgt + peb * 0.008 * k + (nA.g - 0.5) * 0.004;
  } else if (kind < 7.5) {
    // ---- wood: grain along the board, boards of their own tone, silvered by weather
    vec2 g;
    if (axis < 0.5) g = vec2(p.y, an.y > 0.6 ? p.x : p.x);
    else {
      float yaw = vSurf.y * ${f(Math.PI / 255)};
      vec2 dir = vec2(cos(yaw), sin(yaw));
      g = an.y > 0.6 ? vec2(dot(vPW.xz, dir), dot(vPW.xz, vec2(-dir.y, dir.x))) : vec2(dot(vPW.xz, dir), vPW.y);
    }
    float bw = max(vSurf.z, 0.0) * 0.01;
    float board = bw > 0.005 ? floor(g.y / bw) : 0.0;
    vec4 id = sHash(vec2(board, 7.0));
    vec4 gr = texture2D(tNoise, vec2(g.x * 0.35 + id.x, g.y * 4.3 + id.y));
    float k = sFade(fp, 0.06);
    col *= 0.8 + 0.4 * mix(0.5, gr.g, k);
    col *= 1.0 - 0.3 * smoothstep(0.6, 0.75, gr.r) * k;
    col = mix(col, vec3(dot(col, vec3(0.3, 0.55, 0.15))) * 1.25, 0.35 * nB.r);
    float gap = 0.0;
    if (bw > 0.005) {
      col *= 0.82 + 0.36 * id.z;
      gap = sGrid(g.y, bw, 0.005, max(fwidth(g.y), 1e-4));
      col *= 1.0 - 0.7 * gap;
    }
    rough = 0.72 + 0.2 * nA.g;
    sBump = (gr.g - 0.5) * 0.002 * k - gap * 0.006;
  } else if (kind < 8.5) {
    // ---- metal: paint over iron (a sheen, dust, chips), or bare and brushed
    sMetal = vSurf.y / 255.0;
    rough = vSurf.z > 0.5 ? vSurf.z / 255.0 : 0.45;
    float dust = smoothstep(0.45, 0.75, nB.r) * (0.4 + 0.6 * an.y);
    rough = clamp(rough + 0.16 * (nA.r - 0.5) + 0.22 * dust, 0.08, 1.0);
    col = mix(col, vec3(0.17, 0.14, 0.11), 0.22 * dust * (1.0 - sMetal));
    float chip = smoothstep(0.7, 0.74, nA.r) * (1.0 - sMetal) * sFade(fp, 0.05);
    col = mix(col, vec3(0.11, 0.05, 0.028), chip * 0.7);
    rough = mix(rough, 0.9, chip);
    sBump = (nA.r - 0.5) * 0.0012;
  } else if (kind < 9.5) {
    // ---- flat roofs
    float ao = 1.0;
    float pond = smoothstep(0.55, 0.64, nC.r * 0.5 + nB.r * 0.5);
    if (axis < 0.5) {
      // bitumen felt: lapped sheets, seams of tar, ponding rings
      float seam = max(sGrid(p.x + 0.05 * nB.g, 1.0, 0.035, fw.x), sGrid(p.y + floor(p.x + 0.05 * nB.g) * 3.7, 8.0, 0.035, fw.y));
      vec4 id = sHash(vec2(floor(p.x + 0.05 * nB.g), 2.0));
      col *= 0.86 + 0.28 * id.x * sFade(fp, 0.8);
      col *= (0.82 + 0.36 * nA.g) * (1.0 - 0.42 * seam);
      rough = mix(0.9, 0.62, seam);
      hgt = (nA.g - 0.5) * 0.003 + seam * 0.002;
    } else if (axis < 1.5) {
      float k = sFade(fp, 0.05);
      vec4 nD = texture2D(tNoise, p * 1.7);
      col *= mix(1.0, 0.55 + 0.5 * smoothstep(0.03, 0.4, nD.b) + 0.3 * nD.r, k) * (0.84 + 0.32 * nA.g);
      hgt = smoothstep(0.03, 0.4, nD.b) * 0.009 * k;
      rough = 0.95;
    } else {
      float seam = max(sGrid(p.x, 2.1, 0.02, fw.x), sGrid(p.y, 9.0, 0.02, fw.y));
      col = mix(col, vec3(0.36, 0.345, 0.32), 0.55) * (0.88 + 0.18 * nB.g) * (1.0 - 0.3 * seam);
      rough = 0.62;
      hgt = seam * 0.003;
    }
    // where rain stood and dried: a dark film with a pale tide line; a little still there
    col *= 1.0 - 0.26 * pond;
    col *= 1.0 + 0.16 * smoothstep(0.5, 0.55, nC.r * 0.5 + nB.r * 0.5) * (1.0 - pond);
    float wet = smoothstep(0.63, 0.65, nC.r * 0.5 + nB.r * 0.5 + (nA.r - 0.5) * 0.02);
    col *= 1.0 - 0.45 * wet;
    rough = mix(mix(rough, 0.55, pond * 0.6), 0.06, wet);
    sBump = hgt * (1.0 - wet);
  } else if (kind < 10.5) {
    // ---- terracotta: fired tone, lime bloom, damp creeping up
    col *= 0.84 + 0.32 * nA.r;
    col = mix(col, vec3(0.42, 0.36, 0.3), smoothstep(0.56, 0.78, nB.r + (nA.g - 0.5) * 0.3) * 0.4);
    col *= 0.9 + 0.2 * nA.g;
    rough = 0.9 - 0.1 * nB.g;
    sBump = (nA.g - 0.5) * 0.0025;
  } else if (kind < 11.5) {
    // ---- dressed stone: courses and joints, stains, green where the river reaches
    float ch = vSurf.y * 0.01;
    float joint = 0.0;
    if (ch > 0.05) {
      float row = floor(p.y / ch);
      float x = p.x + mod(row, 2.0) * ch;
      vec4 id = sHash(vec2(floor(x / (2.0 * ch)), row));
      joint = max(sGrid(p.y, ch, 0.008, fw.y), sGrid(x, 2.0 * ch, 0.008, fw.x));
      col *= mix(1.0, 0.8 + 0.34 * id.x, sFade(fp, ch));
      col = mix(col, col * vec3(1.05, 0.97, 0.86), id.y * 0.6);
      col *= 1.0 - 0.55 * joint;
    }
    col *= (0.84 + 0.32 * nA.g) * (0.84 + 0.3 * nB.r);
    float run = texture2D(tNoise, vec2(p.x * 0.7, vPW.y * 0.05)).r; // rain streaks down the face
    if (an.y < 0.6) col *= 1.0 - 0.3 * smoothstep(0.5, 0.75, run);
    float tide = 1.0 - smoothstep(-0.52, -0.1 + 0.3 * (nB.r - 0.5), vPW.y);
    col = mix(col, vec3(0.035, 0.045, 0.022), tide * 0.8);
    rough = mix(0.8 - 0.12 * nB.g, 0.35, tide);
    sBump = (nA.g - 0.5) * 0.004 + (nA.r - 0.5) * 0.006 - joint * 0.008;
  } else if (kind < 12.5) {
    // ---- a stone flag, foot-polished; damp lies in patches
    float damp = smoothstep(0.55, 0.65, nC.r * 0.5 + nB.r * 0.5 + vSurf.z / 255.0);
    float wet = smoothstep(0.645, 0.665, nC.r * 0.5 + nB.r * 0.5 + (nA.r - 0.5) * 0.03);
    col *= (0.84 + 0.32 * nA.g) * (0.86 + 0.28 * nB.g);
    col *= 1.0 - 0.32 * damp - 0.25 * wet;
    rough = mix(mix(0.66 - 0.14 * nB.g, 0.3, damp), 0.06, wet);
    sLeaves(p, 0.05 * smoothstep(0.5, 0.6, nC.g), fp, col, hgt);
    sBump = (hgt + (nA.g - 0.5) * 0.0022 + (nA.r - 0.5) * 0.002) * (1.0 - wet);
  } else if (kind < 13.5) {
    // ---- a lamp's glass: opal, so it glows from its heart and falls off to the rim
    float nv = clamp(dot(normalize(vNW), normalize(cameraPosition - vPW)), 0.0, 1.0);
    sGlass = 0.3 + 1.35 * nv * nv;
    rough = 0.16;
  } else if (kind < 14.5) {
    // ---- canvas
    float k = sFade(fp, 0.02);
    col *= 0.88 + 0.24 * nB.r;
    col *= 1.0 - 0.12 * k * nA.a;
    rough = 0.95;
    sGlass = 1.0;
    sBump = (nB.r - 0.5) * 0.02 + (nA.a - 0.5) * 0.0008 * k;
  } else {
    // ---- a cast-iron lid: a ring, a grid of studs, rust and road dirt between them
    vec2 u = vSurf.yz / 127.5 - 1.0; // -1..1 across the lid
    float r = length(u);
    vec2 s = u * 6.5;
    vec2 q = abs(fract(s + 0.5 * vec2(mod(floor(s.y), 2.0), 0.0)) - 0.5);
    float w = max(max(fwidth(s.x), fwidth(s.y)), 1e-4);
    float k = 1.0 - smoothstep(0.25, 0.9, w);
    float stud = (1.0 - smoothstep(0.26 - w, 0.26 + w, max(q.x, q.y))) * (1.0 - smoothstep(0.76, 0.8, r));
    float ring = smoothstep(0.8, 0.83, r) * (1.0 - smoothstep(0.93, 0.96, r));
    float up = mix(0.4, max(stud, ring), k);
    vec3 iron = mix(vec3(0.035, 0.026, 0.02), vec3(0.12, 0.115, 0.11), up);
    iron = mix(iron, vec3(0.13, 0.062, 0.03), smoothstep(0.5, 0.7, nA.r) * 0.45 * (1.0 - up));
    // outside the frame: the mortar it is bedded in
    float bed = smoothstep(0.955, 0.985, r);
    col = mix(iron, vec3(0.13, 0.12, 0.11) * (0.7 + 0.6 * nA.g), bed);
    sMetal = 0.75 * up * (1.0 - bed);
    rough = mix(mix(0.85, 0.4, up), 0.9, bed);
    sBump = up * 0.006 * k * (1.0 - bed);
  }
}

// relief: tilt the normal by the height's screen-space slope (limited: no wild
// normals at a grazing view)
vec3 sPerturb(vec3 N, float hx, float hy) {
  vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
  vec3 r1 = cross(py, N), r2 = cross(N, px);
  float det = dot(px, r1);
  vec3 g = (hx * r1 + hy * r2) * sign(det) / max(abs(det), 1e-9);
  float l = length(g);
  return normalize(N - g * min(1.0, 0.55 / max(l, 1e-4)));
}
`;

// After the lights: shade at the foot of walls, and what a smooth street
// mirrors. The environment map is open sky; between buildings the mirrored ray
// usually meets a facade instead, with its lit windows at dusk.
const reflect = () => /* glsl */`
reflectedLight.indirectDiffuse *= sAO;
if (sCan > 0.0) {
  vec3 Vd = normalize(vPW - cameraPosition);
  vec3 Nw = normalize(mix(inverseTransformDirection(normal, viewMatrix), vec3(0.0, 1.0, 0.0), 0.6));
  vec3 R = reflect(Vd, Nw);
  R.y = abs(R.y);
  bool alongX = vSurf.y > 1.5;
  float lat = alongX ? sLat.y : sLat.x;
  float across = alongX ? R.z : R.x, down = alongX ? R.x : R.z;
  float t = (${f(HS)} - lat * sign(across)) / max(abs(across), 1e-3);
  float y = R.y * t;
  float spread = material.roughness * t * 0.5 + 0.6;
  float hit = (1.0 - smoothstep(15.0 - min(spread, 14.0), 15.0 + spread, y)) * (1.0 - smoothstep(60.0, 220.0, t));
  // a window of the facade it meets, blurred by the roughness of the ground
  vec2 w = vec2((alongX ? vPW.x : vPW.z) + down * t, y) / vec2(2.9, 3.3);
  vec4 wh = sHash(floor(w) + (across > 0.0 ? 17.0 : 3.0));
  vec2 wf = abs(fract(w) - 0.5);
  float blur = clamp(spread * 0.16, 0.06, 0.5);
  float pane = (1.0 - smoothstep(0.24 - blur, 0.24 + blur, wf.x)) * (1.0 - smoothstep(0.3 - blur, 0.3 + blur, wf.y));
  float lit = smoothstep(0.0, 0.06, 0.03 + 0.6 * uGlow - wh.x);
  vec3 seen = (uSky * 0.16 + uSkyTop * 0.1) + vec3(1.0, 0.62, 0.3) * (0.4 + 0.9 * wh.y) * pane * lit * uGlow * 1.5;
  float nv = clamp(dot(-Vd, Nw), 0.0, 1.0);
  float smoothK = 1.0 - material.roughness;
  float F = 0.04 + (max(smoothK, 0.04) - 0.04) * pow(1.0 - nv, 5.0);
  reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, seen * F * (0.3 + 0.7 * smoothK), hit * 0.92 * sCan);
}
`;

// The fountain's falling sheet (emit channel 3: axis x, z in g, b): not a solid
// but a veil of strands, torn wider as it falls, the gaps left open.
const SHEET = /* glsl */`
if (vEmit.a > 2.5) {
  float ang = atan(vPW.z - vEmit.b, vPW.x - vEmit.g) * 0.31831;
  float y = vPW.y;
  vec4 s1 = texture2D(tNoise, vec2(ang * 1.5, y * 0.10 + uTime * 0.16));
  vec4 s2 = texture2D(tNoise, vec2(ang * 2.0 + 0.3, y * 0.055 + uTime * 0.21));
  float strand = s1.r * 0.6 + s2.g * 0.5 + (s1.g - 0.5) * 0.3;
  float open_ = mix(0.44, 0.58, 1.0 - smoothstep(0.55, 1.95, y));
  if (strand < open_) discard;
  float body = smoothstep(open_, open_ + 0.22, strand);
  diffuseColor.rgb = mix(vec3(0.16, 0.2, 0.2), vec3(0.62, 0.66, 0.66), body);
  roughnessFactor = 0.25;
}
`;

/**
 * Adds the surfaces to the props material (call it last in onBeforeCompile: it
 * hooks shader chunks the foliage and walker code left in place).
 * Expects vPW, vNW (world position and normal), uSky, uSkyTop.
 * cut: the foliage program. Nothing in it has a surface kind: it gets the plain
 * handling (on bark) and the fountain's veil, and stays short.
 */
export function installSurface(sh, U, cut = false) {
  sh.uniforms.tNoise = { value: noiseTexture() };
  if (cut) {
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform sampler2D tNoise;\nconst float sGlass = 1.0;\nvoid main() {')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
if (ppFol < 0.5) {
  vec3 sAn = abs(vNW);
  vec4 n = texture2D(tNoise, (sAn.y > 0.6 ? vPW.xz : (sAn.x > sAn.z ? vPW.zy : vPW.xy)) * 0.31);
  diffuseColor.rgb *= 0.93 + 0.14 * n.r;
  roughnessFactor = clamp(roughnessFactor + (n.g - 0.5) * 0.16, 0.0, 1.0);
}
${SHEET}`);
    return;
  }
  sh.uniforms.uGlow = U.uGlow;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 aSurf; // what it is made of: see shaders/surface.js\nvarying vec4 vSurf;')
    .replace('#include <fog_vertex>', '#include <fog_vertex>\nvSurf = aSurf;');
  sh.fragmentShader = sh.fragmentShader
    .replace('void main() {', `${pars()}\nvoid main() {`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
ppSurface(diffuseColor.rgb, roughnessFactor);`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
metalnessFactor = max(metalnessFactor, sMetal);`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (vSurf.x > 0.5) {
  normal = sPerturb(normal, dFdx(sBump), dFdy(sBump));
#if NUM_DIR_LIGHTS > 0
  // blades of grass stand up: they face a low sun that only skims the ground
  if (sGrass > 0.0) normal = normalize(normal + directionalLights[0].direction * 0.75 * sGrass);
#endif
}`)
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${reflect()}`);
}
