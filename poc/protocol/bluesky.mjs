import { get } from './http.mjs';

const API = 'https://public.api.bsky.app/xrpc';

export async function follows(actor, limit = 5) {
  const r = await get(`${API}/app.bsky.graph.getFollows?actor=${encodeURIComponent(actor)}&limit=${limit}`);
  if (!r.ok) return { error: `getFollows ${r.status}`, accounts: [] };
  return { error: null, next: !!r.body.cursor, accounts: r.body.follows.map((a) => ({ handle: a.handle, did: a.did })) };
}

const rkey = (uri) => uri.split('/').pop();
function media(e) {
  const out = { pictures: [], video_still: null };
  if (!e) return out;
  const t = e.$type || '';
  if (t.startsWith('app.bsky.embed.images')) out.pictures = e.images.map((i) => i.fullsize);
  else if (t.startsWith('app.bsky.embed.video')) out.video_still = e.thumbnail || null;
  else if (t.startsWith('app.bsky.embed.external') && e.external?.thumb) out.pictures = [e.external.thumb];
  else if (t.startsWith('app.bsky.embed.recordWithMedia')) return media(e.media);
  return out;
}

const mapItem = (it) => {
  const p = it.post;
  return {
    source: 'bluesky',
    author: p.author.displayName || p.author.handle,
    time: p.record.createdAt,
    text: p.record.text || '',
    ...media(p.embed),
    link: `https://bsky.app/profile/${p.author.handle}/post/${rkey(p.uri)}`,
    is_repost: it.reason?.$type === 'app.bsky.feed.defs#reasonRepost',
    reposted_by: it.reason?.by?.handle,
  };
};

// Best route: public AppView author feed, posts_no_replies; reposts are marked by `reason`.
export async function postsApi(actor, n = 30) {
  const r = await get(`${API}/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&filter=posts_no_replies&limit=${n}`);
  if (!r.ok) return { error: `getAuthorFeed ${r.status}`, posts: [], raw: null };
  return { error: null, posts: r.body.feed.map(mapItem), raw: r.body };
}

// Fallback route: profile RSS (302 handle -> did). Only ~6 items, no pictures, no per-item author, no reposts.
export async function postsRss(actor) {
  const r = await get(`https://bsky.app/profile/${encodeURIComponent(actor)}/rss`, { text: true });
  if (!r.ok) return { error: `rss ${r.status}`, posts: [], raw: null };
  const posts = [...r.body.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => {
    const tag = (t) => (x.match(new RegExp(`<${t}[^>]*>([^<]*)</${t}>`)) || [])[1] || '';
    return { source: 'bluesky', author: actor, time: new Date(tag('pubDate')).toISOString(), text: tag('description').replace(/&#xA;/g, '\n').replace(/&#39;/g, "'").replace(/&amp;/g, '&'), pictures: [], video_still: null, link: tag('link'), is_repost: false };
  });
  return { error: null, posts, raw: r.body };
}
