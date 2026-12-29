// Route detection for routes 1 and 2, from what the page itself says (no table of sites).
//   pageSignals(document) runs in the page and returns plain JSON; detectRoute(signals) is pure.
//   -> { route: 2, network: 'bluesky', handle } | { route: 2, network: 'mastodon', instance, handle } | { route: 1, feedUrl, format, title } | { route: 'page' }
// Open protocols are tried before a feed link on the same page: the profile RSS that Bluesky and Mastodon offer is poor (no
// pictures, no boosts, no per-item author), their public APIs are complete.

// Page-side. Must not use anything outside itself.
export function pageSignals(document, opts = {}) {
  const base = opts.base || document.location.href;
  const abs = (u) => { try { return new URL(u, base).href; } catch { return null; } };
  const links = Array.from(document.querySelectorAll('link[rel~="alternate"][href]')).map((l) => ({
    type: (l.getAttribute('type') || '').toLowerCase(), href: l.getAttribute('href').startsWith('at://') ? l.getAttribute('href') : abs(l.getAttribute('href')), title: l.getAttribute('title') || '',
  })).filter((l) => l.href);
  const meta = (n) => { const m = document.querySelector(`meta[name="${n}"],meta[property="${n}"]`); return m ? m.getAttribute('content') || '' : ''; };
  return {
    url: base, links,
    generator: meta('generator'), siteName: meta('og:site_name'),
    mastodonRoot: !!document.getElementById('mastodon'), mastodonState: !!document.querySelector('script#initial-state[type="application/json"]'),
  };
}

// Matched against the whole media type, parameters aside: "application/json+oembed" is no feed.
const FEED_TYPES = [[/^application\/rss\+xml$/, 'rss'], [/^application\/atom\+xml$/, 'atom'], [/^application\/(?:feed\+)?json$/, 'json'], [/^(?:text|application)\/xml$/, 'rss']];
const essence = (type) => type.split(';')[0].trim();
const formatOf = (type) => { for (const [re, f] of FEED_TYPES) if (re.test(essence(type))) return f; return null; };
// Plain JSON is how JSON Feed 1.0 was advertised, and also how a site points at its API: taken only when nothing else is a feed.
const vague = (l) => Number(essence(l.type) === 'application/json');
const COMMENTS = /comment|reactie|repl/i;

function detectBluesky(s) {
  const at = s.links.map((l) => l.href.match(/^at:\/\/(did:[a-z]+:[^/]+)\//)).find(Boolean);
  let path = [];
  try { path = new URL(s.url).pathname.split('/').filter(Boolean); } catch { /* no url */ }
  const handle = path[0] === 'profile' && path[1] ? decodeURIComponent(path[1]) : null;
  let host = '';
  try { host = new URL(s.url).hostname; } catch { /* no url */ }
  const isBsky = !!at || /bskyweb/i.test(s.generator) || (handle && /^bsky\.app$/i.test(host));
  return isBsky && (handle || at) ? { route: 2, network: 'bluesky', handle: handle || at[1] } : null;
}

function detectMastodon(s) {
  if (!s.mastodonRoot && !s.mastodonState) return null;
  const actor = s.links.find((l) => /activity\+json|ld\+json/.test(l.type) && /\/users\/[^/]+$/.test(l.href));
  let instance = null, handle = null;
  try { instance = new URL(actor ? actor.href : s.url).host; } catch { return null; }
  if (actor) handle = actor.href.match(/\/users\/([^/]+)$/)[1];
  else { const m = new URL(s.url).pathname.match(/^\/@([^/]+)/); if (m) handle = decodeURIComponent(m[1]); }
  return { route: 2, network: 'mastodon', instance, handle };
}

function detectFeed(s) {
  const feeds = s.links.map((l) => ({ ...l, format: formatOf(l.type) })).filter((l) => l.format && /^https?:/.test(l.href)).sort((a, b) => vague(a) - vague(b));
  if (!feeds.length) return null;
  const f = feeds.find((l) => !COMMENTS.test(l.title)) || feeds[0];
  return { route: 1, feedUrl: f.href, format: f.format, title: f.title, others: feeds.filter((x) => x !== f).map((x) => x.href) };
}

// The main label of a host's domain: what the reading's posts carry as their source.
export const siteOf = (host) => { const p = host.replace(/^www\./, '').split('.'); return (p.length > 1 ? p[p.length - 2] : p[0]).replace(/[^a-z0-9-]/gi, '') || 'site'; };
// The name over the reading: what the page calls itself (og:site_name, without a trailing note in brackets) when that is a short
// line, else the main label of its domain with a capital. An IP address or localhost stays as it is.
export function siteTitle(ogName, host) {
  const own = String(ogName || '').replace(/\s+/g, ' ').trim().replace(/ ?(?:\([^()]*\)|\[[^[\]]*\])$/, '');
  if (own && own.length <= 60) return own;
  if (!host || host === 'localhost' || /^[\d.]+$|:/.test(host)) return host;
  const label = siteOf(host.replace(/\.(?:co|com|org|net|ac|gov|edu)(\.[a-z]{2})$/i, '$1'));   // example.co.uk is Example, not Co
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export const detectRoute = (s) => detectBluesky(s) || detectMastodon(s) || detectFeed(s) || { route: 'page' };
