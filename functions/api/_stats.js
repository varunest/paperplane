// The stats queries (Workers Analytics Engine SQL API) and the pure aggregation
// that turns their rows into the numbers the /stats page shows.

export const DATASET = 'paperplane_events';
export const REACH = [100, 500, 1000, 1500];

/** SQL for a window of `days` (1..90). Counts use _sample_interval (AE sampling). */
export function statsQueries(days, dataset = DATASET) {
  const d = Math.min(90, Math.max(1, Math.round(Number(days) || 30)));
  const win = `timestamp > NOW() - INTERVAL '${d}' DAY`;
  return {
    days: d,
    sessions: `SELECT index1 AS sid, blob1 AS e, SUM(_sample_interval) AS n, MAX(double2) AS dmax, MAX(double4) AS ret
      FROM ${dataset} WHERE ${win} GROUP BY sid, e LIMIT 100000 FORMAT JSON`,
    kinds: `SELECT blob1 AS e, blob2 AS kind, blob5 AS bucket, SUM(_sample_interval) AS n, SUM(double3 * _sample_interval) AS tsum
      FROM ${dataset} WHERE ${win} AND blob1 IN ('end', 'choice', 'leave', 'delivered') GROUP BY e, kind, bucket LIMIT 10000 FORMAT JSON`,
    visits: `SELECT blob3 AS country, blob4 AS device, SUM(_sample_interval) AS n
      FROM ${dataset} WHERE ${win} AND blob1 = 'visit' GROUP BY country, device LIMIT 10000 FORMAT JSON`,
    sources: `SELECT index1 AS sid, blob6 AS ref, blob7 AS us, blob8 AS uc
      FROM ${dataset} WHERE ${win} AND blob1 = 'visit' GROUP BY sid, ref, us, uc LIMIT 100000 FORMAT JSON`,
    daily: `SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, blob1 AS e, SUM(_sample_interval) AS n
      FROM ${dataset} WHERE ${win} AND blob1 IN ('visit', 'throw', 'delivered') GROUP BY day, e ORDER BY day LIMIT 10000 FORMAT JSON`,
  };
}

const n = (v) => Number(v) || 0;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const BUCKET_ORDER = ['0', '50', '100', '200', '300', '500', '750', '1000', '1250', '1500', '1750', '2000+'];

/** How a visit's source is labelled: the utm_source tag wins, then the referring domain. */
export function sourceLabel({ ref = '', us = '' } = {}) {
  if (us) return us;
  if (ref === 'direct') return 'direct';
  return ref || 'unknown';  // '' = recorded before source tracking began
}

/** rows: { sessions, kinds, visits, daily, sources } (arrays of AE JSON rows). */
export function aggregate({ sessions = [], kinds = [], visits = [], daily = [], sources = [] }, days = 30) {
  // per session: which events, how many, the farthest run end
  const per = new Map();
  for (const r of sessions) {
    let s = per.get(r.sid);
    if (!s) per.set(r.sid, (s = { ev: {}, dmax: 0, ret: 0 }));
    s.ev[r.e] = (s.ev[r.e] || 0) + n(r.n);
    if (r.e === 'end' || r.e === 'delivered') s.dmax = Math.max(s.dmax, n(r.dmax));
    s.ret = Math.max(s.ret, n(r.ret));
  }
  const all = [...per.values()].filter((s) => s.ev.visit);
  const has = (e) => all.filter((s) => s.ev[e] > 0).length;
  const visitsN = all.length;
  const players = all.filter((s) => s.ev.throw > 0);
  const runs = players.reduce((a, s) => a + s.ev.throw, 0);
  const deliveredSessions = has('delivered');
  const funnel = [
    { step: 'visited', sessions: visitsN },
    { step: 'saw the title', sessions: has('title') },
    { step: 'threw the plane', sessions: players.length },
    ...REACH.map((m) => ({ step: `flew ${m} m`, sessions: players.filter((s) => s.dmax >= m).length })),
    { step: 'delivered the letter', sessions: deliveredSessions },
  ].map((f) => ({ ...f, pct: pct(f.sessions, visitsN) }));

  const endings = {}, buckets = {}, choices = {}, leaveStates = {};
  let runSecs = 0, runCount = 0, deliveries = 0;
  for (const r of kinds) {
    if (r.e === 'end') {
      endings[r.kind || 'unknown'] = (endings[r.kind || 'unknown'] || 0) + n(r.n);
      if (r.bucket) buckets[r.bucket] = (buckets[r.bucket] || 0) + n(r.n);
      runSecs += n(r.tsum); runCount += n(r.n);
    } else if (r.e === 'delivered') {
      deliveries += n(r.n);
    } else if (r.e === 'choice') {
      choices[r.kind] = (choices[r.kind] || 0) + n(r.n);
    } else if (r.e === 'leave') {
      leaveStates[r.kind || 'unknown'] = (leaveStates[r.kind || 'unknown'] || 0) + n(r.n);
    }
  }
  // runs that ended in each distance bucket (deliveries counted separately)
  const dropoff = BUCKET_ORDER.filter((b) => buckets[b]).map((b) => ({ bucket: b, runs: buckets[b] }));

  const countries = {}, devices = {};
  for (const r of visits) {
    if (r.country) countries[r.country] = (countries[r.country] || 0) + n(r.n);
    devices[r.device || 'unknown'] = (devices[r.device || 'unknown'] || 0) + n(r.n);
  }

  // per source: visits, how many of them threw the plane, how many delivered
  const srcOf = new Map(), campOf = new Map();
  for (const r of sources) {
    srcOf.set(r.sid, sourceLabel(r));
    if (r.uc) campOf.set(r.sid, r.uc);
  }
  const bySource = new Map(), byCampaign = new Map();
  const tally = (map, key, s) => {
    let o = map.get(key);
    if (!o) map.set(key, (o = { key, visits: 0, players: 0, delivered: 0 }));
    o.visits += 1;
    if (s.ev.throw > 0) o.players += 1;
    if (s.ev.delivered > 0) o.delivered += 1;
  };
  for (const [sid, s] of per) {
    if (!s.ev.visit) continue;
    tally(bySource, srcOf.get(sid) ?? 'unknown', s);
    if (campOf.has(sid)) tally(byCampaign, campOf.get(sid), s);
  }
  const rates = (o) => ({ ...o, playRate: pct(o.players, o.visits), deliveryRate: pct(o.delivered, o.visits) });
  const ranked = (map) => [...map.values()].sort((a, b) => b.visits - a.visits).slice(0, 15).map(rates);

  const byDay = new Map();
  for (const r of daily) {
    const day = String(r.day).slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, { day, visit: 0, throw: 0, delivered: 0 });
    byDay.get(day)[r.e] = n(r.n);
  }

  return {
    days,
    totals: {
      visits: visitsN,
      players: players.length,
      playRate: pct(players.length, visitsN),          // visits that threw at least once
      bounceRate: pct(visitsN - players.length, visitsN),
      runs,
      runsPerPlayer: players.length ? Math.round((runs / players.length) * 10) / 10 : 0,
      deliveries,
      completionRate: pct(deliveredSessions, players.length), // players who delivered at least once
      deliveryPerRun: pct(deliveries, runs),
      returningShare: pct(all.filter((s) => s.ret).length, visitsN),
      avgRunSeconds: runCount ? Math.round(runSecs / runCount) : 0,
    },
    funnel,
    dropoff,
    endings: sortDesc(endings),
    choices,
    leaveStates: sortDesc(leaveStates),
    countries: sortDesc(countries).slice(0, 12),
    sources: ranked(bySource),
    campaigns: ranked(byCampaign),
    devices,
    daily: [...byDay.values()],
  };
}

const sortDesc = (o) => Object.entries(o).map(([k, v]) => ({ key: k, n: v })).sort((a, b) => b.n - a.n);
