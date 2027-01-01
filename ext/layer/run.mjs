// Entry of the extension bundle (ext/dist/barefeed.js). Injected into the active tab by bg.js; reads the page with the pipeline
// in ext/lib, then draws the layer (draw.mjs). A second injection while the layer is open closes it.
// axInPage() is prepended by build.mjs (vendor/ax-inpage.js wrapped as a function; it reads globalThis.__bfAX).
import { pageSignals, detectRoute, siteOf, siteTitle } from '../lib/routes/detect.mjs';
import { fetchFeed, decodeText } from '../lib/routes/rss.mjs';
import { readPage, treeDrops } from '../lib/extract/pipeline.mjs';
import { readFields } from '../lib/extract/page-fields.mjs';
import { findShape, readShape } from '../lib/extract/shape.mjs';
import { createShapeSession } from '../lib/extract/shape-session.mjs';
import { normPost, splitNonPosts, headlineLinked } from '../lib/extract/normalize.mjs';
import { buildStats } from '../lib/extract/stats.mjs';
import { qualityCheck, pictureShare, FLOOR, THREAD_WHY } from '../lib/extract/quality.mjs';
import { readArticle, articleBeats } from '../lib/extract/article.mjs';
import { readThread } from '../lib/extract/thread.mjs';
import { prune } from '../vendor/prune.js';
import { formatTree } from '../vendor/aria.js';
import { createLayer } from './draw.mjs';

// a sleep that ends at once when the layer is closed (sig = the run's AbortSignal)
const sleep = (ms, sig) => new Promise((r) => { if (sig && sig.aborted) return r(); const t = setTimeout(r, ms); if (sig) sig.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
const ms = (t) => Math.round(performance.now() - t);
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
// A pause that lets waiting input (Esc, a click) through. Not a timer: a hidden tab, where barefeed's own readings run, holds
// timers back a second each.
const breathe = () => globalThis.scheduler.yield();
const CLOSED = new Error('barefeed: closed');   // thrown by a pause after close(), so a reading stops where it stands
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
// Where a box stood before anything here first moved it, for close(). The one writer of state.scrolled: called before the move.
const noteScroll = (state, boxes) => { for (const e of boxes) if (!state.scrolled.has(e)) state.scrolled.set(e, e.scrollTop); };
// One step forward: the last kept item to the bottom of its box (what an endless list watches), then the boxes and the window a
// little further. Small steps, read after each: a list that unloads old items never gets to skip one. Never backwards: the items
// after the last kept one may all have been dropped, and the page is then already past it.
function scrollStep(state, anchor) {
  let boxes = anchor ? scrollersAbove(anchor) : state.scrollers.filter((e) => e.isConnected);
  if (anchor) {
    noteScroll(state, boxes);
    const y = window.scrollY, tops = boxes.map((e) => e.scrollTop);
    anchor.scrollIntoView({ block: 'end' }); state.scrollers = boxes;
    boxes.forEach((e, i) => { if (e.scrollTop < tops[i]) e.scrollTop = tops[i]; });
    if (window.scrollY < y) window.scrollTo(window.scrollX, y);
  }
  else if (!boxes.length) { const b = biggestScroller(); boxes = b ? [b] : []; state.scrollers = boxes; }
  noteScroll(state, boxes);
  for (const e of boxes) e.scrollTop += Math.max(200, e.clientHeight * 0.6);
  window.scrollBy(0, Math.max(200, window.innerHeight * 0.6));
}
// Wait `ms`, longer (up to three times) while the page is still changing: an item that arrives from the network after the scroll.
async function settlePage(ms, sig) {
  let last = 0;
  const mo = new MutationObserver(() => { last = performance.now(); });
  mo.observe(document, { childList: true, subtree: true });
  const t0 = performance.now();
  await sleep(ms, sig);
  while (last && !sig.aborted && performance.now() - last < ms / 3 && performance.now() - t0 < ms * 3) await sleep(Math.max(10, ms / 4), sig);
  mo.disconnect();
}

// ---- the page's own "more" control at the end of a list (generic: a label and a place, never a site) ----
// "Show more", "Load more", "More", "Next", "Older posts", or a rel=next link: the last one after the last post read, visible, not a
// menu or the site's navigation, and never one inside a post that was read. A button (or a link that is no address) is pressed; a link to a page of the same site is fetched
// and its items are put at the end of the list (never opened, never a link off the site).
const MORE_LABEL = /^(?:(?:show|load|see|view|read|get)\s+)?(?:more|next|older)(?:\s+(?:posts|stories|results|updates|comments|items|articles|news|jobs|page|activity))?\s*(?:[»›>→…]|\.\.\.)?$/i;
// Inside a post: the nearest element above the control that holds any read post (its link or tree mark) holds just that one; above
// the list's own control that element is the list, which holds several.
const inPost = (e, posts) => {
  const links = new Map(), refs = new Map();
  for (const p of posts) { if (p.link) links.set(p.link, p); if (p.ref != null) refs.set(String(p.ref), p); }
  for (let box = e.parentElement; box; box = box.parentElement) {
    const held = new Set();
    for (const x of box.querySelectorAll('a[href],[data-bb-ref]')) { const p = links.get(x.href) || refs.get(x.getAttribute('data-bb-ref')); if (p) held.add(p); }
    const own = refs.get(box.getAttribute('data-bb-ref'));
    if (own) held.add(own);
    if (held.size) return held.size === 1;
  }
  return false;
};
function moreControl(after, posts) {
  let best = null;
  for (const e of document.querySelectorAll('a[href],button,[role="button"]')) {
    const rel = /\bnext\b/i.test(e.getAttribute('rel') || '');
    const label = (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim();
    if (!rel && (label.length > 40 || !MORE_LABEL.test(label))) continue;
    if (e.matches('[aria-haspopup],[aria-expanded],[disabled],[aria-disabled="true"]') || (!rel && e.closest('nav,header,footer,[role="navigation"],[role="banner"],[role="menu"]'))) continue;
    if (e.tagName === 'BUTTON' && e.form && (e.getAttribute('type') || 'submit') === 'submit') continue;   // would submit a form: leaves the page
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (after && !(after.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    if (inPost(e, posts)) continue;   // a post's own "Show more", not the list's
    best = e;
  }
  return best;
}
// child-index address of an element from the document root ('' = the root); null when it sits in a shadow root
const idsOf = (el) => { if (!el) return null; const out = []; for (let n = el; n && n !== document.documentElement; n = n.parentElement) { if (!n.parentElement) return null; out.unshift(Array.from(n.parentElement.children).indexOf(n)); } return out.join('/'); };
const listOf = (from, posts) => {
  const links = new Set(posts.map((p) => p.link).filter(Boolean));
  for (let e = from; e && e.parentElement; e = e.parentElement) {
    let n = 0;
    for (const k of e.parentElement.children) if ([...k.querySelectorAll('a[href]')].concat(k.matches('a[href]') ? [k] : []).some((a) => links.has(a.href))) n++;
    if (n >= Math.min(4, links.size)) return e.parentElement;
  }
  return null;
};
const nodeAt = (doc, ids) => { let n = doc.documentElement; for (const i of ids ? ids.split('/') : []) { if (!n || i === '#') return null; n = n.children[+i]; } return n || null; };
// The next page of a list, fetched from the same site, its items appended to the list container (found by the address the shape
// session learned). Returns the nodes put in the page (taken out again when the layer closes), or null.
// What the fetched page carries goes through the browser's HTML Sanitizer, never into the host page as it came: nothing in it runs
// (scripts, event attributes, frames, plugins, javascript: addresses), and these elements, which act on the whole page, go too.
const NOT_IN_HOST = ['meta', 'base', 'link', 'style', 'noscript'];
async function followPage(href, ids, signal) {
  const res = await fetch(href, { credentials: 'same-origin', signal });
  if (!res.ok) throw new Error(`the site answered ${res.status}`);
  const html = decodeText(await res.arrayBuffer(), res.headers.get('content-type'));
  if (signal.aborted) return null;   // closed or out of time while the answer came in: nothing goes into the page
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const from = nodeAt(doc, ids), to = nodeAt(document, ids);   // the address counts children: found before anything is taken out
  if (!from || !to) return null;
  const box = doc.createElement(from.localName);   // the same tag, so table rows parse as rows
  box.setHTML(from.innerHTML, { sanitizer: { removeElements: NOT_IN_HOST } });
  const added = [];
  for (const k of Array.from(box.children)) {
    for (const [sel, attr] of [['a[href]', 'href'], ['img[src]', 'src']]) {
      for (const e of [...(k.matches(sel) ? [k] : []), ...k.querySelectorAll(sel)]) {
        const u = URL.parse(e.getAttribute(attr), href);   // relative to the page it came from
        if (u) e.setAttribute(attr, u.href);
      }
    }
    to.appendChild(k);
    added.push(k);
  }
  return added;
}

// Pictures a page loads only when they come near the screen: an <img> with no address yet. Bring each into view once, so the page
// sets its address, then put the scroll back.
const tried = new WeakSet();   // pictures already brought into view once
async function primeLazy(state, sig, limit = 40) {
  const todo = () => [...document.images].filter((i) => !tried.has(i) && !i.getAttribute('src') && !i.getAttribute('srcset') && !i.currentSrc && i.getBoundingClientRect().width >= 90).slice(0, limit);
  let total = 0, x = window.scrollX, y = window.scrollY;
  // a few passes: bringing pictures into view makes the page render more of them (a list adds its rows as you go)
  for (let pass = 0; pass < 3; pass++) {
    const imgs = todo();
    if (!imgs.length) break;
    total += imgs.length;
    for (const i of imgs) {
      if (sig.aborted) break;
      tried.add(i);
      noteScroll(state, scrollersAbove(i));
      i.scrollIntoView({ block: 'center' });
      for (let w = 0; w < 5 && !sig.aborted && !(i.getAttribute('src') || i.currentSrc); w++) await sleep(25, sig);   // the page sets the address a moment after
    }
    await sleep(150, sig);
    if (sig.aborted) break;
  }
  if (total && !sig.aborted) window.scrollTo(x, y);
  return total;
}

const TARGET = 50;          // posts to reach by default
const IDLE_ROUNDS = 3;      // rounds with nothing new before it stops
const TIME_CAP_MS = 20000;  // and a time cap
const OUT_OF_TIME = 'barefeed ran out of time loading it.';

export async function run({ t0 = Date.now(), settleMs = 900, target = TARGET, capMs = TIME_CAP_MS, autoFill = true, quiet = false } = {}) {   // quiet: barefeed's own check reading, nothing is told to the background
  const old = globalThis.__barefeedLayer;
  if (old) { old.close(); return { closed: true }; }
  // a layer left by an earlier copy of this script (the extension was reloaded: that copy is dead and its buttons do nothing): this press removes it
  const orphan = document.querySelector('#barefeed-layer[data-barefeed]');
  if (orphan) {   // one that its form or Esc had already closed is not on the screen: this press reads the page
    const seen = !!orphan.shadowRoot?.querySelector('dialog')?.open;
    orphan.remove(); unmark(document);
    if (seen) return { closed: true };
  }
  const timings = { inject: Math.max(0, Date.now() - t0) };
  const base = document.baseURI, site = siteOf(new URL(base).hostname);   // baseURI = location.href unless the page sets <base>
  const s = { mode: 'page', page: null, posts: [], stats: null, detected: { route: 'page' }, notes: [], more: null, screen: 1, shapeSession: null, scrollers: [], scrolled: new Map(), closed: false, check: null, fallback: false, loading: false, single: false, thread: false, failed: false, feedError: false, progress: '', loadNote: null, injected: [], moreError: null, cut: '' };

  const ctl = new AbortController(), sig = ctl.signal;   // every wait and loop of this run watches it
  const scroll0 = [window.scrollX, window.scrollY];
  let siteName = siteTitle('', new URL(base).hostname);
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  // The layer is held on top and the keyboard in it, while its tab is in front: when a page dialog opens (its `open`
  // attribute), and twice a second for what that does not tell us: a dialog or popover inside a page's shadow root, a frame
  // of another site taking the keyboard. Focus or selected text inside the layer is left where it is.
  const hold = () => {
    if (s.closed || document.visibilityState !== 'visible') return;
    layer.raise();
    if (document.activeElement !== layer.host && !layer.selected()) layer.focus();
  };
  const watch = new MutationObserver(hold);
  let held = 0;   // the twice-a-second timer
  // Close works at any moment and cannot be skipped by one failing step: stop everything first, take our node off, then undo
  // what the run did to the page, each step on its own.
  function close() {
    if (s.closed) return;
    s.closed = true;
    ctl.abort();
    watch.disconnect();
    clearInterval(held);
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onShow);
    if (globalThis.__barefeedLayer === handle) delete globalThis.__barefeedLayer;
    layer.host.remove();
    for (const step of [
      () => { for (const n of s.injected) n.remove(); },   // the next pages put into the list
      () => unmark(document),
      () => { for (const [e, top] of s.scrolled) e.scrollTop = top; window.scrollTo(scroll0[0], scroll0[1]); },
      () => { treeState.top = 0; treeState.keep = false; },
    ]) { try { step(); } catch { /* the page changed under us: the rest still runs */ } }
  }
  // The caption: what was drawn and where it came from, in plain words.
  const PAGE_HOW = { 3: 'labelled feed (tree finder)', 4: 'repeated blocks (DOM shape)' };
  const NETWORKS = { bluesky: 'Bluesky', mastodon: 'Mastodon' };
  const TAG_RSS = 'RSS', TAG_ARTICLE = 'Article', TAG_POST = 'Post', PAGE_TAG = { 3: 'Page · labelled', 4: 'Page · DOM' };   // 'Protocol' is for a protocol route actually read: the preview reads none
  const caption = () => {
    if (s.mode === 'feed') {
      if (s.fallback) return { tag: TAG_RSS, text: `This page is many sections (${s.check.problems.join('; ')}); showing its RSS feed.`, tone: 'warn', action: { label: 'Show page reading anyway', fn: () => handlers.usePage() } };
      return { tag: TAG_RSS, text: "Read from this site's RSS feed", tone: 'info' };
    }
    const proto = s.detected.route === 2 ? `Open protocol detected: ${NETWORKS[s.detected.network] || s.detected.network} (not read as a protocol). ` : '';
    if (s.failed) return { tag: '', text: proto + 'Nothing could be read from this page', tone: 'warn' };
    if (!s.page || !s.stats) return { tag: '', text: proto + 'Reading the page...', tone: 'info' };
    if (!s.posts.length) return { tag: '', text: proto + 'Nothing could be read from this page', tone: 'warn' };
    if (s.thread && !s.posts[0].article) return { tag: TAG_POST, text: proto + 'One post; its comments are not shown', tone: 'info' };
    if (s.single) return { tag: TAG_ARTICLE, text: proto + 'Article (Readability)', tone: 'info' };
    const tag = PAGE_TAG[s.stats.route.id] || 'Page';
    const how = `Read from the page — ${PAGE_HOW[s.stats.route.id] || s.stats.route.name}`;
    if (s.check && !s.check.ok) return { tag, text: `${proto}${how}. Warning: this reading may be unreliable (${s.check.problems.join('; ')}); ${s.detected.route === 1 ? 'the site\'s feed could not be used' : 'the site advertises no feed to fall back to'}.`, tone: 'warn' };
    return { tag, text: proto + how, tone: 'info' };
  };
  // The pill, all that shows by default: how the page was read in a word or two, marked as a warning, with a short reason, when that is in doubt.
  const pill = () => {
    if (s.failed || (s.stats && !s.posts.length)) return { text: 'Nothing could be read', warn: true };
    if (!s.stats) return { text: 'Reading…', warn: false };
    if (s.mode === 'feed') return s.fallback ? { text: 'RSS · page could not be read well', warn: true } : { text: 'RSS', warn: false };
    if (s.single) return { text: s.thread && !s.posts[0].article ? 'Post' : 'Article', warn: false };
    const why = s.check && !s.check.ok ? s.check.reasons[0] : s.feedError ? "site feed didn't load" : '';
    return why ? { text: `Page · ${why}`, warn: true } : { text: 'Page', warn: false };
  };

  // What this reading adds to the counts, for bg.js to add up (it alone writes them). Only what was not counted before goes out:
  // a post once by its link or text, the drops by how far their totals have risen. No text and no address leaves this function.
  const counted = { started: false, posts: new Set(), ads: 0, other: 0 };
  // resolves to the background's answer, or nothing when there is none to tell (the add-on was reloaded): the reading goes on
  const tell = async (msg) => { if (quiet) return undefined; try { return await globalThis.browser.runtime.sendMessage(msg); } catch { return undefined; } };
  const hidden = () => { const d = (s.page && s.page.stats && s.page.stats.dropped) || {}; return { ads: d.ads || 0, other: (d.social || 0) + (d.repost || 0) + (d.notfollowed || 0) }; };
  function count(posts, first) {
    const fresh = posts.filter((p) => { const k = postKeyOf(p); if (counted.posts.has(k)) return false; counted.posts.add(k); return true; }).length;
    const h = hidden(), ads = Math.max(0, h.ads - counted.ads), other = Math.max(0, h.other - counted.other);
    counted.ads += ads; counted.other += other;
    if (first) counted.started = true;
    if (first || fresh || ads || other) tell({ type: 'bf-count', reading: !!first, posts: s.single ? 0 : fresh, articles: s.single ? fresh : 0, ads, other, ...first });
  }
  // the reading as it first stands (the feed fallback, when any, is settled): one per press
  function countReading() {
    const rescued = s.fallback && s.mode === 'feed';
    if (rescued) Object.assign(counted, hidden());   // drops of a page reading that was set aside are not counted
    const failed = !s.posts.length || (!rescued && !s.single && !s.check.ok);
    const how = !s.posts.length ? null : s.mode === 'feed' ? 'feed' : s.single ? 'article' : s.stats.route.id === 3 ? 'labelled' : 'dom';
    count(s.posts, { how, failed, rescued });
  }
  // The + button: offered only for a page that was read itself, and well. What the background says about this tab's address
  // (followed, or nothing to offer: a private window) is in `known`; until it answers there is no button.
  let known = null, readDone = false;
  const askFollow = async () => { const a = await tell({ type: 'bf-follow-state' }); if (a && !s.closed) { known = a; refresh(); } };
  const onShow = () => { if (document.visibilityState === 'visible') askFollow(); };   // back from the Allow page or the list
  const whyNot = () => {
    if (s.thread) return THREAD_WHY;
    if (s.mode === 'feed') return "barefeed can follow only a page it reads itself; this is the site's feed";
    if (!s.posts.length) return 'barefeed could not read this page';
    if (!s.check || !s.check.ok) return `this reading may be unreliable: ${s.check ? s.check.reasons[0] : 'the reading failed'}`;
    return s.posts.length < FLOOR.minPosts ? `too few posts on this page (at least ${FLOOR.minPosts} are needed)` : '';
  };
  const followButton = () => {
    if (!known || known.hidden || !readDone || (s.single && !s.thread)) return { state: 'hidden' };
    if (known.followed) return { state: 'following' };
    const why = whyNot();
    return why ? { state: 'off', why } : { state: 'on' };
  };
  const info = () => ({ follow: followButton(), pill: pill(), progress: s.progress, stats: s.stats, timings, detectedNote: detectedNote(), feedUrl: s.detected.route === 1 ? s.detected.feedUrl : null, mode: s.mode, canMore: s.mode === 'page' && !!s.stats && !s.single, notes: s.loadNote ? [...s.notes, s.loadNote] : s.notes, caption: caption(), moreLabel: `Load ${target} more`, loading: s.loading });
  const detectedNote = () => (s.detected.route === 1 ? `advertises a feed: ${s.detected.feedUrl}` : s.detected.route === 2 ? `open protocol: ${s.detected.network} (the protocol is not used)` : 'no feed advertised');
  const refresh = () => layer.setStrip(info());
  const show = (list, stats) => {
    const t = performance.now();
    s.posts = list; s.stats = stats;
    layer.setSiteName(siteName);   // not before the first read: the readers must not meet it
    layer.setMessage(list.length ? null : "Can't read this page cleanly", list.length ? null : 'barefeed found no posts it trusts here. Press the label at the top to see what it looked at and what it dropped. A page that is not a feed (an article, a settings page) lands here too.');
    layer.setPosts(list);
    timings.draw = ms(t);
    refresh();
  };
  // the site's feed as the reading: true when it worked
  async function showFeed() {
    s.feedError = false;
    layer.busy(true);
    const t = performance.now();
    try {
      const posts = (await fetchFeed(s.detected.feedUrl, site)).map((p) => normPost(p, 1));
      timings.fetch = ms(t);
      if (!posts.length) {   // nothing to show: the page reading stays
        s.notes = ["the site's feed holds no posts. Still showing the page reading."]; s.feedError = true;
        refresh();
        layer.busy(false);
        return false;
      }
      s.mode = 'feed'; s.notes = []; s.loadNote = null;
      show(posts, buildStats({ route: { id: 1, reason: `the site's own feed, ${s.detected.feedUrl}` }, found: posts.length, posts }));
      layer.busy(false);
      return true;
    } catch (e) {
      timings.fetch = ms(t);
      s.feedError = true;
      s.notes = [`could not fetch the feed (${String(e && e.message || e)}); the site may block it from this page. Still showing the page reading.`];
      refresh();
      layer.busy(false);
      return false;
    }
  }
  const handlers = {
    close,
    usePage: () => { s.mode = 'page'; s.fallback = false; s.feedError = false; s.notes = []; s.loadNote = null; s.progress = ''; show(s.page.posts, s.page.stats); },
    useFeed: async () => { s.fallback = false; await showFeed(); },
    loadMore: () => loadMore({ pressed: true }),
    openStats: () => tell({ type: 'bf-open-stats' }),
    follow: () => tell(known && known.followed ? { type: 'bf-open-following' } : { type: 'bf-follow-open', name: siteName, pictures: pictureShare(s.posts) }),
  };
  const layer = createLayer(handlers);
  const reading = () => ({ posts: s.posts.length, pictures: pictureShare(s.posts), single: s.single, thread: s.thread, ok: s.mode === 'page' && !!(s.check && s.check.ok), why: (s.check && s.check.reasons[0]) || '', cut: s.cut });   // for the check behind +
  const handle = { close, host: layer.host, state: s, reading, loadMore: (o) => loadMore(o) };
  globalThis.__barefeedLayer = handle;
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', onShow);
  document.documentElement.appendChild(layer.host);
  layer.open();
  watch.observe(document, { attributes: true, attributeFilter: ['open'], subtree: true });
  held = setInterval(hold, 500);
  layer.setMessage('Reading this page...');
  refresh();
  await sleep(0);   // let the layer paint before the reading blocks the page
  // Between the steps of a reading. Never while our layer is off the screen for a read (apart): a frame would show the page.
  const pause = async () => {
    if (layer.host.style.display !== 'none') await breathe();
    if (sig.aborted) throw CLOSED;
  };

  try {
    await pause();
    let t = performance.now();
    const signals = pageSignals(document, { base });
    siteName = siteTitle(signals.siteName, new URL(base).hostname);
    s.detected = detectRoute(signals);
    timings.feed = ms(t);
    t = performance.now();
    await primeLazy(s, sig);
    await pause();
    const trees = [snapshot()];
    await pause();
    s.page = await readPage({ site, base, trees, fetchFields: async (reqs, o) => { await pause(); return readFields(reqs, o); }, readShape: async (o) => { await pause(); return readShape(findShape, readFields, o); } });
    timings.read = ms(t);
    await pause();
    // one post or article, not a list: Readability's main text is the reading; on a single post's page, that post alone
    const art = readArticle(document, { site, base, lib: readabilityLib });
    await pause();
    const beats = articleBeats(art, s.page.posts.filter((p) => !p.comment));   // comments are no list to weigh the article against
    const thread = readThread(document, s.page.posts, { site, base, art: beats ? art : null });
    if (thread || beats) {
      const posts = thread ? (thread.post ? [thread.post] : []) : [normPost(art.post, 4)];
      s.single = true; s.thread = !!thread;
      s.page.posts = posts;
      s.page.stats = buildStats({ route: { id: 4, reason: thread ? 'a single post: the post alone' : 'one article: its main text, found by Readability' }, found: posts.length, posts });
    } else if (s.page.posts.some((p) => p.comment)) {   // a comment among a list's posts is never shown
      const { route, found, dropped } = s.page.stats, posts = s.page.posts.filter((p) => !p.comment);
      s.page.stats = buildStats({ route, found, posts, dropped: { ...dropped, nonpost: dropped.nonpost + s.page.posts.length - posts.length } });
      s.page.posts = posts;
    }
    s.check = qualityCheck(s.page.posts);
    await pause();
    show(s.page.posts, s.page.stats);
    // below the quality floor: the site's own feed, when the page advertises one (else the page reading stays, with the warning)
    if (!quiet && !s.single && !s.check.ok && s.detected.route === 1) { s.fallback = true; if (!(await showFeed())) s.fallback = false; refresh(); }
    countReading();
    readDone = true;
    refresh();
    askFollow();
  } catch (e) {
    if (s.closed) return { closed: true };
    if (!counted.started) { s.failed = true; tell({ type: 'bf-count', reading: true, failed: true }); }
    layer.setSiteName(siteName);
    layer.setMessage('barefeed failed on this page', String(e && e.stack || e).split('\n').slice(0, 3).join(' / '));
    refresh();
  }

  // The readers look at everything in the page, shadow roots included, and our own layer (cards, repeated blocks) is the
  // best-looking list there is: it is taken off the screen for the length of a read (no paint happens in between).
  async function apart(fn) {
    layer.host.style.display = 'none';
    try { return await fn(); } finally { layer.host.style.removeProperty('display'); }
  }
  // One read of what the page shows now: only posts not shown yet. itemsRead counts every item not read before, dropped ones too.
  let itemsRead = 0;
  async function readNew(route, shown) {
    const res = await apart(async () => (route === 3 ? s.page.tree.session.read(snapshot(), s.screen++) : s.shapeSession.read()));
    itemsRead += res.fresh;
    const raw = route === 3 ? res.posts.map((p) => headlineLinked(normPost({ ...p, time_text: p.time_text || null }, 3))) : res.posts;
    return splitNonPosts(raw).posts.filter((p) => { if (p.comment) return false; const k = postKeyOf(p); if (shown.has(k)) return false; shown.add(k); return true; });
  }
  function updateStats(route, all) {
    const drops = route === 3 ? treeDrops(s.page.tree.session.result()) : { ...s.shapeSession.result().drops };
    const raw = route === 3 ? s.page.tree.session.result().kept.length : s.shapeSession.result().posts.length;
    s.page.stats = buildStats({ route: s.page.stats.route, found: raw + sum(drops), posts: all, dropped: { ...drops, nonpost: Math.max(0, raw - all.length) } });
    s.posts = all; s.stats = s.page.stats; s.page.posts = all;
  }

  // One read, then the numbers: also when it kept nothing, so a load that ends among dropped posts is still counted.
  async function take(route, shown) {
    const fresh = await readNew(route, shown);
    await pause();
    updateStats(route, s.posts.concat(fresh));
    if (fresh.length) layer.addPosts(fresh);
    count(fresh);
    return fresh;
  }

  // The page's "more" control after the last post: pressed, or its same-site next page fetched into the list. True when it did something.
  const followed = new Set();
  async function useMore(anchor, route, timeLeft) {
    const c = moreControl(anchor, s.posts);
    if (!c) return false;
    const href = c.tagName === 'A' ? c.getAttribute('href') : null;
    if (!href || /^(#|javascript:)/i.test(href)) { c.click(); return true; }
    let u;
    try { u = new URL(c.href, base); } catch { return false; }
    if (!/^https?:$/.test(u.protocol) || u.origin !== new URL(base).origin || followed.has(u.href)) return false;   // same site only, each page once
    // where the list's items sit: the container the shape session learned (route 4), else the nearest element above the last
    // post that holds several of the posts already read
    const ids = route === 4 && s.shapeSession && s.shapeSession.learned ? s.shapeSession.learned.ids : idsOf(listOf(anchor, s.posts));
    if (ids == null) return false;
    followed.add(u.href);
    let added = null;
    const late = AbortSignal.timeout(Math.max(0, Math.round(timeLeft)));   // what is left of the time cap
    try { added = await followPage(u.href, ids, AbortSignal.any([sig, late])); } catch (e) { s.moreError = String(e && e.message || e); }   // blocked or offline: scrolling is all there is, the loop goes on
    if (late.aborted && !added) { followed.delete(u.href); return 'late'; }   // cut off by the cap: the run ends, the next press asks again
    if (added) s.injected.push(...added);
    return !!added && added.length > 0;
  }

  // Load more: scroll the page under the layer a step at a time, read after each step, until `want` more posts are in, or
  // IDLE_ROUNDS rounds in a row brought nothing, or the time cap. Progress shows in the strip.
  async function loadMore({ settle = settleMs, want = target, cap = capMs, pressed = false } = {}) {
    if (s.closed || s.mode !== 'page' || !s.page || s.loading || s.single) return { added: 0 };
    s.loading = true; s.moreError = null;
    layer.busy(true, 'Loading...');
    s.progress = `loading… ${s.posts.length}/${s.posts.length + want}`;
    refresh();
    const t = performance.now(), start = s.posts.length, goal = start + want;
    const route = s.page.route.route;
    const shown = new Set(s.posts.map(postKeyOf));
    let idle = 0, why = '', controls = 0, cut = '';   // cut: it ended for a reason of the loading, not of the page
    try {
      if (route === 4 && !s.shapeSession) {   // first time: learn what is on the page now, so only later items count as new
        s.shapeSession = createShapeSession({ site, base, pages: s.page.dom.pages, readShape: async (o) => readShape(findShape, readFields, o) });
        await apart(() => s.shapeSession.read());
      }
      while (!s.closed) {
        if (s.posts.length >= goal) { why = `reached ${want} more`; break; }
        if (idle >= IDLE_ROUNDS) { why = `nothing new in ${IDLE_ROUNDS} tries in a row (the page may have no more, or loads slowly)`; break; }
        if (performance.now() - t >= cap) { why = `time cap ${Math.round(cap / 1000)} s`; cut = OUT_OF_TIME; break; }
        const anchor = anchorOf(s.posts[s.posts.length - 1]), before = itemsRead;
        scrollStep(s, anchor);
        await settlePage(settle * (1 + idle), sig);   // an idle round waits longer: a slow page is not an empty one
        await primeLazy(s, sig);
        await pause();
        let fresh = await take(route, shown);
        if (!fresh.length && !s.closed) {   // scrolling gave nothing: the page's own "more" control, when it has one
          await pause();
          const added = await useMore(anchor, route, cap - (performance.now() - t));
          if (added === 'late') { why = `time cap ${Math.round(cap / 1000)} s`; cut = OUT_OF_TIME; break; }
          if (added) { controls++; await settlePage(settle * (1 + idle), sig); await primeLazy(s, sig); await pause(); fresh = await take(route, shown); }
        }
        if (s.closed) break;
        idle = fresh.length || itemsRead > before ? 0 : idle + 1;
        s.loadNote = s.progress = `loading… ${s.posts.length}/${goal}`;
        refresh();
      }
    } catch (e) {
      why = `failed: ${String(e && e.message || e)}`;
      cut = 'barefeed failed while loading more of it.';
    }
    s.loading = false;
    if (s.closed) return { added: 0 };
    const added = s.posts.length - start;
    s.cut = added >= want ? '' : cut || (s.moreError ? `The next page could not be loaded (${s.moreError.replace(/\.$/, '')}).` : '');
    s.progress = pressed && !added ? 'no more posts found' : '';   // only a press asks for an answer
    s.loadNote = `Load more: +${added} posts in ${ms(t)} ms (${why || 'stopped'}${s.moreError ? `; the next page could not be fetched (${s.moreError})` : ''}${controls ? `; used the page's "more" control ${controls}x` : ''}); ${s.posts.length} in all`;
    layer.busy(false);
    refresh();
    return { added };
  }
  if (autoFill && !s.single && s.mode === 'page' && s.page && s.posts.length && s.posts.length < target) await loadMore({ want: target - s.posts.length });
  return { opened: true };
}

globalThis.__barefeed = { run };
if (!globalThis.__bfNoAuto) run({ t0: globalThis.__bfT0 });
