// Post building: one tree block + what the page-side reader found -> a draft carrying the filter flags;
// publish() turns a draft that passed the filters into the post other code sees.
import { squash, textOf, firstHeading } from './tree.mjs';
import { AD_RE, adMarker, notFollowed, socialContext, isEngagement } from './filters.mjs';
import { cleanAuthor, relTime, splitPictures, videosOf, REL_UNITS } from './fields.mjs';
import { htmlToText, hasMarkup } from '../routes/text.mjs';
import { compose, matchPieces, linesOf } from './rich.mjs';

// A line that IS a time or reading time: number and unit, then at most "ago" / "geleden" / "read", then the end or a separator
// ("3h • Edited"). Words going on after it make a sentence ("3 hrs a day of practice").
const TIME_LINE = new RegExp(`^\\d+\\s*(${REL_UNITS})\\b\\.?(\\s+(ago|geleden|read))?\\s*($|[•·|])`, 'i');

const COUNT_LINK = /^[\d.,]+[kKM]?(\s|$)/;   // "0 Go to comments": a counter, not text
// a text leaf that is not post text: counters, times, the author echo, markers, engagement lines
const isChrome = (t, author) => /^Item \d+ of \d+$/.test(t) || t.length <= 1 || /^[\d.,kKM]+$/.test(t) || TIME_LINE.test(t) || t === author
  || /^(r\/|u\/)\S+$/.test(t) || AD_RE.test(t) || isEngagement(t);

// Text of a post: StaticText leaves outside buttons, without the author echo, counters, relative times, markers,
// engagement lines, and the activity header (skipNode). A named heading with no text leaves below it (its name is made from its
// content) is read from the page's text pieces (segs): the linked ones, a title, and not the screen-reader-only ones. Unlinked
// headings stay out: a hidden card label is not always recognisable as hidden.
export function postText(block, author, skipNode = null, segs = null) {
  const parts = [];
  const add = (raw, inBtn) => {
    let t = squash(raw);
    if (hasMarkup(t)) t = squash(htmlToText(t));   // a page that put raw HTML in a text node (Mastodon's server-rendered posts)
    if (!inBtn && !isChrome(t, author)) parts.push(t);
  };
  const rec = (n, inBtn) => {
    if (n === skipNode) return;
    if (n.role === 'StaticText') { add(n.name, inBtn); return; }
    if (n.role === 'heading' && n.name && !textOf(n)) {
      for (const s of segs || []) if (s.head === n.ref && !s.sr && s.path.some((x) => x.k === 'a')) add(s.t, inBtn);
      return;
    }
    n.children.forEach((c) => rec(c, inBtn || n.role === 'button'
      || (n.role === 'link' && author && n.name.startsWith(author)) || (n.role === 'link' && COUNT_LINK.test(n.name))));
  };
  rec(block, false);
  return parts.join('\n');
}

// Activity headers of a batch of blocks, computed before the page read so the read can skip the header's anchors.
export const contextsOf = (blocks) => blocks.map(socialContext);
export const skipRef = (ctx) => (ctx && !ctx.only ? ctx.hdr.ref : null);

// The post's words are the tree's; the page's text pieces say how they are set (paragraphs, lists, links). Text comes from the
// blocks. A block whose words cannot all be found among the pieces keeps one line per tree leaf.
function body(text, segs, author, own) {
  const kept = segs && matchPieces(segs, text ? text.split('\n') : []);
  const blocks = kept ? compose(segs, kept, (t) => isChrome(t, author) || COUNT_LINK.test(t) || (!!author && t.startsWith(author)), { own }) : [];
  // chars = the size of the words the line filters keep, without what the blocks add to them: what the article test is measured on
  return blocks.length ? { text: linesOf(blocks), blocks, chars: text.length } : { text };
}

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
    author, ...body(postText(block, author, ctx && !ctx.only ? ctx.hdr : null, m.segs), m.segs, author, m.link ? [m.link] : []),
    images, videos: videosOf(stills, m.files, link),
    link, link_kind: m.link ? 'post' : m.authorHref ? 'author' : null,
    ...(m.headLink ? { headLink: m.headLink } : {}),
    time: m.time || null,
    y: m.y, h: m.h, x: m.x, w: m.w, dbg: m.dbg,
    time_text: relTime(block), source: site, headlines: m.headlines,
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
