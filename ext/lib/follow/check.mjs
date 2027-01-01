// The tabs barefeed opens by itself, for the check behind + and for the newspaper: open one address, read it, close it again.
// A reading that is not good enough is taken again for a while: a page may still be filling in.
// Runs in the background; needs the host permission of the address. It stores nothing.
//   createChecker(browser, times?, { rereadUndrawn }?) -> { check(url, { homeWindowId, pictures, signal, onWindow }), visit(url, way, options), sweep() }
//   check -> { ok: true, way: 'tab' | 'window' } or { ok: false, reason: one plain sentence }
//   visit -> { reason: '' or one plain sentence, got: the last reading that could be had, or null }
import { FLOOR, THREAD_WHY } from '../extract/quality.mjs';
import { WANTS } from '../paper/choose.mjs';

export const TIMES = {
  load: 20000,                 // a page to finish loading
  step: 20000,                 // one script call
  read: 90000,                 // one reading (timers are slow in a hidden tab)
  retry: 4000,                 // before a page not read well is read again
  wait: { tab: 15000, window: 45000 },   // how long a page is read again (a list still loading, a robot check that clears by itself)
  blind: 5000,                 // loaded, but no address we may see: it went to another site
  poll: 250,
};
const MORE_CAP = 15000;      // one Load more inside a page, unless the caller says otherwise
// the user's own reading a moment ago had pictures on this share of posts or more, and this one has under half of that
const PICTURES_FRONT = 0.3, PICTURES_KEPT = 0.5;
// a tab that was not drawn keeps the page only with this share of the posts a window of its own reads
const TAB_SHARE = 0.8;

const WHY = {
  open: 'The page could not be opened, or took too long.',
  elsewhere: 'The page sends barefeed on to another site.',
  nothing: 'The page showed no posts. The site may be blocking automatic reading.',
  article: 'The page was read as one article, not as a list of posts.',
  thread: THREAD_WHY,
};
export const named = (name) => Object.assign(new Error(name), { name });

// ---- run inside the tab: each function is sent as source, so it can use nothing from this file ----
function prepare() { globalThis.__bfNoAuto = true; }
function startReading(want, cap) {
  const box = (globalThis.__bfCheck = { done: false });
  let drawn = false;   // whether the browser draws this tab at all: a frame comes only then
  requestAnimationFrame(() => { drawn = true; });
  (async () => {
    if (globalThis.__barefeedLayer) globalThis.__barefeedLayer.close();   // an earlier try in this same page
    await globalThis.__barefeed.run({ autoFill: false, settleMs: 500, quiet: true });
    const layer = globalThis.__barefeedLayer;
    let got = layer.reading();
    if (got.posts && got.posts < want && !got.single) { await layer.loadMore({ want: want - got.posts, cap }); got = layer.reading(); }
    // the posts as plain data, for the newspaper
    const list = (layer.state?.posts || []).map((p) => ({ author: p.author || null, text: p.text || '', blocks: p.blocks || null, images: p.images || [], videos: (p.videos || []).map((v) => ({ poster: v.poster || null })), link: p.link || null, link_kind: p.link_kind || null, discussion: p.discussion || null, headlines: p.headlines || 0, titleLine: p.titleLine ?? null, article: !!p.article }));
    box.got = { ...got, list, drawn };
  })().catch(() => {}).finally(() => { box.done = true; });
}
const collect = () => globalThis.__bfCheck || null;   // null = the page loaded anew and the reader went with it
function endReading() { if (globalThis.__barefeedLayer) globalThis.__barefeedLayer.close(); }

// Why a reading is not good enough; '' = good.
export function verdict(got) {
  if (!got) return WHY.open;
  if (got.thread) return WHY.thread;
  if (got.single) return WHY.article;
  if (!got.posts) return WHY.nothing;
  if (!got.ok) return `The reading was not good enough: ${got.why}.`;
  if (got.posts < FLOOR.minPosts) return `Only ${got.posts} posts were found. barefeed needs at least ${FLOOR.minPosts}.`;
  return '';
}
export const lostPictures = (front, got) => front >= PICTURES_FRONT && got < front * PICTURES_KEPT;

// rereadUndrawn: a page read well in a hidden tab that was not drawn, but short of what a newspaper asks for, is read in a
// window too. What waits to come on screen never loads in such a tab.
export function createChecker(browser, times = TIMES, { rereadUndrawn = false } = {}) {
  const want = rereadUndrawn ? WANTS[0] : FLOOR.minPosts;   // posts the check reads a page down to
  const sleep = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(named('Stopped'));
    const stop = () => { clearTimeout(timer); reject(named('Stopped')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
  // every call into a page has a cap, and ends at once when stopped
  const within = async (promise, ms, signal) => {
    const done = new AbortController();
    const cap = sleep(ms, signal ? AbortSignal.any([signal, done.signal]) : done.signal).then(() => { throw named('TimeCap'); });
    try { return await Promise.race([promise, cap]); } finally { done.abort(); cap.catch(() => {}); }
  };
  const inTab = async (id, what, signal) => {
    const res = await within(browser.scripting.executeScript({ target: { tabId: id }, injectImmediately: true, ...what }), times.step, signal);
    if (res[0]?.error) throw named('InPage');
    return res[0]?.result;
  };
  const close = (id) => browser.tabs.remove(id).catch(() => {});   // closing its only tab closes a window too

  // The tab is muted at once. The mute carries this add-on's id and stays on the tab, also over a reload of the add-on:
  // that is how sweep() knows a tab is ours and not the user's.
  async function open(url, way, homeWindowId) {
    let tab;
    if (way === 'window') {
      // the size of the front window (a narrower one gets another page layout). Firefox gives it the focus, so it is given back.
      const front = await browser.windows.get(homeWindowId);
      const win = await browser.windows.create({ url, width: front.width, height: front.height });
      tab = win.tabs[0];
      await browser.tabs.update(tab.id, { muted: true }).catch(() => {});
      if (front.focused) await browser.windows.update(homeWindowId, { focused: true }).catch(() => {});
    } else {
      tab = await browser.tabs.create({ url, active: false, windowId: homeWindowId });
      await browser.tabs.update(tab.id, { muted: true }).catch(() => {});
    }
    return tab.id;
  }

  // Waits until the tab shows a loaded page of the site asked for. An address we may not see means another site.
  async function loaded(id, host, signal) {
    const t0 = Date.now();
    let blind = 0, tab;
    while (Date.now() - t0 < times.load) {
      tab = await within(browser.tabs.get(id), times.step, signal);
      const url = URL.parse(tab.url || '');
      if (host && url && /^https?:$/.test(url.protocol) && url.hostname !== host) throw named('Elsewhere');
      if (tab.status === 'complete') {
        if (url && /^https?:$/.test(url.protocol)) return;
        if (!tab.url) { blind ||= Date.now(); if (Date.now() - blind >= times.blind) throw named('Elsewhere'); }
      } else blind = 0;
      await sleep(times.poll, signal);
    }
    if (!/^https?:/.test(tab?.url || '')) throw named('TimeCap');   // nothing of the site ever arrived
  }

  // one reading of what the tab shows now; null = it could not be had (the page moved on, is busy, or refused the script)
  async function readOnce(id, want, cap, signal) {
    try {
      await inTab(id, { func: prepare }, signal);
      await inTab(id, { files: ['dist/barefeed.js'] }, signal);
      await inTab(id, { func: startReading, args: [want, cap] }, signal);
      const t0 = Date.now();
      while (Date.now() - t0 < times.read) {
        await sleep(times.poll, signal);
        const box = await inTab(id, { func: collect }, signal);
        if (!box) return null;
        if (box.done) { await inTab(id, { func: endReading }, signal).catch(() => {}); return box.got || null; }
      }
      return null;
    } catch (e) {
      if (signal?.aborted) throw e;
      return null;
    }
  }

  // One address, one way: open, read (again while the reading is not `good`), close whatever happens.
  // sameSite: the tab has to stay on the address's host. want: posts to load up to. waitMs: how long it is read again.
  async function visit(url, way, { homeWindowId, signal, sameSite = true, want = FLOOR.minPosts, cap = MORE_CAP, good = (got) => !verdict(got), waitMs = times.wait[way] } = {}) {
    let id;
    try {
      if (signal?.aborted) throw named('Stopped');
      id = await open(url, way, homeWindowId);
      const host = sameSite ? new URL(url).hostname : null;
      await loaded(id, host, signal);
      const until = Date.now() + waitMs;
      let got = null;
      for (;;) {
        got = (await readOnce(id, want, cap, signal)) || got;
        if (good(got) || Date.now() >= until) break;
        await sleep(times.retry, signal);
        await loaded(id, host, signal);
      }
      return { reason: verdict(got), got };
    } catch (e) {
      if (signal?.aborted) throw named('Stopped');
      return { reason: e?.name === 'Elsewhere' ? WHY.elsewhere : WHY.open, got: null };
    } finally {
      if (id != null) await close(id);
    }
  }

  // the check's one step up the ladder. Lost pictures are not a reason to read again: they are judged after, in check().
  async function rung(url, way, options) {
    const { reason, got } = await visit(url, way, options);
    return { reason, pictures: got ? got.pictures : 0, posts: got ? got.posts : 0, drawn: !!got?.drawn };
  }

  return {
    visit,
    // A hidden background tab first, then a window of its own. Throws "Stopped" when the signal ends it (all closed by then).
    async check(url, { homeWindowId, pictures = 0, signal, onWindow } = {}) {
      const hidden = await rung(url, 'tab', { homeWindowId, signal, want });
      const good = !hidden.reason && !lostPictures(pictures, hidden.pictures);
      const short = good && rereadUndrawn && !hidden.drawn && hidden.posts < want;
      if (good && !short) return { ok: true, way: 'tab' };
      if (signal?.aborted) throw named('Stopped');
      onWindow?.();
      const own = await rung(url, 'window', { homeWindowId, signal, want });
      // the tab's reading was good: it stands unless the window reads clearly more
      if (short) return { ok: true, way: !own.reason && hidden.posts < TAB_SHARE * own.posts ? 'window' : 'tab' };
      return own.reason ? { ok: false, reason: own.reason } : { ok: true, way: 'window' };
    },
    // tabs an earlier run left open (add-on reloaded, Firefox closed midway): only those muted by this add-on
    async sweep() {
      const muted = await browser.tabs.query({ muted: true });
      await Promise.all(muted.filter((t) => t.mutedInfo?.extensionId === browser.runtime.id).map((t) => close(t.id)));
    },
  };
}
