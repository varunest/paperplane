// Verifies the Cloudflare Access login token on a request (fail closed).
// Access sits in front of /stats* and /api/stats; this check makes the data
// endpoint safe even if the Access policy is ever removed or misconfigured.
//   env.ACCESS_TEAM_DOMAIN  e.g. "https://yourteam.cloudflareaccess.com"
//   env.ACCESS_AUD          the Access application's "Application Audience (AUD) tag"

const b64urlToBytes = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

let certCache = { url: '', at: 0, keys: [] };

async function accessKeys(team, fetchImpl) {
  const url = `${team.replace(/\/$/, '')}/cdn-cgi/access/certs`;
  if (certCache.url === url && Date.now() - certCache.at < 10 * 60 * 1000) return certCache.keys;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`certs ${res.status}`);
  const { keys = [] } = await res.json();
  certCache = { url, at: Date.now(), keys };
  return keys;
}

/** Returns the verified token payload, or null. Never throws. */
export async function verifyAccess(request, env, { fetchImpl = fetch, now = Date.now() } = {}) {
  try {
    const team = env.ACCESS_TEAM_DOMAIN, aud = env.ACCESS_AUD;
    if (!team || !aud) return null;
    const token = request.headers.get('cf-access-jwt-assertion');
    if (!token) return null;
    const [h, p, sig] = token.split('.');
    if (!h || !p || !sig) return null;
    const header = b64urlJson(h);
    if (header.alg !== 'RS256') return null;
    const jwk = (await accessKeys(team, fetchImpl)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const payload = b64urlJson(p);
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (payload.iss && payload.iss.replace(/\/$/, '') !== team.replace(/\/$/, '')) return null;
    const t = now / 1000;
    if (!Number.isFinite(payload.exp) || payload.exp < t) return null;
    if (Number.isFinite(payload.nbf) && payload.nbf > t + 60) return null;
    return payload;
  } catch {
    return null;
  }
}

export function _resetCertCache() { certCache = { url: '', at: 0, keys: [] }; }
