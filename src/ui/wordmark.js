// The name of the game in the writer's best hand: original lettering, drawn as pen
// paths and inked with a swelling nib. Each stroke is a filled outline revealed by a
// mask that follows the pen, so the title writes itself on. Built once, as an SVG string.
import { parseStroke, flatten, pressure } from './hand.js';

// same units as hand.js (x-height 10, y up); the final e lets go of the page
const PAPER = [
  // P: stem with a small foot, then the bowl sweeping in from the left
  '7.6,25.5 6.9,15 5.4,3 3.2,-1.6 .2,-1.4 -.8,1',
  '-3.6,17.6 -3.2,22.6 2,27.2 10,28.6 17,25.4 17.6,18.6 13,13.4 7.6,12.4 5.4,14',
  // a p e
  '26,8.4 23.6,9.9 20.4,8.6 18.4,4.8 19,1.2 21.2,0 23.8,1.8 25.6,5.6 26.4,9.5^ 25.7,4 26,1 27.4,.1 29.6,2 32.6,9.6^ 32,1 31,-9.4 30.4,-11.6^ 31.8,1 33.4,7.6 36.4,9.9 39.6,8.4 40.2,4.4 38.4,1 35.8,.2 33.6,1.4^ 36.4,.1 40.4,.4 44.4,3.4 48.4,6.6 49.2,9 47.4,10 44.8,8.2 43.8,4.2 45.2,.7 48.2,-.1 51.6,2.4 54.4,7 55.6,10.8^ 56.2,9 58.8,9.2 60.2,8.4 59.4,4.4 59.5,1.2 61.2,0 64,1.4 66.4,3.8',
];
const PLANE = [
  '7.6,25.5 6.9,15 5.4,3 3.2,-1.6 .2,-1.4 -.8,1',
  '-3.6,17.6 -3.2,22.6 2,27.2 10,28.6 17,25.4 17.6,18.6 13,13.4 7.6,12.4 5.4,14',
  // l a
  '17,1.6 20.4,6 24.4,15.4 25.2,21.8 23.4,23.6 21.4,20 20.6,10 20.8,2.4 22.4,0 25,1.4',
  // a n e, and away
  '34.8,8.4 32.4,9.9 29.2,8.6 27.2,4.8 27.8,1.2 30,0 32.6,1.8 34.4,5.6 35.2,9.5^ 34.5,4 34.8,1 36.2,.1 38.4,2 41.4,9.4^ 41.2,4 40.8,0^ 41.8,5 44.2,8.8 47,9.9 48.6,7.8 48.2,3.4 48.8,.6 50.6,.2 53,2.2 57.6,6.4 58.6,9 56.8,10 54.2,7.8 53.2,4 54.6,.6 58,-.2 63,2.2 70,6.6 78,10.4 85,14.6',
];
const SLANT = 0.24;
const GLOW = 12; // units of shade around a word (the canvas overhangs it by this much: see .pp-glow)
const f1 = (v) => v.toFixed(1);

/** Round the path between its corners, so no control point shows as a kink. */
function ease(X, Y) {
  const n = X.length, hold = new Uint8Array(n);
  for (let i = 1; i < n - 1; i++) hold[i] = (X[i] - X[i - 1]) * (X[i + 1] - X[i]) + (Y[i] - Y[i - 1]) * (Y[i + 1] - Y[i]) < 0 ? 1 : 0;
  for (let p = 0; p < 16; p++) {
    let px = X[0], py = Y[0];
    for (let i = 1; i < n - 1; i++) {
      const x = X[i], y = Y[i];
      if (!hold[i]) { X[i] = (px + 2 * x + X[i + 1]) / 4; Y[i] = (py + 2 * y + Y[i + 1]) / 4; }
      px = x; py = y;
    }
  }
}

function outline(X, Y, wd, i0, i1) {
  const L = [], R = [];
  const at = (x, y) => `${f1(x * 10)} ${f1(y * 10)}`;
  let r0 = 0, r1 = 0;
  for (let i = i0; i <= i1; i++) {
    const a = Math.max(i0, i - 1), b = Math.min(i1, i + 1);
    const dx = X[b] - X[a], dy = Y[b] - Y[a], l = Math.hypot(dx, dy) || 1, r = wd[i] * 0.62;
    L.push(at(X[i] - (dy / l) * r, Y[i] + (dx / l) * r));
    R.push(at(X[i] + (dy / l) * r, Y[i] - (dx / l) * r));
    if (i === i0) r0 = r;
    r1 = r;
  }
  const cap = (r) => `A${f1(r * 10)} ${f1(r * 10)} 0 0 0 `;
  return `<path d="M${L.join('L')}${cap(r1)}${R.reverse().join('L')}${cap(r0)}${L[0]}Z"/>`;
}

function word(name, strokes, id, t0, [x0, y0, w, h], speed) {
  let defs = '', body = '', all = '', t = t0;
  strokes.forEach((s, k) => {
    const p = flatten(parseStroke(s), 0.55);
    const wd = pressure(p.x, p.y, { thin: 0.34, thick: 1.5, taper: 5 });
    const X = p.x.map((x, i) => x + p.y[i] * SLANT), Y = p.y.map((y) => -y);
    const n = X.length;
    ease(X, Y);
    let len = 0, mid = '', shapes = '';
    // outline each run between corners on its own: a normal cannot turn a corner
    let i0 = 0;
    for (let i = 1; i < n; i++) {
      len += Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]);
      const turn = i < n - 1 && (X[i] - X[i - 1]) * (X[i + 1] - X[i]) + (Y[i] - Y[i - 1]) * (Y[i + 1] - Y[i]) < 0;
      if (turn || i === n - 1) { shapes += outline(X, Y, wd, i0, i); i0 = i; }
    }
    for (let i = 0; i < n; i++) mid += `${i ? 'L' : 'M'}${f1(X[i] * 10)} ${f1(Y[i] * 10)}`;
    const dur = Math.max(0.28, len / speed), m = `${id}${k}`;
    defs += `<mask id="${m}" maskUnits="userSpaceOnUse" x="${x0 * 10}" y="${y0 * 10}" width="${w * 10}" height="${h * 10}">`
      + `<path class="pp-pen" d="${mid}" pathLength="1" style="animation-duration:${dur.toFixed(2)}s;animation-delay:${t.toFixed(2)}s"/></mask>`;
    all += shapes.replace(/<path d="|"\/>/g, ' ');
    body += `<g mask="url(#${m})">${shapes}</g>`;
    t += dur + 0.08;
  });
  const svg = `<span class="pp-word pp-word-${name}"><canvas class="pp-glow" data-w="${name}"></canvas><svg viewBox="${[x0, y0, w, h].map((v) => v * 10).join(' ')}" aria-hidden="true" focusable="false">`
    + `<defs>${defs}</defs><g fill="currentColor">${body}</g>`;
  return { svg, end: t, all, box: [x0, y0, w, h] };
}

let cache = null;
/** => {html, seconds}: two SVG words (they wrap on narrow screens) and how long the writing takes. */
export function wordmark() {
  if (cache) return cache;
  const a = word('paper', PAPER, 'ppa', 0.5, [-5, -31, 73, 45], 125);
  const b = word('plane', PLANE, 'ppb', a.end + 0.1, [-5, -31, 101, 45], 125);
  // at the end of the last stroke: the plane it was all written for
  const plane = `<g class="pp-dart" style="animation-delay:${(b.end - 0.15).toFixed(2)}s"><g transform="translate(884 -158) rotate(-24) scale(1.06)">`
    + '<path d="M-28 -9 62 -20-4 8Z" fill="currentColor"/><path d="M-4 8 62 -20 14 24 2 13Z" fill="currentColor" opacity=".72"/><path d="M-4 8 62 -20 2 13-2 26Z" fill="#6b4a35" opacity=".5"/></g></g>';
  // a soft shade behind the lettering, blurred once here instead of by a live filter
  const glow = (cv) => {
    const { all, box: [x0, y0, w, h] } = cv.dataset.w === 'paper' ? a : b;
    const k = 3, M = GLOW;
    cv.width = (w + 2 * M) * k; cv.height = (h + 2 * M) * k;
    const g = cv.getContext('2d'), far = 4000, p = new Path2D(all);
    for (const [blur, alpha] of [[34, 0.42], [12, 0.38]]) {
      g.setTransform(k / 10, 0, 0, k / 10, (M - x0) * k - far, (M - y0) * k); // drawn off the canvas; only its shadow lands on it
      g.shadowOffsetX = far; g.shadowOffsetY = 0.9 * k; g.shadowBlur = blur; g.shadowColor = `rgba(58,28,12,${alpha})`;
      g.fill(p);
    }
  };
  cache = { html: `${a.svg}</svg></span>${b.svg}${plane}</svg></span>`, seconds: b.end, glow };
  return cache;
}
