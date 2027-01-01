// Post building: one tree block + what the page-side reader found -> a draft carrying the filter flags;
// publish() turns a draft that passed the filters into the post other code sees.
import { squash, textOf, firstHeading, walk } from './tree.mjs';
import { AD_RE, adMarker, notFollowed, socialContext, isEngagement, isLeftWord } from './filters.mjs';
import { cleanAuthor, relTime, splitPictures, videosOf, TIME_LINE, AGE_LINE } from './fields.mjs';
import { htmlToText, hasMarkup } from '../routes/text.mjs';
import { compose, matchPieces, linesOf, lineOf, SENTENCE_MIN } from './rich.mjs';
import { mayBeTitle, rowFields } from './dom-post.mjs';

const COUNT_LINK = /^[\d.,]+[kKM]?(\s|$)/;   // "0 Go to comments": a counter, not text
// a text leaf that is not post text: counters, times, the author echo, markers, engagement lines
const isChrome = (t, author) => /^Item \d+ of \d+$/.test(t) || t.length <= 1 || /^[\d.,kKM]+$/.test(t) || TIME_LINE.test(t) || t === author
  || /^(r\/|u\/)\S+$/.test(t) || AD_RE.test(t) || isEngagement(t);

// A title set as a plain link, in no heading: pruned like a heading, the tree keeps its name only. It is a link with a title's
// worth of words (not a bare address) that the tree holds nowhere else, on a line of its own, ahead of the post's running text,
// in a post whose headings name no title; of several, the
// one that leads to the post's own address (`own`), else the one with most words. -> { node, pieces } or null.
function titleLink(block, segs, own) {
  const links = [], said = new Set();
  let body = false, headed = false;
  walk(block, (n) => {
    if (n.role === 'heading' && squash(n.name).length >= SENTENCE_MIN) headed = true;
    if (n.role === 'StaticText') { said.add(squash(n.name)); if (squash(n.name).length >= 2 * SENTENCE_MIN) body = true; }
    if (!body && n.role === 'link' && n.name && !textOf(n)) links.push(n);
  });
  if (headed || !segs) return null;
  const found = links.map((node) => {
    const at = (s) => s.path.find((x) => x.k === 'a' && x.ref === node.ref), pieces = segs.filter((s) => !s.sr && at(s));
    const lines = new Set(pieces.map(lineOf)), text = pieces.map((s) => s.t).join(' ');
    const alone = pieces.length > 0 && segs.every((s) => s.sr || !lines.has(lineOf(s)) || at(s));
    const href = alone && at(pieces[0]).href;
    return href && text.length >= SENTENCE_MIN && text.includes(' ') && !said.has(squash(text)) && mayBeTitle({ href, text }, new URL(href).origin) ? { node, pieces, href, text } : null;
  }).filter(Boolean);
  return found.find((f) => f.href === own) || found.sort((a, b) => b.text.length - a.text.length)[0] || null;
}

// Text of a post: StaticText leaves outside buttons, without the author echo, counters, relative times, markers,
// engagement lines, and the activity header (skipNode). A named heading with no text leaves below it (its name is made from its
// content) is read from the page's text pieces (segs): the linked ones, a title, and not the screen-reader-only ones. Unlinked
// headings stay out: a hidden card label is not always recognisable as hidden. So is a title that is a plain link (titleLink).
// Outside running text and code, two more leaves are no text: a counter's word left beside its number, the two alone in their
// element, and, where the post has an exact time (timed), an age alone in its element.
export function postText(block, author, skipNode = null, segs = null, own = null, timed = false) {
  const parts = [];
  // a drawing's own words (an icon's title, hidden or not) are no text of a post, as the DOM finder has it
  const drawn = new Set((segs || []).filter((s) => s.drawing).map((s) => s.t));
  for (const s of segs || []) if (!s.drawing) drawn.delete(s.t);
  const add = (raw, inBtn) => {
    let t = squash(raw);
    if (hasMarkup(t)) t = squash(htmlToText(t));   // a page that put raw HTML in a text node (Mastodon's server-rendered posts)
    if (!inBtn && !isChrome(t, author) && !drawn.has(t)) parts.push(t);
  };
  const inProse = (n) => { for (let p = n.parent; p && p !== block; p = p.parent) if (/^(paragraph|blockquote|code|heading)$/.test(p.role)) return true; return false; };
  const leftBehind = (n) => {
    const beside = n.parent.children, t = squash(n.name);
    if (inProse(n)) return false;
    if (timed && beside.length === 1 && AGE_LINE.test(t)) return true;
    return beside.length === 2 && beside[1] === n && beside[0].role === 'StaticText' && isLeftWord(t, squash(beside[0].name));
  };
  const title = titleLink(block, segs, own);
  const rec = (n, inBtn) => {
    if (n === skipNode) return;
    if (title && n === title.node && !(author && n.name.startsWith(author))) { for (const s of title.pieces) add(s.t, inBtn); return; }
    if (n.role === 'StaticText') { if (!leftBehind(n)) add(n.name, inBtn); return; }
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
export function buildDraft(block, meta, ctx, { site, screenNo, container, shared }) {
  const m = meta || {};
  // writer and addresses as the DOM finder takes them too (dom-post.mjs); a row with no address of its own keeps the writer's
  const row = m.facts ? rowFields(m, m.facts, null, shared) : null, own = row && (m.link || m.headLink) ? row : null;
  const link = own ? own.link : m.link || m.authorHref || null;
  const { images, stills } = splitPictures(m.images, m.posters);
  const author = row ? row.author : cleanAuthor(m.author);
  return {
    ref: block.ref, screen: screenNo, container,
    // flags: read by the filters, never published
    ad: adMarker(block), heading: firstHeading(block), context: ctx ? ctx.line : null, notFollowed: notFollowed(block),
    claims: own?.claims || [], picked: own?.picked || null,   // for sharedPages, never published
    contextOnly: !!(ctx && ctx.only), fallbackText: textOf(block).slice(0, 200),
    // fields
    author, ...body(postText(block, author, ctx && !ctx.only ? ctx.hdr : null, m.segs, m.link || m.headLink, !!m.time), m.segs, author, m.link ? [m.link] : []),
    images, videos: videosOf(stills, m.files, link),
    link, link_kind: own ? own.link_kind : m.link ? 'post' : m.authorHref ? 'author' : null,
    ...(own?.discussion ? { discussion: own.discussion } : {}),
    ...(!own && m.headLink ? { headLink: m.headLink } : {}), ...(m.comment ? { comment: true } : {}),
    time: m.time || null,
    y: m.y, h: m.h, x: m.x, w: m.w, dbg: m.dbg,
    time_text: relTime(block), source: site, headlines: m.headlines,
  };
}

// Draft that passed the filters -> post. The diagnosis only matters when there is no post link.
export function publish(d) {
  const { ad, fallbackText, contextOnly, heading, context, notFollowed, claims, picked, ...post } = d;
  post.text = post.text || fallbackText;
  if (post.link_kind === 'post') delete post.dbg;
  return post;
}
// Same post again on another read: same link, else same author + text start.
export const postKey = (p) => (p.link_kind === 'post' ? p.link : p.author + '|' + p.text.slice(0, 80));
