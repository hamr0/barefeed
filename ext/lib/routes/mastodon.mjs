// Route 2, Mastodon: the instance's public API (no token for public accounts) -> the common post shape. The caller supplies fetch.
import { htmlToText } from './text.mjs';

// one status -> post. A boost (`reblog`) is the original post, flagged.
export function mapStatus(s) {
  const o = s.reblog || s, media = o.media_attachments || [];
  const still = media.filter((m) => m.type === 'video' || m.type === 'gifv').map((m) => m.preview_url)[0] || null;
  return {
    source: 'mastodon', author: o.account.display_name || o.account.acct, time: o.created_at, time_text: null, text: htmlToText(o.content),
    images: media.filter((m) => m.type === 'image').map((m) => m.url), videos: still ? [{ poster: still, link: o.url }] : [],
    link: o.url, link_kind: 'post', is_repost: !!s.reblog,
  };
}
export const mapStatuses = (list) => (list || []).map(mapStatus);

const getJson = async (fetch, url) => { const r = await fetch(url, { credentials: 'omit' }); if (!r.ok) throw new Error(`mastodon ${r.status}`); return r.json(); };
const lookup = (fetch, instance, user) => getJson(fetch, `https://${instance}/api/v1/accounts/lookup?acct=${encodeURIComponent(user)}`);

// accounts a user follows, as { user, instance } (first page). Empty list with following_count > 0 = hidden: the caller needs a manual list.
export async function mastodonFollows({ user, instance }, { fetch = globalThis.fetch, limit = 80 } = {}) {
  const me = await lookup(fetch, instance, user);
  const list = await getJson(fetch, `https://${instance}/api/v1/accounts/${me.id}/following?limit=${limit}`);
  return { hidden: list.length === 0 && me.following_count > 0, accounts: list.map((a) => ({ user: a.username, instance: new URL(a.url).host })) };
}
export async function mastodonPosts({ user, instance }, { fetch = globalThis.fetch, limit = 20 } = {}) {
  const me = await lookup(fetch, instance, user);
  return mapStatuses(await getJson(fetch, `https://${instance}/api/v1/accounts/${me.id}/statuses?limit=${limit}`));
}
