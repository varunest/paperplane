import { describe, it, expect, beforeEach } from 'vitest';
import { aggregate, statsQueries, sourceLabel } from '../../functions/api/_stats.js';
import { verifyAccess, _resetCertCache } from '../../functions/api/_access.js';
import { onRequestGet } from '../../functions/api/stats.js';
import { demoRows } from '../../src/stats/demo.js';

describe('stats queries', () => {
  it('clamps the window to 1..90 days and only interpolates the number', () => {
    expect(statsQueries('7').days).toBe(7);
    expect(statsQueries('9999').days).toBe(90);
    expect(statsQueries("1'; DROP TABLE x; --").days).toBe(30);
    expect(statsQueries(-5).sessions).toContain("INTERVAL '1' DAY");
  });
});

describe('aggregate', () => {
  const rows = {
    sessions: [
      // a: visited, played 3 runs, best 640 m
      { sid: 'a', e: 'visit', n: 1, dmax: 0, ret: 0 }, { sid: 'a', e: 'title', n: 3, dmax: 0, ret: 0 },
      { sid: 'a', e: 'throw', n: 3, dmax: 0, ret: 0 }, { sid: 'a', e: 'end', n: 3, dmax: 640, ret: 0 },
      // b: visited and left on the title
      { sid: 'b', e: 'visit', n: 1, dmax: 0, ret: 1 }, { sid: 'b', e: 'title', n: 1, dmax: 0, ret: 1 },
      // c: delivered on the second run
      { sid: 'c', e: 'visit', n: 1, dmax: 0, ret: 0 }, { sid: 'c', e: 'throw', n: 2, dmax: 0, ret: 0 },
      { sid: 'c', e: 'end', n: 1, dmax: 300, ret: 0 }, { sid: 'c', e: 'delivered', n: 1, dmax: 2000, ret: 0 },
      // d: no visit row (outside the window): ignored
      { sid: 'd', e: 'throw', n: 5, dmax: 0, ret: 0 },
    ],
    kinds: [
      { e: 'end', kind: 'wall', bucket: '500', n: 2, tsum: 60 }, { e: 'end', kind: 'roof', bucket: '300', n: 2, tsum: 40 },
      { e: 'delivered', kind: '', bucket: '', n: 1, tsum: 170 },
      { e: 'choice', kind: 'keep', bucket: '', n: 1, tsum: 0 },
      { e: 'leave', kind: 'title', bucket: '', n: 1, tsum: 0 },
    ],
    visits: [{ country: 'IN', device: 'desktop', n: 2 }, { country: 'US', device: 'mobile', n: 1 }],
    daily: [{ day: '2026-12-01 00:00:00', e: 'visit', n: 3 }, { day: '2026-12-01 00:00:00', e: 'throw', n: 5 }],
  };

  it('breaks visits down by source and campaign, with play and delivery rates', () => {
    const d = aggregate({ ...rows, sources: [
      { sid: 'a', ref: 'reddit.com', us: '', uc: '' },
      { sid: 'b', ref: 'reddit.com', us: '', uc: '' },
      { sid: 'c', ref: 't.co', us: 'newsletter', uc: 'dec' },
    ] });
    expect(d.sources).toEqual([
      { key: 'reddit.com', visits: 2, players: 1, delivered: 0, playRate: 50, deliveryRate: 0 },
      { key: 'newsletter', visits: 1, players: 1, delivered: 1, playRate: 100, deliveryRate: 100 },
    ]);
    expect(d.campaigns).toEqual([{ key: 'dec', visits: 1, players: 1, delivered: 1, playRate: 100, deliveryRate: 100 }]);
    // visits recorded before source tracking have no source row, or an empty one
    expect(aggregate(rows).sources).toEqual([{ key: 'unknown', visits: 3, players: 2, delivered: 1, playRate: 66.7, deliveryRate: 33.3 }]);
    expect(sourceLabel({ ref: 'direct' })).toBe('direct');
    expect(sourceLabel({ ref: '' })).toBe('unknown');
  });

  it('computes the headline rates', () => {
    const { totals } = aggregate(rows, 30);
    expect(totals).toMatchObject({
      visits: 3, players: 2, playRate: 66.7, bounceRate: 33.3, runs: 5, runsPerPlayer: 2.5,
      deliveries: 1, completionRate: 50, deliveryPerRun: 20, returningShare: 33.3, avgRunSeconds: 25,
    });
  });

  it('builds the funnel from per-visit reach', () => {
    const f = Object.fromEntries(aggregate(rows).funnel.map((s) => [s.step, s.sessions]));
    expect(f).toEqual({
      visited: 3, 'saw the title': 2, 'threw the plane': 2,
      'flew 100 m': 2, 'flew 500 m': 2, 'flew 1000 m': 1, 'flew 1500 m': 1, 'delivered the letter': 1,
    });
  });

  it('orders drop-off buckets by distance and endings by count', () => {
    const d = aggregate(rows);
    expect(d.dropoff.map((b) => b.bucket)).toEqual(['300', '500']);
    expect(d.endings[0].n).toBe(2);
    expect(d.choices).toEqual({ keep: 1 });
    expect(d.devices).toEqual({ desktop: 2, mobile: 1 });
    expect(d.daily).toEqual([{ day: '2026-12-01', visit: 3, throw: 5, delivered: 0 }]);
  });

  it('handles no data', () => {
    const d = aggregate({});
    expect(d.totals.visits).toBe(0);
    expect(d.totals.completionRate).toBe(0);
  });

  it('digests the demo rows without NaN', () => {
    const d = aggregate(demoRows(30), 30);
    expect(d.totals.visits).toBeGreaterThan(100);
    expect(JSON.stringify(d)).not.toMatch(/NaN|null/);
  });
});

// --- Cloudflare Access token verification (fail closed) ---
const b64u = (buf) => Buffer.from(buf).toString('base64url');
async function makeKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1', alg: 'RS256' };
  return { kp, jwk };
}
async function sign(kp, payload, header = { alg: 'RS256', kid: 'k1' }) {
  const h = b64u(JSON.stringify(header)), p = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

describe('verifyAccess', () => {
  const team = 'https://team.cloudflareaccess.com', aud = 'aud-123';
  const env = { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud };
  let keys;
  beforeEach(async () => { _resetCertCache(); keys = keys ?? (await makeKeys()); });
  const fetchImpl = async () => new Response(JSON.stringify({ keys: [keys.jwk] }));
  const req = (token) => new Request('https://x/api/stats', { headers: token ? { 'cf-access-jwt-assertion': token } : {} });
  const exp = Math.floor(Date.now() / 1000) + 600;

  it('accepts a valid token', async () => {
    const t = await sign(keys.kp, { aud: [aud], iss: team, exp, email: 'me@example.com' });
    expect(await verifyAccess(req(t), env, { fetchImpl })).toMatchObject({ email: 'me@example.com' });
  });

  it('rejects missing config, missing token, wrong audience, expired, tampered or unsigned tokens', async () => {
    const good = await sign(keys.kp, { aud: [aud], iss: team, exp });
    expect(await verifyAccess(req(good), {}, { fetchImpl })).toBeNull();
    expect(await verifyAccess(req(null), env, { fetchImpl })).toBeNull();
    expect(await verifyAccess(req(await sign(keys.kp, { aud: ['other'], iss: team, exp })), env, { fetchImpl })).toBeNull();
    expect(await verifyAccess(req(await sign(keys.kp, { aud: [aud], iss: team, exp: 1 })), env, { fetchImpl })).toBeNull();
    const [h, , s] = good.split('.');
    const forged = `${h}.${b64u(JSON.stringify({ aud: [aud], iss: team, exp, email: 'evil@x' }))}.${s}`;
    expect(await verifyAccess(req(forged), env, { fetchImpl })).toBeNull();
    const none = `${b64u(JSON.stringify({ alg: 'none', kid: 'k1' }))}.${b64u(JSON.stringify({ aud: [aud], exp }))}.`;
    expect(await verifyAccess(req(none), env, { fetchImpl })).toBeNull();
  });

  it('the stats endpoint answers 403 without a valid login', async () => {
    const res = await onRequestGet({ request: req(null), env });
    expect(res.status).toBe(403);
  });
});
