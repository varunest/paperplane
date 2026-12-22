// The facade material's timber city (compiled in only where the city asks for it,
// see materials.js): style 7 is a roof of clay tiles, style 8 walls of posts, plaster,
// lattice and paper. Same rules as facade.js, whose locals (T, N, V, px, noise,
// seed) it reads: box-filtered edges, detail that fades to its own average.
//   style 7: aFacade = (-, metres up the slope, 1 for a temple's heavier tiles, -)
//   style 8: aFacade as any wall; winW 0 = no openings; the fraction of the style:
//     0.1 * (0 town house, 1 inn, 2 vermilion temple, 3 bare cedar, 4 storehouse) + 0.05 * shop
import { WIN_Y0 } from '../landmarks.js';

export const TIMBER_SURFACE = /* glsl */`
  if (style > 6.5 && style < 7.5) {
    // --------------------------------------------------------------- roof tiles
    bool temple = bay > 0.5;
    vec2 q = vec2(dot(vWPos, T), uv.y);
    vec2 qw = max(fwidth(q), vec2(1e-4));
    float cw = temple ? 0.42 : 0.31, cl = temple ? 0.36 : 0.27;
    float X = q.x / cw, Y = q.y / cl;
    float fx = fract(X), fy = fract(Y);
    vec2 id = vec2(floor(X), floor(Y));
    float kx = 1.0 - smoothstep(0.22, 0.75, qw.x / cw), ky = 1.0 - smoothstep(0.22, 0.75, qw.y / cl);
    float k2 = min(kx, ky);
    // the wave across: a pan and a roll; a temple's rolls are separate half round tiles
    float roll = temple ? sqrt(max(0.0, 1.0 - pow(min(1.0, abs(fx - 0.5) / 0.27), 2.0))) : 0.5 + 0.5 * cos(6.2832 * fx + 0.9 * sin(6.2832 * fx));
    float hid = ppHash(id + seed * 0.37);
    // smoked clay: silver to iron, tile by tile, and patches that were laid later
    float patchy = smoothstep(0.52, 0.6, nBig.g);
    col = wall * (0.86 + 0.3 * mix(0.5, hid, k2)) * (0.82 + 0.36 * nBig.r) * (0.9 + 0.2 * nRun.r);
    col = mix(col, col * vec3(1.06, 1.0, 0.92), patchy * 0.5);
    col = mix(col, vec3(0.1, 0.115, 0.06), smoothstep(0.6, 0.78, nMid.r * 0.6 + nBig.r * 0.4) * 0.35); // moss
    // each course throws a line of shade on the one below; valleys are dark
    float lip = 1.0 - smoothstep(0.0, 0.2, 1.0 - fy);
    col *= mix(0.9, 1.0 - 0.45 * lip, ky);
    col *= mix(0.86, 0.62 + 0.5 * roll, kx);
    fH = (temple ? 0.075 : 0.045) * roll * kx + 0.02 * (1.0 - fy) * smoothstep(0.0, 0.3, fy) * ky;
    fAO = mix(1.0, 0.6 + 0.4 * roll, kx);
    fRough = 0.58 + 0.2 * hid * k2 + 0.12 * nMid.g;
    fF90 = 0.4;
  } else if (style > 7.5) {
    // --------------------------------------------------------------- timber walls
    vec2 cell = floor(uv), f = fract(uv), cs = vec2(bay, fh), p = f * cs;
    vec2 m = max(fwidth(uv) * cs, vec2(1e-4));
    float kBits = floor((style - floor(style)) * 20.0 + 0.5), mat = floor(kBits * 0.5 + 0.01);
    bool shopBit = mod(kBits, 2.0) > 0.5, blank = winW < 0.01;
    float h1 = ppHash(cell + seed * 0.173), h2 = ppHash(cell.yx * 1.31 + seed * 0.291 + 7.1), hb = ppHash(vec2(seed * 0.13, 3.3));
    float hr = ppHash(cell * 1.7 + seed * 0.11 + floor(uRun));
    bool ground = cell.y < 1.0;

    // wood: grain along the post, weather
    vec4 grain = textureLod(uNoise, vec2(wm.x * 2.7, wm.y * 0.16) + off, lod - 0.4);
    vec3 dark = mix(vec3(0.052, 0.036, 0.026), vec3(0.095, 0.058, 0.036), hb) * (0.7 + 0.7 * grain.r);
    vec3 cedar = vec3(0.2, 0.155, 0.115) * (0.65 + 0.75 * grain.r) * (0.8 + 0.4 * nBig.r);
    vec3 red = vec3(0.46, 0.085, 0.04) * (0.8 + 0.3 * grain.r) * (0.82 + 0.36 * nBig.r);
    vec3 wood = mat > 2.5 && mat < 3.5 ? cedar : mat > 1.5 && mat < 2.5 ? red : dark;
    // earth plaster, stained from the eave and the ground
    vec3 lime = wall * (0.86 + 0.28 * nMid.r) * (0.76 + 0.48 * nBig.r) * (1.0 + grit * 0.18);
    lime *= mix(1.0, 0.74, smoothstep(0.45, 0.7, nRun.r) * 0.6);
    lime *= mix(1.0, 0.68, 1.0 - smoothstep(0.2, 1.7, vWPos.y));
    col = lime;
    fRough = 0.9;
    fF90 = 0.25; // (no relief at the timbers' edges: a low sun would glint on every one)
    fH = (nMid.r - 0.5) * 0.008;

    float open = 0.0, lattice = 0.0, paper = 0.0, timber = 0.0;
    vec2 w0 = vec2(0.0), w1 = vec2(0.0);
    float pitch = 0.09, bar = 0.42;       // the lattice: how far apart its bars stand, how much is bar
    float post = 1.0 - ppCov(0.075, bay - 0.075, p.x, m.x);
    float yb = 0.0;                        // boards up to here
    if (mat > 3.5) {
      // a storehouse: black boards below, white lime above
      timber = 0.0; post = 0.0; yb = 1.7;
    } else if (blank) {
      // the ends of a row: posts, a rail, plaster, boards at the foot
      yb = hb < 0.5 ? 2.2 : 0.0;
      timber = max(post * step(0.0, uv.y + 0.4), 0.0);
    } else if (mat < 0.5) {
      if (ground) { w0 = vec2(0.075, shopBit ? 0.12 : 0.5); w1 = vec2(bay - 0.075, fh * 0.76); yb = shopBit ? 0.0 : 0.5; pitch = h1 < 0.4 ? 0.075 : 0.11; }
      else { float lo = hb < 0.4 ? 0.34 : 0.16; w0 = vec2(bay * 0.12, fh * lo); w1 = vec2(bay * 0.88, fh * 0.72); pitch = hb < 0.4 ? 0.14 : 0.1; }
      timber = post;
    } else if (mat < 1.5) {
      w0 = vec2(0.5 - winW * 0.5, ${WIN_Y0.toFixed(3)}) * cs; w1 = vec2(0.5 + winW * 0.5, ${WIN_Y0.toFixed(3)} + winH) * cs;
      if (ground) { w0 = vec2(0.09, 0.12); w1 = vec2(bay - 0.09, fh * 0.78); }
      timber = max(post, ppCov(w1.y, w1.y + 0.13, p.y, m.y) + ppCov(w0.y - 0.12, w0.y, p.y, m.y));
      timber = max(timber, ppCov(0.0, 0.16, p.y, m.y));
    } else {
      // a hall: every other bay doors, the rest a barred window over plaster
      bool door = mod(cell.x, 2.0) < 1.0;
      w0 = vec2(0.16, door ? 0.1 : fh * 0.3); w1 = vec2(bay - 0.16, fh * 0.66); pitch = door ? 0.16 : 0.13;
      post = 1.0 - ppCov(0.16, bay - 0.16, p.x, m.x);
      timber = max(post, ppCov(fh * 0.68, fh * 0.68 + 0.24, p.y, m.y) + ppCov(0.0, 0.24, p.y, m.y) + ppCov(fh * 0.27 - 0.1, fh * 0.27 + 0.1, p.y, m.y) * (door ? 0.0 : 1.0));
    }
    timber = clamp(timber, 0.0, 1.0);
    if (yb > 0.0) {
      // charred or weathered boards, lapped, with battens
      float board = ppCov(-9.0, yb, vWPos.y, m.y);
      float bx = wm.x / 0.24, bk = 1.0 - smoothstep(0.05, 0.14, m.x);
      vec3 bc = mix(dark, cedar * 0.7, mat > 3.5 ? 0.0 : hb * 0.6) * (0.8 + 0.4 * mix(0.5, ppHash(vec2(floor(bx), seed)), bk));
      bc *= 1.0 - 0.6 * bk * (1.0 - smoothstep(0.02, 0.07, 0.5 - abs(fract(bx) - 0.5)));
      col = mix(col, bc, board);
      fRough = mix(fRough, 0.72, board);
    }
    col = mix(col, wood * 1.05, timber);
    fH *= 1.0 - timber;
    fRough = mix(fRough, mat > 1.5 && mat < 2.5 ? 0.62 : 0.8, timber);

    if (!blank && mat < 3.5 && cell.y >= 0.0) {
      float D = 0.1;
      vec2 sl = -vec2(dot(V, T), V.y) / vz, g = p + sl * D;
      open = ppBox(w0, w1, p, m);
      // bars in front, paper or a dim room behind them, seen past the bars at an angle
      float barK = 1.0 - smoothstep(0.3, 0.9, m.x / pitch);
      float bx = abs(fract(p.x / pitch) - 0.5) * 2.0;
      float bars = mix(bar, 1.0 - smoothstep(bar - 0.12, bar + 0.12, bx), barK);
      bool shoji = mat > 0.5 && mat < 1.5 && !ground;
      if (shoji) {
        // two sliding screens: a wide frame, thin muntins
        vec2 r = p - w0, W = w1 - w0;
        float leaf = mod(r.x, W.x * 0.5);
        bars = 1.0 - ppCov(0.045, W.x * 0.5 - 0.045, leaf, m.x) * ppCov(0.05, W.y - 0.05, r.y, m.y);
        float gx = fract(leaf / (W.x / 6.0)), gy = fract(r.y / (W.y / 5.0));
        float thin = clamp((1.0 - ppCov(0.05, 0.95, gx, m.x * 6.0 / W.x)) + (1.0 - ppCov(0.03, 0.97, gy, m.y * 5.0 / W.y)), 0.0, 1.0);
        bars = max(bars, thin);
      } else {
        float rails = ppCov(w0.y, w0.y + 0.07, p.y, m.y) + ppCov(w1.y - 0.07, w1.y, p.y, m.y) + ppCov(mix(w0.y, w1.y, 0.62), mix(w0.y, w1.y, 0.62) + 0.05, p.y, m.y);
        bars = clamp(max(bars, rails), 0.0, 1.0);
      }
      // paper: warm and even, with the shade of the frame on it; brighter low, where the lamp stands
      float chance = (shopBit && ground ? 0.55 : 0.16) + 0.62 * uGlow;
      float lit = smoothstep(hr - 0.03, hr + 0.03, chance);
      bool screen = shoji || h2 < 0.72;
      vec2 c = (g - w0) / (w1 - w0) - vec2(0.3 + 0.4 * h1, 0.35);
      float glow = 0.3 + 0.95 / (1.0 + 5.0 * dot(c, c));
      vec3 back = screen ? vec3(0.62, 0.56, 0.45) * (0.85 + 0.2 * nMid.r) : vec3(0.05, 0.036, 0.026);
      vec3 em = vec3(1.0, 0.6, 0.27) * glow * lit * mix(0.32, 0.85, uGlow) * (screen ? 0.72 : 0.38);
      float shadeK = 0.45 + 0.55 * smoothstep(0.0, 0.35, w1.y - g.y);
      vec3 inside = back * shadeK * (shoji ? 0.95 : 0.55);
      vec3 bc = (mat > 1.5 && mat < 2.5 ? vec3(0.05, 0.11, 0.075) : wood) * 1.1;
      col = mix(col, mix(inside, bc, bars), open);
      fEmit = em * shadeK * open * (1.0 - bars);
      fRough = mix(fRough, 0.75, open);
      fAO *= mix(1.0, mix(0.6, 1.0, bars), open);
      fH *= 1.0 - open;
      fWin = open * (1.0 - bars) * 0.5;
    }
  } else`;
