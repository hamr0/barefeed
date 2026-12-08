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
// scroll the page under the layer forward: the feed's own scroll box if it has one, and the window
function scrollForward(anchor) {
  for (let e = anchor; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 20) { e.scrollTop = e.scrollHeight; break; }
  }
  window.scrollTo(0, document.documentElement.scrollHeight);
}

export async function run({ t0 = Date.now(), settleMs = 900 } = {}) {
  const old = globalThis.__barefeedLayer;
  if (old) { old.close(); return { closed: true }; }
  const timings = { inject: Math.max(0, Date.now() - t0) };
  const base = document.baseURI, site = siteOf(new URL(base).hostname);   // baseURI = location.href unless the page sets <base>
  const s = { mode: 'page', page: null, posts: [], stats: null, detected: { route: 'page' }, notes: [], more: null, screen: 1, shapeSession: null };

  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  function close() {
    window.removeEventListener('keydown', onKey, true);
    layer.host.remove();
    unmark(document);
    if (globalThis.__barefeedLayer === handle) delete globalThis.__barefeedLayer;
    treeState.top = 0; treeState.keep = false;
  }
  const info = () => ({ stats: s.stats, timings, detectedNote: detectedNote(), feedUrl: s.detected.route === 1 ? s.detected.feedUrl : null, mode: s.mode, canMore: s.mode === 'page' && !!s.stats, notes: s.notes });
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

  const layer = createLayer({
    close,
    usePage: () => { s.mode = 'page'; s.notes = []; show(s.page.posts, s.page.stats); },
    useFeed: async () => {
      layer.busy(true);
      const t = performance.now();
      try {
        const posts = (await fetchFeed(s.detected.feedUrl, site)).map((p) => normPost(p, 1));
        timings.fetch = ms(t);
        s.mode = 'feed'; s.notes = [];
        show(posts, buildStats({ route: { id: 1, reason: `the site's own feed, ${s.detected.feedUrl}` }, found: posts.length, posts }));
      } catch (e) {
        timings.fetch = ms(t);
        s.notes = [`could not fetch the feed (${String(e && e.message || e)}); the site may block it from this page. Still showing the page reading.`];
        refresh();
      }
      layer.busy(false);
    },
    loadMore: () => loadMore(),
  });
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
    s.page = await readPage({ site, base, trees: [snapshot()], fetchFields: async (reqs, o) => readFields(reqs, o), readShape: async (o) => readShape(findShape, readFields, o) });
    timings.read = ms(t);
    show(s.page.posts, s.page.stats);
  } catch (e) {
    layer.setMessage('barefeed failed on this page', String(e && e.stack || e).split('\n').slice(0, 3).join(' / '));
    refresh();
  }

  // Load more: scroll the page under the layer, wait for it to grow, read only what is new.
  async function loadMore({ settle = settleMs } = {}) {
    if (s.mode !== 'page' || !s.page) return { added: 0 };
    layer.busy(true, 'Loading...');
    const t = performance.now();
    const route = s.page.route.route;
    let fresh = [];
    const shown = new Set(s.posts.map(postKeyOf));
    try {
      if (route === 4 && !s.shapeSession) {   // first time: learn what is on the page now, so only later items count as new
        s.shapeSession = createShapeSession({ site, base, readShape: async (o) => readShape(findShape, readFields, o) });
        await s.shapeSession.read();
      }
      const last = s.posts[s.posts.length - 1];
      scrollForward(last && last.ref != null ? document.querySelector(`[data-bb-ref="${last.ref}"]`) : null);
      for (let i = 0; i < 3 && !fresh.length; i++) {
        await sleep(settle);
        if (route === 3) fresh = (await s.page.tree.session.read(snapshot(), s.screen++)).posts.map((p) => normPost({ ...p, time_text: p.time_text || null }, 3));
        else fresh = (await s.shapeSession.read()).posts;
      }
      fresh = splitNonPosts(fresh).posts.filter((p) => !shown.has(postKeyOf(p)));
      const all = s.posts.concat(fresh);
      const drops = route === 3 ? treeDrops(s.page.tree.session.result()) : { ...s.shapeSession.result().drops };
      const raw = route === 3 ? s.page.tree.session.result().kept.length : s.shapeSession.result().posts.length;
      s.page.stats = buildStats({ route: s.page.stats.route, found: raw + sum(drops), posts: all, dropped: { ...drops, nonpost: Math.max(0, raw - all.length) } });
      s.posts = all; s.stats = s.page.stats; s.page.posts = all;
      layer.addPosts(fresh);
      s.notes = [fresh.length ? `Load more: +${fresh.length} posts in ${ms(t)} ms` : `Load more: nothing new after ${ms(t)} ms (the page may have no more, or loads slowly: try again)`];
    } catch (e) {
      s.notes = [`Load more failed: ${String(e && e.message || e)}`];
    }
    layer.busy(false);
    refresh();
    return { added: fresh.length };
  }
  return { opened: true };
}

globalThis.__barefeed = { run };
if (!globalThis.__bfNoAuto) run({ t0: globalThis.__bfT0 });
