// Polite public GET: generic User-Agent, no credentials, records status + interesting headers.
const UA = 'barefeed-poc';
export const log = [];
export async function get(url, { text = false } = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: text ? '*/*' : 'application/json' }, credentials: 'omit', redirect: 'follow' });
  const h = {};
  for (const [k, v] of r.headers) if (/^(access-control-|x-ratelimit|ratelimit|retry-after|link$|cache-control)/.test(k)) h[k] = v;
  log.push({ url, status: r.status, headers: h });
  const body = r.ok ? (text ? await r.text() : await r.json()) : null;
  return { ok: r.ok, status: r.status, headers: h, body };
}
