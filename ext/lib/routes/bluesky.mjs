// Route 2, Bluesky: the public AppView API (no login, no cookies) -> the common post shape. The caller supplies fetch.
const API = 'https://public.api.bsky.app/xrpc';
const rkey = (uri) => String(uri).split('/').pop();

function media(e) {
  const out = { images: [], videos: [] };
  if (!e) return out;
  const t = e.$type || '';
  if (t.startsWith('app.bsky.embed.images')) out.images = (e.images || []).map((i) => i.fullsize).filter(Boolean);
  else if (t.startsWith('app.bsky.embed.video')) out.still = e.thumbnail || null;
  else if (t.startsWith('app.bsky.embed.external') && e.external && e.external.thumb) out.images = [e.external.thumb];
  else if (t.startsWith('app.bsky.embed.recordWithMedia')) return media(e.media);
  return out;
}

// one entry of getAuthorFeed's `feed` -> post. Reposts carry `reason`.
export function mapBlueskyItem(it) {
  const p = it.post, m = media(p.embed), link = `https://bsky.app/profile/${p.author.handle}/post/${rkey(p.uri)}`;
  return {
    source: 'bluesky', author: p.author.displayName || p.author.handle, time: p.record.createdAt, time_text: null, text: p.record.text || '',
    images: m.images, videos: m.still ? [{ poster: m.still, link }] : [], link, link_kind: 'post',
    is_repost: !!(it.reason && it.reason.$type === 'app.bsky.feed.defs#reasonRepost'),
  };
}
export const mapBlueskyFeed = (body) => (body.feed || []).map(mapBlueskyItem);

const getJson = async (fetch, url) => { const r = await fetch(url, { credentials: 'omit' }); if (!r.ok) throw new Error(`bluesky ${r.status}`); return r.json(); };
// handles the account follows (first page). A user gives only their own public handle.
export async function blueskyFollows(actor, { fetch = globalThis.fetch, limit = 100 } = {}) {
  const b = await getJson(fetch, `${API}/app.bsky.graph.getFollows?actor=${encodeURIComponent(actor)}&limit=${limit}`);
  return (b.follows || []).map((a) => a.handle);
}
// an account's posts (no replies); reposts flagged
export async function blueskyPosts(actor, { fetch = globalThis.fetch, limit = 30 } = {}) {
  return mapBlueskyFeed(await getJson(fetch, `${API}/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&filter=posts_no_replies&limit=${limit}`));
}
