import { describe, it, expect } from 'vitest';
import { createTelemetry, telemetryAllowed, bucketOf, trafficSource } from '../../src/telemetry/client.js';
import { parseEvent } from '../../functions/api/_event.js';

describe('telemetry client', () => {
  it('is off in dev, on localhost, with ?start=, and under DNT/GPC', () => {
    const prod = { hostname: 'paperplane.example.com', search: '', nav: {} };
    expect(telemetryAllowed(prod)).toBe(true);
    expect(telemetryAllowed({ ...prod, dev: true })).toBe(false);
    expect(telemetryAllowed({ ...prod, hostname: 'localhost' })).toBe(false);
    expect(telemetryAllowed({ ...prod, hostname: '127.0.0.1' })).toBe(false);
    expect(telemetryAllowed({ ...prod, search: '?start=1900' })).toBe(false);
    expect(telemetryAllowed({ ...prod, nav: { doNotTrack: '1' } })).toBe(false);
    expect(telemetryAllowed({ ...prod, nav: { globalPrivacyControl: true } })).toBe(false);
  });

  it('buckets distances for the drop-off histogram', () => {
    expect(bucketOf(0)).toBe('0');
    expect(bucketOf(49)).toBe('0');
    expect(bucketOf(120)).toBe('100');
    expect(bucketOf(1999)).toBe('1750');
    expect(bucketOf(2400)).toBe('2000+');
    expect(bucketOf(NaN)).toBe('0');
  });

  it('sends events the server accepts, counting runs and timing them', () => {
    const sent = [];
    let t = 0;
    const tel = createTelemetry({ send: (url, body) => sent.push({ url, body: JSON.parse(body) }), now: () => t });
    tel.track('visit');
    tel.track('title');
    t = 2000; tel.track('throw');
    t = 14500; tel.track('end', { kind: 'roof', distance: 431.6 });
    t = 20000; tel.track('throw');
    t = 200000; tel.track('delivered', { distance: 2000 });
    tel.track('choice', { kind: 'keep' });
    tel.track('leave', { kind: 'flight' });
    expect(sent.map((s) => s.body.e)).toEqual(['visit', 'title', 'throw', 'end', 'throw', 'delivered', 'choice', 'leave']);
    const end = sent[3].body;
    expect(end).toMatchObject({ e: 'end', k: 'roof', n: 1, d: 432, t: 12.5, b: '300' });
    expect(sent[5].body).toMatchObject({ n: 2, b: '2000+', t: 180 });
    expect(sent.every((s) => s.url === '/api/e')).toBe(true);
    expect(new Set(sent.map((s) => s.body.sid)).size).toBe(1);
    for (const s of sent) expect(parseEvent(JSON.stringify(s.body))).not.toBeNull();
  });

  it('sends nothing when disabled, ignores unknown events, and never throws', () => {
    const sent = [];
    createTelemetry({ enabled: false, send: () => sent.push(1) }).track('visit');
    const tel = createTelemetry({ send: () => { throw new Error('offline'); } });
    expect(() => tel.track('visit')).not.toThrow();
    const ok = createTelemetry({ send: () => sent.push(1) });
    ok.track('hack');
    expect(sent.length).toBe(0);
  });

  it('reads the traffic source: domain only, utm tags, and direct', () => {
    const host = 'paperplane.varunest.com';
    expect(trafficSource({ referrer: 'https://www.reddit.com/r/games/comments/xyz?x=1', search: '', hostname: host }))
      .toEqual({ rf: 'reddit.com', us: '', uc: '' });
    expect(trafficSource({ referrer: '', search: '?utm_source=Newsletter&utm_campaign=Dec+2026', hostname: host }))
      .toEqual({ rf: 'direct', us: 'newsletter', uc: 'dec-2026' });
    expect(trafficSource({ referrer: `https://${host}/stats`, hostname: host }).rf).toBe('direct');
    expect(trafficSource({ referrer: 'not a url', search: '?utm_source=<script>', hostname: host })).toEqual({ rf: 'direct', us: '', uc: '' });
    expect(trafficSource({ referrer: 'https://l.facebook.com/l.php?u=x', hostname: host }).rf).toBe('facebook.com');
  });

  it('sends the source with the visit only, in a shape the server accepts', () => {
    const sent = [];
    const tel = createTelemetry({ send: (u, b) => sent.push(JSON.parse(b)), now: () => 0,
      source: trafficSource({ referrer: 'https://t.co/abc', search: '?utm_source=x', hostname: 'h' }) });
    tel.track('visit'); tel.track('title');
    expect(sent[0]).toMatchObject({ e: 'visit', rf: 't.co', us: 'x', uc: '' });
    expect(sent[1].rf).toBeUndefined();
    for (const b of sent) expect(parseEvent(JSON.stringify(b))).not.toBeNull();
  });

  it('caps a runaway loop', () => {
    let n = 0;
    const tel = createTelemetry({ send: () => { n += 1; } });
    for (let i = 0; i < 2000; i++) tel.track('title');
    expect(n).toBe(400);
  });
});
