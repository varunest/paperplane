import { describe, it, expect } from 'vitest';
import { parseEvent } from '../../functions/api/_event.js';
import { onRequestPost, onRequest } from '../../functions/api/e.js';

const ok = { sid: 'abcdef0123456789', e: 'end', k: 'roof', n: 2, d: 431, t: 12.5, r: 0, m: 1, b: '300' };

describe('event intake', () => {
  it('accepts a valid event and clamps numbers', () => {
    expect(parseEvent(JSON.stringify(ok))).toEqual({ ...ok, rf: '', us: '', uc: '' });
    expect(parseEvent(JSON.stringify({ ...ok, d: 1e12, t: -5, n: 3.6 }))).toMatchObject({ d: 100000, t: 0, n: 4 });
  });

  it('rejects junk', () => {
    for (const bad of [
      'not json', '[]', 'null',
      { ...ok, sid: 'x' }, { ...ok, sid: 'ABC<script>' },
      { ...ok, e: 'purchase' }, { ...ok, e: '__proto__' },
      { ...ok, k: 'Robert); DROP' }, { ...ok, e: 'visit', k: 'roof' },
      { ...ok, e: 'choice', k: 'maybe' }, { ...ok, b: '12345' },
      { ...ok, rf: 't.co' }, { ...ok, e: 'visit', k: '', b: '', rf: 'https://t.co/abc' },
      { ...ok, e: 'visit', k: '', b: '', us: 'A B' }, { ...ok, e: 'visit', k: '', b: '', uc: 'x'.repeat(33) },
    ]) expect(parseEvent(typeof bad === 'string' ? bad : JSON.stringify(bad))).toBeNull();
  });

  it('writes one data point with the documented layout', async () => {
    const points = [];
    const env = { EVENTS: { writeDataPoint: (p) => points.push(p) } };
    const request = new Request('https://x/api/e', { method: 'POST', body: JSON.stringify(ok) });
    request.cf = { country: 'IN' };
    Object.defineProperty(request, 'cf', { value: { country: 'IN' } });
    const res = await onRequestPost({ request, env });
    expect(res.status).toBe(204);
    expect(points).toEqual([{ indexes: [ok.sid], blobs: ['end', 'roof', 'IN', 'mobile', '300', '', '', ''], doubles: [2, 431, 12.5, 0] }]);
  });

  it('stores the traffic source of a visit', async () => {
    const visit = { ...ok, e: 'visit', k: '', b: '', rf: 'news.ycombinator.com', us: 'newsletter', uc: 'dec-2026' };
    expect(parseEvent(JSON.stringify(visit))).toMatchObject({ rf: 'news.ycombinator.com', us: 'newsletter', uc: 'dec-2026' });
    const points = [];
    const request = new Request('https://x/api/e', { method: 'POST', body: JSON.stringify(visit) });
    await onRequestPost({ request, env: { EVENTS: { writeDataPoint: (p) => points.push(p) } } });
    expect(points[0].blobs.slice(5)).toEqual(['news.ycombinator.com', 'newsletter', 'dec-2026']);
  });

  it('refuses oversized and invalid bodies, and other methods', async () => {
    const env = { EVENTS: { writeDataPoint: () => { throw new Error('should not write'); } } };
    const big = new Request('https://x/api/e', { method: 'POST', body: 'x'.repeat(5000) });
    expect((await onRequestPost({ request: big, env })).status).toBe(413);
    const bad = new Request('https://x/api/e', { method: 'POST', body: '{"e":"visit"}' });
    expect((await onRequestPost({ request: bad, env })).status).toBe(400);
    expect(onRequest().status).toBe(405);
  });

  it('still answers 204 if the dataset binding is missing', async () => {
    const request = new Request('https://x/api/e', { method: 'POST', body: JSON.stringify(ok) });
    expect((await onRequestPost({ request, env: {} })).status).toBe(204);
  });
});
