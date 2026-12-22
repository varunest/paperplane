// DEV ONLY: the New York trailer's score, an original slow waltz written to its cuts
// (newyork.js: one bar = 2.5 s, 72 beats a minute) and played by the same kind of
// synthesis as the game's music box: no samples, no recordings, nothing licensed.
//
// createScore(ctx, dry, wet, t0) schedules the whole piece at once and stands in for
// createMusic (src/audio/music.js) in the offline render.
import { midiToHz } from '../audio/music.js';

const BEAT = 2.5 / 3, EIGHTH = BEAT / 2, BAR = 2.5;

// one entry per bar: bass note, the chord above it (MIDI), the tune as [eighth, note, eighths long]
const F = [53, 57, 60, 64], G = [55, 59, 62, 64], AM = [57, 60, 64, 67], C = [55, 60, 64, 67], DM = [57, 60, 62, 65], GS = [55, 60, 62, 67];
const BARS = [
  { bass: 41, chord: F, tune: [[0, 81, 3], [3, 84, 3]] },                                  // over the roofs
  { bass: 43, chord: G, tune: [[0, 83, 3], [3, 79, 3]] },
  { bass: 45, chord: AM, tune: [[0, 76, 2], [2, 79, 1], [3, 76, 3]] },                      // the menu
  { bass: 41, chord: F, tune: [[0, 72, 3], [3, 76, 3]] },                                  // he folds it
  { bass: 43, chord: GS, tune: [[0, 74, 5]] },                                             // the throw
  { bass: 36, chord: C, tune: [[0, 76, 3], [3, 79, 1], [4, 81, 1], [5, 79, 1]] },           // down the avenue
  { bass: 35, chord: G, tune: [[0, 74, 3], [3, 76, 1], [4, 79, 2]] },
  { bass: 45, chord: AM, tune: [[0, 81, 3], [3, 79, 1], [4, 76, 2]] },
  { bass: 41, chord: F, tune: [[0, 76, 2], [2, 74, 1], [3, 72, 3]] },
  { bass: 40, chord: C, tune: [[0, 76, 3], [3, 79, 1], [4, 84, 2]] },                      // the water tanks
  { bass: 41, chord: F, tune: [[0, 84, 3], [3, 81, 1], [4, 79, 2]] },                      // round the mast
  { bass: 43, chord: G, tune: [[0, 79, 2], [2, 81, 1], [3, 83, 3]] },
  { bass: 45, chord: AM, tune: [[0, 84, 3], [3, 88, 3]] },                                 // through the bridge
  { bass: 41, chord: F, tune: [[1, 72, 1], [3, 76, 1], [4, 79, 1]] },                      // the dog
  { bass: 38, chord: DM, tune: [[0, 77, 3], [3, 81, 3]] },                                 // dusk
  { bass: 45, chord: AM, tune: [[0, 79, 3], [3, 76, 3]] },
  { bass: 41, chord: F, tune: [[0, 81, 2], [2, 79, 1], [3, 76, 3]] },
  { bass: 40, chord: C, tune: [[0, 76, 3], [3, 79, 1], [4, 81, 1], [5, 79, 1]] },           // her
  { bass: 43, chord: GS, tune: [[0, 74, 3], [3, 76, 1], [4, 74, 2]] },
  { bass: 36, chord: [55, 60, 64, 71], tune: [[0, 72, 6]] },                               // the title
  { bass: 36, chord: [55, 60, 64, 71], tune: [[0, 79, 2], [2, 84, 4]] },
];
// how loud each player is, bar by bar (0..1), linear between bar lines
const LEVEL = {
  //        0    1    2    3    4    5    6    7    8    9    10   11   12   13   14   15   16   17   18   19   20
  strings: [0.55, 0.6, 0.18, 0.12, 0.3, 0.85, 0.8, 0.75, 0.75, 0.85, 0.9, 1, 1, 0.08, 0.5, 0.6, 0.6, 0.18, 0.4, 0.8, 0.6],
  piano: [0.5, 0.5, 0.35, 0.3, 0.12, 0.7, 0.7, 0.7, 0.7, 0.8, 0.85, 0.95, 1, 0.3, 0.55, 0.55, 0.5, 0.12, 0.2, 0.5, 0.2],
  box: [0.7, 0.7, 0.9, 0.8, 0.8, 0.85, 0.85, 0.85, 0.85, 0.9, 0.9, 1, 1, 0.75, 0.8, 0.8, 0.8, 1, 0.95, 0.9, 0.9],
  bass: [0.5, 0.5, 0, 0, 0.2, 0.9, 0.8, 0.8, 0.8, 0.9, 0.95, 1, 1, 0.2, 0.6, 0.6, 0.5, 0, 0.3, 0.8, 0],
};
// the violins' line above, from the dive to the bridge and again under the title: [bar, eighth, note, eighths]
const LINE = [
  [5, 0, 67, 6], [6, 0, 67, 3], [6, 3, 71, 3], [7, 0, 72, 6], [8, 0, 69, 3], [8, 3, 72, 3], [9, 0, 72, 3], [9, 3, 76, 3],
  [10, 0, 77, 6], [11, 0, 74, 3], [11, 3, 79, 3], [12, 0, 81, 3], [12, 3, 84, 3], [15, 0, 72, 6], [16, 0, 72, 3], [16, 3, 69, 3],
  [18, 0, 67, 6], [19, 0, 76, 9],
];
/** Half of a bar pushes, half breathes: a hand is never exact. Fixed, so every render is the same. */
const human = (n) => (((Math.sin(n * 12.9898) * 43758.5453) % 1) + 1) % 1 - 0.5;

export function createScore(ctx, dry, wet, t0 = 0) {
  const out = ctx.createGain(); out.gain.value = 1.0;
  out.connect(dry);
  const send = ctx.createGain(); send.gain.value = 1.1;
  send.connect(wet);
  const pan = (x, level = 1) => {
    const p = ctx.createStereoPanner(); p.pan.value = x;
    const g = ctx.createGain(); g.gain.value = level;
    g.connect(p); p.connect(out); p.connect(send);
    return g;
  };

  function struck(dest, t, midi, vel, len, partials, decay) {
    const f = midiToHz(midi);
    partials.forEach(([mul, amp, fast], i) => {
      if (f * mul > 15000) return;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f * mul; o.detune.value = human(midi + i * 7) * 3;
      const tau = (decay * Math.pow(2, (60 - midi) / 24)) / fast, peak = amp * vel;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.006 + 0.004 / vel);
      g.gain.setTargetAtTime(0, t + 0.012, tau);
      const end = t + Math.min(9, len + tau * 3);
      g.gain.setTargetAtTime(0, t + len, Math.min(tau, 0.45));
      o.connect(g); g.connect(dest); o.start(t); o.stop(end);
    });
  }
  // a felted piano: few high partials when soft, each dying faster than the one below
  const piano = (dest, t, midi, vel, len) => struck(dest, t, midi, 0.1 * vel, len,
    [[1, 1, 1], [2.001, 0.42 * vel + 0.1, 1.5], [3.004, 0.22 * vel, 2.2], [4.01, 0.1 * vel, 3], [5.02, 0.05 * vel, 4]], 1.5);
  // the game's music box
  const box = (dest, t, midi, vel, len = 3) => struck(dest, t, midi, 0.115 * vel, len, [[1, 1, 1], [2, 0.32, 1.3], [3, 0.12, 2], [4.01, 0.05, 3]], 1.1);

  const waves = new Map();
  function wave() { // a bowed string's partials, rolled off
    if (!waves.has(0)) {
      const n = 14, re = new Float32Array(n), im = new Float32Array(n);
      for (let k = 1; k < n; k++) im[k] = (1 / k) * Math.exp(-k * 0.16) * (k % 2 ? 1 : 0.8);
      waves.set(0, ctx.createPeriodicWave(re, im));
    }
    return waves.get(0);
  }
  function strings(dest, t, midi, vel, len, attack = 0.5, release = 0.9) {
    const g = ctx.createGain(), lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 0.2;
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.linearRampToValueAtTime(900 + 1700 * vel, t + len * 0.6);
    lp.frequency.linearRampToValueAtTime(800, t + len + release);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.034 * vel, t + attack);
    g.gain.setValueAtTime(0.034 * vel, t + Math.max(attack, len - 0.1));
    g.gain.linearRampToValueAtTime(0, t + len + release);
    lp.connect(g); g.connect(dest);
    for (let k = 0; k < 5; k++) { // five desks, each a little apart, each with a vibrato of its own
      const o = ctx.createOscillator(), v = ctx.createOscillator(), vg = ctx.createGain();
      o.setPeriodicWave(wave());
      o.frequency.value = midiToHz(midi); o.detune.value = (k - 2) * 5.5 + human(midi * 3 + k) * 3;
      v.frequency.value = 4.7 + k * 0.27; vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(5, t + Math.min(1.1, len * 0.6));
      v.connect(vg); vg.connect(o.detune); o.connect(lp);
      const s = t + (k ? Math.abs(human(midi + k * 5)) * 0.04 : 0);
      o.start(s); v.start(s); o.stop(t + len + release + 0.05); v.stop(t + len + release + 0.05);
    }
  }

  const P = { left: pan(-0.28), right: pan(0.12), box: pan(0.2), low: pan(0.05), vl: pan(-0.35), va: pan(0.05), vc: pan(0.4), line: pan(-0.15) };
  const at = (bar, eighth = 0) => t0 + bar * BAR + eighth * EIGHTH;

  BARS.forEach((b, i) => {
    const L = Object.fromEntries(Object.entries(LEVEL).map(([k, v]) => [k, v[i]]));
    const last = i === BARS.length - 1, h = (n) => (i || n > 2 ? human(i * 31 + n) * 0.014 : 0.01) + 0.008;
    // (nothing before the film starts)
    // strings: the chord, tied over the bar line
    b.chord.forEach((m, k) => { if (L.strings > 0.1) strings([P.vc, P.va, P.vl, P.vl][k], at(i) - (i ? 0.12 : 0), m, L.strings * 0.8, last ? BAR * 0.4 : BAR, i === 5 || i === 0 ? 0.25 : 0.5, 1.1); });
    // bass: a low string and its octave on the piano
    if (L.bass) {
      strings(P.low, at(i), b.bass, L.bass * 1.5, BAR, 0.12, 0.6);
      piano(P.low, at(i) + h(1), b.bass, L.bass * 0.9, BAR);
    }
    // the left hand's broken chord in eighths: up and back
    if (L.piano > 0.25) {
      [b.chord[0], b.chord[1], b.chord[2], b.chord[3], b.chord[2], b.chord[1]].forEach((m, k) => {
        piano(P.left, at(i, k) + h(k + 2), m, L.piano * (k === 0 ? 0.62 : k === 3 ? 0.55 : 0.44), EIGHTH * 2.2);
      });
    }
    // the tune: the music box, doubled softly by the piano an octave below when the band plays
    for (const [e, m, len] of b.tune) {
      const dog = i === 13;
      box(P.box, at(i, e) + h(e + 9), m, L.box * (e === 0 ? 1 : 0.86), dog ? 0.5 : len * EIGHTH + 1);
      if (L.piano > 0.45) piano(P.right, at(i, e) + h(e + 20), m - 12, L.piano * 0.75, len * EIGHTH);
    }
  });
  for (const [bar, e, m, len] of LINE) strings(P.line, at(bar, e) - 0.05, m, (LEVEL.strings[bar] ?? 0.6) * 1.0, len * EIGHTH, 0.22, 0.5);
  // the letter opens: the game's own closing chord, rolled
  [60, 64, 67, 71, 74, 79, 84].forEach((m, k) => box(P.box, at(19) + 0.12 + k * 0.17, m, 0.62, 5));

  return {
    update() {}, delivered() {}, swelling: false,
    chordRoot() { const k = Math.floor((ctx.currentTime - t0) / BAR); return 36 + (BARS[Math.min(BARS.length - 1, Math.max(0, k))].bass % 12) + 12; },
    pluck: (t, midi, vel, _dest, dur) => box(P.box, t, midi, vel, dur),
  };
}
