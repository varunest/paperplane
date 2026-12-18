// Made-up Analytics Engine rows for previewing /stats?demo=1 (never used in production data).
import { bucketOf } from '../telemetry/client.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function demoRows(days = 30) {
  const r = rng(1207 + days);
  const sources = [];
  const refs = ['direct', 'direct', 'direct', 't.co', 'reddit.com', 'news.ycombinator.com', 'instagram.com', 'google.com', 'linkedin.com'];
  const sessions = [], kindsMap = new Map(), visitsMap = new Map(), dailyMap = new Map();
  const add = (map, key, row, n = 1, t = 0) => {
    const o = map.get(key) ?? { ...row, n: 0, tsum: 0 };
    o.n += n; o.tsum += t; map.set(key, o);
  };
  const countries = ['IN', 'US', 'GB', 'DE', 'NL', 'CA', 'FR', 'JP'];
  const surfaces = ['wall', 'wall', 'street', 'roof', 'roof', 'park', 'water', 'tree', 'balcony', 'pond', 'cafe', 'fountain'];
  const total = Math.round(12 * days + r() * 20);
  for (let i = 0; i < total; i++) {
    const sid = `demo${i.toString(36).padStart(8, '0')}`;
    const day = new Date(Date.now() - Math.floor(r() * days) * 86400000).toISOString().slice(0, 10);
    const ret = r() < 0.18 ? 1 : 0;
    const rows = { visit: 1, title: 1 };
    const country = countries[Math.floor(r() * r() * countries.length)];
    const dev = r() < 0.3 ? 'mobile' : 'desktop';
    const tagged = r() < 0.15;
    sources.push({ sid, ref: refs[Math.floor(r() * refs.length)], us: tagged ? 'newsletter' : '', uc: tagged ? 'december' : '' });
    add(visitsMap, `${country}|${dev}`, { country, device: dev });
    add(dailyMap, `${day}|visit`, { day, e: 'visit' });
    let dmax = 0, state = 'title';
    if (r() < 0.72) {
      const runs = 1 + Math.floor(r() * r() * 7);
      rows.throw = runs;
      for (let k = 0; k < runs; k++) {
        add(dailyMap, `${day}|throw`, { day, e: 'throw' });
        const d = Math.round(1990 * Math.pow(r(), 1.6 - Math.min(0.6, k * 0.12)));
        if (r() < 0.05 + k * 0.03) {
          rows.delivered = (rows.delivered || 0) + 1; dmax = Math.max(dmax, 2000);
          add(kindsMap, 'delivered', { e: 'delivered', kind: '', bucket: '' }, 1, 160);
          add(dailyMap, `${day}|delivered`, { day, e: 'delivered' });
          const ch = r() < 0.4 ? 'keep' : 'again';
          add(kindsMap, `choice|${ch}`, { e: 'choice', kind: ch, bucket: '' });
          state = 'note';
        } else {
          rows.end = (rows.end || 0) + 1; dmax = Math.max(dmax, d);
          const kind = surfaces[Math.floor(r() * surfaces.length)];
          add(kindsMap, `end|${kind}|${bucketOf(d)}`, { e: 'end', kind, bucket: bucketOf(d) }, 1, d / 11);
          state = r() < 0.5 ? 'end' : 'flight';
        }
      }
    }
    add(kindsMap, `leave|${state}`, { e: 'leave', kind: state, bucket: '' });
    for (const [e, n] of Object.entries(rows)) sessions.push({ sid, e, n, dmax: e === 'end' || e === 'delivered' ? dmax : 0, ret });
  }
  const daily = [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day));
  const visits = [...visitsMap.values()].map(({ country, device, n }) => ({ country, device, n }));
  return { sessions, kinds: [...kindsMap.values()], visits, daily, sources };
}
