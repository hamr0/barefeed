// Making a newspaper, in the background, one at a time: read the followed pages, open each article, set the pages, store the
// paper. The only writer of "making" (storage.local), which the Dashboard draws:
//   { v: 1, state: 'running' | 'done' | 'stopped' | 'failed' | 'interrupted', vol, percent, doing, reason }
// state() gives the same from memory, which is right also when storage could not be written; the Dashboard asks for it.
// Tabs are the checker's (lib/follow/check.mjs), the choosing is choose.mjs, the pages are layout.mjs, the store is store.mjs.
//   createRunner({ browser, checker, papers, createLayout, report, look, ready, rereadUndrawn }) -> { start({ pages, windowId }), stop(), state(), idle() }
//     report(follow, reason): how the first reading of a followed page ended; reason '' = read. Not called for one cut off by Stop.
import { createChooser, pool, AT_ONCE } from './choose.mjs';
import { toStory, isEmpty, opensAsArticle, probesOf, isArticlePage, isFull, isWhole, webUrl } from './story.mjs';
import { FLOOR } from '../extract/quality.mjs';
import { named } from '../follow/check.mjs';

export const PAGES = { from: 6, most: 50 };
export const ALL_SITES = ['http://*/*', 'https://*/*'];
const KEY = 'making', VERSION = 1;
const BATCH = 6;                 // stories made between two trials of the page
const MINUTES = 40;              // then the paper is set with what there is
const SITE_PAUSE = 1500;         // between two article tabs of one site
const ARTICLE_WAIT = 8000;       // an article that did not read as one is read again for this long
const MORE_CAP = 60000;          // loading further down a followed page
const ROOM = 2500;               // an article is opened only while this much column is left for articles
const PICTURE_WAIT = 8000, PICTURE_MIN = 140;   // px wide: smaller is an icon, or blurred in a column
// percent: reading the followed pages, then setting the pages, then storing
const READ_END = 25, SET_END = 97;
const BEAT = 10000;              // Firefox stops an idle background after 30 s; an API call of this kind keeps it

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// at most n jobs at a time, first come first served
function limit(n) {
  let free = n;
  const waiting = [];
  return async (job) => {
    if (free) free--; else await new Promise((ok) => waiting.push(ok));
    try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else free++; }
  };
}

// one picture: its shape, or null when it cannot be had, is nearly one colour (a lazy-load stand-in) or too small
export async function lookAt(src, signal) {
  const res = await fetch(src, { referrerPolicy: 'no-referrer', signal: AbortSignal.any([signal, AbortSignal.timeout(PICTURE_WAIT)]) });
  if (!res.ok) return null;
  const bitmap = await createImageBitmap(await res.blob());
  const g = new OffscreenCanvas(32, 32).getContext('2d');
  g.drawImage(bitmap, 0, 0, 32, 32);
  const d = g.getImageData(0, 0, 32, 32).data, mean = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) mean[c] += d[i + c] / 1024;
  let near = 0;
  for (let i = 0; i < d.length; i += 4) if ([0, 1, 2].every((c) => Math.abs(d[i + c] - mean[c]) <= 12)) near++;
  return near >= 1024 * 0.93 || bitmap.width < PICTURE_MIN ? null : { ratio: bitmap.height / bitmap.width };
}

export function createRunner({ browser, checker, papers, createLayout, report = () => {}, look = lookAt, ready = Promise.resolve(), rereadUndrawn = false }) {
  let writing = Promise.resolve(), shown = { v: VERSION };
  const tell = (change) => {
    shown = { ...shown, ...change };
    const now = shown;
    writing = writing.then(() => browser.storage.local.set({ [KEY]: now })).catch((e) => console.warn('barefeed: not saved', e));
    return writing;
  };
  // a run that was still going when the background last ended (Firefox closed, add-on reloaded) did not finish
  const recovered = (async () => {
    const last = (await browser.storage.local.get(KEY))[KEY];
    if (last?.v !== VERSION) return;
    shown = last;
    if (last.state === 'running') await tell({ state: 'interrupted', doing: '' });
  })().catch((e) => console.warn('barefeed: newspaper state not read', e));

  let current = null;   // { stop: AbortController, done: Promise }

  async function make({ pages, windowId }, signal) {
    const t0 = Date.now();
    const alive = () => { if (signal.aborted) throw named('Stopped'); };
    const fail = (reason) => Object.assign(named('Refused'), { reason });
    let percent = 0;
    const step = (to, doing) => { percent = Math.max(percent, Math.min(SET_END, Math.floor(to))); return tell({ percent, ...(doing ? { doing } : {}) }); };

    if (!(await browser.permissions.contains({ origins: ALL_SITES }))) throw fail('The browser did not give the permission, so barefeed cannot open the pages.');
    const follows = (await browser.storage.local.get('follows')).follows;
    const list = (follows?.v === 1 && follows.pages) || [];
    if (!list.length) throw fail('You follow no page yet. Open a page, press Read, then +.');

    const slot = limit(AT_ONCE), oneWindow = limit(1), sites = new Map(), articles = new Map();
    // the window the Dashboard was in; once that is closed, any other that is not private
    async function home() {
      const there = windowId != null && await browser.windows.get(windowId).catch(() => null);
      if (there) return there.id;
      const other = (await browser.windows.getAll({ windowTypes: ['normal'] })).find((w) => !w.incognito);
      if (!other) throw named('NoWindow');
      return other.id;
    }
    function visit(url, way, options) {
      const job = () => slot(async () => { alive(); return checker.visit(url, way, { ...options, homeWindowId: await home(), signal }); });
      return way === 'window' ? oneWindow(job) : job();
    }

    // a followed page, read down to `want` posts: the way that worked when it was followed, else the other one.
    // rereadUndrawn (as in check.mjs): a hidden tab that was not drawn cannot load more, so a further reading that brought
    // nothing new there is taken once in a window. If the window brings more, the list is read in one for the rest of the run;
    // articles keep the page's own way.
    async function read(source, want) {
      await step(percent, source.had ? `Loading more from ${source.name}` : `Reading ${source.name}`);
      const options = source.had ? { want, cap: MORE_CAP } : { want };
      let r = await visit(source.url, source.listWay || source.way, options);
      if (r.reason) {
        const way = source.way === 'tab' ? 'window' : 'tab';
        const other = await visit(source.url, way, options);
        if (!other.reason) { r = other; source.way = way; }
      }
      if (rereadUndrawn && source.had && source.way === 'tab' && !source.listWay && !r.reason && !r.got.drawn && r.got.list.length <= source.had) {
        const own = await visit(source.url, 'window', options);
        if (!own.reason && own.got.list.length > source.had) { r = own; source.listWay = 'window'; }
      }
      // loading further down is not reported: the page was read before it
      if (!source.had) await report(list.find((f) => f.url === source.url), r.reason);
      return r.reason ? { reason: r.reason, posts: [] } : { reason: '', posts: r.got.list, cut: r.got.cut };
    }

    // an article: in full when the reader reads the page as one article, else null. One tab per site at a time, with a pause.
    function article(source, url) {
      if (articles.has(url)) return articles.get(url);
      const host = new URL(url).hostname;
      const found = (sites.get(host) || Promise.resolve()).then(async () => {
        alive();
        await step(percent, `Reading articles from ${source.name}`);
        const r = await visit(url, source.way, { sameSite: false, want: FLOOR.minPosts, cap: 1, good: isWhole, waitMs: ARTICLE_WAIT });
        return isWhole(r.got) ? r.got.list[0] : null;
      });
      sites.set(host, found.then(() => sleep(SITE_PAUSE), () => {}));
      articles.set(url, found);
      return found;
    }

    const looked = new Map();
    // the first of a story's pictures that can be shown; none when there is no usable one
    async function picture(story) {
      const { pics, ...rest } = story;
      for (const src of pics) {
        if (!looked.has(src)) looked.set(src, Promise.resolve().then(() => look(src, signal)).catch(() => null));
        const found = await looked.get(src);
        if (found) return { ...rest, pic: { src, ratio: found.ratio } };
      }
      return rest;
    }

    const chooser = createChooser({ follows: list, read, printed: (posts) => papers.printed(posts) });
    await chooser.start((done, of) => step((done / of) * (READ_END - 5)));
    alive();
    // which followed pages are pages of articles: the first two headlines of each are opened to see
    let probed = 0;
    await pool(chooser.sources, AT_ONCE, async (source) => {
      const posts = probesOf(source.sample, source.url);
      if (posts) {
        const pairs = [];
        for (const post of posts) pairs.push({ post, article: await article(source, webUrl(post.link)) });
        source.articles = isArticlePage(pairs);
      }
      await step(READ_END - 5 + (++probed / chooser.sources.length) * 5);
    });
    alive();

    const layout = await createLayout({ maxPages: pages, css: browser.runtime.getURL('paper/paper.css') });
    try {
      const posts = new Map();   // story id -> what it was made from and that post's copies, for the record of what was printed
      let next = 0, dry = false, late = false;

      async function story({ source, post, copies }, n) {
        const about = { source: source.name, pageHost: source.host };
        if (source.articles && opensAsArticle(post, source.url)) {
          const url = webUrl(post.link);
          if (articles.has(url) || layout.room() >= ROOM) {
            const full = await article(source, url);
            if (isFull(full, post)) {
              const made = await picture(toStory(post, { ...about, id: `a${n}`, article: full }));
              const fits = layout.fits(made);
              if (fits === 'yes') return { story: made, post, copies };
              if (fits === 'later') return null;   // not printed, so the next paper can have it
            }
          }
        }
        const made = await picture(toStory(post, { ...about, id: `s${n}` }));
        return isEmpty(made) ? null : { story: made, post, copies };
      }

      const progress = (doing) => step(READ_END + ((SET_END - READ_END) * (layout.pages.length + 0.9 * layout.filled)) / pages, doing);

      // the layout says whether the page is good enough with what it has; if not, it gets more, while there is more
      for (;;) {
        while (layout.pages.length < pages) {
          alive();
          if (layout.page({ final: dry })) {
            await progress('Setting the pages');
            await sleep(0);   // a page is set without a break: let a Stop in before the next
            continue;
          }
          if (dry) break;
          late = Date.now() - t0 > MINUTES * 60000;
          const batch = [];
          for (let x; !late && batch.length < BATCH && (x = await chooser.next());) batch.push({ x, n: next++ });
          alive();
          if (!batch.length) { dry = true; continue; }
          const made = await pool(batch, AT_ONCE, ({ x, n }) => story(x, n));
          for (const m of made.filter(Boolean)) { posts.set(m.story.id, m); layout.add(m.story); }
          await progress();
        }
        if (layout.finish()) break;
      }
      alive();

      const made = layout.result();
      const note = chooser.sources.filter((s) => s.failure).map((s) => ({ name: s.name, reason: s.failure }));
      if (late) note.push({ name: 'Time', reason: `barefeed stopped collecting after ${MINUTES} minutes.` });
      if (!made.pages.length) {
        const unread = chooser.sources.every((s) => s.failure && !s.had);
        throw fail(unread ? `No page you follow could be read. ${chooser.sources[0]?.failure || ''}`.trim() : 'barefeed found nothing on the pages you follow that an earlier paper has not printed.');
      }
      const paper = { ...made, note, ...(made.pages.length < pages ? { asked: pages } : {}) };
      await step(SET_END, 'Storing the paper');
      alive();
      try {
        await papers.save(paper, Object.keys(made.stories).flatMap((id) => [posts.get(id).post, ...posts.get(id).copies]));
      } catch (e) {
        console.warn('barefeed: the newspaper was not saved', e);
        throw fail('The newspaper was not saved: the browser could not store it.');
      }
    } finally {
      layout.close();
    }
  }

  return {
    // false when a run is already going
    async start({ pages, windowId }) {
      await Promise.all([recovered, ready]);
      if (current) return false;
      const stop = new AbortController();
      const run = (current = { stop });
      const size = Math.min(PAGES.most, Math.max(1, Math.floor(Number(pages)) || PAGES.from));
      const beat = setInterval(() => browser.runtime.getPlatformInfo(), BEAT);
      let vol = 0;
      // start() answers only once the run is told, so whoever asks next sees it even if nothing can be stored
      const begun = (async () => { vol = await papers.nextVol(); await tell({ state: 'running', vol, percent: 0, doing: 'Starting', reason: '' }); })();
      run.done = (async () => {
        try {
          await begun;
          await make({ pages: size, windowId }, stop.signal);
          await tell({ state: 'done', percent: 100, doing: '' });
        } catch (e) {
          if (stop.signal.aborted) await tell({ state: 'stopped', vol, doing: '' });
          else {
            if (e?.name !== 'Refused') console.warn('barefeed: the newspaper failed', e);
            await tell({ state: 'failed', vol, doing: '', reason: e?.reason || 'It did not finish.' });
          }
        } finally {
          clearInterval(beat);
          current = null;
        }
      })();
      await begun.catch(() => {});
      return true;
    },
    stop() { current?.stop.abort(); },
    state: async () => { await recovered; return shown; },
    idle: async () => { await recovered; await current?.done; await writing; },
  };
}
