// Wind bed, faint city hum, and a few soft filtered-noise one-shots.
// Wind layers: an airy band in lift (thermals, streams, crosswinds), a low hush
// in a downdraft, and a faint paper "sing" while riding a street stream.
import { rngFor } from '../core/rng.js';
import { midiToHz } from './music.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function makeNoiseBuffer(ctx, seconds = 3, seed = 'noise') {
  const r = rngFor('audio', seed);
  const len = Math.floor(ctx.sampleRate * seconds);
  const fade = Math.max(1, Math.floor(len * 0.15));
  const g = new Float32Array(len + fade);
  let last = 0;
  for (let i = 0; i < g.length; i++) { // gently brown-tinted noise
    last = (last + (r() * 2 - 1) * 0.12) * 0.985;
    g[i] = (r() * 2 - 1) * 0.5 + last * 3;
  }
  // Seamless loop: the head is crossfaded with the continuation of the tail,
  // so the last sample flows straight into the first.
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = g[i];
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    d[i] = g[i] * w + g[len + i] * (1 - w);
  }
  return buf;
}

export function createAmbience(ctx, out, noise, music = null) {
  const makePanner = () => {
    try { const p = ctx.createStereoPanner?.(); if (p) p.pan.value = 0; return p || null; } catch { return null; }
  };
  const loopSrc = (rate = 1) => {
    const s = ctx.createBufferSource();
    s.buffer = noise; s.loop = true; s.playbackRate.value = rate;
    s.start();
    return s;
  };
  // wind
  const wind = loopSrc(0.9);
  const windBp = ctx.createBiquadFilter(); windBp.type = 'bandpass'; windBp.frequency.value = 400; windBp.Q.value = 0.5;
  const windG = ctx.createGain(); windG.gain.value = 0;
  wind.connect(windBp); windBp.connect(windG); windG.connect(out);
  // slow gust modulation
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
  const lfoG = ctx.createGain(); lfoG.gain.value = 60;
  lfo.connect(lfoG); lfoG.connect(windBp.frequency); lfo.start();
  // updraft whistle-ish band
  const air = loopSrc(1.3);
  const airBp = ctx.createBiquadFilter(); airBp.type = 'bandpass'; airBp.frequency.value = 1400; airBp.Q.value = 1.2;
  const airG = ctx.createGain(); airG.gain.value = 0;
  air.connect(airBp); airBp.connect(airG); airG.connect(out);
  // downdraft hush: a soft, low, slowly breathing rush while sinking air presses down
  const hush = loopSrc(0.6);
  const hushLp = ctx.createBiquadFilter(); hushLp.type = 'lowpass'; hushLp.frequency.value = 260; hushLp.Q.value = 0.4;
  const hushG = ctx.createGain(); hushG.gain.value = 0;
  hush.connect(hushLp); hushLp.connect(hushG); hushG.connect(out);
  // stream "sing": riding a street breeze, the paper's edge hums a faint, airy
  // tone (narrow resonant bands of the same noise, a fifth apart: no oscillators)
  const sing = loopSrc(1.1);
  const singBp = ctx.createBiquadFilter(); singBp.type = 'bandpass'; singBp.frequency.value = 880; singBp.Q.value = 18;
  const sing2Bp = ctx.createBiquadFilter(); sing2Bp.type = 'bandpass'; sing2Bp.frequency.value = 1320; sing2Bp.Q.value = 22;
  const sing2G = ctx.createGain(); sing2G.gain.value = 0.45;
  const singG = ctx.createGain(); singG.gain.value = 0;
  sing.connect(singBp); singBp.connect(singG);
  sing.connect(sing2Bp); sing2Bp.connect(sing2G); sing2G.connect(singG);
  singG.connect(out);
  // a slow shimmer on the sing, so it breathes rather than drones
  const singLfo = ctx.createOscillator(); singLfo.frequency.value = 0.21;
  const singLfoG = ctx.createGain(); singLfoG.gain.value = 18;
  singLfo.connect(singLfoG); singLfoG.connect(singBp.frequency); singLfo.start();
  // thermal rise: a faint airy band that lifts as you climb in a warm column.
  // The sweep is scheduled once on entry (never per frame), then it breathes.
  const rise = loopSrc(1.5);
  const riseBp = ctx.createBiquadFilter(); riseBp.type = 'bandpass'; riseBp.frequency.value = 1100; riseBp.Q.value = 2.2;
  const riseG = ctx.createGain(); riseG.gain.value = 0;
  rise.connect(riseBp); riseBp.connect(riseG); riseG.connect(out);
  const riseLfo = ctx.createOscillator(); riseLfo.frequency.value = 0.17;
  const riseLfoG = ctx.createGain(); riseLfoG.gain.value = 140;
  riseLfo.connect(riseLfoG); riseLfoG.connect(riseBp.frequency); riseLfo.start();
  // crosswind: a soft sideways whoosh, panned to the side the air comes from
  const cross = loopSrc(0.8);
  const crossBp = ctx.createBiquadFilter(); crossBp.type = 'bandpass'; crossBp.frequency.value = 650; crossBp.Q.value = 0.8;
  const crossG = ctx.createGain(); crossG.gain.value = 0;
  const crossPan = makePanner();
  cross.connect(crossBp); crossBp.connect(crossG);
  if (crossPan) { crossG.connect(crossPan); crossPan.connect(out); } else crossG.connect(out);
  // city hum
  const hum = loopSrc(0.5);
  const humLp = ctx.createBiquadFilter(); humLp.type = 'lowpass'; humLp.frequency.value = 220;
  const humG = ctx.createGain(); humG.gain.value = 0;
  hum.connect(humLp); humLp.connect(humG); humG.connect(out);

  let prevKind = null, lastRise = -10, lastSink = -10;

  function burst({ type = 'bandpass', freq, q = 1, peak, attack, decay, freqEnd, rate = 1, delay = 0, pan = 0 }) {
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = noise; s.playbackRate.value = rate;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + attack + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, decay / 3);
    const pn = pan ? makePanner() : null;
    if (pn) pn.pan.value = pan;
    s.connect(f); f.connect(g);
    if (pn) { g.connect(pn); pn.connect(out); } else g.connect(out);
    s.start(t, Math.random() * 1.5); s.stop(t + attack + decay * 1.5);
    s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); pn?.disconnect(); };
  }

  return {
    update({ speed = 0, progress = 0, inWind = null, bank = 0, windLevel, gust = 0, lift, windSide } = {}) {
      const t = ctx.currentTime;
      const sp = clamp01((speed || 0) / 14);
      const kind = inWind === 'thermal' ? 'updraft' : inWind;
      const g = clamp01(gust || 0);
      // a gust swells the bed softly and brightens it a touch; slow in, slower out
      windG.gain.setTargetAtTime(speed > 0 ? 0.03 + sp * 0.11 + Math.abs(bank) * 0.05 + g * 0.035 : 0.012, t, g > 0 ? 0.9 : 1.2);
      windBp.frequency.setTargetAtTime(300 + sp * 700 + Math.abs(bank) * 300 + g * 180, t, 0.7);
      const lvl = clamp01(windLevel ?? (kind ? 0.6 : 0));
      const lifting = kind === 'updraft' || kind === 'stream';
      airG.gain.setTargetAtTime(lifting ? 0.04 : 0, t, 0.5);
      airBp.frequency.setTargetAtTime(kind === 'updraft' ? 1700 : 1200, t, 0.6);
      // thermal: faint rising texture, swept up once on entry
      const inThermal = kind === 'updraft';
      if (inThermal && prevKind !== 'updraft' && t - lastRise > 3) {
        lastRise = t;
        riseBp.frequency.cancelScheduledValues(t);
        riseBp.frequency.setValueAtTime(900, t);
        riseBp.frequency.linearRampToValueAtTime(1900, t + 2.5);
      }
      const lf = clamp01(lift ?? lvl);
      riseG.gain.setTargetAtTime(inThermal ? 0.018 + 0.022 * lf : 0, t, inThermal ? 1.0 : 0.8);
      // downdraft: a low hush that settles a little lower as it presses down
      if (kind === 'downdraft' && prevKind !== 'downdraft' && t - lastSink > 3) {
        lastSink = t;
        hushLp.frequency.cancelScheduledValues(t);
        hushLp.frequency.setValueAtTime(340, t);
        hushLp.frequency.exponentialRampToValueAtTime(190, t + 3);
        hush.playbackRate.cancelScheduledValues(t);
        hush.playbackRate.setValueAtTime(0.65, t);
        hush.playbackRate.exponentialRampToValueAtTime(0.5, t + 3);
      } else if (kind !== 'downdraft' && prevKind === 'downdraft') {
        hushLp.frequency.setTargetAtTime(260, t, 1.2);
        hush.playbackRate.setTargetAtTime(0.6, t, 1.2);
      }
      hushG.gain.setTargetAtTime(kind === 'downdraft' ? 0.035 + 0.03 * lvl : 0, t, kind === 'downdraft' ? 0.9 : 1.1);
      // stream sing: airy bands on the current chord's root and fifth (pentatonic-friendly),
      // brightening a touch with speed; eases in slower than it leaves
      const riding = kind === 'stream';
      singG.gain.setTargetAtTime(riding ? 0.012 + 0.03 * lvl * (0.6 + 0.4 * sp) : 0, t, riding ? 1.1 : 0.6);
      if (riding || prevKind === 'stream') {
        const pc = (music?.chordRoot?.() ?? 48) % 12;
        const f0 = midiToHz(72 + pc) * (1 + sp * 0.012);
        singBp.frequency.setTargetAtTime(f0, t, 1.2);
        sing2Bp.frequency.setTargetAtTime(f0 * 1.5, t, 1.2);
      }
      // crosswind: soft whoosh, panned toward the side the air comes from (centred if unknown)
      const crossing = kind === 'cross';
      crossG.gain.setTargetAtTime(crossing ? 0.03 + 0.04 * lvl : 0, t, crossing ? 0.7 : 0.9);
      crossBp.frequency.setTargetAtTime(560 + sp * 300, t, 0.8);
      if (crossPan) {
        const side = Number.isFinite(windSide) ? Math.max(-1, Math.min(1, windSide)) : 0;
        crossPan.pan.setTargetAtTime(side * 0.6, t, 0.6);
      }
      prevKind = kind;
      humG.gain.setTargetAtTime(0.06 * (1 - progress * 0.4), t, 1.5);
    },
    /** Entering a street stream: a soft airy tone on the chord's root, blooming and fading. */
    sing() {
      const pc = (music?.chordRoot?.() ?? 48) % 12;
      burst({ freq: midiToHz(72 + pc + 7), q: 14, peak: 0.05, attack: 0.5, decay: 1.4, rate: 1.1 });
    },
    /** Entering a crosswind: a gentle sideways whoosh, panned to the wind side. */
    whoosh(side = 0) {
      const pan = Number.isFinite(side) ? Math.max(-1, Math.min(1, side)) * 0.6 : 0;
      burst({ freq: 500, freqEnd: 900, q: 0.9, peak: 0.05, attack: 0.25, decay: 0.7, rate: 0.9, pan });
    },
    rustle() { burst({ freq: 3200, q: 0.8, peak: 0.05, attack: 0.03, decay: 0.28, rate: 1.4 }); },
    fwip() { burst({ freq: 500, freqEnd: 2400, q: 1.4, peak: 0.07, attack: 0.12, decay: 0.45 }); },
    crumple() {
      for (let i = 0; i < 5; i++) {
        burst({ freq: 2200 + Math.random() * 2500, q: 2, peak: 0.07, attack: 0.004, decay: 0.07, rate: 1.7, delay: (i * 55 + Math.random() * 30) / 1000 });
      }
      burst({ type: 'lowpass', freq: 500, peak: 0.07, attack: 0.02, decay: 0.3 });
    },
    throwCue() { burst({ freq: 700, freqEnd: 2200, q: 1, peak: 0.07, attack: 0.1, decay: 0.5 }); },
  };
}
