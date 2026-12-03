import { describe, it, expect } from 'vitest';
import { audioInputFor } from '../../src/game/audioInput.js';

const inFlight = { speed: 11.2, inWind: 'updraft', bank: 0.4, s: 1990, windLevel: 0.7, gust: 0.3, lift: 0.8, windSide: -0.5 };

describe('audioInputFor (I2)', () => {
  it('passes the live flight state while flying', () => {
    expect(audioInputFor(true, inFlight, 0.9)).toEqual({ speed: 11.2, progress: 0.9, inWind: 'updraft', bank: 0.4, windLevel: 0.7, gust: 0.3, lift: 0.8, windSide: -0.5 });
  });
  it('is a resting state when not flying, even with a stale in-flight snapshot', () => {
    // vignette, end card, delivery, note: flightState still holds the last frame
    expect(audioInputFor(false, inFlight, 1)).toEqual({ speed: 0, progress: 1, inWind: null, bank: 0, windLevel: 0, gust: 0, lift: 0, windSide: 0 });
  });
  it('is a resting state with no flight state (title)', () => {
    expect(audioInputFor(true, null, 0)).toEqual({ speed: 0, progress: 0, inWind: null, bank: 0, windLevel: 0, gust: 0, lift: 0, windSide: 0 });
  });
});

describe('audioInputFor: older flight states', () => {
  it('defaults the wind fields when a flight state lacks them', () => {
    expect(audioInputFor(true, { speed: 9, inWind: null, bank: 0 }, 0.2)).toEqual({ speed: 9, progress: 0.2, inWind: null, bank: 0, windLevel: 0, gust: 0, lift: 0, windSide: 0 });
  });
});
