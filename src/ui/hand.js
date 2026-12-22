// One person's handwriting, drawn in code: a single-stroke italic hand, so the letter
// looks the same (and is as legible) on every system, instead of whatever "cursive" is.
// Pure geometry plus one canvas routine; no DOM. Tested in tests/ui/hand.test.js.
//
//   layoutHand(text, {width, unit, align, seed}) => {strokes, total, width, height, words}
//   drawHand(ctx, layout, from, to, ink)   draws the pen path between two arc lengths:
//                                          call it with a growing `to` and the letter writes itself
//
// Glyphs are pen paths through points: baseline y = 0, x-height 10, ascenders 19,
// descenders -8, y up, upright (the slant is added when laid out). '^' marks a corner,
// '|' lifts the pen. A letter in JOIN_FROM ends in a tail that runs into the next one in JOIN_TO.

const G = {
  a: [10.2, '8.2,8.2 6,9.8 3,8.6 1.2,5 1.8,1.2 4,0 6.4,1.8 8,5.5 8.6,9.4^ 8,4 8.2,1 9.4,.1 11.2,2.2'],
  b: [9.2, '1.8,19 1.4,10 1.4,1.4^ 1.6,5 3.4,8.9 6,9.8 8,7.6 7.8,3 5.4,.2 2.8,.3 1.4,1.8'],
  c: [8.3, '7.8,8 5.8,9.8 2.9,8.6 1.2,5 1.9,1.3 4.2,0 6.4,.6 7.9,2'],
  d: [10.2, '8,8.4 6,9.8 3,8.6 1.2,5 1.8,1.2 4,0 6.4,1.8 8,6.5 8.9,19^ 8.1,8 8.2,1.4 9.4,.1 11.2,2.2'],
  e: [8.1, '1.6,4.7 5,5.6 7.4,7.9 6,9.9 3.4,9 1.4,5.4 1.9,1.3 4.3,0 6.6,.8 8.8,3'],
  f: [6.8, '8.6,17.4 6.8,19 4.8,17.8 4,14 3.7,5 3.2,-4 1.6,-7.6 -.6,-6.8|.8,9.5 3.8,9.9 7.2,10.2'],
  g: [9.8, '8.2,8.2 6,9.8 3,8.6 1.2,5 1.8,1.4 4,.4 6.4,2 8,5.5 8.6,9.4^ 8.2,2 7.6,-5 5,-8 1.8,-7 .8,-5'],
  h: [9.6, '1.8,19 1.4,10 1.2,0^ 1.7,5 3.6,8.7 6,9.8 7.6,8 7.4,4 7.6,1 8.7,.1 10.5,2.2'],
  i: [3.9, '1.4,9.6^ 1.2,4 1.4,1 2.6,.1 4.4,2.2|2,13.7 2.3,14.1'],
  j: [4.2, '1.9,9.6^ 1.8,1 1.2,-5.4 -1.2,-8 -3.2,-6.6|2.4,13.7 2.7,14.1'],
  k: [8.4, '1.8,19 1.4,10 1.2,0|7.4,9.6 4.4,6.4 1.5,4.7^ 4.2,3.8 6.2,.9 7.6,.1 9.2,1.8'],
  l: [4, '1.8,19 1.4,10 1.4,2 2.6,.1 4.5,2.2'],
  m: [13.8, '1.2,9.4^ 1.3,5 1.1,0^ 1.6,5 3.2,8.7 5,9.8 6.4,8 6.2,4 6,0^ 6.5,5 8.2,8.8 10.1,9.8 11.5,8 11.3,4 11.5,1 12.6,.1 14.4,2.2'],
  n: [9.7, '1.2,9.4^ 1.3,5 1.1,0^ 1.7,5 3.6,8.7 6,9.8 7.5,8 7.4,4 7.6,1 8.7,.1 10.5,2.2'],
  o: [9.3, '5.6,9.7 2.8,8.8 1.2,5 2,1.2 4.4,0 7,1.4 8.4,5 7.4,8.6 5,9.9 3.8,9.2'],
  p: [9.2, '1.4,9.4^ 1.2,0 .8,-8^ 1.4,3 3,8.3 5.8,9.8 8,7.8 8,3.4 5.8,.3 3.2,.3 1.4,1.6'],
  q: [9.8, '8.2,8.2 6,9.8 3,8.6 1.2,5 1.8,1.4 4,.4 6.4,2 8,5.5 8.6,9.4^ 8.2,0 7.9,-6.6 8.6,-8 10.6,-5'],
  r: [6.7, '1.2,9.4^ 1.3,5 1.1,0^ 1.6,5 3.2,8.5 5.4,9.8 6.9,9'],
  s: [7.6, '6.9,8.3 5,9.9 2.6,8.9 2.4,6.8 4.6,5.2 6.5,3.2 5.6,.7 3.2,0 .8,1.4'],
  t: [6, '3.2,14.6 2.7,8 2.7,1.6 3.9,.1 6.2,2.2|.5,9.7 3,9.9 6.5,10.2'],
  u: [10, '1.2,9.6^ 1,4 1.8,.6 4,.1 6.4,2.4 7.6,5.4 8.2,9.6^ 7.6,4 7.8,1 9,.1 10.8,2.2'],
  v: [8.3, '1,9.6 2.4,5 4,.2^ 6.2,5 7.7,9.8'],
  w: [13, '1,9.6 1.8,5 3.6,.2^ 5.4,4.4 6.5,8.2^ 7.4,3.6 8.8,.2^ 11,5 12.4,9.8'],
  x: [8.4, '.8,9 2.4,9.4 5,2.4 6.8,.1 8.8,1.8|7.6,9.7 4.4,5 .6,.1'],
  y: [9.6, '1.2,9.6^ 1,4.4 1.9,1 4,.5 6.4,2.6 7.7,5.6 8.2,9.6^ 7.8,2 7.1,-5 4.6,-8 1.6,-7 .6,-5'],
  z: [8.6, '1,9.4 4,9.8 7.4,9.5^ 4,4.4 .8,.2^ 4,.4 8.4,.7'],
  A: [13, '.4,-.2 4,8 8,18.4^ 9.4,9 11.6,0|3,6.2 7,6.7 11.6,6.6'],
  B: [12, '2.6,17.6 2,9 1.4,0|.2,15.8 4,18.4 8,17.6 8.8,13.8 6.6,10.2 3.4,9.4^ 7.6,9 10,5.6 8.4,1.2 4.6,-.1 1,.8'],
  C: [12.2, '11.8,15 9.6,18.2 5.4,17 2,11.6 1.4,5.4 4,.8 7.6,0 11.4,2.8'],
  D: [14, '2.6,17.2 2,9 1.4,.4^ 5,-.1 10.4,3 12.4,9.4 10,15.6 5,18.3 .2,16.2'],
  E: [11, '10.2,16.2 7.6,18.3 4.2,17 3.6,13 5.4,10 7.6,9.6^ 4,9 1.4,5.4 2,1.4 5.4,-.1 10.2,2.6'],
  F: [10.6, '2.8,17 2.4,9 1.6,0|.2,16.2 5,17.9 11,17.8|2.4,9.2 5,9.7 8.4,9.8'],
  G: [14, '11.8,15 9.6,18.2 5.4,17 2,11.6 1.4,5.4 4,.8 7.6,0 10.6,2.4 11.6,7.6^ 11.2,2 10,-4|7.6,7.2 11,7.7 13.4,7.7'],
  H: [14, '2.6,18 2,9 1.4,0|12.2,18.2 11.6,9 11.8,0|2,8.8 7,9.6 11.6,9.6'],
  I: [6.8, '3.2,18 2.8,9 2.4,0|.4,17.7 3,18 6.2,18.4|-.2,-.2 2.4,0 5.4,.4'],
  J: [8.6, '6.2,18 5.8,8 5,1.4 2.4,-.2 .2,2|3,17.7 6,18 9.4,18.3'],
  K: [11.8, '2.6,18 2,9 1.4,0|11,18 6,11.4 2.2,8.4^ 6.2,6.4 9.2,1 11.6,.2 13,1.4'],
  L: [10, '3,18 2.4,9 1.6,.6^ 5,.1 10,1'],
  M: [16.4, '1,-.2 2.2,9 3.4,18^ 5.4,10 7.8,3.2^ 10.6,10.6 13.4,18.2^ 13.8,9 14.8,0'],
  N: [14, '1.4,-.2 2,9 2.6,18^ 6.6,9 11,.2^ 11.4,9 12.2,18.6'],
  O: [14.4, '7.8,18.1 3.6,15.6 1.4,8.6 3,1.8 7,-.1 11.4,3 13,9.8 11,16 7,18.3 4.6,17'],
  P: [11, '2.8,17.2 2.2,9 1.4,0|0,15.4 4,18.4 8.6,17.6 10.2,13.6 8,9.4 4.4,8.1 2,8.8'],
  Q: [14.6, '7.8,18.1 3.6,15.6 1.4,8.6 3,1.8 7,-.1 11.4,3 13,9.8 11,16 7,18.3 4.6,17|7.8,4.4 11,1 14.6,-1.8'],
  R: [12, '2.8,17.2 2.2,9 1.4,0|0,15.4 4,18.4 8.6,17.6 10,13.6 7.6,9.6 2.6,8.6^ 5.4,8 8.2,2 10.4,0 12.6,1.6'],
  S: [11.4, '10,15.2 7.6,18.2 3.8,17 3.2,13 6.4,9.8 9.4,6.4 8.6,1.8 4.8,-.1 .8,2.4'],
  T: [10.6, '6.8,17.8 6.2,9 5.4,0|.4,16.6 6,17.9 13,18.2'],
  U: [13.6, '2,18 1.6,8 2.6,1.6 6,-.1 9.8,2.4 11.4,9 11.9,18^ 11.4,8 11.8,1 13.2,.2'],
  V: [11.4, '.8,17.6 3.4,9 5.8,0^ 8.6,9 11.6,18.5'],
  W: [17.4, '.8,17.6 2.6,9 4.6,0^ 7,8 8.8,14.4^ 10.4,7 12.2,0^ 15,9 17.6,18.5'],
  X: [12.4, '1.4,18 6,9 11.4,0|11.6,18.2 6,9 .6,-.2'],
  Y: [10.8, '1.2,18 3.2,12.4 6.4,9.2|11.6,18.4 7.6,11 5.4,4 4.4,-.4'],
  Z: [12, '1.6,17.2 6,18 11,17.7^ 6,9 1,.4^ 6,.1 11.8,1'],
  0: [10, '5.4,15 2.4,12.6 1.2,7 2.4,1.4 5,0 8,3 8.8,8.4 7.6,13.4 5,15.1'],
  1: [6, '1,11.6 3,13 4.4,15^ 4,7 3.6,0'],
  2: [9.4, '1.4,11.8 3.4,14.8 6.8,14 7.2,10.4 4.4,5 .8,.3^ 4.4,.6 8.6,.4'],
  3: [9, '1.4,13.2 4.4,15 7.2,13 6.4,9.4 3.4,8.2^ 7.2,7.2 8,3.4 5.2,.1 1,1.2'],
  4: [9.6, '5.6,15 3.4,10 .8,5.2^ 5,5 9,5.4|7,9.4 6.6,4 6.2,-.6'],
  5: [9, '2.6,14.6 2.2,11.4 1.8,8.4^ 5,9.2 7.8,6.6 7,1.8 3.8,0 .8,1.2|2.6,14.6 5,14.6 8.4,15'],
  6: [9.2, '7.4,14.8 3.6,11 1.4,5.6 2.2,1 5,0 7.8,2.6 7.4,6.6 4.8,7.8 2,5.2'],
  7: [8.6, '.8,14.2 4,14.4 8.2,14.8^ 5,7.4 3,-.4'],
  8: [9.2, '7.4,13 4.8,15 2.4,13 3.4,9.4 6.8,6 7.4,2 4.6,0 1.6,1.8 2.4,6 6,9 7.6,12.4'],
  9: [9.2, '7.6,12.4 5,15 2,13 1.6,9.4 4,7.6 7,10 8,14^ 7.4,7 5.4,-.2'],
  '.': [4.4, '1.5,.2 1.9,.5'], ',': [4.4, '1.8,.8 1.8,-.8 .6,-2.8'],
  "'": [3.4, '2.2,18.8 2,16.8 1.2,14.8'], '’': [3.4, '2.2,18.8 2,16.8 1.2,14.8'],
  '"': [6, '2,18.8 1.6,15|4.6,18.8 4.2,15'],
  ':': [4.6, '1.7,.2 2.1,.5|2.2,7.2 2.6,7.5'], ';': [4.6, '1.8,.8 1.8,-.8 .6,-2.8|2.2,7.2 2.6,7.5'],
  '-': [7, '1,5.4 3.4,5.7 6,5.7'], '–': [11, '1,5.4 5,5.7 10,5.7'],
  '!': [4.8, '2.8,18.6 2.2,11 1.8,5|1.5,.2 1.9,.5'],
  '?': [9, '1.2,14.8 3.4,18.4 7,17.4 7.4,13.4 4.4,9.6 3.6,5|3.1,.2 3.5,.5'],
};
const SPACE = 7.8;                // a word space, in units
const SLANT = 0.17;               // shear: a gentle forward lean
export const LINE = 29;           // line height, in units
const PARA = 15;                  // extra between paragraphs
const TOP = 21, BOTTOM = 11;      // room over the first baseline and under the last
const JOIN_FROM = new Set('adehiklmntu');
const JOIN_TO = new Set('eimnpruy');

/** Is there a drawn form for this character? (others fall back to a system face) */
export const hasGlyph = (ch) => ch in G;

const parsed = new Map();
const EMPTY = { w: 9, strokes: [] };
function glyph(ch) {
  let g = parsed.get(ch);
  if (!g) {
    if (!(ch in G)) return EMPTY;
    g = { w: G[ch][0], strokes: G[ch][1].split('|').map(parseStroke) };
    parsed.set(ch, g);
  }
  return g;
}
/** 'x,y x,y^ ...' => [[x, y, corner], ...] */
export function parseStroke(s) {
  return s.trim().split(/\s+/).map((p) => {
    const c = p.endsWith('^');
    const [x, y] = (c ? p.slice(0, -1) : p).split(',').map(Number);
    return [x, y, c];
  });
}

/** Sample a pen path: centripetal Catmull-Rom between corners. => {x, y} arrays about `step` apart. */
export function flatten(pts, step = 0.7) {
  const xs = [pts[0][0]], ys = [pts[0][1]];
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i], p2 = pts[i + 1];
    // a corner (or an end) has no memory of the stroke before it
    const p0 = i > 0 && !p1[2] ? pts[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3 = i + 2 < n && !p2[2] ? pts[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const d1 = Math.sqrt(Math.hypot(p1[0] - p0[0], p1[1] - p0[1])) || 1e-3;
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const d2 = Math.sqrt(len) || 1e-3;
    const d3 = Math.sqrt(Math.hypot(p3[0] - p2[0], p3[1] - p2[1])) || 1e-3;
    const m = Math.max(1, Math.ceil(len / step));
    const tan = (k) => [
      d2 * ((p1[k] - p0[k]) / d1 - (p2[k] - p0[k]) / (d1 + d2) + (p2[k] - p1[k]) / d2),
      d2 * ((p2[k] - p1[k]) / d2 - (p3[k] - p1[k]) / (d2 + d3) + (p3[k] - p2[k]) / d3),
    ];
    const [ax, bx] = tan(0), [ay, by] = tan(1);
    for (let j = 1; j <= m; j++) {
      const t = j / m, t2 = t * t, t3 = t2 * t;
      const h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = -2 * t3 + 3 * t2, h3 = t3 - t2;
      xs.push(h0 * p1[0] + h1 * ax + h2 * p2[0] + h3 * bx);
      ys.push(h0 * p1[1] + h1 * ay + h2 * p2[1] + h3 * by);
    }
  }
  return { x: xs, y: ys };
}

/** Nib pressure along a sampled path (y up): fuller going down, lighter going up, tapering at the ends. */
export function pressure(x, y, { thin = 0.62, thick = 1.18, taper = 1.6 } = {}) {
  const n = x.length, w = new Array(n), d = new Array(n);
  let L = 0; d[0] = 0;
  for (let i = 1; i < n; i++) { L += Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]); d[i] = L; }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const l = Math.hypot(x[b] - x[a], y[b] - y[a]) || 1;
    const down = 0.5 - 0.5 * ((y[b] - y[a]) / l);
    w[i] = thin + (thick - thin) * down * down * (3 - 2 * down);
  }
  // a hand changes pressure slowly: a few passes of smoothing
  for (let p = 0; p < 4; p++) for (let i = 1, q = w[0]; i < n - 1; i++) { const c = w[i]; w[i] = (q + 2 * c + w[i + 1]) / 4; q = c; }
  if (L < 2) w.fill(1.45); // a dot: the nib set down and lifted
  if (L > taper * 2) {
    for (let i = 0; i < n; i++) w[i] *= Math.min(1, 0.6 + 0.4 * (d[i] / (taper * 0.6)), 0.4 + 0.6 * ((L - d[i]) / taper));
  }
  return w;
}

function rng(seed) {
  let s = (seed * 16807 + 11) % 2147483647 || 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Width of a word in units. */
export function measureWord(word) {
  let w = 0;
  for (const ch of word) w += glyph(ch).w;
  return w;
}

/** Break into paragraphs of lines: [[ [[word, width], ...], lineWidth ], ...] per paragraph. */
function setLines(text, max) {
  return String(text).trim().split(/\n\s*\n/).map((p) => {
    const lines = [];
    let line = [], lw = 0;
    for (const word of p.split(/\s+/).filter(Boolean)) {
      const w = measureWord(word);
      if (line.length && lw + SPACE + w > max - 4) { lines.push([line, lw]); line = []; lw = 0; }
      lw += (line.length ? SPACE : 0) + w;
      line.push([word, w]);
    }
    if (line.length) lines.push([line, lw]);
    return lines;
  });
}

/** The height layoutHand would need, without drawing up the strokes (for fitting a size). */
export function handHeight(text, { width = 400, unit = 1 } = {}) {
  const paras = setLines(text, width / unit);
  const lines = paras.reduce((n, p) => n + p.length, 0);
  return (TOP + (lines - 1) * LINE + (paras.length - 1) * PARA + BOTTOM) * unit;
}

/**
 * Set `text` (paragraphs split by blank lines; single newlines are spaces) in the hand.
 * `width` px is the measure, `unit` px the size (x-height = 10 units).
 */
export function layoutHand(text, { width = 400, unit = 1, align = 'left', seed = 5 } = {}) {
  const r = rng(seed), jit = (a) => (r() * 2 - 1) * a;
  const max = width / unit;
  const strokes = [];
  const words = [];
  let base = TOP, total = 0, dip = 0;
  setLines(text, max).forEach((lines, pi) => {
    lines.forEach(([ws, w], li) => {
      if (pi || li) base += LINE + (li ? 0 : PARA);
      // no two lines start or run quite true
      let x = align === 'center' ? (max - w) / 2 : 0.5 + r() * 1.6;
      const x0 = x, tilt = jit(0.006);
      for (const [word, ww] of ws) {
        words.push(word);
        const by = base - (x - x0) * tilt + jit(0.35), size = 1 + jit(0.025);
        dip = dip <= 0 ? 9 + Math.floor(r() * 5) : dip - 1; // the pen goes back to the ink now and then
        const load = 0.35 + 0.65 * Math.min(1, dip / 9);
        let open = null, prev = '', cx = x;
        const push = (pts) => {
          const f = flatten(pts);
          const pw = pressure(f.x, f.y);
          const s = { x: f.x, y: f.y, w: pw, start: total, len: 0, load, char: null };
          for (let i = 0; i < f.x.length; i++) {
            const gx = f.x[i], gy = f.y[i];
            f.x[i] = (cx0 + (gx + gy * SLANT) * size) * unit;
            f.y[i] = (by - gy * size) * unit;
            if (i) s.len += Math.hypot(f.x[i] - f.x[i - 1], f.y[i] - f.y[i - 1]);
          }
          total += s.len;
          strokes.push(s);
        };
        const cx0 = x;
        const later = []; // dots and crossbars wait for the end of the word
        for (const ch of word) {
          const g = glyph(ch), ox = cx - x;
          if (!(ch in G)) { // no drawn form: leave it to a system face
            if (open) { push(open); open = null; }
            strokes.push({ x: [cx * unit], y: [by * unit], w: [1], start: total, len: 6 * unit, load, char: ch });
            total += 6 * unit;
          }
          g.strokes.forEach((st, k) => {
            const pts = st.map(([px, py, c]) => [px + ox + jit(0.16), py + jit(0.16), c]);
            if (k) { later.push(pts); return; }
            if (open && JOIN_FROM.has(prev) && JOIN_TO.has(ch)) { open.pop(); open.push(...pts); }
            else { if (open) push(open); open = pts; }
          });
          // capitals and k are finished at once: their other strokes are the letter itself
          if (later.length && !/[ijtfx]/.test(ch)) { if (open) push(open); open = null; later.splice(0).forEach(push); }
          prev = ch;
          cx += g.w * (1 + jit(0.012));
        }
        if (open) push(open);
        later.forEach(push);
        x += ww + SPACE;
      }
    });
  });
  return { strokes, total, words, unit, width, height: (base + BOTTOM) * unit };
}

/** Draw the pen path between arc lengths `from` and `to`. `ink` = {full, pale: [r,g,b], nib (units), font}. */
export function drawHand(ctx, L, from, to, ink) {
  const { full, pale, nib = 1.35, font = 'cursive' } = ink;
  ctx.lineCap = 'round';
  for (const s of L.strokes) {
    if (s.start + s.len < from) continue;
    if (s.start > to) break;
    if (s.char) {
      if (s.start >= from) { ctx.fillStyle = `rgb(${full.join(',')})`; ctx.font = `${19 * L.unit}px ${font}`; ctx.fillText(s.char, s.x[0], s.y[0]); }
      continue;
    }
    let d = s.start;
    for (let i = 1; i < s.x.length; i++) {
      const e = d + Math.hypot(s.x[i] - s.x[i - 1], s.y[i] - s.y[i - 1]);
      if (e > to) break;
      if (e > from || (from === 0 && d === 0)) {
        // the ink pools where the pen rests (both ends) and thins as the nib runs dry
        const u = (d - s.start) / (s.len || 1);
        const pool = Math.max(0, 1 - Math.min(u, 1 - u) * 9);
        const k = Math.min(1, Math.max(0, s.load * 0.72 + 0.2 * Math.sin(d * 0.021 / L.unit) + 0.3 * pool));
        ctx.strokeStyle = `rgb(${Math.round(pale[0] + (full[0] - pale[0]) * k)},${Math.round(pale[1] + (full[1] - pale[1]) * k)},${Math.round(pale[2] + (full[2] - pale[2]) * k)})`;
        ctx.lineWidth = Math.max(0.55, (s.w[i] + 0.1 * pool) * nib * L.unit);
        ctx.beginPath(); ctx.moveTo(s.x[i - 1], s.y[i - 1]); ctx.lineTo(s.x[i], s.y[i]); ctx.stroke();
      }
      d = e;
    }
  }
}
