// A page that is one post (with or without comments), not a list: the comments are never posts, the post itself is the reading. Runs in the page.
//   readThread(document, posts, { site, base, art }) -> null | { post } (rules at readThread)
import { readFields, dateOf, isComment } from './page-fields.mjs';
import { safeUrl, samePage, TIME_LINE } from './fields.mjs';
import { buildDomPost, relativeTime, iso } from './dom-post.mjs';
import { normPost, LABEL_MAX } from './normalize.mjs';
import { ARTICLE, leaves, squash, titleHeading } from './article.mjs';

// The same kind of address: as many path parts and the same query names (a reply's permalink is made like the post's own).
// searchParams is walked itself, never through .keys(): in a Firefox content script the iterator a browser object hands out
// cannot be iterated ("is not iterable"), and the whole reading failed there
const kindOf = (v) => { const u = new URL(v); return `${u.pathname.split('/').filter(Boolean).length}?${Array.from(u.searchParams, ([k]) => k).sort()}`; };

// the page's own furniture, never the post: its menus, sidebar, footer and the site's header
const CHROME = 'nav,aside,footer,header:not(article header, main header),[role="navigation"],[role="banner"]';
const REPLY_MIN = 30;   // text shorter than this is a count or a label ("12 comments"): no comment, and no sign of one

const up = (e) => e.parentElement || e.getRootNode().host;
const inComment = (e) => { for (; e; e = up(e)) if (isComment(e)) return true; return false; };

// Is v an address of this page? The same path, with no query the page's address does not have too (a page is also opened with
// ?sort=new or ?utm_source=...). The site root takes the exact address only.
function isPage(v, base) {
  const h = safeUrl(v, base);
  if (!h || h.includes('#')) return false;
  if (samePage(h, base)) return true;
  const u = new URL(h), at = new URL(base), path = (x) => x.pathname.replace(/\/+$/, '');
  return !!path(u) && u.origin === at.origin && path(u) === path(at) && [...u.searchParams].every(([k, x]) => at.searchParams.getAll(k).includes(x));
}

// The element the page stamps with its own address: the post itself, by the page's own word. It holds something to read, and is
// neither a comment (a comment's own page) nor page furniture. An address one part longer than the page's (the title slug, left
// off) counts when the element holds the heading the page's title names.
function ownPost(document, base) {
  if (new URL(base).pathname === '/' && !new URL(base).search) return null;
  const name = squash(document.title).toLowerCase();
  const titled = (e) => [...e.querySelectorAll('h1')].some((h) => { const t = squash(h.textContent).toLowerCase(); return t.length > 3 && name.includes(t); });
  const slugged = (v) => { const u = safeUrl(v, base); return !!u && !new URL(u).search && isPage(u.replace(/\/[^/]+\/?$/, ''), base); };
  return [...document.querySelectorAll('[permalink],[content-href]')].find((e) => {
    const v = e.getAttribute('permalink') || e.getAttribute('content-href');
    return (isPage(v, base) || (slugged(v) && titled(e))) && e.querySelector('h1,h2,h3,p,time,figure,video') && !e.closest(CHROME) && !inComment(e) && e.checkVisibility();
  }) || null;
}

// The link the page shows to its own address, over its time or its comment count. Never an anchor within the page, a site root,
// or anything in the page's chrome or in a comment.
function selfLink(document, base) {
  if (new URL(base).pathname === '/' && !new URL(base).search) return null;
  const stamped = (a) => {
    const t = squash(a.textContent);
    return !!(a.querySelector('time') || a.closest('time')) || /^\d[\d.,]*\s*(?:comments?|replies|reacties)$/i.test(t) || TIME_LINE.test(t)
      || [t, a.getAttribute('title'), a.getAttribute('aria-label')].some((v) => v && (dateOf(v) || iso(v) || relativeTime(v)));
  };
  return [...document.querySelectorAll('a[href]')].find((e) => isPage(e.getAttribute('href'), base) && stamped(e) && !e.closest(CHROME) && !inComment(e) && e.checkVisibility()) || null;
}

// Is the page one post rather than a list? Decided from the page, however many comments it has and whatever the list readers
// made of it. Any one of these is enough:
//   - an element carries the page's own address as its permalink: that element is the post (ownPost);
//   - the page links its own address (selfLink) and its main content holds a comment;
//   - half or more of what the list readers found the page marks as comments;
//   - for a page that marks neither: it links its own address, at most one post found has that address, the others have
//     addresses made like it (a section's stories lie a level under it).
// The post is then the card: its own element, or the box around its self link or title, without any comment. Readability's
// article is the card instead when none of its text is a reply's and it holds the post's words; a long one on a page with no
// element of its own and no comment among its posts stays an ordinary article.
//   art = readArticle's result when articleBeats took it, else null  ->  null (not a single post) | { post: card | null }
export function readThread(document, posts, { site, base, art }) {
  const own = ownPost(document, base);
  const marked = posts.length > 0 && posts.filter((p) => p.comment).length * 2 >= posts.length;
  const anchor = own ? null : selfLink(document, base);
  if (!own && !marked && !anchor) return null;
  const comments = [...document.querySelectorAll('*')].filter(isComment);
  const others = posts.filter((p) => !p.link || !isPage(p.link, base));
  const linked = others.filter((p) => p.link_kind === 'post');
  // a reply's own address: on this site and shaped like the page's (a post that links elsewhere carries that link, not its own)
  const like = (p) => new URL(p.link).origin === new URL(base).origin && kindOf(p.link) === kindOf(anchor ? anchor.href : base);
  const theirs = new Set(linked.filter(like).map((p) => p.link));
  if (!own && !marked) {
    const main = document.querySelector('main,[role="main"]');
    const commented = comments.some((c) => (!main || main.contains(c)) && !c.closest(CHROME) && squash(c.textContent).length >= REPLY_MIN);
    if (!commented && !(posts.length - others.length <= 1 && linked.filter(like).length * 2 >= linked.length)) return null;
  }
  const replies = [...comments.map((e) => squash(e.textContent)), ...others.map((p) => squash(p.text))];
  // no paragraph of it is part of a reply's text, and none holds a whole marked comment (a table cell of comments does).
  // A short one says nothing either way: a word or a line of code of the article's own is found in some reply of a long thread
  const whole = comments.map((e) => squash(e.textContent)).filter((t) => t.length >= REPLY_MIN);
  const clean = !!art && leaves(art.post.blocks).every((b) => { const t = squash(b.text); return b.tag !== 'p' || t.length < REPLY_MIN || (!replies.some((r) => r.includes(t)) && !whole.some((r) => t.includes(r))); });
  const article = () => ({ post: normPost(art.post, 4) });
  if (!own && clean) return !marked && art.facts.chars >= ARTICLE.minChars ? null : article();
  const card = readPost(document, own, anchor, comments, theirs, { site, base });
  const words = (blocks) => leaves(blocks).reduce((n, b) => n + (b.tag === 'h1' ? 0 : b.text.length), 0);
  if (clean && (!card || words(art.post.blocks) >= 0.9 * card.text.length)) return article();
  return { post: card };
}

// The post's own card: null when nothing of it can be read.
function readPost(document, own, anchor, comments, theirs, { site, base }) {
  const isReply = (e) => isComment(e) || theirs.has(safeUrl(e.getAttribute('permalink') || e.getAttribute('href') || '', base));
  let els;
  if (own) {   // its parts that hold no comment
    const without = (e) => (isComment(e) ? [] : [...e.querySelectorAll('*')].some(isComment) ? [...e.children].flatMap(without) : [e]);
    els = without(own);
  } else {
    let box = anchor || titleHeading(document, document.title, (h) => !!h.closest(CHROME) || comments.some((c) => c.contains(h)));
    if (!box) return null;
    // the post's box: from its self link or title up to the last element that holds no comment and no reply's permalink
    const holdsReply = (el) => [el, ...el.querySelectorAll('*')].some(isReply);
    while (box.parentElement && !box.matches('article,[role="article"],main') && !/^(?:BODY|HTML)$/.test(box.parentElement.tagName) && !holdsReply(box.parentElement)) box = box.parentElement;
    els = [box];
  }
  if (!els.length) return null;
  const f = readFields([{ els, facts: true }], { base })[0];
  // what stands above the post's title in short pieces is its byline (community, avatar, age), not its text
  const title = titleHeading(document, document.title, (h) => !els.some((e) => e.contains(h)));
  const at = title ? f.facts.segs.findIndex((s) => s.path.some((x) => x.k === 'h') && squash(title.textContent).includes(s.t)) : -1;
  if (at > 0 && f.facts.segs.slice(0, at).every((s) => s.t.length <= LABEL_MAX)) f.facts.segs = f.facts.segs.slice(at);
  const { discussion, comment, ...p } = normPost(buildDomPost(site, f, f.facts, new URL(base).origin), 4);
  if (!p.text && !p.images.length && !p.videos.length) return null;
  return { ...p, link: base, link_kind: 'post', videos: p.videos.map((v) => ({ ...v, link: base })) };
}
