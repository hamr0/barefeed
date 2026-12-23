// Route rule between route 3 (accessibility-tree finder, pages that label their posts) and route 4 (DOM-shape finder,
// pages that do not). Both read the same page; this decides whose posts are used, and says why.
import { hasTime, isNonPost } from './normalize.mjs';

// FITTED ON 12 SAVED PAGES (reddit, x, linkedin, hacker news, lobsters, youtube, stack overflow, github, bluesky, mastodon,
// nos, bbc) and MUST BE RE-CHECKED ON THE HELD-OUT SET (PRD, M1 test bar). A value that only works on those 12 is a bug.
export const ROUTE_CONFIG = {
  treeShare: 0.5,   // the tree finder must keep at least this share of the DOM finder's best container
  fill: { author: 1, time: 1, text: 1, postLink: 1, profileLink: 0.3, sharedLink: 0 },   // points per post, per field present
};

// How filled-in a list of posts is. Link: 1 for the post's own link, 0.3 for a profile link that is at least distinct, 0 for a link
// several posts share (an author page on every post says nothing about the post).
export function fillIn(posts, cfg = ROUTE_CONFIG) {
  const w = cfg.fill, shared = new Map();
  for (const p of posts) shared.set(p.link, (shared.get(p.link) || 0) + 1);
  return posts.reduce((n, p) => n + (p.author ? w.author : 0) + (hasTime(p) ? w.time : 0) + (p.text ? w.text : 0)
    + (p.link_kind === 'post' ? w.postLink : p.link && shared.get(p.link) === 1 ? w.profileLink : w.sharedLink), 0);
}

// tree, dom: { posts } (after normalising, before the non-post rule). domTop = items in the DOM finder's best container (0 = none found).
// A tie goes to the DOM finder. -> { route: 3 | 4, name: 'tree' | 'dom', reason, fill: { tree, dom } }
export function chooseRoute({ tree, dom, domTop, domPath = '' }, cfg = ROUTE_CONFIG) {
  const enough = tree.posts.length > 0 && tree.posts.length >= cfg.treeShare * domTop;
  const fill = { tree: fillIn(tree.posts.filter((p) => !isNonPost(p)), cfg), dom: fillIn(dom.posts.filter((p) => !isNonPost(p)), cfg) };
  const useTree = enough && fill.tree > fill.dom;
  const reason = useTree ? `tree kept ${tree.posts.length} vs DOM top ${domTop}; fill-in tree ${fill.tree.toFixed(2)} > dom ${fill.dom.toFixed(2)}`
    : !enough ? `tree kept ${tree.posts.length} < ${cfg.treeShare} x DOM top ${domTop}${domPath ? ` (${domPath})` : ''}`
    : `tree kept ${tree.posts.length} but fill-in tree ${fill.tree.toFixed(2)} <= dom ${fill.dom.toFixed(2)}`;
  return { route: useTree ? 3 : 4, name: useTree ? 'tree' : 'dom', reason, fill };
}
