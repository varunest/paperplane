// Audio: everything synthesized with Web Audio. Nothing is created before unlock().
//   createAudio(events) => { unlock(), update({speed, progress, inWind, bank, windLevel, gust?, lift?, windSide?}), cue(name), setMuted(b) }
// cue names: 'throw','rustle','updraft','crumple','delivered','note' (plus 'stream','cross' entry cues via wind:enter).
// inWind: 'stream'|'thermal'|'updraft'|'cross'|'downdraft'|null. gust/lift 0..1 and windSide -1..1 are optional.
import { createMusic } from './music.js';
import { createAmbience, makeNoiseBuffer } from './ambience.js';
import { createSfx } from './sfx.js';
import { loadMuted } from '../ui/storage.js';

const MASTER = 0.55;

/** Generated reverb impulse: decaying, softly lowpassed stereo noise. */
export function makeImpulse(ctx, seconds = 2.8, decay = 2.6) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp += ((Math.random() * 2 - 1) - lp) * 0.35;
      d[i] = lp * Math.pow(1 - i / len, decay);
    }
  }
  return ir;
}

/**
 * Spaces out wind-entry cues: none within minGap s of the last one, and the same
 * kind of air (thermal, stream, crosswind) at most once per sameGap s. Weaving
 * through a busy street or along a gusty stream edge stays calm. Downdrafts
 * are a hush in the ambience, never a cue.
 */
export function createCueGate({ minGap = 1.5, sameGap = 4 } = {}) {
  let last = -Infinity;
  const lastBy = new Map();
  return {
    allow(type, t) {
      if (type === 'downdraft') return false;
      if (t - last < minGap || t - (lastBy.get(type) ?? -Infinity) < sameGap) return false;
      last = t;
      lastBy.set(type, t);
      return true;
    },
  };
}

export function createAudio(events) {
  let ctx = null, unlocked = false, muted = false;
  try { muted = loadMuted(); } catch { /* no storage */ }
  let master = null, reverbSend = null, music = null, ambience = null, sfx = null;
  let lastSide = 0, lastBank = 0, lastRustle = -10, lastContact = -10, warned = false;
  const windGate = createCueGate();

  const applyMute = () => {
    if (master) master.gain.setTargetAtTime(muted ? 0 : MASTER, ctx.currentTime, 0.08);
  };

  function build() {
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctor) return false;
    ctx = new Ctor();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 24; comp.ratio.value = 5;
    comp.attack.value = 0.01; comp.release.value = 0.3;
    master = ctx.createGain();
    master.gain.value = 0;
    comp.connect(master); master.connect(ctx.destination);

    const dry = ctx.createGain(); dry.connect(comp);
    const conv = ctx.createConvolver(); conv.buffer = makeImpulse(ctx);
    const wetOut = ctx.createGain(); wetOut.gain.value = 0.5;
    reverbSend = ctx.createGain(); reverbSend.gain.value = 0.35;
    reverbSend.connect(conv); conv.connect(wetOut); wetOut.connect(comp);

    const noise = makeNoiseBuffer(ctx);
    music = createMusic(ctx, dry, reverbSend);
    ambience = createAmbience(ctx, dry, noise, music);
    sfx = createSfx(ctx, music, ambience);
    applyMute();
    return true;
  }

  events?.on?.('audio:mute', (p) => api.setMuted(!!p?.muted));
  events?.on?.('run:contact', () => {
    // flight emits this every frame while scraping; one soft rustle per 250 ms at most
    if (!unlocked || ctx.currentTime - lastContact < 0.25) return;
    lastContact = ctx.currentTime;
    sfx.play('rustle');
  });
  events?.on?.('wind:enter', (p) => {
    if (!unlocked) return;
    try {
      const type = p?.type === 'thermal' ? 'updraft' : (p?.type ?? 'updraft');
      if (windGate.allow(type, ctx.currentTime)) sfx.play(type, type === 'cross' ? (p?.side ?? lastSide) : undefined);
    } catch { /* cues are never worth a crash */ }
  });
  events?.on?.('run:end', () => api.cue('crumple'));

  const api = {
    unlock() {
      if (unlocked) return;
      try {
        if (!build()) return;
        unlocked = true;
        ctx.resume?.();
        globalThis.document?.addEventListener?.('visibilitychange', () => {
          if (document.hidden) ctx.suspend?.(); else ctx.resume?.();
        });
      } catch (e) { console.warn('[audio] unavailable', e); }
    },
    update(s = {}) {
      if (!unlocked) return;
      try {
        const p = Math.max(0, Math.min(1, s.progress ?? 0));
        if (Number.isFinite(s.windSide)) lastSide = s.windSide;
        music.update(p);
        ambience.update({ ...s, progress: p });
        reverbSend.gain.setTargetAtTime(0.3 + p * 0.3, ctx.currentTime, 1);
        // paper rustle when the bank changes quickly
        const bank = s.bank ?? 0;
        if (Math.abs(bank - lastBank) > 0.22) {
          lastBank = bank;
          if (ctx.currentTime - lastRustle > 1.2) { lastRustle = ctx.currentTime; sfx.play('rustle'); }
        }
      } catch (e) { if (!warned) { warned = true; console.warn('[audio] update failed', e); } }
    },
    cue(name) {
      if (!unlocked) return;
      // 'crumple' arrives from both run:end and main.js; collapse duplicates.
      if (name === 'crumple') {
        if (ctx.currentTime - (api._lastCrumple ?? -9) < 0.5) return;
        api._lastCrumple = ctx.currentTime;
      }
      try { sfx.play(name); } catch { /* ignore */ }
    },
    setMuted(b) { muted = !!b; if (unlocked) applyMute(); },
    get state() { return { unlocked, muted }; },
    get _ctx() { return ctx; }, // tests
    get _sfx() { return sfx; },
  };
  return api;
}
