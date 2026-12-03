// Generative soft piano / music box. Pure phrase generation (testable) plus a
// look-ahead scheduler driven from update(), so no timers and no per-frame nodes.
import { rngFor, pick, chance } from '../core/rng.js';

export const BPM = 68;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
export { midiToHz };

// C major pentatonic, as semitone offsets inside an octave.
export const PENTATONIC = [0, 2, 4, 7, 9];

// Chords as MIDI roots plus chord tones (warm 7ths / 6ths, all friendly to the pentatonic).
const CHORDS = {
  C:  { root: 48, tones: [0, 4, 7, 11] },   // Cmaj7
  Am: { root: 45, tones: [0, 3, 7, 10] },   // Am7
  F:  { root: 41, tones: [0, 4, 7, 11] },   // Fmaj7
  G:  { root: 43, tones: [0, 4, 7, 9] },    // G6
  Em: { root: 40, tones: [0, 3, 7, 10] },   // Em7
  Dm: { root: 50, tones: [0, 3, 7, 10] },   // Dm7
};
export const PROGRESSIONS = [
  ['C', 'Am', 'F', 'G'],
  ['C', 'F', 'Am', 'G'],
  ['Am', 'F', 'C', 'G'],
  ['C', 'Em', 'F', 'C'],
  ['F', 'C', 'Dm', 'G'],
];
export { CHORDS };

/** Pentatonic pitches (MIDI) between lo and hi inclusive. */
export function scaleNotes(lo = 67, hi = 88) {
  const out = [];
  for (let m = lo; m <= hi; m++) if (PENTATONIC.includes(((m % 12) + 12) % 12)) out.push(m);
  return out;
}

/**
 * One bar of melody over 8 eighth-note slots, as a gentle random walk on the pentatonic scale.
 * Returns [{slot, midi, dur (beats), vel}]. Deterministic for a given rng.
 */
export function generatePhrase(rng, prevMidi = 76, density = 0.5) {
  const notes = scaleNotes();
  let idx = notes.indexOf(prevMidi);
  if (idx < 0) idx = Math.floor(notes.length / 2);
  const out = [];
  const count = chance(rng, 0.3 + density * 0.3) ? 4 : 3;
  const slotsPool = [0, 1, 2, 3, 4, 5, 6, 7];
  const slots = [0]; // bars start on the downbeat most of the time
  if (chance(rng, 0.25)) slots.pop();
  while (slots.length < count) {
    const s = pick(rng, slotsPool);
    if (!slots.includes(s)) slots.push(s);
  }
  slots.sort((a, b) => a - b);
  for (let i = 0; i < slots.length; i++) {
    const step = pick(rng, [-2, -1, -1, 0, 1, 1, 2, 3, -3]);
    idx = Math.max(0, Math.min(notes.length - 1, idx + step));
    const next = slots[i + 1] ?? 8;
    out.push({
      slot: slots[i],
      midi: notes[idx],
      dur: Math.min(3, (next - slots[i]) * 0.5 + 0.5),
      vel: 0.55 + rng() * 0.35,
    });
  }
  return out;
}

/** Choose the next 4-bar chord cycle (never the same twice in a row). */
export function nextProgression(rng, prev = -1) {
  let i;
  do { i = Math.floor(rng() * PROGRESSIONS.length); } while (i === prev && PROGRESSIONS.length > 1);
  return i;
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function createMusic(ctx, dry, wet) {
  const rng = rngFor('music', Date.now() % 100000);
  const bus = ctx.createGain();
  bus.gain.value = 0.9;
  bus.connect(dry);
  // soft music-box echo
  const echo = ctx.createDelay(1.5);
  echo.delayTime.value = BEAT * 0.75;
  const echoFb = ctx.createGain(); echoFb.gain.value = 0.32;
  const echoLp = ctx.createBiquadFilter(); echoLp.type = 'lowpass'; echoLp.frequency.value = 2200;
  const echoOut = ctx.createGain(); echoOut.gain.value = 0.22;
  echo.connect(echoLp); echoLp.connect(echoFb); echoFb.connect(echo); echoLp.connect(echoOut);
  echoOut.connect(bus); echoOut.connect(wet);
  const noteIn = ctx.createGain();
  noteIn.connect(bus); noteIn.connect(echo); noteIn.connect(wet);

  // Layer buses: pad and low octave fade in with progress.
  const padBus = ctx.createGain(); padBus.gain.value = 0;
  const padLp = ctx.createBiquadFilter(); padLp.type = 'lowpass'; padLp.frequency.value = 900; padLp.Q.value = 0.3;
  padBus.connect(padLp); padLp.connect(bus); padLp.connect(wet);
  const lowBus = ctx.createGain(); lowBus.gain.value = 0;
  lowBus.connect(bus);

  let nextTime = 0, barIndex = 0, progIdx = -1, prog = null, prevMidi = 76;
  const chordLog = []; // [{t, root}] of recently scheduled bars, so the air can sing in the current key
  let progress = 0, swellUntil = 0, started = false, wasSwelling = false;

  function pluck(t, midi, vel, dest = noteIn, dur = 2.4) {
    const f = midiToHz(midi);
    const g = ctx.createGain();
    const peak = 0.11 * vel;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.012);
    g.gain.setTargetAtTime(0, t + 0.012, dur / 5);
    g.connect(dest);
    const partials = [[1, 1], [2, 0.32], [3, 0.12], [4.01, 0.05]];
    for (const [mul, amp] of partials) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * mul;
      const pg = ctx.createGain();
      pg.gain.value = amp;
      o.connect(pg); pg.connect(g);
      o.start(t);
      o.stop(t + dur * 1.6);
      o.onended = () => { o.disconnect(); pg.disconnect(); };
    }
    setTimeout(() => g.disconnect(), (t - ctx.currentTime + dur * 1.7) * 1000 + 100);
  }

  function padChord(t, chord, len) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + len * 0.45);
    g.gain.setTargetAtTime(0, t + len * 0.8, len * 0.25);
    g.connect(padBus);
    for (const tone of chord.tones) {
      for (const det of [-5, 5]) {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = midiToHz(chord.root + 12 + tone);
        o.detune.value = det;
        const og = ctx.createGain(); og.gain.value = 0.25;
        o.connect(og); og.connect(g);
        o.start(t); o.stop(t + len * 2);
        o.onended = () => { o.disconnect(); og.disconnect(); };
      }
    }
    setTimeout(() => g.disconnect(), (t - ctx.currentTime + len * 2) * 1000 + 100);
  }

  function scheduleBar(t) {
    if (barIndex % 4 === 0 || !prog) {
      progIdx = nextProgression(rng, progIdx);
      prog = PROGRESSIONS[progIdx];
    }
    const chord = CHORDS[prog[barIndex % 4]];
    chordLog.push({ t, root: chord.root });
    if (chordLog.length > 4) chordLog.shift();
    // soft chord bed: rolled arpeggio of chord tones
    chord.tones.forEach((tone, i) => {
      if (i < 3 || chance(rng, 0.4)) pluck(t + i * 0.09, chord.root + 12 + tone, 0.4 + i * 0.05, noteIn, 3);
    });
    // melody; thinner at the start, richer with progress
    const phrase = chance(rng, 0.18) ? [] : generatePhrase(rng, prevMidi, progress);
    for (const n of phrase) {
      const jitter = (rng() - 0.5) * 0.02;
      pluck(t + n.slot * BEAT * 0.5 + jitter, n.midi, n.vel, noteIn, 2.6);
      prevMidi = n.midi;
    }
    // warm pad + soft low octave (levels follow progress via buses)
    padChord(t, chord, BAR);
    pluck(t, chord.root - 12, 0.9, lowBus, 3.4);
    if (chance(rng, 0.5)) pluck(t + BEAT * 2, chord.root - 12 + (rng() < 0.5 ? 7 : 0), 0.6, lowBus, 3);
    barIndex++;
  }

  return {
    update(p) {
      progress = clamp01(p);
      const now = ctx.currentTime;
      const T = 0.8;
      const swelling = now < swellUntil;
      if (swelling !== wasSwelling) { // swell over: release back to the progress level
        wasSwelling = swelling;
        if (!swelling) padBus.gain.setTargetAtTime(0.05 + progress * 0.5, now, 2.5);
      }
      if (!swelling) {
        padBus.gain.setTargetAtTime(0.05 + progress * 0.5, now, T);
        padLp.frequency.setTargetAtTime(700 + progress * 1100, now, T);
      }
      lowBus.gain.setTargetAtTime(progress < 0.15 ? 0 : (progress - 0.15) * 0.8, now, T);
      if (!started) { started = true; nextTime = now + 0.4; }
      if (nextTime < now) nextTime = now + 0.05; // tab was hidden; resume without a burst
      if (swelling && nextTime < now + 1.5) nextTime = now + 1.5 + 0.01; // let the resolution ring
      while (nextTime < now + 1.5) { scheduleBar(nextTime); nextTime += BAR; }
    },
    /** Gentle swell and resolution: a lingering Cmaj9 voicing. */
    delivered() {
      const t = ctx.currentTime + 0.1;
      swellUntil = t + 8;
      wasSwelling = true;
      padBus.gain.cancelScheduledValues(t);
      padBus.gain.setTargetAtTime(0.9, t, 1.2);
      padLp.frequency.setTargetAtTime(2200, t, 1.2);
      [60, 64, 67, 71, 74, 79, 84].forEach((m, i) => pluck(t + i * 0.22, m, 0.8, noteIn, 5));
      padChord(t, { root: 48, tones: [0, 4, 7, 14] }, 7);
    },
    /** MIDI root of the chord sounding now (C when nothing has played yet). */
    chordRoot() {
      const now = ctx.currentTime;
      let root = 48;
      for (let i = 0; i < chordLog.length; i++) if (chordLog[i].t <= now) root = chordLog[i].root;
      return root;
    },
    get swelling() { return ctx.currentTime < swellUntil; },
    pluck,
  };
}
