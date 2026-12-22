// DEV ONLY: the trailer's soundtrack, rendered offline with the game's own
// audio code (src/audio: the generative music box, the wind bed and city hum,
// the paper one-shots), wired as in the game (compressor, reverb send), into an
// OfflineAudioContext. The edit drives it: a control tick every 1/30 s feeds the
// music its progress and the ambience its flight state (speed, wind), one-shot
// cues fire at their times, and a master gain shapes the mix to the edit
// (a swell at the throw, softer in the montage, sustained into the title, a fade at the end).
import { createMusic } from '../audio/music.js';
import { createScore } from './score.js';
import { createAmbience, makeNoiseBuffer } from '../audio/ambience.js';
import { createSfx } from '../audio/sfx.js';
import { makeImpulse } from '../audio/index.js';

const SR = 48000;
const TICK = 1 / 30;

const lerp = (a, b, t) => a + (b - a) * t;
function keyed(list, t) {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 0; i < list.length - 1; i++) {
    const [t0, a] = list[i], [t1, b] = list[i + 1];
    if (t <= t1) { const u = (t - t0) / (t1 - t0); const s = u * u * (3 - 2 * u); return lerp(a, b, s); }
  }
  return list[list.length - 1][1];
}

/**
 * spec: {duration, master: [[t, gain]...], progress: [[t, p]...],
 *        states: [{t0, t1, speed, inWind, bank, windLevel, lift}], cues: [{t, name, arg?}]}
 * Resolves to {sampleRate, channels: [Float32Array, Float32Array]}.
 */
export async function renderSoundtrack(spec) {
  const len = Math.ceil(spec.duration * SR);
  const ctx = new OfflineAudioContext(2, len, SR);
  // the game's graph (src/audio/index.js build()), into the offline context
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 24; comp.ratio.value = 5;
  comp.attack.value = 0.01; comp.release.value = 0.3;
  const master = ctx.createGain();
  master.gain.value = 0;
  comp.connect(master); master.connect(ctx.destination);
  const dry = ctx.createGain(); dry.connect(comp);
  const conv = ctx.createConvolver(); conv.buffer = makeImpulse(ctx);
  const wetOut = ctx.createGain(); wetOut.gain.value = 0.5;
  const reverbSend = ctx.createGain(); reverbSend.gain.value = 0.35;
  reverbSend.connect(conv); conv.connect(wetOut); wetOut.connect(comp);
  const noise = makeNoiseBuffer(ctx);

  // the music box's setTimeout disconnects run on wall-clock time, which means
  // nothing in an offline render (and could cut a note): keep every node connected
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = () => 0;
  const music = spec.score ? createScore(ctx, dry, reverbSend) : createMusic(ctx, dry, reverbSend);
  if (spec.score) { comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 2.2; comp.release.value = 0.45; } // let the score breathe
  const air = ctx.createGain(); air.gain.value = spec.score ? 0.5 : 1; // a score sits above the wind
  air.connect(dry);
  const ambience = createAmbience(ctx, air, noise, music);
  const sfx = createSfx(ctx, music, ambience);

  // master gain automation, sampled finely (no zipper)
  const MASTER = 0.55;
  for (let t = 0; t <= spec.duration; t += 0.02) master.gain.setValueAtTime(MASTER * keyed(spec.master, t), t);

  const cues = [...spec.cues].sort((a, b) => a.t - b.t);
  let ci = 0;
  const state = { speed: 0, progress: 0, inWind: null, bank: 0, windLevel: 0, gust: 0, lift: 0, windSide: 0 };
  function control(t) {
    const p = keyed(spec.progress, t);
    const s = spec.states.find((x) => t >= x.t0 && t < x.t1);
    state.speed = s?.speed ?? 0;
    state.inWind = s?.inWind ?? null;
    state.bank = s?.bank ?? 0;
    state.windLevel = s?.windLevel ?? (s?.inWind ? 0.6 : 0);
    state.lift = s?.lift ?? 0;
    state.progress = p;
    music.update(p);
    ambience.update(state);
    reverbSend.gain.setTargetAtTime(0.3 + p * 0.3, ctx.currentTime, 1);
    while (ci < cues.length && cues[ci].t <= t + 1e-6) {
      const c = cues[ci++];
      try { sfx.play(c.name, c.arg); } catch (e) { console.warn('[trailer audio] cue failed', c, e); }
    }
  }
  const ticks = Math.floor(spec.duration / TICK);
  for (let i = 1; i < ticks; i++) {
    const t = i * TICK;
    ctx.suspend(t).then(() => { control(t); ctx.resume(); });
  }
  control(0);
  const buf = await ctx.startRendering();
  globalThis.setTimeout = realTimeout;
  return { sampleRate: SR, channels: [buf.getChannelData(0), buf.getChannelData(1)] };
}

/** 16-bit PCM WAV, base64 (for the trip back to Node). */
export function wavBase64({ sampleRate, channels }) {
  const n = channels[0].length, ch = channels.length;
  const bytes = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(bytes);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * ch * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const x = Math.max(-1, Math.min(1, channels[c][i])); v.setInt16(o, x * 32767, true); o += 2; }
  let bin = '';
  const u8 = new Uint8Array(bytes);
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
