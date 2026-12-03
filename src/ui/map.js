// Paper map: a small hand-drawn map, ink on folded paper, in the lower-left
// corner. 2D canvas only (no WebGL draw calls). See mapCore.js for the pure parts.
//
//   createPaperMap(root) => { update(frame), show(), hide(), resize() }
//   frame = { position, velocity?, heading?, s, lateral?, palette, flying, herPos, restAt?, winds? }
//   (restAt {x, z, heading?}: where the next flight starts; off flight the ink is
//   re-cut there ahead of time. Default: the launch handover.
//   winds: the world's live WindSource[] (world.getWindSources()), inked as the air.)
//
// Layers, composed at <= 20 Hz and only when something moved meaningfully:
//   paper   (baked per size / palette step): deckled sheet, drop shadow, grain, mottling
//   ink     (baked per ~100 m of travel / palette step): blocks, river, park, plaza, world-aligned
//           -> drawn rotated so the heading is up, multiplied into the paper
//   air     (each redraw): the wind, hand-inked and drifting gently (streams, thermals,
//           crosswinds, downdrafts in view; faded with distance, strong ones darker)
//   marks   (each redraw): her sealed envelope (or an edge pointer toward her), the plane glyph
//   crease  (baked per size): the fold cross and a soft edge tone, over everything
// update() itself never allocates; bakes do (rarely). The ink is baked into a
// back buffer a little at a time (<= BAKE_BUDGET ms per frame), ahead of need
// (centred ahead of the plane along its heading), and swapped in when done.
import { pathPoint, projectToPath } from '../core/path.js';
import {
  MAP, worldToMap, edgePlacement, createVisibility, nextCornerAhead, wrapAngle,
  headingFromVelocity, inkColors, extractAreaSteps, inkTarget, needsRecut, hash01,
  selectWinds, polyLength, polyAt, mapOpacity, duskOf,
} from './mapCore.js';

const DRAW_INTERVAL = 50;   // ms: at most 20 Hz
const BAKE_BUDGET = 0.7;    // ms of ink baking per frame (a step may overrun a little)
const PAD = 7;              // css px around the sheet for its shadow
// where the launch hands over (story/launch.js: 15.5 m out of the window, facing -Z)
const REST = { x: 0, z: -15.5, heading: 0 };
const NO_DASH = [];
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

export function createPaperMap(root) {
  const el = document.createElement('div');
  el.className = 'pp-layer pp-map';
  el.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  el.appendChild(canvas);
  root.appendChild(el);
  const ctx = canvas.getContext('2d');

  // sizes (css px) and device ratio
  let css = 0, dpr = 1, W = 0, sheet = 0, half = 0;
  let sheetPath = null;
  const paperCv = document.createElement('canvas');
  const creaseCv = document.createElement('canvas');
  // ink double buffer: {cv, cx, cz (world centre), ppm (device px per metre), N, bucket}
  const newBuf = () => ({ cv: document.createElement('canvas'), cx: NaN, cz: NaN, ppm: 1, N: 0, bucket: -1 });
  let front = newBuf(), back = newBuf();
  let job = null, jobBucket = 0;
  const jobAt = { x: NaN, z: NaN };
  let paperBucket = -1;
  const col = inkColors(0);
  // colour strings for the per-redraw marks, rebuilt only when the colours step
  const sty = {};
  const restyle = () => {
    sty.paper = rgba(col.paper, 1);
    sty.halo = rgba(col.paper, 0.75);
    sty.wind = rgba(col.wind, 1); sty.lift = rgba(col.lift, 1); sty.sink = rgba(col.sink, 1);
    sty.wingL = rgba(col.ink, 0.92); sty.wingR = rgba(col.ink, 0.66); sty.keel = rgba(col.paper, 0.85);
    sty.envInk = rgba(col.ink, 0.85); sty.seal = rgba(col.seal, 1); sty.chevron = rgba(col.seal, 0.95);
  };
  restyle();

  // live state
  const vis = createVisibility();
  let shown = false;
  let heading = 0, smoothHeading = 0, haveHeading = false;
  let span = MAP.span;
  let lastT = 0, lastDraw = -1e9;
  let bucket = 0;
  const last = { x: NaN, z: NaN, h: NaN, span: NaN, hx: NaN, hz: NaN, bucket: -1, w: 0 };
  let lastOpacity = -1;
  let dirty = true;
  const _m = { x: 0, y: 0 };
  const _e = { x: 0, y: 0, inside: true, angle: 0 };
  const _c = { x: 0, z: 0 };
  const _a = { x: 0, z: 0, dx: 0, dz: -1 };
  const _m2 = { x: 0, y: 0 };
  const picks = [];      // reusable {w, a, e} records (selectWinds)
  const lens = new WeakMap(); // stream polyline lengths (sources are immutable once placed)
  // dash patterns, rebuilt on resize (setLineDash keeps a copy; no per-draw arrays)
  let dashFlow = [3, 6], dashSink = [1, 2.2];
  let nightK = 1;       // stroke weight of the air (1 by day)
  let airCount = 0;     // wind sources inked on the last redraw (they animate: keep redrawing)
  const _p = pathPoint(0);
  const _q = pathPoint(0);

  // ------------------------------------------------------------ paper bake
  function deckledPath(x0, y0, size, r, seed) {
    const p = new Path2D();
    const step = 3 * dpr, amp = 0.45 * dpr;
    const n = Math.max(4, Math.round((size - 2 * r) / step));
    const edge = (k, t) => (hash01(seed, k, Math.round(t * 1000)) * 2 - 1) * amp;
    p.moveTo(x0 + r, y0 + edge(0, 0));
    for (let s = 1; s <= n; s++) p.lineTo(x0 + r + (size - 2 * r) * (s / n), y0 + edge(0, s / n));
    p.quadraticCurveTo(x0 + size, y0, x0 + size + edge(1, 0), y0 + r);
    for (let s = 1; s <= n; s++) p.lineTo(x0 + size + edge(1, s / n), y0 + r + (size - 2 * r) * (s / n));
    p.quadraticCurveTo(x0 + size, y0 + size, x0 + size - r, y0 + size + edge(2, 0));
    for (let s = 1; s <= n; s++) p.lineTo(x0 + size - r - (size - 2 * r) * (s / n), y0 + size + edge(2, s / n));
    p.quadraticCurveTo(x0, y0 + size, x0 + edge(3, 0), y0 + size - r);
    for (let s = 1; s <= n; s++) p.lineTo(x0 + edge(3, s / n), y0 + size - r - (size - 2 * r) * (s / n));
    p.quadraticCurveTo(x0, y0, x0 + r, y0);
    p.closePath();
    return p;
  }

  let grainCv = null;
  function bakeGrain() {
    grainCv = document.createElement('canvas');
    grainCv.width = grainCv.height = W;
    const g = grainCv.getContext('2d');
    // soft mottling: a tiny noise field scaled up smoothly
    const m = document.createElement('canvas');
    m.width = m.height = 14;
    const mg = m.getContext('2d');
    const md = mg.createImageData(14, 14);
    for (let i = 0; i < 14 * 14; i++) {
      const v = hash01(i, 3, 17);
      md.data[i * 4] = 120; md.data[i * 4 + 1] = 90; md.data[i * 4 + 2] = 60;
      md.data[i * 4 + 3] = Math.round(v * 26);
    }
    mg.putImageData(md, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(m, 0, 0, W, W);
    // fine grain
    const id = g.getImageData(0, 0, W, W);
    const d = id.data;
    for (let i = 0; i < W * W; i++) {
      const v = hash01(i, 11, 5);
      if (v < 0.5) continue;
      const dark = v > 0.82;
      const a = dark ? (v - 0.82) * 90 : (v - 0.5) * 22;
      const o = i * 4;
      const t = a / 255, keep = d[o + 3] / 255;
      const na = t + keep * (1 - t);
      if (na <= 0) continue;
      const cr = dark ? 90 : 255, cg = dark ? 70 : 250, cb = dark ? 50 : 240;
      d[o] = (cr * t + d[o] * keep * (1 - t)) / na;
      d[o + 1] = (cg * t + d[o + 1] * keep * (1 - t)) / na;
      d[o + 2] = (cb * t + d[o + 2] * keep * (1 - t)) / na;
      d[o + 3] = na * 255;
    }
    g.putImageData(id, 0, 0);
    // a few long paper fibres
    g.lineCap = 'round';
    for (let k = 0; k < 9; k++) {
      const x = hash01(k, 1, 41) * W, y = hash01(k, 2, 41) * W;
      const a = hash01(k, 3, 41) * Math.PI, L = (10 + hash01(k, 4, 41) * 20) * dpr;
      g.strokeStyle = `rgba(110,80,50,${0.05 + hash01(k, 5, 41) * 0.05})`;
      g.lineWidth = 0.5 * dpr;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a) * L * 0.5 + 2 * dpr, y + Math.sin(a) * L * 0.5, x + Math.cos(a) * L, y + Math.sin(a) * L);
      g.stroke();
    }
  }

  const shadowCv = document.createElement('canvas');
  function bakeShadow() {
    shadowCv.width = shadowCv.height = W;
    const g = shadowCv.getContext('2d');
    g.shadowColor = 'rgba(30,18,10,0.30)';
    g.shadowBlur = 7 * dpr;
    g.shadowOffsetY = 2 * dpr;
    g.fillStyle = 'rgb(236,226,206)';
    g.fill(sheetPath);
  }

  function bakePaper() {
    paperCv.width = paperCv.height = W;
    const g = paperCv.getContext('2d');
    g.clearRect(0, 0, W, W);
    const o = PAD * dpr;
    // colour-free tone over the paper fill (the fill itself follows the palette per draw)
    g.save();
    g.clip(sheetPath);
    // aged warmth toward the edges
    const rg = g.createRadialGradient(W / 2, W / 2, sheet * 0.2, W / 2, W / 2, sheet * 0.75);
    rg.addColorStop(0, 'rgba(255,255,255,0.18)');
    rg.addColorStop(1, 'rgba(150,108,72,0.14)');
    g.fillStyle = rg;
    g.fillRect(o, o, sheet, sheet);
    g.drawImage(grainCv, 0, 0);
    g.restore();
  }

  function bakeCrease() {
    creaseCv.width = creaseCv.height = W;
    const g = creaseCv.getContext('2d');
    g.clearRect(0, 0, W, W);
    g.save();
    g.clip(sheetPath);
    const o = PAD * dpr, m = W / 2;
    // the sheet was folded in four: each quarter tilts a little differently
    const tones = [0.035, 0.0, 0.0, 0.05]; // TL, TR, BL, BR (dark)
    for (let q = 0; q < 4; q++) {
      const x = q & 1 ? m : o, y = q & 2 ? m : o;
      if (tones[q] > 0) { g.fillStyle = `rgba(80,55,35,${tones[q]})`; g.fillRect(x, y, sheet / 2, sheet / 2); }
    }
    // valley folds: a soft shade on one side, a light ridge on the other
    const fold = (vertical) => {
      const w = 5 * dpr;
      const gr = vertical ? g.createLinearGradient(m - w, 0, m + w, 0) : g.createLinearGradient(0, m - w, 0, m + w);
      gr.addColorStop(0, 'rgba(80,55,35,0)');
      gr.addColorStop(0.42, 'rgba(80,55,35,0.10)');
      gr.addColorStop(0.5, 'rgba(70,48,30,0.16)');
      gr.addColorStop(0.56, 'rgba(255,255,255,0.32)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      if (vertical) g.fillRect(m - w, o, 2 * w, sheet); else g.fillRect(o, m - w, sheet, 2 * w);
    };
    fold(true);
    fold(false);
    // a worn spot where the folds cross
    const wg = g.createRadialGradient(m, m, 0, m, m, 6 * dpr);
    wg.addColorStop(0, 'rgba(255,255,255,0.25)');
    wg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = wg;
    g.fillRect(m - 6 * dpr, m - 6 * dpr, 12 * dpr, 12 * dpr);
    // a hair of ink-darkened edge
    g.lineWidth = 1.4 * dpr;
    g.strokeStyle = 'rgba(90,60,40,0.16)';
    g.stroke(sheetPath);
    g.restore();
  }

  // -------------------------------------------------------------- ink bake
  // A bake is a generator: it yields between small units of work so it can be
  // spread over frames (<= BAKE_BUDGET ms each) into the back buffer.
  function* inkJob(buf, cx, cz) {
    const R = MAP.cacheRadius;
    // cut the geometry first (classification is the cold, costly part): one block per step
    const steps = extractAreaSteps(cx, cz, R);
    let st;
    while (!(st = steps.next()).done) yield;
    const A = st.value;
    const k = (sheet / MAP.span) * 1.0; // the closest zoom, 1:1
    const N = Math.ceil(2 * R * k);
    if (buf.cv.width !== N) { buf.cv.width = N; buf.cv.height = N; }
    const g = buf.cv.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, N, N);
    g.setTransform(k, 0, 0, k, N / 2 - cx * k, N / 2 - cz * k); // world metres -> ink px
    const px = 1 / k * dpr;   // one css px, in metres
    yield;
    g.lineCap = 'round';
    g.lineJoin = 'round';

    // river: a soft wash with darker banks and a few ripples
    if (A.river) {
      const r = A.river;
      const bank = (z, side, salt) => {
        g.moveTo(r.x0, z);
        for (let x = Math.floor(r.x0 / 12) * 12; x <= r.x1 + 12; x += 12) {
          g.lineTo(x, z + (hash01(Math.round(x), salt, 61) * 2 - 1) * 0.9 * side);
        }
      };
      g.beginPath();
      bank(r.z0, -1, 1);
      g.lineTo(r.x1 + 12, r.z1);
      for (let x = Math.ceil((r.x1 + 12) / 12) * 12; x >= r.x0 - 12; x -= 12) g.lineTo(x, r.z1 + (hash01(Math.round(x), 2, 61) * 2 - 1) * 0.9);
      g.closePath();
      g.fillStyle = rgba(col.river, 0.34);
      g.fill();
      g.fillStyle = rgba(col.river, 0.14);
      g.fillRect(r.x0, r.z0 + 6, r.x1 - r.x0, r.z1 - r.z0 - 12);
      g.beginPath(); bank(r.z0, -1, 1); g.strokeStyle = rgba(col.river, 0.75); g.lineWidth = 0.8 * px; g.stroke();
      g.beginPath(); bank(r.z1, 1, 2); g.stroke();
      // ripples: tiny short dashes, sparse
      g.strokeStyle = rgba(col.river, 0.55);
      g.lineWidth = 0.6 * px;
      g.beginPath();
      for (let x = Math.floor(r.x0 / 23) * 23; x < r.x1; x += 23) {
        const h = hash01(Math.round(x), 9, 77);
        if (h < 0.45) continue;
        const z = r.z0 + 6 + h * (r.z1 - r.z0 - 12), L = 3 + h * 4;
        g.moveTo(x, z); g.quadraticCurveTo(x + L / 2, z - 0.8, x + L, z);
      }
      g.stroke();
      yield;
    }

    // park: a faint green wash, little round trees, the fountain
    for (const p of A.parks) {
      g.fillStyle = rgba(col.park, 0.26);
      g.beginPath();
      g.roundRect?.(p.x0 + 1, p.z0 + 1, p.x1 - p.x0 - 2, p.z1 - p.z0 - 2, 4) ?? g.rect(p.x0, p.z0, p.x1 - p.x0, p.z1 - p.z0);
      g.fill();
      g.fillStyle = rgba(col.park, 0.42);
      g.strokeStyle = rgba(col.ink, 0.32);
      g.lineWidth = 0.55 * px;
      for (let t = 0; t < p.trees.length; t += 3) {
        g.beginPath();
        g.arc(p.trees[t], p.trees[t + 1], p.trees[t + 2], 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      // a winding path through the lawn
      g.strokeStyle = rgba(col.ink, 0.18);
      g.setLineDash([2.5, 2.5]);
      g.beginPath();
      g.moveTo(p.x0 + 3, (p.z0 + p.z1) / 2 + (hash01(p.i, p.j, 5) - 0.5) * 20);
      g.bezierCurveTo((p.x0 * 2 + p.x1) / 3, p.z0 + 8, (p.x0 + p.x1 * 2) / 3, p.z1 - 8, p.x1 - 3, (p.z0 + p.z1) / 2 + (hash01(p.i, p.j, 6) - 0.5) * 20);
      g.stroke();
      g.setLineDash([]);
      yield;
    }
    if (A.pond) {
      // the park's pond: a soft water wash, an inked, slightly uneven edge
      const f = A.pond;
      g.fillStyle = rgba(col.river, 0.4);
      g.strokeStyle = rgba(col.ink, 0.45);
      g.lineWidth = 0.6 * px;
      g.beginPath(); g.ellipse(f.x, f.z, f.r * 1.05, f.r * 0.95, 0.4, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    if (A.fountain) {
      const f = A.fountain;
      g.fillStyle = rgba(col.river, 0.45);
      g.strokeStyle = rgba(col.ink, 0.55);
      g.lineWidth = 0.6 * px;
      g.beginPath(); g.arc(f.x, f.z, f.r, 0, Math.PI * 2); g.fill(); g.stroke();
    }

    // her plaza: a warm wash with a ring of trees
    if (A.plaza) {
      const p = A.plaza, mx = (p.x0 + p.x1) / 2, mz = (p.z0 + p.z1) / 2;
      g.fillStyle = rgba(col.seal, 0.08);
      g.beginPath(); g.roundRect?.(p.x0, p.z0, p.x1 - p.x0, p.z1 - p.z0, 8) ?? g.rect(p.x0, p.z0, p.x1 - p.x0, p.z1 - p.z0); g.fill();
      g.strokeStyle = rgba(col.ink, 0.3);
      g.lineWidth = 0.6 * px;
      g.setLineDash([1.5, 3]);
      g.beginPath(); g.ellipse(mx, mz, (p.x1 - p.x0) * 0.32, (p.z1 - p.z0) * 0.32, 0, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
    }

    // faint watercolour tints, slightly off-register like a hand-coloured map
    const Wa = A.washes;
    for (let e = 0; e < Wa.length; e += 6) {
      const x0 = Wa[e], z0 = Wa[e + 1], x1 = Wa[e + 2], z1 = Wa[e + 3];
      const ox = (hash01(Math.round(x0), Math.round(z0), 3) - 0.5) * 3, oz = (hash01(Math.round(x0), Math.round(z0), 4) - 0.5) * 3;
      g.fillStyle = rgba(col.tints[Wa[e + 4]], Wa[e + 5]);
      g.beginPath();
      g.roundRect?.(x0 + 2 + ox, z0 + 2 + oz, x1 - x0 - 4, z1 - z0 - 4, 3) ?? g.rect(x0 + 2, z0 + 2, x1 - x0 - 4, z1 - z0 - 4);
      g.fill();
      if (e % 60 === 54) yield;
    }
    yield;

    // the lightest hatch on a few blocks
    g.strokeStyle = rgba(col.ink, 0.075);
    g.lineWidth = 0.6 * px;
    for (const h of A.hatch) {
      g.save();
      g.beginPath(); g.rect(h.x0 + 2, h.z0 + 2, h.x1 - h.x0 - 4, h.z1 - h.z0 - 4); g.clip();
      g.beginPath();
      const span = (h.x1 - h.x0) + (h.z1 - h.z0);
      for (let d = 0; d < span; d += 7) { g.moveTo(h.x0 + d, h.z0); g.lineTo(h.x0 + d - (h.z1 - h.z0), h.z1); }
      g.stroke();
      g.restore();
      yield;
    }

    // block outlines: the streets, sketched
    const E = A.edges;
    for (const pass of [1, 0.55]) {
      g.strokeStyle = rgba(col.ink, pass === 1 ? 0.86 : 0.4);
      g.lineWidth = (pass === 1 ? 0.9 : 0.7) * px;
      g.beginPath();
      let n = 0;
      for (let e = 0; e < E.length; e += 7) {
        if (E[e + 6] !== pass) continue;
        g.moveTo(E[e], E[e + 1]);
        g.quadraticCurveTo(E[e + 2], E[e + 3], E[e + 4], E[e + 5]);
        if (++n % 60 === 0) { g.stroke(); yield; g.beginPath(); }
      }
      g.stroke();
      yield;
    }

    // bridges: two deck lines across the water, small wing ticks
    g.strokeStyle = rgba(col.ink, 0.72);
    g.lineWidth = 0.8 * px;
    g.beginPath();
    for (const b of A.bridges) {
      for (const sd of [-1, 1]) {
        const x = b.x + sd * b.half;
        g.moveTo(x, b.z0); g.quadraticCurveTo(x + sd * 1.2, (b.z0 + b.z1) / 2, x, b.z1);
        g.moveTo(x, b.z0); g.lineTo(x + sd * 2.5, b.z0 - 2.5);
        g.moveTo(x, b.z1); g.lineTo(x + sd * 2.5, b.z1 + 2.5);
      }
    }
    g.stroke();
    buf.cx = cx; buf.cz = cz; buf.ppm = k; buf.N = N;
  }

  // ------------------------------------------------------------ marks
  function planeGlyph(g, rot) {
    const u = dpr * 1.15;
    g.save();
    g.translate(W / 2, W / 2);
    g.rotate(rot);
    // soft paper halo so it reads on any street
    g.fillStyle = sty.halo;
    g.beginPath(); g.arc(0, 0.5 * u, 6.5 * u, 0, Math.PI * 2); g.fill();
    // folded dart: two wings meeting at the keel
    g.lineJoin = 'round';
    g.fillStyle = sty.wingL;
    g.beginPath();
    g.moveTo(0, -6 * u); g.lineTo(-4.4 * u, 4.6 * u); g.lineTo(0, 2.6 * u); g.closePath();
    g.fill();
    g.fillStyle = sty.wingR;
    g.beginPath();
    g.moveTo(0, -6 * u); g.lineTo(4.4 * u, 4.6 * u); g.lineTo(0, 2.6 * u); g.closePath();
    g.fill();
    g.strokeStyle = sty.keel;
    g.lineWidth = 0.6 * u;
    g.beginPath(); g.moveTo(0, -5.2 * u); g.lineTo(0, 2.4 * u); g.stroke();
    g.restore();
  }

  function envelope(g, x, y, scale, alpha) {
    const u = dpr * scale;
    const w = 10 * u, h = 7 * u;
    g.save();
    g.translate(x, y);
    g.rotate(-0.06);
    g.globalAlpha = alpha;
    g.shadowColor = 'rgba(40,25,15,0.25)';
    g.shadowBlur = 2.5 * dpr;
    g.shadowOffsetY = 0.6 * dpr;
    g.fillStyle = 'rgb(255,250,240)';
    g.fillRect(-w / 2, -h / 2, w, h);
    g.shadowColor = 'transparent';
    g.strokeStyle = sty.envInk;
    g.lineWidth = 0.7 * dpr;
    g.strokeRect(-w / 2, -h / 2, w, h);
    g.beginPath(); g.moveTo(-w / 2, -h / 2); g.lineTo(0, h * 0.12); g.lineTo(w / 2, -h / 2); g.stroke();
    g.fillStyle = sty.seal;
    g.beginPath(); g.arc(0, h * 0.12, 1.7 * u, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  function edgeChevron(g, x, y, angle) {
    const u = dpr;
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.strokeStyle = sty.chevron;
    g.lineWidth = 1.1 * u;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath(); g.moveTo(-2.6 * u, -6.2 * u); g.lineTo(0, -8.8 * u); g.lineTo(2.6 * u, -6.2 * u); g.stroke();
    g.restore();
  }

  // ------------------------------------------------------------ the air
  // Each redraw (<= 20 Hz), straight onto the map in heading-up pixels. Every
  // style is a prebuilt string and every alpha goes through globalAlpha: no
  // allocations. Sizes have a floor in css px so a small source still reads.
  const TAU = Math.PI * 2;
  const frac = (v) => v - Math.floor(v);
  function toMap(x, z, px, pz, ppm, out) {
    worldToMap(x, z, px, pz, smoothHeading, ppm, out);
    out.x += W / 2; out.y += W / 2;
    return out;
  }
  function chevron(g, x, y, ux, uy, size) {
    // a small open arrowhead pointing along (ux, uy)
    const bx = x - ux * size, by = y - uy * size;
    const nx = -uy * size * 0.62, ny = ux * size * 0.62;
    g.moveTo(bx + nx, by + ny); g.lineTo(x, y); g.lineTo(bx - nx, by - ny);
  }
  function drawStream(g, w, a, e, px, pz, ppm, t) {
    const P = w.points;
    if (!P || P.length < 2) return;
    let L = lens.get(w);
    if (L === undefined) { L = polyLength(P); lens.set(w, L); }
    if (!(L > 1)) return;
    // the body of the air: a soft wide wash as wide as the stream (min 2.5 css px)
    g.beginPath();
    for (let k = 0; k < P.length; k++) {
      toMap(P[k].x, P[k].z, px, pz, ppm, _m2);
      if (k) g.lineTo(_m2.x, _m2.y); else g.moveTo(_m2.x, _m2.y);
    }
    g.strokeStyle = sty.wind;
    g.globalAlpha = a * (0.07 + 0.07 * e);
    g.lineWidth = Math.min(8 * dpr, Math.max(2.5 * dpr, w.radius * 1.3 * ppm));
    g.stroke();
    // flowing ink: dashes drifting downstream, faster when strong
    g.globalAlpha = a * (0.45 + 0.45 * e);
    g.lineWidth = (0.75 + 0.55 * e) * dpr * nightK;
    g.setLineDash(dashFlow);
    g.lineDashOffset = -t * (5 + 9 * e) * dpr;
    g.stroke();
    g.setLineDash(NO_DASH);
    g.lineDashOffset = 0;
    // arrowheads riding the stream, fading in and out at its ends
    const sp = 46, n = Math.max(1, Math.floor(L / sp));
    const drift = t * (3 + 5 * e);
    g.lineWidth = (0.8 + 0.4 * e) * dpr * nightK;
    for (let k = 0; k < n; k++) {
      const d = frac((k * sp + drift) / (n * sp)) * L;
      const fade = Math.sin(Math.PI * (d / L));
      if (fade < 0.05) continue;
      polyAt(P, d, _a);
      toMap(_a.x, _a.z, px, pz, ppm, _m2);
      toMap(_a.x + _a.dx, _a.z + _a.dz, px, pz, ppm, _m);
      let ux = _m.x - _m2.x, uy = _m.y - _m2.y;
      const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
      g.globalAlpha = a * fade * (0.55 + 0.4 * e);
      g.beginPath();
      chevron(g, _m2.x, _m2.y, ux, uy, (2.2 + 1.2 * e) * dpr);
      g.stroke();
    }
  }
  function drawThermal(g, w, a, e, px, pz, ppm, t) {
    const c = w.center;
    toMap(c.x, c.z, px, pz, ppm, _m2);
    // a roof's warm air is a lesser mark than a street's, park's or her plaza's
    const roof = w.kind === 'roof';
    const R = Math.max((roof ? 2.8 : 3.6) * dpr, w.radius * ppm * (roof ? 0.8 : 1));
    // a warm wash where the air rises
    g.fillStyle = sty.lift;
    if (!roof) {
      g.globalAlpha = a * (0.07 + 0.08 * e);
      g.beginPath(); g.arc(_m2.x, _m2.y, R, 0, TAU); g.fill();
    }
    // rings rising out of it: born small at the core, widening and fading
    g.strokeStyle = sty.lift;
    g.lineWidth = (0.65 + 0.4 * e) * dpr * nightK;
    const rate = 0.22 + 0.18 * e;
    if (roof) a *= 0.75;
    for (let k = 0, nr = roof ? 2 : 3; k < nr; k++) {
      const f = frac(t * rate + k / nr + (c.x * 0.013 + c.z * 0.007));
      g.globalAlpha = a * (1 - f) * Math.min(1, f * 5) * (0.6 + 0.4 * e);
      g.beginPath(); g.arc(_m2.x, _m2.y, R * (0.25 + 0.85 * f), 0, TAU); g.stroke();
    }
    // the core
    g.fillStyle = sty.lift;
    g.globalAlpha = a * (0.55 + 0.4 * e);
    g.beginPath(); g.arc(_m2.x, _m2.y, (0.8 + 0.5 * e) * dpr, 0, TAU); g.fill();
  }
  function drawCross(g, w, a, e, px, pz, ppm, t) {
    const c = w.center, D = w.dir, H = w.halfSize;
    if (!D || !H) return;
    const dl = Math.hypot(D.x, D.z) || 1, dx = D.x / dl, dz = D.z / dl;
    const half = Math.abs(H.x * dx) + Math.abs(H.z * dz); // m along the wind
    const arrow = Math.max(12, 5 * dpr / ppm);            // m (min 5 css px)
    const run = Math.max(0, half - arrow / 2);
    g.strokeStyle = sty.wind;
    g.lineWidth = (0.8 + 0.4 * e) * dpr * nightK;
    for (let k = 0; k < 2; k++) {
      const f = frac(t * (0.18 + 0.14 * e) + k / 2 + c.x * 0.011);
      const along = (f * 2 - 1) * run;
      const hx = c.x + dx * (along + arrow / 2), hz = c.z + dz * (along + arrow / 2);
      toMap(c.x + dx * (along - arrow / 2), c.z + dz * (along - arrow / 2), px, pz, ppm, _m);
      toMap(hx, hz, px, pz, ppm, _m2);
      let ux = _m2.x - _m.x, uy = _m2.y - _m.y;
      const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
      g.globalAlpha = a * Math.sin(Math.PI * f) * (0.5 + 0.45 * e);
      g.beginPath();
      g.moveTo(_m.x, _m.y); g.lineTo(_m2.x, _m2.y);
      chevron(g, _m2.x, _m2.y, ux, uy, (2.2 + 1.0 * e) * dpr);
      g.stroke();
    }
  }
  function drawDowndraft(g, w, a, e, px, pz, ppm) {
    const c = w.center;
    toMap(c.x, c.z, px, pz, ppm, _m2);
    const R = Math.max(4 * dpr, w.radius * ppm);
    g.strokeStyle = sty.sink;
    g.lineWidth = 0.6 * dpr * nightK;
    g.globalAlpha = a * (0.35 + 0.3 * e);
    g.setLineDash(dashSink);
    g.beginPath(); g.arc(_m2.x, _m2.y, R, 0, TAU); g.stroke();
    g.setLineDash(NO_DASH);
    // a light hatch inside, at a fixed slant on the paper
    g.globalAlpha = a * (0.25 + 0.25 * e);
    g.beginPath();
    for (let k = -2; k <= 2; k++) {
      const o = (k / 2.6) * R, h = Math.sqrt(Math.max(0, R * R - o * o)) * 0.85;
      // lines at 45 degrees: offset across (1, 1)/sqrt2, run along (1, -1)/sqrt2
      const ox = _m2.x + o * Math.SQRT1_2, oy = _m2.y + o * Math.SQRT1_2;
      g.moveTo(ox - h * Math.SQRT1_2, oy + h * Math.SQRT1_2);
      g.lineTo(ox + h * Math.SQRT1_2, oy - h * Math.SQRT1_2);
    }
    g.stroke();
  }
  /** The air around the plane at (px, pz). Returns how many sources were inked. */
  function drawWinds(g, winds, px, pz, ppm, t) {
    const n = selectWinds(winds, px, pz, span, picks);
    if (!n) return 0;
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // sinks and lift under the moving air
    for (let k = 0; k < n; k++) if (picks[k].w.type === 'downdraft') drawDowndraft(g, picks[k].w, picks[k].a, picks[k].e, px, pz, ppm);
    for (let k = 0; k < n; k++) if (picks[k].w.type === 'thermal') drawThermal(g, picks[k].w, picks[k].a, picks[k].e, px, pz, ppm, t);
    for (let k = 0; k < n; k++) if (picks[k].w.type === 'stream') drawStream(g, picks[k].w, picks[k].a, picks[k].e, px, pz, ppm, t);
    for (let k = 0; k < n; k++) if (picks[k].w.type === 'cross') drawCross(g, picks[k].w, picks[k].a, picks[k].e, px, pz, ppm, t);
    g.restore();
    g.globalAlpha = 1;
    return n;
  }

  // --------------------------------------------------------------- compose
  function draw(px, pz, herPos, winds, tSec) {
    const g = ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, W, W);
    g.drawImage(shadowCv, 0, 0); // a soft lift off the scene
    g.fillStyle = sty.paper;
    g.fill(sheetPath);
    g.drawImage(paperCv, 0, 0);  // grain and tone

    const ppm = sheet / span; // device px per metre now
    g.save();
    g.clip(sheetPath);
    // ink, heading-up, multiplied into the paper
    g.globalCompositeOperation = 'multiply';
    g.translate(W / 2, W / 2);
    g.rotate(-smoothHeading);
    if (front.N) {
      g.scale(ppm / front.ppm, ppm / front.ppm);
      g.translate(-(px - front.cx) * front.ppm - front.N / 2, -(pz - front.cz) * front.ppm - front.N / 2);
      g.imageSmoothingEnabled = true;
      g.drawImage(front.cv, 0, 0);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';

    // the air: where it carries, lifts, pushes and sinks
    airCount = winds ? drawWinds(g, winds, px, pz, ppm, tSec) : 0;
    g.globalAlpha = 1;
    g.restore();

    // her: a sealed envelope, or the same at the edge pointing her way
    if (herPos && Number.isFinite(herPos.x)) {
      worldToMap(herPos.x, herPos.z, px, pz, smoothHeading, ppm, _m);
      edgePlacement(_m.x, _m.y, sheet / 2, 10 * dpr, _e);
      if (_e.inside) envelope(g, W / 2 + _e.x, W / 2 + _e.y, 1, 1);
      else {
        envelope(g, W / 2 + _e.x, W / 2 + _e.y, 0.85, 0.95);
        edgeChevron(g, W / 2 + _e.x, W / 2 + _e.y, _e.angle);
      }
    }

    planeGlyph(g, wrapAngle(heading - smoothHeading));
    g.drawImage(creaseCv, 0, 0);
  }

  // ---------------------------------------------------------------- bakes
  function startBake(cx, cz) {
    job = inkJob(back, cx, cz);
    jobAt.x = cx; jobAt.z = cz; jobBucket = bucket;
  }
  /** Advance the pending ink bake by about `budget` ms; swap buffers when it finishes. */
  function pumpBake(budget) {
    if (!job) return;
    const t0 = performance.now();
    do {
      if (job.next().done) {
        job = null;
        back.bucket = jobBucket;
        const t = front; front = back; back = t;
        dirty = true;
        return;
      }
    } while (performance.now() - t0 < budget);
  }
  function bakeNow(cx, cz) { startBake(cx, cz); pumpBake(Infinity); }

  /**
   * Off flight (title, end card, cinematics): if the cut would not cover where
   * the next flight hands over (`restAt` {x, z, heading?}, default the launch
   * handover out of the window), start re-cutting it there now, in slices (I2),
   * so the first flight frame doesn't bake it synchronously.
   */
  function preBake(restAt) {
    if (job || !css) return;
    const rx = restAt?.x ?? REST.x, rz = restAt?.z ?? REST.z;
    if (Math.hypot(rx - front.cx, rz - front.cz) <= MAP.cacheRadius - MAP.viewReach) return;
    inkTarget(rx, rz, restAt?.heading ?? REST.heading, _c);
    startBake(_c.x, _c.z);
  }

  // ---------------------------------------------------------------- public
  function resize() {
    // clientWidth: the layout size (the bounding rect would include the CSS tilt)
    const size = Math.round(el.clientWidth || 0);
    const d = Math.min(2, window.devicePixelRatio || 1);
    if (!size || (size === css && d === dpr)) return;
    css = size; dpr = d;
    W = Math.round(css * dpr);
    canvas.width = canvas.height = W;
    canvas.style.width = canvas.style.height = `${css}px`;
    sheet = W - 2 * PAD * dpr;
    half = sheet / 2;
    sheetPath = deckledPath(PAD * dpr, PAD * dpr, sheet, 4 * dpr, 23);
    dashFlow = [3 * dpr, 6 * dpr]; dashSink = [1 * dpr, 2.2 * dpr];
    bakeGrain();
    bakeShadow();
    bakePaper();
    bakeCrease();
    paperBucket = bucket;
    // the ink scale follows the sheet: re-cut (in slices) around the same centre
    if (Number.isFinite(front.cx)) startBake(front.cx, front.cz); else job = null;
    front.N = 0; front.cx = NaN; // stale scale: drawn without ink until the re-cut swaps in
    dirty = true;
  }
  let resizeTimer = 0;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 150); };
  window.addEventListener('resize', onResize);

  function show() {
    if (shown) return;
    shown = true;
    el.classList.add('is-on'); // the element has long been laid out: no forced reflow needed
    if (!css) resize();
  }
  function hide() {
    if (!shown) return;
    shown = false;
    el.classList.remove('is-on');
    vis.reset();
    haveHeading = false;
  }

  function update(frame) {
    const now = performance.now();
    const dt = lastT ? Math.min(0.25, (now - lastT) / 1000) : 0;
    lastT = now;
    if (!frame || !frame.flying || !frame.position) { hide(); preBake(frame?.restAt); pumpBake(BAKE_BUDGET); return; }
    show();
    if (!css) { resize(); if (!css) return; }

    const pos = frame.position, s = Number.isFinite(frame.s) ? frame.s : 0;
    const her = frame.herPos ?? null;
    const winds = frame.winds ?? null;
    heading = Number.isFinite(frame.heading) ? frame.heading : headingFromVelocity(frame.velocity, heading);
    if (!haveHeading) { smoothHeading = heading; haveHeading = true; span = MAP.span; }
    else smoothHeading = wrapAngle(smoothHeading + wrapAngle(heading - smoothHeading) * (1 - Math.exp(-dt / 0.3)));

    // the guide's direction here (two reused points; no allocation)
    pathPoint(s, _p); pathPoint(s + 2, _q);
    const routeH = Math.atan2(_q.x - _p.x, -(_q.z - _p.z));
    // once she is reached (keep flying, no herPos) only the band edge still speaks
    const toCorner = her ? nextCornerAhead(s) : Infinity;
    const off = her ? wrapAngle(heading - routeH) : 0;
    let lateral = frame.lateral;
    if (!Number.isFinite(lateral)) lateral = now - lastDraw >= DRAW_INTERVAL ? projectToPath(pos, s).lateral : 0;
    const p = frame.palette?.progress;
    const o = mapOpacity(vis.step(dt, toCorner, off, lateral), p);
    // quantised write: at most ~55 style changes over a whole fade
    if (Math.abs(o - lastOpacity) >= 0.01 || (o !== lastOpacity && o === MAP.bright)) {
      lastOpacity = o; canvas.style.opacity = String(Math.round(o * 100) / 100);
    }

    const spanTarget = toCorner < 200 ? MAP.spanCorner : MAP.span;
    span += (spanTarget - span) * (1 - Math.exp(-dt / 1.2));

    // palette: ink and paper drift from golden to blue hour, in small steps
    bucket = Math.round((Number.isFinite(p) ? p : 0) * 20);

    // colours step: the paper and marks follow at once (no bake); the ink follows on its next cut
    if (bucket !== paperBucket) {
      inkColors(bucket / 20, col); restyle(); paperBucket = bucket; dirty = true;
      nightK = 1 + 0.4 * duskOf(bucket / 20); // deeper, slightly bolder air at night
    }

    // ink: keep a cut centred a little ahead of the plane; bake it in slices
    inkTarget(pos.x, pos.z, heading, _c);
    const cover = MAP.cacheRadius - MAP.viewReach; // how far the plane may stray from the centre
    if (!(Math.hypot(pos.x - front.cx, pos.z - front.cz) <= cover)) {
      bakeNow(_c.x, _c.z); // a jump (new run, ?start, keep flying): that frame is a rebuild anyway
    } else if (needsRecut(_c, front) || Math.abs(front.bucket - bucket) >= 2) {
      if (!job || needsRecut(_c, jobAt)) {
        startBake(_c.x, _c.z);
      }
    }
    pumpBake(BAKE_BUDGET);

    if (now - lastDraw < DRAW_INTERVAL) return;
    const ppmCss = sheet / span / dpr;
    const moved = Math.hypot(pos.x - last.x, pos.z - last.z) * ppmCss > 0.2
      || Math.abs(wrapAngle(smoothHeading - last.h)) > 0.003
      || Math.abs(wrapAngle(heading - smoothHeading - last.w)) > 0.01
      || Math.abs(span - last.span) > 0.3
      || (her ? her.x !== last.hx || her.z !== last.hz : !Number.isNaN(last.hx));
    // the air drifts: while any is inked the map keeps redrawing (still at <= 20 Hz)
    if (!dirty && !moved && !(airCount > 0 && winds)) return;
    lastDraw = now;
    dirty = false;
    last.x = pos.x; last.z = pos.z; last.h = smoothHeading; last.span = span;
    last.w = wrapAngle(heading - smoothHeading);
    last.hx = her ? her.x : NaN; last.hz = her ? her.z : NaN;
    draw(pos.x, pos.z, her, winds, now / 1000);
  }

  // Bake the paper and cut the ink where the launch hands over (the window, at
  // the origin, facing -Z) while the title is up, in idle slices, so the first
  // flight frame finds it ready.
  const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 50));
  let alive = true;
  const idlePump = (dl) => {
    if (!alive) return;
    pumpBake(Math.max(1, Math.min(8, dl?.timeRemaining?.() ?? 4)));
    if (job) idle(idlePump);
    else if (!shown) { draw(0, 0, null, null, 0); dirty = true; } // first composite (texture uploads) while hidden
  };
  idle(() => {
    if (!alive) return;
    resize();
    if (css && !front.N && !job) { inkTarget(0, 0, 0, _c); startBake(_c.x, _c.z); idle(idlePump); }
  });

  function destroy() {
    alive = false; job = null;
    clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    el.remove();
  }

  return {
    update, show, hide, resize, destroy, el,
    get opacity() { return lastOpacity; }, get half() { return half; }, get baking() { return !!job; }, get inkCentre() { return { x: front.cx, z: front.cz }; },
  };
}
