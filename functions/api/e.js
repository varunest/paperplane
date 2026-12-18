// POST /api/e — one anonymous play event from the game (src/telemetry/client.js),
// written to Workers Analytics Engine (binding EVENTS, see wrangler.toml).
//
// Data point layout (the stats query in functions/api/stats.js reads these):
//   index1  = session id (random per page load)
//   blob1   = event        blob2 = kind (surface / choice / state)
//   blob3   = country      blob4 = device ('mobile' | 'desktop')
//   blob5   = distance bucket ('' outside runs)
//   blob6   = referring domain or 'direct'   blob7 = utm_source   blob8 = utm_campaign
//             (visit events only; '' on other events and on visits before 2026-12-18)
//   double1 = run number in the visit   double2 = distance (m)
//   double3 = seconds (run length for run events, else time on page)
//   double4 = returning visitor (0/1)
// No IP address, user agent or cookie is stored.

import { parseEvent } from './_event.js';

export async function onRequestPost({ request, env }) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 1024) return new Response(null, { status: 413 });
  let raw;
  try { raw = await request.text(); } catch { return new Response(null, { status: 400 }); }
  if (raw.length > 1024) return new Response(null, { status: 413 });

  const ev = parseEvent(raw);
  if (!ev) return new Response(null, { status: 400 });

  const country = (request.cf && typeof request.cf.country === 'string') ? request.cf.country.slice(0, 2) : '';
  try {
    env.EVENTS?.writeDataPoint({
      indexes: [ev.sid],
      blobs: [ev.e, ev.k, country, ev.m ? 'mobile' : 'desktop', ev.b, ev.rf, ev.us, ev.uc],
      doubles: [ev.n, ev.d, ev.t, ev.r],
    });
  } catch { /* never fail the beacon */ }
  return new Response(null, { status: 204 });
}

export function onRequest() {
  return new Response(null, { status: 405, headers: { allow: 'POST' } });
}
