// Route 4 session, same idea as createFeedSession (route 3): learn the feed container once, then read only items not read before.
//
//   const s = createShapeSession({ site, base, readShape });   // readShape(opts) -> readShape() result, run in the page
//   (pages = what domRoute returned for an earlier read of this list: the addresses counted as shared so far)
//   const { posts, found } = await s.read();                    // each call: ONLY posts not returned before
//   s.result()                                                  // everything so far: { posts, drops }
//
// The first read finds the container (shape.mjs) and keeps its address; later reads look at that container only, and the page
// side skips the items it was told it has seen. If the container is gone from the page, the next read looks again.
import { domRoute } from './pipeline.mjs';
import { sharedPages } from './dom-post.mjs';

export function createShapeSession({ site, base, readShape, pages = sharedPages() }) {
  const origin = new URL(base).origin;
  const seen = [];              // item keys already read
  const posts = [], keys = new Set();
  const drops = { ads: 0, social: 0, repost: 0, notfollowed: 0 };
  let learned = null, owner = null, found = 0;

  async function read() {
    const shape = await readShape({ base, learned, seen });
    if (shape.learned) learned = shape.learned;
    if (shape.owner) owner = shape.owner;
    found = Math.max(found, shape.found);
    for (const it of shape.items) seen.push(it.key);
    const r = domRoute(site, { items: shape.items, owner }, origin, pages);
    for (const k of Object.keys(drops)) drops[k] += r.drops[k] || 0;
    const fresh = [];
    for (const p of r.posts) {
      const key = p.link || p.text;
      if (keys.has(key)) continue;
      keys.add(key);
      posts.push(p);
      fresh.push(p);
    }
    return { posts: fresh, found: shape.found, fresh: shape.items.length, learned };
  }
  return { read, result: () => ({ posts: posts.slice(), drops: { ...drops }, found }), get learned() { return learned; } };
}
