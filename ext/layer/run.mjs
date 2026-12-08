// Entry of the extension bundle (ext/dist/barefeed.js). Injected into the active tab by bg.js; reads the page with the pipeline
// in ext/lib, then draws the layer (draw.mjs). A second injection while the layer is open closes it.
// axInPage() is prepended by build.mjs (vendor/ax-inpage.js wrapped as a function; it reads globalThis.__bfAX).
import { pageSignals, detectRoute } from '../lib/routes/detect.mjs';
import { fetchFeed } from '../lib/routes/rss.mjs';
import { readPage, treeDrops } from '../lib/extract/pipeline.mjs';
import { readFields } from '../lib/extract/page-fields.mjs';
import { findShape, readShape } from '../lib/extract/shape.mjs';
import { createShapeSession } from '../lib/extract/shape-session.mjs';
import { normPost, splitNonPosts } from '../lib/extract/normalize.mjs';
import { buildStats } from '../lib/extract/stats.mjs';
import { qualityCheck } from '../lib/extract/quality.mjs';
import { readArticle, articleBeats } from '../lib/extract/article.mjs';
import { prune } from '../vendor/prune.js';
import { formatTree } from '../vendor/aria.js';
import { createLayer } from './draw.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ms = (t) => Math.round(performance.now() - t);
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const siteOf = (host) => { const p = host.replace(/^www\./, '').split('.'); return (p.length > 1 ? p[p.length - 2] : p[0]).replace(/[^a-z0-9-]/gi, '') || 'site'; };
const postKeyOf = (p) => p.link || p.text;

// the page's tree as the tree finder reads it: barebrowse's in-page tree -> prune -> format. Refs keep counting across calls.
const treeState = { top: 0, keep: false };
function snapshot() {
  globalThis.__bfAX = { base: treeState.top, keep: treeState.keep };
  const { tree, top } = JSON.parse(axInPage());
  treeState.top = top; treeState.keep = true;
  const pruned = prune(tree, { mode: 'read' });
  return pruned ? formatTree(pruned) : '';
}
// the tree reader leaves data-bb-ref marks on the page; closing the layer takes them off again
function unmark(root) {
  for (const e of root.querySelectorAll('[data-bb-ref]')) e.removeAttribute('data-bb-ref');
  for (const e of root.querySelectorAll('*')) if (e.shadowRoot) unmark(e.shadowRoot);
}
// ---- scrolling the page under the layer (generic: nothing here knows a site) ----
// The elements around `from` that scroll on their own (an inner feed box, a modal body), nearest first.
const scrollersAbove = (from) => {
  const out = [];
  for (let e = from; e && e !== document.body && e !== document.documentElement; e = e.parentElement || (e.getRootNode && e.getRootNode().host)) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 20) out.push(e);
  }
  return out;
};
// No anchor to start from (a long list removes its old items from the page): the biggest scroll box that has more to show.
const biggestScroller = () => {
  let best = null, area = 0;
  for (const e of document.querySelectorAll('*')) {
    if (!/(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY) || e.scrollHeight <= e.clientHeight + 20) continue;
    const a = e.clientWidth * e.clientHeight;
    if (a > area) { best = e; area = a; }
  }
  return best;
};
// The page element of a post we already read: its tree mark, else the anchor that points at its link.
const anchorOf = (post) => {
  if (!post) return null;
  if (post.ref != null) { const e = document.querySelector(`[data-bb-ref="${post.ref}"]`); if (e) return e; }
  return post.link ? [...document.links].find((a) => a.href === post.link) || null : null;
};
// One step forward: the last read item to the bottom of its box (what an endless list watches), then the boxes and the window a
// little further. Small steps, read after each: a list that unloads old items never gets to skip one.
function scrollStep(state, anchor) {
  let boxes = anchor ? scrollersAbove(anchor) : state.scrollers.filter((e) => e.isConnected);
  if (anchor) { anchor.scrollIntoView({ block: 'end' }); state.scrollers = boxes; }
  else if (!boxes.length) { const b = biggestScroller(); boxes = b ? [b] : []; state.scrollers = boxes; }
  for (const e of boxes) e.scrollTop += Math.max(200, e.clientHeight * 0.6);
  window.scrollBy(0, Math.max(200, window.innerHeight * 0.6));
}

// Pictures a page loads only when they come near the screen: an <img> with no address yet. Bring each into view once, so the page
// sets its address, then put the scroll back.
const tried = new WeakSet();   // pictures already brought into view once
async function primeLazy(limit = 40) {
  const imgs = [...document.images].filter((i) => !tried.has(i) && !i.getAttribute('src') && !i.getAttribute('srcset') && !i.currentSrc && i.getBoundingClientRect().width >= 90).slice(0, limit);
  if (!imgs.length) return 0;
  const x = window.scrollX, y = window.scrollY;
  for (const i of imgs) { tried.add(i); i.scrollIntoView({ block: 'center' }); await sleep(40); }
  await sleep(300);
  window.scrollTo(x, y);
  return imgs.length;
}

const TARGET = 50;          // posts to reach by default
const IDLE_ROUNDS = 3;      // rounds with nothing new before it stops
const TIME_CAP_MS = 20000;  // and a time cap

export async function run({ t0 = Date.now(), settleMs = 900, target = TARGET, capMs = TIME_CAP_MS, autoFill = true } = {}) {
  const old = globalThis.__barefeedLayer;
  if (old) { old.close(); return { closed: true }; }
  const timings = { inject: Math.max(0, Date.now() - t0) };
  const base = document.baseURI, site = siteOf(new URL(base).hostname);   // baseURI = location.href unless the page sets <base>
  const s = { mode: 'page', page: null, posts: [], stats: null, detected: { route: 'page' }, notes: [], more: null, screen: 1, shapeSession: null, scrollers: [], closed: false, check: null, fallback: false, loading: false, single: false, loadNote: null };

  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  function close() {
    s.closed = true;
    window.removeEventListener('keydown', onKey, true);
    layer.host.remove();
    unmark(document);
    if (globalThis.__barefeedLayer === handle) delete globalThis.__barefeedLayer;
    treeState.top = 0; treeState.keep = false;
  }
  // The caption: what was drawn and where it came from, in plain words.
  const PAGE_HOW = { 3: 'labelled feed (tree finder)', 4: 'repeated blocks (DOM shape)' };
  const NETWORKS = { bluesky: 'Bluesky', mastodon: 'Mastodon' };
  const caption = () => {
    if (s.mode === 'feed') {
      if (s.fallback) return { text: `This page is many sections (${s.check.problems.join('; ')}); showing its RSS feed.`, tone: 'warn', action: { label: 'Show page reading anyway', fn: () => handlers.usePage() } };
      return { text: "Read from this site's RSS feed", tone: 'info' };
    }
    const proto = s.detected.route === 2 ? `Open protocol detected: ${NETWORKS[s.detected.network] || s.detected.network} (not read in preview). ` : '';
    if (!s.page || !s.stats) return { text: proto + 'Reading the page...', tone: 'info' };
    if (!s.posts.length) return { text: proto + 'Nothing could be read from this page', tone: 'warn' };
    if (s.single) return { text: proto + 'Read from the page — a single post or article (main text)', tone: 'info' };
    const how = `Read from the page — ${PAGE_HOW[s.stats.route.id] || s.stats.route.name}`;
    if (s.check && !s.check.ok) return { text: `${proto}${how}. Warning: this reading may be unreliable (${s.check.problems.join('; ')}); ${s.detected.route === 1 ? 'the site\'s feed could not be used' : 'the site advertises no feed to fall back to'}.`, tone: 'warn' };
    return { text: proto + how, tone: 'info' };
  };
  const info = () => ({ stats: s.stats, timings, detectedNote: detectedNote(), feedUrl: s.detected.route === 1 ? s.detected.feedUrl : null, mode: s.mode, canMore: s.mode === 'page' && !!s.stats && !s.single, notes: s.loadNote ? [...s.notes, s.loadNote] : s.notes, caption: caption(), moreLabel: `Load ${target} more`, loading: s.loading });
  const detectedNote = () => (s.detected.route === 1 ? `advertises a feed: ${s.detected.feedUrl}` : s.detected.route === 2 ? `open protocol: ${s.detected.network} (not used in the preview)` : 'no feed advertised');
  const refresh = () => layer.setStrip(info());
  const show = (list, stats) => {
    const t = performance.now();
    s.posts = list; s.stats = stats;
    layer.setMessage(list.length ? null : "Can't read this page cleanly", list.length ? null : 'barefeed found no posts it trusts here. The numbers above say what it looked at and what it dropped. A page that is not a feed (an article, a settings page) lands here too.');
    layer.setPosts(list);
    timings.draw = ms(t);
    refresh();
  };
  // the site's feed as the reading: true when it worked
  async function showFeed() {
    layer.busy(true);
    const t = performance.now();
    try {
      const posts = (await fetchFeed(s.detected.feedUrl, site)).map((p) => normPost(p, 1));
      timings.fetch = ms(t);
      s.mode = 'feed'; s.notes = []; s.loadNote = null;
      show(posts, buildStats({ route: { id: 1, reason: `the site's own feed, ${s.detected.feedUrl}` }, found: posts.length, posts }));
      layer.busy(false);
      return true;
    } catch (e) {
      timings.fetch = ms(t);
      s.notes = [`could not fetch the feed (${String(e && e.message || e)}); the site may block it from this page. Still showing the page reading.`];
      refresh();
      layer.busy(false);
      return false;
    }
  }
  const handlers = {
    close,
    usePage: () => { s.mode = 'page'; s.fallback = false; s.notes = []; s.loadNote = null; show(s.page.posts, s.page.stats); },
    useFeed: async () => { s.fallback = false; await showFeed(); },
    loadMore: () => loadMore(),
  };
  const layer = createLayer(handlers);
  const handle = { close, host: layer.host, state: s, loadMore: (o) => loadMore(o) };
  globalThis.__barefeedLayer = handle;
  window.addEventListener('keydown', onKey, true);
  document.documentElement.appendChild(layer.host);
  layer.setMessage('Reading this page...');
  refresh();
  await sleep(0);   // let the layer paint before the reading blocks the page

  try {
    let t = performance.now();
    s.detected = detectRoute(pageSignals(document, { base }));
    timings.feed = ms(t);
    t = performance.now();
    await primeLazy();
    s.page = await readPage({ site, base, trees: [snapshot()], fetchFields: async (reqs, o) => readFields(reqs, o), readShape: async (o) => readShape(findShape, readFields, o) });
    timings.read = ms(t);
    // one post or article, not a list: its main text is the reading
    const art = readArticle(document, { site, base });
    if (articleBeats(art, s.page.posts)) {
      const posts = [normPost(art.post, 4)];
      s.single = true;
      s.page.posts = posts;
      s.page.stats = buildStats({ route: { id: 4, reason: 'one post or article: the main text under the first heading' }, found: 1, posts });
    }
    s.check = qualityCheck(s.page.posts);
    show(s.page.posts, s.page.stats);
    // below the quality floor: the site's own feed, when the page advertises one (else the page reading stays, with the warning)
    if (!s.single && !s.check.ok && s.detected.route === 1) { s.fallback = true; if (!(await showFeed())) s.fallback = false; refresh(); }
  } catch (e) {
    layer.setMessage('barefeed failed on this page', String(e && e.stack || e).split('\n').slice(0, 3).join(' / '));
    refresh();
  }

  // One read of what the page shows now: only posts not shown yet.
  async function readNew(route, shown) {
    let raw;
    if (route === 3) raw = (await s.page.tree.session.read(snapshot(), s.screen++)).posts.map((p) => normPost({ ...p, time_text: p.time_text || null }, 3));
    else raw = (await s.shapeSession.read()).posts;
    return splitNonPosts(raw).posts.filter((p) => { const k = postKeyOf(p); if (shown.has(k)) return false; shown.add(k); return true; });
  }
  function updateStats(route, all) {
    const drops = route === 3 ? treeDrops(s.page.tree.session.result()) : { ...s.shapeSession.result().drops };
    const raw = route === 3 ? s.page.tree.session.result().kept.length : s.shapeSession.result().posts.length;
    s.page.stats = buildStats({ route: s.page.stats.route, found: raw + sum(drops), posts: all, dropped: { ...drops, nonpost: Math.max(0, raw - all.length) } });
    s.posts = all; s.stats = s.page.stats; s.page.posts = all;
  }

  // Load more: scroll the page under the layer a step at a time, read after each step, until `want` more posts are in, or
  // IDLE_ROUNDS rounds in a row brought nothing, or the time cap. Progress shows in the strip.
  async function loadMore({ settle = settleMs, want = target, cap = capMs } = {}) {
    if (s.mode !== 'page' || !s.page || s.loading || s.single) return { added: 0 };
    s.loading = true;
    layer.busy(true, 'Loading...');
    const t = performance.now(), start = s.posts.length, goal = start + want;
    const route = s.page.route.route;
    const shown = new Set(s.posts.map(postKeyOf));
    let idle = 0, why = '';
    try {
      if (route === 4 && !s.shapeSession) {   // first time: learn what is on the page now, so only later items count as new
        s.shapeSession = createShapeSession({ site, base, readShape: async (o) => readShape(findShape, readFields, o) });
        await s.shapeSession.read();
      }
      while (!s.closed) {
        if (s.posts.length >= goal) { why = `reached ${want} more`; break; }
        if (idle >= IDLE_ROUNDS) { why = `nothing new in ${IDLE_ROUNDS} tries in a row (the page may have no more, or loads slowly)`; break; }
        if (performance.now() - t >= cap) { why = `time cap ${Math.round(cap / 1000)} s`; break; }
        scrollStep(s, anchorOf(s.posts[s.posts.length - 1]));
        await sleep(settle);
        await primeLazy();
        const fresh = await readNew(route, shown);
        if (s.closed) break;
        idle = fresh.length ? 0 : idle + 1;
        if (fresh.length) { updateStats(route, s.posts.concat(fresh)); layer.addPosts(fresh); }
        s.loadNote = `loading… ${s.posts.length}/${goal}`;
        refresh();
      }
    } catch (e) {
      why = `failed: ${String(e && e.message || e)}`;
    }
    s.loading = false;
    if (s.closed) return { added: 0 };
    const added = s.posts.length - start;
    s.loadNote = `Load more: +${added} posts in ${ms(t)} ms (${why || 'stopped'}); ${s.posts.length} in all`;
    layer.busy(false);
    refresh();
    return { added };
  }
  if (autoFill && !s.single && s.mode === 'page' && s.page && s.posts.length && s.posts.length < target) await loadMore({ want: target - s.posts.length });
  return { opened: true };
}

globalThis.__barefeed = { run };
if (!globalThis.__bfNoAuto) run({ t0: globalThis.__bfT0 });
