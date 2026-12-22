// The facade material's surface: walls (brick, stucco, ashlar), windows with a
// real recess and a room behind them, curtain-wall towers, flat roofs, and the
// plaster and painted wood round the apartment's window.
//
// What a pixel is comes from the vertex data (see buildings.js):
//   aFacade = (u in bays, v in floors, bay width m, floor height m)
//   aWin    = (seed, winW, winH, style); style 0..3 are walls (its fraction carries
//             the wall material and the shopfront bit), 4 is a flat roof (aFacade =
//             metres from its middle, half sizes), 5 indoor plaster, 6 painted wood
//             (winW = how much the room's own light lifts it). A city of timber adds
//             7, tiled roofs, and 8, timber walls (timber.js, under PP_TIMBER).
//
// The block below only decides albedo, roughness, reflectance, relief, normal and
// how much sun reaches a recessed point. Light, shadow, sky reflections and haze
// stay three's, so walls and glass sit in the same light as everything else.
//
// Anti-aliasing: nothing uses step() on a pattern. Edges are box-filtered over the
// pixel's footprint (ppCov) and repeating detail fades to its own average.
// Randomness hashes whole numbers only: a hash of an interpolated value differs in
// its last bit from pixel to pixel, which used to speckle whole windows.
import { WIN_Y0 } from '../landmarks.js';
import { TIMBER_SURFACE } from './timber.js';

export const FACADE_VARYINGS = /* glsl */`
varying vec4 vFacade;
varying vec4 vWin;
varying vec3 vWPos;
varying vec3 vWNrm;
`;

export const FACADE_PARS = /* glsl */`
uniform float uTime;
uniform float uGlow;
uniform float uRun;
uniform sampler2D uNoise;
${FACADE_VARYINGS}
float fWin = 0.0;             // how much of the pixel is window (recess included)
vec3 fEmit = vec3(0.0);
float fRough = 0.9;
float fF0 = 0.04;             // reflectance at normal incidence
float fF90 = 0.45;            // rough masonry shadows itself at grazing angles
vec3 fSpecTint = vec3(1.0);
float fGlass = 0.0;           // glass: reflects the sky, or the houses across the street
vec3 fMirror = vec3(0.0);     // lamps in the houses mirrored below the skyline
float fSky = 1.0;             // share of the reflection that is open sky
float fH = 0.0;               // relief, metres
float fSun = 1.0;             // sun reaching the point (recesses)
float fAO = 1.0;
vec3 fN = vec3(0.0, 1.0, 0.0); // world normal before the relief

// share of the pixel (width w, centred on x) covered by the band [a, b]
float ppCov(float a, float b, float x, float w) {
  return clamp((min(b, x + 0.5 * w) - max(a, x - 0.5 * w)) / w, 0.0, 1.0);
}
float ppBox(vec2 a, vec2 b, vec2 p, vec2 w) { return ppCov(a.x, b.x, p.x, w.x) * ppCov(a.y, b.y, p.y, w.y); }
// lamp light by temperature, 0 = 2700 K, 1 = 4000 K (as a camera set for dusk sees it)
vec3 ppLamp(float t) { return mix(vec3(1.0, 0.56, 0.25), vec3(1.0, 0.76, 0.52), t); }
`;

export const FACADE_SURFACE = /* glsl */`
{
  vec2 uv = vFacade.xy;
  float bay = vFacade.z, fh = vFacade.w;
  float seed = floor(vWin.x + 0.5), winW = vWin.y, winH = vWin.z, style = vWin.w;
  vec3 N = normalize(vWNrm);
  fN = N;
  vec3 wall = diffuseColor.rgb;
  vec3 col = wall;
  vec3 V = normalize(cameraPosition - vWPos);
  float vz = clamp(dot(V, N), 0.06, 1.0); // two unit vectors can dot to 1.0000001
  // the face's own axes: T runs along u, up is up. A flat face has no such tangent
  // (cross(N, up) is zero there; normalizing it was NaN, which bloom spreads)
  vec3 Tc = cross(N, vec3(0.0, 1.0, 0.0));
  vec3 T = dot(Tc, Tc) > 1e-6 ? normalize(Tc) : vec3(1.0, 0.0, 0.0);
  bool flatFace = abs(N.y) > 0.7;
  bool roof = style > 3.6 && style < 4.5;
  bool indoor = style > 4.5 && style < 6.5;

  // metres on the surface, and the pixel's size there
  vec2 wm = flatFace ? (roof ? uv : vWPos.xz) : vec2(roof || indoor ? dot(vWPos, T) : uv.x * bay, vWPos.y);
  vec2 wmW = max(fwidth(wm), vec2(1e-4));
  float px = max(wmW.x, wmW.y);
  // the shared noise, at four scales. The mip is ours (the footprint is known), so a tap
  // can sit in a branch and never costs the several probes of anisotropic filtering
  float lod = 8.0 + 0.5 * log2(wmW.x * wmW.y);
  vec2 off = vec2(fract(seed * 0.1237), fract(seed * 0.3719));
  vec4 nBig = textureLod(uNoise, wm * vec2(0.031, 0.037) + off, lod - 4.9);          // whole patches of wall
  vec4 nRun = textureLod(uNoise, (flatFace ? wm * 0.11 : wm * vec2(0.31, 0.021)) + off.yx, lod - 3.4); // rain streaks
  vec4 nMid = textureLod(uNoise, wm * 0.27 + off, lod - 1.9);                         // trowel marks, cracks, waves in glass
  vec4 nFine = vec4(0.46, 0.5, 0.41, 0.5);                               // grit: its own average from afar
  if (lod < 5.0) nFine = textureLod(uNoise, (indoor ? wm * vec2(5.0, style > 5.5 ? 0.4 : 5.0) : wm * 2.3) + off.yx, lod + (style > 5.5 ? 0.5 : 1.2));
  float grit = nFine.g - 0.5;

  // the sun in the face's axes (x along T, y up, z out of the wall)
  vec3 S = vec3(0.0, 0.0, -1.0);
#if NUM_DIR_LIGHTS > 0
  {
    vec3 sd = directionalLights[0].direction;
    S = vec3(dot(sd, (viewMatrix * vec4(T, 0.0)).xyz), dot(sd, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), dot(sd, (viewMatrix * vec4(N, 0.0)).xyz));
  }
#endif

#ifdef PP_TIMBER
${TIMBER_SURFACE}
#endif
  if (roof) {
    // ------------------------------------------------------------ a flat roof
    float hb = ppHash(vec2(seed * 1.7, 5.1));
    vec2 hs = vec2(bay, fh);                       // half sizes
    vec2 ed = hs - abs(uv);
    float edge = min(ed.x, ed.y);                  // metres to the parapet
    float k = 1.0 - smoothstep(0.03, 0.14, px);
    float gravel = step(0.62, hb) * (1.0 - step(0.8, hb));
    // rolled felt or membrane: strips with lapped, tarred seams across the short side
    vec2 q = hs.x > hs.y ? uv : uv.yx;
    vec2 qw = hs.x > hs.y ? wmW : wmW.yx;
    float rollW = hb < 0.4 ? 1.0 : 1.9;
    float qx = q.x / rollW;
    float strip = floor(qx);
    float end = q.y / 9.0 + ppHash(vec2(strip, seed));
    float hStrip = ppHash(vec2(strip, floor(end)) + seed * 0.31);
    float lap = (1.0 - smoothstep(0.012, 0.03 + qw.x, (0.5 - abs(fract(qx) - 0.5)) * rollW)) * min(1.0, 0.05 / qw.x) * (0.45 + 0.8 * nMid.r);
    float butt = 1.0 - smoothstep(0.02, 0.05 + qw.y, (0.5 - abs(fract(end) - 0.5)) * 9.0);
    float seam = max(lap, butt * 0.45) * (1.0 - gravel);
    col = wall * (0.94 + 0.12 * mix(0.5, hStrip, 1.0 - gravel));
    col *= 1.0 - 0.4 * seam * (1.0 - smoothstep(0.1, 0.5, px));
    // weather: big faded areas, and patches of newer felt with a tar rim
    col *= (0.55 + 0.9 * nBig.r) * (0.8 + 0.4 * nRun.r) * (0.9 + 0.2 * nMid.g);
    vec2 pc = floor(uv / 3.7), pf = (fract(uv / 3.7) - 0.5) * 3.7;
    float hp = ppHash(pc + seed * 0.7);
    if (hp > 0.88) {
      vec2 ph = vec2(0.5 + fract(hp * 31.0) * 0.8, 0.4 + fract(hp * 57.0) * 0.7);
      vec2 pd = abs(pf) - ph + (nMid.r - 0.5) * 0.5;
      float dd = max(pd.x, pd.y);
      float inP = 1.0 - smoothstep(-px, px, dd);
      col = mix(col, mix(vec3(0.045, 0.043, 0.045), wall * 0.7, fract(hp * 91.0)), inP * 0.45);
      col *= 1.0 - 0.28 * (1.0 - smoothstep(0.03, 0.09 + px, abs(dd)));
      fH += 0.004 * inP;
    }
    // dirt washed against the parapet; ponds that dried and left a rim of silt, one or two still wet
    float dirt = 1.0 - smoothstep(0.0, 1.5, edge + (nMid.r - 0.5) * 1.1);
    col = mix(col, col * vec3(0.5, 0.47, 0.42), dirt * 0.75);
    float pond = nBig.r * 0.62 + nRun.r * 0.38;
    float pool = smoothstep(0.575, 0.6, pond);
    float rim = pool * (1.0 - smoothstep(0.6, 0.65, pond));
    col *= 1.0 - 0.32 * pool;
    col = mix(col, vec3(0.3, 0.275, 0.24), rim * 0.4);
    float wet = smoothstep(0.63, 0.65, pond) * step(0.35, fract(hb * 7.0));
    // stones, grit
    float stones = smoothstep(0.02, 0.4, nFine.b);
    col *= mix(1.0, mix(0.72, 0.6 + 0.62 * stones, k), gravel);
    col *= 1.0 + grit * 0.5 * k;
    fH += k * (grit * 0.006 + gravel * stones * 0.012 + seam * 0.006) * (1.0 - wet);
    fRough = mix(0.94 - 0.1 * step(hb, 0.4), 0.07, wet);
    fF90 = mix(0.35, 1.0, wet);
    col = mix(col, col * 0.45, wet);
    fAO = mix(0.5, 1.0, smoothstep(0.0, 1.1, edge));
  } else if (indoor) {
    // ------------------------------------------ the apartment: plaster, painted wood
    if (style > 5.5) {
      // oil paint on old wood: brush marks along the grain, rubbed edges, a soft sheen
      col *= 0.97 + 0.07 * nMid.r + grit * 0.025;
      col = mix(col, col * vec3(0.8, 0.74, 0.66), smoothstep(0.6, 0.85, nRun.r) * 0.3);
      fH = grit * 0.00022 + (nMid.r - 0.5) * 0.0016;
      fRough = 0.42 + 0.25 * nMid.g;
      fF90 = 0.8;
    } else {
      col *= 0.93 + 0.14 * nBig.r;
      col *= 0.975 + 0.05 * nMid.r + grit * 0.035;
      fH = (nMid.r - 0.5) * 0.012 + (nMid.g - 0.5) * 0.004 + grit * 0.0012;
      fRough = 0.88;
    }
    fEmit = col * vec3(1.0, 0.86, 0.68) * winW;
  } else {
    // ------------------------------------------------------------------ walls
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    float hb = ppHash(vec2(seed * 0.13, 3.3)), hb2 = ppHash(vec2(seed * 0.29, 9.7)), hb3 = ppHash(vec2(seed * 0.41, 17.9)); // per building
    float h1 = ppHash(cell + seed * 0.173);
    float h2 = ppHash(cell.yx * 1.31 + seed * 0.291 + 7.1);
    float h3 = ppHash(cell * 0.71 + seed * 0.517 + 13.7);
    // style carries extra bits in its fraction: 0.1 * material + 0.05 * shopfront
    float kBits = floor((style - floor(style)) * 20.0 + 0.5);
    float matId = floor(kBits * 0.5 + 0.01);           // 0 stucco, 1 brick, 2 stone, 3 smooth render / glass
    bool shopBit = mod(kBits, 2.0) > 0.5;
    bool shop = (style > 2.5 || shopBit) && cell.y < 1.0;
    bool glass = style > 1.5 && style < 2.5;
    bool brick = matId > 0.5 && matId < 1.5, stone = matId > 1.5 && matId < 2.5;
    bool shutter = (style > 0.5 && style < 1.5) || (style < 0.5 && matId < 0.5 && hb > 0.62);
    vec2 cs = vec2(bay, fh);
    vec2 p = f * cs;                                   // metres in this bay and floor
    vec2 m = max(fwidth(uv) * cs, vec2(1e-4));

    float wx0 = 0.5 - winW * 0.5, wx1 = 0.5 + winW * 0.5;
    float wy0 = ${WIN_Y0.toFixed(3)}, wy1 = ${WIN_Y0.toFixed(3)} + winH;
    if (shop) { wx0 = 0.07; wx1 = 0.93; wy0 = 0.06; wy1 = 0.80; }
    vec2 w0 = vec2(wx0, wy0) * cs, w1 = vec2(wx1, wy1) * cs;
    vec2 W = w1 - w0;
    bool open = cell.y >= 0.0 && !flatFace;            // below the base: plinth, no windows
    bool punched = open && !shop && !glass;

    // the view ray into the wall: metres sideways per metre of depth
    vec2 sl = -vec2(dot(V, T), V.y) / vz;
    // a lit window: neighbouring bays often belong to one flat
    float hr = ppHash(vec2(floor(cell.x * 0.5), cell.y) * 1.7 + seed * 0.11 + floor(uRun));
    hr = fract(hr + 0.31 * step(0.55, h2) + 0.17 * step(0.3, h1));

    if (glass && open) {
      // ---------------------------------------------------------- curtain wall
      // glass from slab to slab: vision panes, and shadow-box spandrels of nearly the same glass
      float mw = mix(0.05, 0.13, hb2);
      float mull = 1.0 - ppCov(mw * 0.5, bay - mw * 0.5, p.x, m.x);
      float trw = mix(0.09, 0.05, hb2);
      float trans = ppCov(w0.y - trw, w0.y, p.y, m.y) + ppCov(w1.y, w1.y + trw, p.y, m.y);
      float metal = clamp(max(mull, trans), 0.0, 1.0);
      float vision = ppCov(w0.y, w1.y, p.y, m.y) * (1.0 - metal);
      // neutral tints: clear grey, blue-grey, green-grey, bronze
      vec3 tint = hb < 0.35 ? vec3(0.8, 0.88, 0.95) : hb < 0.6 ? vec3(0.9, 0.93, 0.94) : hb < 0.8 ? vec3(0.82, 0.92, 0.88) : vec3(1.0, 0.86, 0.72);
      vec3 frameC = hb3 < 0.5 ? vec3(0.11, 0.115, 0.125) : hb3 < 0.8 ? vec3(0.36, 0.37, 0.385) : vec3(0.17, 0.125, 0.09);
      vec3 span = mix(vec3(0.085, 0.095, 0.11), wall * 0.3, 0.35) * tint * (0.85 + 0.3 * h1);

      // the office behind: one deep floor, open across the bays
      float X = p.x + cell.x * bay;
      vec3 rd = vec3(sl, 1.0);                         // per metre of depth
      float yF = 0.12, yC = fh - 0.42;                 // carpet and ceiling, in this floor
      float deep = 7.0 + 4.0 * ppHash(vec2(cell.y, seed));
      float zy = rd.y > 1e-3 ? (yC - p.y) / rd.y : rd.y < -1e-3 ? (yF - p.y) / rd.y : 1e3;
      float z = clamp(min(zy, deep), 0.0, deep);
      vec2 hx = vec2(X, p.y) + rd.xy * z;
      float zone = floor(cell.x / (3.0 + floor(4.0 * ppHash(vec2(cell.y * 1.3, seed + 2.0)))));
      float hz = ppHash(vec2(zone, cell.y) * 1.9 + seed * 0.21 + floor(uRun));
      float hf = ppHash(vec2(cell.y * 3.1, seed * 0.37 + floor(uRun)));
      // whole floors still at work, half floors, dark floors
      float chance = clamp((0.03 + 0.6 * uGlow) * (hf < 0.25 ? 1.9 : hf < 0.7 ? 0.95 : 0.25), 0.0, 0.96);
      float lit = smoothstep(hz - 0.03, hz + 0.03, chance);
      vec3 room;
      float soft = 0.06 + px * (1.0 + z * 0.35);       // things further in are blurred by the pixel
      if (zy < deep && rd.y > 0.0) {
        // ceiling tiles with rows of long lights
        float a = abs(fract(z / 2.6) - 0.5) * 2.6, b = abs(fract(hx.x / 3.4) - 0.5) * 3.4;
        float on = (1.0 - smoothstep(0.12, 0.2 + soft, a)) * (1.0 - smoothstep(1.2, 1.4 + soft, b));
        room = vec3(0.3) + vec3(2.3) * on / (1.0 + soft * 1.2);
      } else if (zy < deep) {
        room = vec3(0.13, 0.12, 0.115);
      } else {
        float d = ppHash(vec2(floor(hx.x / 2.3), cell.y + seed * 0.3));
        room = mix(vec3(0.42, 0.4, 0.37), vec3(0.2, 0.19, 0.19), d) * (0.7 + 0.3 * clamp(hx.y / fh, 0.0, 1.0));
      }
      // desks, screens, plants and people in front of all that
      vec2 dk = vec2(X, p.y) + rd.xy * min(z, 1.7);
      float dh = ppHash(vec2(floor(dk.x / 0.83), cell.y * 1.7 + seed));
      float desk = 1.0 - smoothstep(-soft, soft, dk.y - (yF + 0.72 + (dh > 0.4 ? 0.42 * dh : 0.0)));
      room *= mix(1.0, 0.22, desk * step(1.7, deep));
      float shade = step(0.62, ppHash(vec2(zone, cell.y * 0.7 + seed)));
      float drop = w1.y - W.y * (0.15 + 0.55 * floor(h1 * 3.0) / 3.0);
      float blind = shade * smoothstep(-m.y, m.y, p.y + sl.y * 0.1 - drop);
      room = mix(room, vec3(0.34), blind);
      vec3 lampC = mix(vec3(1.0, 0.78, 0.54), vec3(1.0, 0.9, 0.77), hz);
      vec3 em = room * lampC * tint * lit * mix(0.55, 1.05, uGlow) * vision;

      col = mix(span, mix(vec3(0.03) + 0.05 * room, vec3(0.3) * tint, blind * 0.7), vision);
      col = mix(col, frameC, metal);
      fGlass = 1.0 - metal;
      // coated glass: a firm, tinted reflection, each unit set a hair out of true
      fF0 = mix(0.05, mix(0.13, 0.24, hb3), fGlass);
      fSpecTint = mix(vec3(1.0), tint, 0.8);
      fF90 = 1.0;
      fRough = mix(0.42, vision > 0.5 ? 0.05 : 0.09, fGlass);
      vec2 tilt = (vec2(h1, h2) - 0.5) * vec2(0.022, 0.018) + (vec2(nMid.r, nBig.r) - 0.5) * 0.016;
      fN = normalize(N + fGlass * (T * tilt.x + vec3(0.0, 1.0, 0.0) * tilt.y));
      fH = metal * 0.03 * (1.0 - smoothstep(0.03, 0.12, px));
      fAO = 1.0 - 0.35 * (1.0 - metal) * (1.0 - smoothstep(0.0, 0.12 + px, min(p.x, bay - p.x))) * (1.0 - smoothstep(0.05, 0.3, px));
      col *= 0.93 + 0.14 * nRun.r;
      fEmit = em;
    } else {
      // ------------------------------------------------------- masonry, render
      float big = nBig.r, run = nRun.r;
      vec3 clean = wall;
      if (brick) {
        // running bond with a header course every sixth row: 20 x 6.5 cm bricks, 1 cm joints
        const float CH = 0.076, CL = 0.215;
        float k = 1.0 - smoothstep(0.02, 0.046, px);
        float row = floor(wm.y / CH);
        float header = step(4.5, mod(row, 6.0));
        float len = mix(CL, CL * 0.5, header);
        float bx = wm.x / len + 0.5 * mod(row, 2.0);
        float bid = ppHash(vec2(floor(bx), row) + seed * 0.37);
        vec2 d = vec2(0.5 - abs(fract(bx) - 0.5), 0.5 - abs(fract(wm.y / CH) - 0.5)) * vec2(len, CH) - 0.005;
        float joint = 1.0 - smoothstep(-0.001 - px * 0.5, 0.0025 + px * 0.5, min(d.x, d.y));
        // clay varies: most bricks close to the batch, a few burnt dark, a few pale
        vec3 bc = wall * (0.72 + 0.52 * bid);
        bc = mix(bc, wall * vec3(0.5, 0.46, 0.5), step(0.9, bid) * 0.8);
        bc = mix(bc, wall * vec3(1.18, 1.06, 0.92), step(bid, 0.12));
        bc *= 1.0 + grit * 0.45;
        vec3 mortar = mix(vec3(0.34, 0.31, 0.27), vec3(0.17, 0.155, 0.145), step(0.55, hb2)) * (0.85 + 0.3 * nFine.r);
        // far away: the same bricks and mortar, averaged
        vec3 avg = mix(wall * 0.95, mix(vec3(0.34, 0.31, 0.27), vec3(0.17, 0.155, 0.145), step(0.55, hb2)), 0.15);
        clean = mix(avg, mix(bc, mortar, joint * min(1.0, 0.012 / px)), k);
        // batches: the tone drifts from one lift of the scaffold to the next
        clean *= 0.8 + 0.4 * nMid.r;
        fH = k * (-0.006 * joint + grit * 0.0022 + (bid - 0.5) * 0.0025 * (1.0 - joint));
        // salts bleeding out in a few damp areas
        float eff = smoothstep(0.56, 0.72, nMid.r) * smoothstep(0.52, 0.66, big);
        clean = mix(clean, vec3(0.5, 0.47, 0.43), eff * 0.22);
        fRough = 0.9;
      } else if (stone) {
        // ashlar: long blocks, tight joints; rusticated on the ground floor
        bool rust = cell.y < 1.0;
        float ch = rust ? 0.56 : 0.44, cl = rust ? 1.25 : 0.95;
        float k = 1.0 - smoothstep(0.05, 0.2, px);
        float row = floor(wm.y / ch);
        float bx = wm.x / cl + 0.5 * mod(row, 2.0);
        float bid = ppHash(vec2(floor(bx), row) + seed * 0.53);
        vec2 d = vec2(0.5 - abs(fract(bx) - 0.5), 0.5 - abs(fract(wm.y / ch) - 0.5)) * vec2(cl, ch);
        float jw = rust ? 0.028 : 0.006;
        float e = min(d.x, d.y);
        float joint = (1.0 - smoothstep(jw - px * 0.5, jw + px * 0.5 + 0.003, e)) * min(1.0, 2.0 * jw / px);
        clean = wall * mix(1.0, 0.87 + 0.26 * bid, 0.4 + 0.6 * k);
        clean *= 0.94 + 0.12 * nMid.r + grit * 0.22;
        clean *= 1.0 - 0.55 * joint;
        fH = k * (-(rust ? 0.022 : 0.005) * (1.0 - smoothstep(jw, jw * 2.6, e)) + grit * 0.0022 + (nMid.r - 0.5) * 0.004);
        fRough = 0.82;
      } else {
        // painted render: trowelled by hand, patched, hairline cracks where it moved
        float k = 1.0 - smoothstep(0.01, 0.06, px);
        clean *= 0.86 + 0.28 * nMid.r + grit * 0.16 * k;
        float patchy = smoothstep(0.55, 0.6, nBig.g * 0.4 + big * 0.6);
        clean = mix(clean, clean * vec3(1.07, 1.05, 1.03), patchy * 0.7);
        float crack = (1.0 - smoothstep(0.012, 0.03 + px * 0.8, nMid.b)) * smoothstep(0.5, 0.62, big) * k;
        clean *= 1.0 - 0.2 * crack;
        fH = k * ((nMid.r - 0.5) * 0.016 + (nMid.g - 0.5) * 0.004 + grit * 0.0016 - crack * 0.0015);
        fRough = 0.86;
      }
      // ---- the years: broad fading, soot run down by rain, splash at the foot
      clean *= 0.72 + 0.56 * big;
      float floorTone = ppHash(vec2(cell.y, seed * 0.7));
      clean *= 0.97 + 0.06 * floorTone;
      float streak = smoothstep(0.42, 0.7, run) * (0.5 + 0.8 * nRun.g);
      clean *= mix(vec3(1.0), vec3(0.66, 0.65, 0.645), clamp(streak, 0.0, 1.0) * 0.7);
      clean = mix(clean, clean * vec3(1.1, 1.08, 1.05), smoothstep(10.0, 40.0, vWPos.y)); // sun-bleached up high
      float damp = 1.0 - smoothstep(0.1, 1.9, vWPos.y + (nMid.r - 0.5) * 1.6);
      clean *= mix(vec3(1.0), vec3(0.6, 0.585, 0.54), damp);
      col = clean;

      if (punched) {
        // ---- trim round a punched window: lintel, sill, and a surround on render and stone
        vec3 trim = mix(vec3(0.54, 0.5, 0.44), wall * 1.12, brick ? 0.3 : 0.55) * (0.9 + 0.2 * nMid.r) * (0.88 + 0.24 * big);
        float detail = 1.0 - smoothstep(0.03, 0.16, px);
        float sill = ppBox(vec2(w0.x - 0.09, w0.y - 0.11), vec2(w1.x + 0.09, w0.y), p, m);
        // rain drips off the sill's ends and washes soot down the wall below
        float below = w0.y - 0.11 - p.y;
        float inX = ppCov(w0.x - 0.12, w1.x + 0.12, p.x, m.x + 0.1);
        float ends = max(0.0, 1.0 - 4.5 * min(abs(p.x - w0.x), abs(p.x - w1.x)));
        float drip = step(0.0, below) * exp(-max(below, 0.0) * 2.2) * inX * (0.5 * run + 1.0 * ends * nRun.g + 0.1);
        col *= 1.0 - 0.55 * drip;
        float under = step(0.0, below) * (1.0 - smoothstep(0.0, 0.1 + m.y, below)) * inX;
        fAO *= 1.0 - 0.45 * under * (1.0 - smoothstep(0.1, 0.4, m.y));
        float lintel = 0.0, archB = 0.0;
        if (brick && hb3 < 0.5) {
          // a flat arch of bricks on end
          archB = ppBox(vec2(w0.x - 0.1, w1.y), vec2(w1.x + 0.1, w1.y + 0.23), p, m);
          float ax = (p.x - bay * 0.5) / (1.0 + 0.35 * (p.y - w1.y)) / 0.076;
          float av = 0.5 - abs(fract(ax) - 0.5);
          float ak = 1.0 - smoothstep(0.012, 0.04, px);
          vec3 ac = wall * (0.72 + 0.35 * mix(0.5, ppHash(vec2(floor(ax), cell.x + seed)), ak));
          ac = mix(ac, vec3(0.26, 0.24, 0.21), (1.0 - smoothstep(0.05, 0.1, av)) * ak);
          col = mix(col, ac, archB);
          fH = mix(fH, 0.0, archB);
        } else {
          float lh = brick ? 0.2 : 0.16;
          lintel = ppBox(vec2(w0.x - 0.11, w1.y), vec2(w1.x + 0.11, w1.y + lh), p, m);
          if (stone) lintel = max(lintel, ppBox(vec2(bay * 0.5 - 0.1, w1.y), vec2(bay * 0.5 + 0.1, w1.y + lh + 0.07), p, m));
          // a dark line where the lintel throws the rain clear
          float cap = ppCov(w1.y + lh - 0.045, w1.y + lh - 0.03, p.y, m.y) * lintel;
          trim *= 1.0 - 0.3 * cap;
        }
        float surround = 0.0;
        if (!brick) surround = ppBox(w0 - vec2(0.09, 0.0), w1 + vec2(0.09, 0.05), p, m);
        float tm = clamp(max(max(sill, lintel), surround), 0.0, 1.0);
        col = mix(col, trim * (1.0 - 0.25 * streak), tm);
        fH = mix(fH, 0.014 + sill * 0.02 + lintel * 0.008 + grit * 0.002, tm) * mix(1.0, detail, tm);
      }

      // ---- shutters beside the window, some closed over it
      float closed = 0.0;
      if (shutter && punched) {
        float sw = W.x * 0.5 + 0.02;
        float inY = ppCov(w0.y, w1.y, p.y, m.y);
        closed = step(h3, 0.16);
        float sh = inY * (ppCov(w0.x - sw, w0.x - 0.02, p.x, m.x) + ppCov(w1.x + 0.02, w1.x + sw, p.x, m.x)) * (1.0 - closed);
        sh = max(sh, closed * inY * ppCov(w0.x, w1.x, p.x, m.x));
        vec3 shCol = hb2 < 0.35 ? vec3(0.09, 0.15, 0.115) : hb2 < 0.6 ? vec3(0.13, 0.18, 0.21) : hb2 < 0.8 ? vec3(0.2, 0.125, 0.08) : vec3(0.4, 0.39, 0.34);
        shCol *= (0.78 + 0.44 * nRun.g) * (0.85 + 0.3 * h2);
        // a frame round tilted slats, with a mid rail
        float lx = p.x < w0.x - 0.01 ? p.x - (w0.x - sw) : p.x > w1.x + 0.01 ? p.x - w1.x - 0.02 : mod(p.x - w0.x, W.x * 0.5);
        float lw = p.x > w0.x - 0.01 && p.x < w1.x + 0.01 ? W.x * 0.5 : sw - 0.02;
        float ly = p.y - w0.y;
        float rim = max(1.0 - ppCov(0.05, lw - 0.05, lx, m.x), 1.0 - ppCov(0.07, W.y - 0.07, ly, m.y));
        rim = max(rim, ppCov(W.y * 0.48, W.y * 0.48 + 0.07, ly, m.y));
        float sk = 1.0 - smoothstep(0.012, 0.03, m.y);
        float slat = fract(ly / 0.05);
        shCol *= mix(mix(0.72, 0.5 + 0.5 * slat, sk), 1.0, rim);
        col = mix(col, shCol, sh);
        fH = mix(fH, (0.02 + (1.0 - rim) * sk * (slat - 1.0) * 0.012) * (1.0 - smoothstep(0.03, 0.12, px)), sh);
        fRough = mix(fRough, 0.6, sh);
        // it stands off the wall: a line of shade round it
        float halo = ppBox(vec2(w0.x - sw, w0.y) - 0.05, vec2(w1.x + sw, w1.y) + 0.05, p, m) * (1.0 - closed);
        fAO *= 1.0 - 0.3 * halo * (1.0 - sh) * (1.0 - ppBox(w0, w1, p, m));
      }

      float win = open ? ppBox(w0, w1, p, m) * (1.0 - closed) : 0.0;
      if (win > 0.0) {
        // ---------------------------------------------------------- the window
        float D = shop ? 0.2 : stone ? 0.3 : brick ? 0.2 : 0.24;   // depth of the reveal
        vec2 g = p + sl * D;                                      // where the ray meets the sash
        float inG = ppBox(w0, w1, g, m);
        // ---- the reveal: jamb, sill or soffit, whichever the ray meets first
        vec2 far = vec2(sl.x > 0.0 ? w1.x : w0.x, sl.y > 0.0 ? w1.y : w0.y);
        vec2 tt = (far - p) / (vec2(sl.x > 0.0 ? 1.0 : -1.0, sl.y > 0.0 ? 1.0 : -1.0) * max(abs(sl), vec2(1e-3)));
        float dh = clamp(min(tt.x, tt.y), 0.0, D);
        bool side = tt.x < tt.y;
        vec3 revN = side ? T * (sl.x > 0.0 ? -1.0 : 1.0) : vec3(0.0, sl.y > 0.0 ? -1.0 : 1.0, 0.0);
        vec3 revC = side || sl.y > 0.0 ? (brick ? wall * 0.85 : mix(vec3(0.58, 0.55, 0.49), wall, 0.5)) : vec3(0.42, 0.39, 0.35);
        revC *= 0.8 + 0.3 * nMid.r;
        float revAO = mix(0.85, 0.42, dh / D);
        // the sun into the recess: walk back to the wall's face and see if it is open there
        float sunK = S.z > 0.02 ? 1.0 : 0.0;
        vec2 so = S.xy / max(S.z, 0.05);
        vec2 rs = p + sl * dh + so * dh, gs = g + so * D;
        vec2 sf = m + 0.03;
        float revSun = sunK * ppBox(w0 - 0.02, w1 + 0.02, rs, sf);
        float paneSun = sunK * ppBox(w0, w1, gs, sf);

        // ---- frame and sashes
        vec2 r = g - w0;
        float fr = shop ? 0.07 : 0.055;
        float bars = 1.0 - ppCov(fr, W.x - fr, r.x, m.x) * ppCov(fr, W.y - fr, r.y, m.y);
        float sashY = W.y, rail = 0.0, openGap = 0.0, sashId = 0.0;
        bool hung = !shop && (brick || hb2 < 0.45);
        if (shop) {
          // a panelled stall riser, big panes, a row of toplights
          float rise = 0.42;
          rail = ppCov(0.0, rise, r.y, m.y);
          bars = max(bars, rail);
          bars = max(bars, ppCov(W.y * 0.78, W.y * 0.78 + 0.07, r.y, m.y));
          bars = max(bars, ppCov(W.x * 0.5 - 0.025, W.x * 0.5 + 0.025, r.x, m.x));
          sashId = step(W.x * 0.5, r.x) + 2.0 * step(W.y * 0.78, r.y);
        } else if (hung) {
          // double-hung sashes: a meeting rail; now and then the lower one is pushed up
          sashY = W.y * 0.5;
          float up = h2 > 0.86 ? (0.2 + 0.5 * fract(h2 * 37.0)) * W.y * 0.45 : 0.0;
          bars = max(bars, ppCov(sashY - 0.025, sashY + 0.025, r.y, m.y));
          if (up > 0.0) {
            bars = max(bars, ppCov(up, up + 0.055, r.y, m.y));
            openGap = ppBox(vec2(fr, 0.02), vec2(W.x - fr, up), r, m);
            bars *= 1.0 - openGap;
          }
          if (hb > 0.4) bars = max(bars, ppCov(W.x * 0.5 - 0.013, W.x * 0.5 + 0.013, r.x, m.x) * (1.0 - openGap)); // two over two
          sashId = step(sashY, r.y);
        } else {
          // casements under a toplight
          float ty = W.y * 0.7;
          bars = max(bars, ppCov(W.x * 0.5 - 0.045, W.x * 0.5 + 0.045, r.x, m.x));
          bars = max(bars, ppCov(ty - 0.03, ty + 0.03, r.y, m.y));
          if (hb2 > 0.75) bars = max(bars, ppCov(ty * 0.5 - 0.013, ty * 0.5 + 0.013, r.y, m.y));
          sashId = step(W.x * 0.5, r.x) + 2.0 * step(ty, r.y);
        }
        vec3 frameC = hb3 < 0.42 ? vec3(0.62, 0.59, 0.53) : hb3 < 0.6 ? vec3(0.045, 0.05, 0.05) : hb3 < 0.75 ? vec3(0.09, 0.14, 0.11) : hb3 < 0.88 ? vec3(0.1, 0.07, 0.055) : vec3(0.42, 0.4, 0.35);
        if (shop) frameC = hb < 0.3 ? vec3(0.05, 0.09, 0.075) : hb < 0.55 ? vec3(0.04, 0.042, 0.048) : hb < 0.75 ? vec3(0.2, 0.06, 0.05) : vec3(0.06, 0.08, 0.13);
        frameC *= 0.85 + 0.3 * nRun.g;
        if (shop && rail > 0.0) {
          // raised panels on the riser
          float pw = W.x / 3.0, pxx = mod(r.x, pw);
          float pan = ppBox(vec2(0.09, 0.1), vec2(pw - 0.09, 0.34), vec2(pxx, r.y), m) - ppBox(vec2(0.11, 0.12), vec2(pw - 0.11, 0.32), vec2(pxx, r.y), m);
          frameC *= 1.0 - 0.45 * clamp(pan, 0.0, 1.0);
        }
        // shade cast on the glass along the frame, and the corners' own dimness
        vec2 er = min(r, W - r);
        float paneAO = mix(0.5, 1.0, smoothstep(0.0, 0.45, min(er.x, min(er.y + 0.1, W.y - r.y))));

        // ---- the room (a box behind the opening), and what hangs in the window
        vec2 ro = vec2(g.x - bay * 0.5, g.y);
        float roomW = W.x * 0.5 + 0.7 + h2 * 1.3, floorY = 0.0, ceilY = fh - 0.25, depth = shop ? 5.5 : 3.2 + h1 * 2.2;
        float zx = (sign(sl.x) * roomW - ro.x) / (abs(sl.x) > 1e-3 ? sl.x : 1e-3);
        float zy = ((sl.y < 0.0 ? floorY : ceilY) - ro.y) / (abs(sl.y) > 1e-3 ? sl.y : 1e-3);
        float z = clamp(min(min(abs(zx), abs(zy)), depth), 0.0, depth);
        vec2 hp = ro + sl * z;
        float soft = 0.05 + px * (1.0 + z * 0.3);
        vec3 paint = h1 < 0.45 ? vec3(0.62, 0.55, 0.45) : h1 < 0.65 ? vec3(0.55, 0.42, 0.32) : h1 < 0.8 ? vec3(0.4, 0.45, 0.42) : h1 < 0.92 ? vec3(0.42, 0.47, 0.54) : vec3(0.55, 0.33, 0.27);
        vec3 room;
        if (z >= depth - 1e-3) {
          room = paint;
          vec2 bp = vec2(hp.x, hp.y - floorY);
          if (shop) {
            // shelves of stock along the back
            float sy = bp.y / 0.42, sx = bp.x / 0.23;
            float item = ppHash(vec2(floor(sx), floor(sy)) + seed * 0.3);
            float has = (1.0 - smoothstep(0.3 + 0.55 * item, 0.34 + 0.55 * item + soft, fract(sy))) * (1.0 - smoothstep(0.38, 0.42 + soft, abs(fract(sx) - 0.5)));
            vec3 stock = mix(vec3(0.5, 0.36, 0.22), mix(vec3(0.42, 0.14, 0.1), vec3(0.18, 0.28, 0.24), step(0.5, fract(item * 13.0))), step(0.45, item));
            room = mix(paint * 0.6, stock, has * step(bp.y, 2.4) * step(0.3, bp.y));
          } else {
            // a doorway, a picture, the back of a sofa
            float door = ppBox(vec2(h2 * 1.4 - 1.1, 0.0), vec2(h2 * 1.4 - 0.3, 2.05), bp, vec2(soft));
            room = mix(room, room * mix(0.25, 1.3, step(0.6, h3)), door);
            float pic = ppBox(vec2(0.35 - h1, 1.35), vec2(0.95 - h1, 1.85), bp, vec2(soft));
            room = mix(room, vec3(0.2, 0.16, 0.13) + 0.25 * vec3(h2, h3, h1), pic * 0.8);
            float sofa = ppBox(vec2(-1.0 + h3, 0.0), vec2(0.6 + h3, 0.82), bp, vec2(soft));
            room = mix(room, mix(vec3(0.16, 0.1, 0.08), vec3(0.12, 0.16, 0.2), h1), sofa);
          }
        } else if (abs(zy) < abs(zx)) {
          room = sl.y < 0.0 ? mix(vec3(0.26, 0.15, 0.085), vec3(0.3, 0.22, 0.17), h3) : vec3(0.66, 0.62, 0.55);
        } else room = paint * 0.8;
        // one lamp in the room, low and warm or up on the ceiling; light falls off from it
        vec3 lp = vec3((h2 - 0.5) * roomW * 1.4, h3 < 0.55 ? 1.45 : ceilY - 0.45, depth * (0.35 + 0.4 * h1));
        if (shop) lp = vec3(floor(hp.x / 1.6 + 0.5) * 1.6, ceilY - 0.7, 2.2); // a row of pendants
        vec3 ld = vec3(hp, z) - lp;
        float fall = 1.0 / (1.0 + 1.1 * dot(ld, ld));
        // the lamp's own shade, seen directly through the window
        vec2 lq = ro + sl * lp.z - lp.xy;
        float bulb = z > lp.z - 0.05 ? 1.0 - smoothstep(0.1, 0.17 + soft, length(lq * vec2(1.0, 1.25))) : 0.0;
        float chance = shop ? 0.6 + 0.35 * uGlow : 0.025 + 0.5 * uGlow;
        float lit = smoothstep(hr - 0.025, hr + 0.025, chance);
        vec3 lampC = ppLamp(shop ? 0.45 + 0.4 * h1 : h3 * h3 * 1.1);
        float power = mix(shop ? 0.4 : 0.75, 1.15, uGlow) * (0.65 + 0.7 * h1); // a shop keeps its lights on by day
        vec3 em = (room * lampC * (0.24 + 2.2 * fall) + lampC * bulb * 1.5) * power;
        vec3 alb = room * mix(0.14, 0.05, clamp(z / 3.0, 0.0, 1.0)); // the day reaches a little way in

        // ---- blinds, slats, curtains, sheers, a plant on the sill; hung 8 cm behind the glass
        vec2 c = r + sl * 0.08;
        float hs = fract(h3 * 7.31 + h1 * 3.17);
        float cover = 0.0, thru = 0.5;
        vec3 cloth = hb < 0.55 ? vec3(0.66, 0.61, 0.52) : hb < 0.8 ? vec3(0.58, 0.5, 0.38) : vec3(0.6, 0.6, 0.57);
        if (!shop) {
          if (hs < 0.34) {
            // a roller blind, down by its own amount
            float drop = W.y * (1.0 - 0.75 * fract(hs * 23.0) - 0.12);
            cover = smoothstep(-m.y, m.y, c.y - drop);
            cloth *= 1.0 - 0.35 * ppCov(drop, drop + 0.03, c.y, m.y);
            thru = 0.42;
          } else if (hs < 0.44) {
            // venetian slats
            float sk = 1.0 - smoothstep(0.012, 0.03, m.y);
            float drop = hs < 0.4 ? 0.0 : W.y * 0.45;
            float s1 = fract(c.y / 0.05);
            cover = smoothstep(-m.y, m.y, c.y - drop) * mix(0.72, smoothstep(0.18, 0.3, s1), sk);
            cloth = vec3(0.6, 0.57, 0.5) * mix(0.8, 0.55 + 0.5 * s1, sk);
            thru = 0.3;
          } else if (hs < 0.72) {
            // curtains drawn to the sides, gathered: they widen toward the hem
            float wL = W.x * (0.1 + 0.3 * fract(h1 * 5.3)), wR = W.x * (0.1 + 0.3 * fract(h2 * 7.7));
            float belly = 1.0 - 0.25 * smoothstep(0.0, W.y * 0.4, c.y) * (1.0 - smoothstep(W.y * 0.4, W.y, c.y));
            wL *= belly; wR *= belly;
            cover = clamp(ppCov(-1.0, wL, c.x, m.x + 0.02) + ppCov(W.x - wR, W.x + 1.0, c.x, m.x + 0.02), 0.0, 1.0);
            float pl = c.x < W.x * 0.5 ? c.x / wL : (W.x - c.x) / wR;
            float fk = 1.0 - smoothstep(0.02, 0.07, m.x);
            cloth = mix(cloth, h1 < 0.2 ? vec3(0.36, 0.15, 0.1) : h1 < 0.34 ? vec3(0.17, 0.23, 0.2) : h1 < 0.48 ? vec3(0.22, 0.26, 0.33) : cloth, 0.85);
            cloth *= mix(0.8, 0.62 + 0.38 * sin(pl * 15.0 + h2 * 6.0 + 0.6 * sin(c.y * 1.7)), fk);
          } else if (hs < 0.86) {
            // a sheer over the whole window: the room shows through it
            float fk = 1.0 - smoothstep(0.02, 0.07, m.x);
            cover = 0.62 + 0.14 * fk * sin(c.x * 31.0 + h1 * 6.0 + sin(c.y * 2.1 + h2 * 5.0));
            cloth = vec3(0.7, 0.68, 0.62);
            thru = 0.8;
          } else if (h2 < 0.45) {
            // a pot plant against the light
            float lx = (c.x - W.x * (0.3 + 0.4 * h1)) / 0.28;
            float leaf = 1.0 - smoothstep(-0.05, 0.12 + m.y, c.y - 0.12 - (0.5 - 0.5 * lx * lx) * (0.5 + nFine.r * 0.9));
            cover = leaf * (1.0 - smoothstep(0.9, 1.05, abs(lx)));
            cloth = vec3(0.05, 0.085, 0.03);
            thru = 0.12;
          }
          cover *= 1.0 - openGap * 0.4;
        } else {
          // the window display: a low dressed ledge with odd things on it
          float item = ppHash(vec2(floor(c.x / 0.31), seed + cell.x * 7.0));
          float ix = fract(c.x / 0.31) - 0.5;
          float top = 0.46 + 0.36 * item * item - ix * ix * (0.2 + 1.2 * fract(item * 17.0));
          cover = (1.0 - smoothstep(top - m.y, top + 0.03 + m.y, c.y)) * (1.0 - smoothstep(0.34, 0.42, abs(fract(c.x / 0.31) - 0.5)));
          cloth = item < 0.35 ? vec3(0.34, 0.25, 0.16) : item < 0.6 ? vec3(0.2, 0.23, 0.17) : item < 0.8 ? vec3(0.4, 0.37, 0.31) : vec3(0.3, 0.16, 0.12);
          thru = 0.3;
        }
        alb = mix(alb, cloth * 0.62, cover);
        // cloth glows from behind: brighter where the lamp stands
        float glow = 0.35 + 0.9 / (1.0 + 1.6 * dot(ro - lp.xy, ro - lp.xy));
        em = mix(em, cloth * lampC * glow * thru * 1.7 * power, cover);

        // ---- put the window together
        float pane = 1.0 - bars;
        vec3 paneC = mix(frameC, alb, pane);
        em *= lit * pane * inG * paneAO;
        em += revC * lampC * lit * (1.0 - inG) * 0.05 * power;    // a little of it on the reveal
        col = mix(col, mix(revC, paneC, inG), win);
        fWin = win;
        float gl = win * inG * pane * (1.0 - openGap);
        fGlass = gl;
        fF0 = mix(0.04, 0.085, gl);                               // two panes
        fF90 = mix(fF90, 1.0, gl);
        fRough = mix(fRough, mix(0.8, mix(0.5, 0.055, pane), inG), win);
        fSun = mix(1.0, mix(revSun, paneSun, inG), win);
        fAO = mix(fAO, mix(revAO, paneAO, inG), win);
        fH *= 1.0 - win;
        // old glass is never flat and no two panes hang alike
        vec2 tilt = (vec2(ppHash(cell + sashId * 5.3 + seed), ppHash(cell.yx + sashId * 3.7 + seed)) - 0.5) * vec2(0.05, 0.035)
                  + (vec2(nMid.r, nMid.g) - 0.5) * 0.05;
        vec3 paneN = N + (T * tilt.x + vec3(0.0, 1.0, 0.0) * tilt.y) * pane;
        fN = normalize(mix(N, mix(revN, paneN, inG), win) + N * 1e-3);
        // NaN-proof: a wall pixel never takes the window path's emission (NaN * 0 is NaN)
        fEmit = win > 0.0 ? em * win : vec3(0.0);
      }
    }
  }

  if (fGlass > 0.0) {
    // what a window mirrors: sky above the roofs opposite, dark houses below them.
    // The skyline steps from house to house along the street.
    vec3 R = reflect(-V, fN);
    float away = max(dot(R, N), 0.05);
    float gap = 24.0;
    float xs = (dot(vWPos, T) + dot(R, T) / away * gap) / 11.0;
    float tall = (style > 1.5 && style < 2.5) ? 34.0 : 15.0;
    float a = ppHash(vec2(floor(xs), 41.0)), b = ppHash(vec2(floor(xs) + 1.0, 41.0));
    float roofY = tall * (0.6 + 0.8 * mix(a, b, smoothstep(0.96, 1.0, fract(xs))));
    float hitY = vWPos.y + R.y / away * gap;
    float blur = 1.1 + px * 12.0 + gap * 0.05 / away;
    // their own windows, some lit: soft warm patches in the dark part
    vec2 ow = vec2((dot(vWPos, T) + dot(R, T) / away * gap) / 2.9, hitY / 3.3);
    float owL = step(ppHash(floor(ow) + 7.0), 0.45 * uGlow);
    vec2 owf = abs(fract(ow) - 0.5);
    owL *= (1.0 - smoothstep(0.16, 0.34, owf.x)) * (1.0 - smoothstep(0.18, 0.36, owf.y)) * (1.0 - smoothstep(0.1, 0.4, px / away)) * step(1.0, hitY);
    fMirror = ppLamp(0.3) * owL * 0.07 * (fF0 + (1.0 - fF0) * 0.5 * (1.0 - away) * (1.0 - away));
    fSky = smoothstep(roofY - blur, roofY + blur, hitY);
    fMirror *= 1.0 - fSky;
  }
  diffuseColor.rgb = max(col, vec3(0.0));
  if (ppBad(fEmit) || ppBad(col)) { fEmit = vec3(0.0); diffuseColor.rgb = wall; fWin = 0.0; fGlass = 0.0; }
}
`;

/** The relief, as a tilt of the normal (Mikkelsen's screen-space bump, slope limited). */
export const FACADE_NORMAL = /* glsl */`
{
  vec3 nv = normalize((viewMatrix * vec4(fN, 0.0)).xyz);
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  vec2 dH = vec2(dFdx(fH), dFdy(fH));
  vec3 R1 = cross(dpy, normal), R2 = cross(normal, dpx);
  float det = dot(dpx, R1);
  vec3 g = (det < 0.0 ? -1.0 : 1.0) * (dH.x * R1 + dH.y * R2);
  float gl = length(g), lim = abs(det) * 0.9;
  if (gl > lim && gl > 0.0) g *= lim / gl;
  vec3 nb = nv * abs(det) - g * (1.0 - fWin);
  float nl = dot(nb, nb);
  normal = nl > 1e-20 ? nb * inversesqrt(nl) : nv;
}
`;

/** After lights_physical_fragment: per-pixel reflectance (glass, coated glass, dry stone). */
export const FACADE_SPECULAR = /* glsl */`
material.specularColor = vec3(fF0) * fSpecTint;
material.specularColorBlended = material.specularColor;
material.specularF90 = fF90;
`;

/** After lights_fragment_end: the recess's own shade, and houses mirrored below the skyline. */
export const FACADE_LIGHT = /* glsl */`
reflectedLight.directDiffuse *= fSun;
reflectedLight.directSpecular = min(reflectedLight.directSpecular * fSun, vec3(7.0));
reflectedLight.indirectDiffuse *= fAO;
{
  vec3 mirrored = reflectedLight.indirectSpecular;
  mirrored = mix(vec3(dot(mirrored, vec3(0.3, 0.55, 0.15))) * vec3(1.05, 0.97, 0.9) * 0.34, mirrored, fSky);
  reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular * fAO, mirrored + fMirror, fGlass);
}
`;
