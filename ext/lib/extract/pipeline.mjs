// One page, two finders, one answer: the tree finder (route 3) and the DOM-shape finder (route 4) both read the page, the route
// rule picks one, the common filters finish the job. The page access is injected, so the same code runs in the layer (page scripts)
// and in tests (saved pages in headless Chromium).
//
//   readPage({ site, base, trees, fetchFields, readShape, shapeOpts }) -> { posts, stats, route, tree, dom, shape }
//     trees       tree texts of the page, one per screen (route 3)
//     fetchFields(reqs) -> readFields results for tree blocks         (page-fields.mjs, called with { base })
//     readShape(opts)   -> readShape result                          (shape.mjs, shapeExpression)
import { createFeedSession } from './index.mjs';
import { AD_RE, headerLine, contextKind, isFollowControl } from './filters.mjs';
import { buildDomPost, rowFields, sharedPages } from './dom-post.mjs';
import { normPost, splitNonPosts, headlineLinked } from './normalize.mjs';
import { chooseRoute } from './route.mjs';
import { buildStats } from './stats.mjs';

// Drop counts of a route 3 session result (also used by the layer's "Load more", which keeps reading the same session).
export function treeDrops(res) {
  const reposts = res.dropped_social.filter((d) => contextKind(d.context) === 'repost').length;
  return { ads: res.ads.length, social: res.dropped_social.length - reposts, repost: reposts, notfollowed: res.dropped_notfollowed.length, offcolumn: res.dropped_offcolumn.length, unlabelled: res.dropped_unlabelled.length };
}

// Route 3: the step-1 session over every screen's tree. The session is returned so the layer can read more screens into it.
async function treeRoute(site, trees, fetchFields) {
  const s = createFeedSession({ site, fetchFields });
  for (let n = 0; n < trees.length; n++) await s.read(trees[n], n);
  const res = s.result();
  // a post's headline link is its link from here on: the route rule counts it like any other
  return { posts: res.kept.map((p) => headlineLinked(normPost({ ...p, time_text: p.time_text || null }, 3))), drops: treeDrops(res), session: s, container: `${res.feed.layer}:${res.feed.container}` };
}

// Route 4: the DOM finder's items -> posts. Same ad / activity filters as route 3, read from the item's own text lines.
// pages = the list's sharedPages; it is returned, for later reads of the same list.
export function domRoute(site, shape, origin, pages = sharedPages()) {
  const drops = { ads: 0, social: 0, repost: 0, notfollowed: 0, offcolumn: 0, unlabelled: 0 };
  const rows = [], posts = [], seen = new Set();
  for (const { fields: f } of shape.items) {
    if (!f || f.missing) continue;
    const segs = f.facts.segs, short = segs.filter((s) => s.t.length <= 80);
    if (short.some((s) => AD_RE.test(s.t))) { drops.ads++; continue; }
    const ctx = short.find((s) => headerLine(s.t, !!s.head || !!s.path?.some((x) => x.k === 'h'), segs.slice(0, segs.indexOf(s)).filter((b) => !b.sr).map((b) => b.t), !!s.path?.some((x) => x.k === 'a')));
    if (ctx) { drops[contextKind(ctx.t) === 'repost' ? 'repost' : 'social']++; continue; }
    if (f.facts.controls?.some((c) => isFollowControl(c.name, c.button))) { drops.notfollowed++; continue; }
    rows.push(f);
  }
  const built = pages(rows, (f, shared) => {
    const row = rowFields(f, { origin, ...f.facts }, shape.owner, shared);
    return { post: normPost(buildDomPost(site, f, f.facts, origin, shape.owner, row), 4), claims: row.claims, picked: row.picked };
  });
  for (const { post: p } of built) {
    const key = p.link || p.text;
    if (seen.has(key)) continue;
    seen.add(key);
    posts.push(p);
  }
  return { posts, drops, pages };
}

export async function readPage({ site, base, trees, fetchFields, readShape, shapeOpts = {} }) {
  const origin = new URL(base).origin;
  const tree = await treeRoute(site, trees, async (reqs) => fetchFields(reqs, { base }));
  const shape = await readShape({ base, ...shapeOpts });
  const dom = domRoute(site, shape, origin);
  const top = shape.candidates[0] || { items: 0, path: '' };
  const choice = chooseRoute({ tree, dom, domTop: top.items, domPath: top.path });
  const chosen = choice.route === 3 ? tree : dom;
  const { posts } = splitNonPosts(chosen.posts);
  const found = chosen.posts.length + Object.values(chosen.drops).reduce((a, b) => a + b, 0);
  const stats = buildStats({ route: { id: choice.route, reason: choice.reason }, found, posts, dropped: { ...chosen.drops, nonpost: chosen.posts.length - posts.length } });
  return { posts, stats, route: choice, tree, dom, shape };
}
