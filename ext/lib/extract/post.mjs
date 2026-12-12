// Post building: one tree block + what the page-side reader found -> a draft carrying the filter flags;
// publish() turns a draft that passed the filters into the post other code sees.
import { squash, textOf, firstHeading } from './tree.mjs';
import { AD_RE, adMarker, notFollowed, socialContext, isEngagement } from './filters.mjs';
import { cleanAuthor, relTime, splitPictures, videosOf } from './fields.mjs';
import { htmlToText, hasMarkup } from '../routes/text.mjs';

// Text of a post: StaticText leaves outside buttons, without the author echo, counters, relative times, markers,
// engagement lines, and the activity header (skipNode).
export function postText(block, author, skipNode = null) {
  const parts = [];
  const rec = (n, inBtn) => {
    if (n === skipNode) return;
    if (n.role === 'StaticText') {
      let t = squash(n.name);
      if (hasMarkup(t)) t = squash(htmlToText(t));   // a page that put raw HTML in a text node (Mastodon's server-rendered posts)
      if (!inBtn && !/^Item \d+ of \d+$/.test(t) && t.length > 1 && !/^[\d.,kKM]+$/.test(t)
        && !/^\d+\s*(s|m|h|d|w|mo|y|mins?\.?|uur|u)\b.*(•|ago|geleden)?$/i.test(t) && t !== author
        && !/^(r\/|u\/)\S+$/.test(t) && !AD_RE.test(t) && !isEngagement(t)) parts.push(t);
      return;
    }
    n.children.forEach((c) => rec(c, inBtn || n.role === 'button'
      || (n.role === 'link' && author && n.name.startsWith(author)) || (n.role === 'link' && /^[\d.,]+[kKM]?(\s|$)/.test(n.name))));
  };
  rec(block, false);
  return parts.join('\n');
}

// Activity headers of a batch of blocks, computed before the page read so the read can skip the header's anchors.
export const contextsOf = (blocks) => blocks.map(socialContext);
export const skipRef = (ctx) => (ctx && !ctx.only ? ctx.hdr.ref : null);

// meta = the page-side reading of this block ({} when there is none)
export function buildDraft(block, meta, ctx, { site, screenNo, container }) {
  const m = meta || {};
  const link = m.link || m.authorHref || null;
  const { images, stills } = splitPictures(m.images, m.posters);
  const author = cleanAuthor(m.author);
  return {
    ref: block.ref, screen: screenNo, container,
    // flags: read by the filters, never published
    ad: adMarker(block), heading: firstHeading(block), context: ctx ? ctx.line : null, notFollowed: notFollowed(block),
    contextOnly: !!(ctx && ctx.only), fallbackText: textOf(block).slice(0, 200),
    // fields
    author, text: postText(block, author, ctx && !ctx.only ? ctx.hdr : null),
    images, videos: videosOf(stills, m.files, link), ...(m.sensitive ? { sensitive: true } : {}),
    link, link_kind: m.link ? 'post' : m.authorHref ? 'author' : null,
    time: m.time || null,
    y: m.y, h: m.h, x: m.x, w: m.w, dbg: m.dbg,
    time_text: relTime(block), source: site,
  };
}

// Draft that passed the filters -> post. The diagnosis only matters when there is no post link.
export function publish(d) {
  const { ad, fallbackText, contextOnly, heading, context, notFollowed, ...post } = d;
  post.text = post.text || fallbackText;
  if (post.link_kind === 'post') delete post.dbg;
  return post;
}
// Same post again on another read: same link, else same author + text start.
export const postKey = (p) => (p.link_kind === 'post' ? p.link : p.author + '|' + p.text.slice(0, 80));
