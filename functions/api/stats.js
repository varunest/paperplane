// GET /api/stats?days=30 — aggregated play stats for the private /stats page.
// Requires a valid Cloudflare Access login (see _access.js) and two secrets:
//   CF_ACCOUNT_ID, CF_API_TOKEN (an API token with "Account Analytics: Read").

import { verifyAccess } from './_access.js';
import { statsQueries, aggregate, DATASET } from './_stats.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
});

export async function onRequestGet({ request, env }) {
  if (!(await verifyAccess(request, env))) return json({ error: 'forbidden' }, 403);
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return json({ error: 'stats not configured (CF_ACCOUNT_ID / CF_API_TOKEN)' }, 500);

  const days = new URL(request.url).searchParams.get('days');
  const q = statsQueries(days, env.EVENTS_DATASET || DATASET);
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`;
  const run = async (sql) => {
    const res = await fetch(url, { method: 'POST', body: sql, headers: { authorization: `Bearer ${env.CF_API_TOKEN}` } });
    if (!res.ok) throw new Error(`analytics query failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return (await res.json()).data ?? [];
  };
  try {
    const [sessions, kinds, visits, daily] = await Promise.all([run(q.sessions), run(q.kinds), run(q.visits), run(q.daily)]);
    return json(aggregate({ sessions, kinds, visits, daily }, q.days));
  } catch (err) {
    return json({ error: String(err.message || err) }, 502);
  }
}
