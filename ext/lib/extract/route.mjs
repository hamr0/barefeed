// Route rule between route 3 (accessibility-tree finder, pages that label their posts) and route 4 (DOM-shape finder,
// pages that do not). Both read the same page; this decides whose posts are used, and says why.
import { hasTime, isNonPost } from './normalize.mjs';
import { textLines } from './quality.mjs';

// FITTED ON 12 SAVED PAGES (reddit, x, linkedin, hacker news, lobsters, youtube, stack overflow, github, bluesky, mastodon,
// nos, bbc) and MUST BE RE-CHECKED ON THE HELD-OUT SET (PRD, M1 test bar). A value that only works on those 12 is a bug.
export const ROUTE_CONFIG = {
  treeShare: 0.5,   // the tree finder must have seen at least this share of the DOM finder's best container
  fill: { author: 1, time: 1, text: 1, postLink: 1, profileLink: 0.3, sharedLink: 0 },   // points per post, per field present
};

// How filled-in each post of a list is. Link: 1 for the post's own link, 0.3 for a profile link that is at least distinct, 0 for a
// link several posts share (an author page on every post says nothing about the post).
function points(posts, cfg) {
  const w = cfg.fill, shared = new Map();
  for (const p of posts) shared.set(p.link, (shared.get(p.link) || 0) + 1);
  return (p) => (p.author ? w.author : 0) + (hasTime(p) ? w.time : 0) + (textLines(p).length ? w.text : 0)
    + (p.link_kind === 'post' ? w.postLink : p.link && shared.get(p.link) === 1 ? w.profileLink : w.sharedLink);
}
const sum = (posts, of) => posts.reduce((n, p) => n + of(p), 0);
export const fillIn = (posts, cfg = ROUTE_CONFIG) => sum(posts, points(posts, cfg));

// The rows both finders read: the posts that share their own page or their link. -> [[tree post, DOM post]]
function bothRead(tree, dom) {
  const at = (p) => [p.link_kind === 'post' && p.link, p.discussion].filter(Boolean);
  const byAddress = new Map(dom.flatMap((q) => at(q).map((a) => [a, q])));
  return tree.flatMap((p) => { const a = at(p).find((x) => byAddress.has(x)); return a ? [[p, byAddress.get(a)]] : []; });
}

// tree, dom: { posts, drops } (after normalising, before the non-post rule). domTop = items in the DOM finder's best container (0 = none found).
// The finders are compared on the rows both read (none in common: on all of each), so where they read the same list neither wins
// by the number of rows loaded or by rows it alone kept. Where those rows are as filled-in either way, the DOM finder; unless it
// missed most of the tree finder's posts, or the page labels its posts and names a writer on every one of those rows (a
// timeline: it is taken at its word).
// -> { route: 3 | 4, name: 'tree' | 'dom', reason, fill: { tree, dom } }
export function chooseRoute({ tree, dom, domTop, domPath = '' }, cfg = ROUTE_CONFIG) {
  const t = tree.posts.filter((p) => !isNonPost(p)), d = dom.posts.filter((p) => !isNonPost(p));
  const pairs = bothRead(t, d), inBoth = new Set(pairs.map(([, q]) => q));
  // the container's count is of every row in it, adverts and reposts too: the rows the tree finder dropped count as seen by it
  // (not offcolumn: those are outside the feed's column, so no rows of that container). Where every row both read names its
  // writer (`named`), a row only the DOM finder kept that says neither who nor when is no post (a card set among a timeline's posts).
  const { offcolumn, ...rows } = tree.drops || {};
  const seen = tree.posts.length + Object.values(rows).reduce((a, b) => a + b, 0);
  const named = pairs.length > 0 && pairs.every(([, q]) => q.author);
  const strays = named ? d.filter((q) => !inBoth.has(q) && !q.author && !hasTime(q)).length : 0;
  const enough = tree.posts.length > 0 && seen >= cfg.treeShare * (domTop - strays);
  const of = [points(t, cfg), points(d, cfg)];
  const fill = pairs.length ? { tree: sum(pairs.map(([p]) => p), of[0]), dom: sum(pairs.map(([, q]) => q), of[1]) } : { tree: sum(t, of[0]), dom: sum(d, of[1]) };
  // no row read by both: two different lists (a feed's first posts and a box of links beside them), compared whole, as filled
  const tied = Math.abs(fill.tree - fill.dom) <= 1e-9, word = pairs.length < cfg.treeShare * t.length || (named && /^labels:/.test(tree.container || ''));
  const better = !d.length || (tied ? pairs.length > 0 && word : fill.tree > fill.dom);
  const useTree = enough && better;
  const rowsSaid = `fill-in tree ${fill.tree.toFixed(2)}`;
  const reason = useTree ? `tree kept ${tree.posts.length} vs DOM top ${domTop}; ${rowsSaid} ${tied ? '=' : '>'} dom ${fill.dom.toFixed(2)}`
    : !enough ? `tree kept ${tree.posts.length}${seen > tree.posts.length ? ` (saw ${seen})` : ''} < ${cfg.treeShare} x DOM top ${domTop}${domPath ? ` (${domPath})` : ''}`
    : `tree kept ${tree.posts.length} but ${rowsSaid} <= dom ${fill.dom.toFixed(2)}`;
  return { route: useTree ? 3 : 4, name: useTree ? 'tree' : 'dom', reason, fill };
}
