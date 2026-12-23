// Feed finding, layered, strongest signal first.
//   1. labels : a `feed` role node with >= 3 children, else >= 3 outermost `article` nodes outside page chrome.
//   2. repeat : the parent whose children are the most "substantial" siblings, never inside page chrome.
//   3. growth : (needs several reads) the candidate container that gained kids while scrolling; sidebars stay the same.
//   4. column : (needs layout) keep the column with the most posts.
// Layers 1-2 read one tree, layer 3 compares reads, layer 4 compares post positions.
import { walk, textOf, hasLink, findByRef } from './tree.mjs';

const CHROME = new Set(['complementary', 'navigation', 'banner', 'contentinfo', 'search']);
export const inChrome = (n) => { for (let x = n; x; x = x.parent) if (CHROME.has(x.role)) return true; return false; };
const substantial = (n) => n.ref && textOf(n).length >= 40 && hasLink(n);
const ARTICLES = 'articles';   // container id of the unnamed group of outermost articles

const labelled = (root) => {
  let feed = null;
  walk(root, (n) => {
    if (n.role !== 'feed') return;
    const kids = n.children.filter((k) => k.ref);
    if (kids.length >= 3 && (!feed || kids.length > feed.kids.length)) feed = { n, kids };
  });
  if (feed) return { kids: feed.kids, layer: 'labels', container: feed.n.ref || 'feed', candidates: [] };
  const arts = [];
  const rec = (n) => {
    if (CHROME.has(n.role)) return;                                    // nothing inside page chrome is a block
    if (n.role === 'article') { if (n.ref) arts.push(n); return; }     // outermost only: a quoted post stays inside its article
    n.children.forEach(rec);
  };
  rec(root);
  return arts.length >= 3 ? { kids: arts, layer: 'labels', container: ARTICLES, candidates: [] } : null;
};

// Score = how much post-sized text a parent's substantial children carry (a feed beats a sidebar list).
const repeating = (root) => {
  const cands = [];
  walk(root, (p) => {
    if (p.role === 'StaticText' || inChrome(p)) return;
    const kids = p.children.filter(substantial);
    if (kids.length < 3) return;
    cands.push({ p, ref: p.ref, kids, score: kids.reduce((s, k) => s + Math.min(textOf(k).length, 1000), 0) });
  });
  cands.sort((a, b) => b.score - a.score || b.p.depth - a.p.depth);
  const candidates = cands.slice(0, 3).map(({ ref, kids, score }) => ({ ref, kids, score }));
  return { kids: candidates[0] ? candidates[0].kids : [], layer: 'repeat', container: candidates[0] ? candidates[0].ref : null, candidates };
};

export const findBlocks = (root) => labelled(root) || repeating(root);

// A container already learned (by ref): its current kids, without scoring the whole page again. null = not found on this screen.
// Same kid test as when it was found: labelled feeds take every child with a ref, repeating containers only the substantial ones.
export function blocksIn(root, container, layer) {
  if (container === ARTICLES) { const f = labelled(root); return f && f.container === ARTICLES ? f.kids : null; }
  const n = findByRef(root, container);
  return n ? n.children.filter(layer === 'labels' ? (k) => k.ref : substantial) : null;
}

// ---------- growth: what the reads saw, per container ----------
// containers: ref -> { screens: Map(screenNo -> Set of kid refs), score }.  labelContainers: refs found by layer 1.
export const createTracker = () => ({ containers: new Map(), labelContainers: new Set() });

export function observe(tracker, screenNo, groups, layer) {
  for (const g of groups) {
    if (layer === 'labels') tracker.labelContainers.add(g.ref);
    let c = tracker.containers.get(g.ref);
    if (!c) tracker.containers.set(g.ref, c = { screens: new Map(), score: 0 });
    c.screens.set(screenNo, new Set(g.kids.map((k) => k.ref)));
    c.score = Math.max(c.score, g.score || 0);
  }
}

// -> { layer, container, grew: {ref: kids gained after the first read} } (layer null = nothing to decide on)
export function chooseContainer(tracker) {
  const grew = {};
  let best = null;
  for (const [ref, c] of tracker.containers) {
    const have = new Set();
    let n = 0, first = true;
    for (const s of [...c.screens.keys()].sort((a, b) => a - b)) {
      for (const k of c.screens.get(s)) { if (!have.has(k) && !first) n++; have.add(k); }
      first = false;
    }
    grew[ref] = n;
    if (!best || n > best.n || (n === best.n && n === 0 && c.score > best.score)) best = { ref, n, score: c.score };
  }
  if (tracker.labelContainers.size) return { layer: 'labels', container: [...tracker.labelContainers][0], grew: {} };
  if (!best) return { layer: null, container: null, grew };
  return { layer: best.n > 0 ? 'growth' : 'repeat', container: best.ref, grew };
}

// ---------- column: among posts with a rendered width, keep the column (x and w within 24px) holding the most posts ----------
export function columnCheck(posts) {
  const cols = [];
  for (const p of posts) {
    if (!(p.w > 0)) continue;
    const c = cols.find((c) => Math.abs(c.x - p.x) <= 24 && Math.abs(c.w - p.w) <= 24);
    if (c) c.posts.push(p); else cols.push({ x: p.x, w: p.w, posts: [p] });
  }
  if (cols.length < 2) return { kept: posts, dropped: [] };
  cols.sort((a, b) => b.posts.length - a.posts.length || b.w - a.w);
  const keep = new Set(cols[0].posts);
  const kept = posts.filter((p) => !(p.w > 0) || keep.has(p));
  return { kept, dropped: posts.filter((p) => !kept.includes(p)) };
}
