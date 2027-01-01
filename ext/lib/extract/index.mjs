// Feed extractor, session API. (Route 3 session below; route 4 session: shape-session.mjs; both end in the same post shape.)
//
//   const feed = createFeedSession({ site: 'reddit', fetchFields });   // fetchFields(reqs) -> page-side readFields() result
//   const { posts } = await feed.read(treeText);                       // each screen: ONLY posts not returned before
//   feed.result();   // everything so far, M0 finalize-style: { kept, ads, feed, dropped_offcolumn, dropped_unlabelled, dropped_social, dropped_notfollowed }
//   toMarkdown(posts)
//
// The session learns the feed container (layers in find.mjs) and, once it has, reads only that container's blocks;
// blocks already read are never read from the page again.
// read() applies every filter to the posts seen so far, so a post is returned as soon as it passes. Two checks look
// at the whole pool and can change their mind later: the same-column check and the odd-one-out heading check. A post
// already returned is not taken back; result() always holds the final judgement.
import { parseTree } from './tree.mjs';
import { findBlocks, blocksIn, createTracker, observe, chooseContainer, columnCheck } from './find.mjs';
import { oddOneOut } from './filters.mjs';
import { buildDraft, contextsOf, skipRef, publish, postKey } from './post.mjs';
import { sharedPages } from './dom-post.mjs';

export { toMarkdown, postToMarkdown } from './markdown.mjs';
export { IN_PAGE, readFields } from './page-fields.mjs';
export { findShape, readShape, shapeExpression } from './shape.mjs';
export { readPage, domRoute } from './pipeline.mjs';
export { createShapeSession } from './shape-session.mjs';
export { chooseRoute, fillIn, ROUTE_CONFIG } from './route.mjs';
export { buildStats } from './stats.mjs';
export { buildDomPost } from './dom-post.mjs';
export { normPost, isNonPost } from './normalize.mjs';

const brief = (d) => ({ author: d.author, text: (d.text || d.fallbackText || '').slice(0, 60) });
const GROWTH_LOCK = 2;   // kids gained by the winning container before the choice is final (and every other grew less)

export function createFeedSession({ site, fetchFields }) {
  const tracker = createTracker();
  const seen = new Set();        // block refs already read from the page
  const returned = new Set();    // post keys already handed out by read()
  const drafts = [];             // every block read, in order
  const pages = sharedPages();   // addresses several of them give as their own page, over every read
  let learned = null;            // { layer, container }: once set, only this container is looked at
  let screens = 0;

  const groupsOf = (root) => {
    if (learned) {
      const kids = blocksIn(root, learned.container, learned.layer);
      if (kids) return { layer: learned.layer, groups: [{ ref: learned.container, kids, score: 0 }], kids };
      learned = null;   // the container is gone from the page: look again
    }
    const f = findBlocks(root);
    const groups = f.layer === 'labels' ? [{ ref: f.container, kids: f.kids, score: 0 }] : f.candidates;
    return { layer: f.layer, groups, kids: f.kids };
  };

  const learn = (layer, groups) => {
    if (layer === 'labels') { learned = { layer, container: groups[0].ref }; return; }   // the one found on this read, not an older label container
    const c = chooseContainer(tracker);
    if (c.layer !== 'growth') return;
    const gains = Object.entries(c.grew).filter(([ref]) => ref !== c.container).map(([, n]) => n);
    if (c.grew[c.container] >= GROWTH_LOCK && gains.every((n) => n < c.grew[c.container])) learned = { layer: 'growth', container: c.container };
  };

  // All drafts -> M0 finalize-style judgement. Container first, then ads, social / not-followed, repeats, column.
  function result() {
    const feed = chooseContainer(tracker);
    let pool = drafts;
    if (feed.layer) {
      pool = drafts.filter((d) => (feed.layer === 'labels' ? tracker.labelContainers.has(d.container) : d.container === feed.container));
      feed.dropped_containers = {};
      for (const d of drafts) if (!pool.includes(d)) feed.dropped_containers[d.container] = (feed.dropped_containers[d.container] || 0) + 1;
    }
    const odd = oddOneOut(pool);
    pool = odd.pool;
    const ads = pool.filter((d) => d.ad).map((d) => ({ ref: d.ref, marker: d.ad, ...brief(d) }));
    const kept = [], keys = new Set(), dropped_social = [], dropped_notfollowed = [];
    for (const d of pool) {
      if (d.ad) continue;
      if (d.context) { dropped_social.push({ author: d.author, context: d.context, text: brief(d).text }); continue; }
      if (d.notFollowed) { dropped_notfollowed.push(brief(d)); continue; }
      const post = publish(d), key = postKey(post);
      if (keys.has(key)) continue;
      keys.add(key);
      kept.push(post);
    }
    const col = columnCheck(kept);
    return {
      kept: col.kept, ads, feed,
      dropped_offcolumn: col.dropped.map((p) => ({ author: p.author, text: (p.text || '').slice(0, 60) })),
      dropped_unlabelled: odd.dropped.map(brief), dropped_social, dropped_notfollowed,
    };
  }

  async function read(treeText, screenNo = screens) {
    screens = screenNo + 1;
    const root = parseTree(treeText);
    const { layer, groups, kids } = groupsOf(root);
    observe(tracker, screenNo, groups, layer);
    const containerOf = new Map(), blocks = [];
    for (const g of groups) for (const k of g.kids) if (!containerOf.has(k.ref)) { containerOf.set(k.ref, g.ref); blocks.push(k); }
    const fresh = blocks.filter((b) => !seen.has(b.ref));
    const ctxs = contextsOf(fresh);
    const metas = fresh.length ? await fetchFields(fresh.map((b, i) => ({ ref: b.ref, skip: skipRef(ctxs[i]), facts: true }))) : [];
    const built = pages(fresh.map((b, i) => ({ b, meta: metas[i], ctx: ctxs[i] })), ({ b, meta, ctx }, shared) => {
      const d = buildDraft(b, meta, ctx, { site, screenNo, container: containerOf.get(b.ref), shared });
      // A row that is no post claims nothing. Blocks of another container (a side box) are not held against the feed's; the
      // labelled containers of one page are one feed.
      return { post: d, claims: d.ad || d.context || d.notFollowed ? [] : d.claims, picked: d.picked, scope: layer === 'labels' ? '' : d.container };
    });
    for (const b of fresh) seen.add(b.ref);
    drafts.push(...built.map((x) => x.post));
    learn(layer, groups);
    const res = result();
    const posts = res.kept.filter((p) => !returned.has(postKey(p)));
    for (const p of posts) returned.add(postKey(p));
    // anchor = LAST block: scrolling it into view always moves forward
    return { posts, layer, blockCount: kids.length, fresh: fresh.length, anchorRef: kids.length ? kids[kids.length - 1].ref : null, learned };
  }

  const counts = () => {
    const r = result();
    return { kept: r.kept.length, ads: r.ads.length, dropped_offcolumn: r.dropped_offcolumn.length, dropped_unlabelled: r.dropped_unlabelled.length, dropped_social: r.dropped_social.length, dropped_notfollowed: r.dropped_notfollowed.length };
  };

  return { read, result, counts, get learned() { return learned; } };
}
