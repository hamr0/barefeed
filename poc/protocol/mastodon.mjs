import { get } from './http.mjs';

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
export const htmlToText = (h) => decode(String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]+>/g, '')).trim();

const split = (acct, home) => { const [u, i] = acct.split('@'); return { user: u, instance: i || home }; };

// Follow list: lookup on the seed's own instance, then first page of /following (no auth). Remote accounts come as user@other.instance.
export async function follows(seed, limit = 5) {
  const { user, instance } = split(seed, 'mastodon.social');
  const l = await get(`https://${instance}/api/v1/accounts/lookup?acct=${user}`);
  if (!l.ok) return { error: `lookup ${l.status}`, accounts: [] };
  const f = await get(`https://${instance}/api/v1/accounts/${l.body.id}/following?limit=${limit}`);
  if (!f.ok) return { error: `following ${f.status}`, accounts: [] };
  const hidden = f.body.length === 0 && l.body.following_count > 0;
  return { error: hidden ? 'following list empty/hidden' : null, next: /rel="next"/.test(f.headers.link || ''), accounts: f.body.map((a) => ({ handle: `${a.username}@${new URL(a.url).host}`, instance: new URL(a.url).host, user: a.username })) };
}

const mapStatus = (s) => {
  const o = s.reblog || s;
  const media = o.media_attachments || [];
  return {
    source: 'mastodon',
    author: o.account.display_name || o.account.acct,
    time: o.created_at,
    text: htmlToText(o.content),
    pictures: media.filter((m) => m.type === 'image').map((m) => m.url),
    video_still: media.filter((m) => m.type === 'video' || m.type === 'gifv').map((m) => m.preview_url)[0] || null,
    link: o.url,
    is_repost: !!s.reblog,
    reposted_by: s.reblog ? s.account.acct : undefined,
  };
};

// Best route: public statuses API on the account's own instance (boosts included, flagged via .reblog).
export async function postsApi({ user, instance }, n = 20) {
  const l = await get(`https://${instance}/api/v1/accounts/lookup?acct=${user}`);
  if (!l.ok) return { error: `lookup ${l.status}`, posts: [], raw: null };
  const s = await get(`https://${instance}/api/v1/accounts/${l.body.id}/statuses?limit=${n}`);
  if (!s.ok) return { error: `statuses ${s.status}`, posts: [], raw: null };
  return { error: null, posts: s.body.map(mapStatus), raw: s.body };
}

// Fallback route: per-account RSS. Boosts are not in it, no per-item author, pictures only as media:content.
export async function postsRss({ user, instance }) {
  const r = await get(`https://${instance}/@${user}.rss`, { text: true });
  if (!r.ok) return { error: `rss ${r.status}`, posts: [], raw: null };
  const title = (r.body.match(/<channel>\s*<title>([^<]*)/) || [])[1] || user;
  const posts = [...r.body.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => {
    const tag = (t) => (x.match(new RegExp(`<${t}[^>]*>([^<]*)</${t}>`)) || [])[1] || '';
    const imgs = [...x.matchAll(/<media:content url="([^"]+)"[^>]*medium="image"/g)].map((m) => m[1]);
    const vid = x.match(/<media:content [^>]*medium="video"[\s\S]*?<media:thumbnail url="([^"]+)"/);
    return { source: 'mastodon', author: decode(title), time: new Date(tag('pubDate')).toISOString(), text: htmlToText(decode(tag('description'))), pictures: imgs, video_still: vid ? vid[1] : null, link: tag('link'), is_repost: false };
  });
  return { error: null, posts, raw: r.body };
}
