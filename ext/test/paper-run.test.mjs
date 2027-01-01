// Making a newspaper (lib/paper/run.mjs, and its wiring in bg.js) against a fake browser, fake tabs and a fake layout, with the
// real store, on a made-up clock. All stories are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRunner } from '../lib/paper/run.mjs';
import { createPapers } from '../lib/paper/store.mjs';
import { onClock } from './helpers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timed = onClock(1_000_000, 120000);

const post = (site, n, o = {}) => ({ author: 'A Writer', text: `Invented story number ${n} of the ${site} page, long enough to be known by`, images: [], videos: [], link: `https://${site}.example/s/${n}`, link_kind: 'post', headlines: 0, blocks: null, ...o });
const whole = (site, n) => ({ article: true, author: 'A Reporter', link: `https://${site}.example/s/${n}`, link_kind: 'post', images: [], videos: [], blocks: [{ tag: 'h1', text: `Invented title ${n}` }, { tag: 'p', text: 'words '.repeat(400) }] });

// sites = { name: how many posts its page has, or a fail sentence }; `articles` names the sites whose headlines are articles.
// short = { name: sentence }: that page shows 25 posts and the layer says why it could load no more
// stuck = { name: posts }: a hidden tab of that page is not drawn and shows these and no more, whatever is asked for
function world({ sites = { a: 40, b: 40 }, articles = [], granted = true, store = {}, way = {}, delay = 3, slow = {}, breaks = [], stuck = {}, short = {} } = {}) {
  const log = { opened: 0, open: 0, most: 0, visits: [], made: [], layouts: [], closed: 0 };
  const follows = { v: 1, pages: Object.keys(sites).map((s) => ({ url: `https://${s}.example/`, name: s, way: 'tab' })) };
  const data = { follows, ...store };
  let quota = false;
  const browser = {
    storage: { local: {
      async get(k) { return k in data ? { [k]: structuredClone(data[k]) } : {}; },
      async set(o) { if (quota && Object.keys(o).some((k) => k.startsWith('paper:'))) throw new Error('quota'); if (o.making) log.made.push(structuredClone(o.making)); Object.assign(data, structuredClone(o)); },
      async remove(k) { for (const x of [].concat(k)) delete data[x]; },
    } },
    permissions: { contains: async () => granted },
    windows: { get: async (id) => ({ id }), getAll: async () => [{ id: 3 }] },
    runtime: { getURL: (p) => 'moz-extension://abc/' + p, getPlatformInfo: async () => { log.beats = (log.beats || 0) + 1; } },
  };
  const checker = {
    async visit(url, how, { signal, want = 4 } = {}) {
      const site = new URL(url).hostname.split('.')[0], n = url.match(/\/s\/(\d+)/)?.[1];
      log.visits.push({ site, how, want, article: !!n });
      log.open++; log.most = Math.max(log.most, log.open);
      try {
        for (let i = 0; i < (slow[`${site} ${how}`] ?? delay); i++) { await sleep(1); if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'Stopped' }); }
        if (n) return articles.includes(site) ? { reason: 'article', got: { single: true, list: [whole(site, n)] } } : { reason: '', got: { single: false, list: [] } };
        if (typeof sites[site] === 'string' || (way[site] && way[site] !== how)) return { reason: typeof sites[site] === 'string' ? sites[site] : 'No posts.', got: null };
        if (breaks.includes(site) && want > 25) return { reason: 'No further.', got: null };
        const undrawn = how === 'tab' && site in stuck;
        const list = Array.from({ length: undrawn ? stuck[site] : Math.min(want, short[site] ? 25 : sites[site]) }, (_, i) => post(site, i + 1, articles.includes(site) ? { headlines: 1, text: `Invented headline number ${i + 1} of ${site}\nShort.` } : {}));
        return { reason: '', got: { list, drawn: !undrawn, cut: want > 25 ? short[site] : '' } };
      } finally { log.open--; }
    },
  };
  // a page takes nine posts; an article takes the room of three
  const createLayout = async ({ maxPages }) => {
    const waiting = [], pages = [], stories = new Map();
    log.layouts.push(maxPages);
    const size = (s) => (s.kind === 'article' ? 3 : 1);
    return {
      pages,
      filled: 0,
      room: () => 1e9,
      fits: () => 'yes',
      add: (s) => { waiting.push(s); stories.set(s.id, s); },
      page({ final }) {
        const room = waiting.reduce((n, s) => n + size(s), 0);
        if (pages.length >= maxPages || !waiting.length || (!final && room < 9)) return null;
        const pieces = [];
        for (let room = 9; waiting.length && room >= size(waiting[0]);) { const s = waiting.shift(); room -= size(s); pieces.push({ id: s.id }); }
        pages.push({ pieces });
        return pages.at(-1);
      },
      finish: () => true,
      result: () => { const printed = pages.flatMap((p) => p.pieces.map((x) => stories.get(x.id))); return { sheet: {}, pages: [...pages], stories: Object.fromEntries(printed.map((s) => [s.id, s])), posts: printed.filter((s) => s.kind === 'post').length, articles: printed.filter((s) => s.kind === 'article').length }; },
      close: () => { log.closed++; },
    };
  };
  // every write to storage fails, until it is given room again
  const room = browser.storage.local.set;
  const fail = (on) => { browser.storage.local.set = on ? async () => { throw new Error('QuotaExceededError'); } : room; };
  const papers = createPapers(browser.storage.local);
  const runner = (options) => createRunner({ browser, checker, papers, createLayout, look: async () => ({ ratio: 0.5 }), ...options });
  return { browser, data, log, papers, runner, parts: { checker, papers, createLayout, look: async () => ({ ratio: 0.5 }) }, full: () => { quota = true; }, fail };
}
const make = async (w, pages = 2, runner = w.runner()) => { await runner.start({ pages, windowId: 1 }); await runner.idle(); return w.data.making; };
const paperOf = (w, vol) => w.data[`paper:${vol}`].paper;
const links = (w, vol) => Object.values(paperOf(w, vol).stories).map((s) => s.url);
const rising = (made) => made.every((m, i) => !i || m.percent >= made[i - 1].percent || m.state !== 'running');

timed('a paper: stored whole, progress only rises and is 100 only once stored, the layout closed', async () => {
  const w = world();
  const got = await make(w);
  assert.deepEqual([got.state, got.percent, got.vol], ['done', 100, 1]);
  assert.ok(rising(w.log.made), JSON.stringify(w.log.made.map((m) => m.percent)));
  assert.deepEqual(w.log.made.filter((m) => m.percent === 100).map((m) => m.state), ['done']);
  assert.ok(w.log.made.filter((m) => m.state === 'running').every((m) => m.percent <= 97));
  const paper = paperOf(w, 1);
  assert.deepEqual([paper.pages.length, paper.posts, paper.articles, paper.note, paper.asked], [2, 18, 0, [], undefined]);
  assert.deepEqual(links(w, 1).slice(0, 4), ['https://a.example/s/1', 'https://b.example/s/1', 'https://a.example/s/2', 'https://b.example/s/2']);
  assert.deepEqual([w.log.open, w.log.closed], [0, 1]);
  assert.ok(w.log.most <= 3);
});

timed('the next paper repeats nothing, and loads further down to fill itself', async () => {
  const w = world();
  await make(w);
  const second = await make(w);
  assert.equal(second.vol, 2);
  assert.equal(paperOf(w, 2).posts, 18);
  assert.deepEqual(links(w, 2).filter((l) => links(w, 1).includes(l)), []);
});

timed('when the followed pages have no more, the paper is shorter and says so; with nothing new at all, none is made', async () => {
  const w = world({ sites: { a: 12 } });
  await make(w, 6);
  assert.deepEqual([paperOf(w, 1).pages.length, paperOf(w, 1).asked, paperOf(w, 1).posts], [2, 6, 12]);
  const again = await make(w, 6);
  assert.deepEqual([again.state, again.reason], ['failed', 'barefeed found nothing on the pages you follow that an earlier paper has not printed.']);
  assert.equal(await w.papers.nextVol(), 2);
});

timed('a followed page that fails is tried the other way, then named in the paper', async () => {
  const w = world({ sites: { a: 40, b: 'The page showed no posts.', c: 40 }, way: { c: 'window' } });
  await make(w);
  assert.deepEqual(paperOf(w, 1).note, [{ name: 'b', reason: 'The page showed no posts.' }]);
  assert.deepEqual(w.log.visits.filter((v) => v.site === 'b').map((v) => v.how), ['tab', 'window']);
  assert.ok(links(w, 1).some((l) => l.includes('c.example')));
});

timed('a page of articles: each story is opened and printed in full', async () => {
  const w = world({ sites: { news: 20 }, articles: ['news'] });
  await make(w, 1);
  const paper = paperOf(w, 1);
  assert.deepEqual([paper.posts, paper.articles], [0, 3]);
  assert.equal(Object.values(paper.stories)[0].title, 'Invented title 1');
  assert.ok(w.log.visits.some((v) => v.article));
});

timed('stop: every tab closed, nothing stored', async () => {
  const w = world({ delay: 40 }), runner = w.runner();
  await runner.start({ pages: 6, windowId: 1 });
  await sleep(20);
  assert.ok(w.log.open > 0);
  runner.stop();
  await runner.idle();
  assert.deepEqual([w.data.making.state, w.log.open], ['stopped', 0]);
  assert.ok(!Object.keys(w.data).some((k) => k.startsWith('paper') && k !== 'paper-pages'), Object.keys(w.data).join());
});

timed('one at a time: a second Generate while one is made does nothing', async () => {
  const w = world(), runner = w.runner();
  assert.equal(await runner.start({ pages: 1, windowId: 1 }), true);
  assert.equal(await runner.start({ pages: 1, windowId: 1 }), false);
  await runner.idle();
  assert.equal(await w.papers.nextVol(), 2);
});

timed('a run cut short (add-on reloaded, Firefox closed) is marked so at the next start', async () => {
  const w = world({ store: { making: { v: 1, state: 'running', vol: 4, percent: 40, doing: 'Reading a' } } });
  const runner = w.runner();
  await runner.idle();
  assert.deepEqual([w.data.making.state, w.data.making.vol, w.data.making.doing], ['interrupted', 4, '']);
});

timed('the plain reasons: no permission, nothing followed, no page readable, not stored', async () => {
  const refused = await make(world({ granted: false }));
  assert.deepEqual([refused.state, refused.reason], ['failed', 'The browser did not give the permission, so barefeed cannot open the pages.']);
  assert.match((await make(world({ sites: {} }))).reason, /^You follow no page yet/);
  assert.equal((await make(world({ sites: { a: 'The page showed no posts.' } }))).reason, 'No page you follow could be read. The page showed no posts.');
  const w = world();
  w.full();
  assert.deepEqual([(await make(w)).state, w.data.making.reason], ['failed', 'The newspaper was not saved: the browser could not store it.']);
});

const listReads = (w) => w.log.visits.filter((v) => !v.article).map((v) => `${v.site} ${v.how} ${v.want}`);

timed('rereadUndrawn: a list that brings nothing new in a tab that was not drawn is read in a window from then on', async () => {
  const run = async (options) => {
    const w = world({ sites: { a: 200 }, stuck: { a: 30 } });
    await make(w, 12, w.runner(options));
    return [listReads(w), paperOf(w, 1).pages.length];
  };
  assert.deepEqual(await run({ rereadUndrawn: true }), [['a tab 25', 'a tab 50', 'a window 50', 'a window 100', 'a window 200'], 12]);
  assert.deepEqual(await run(), [['a tab 25', 'a tab 50'], 4], 'without it (Firefox) no window is opened');
});

timed('rereadUndrawn: the articles of a list read in a window keep the page\'s own way', async () => {
  const w = world({ sites: { a: 200 }, stuck: { a: 30 }, articles: ['a'] });
  await make(w, 12, w.runner({ rereadUndrawn: true }));
  assert.ok(listReads(w).includes('a window 50'), String(listReads(w)));
  assert.ok(links(w, 1).includes('https://a.example/s/31'), 'a story only the window brought');
  assert.deepEqual([...new Set(w.log.visits.filter((v) => v.article).map((v) => v.how))], ['tab']);
});

timed('rereadUndrawn: when the window brings no more either, the page is done after that one window', async () => {
  const w = world({ sites: { a: 30, b: 200 }, stuck: { a: 30 } });
  await make(w, 12, w.runner({ rereadUndrawn: true }));
  assert.deepEqual(listReads(w).filter((r) => r.startsWith('a ')), ['a tab 25', 'a tab 50', 'a window 50']);
});

timed('the size asked for is kept between 1 and 50 pages; a long run keeps the background awake', async () => {
  for (const [asked, got] of [[0, 6], [999, 50], [3, 3], [null, 6], ['', 6]]) {
    const w = world({ sites: { a: 5 } });
    await make(w, asked);
    assert.deepEqual(w.log.layouts, [got], String(asked));
  }
  const w = world({ delay: 25000 });
  await make(w, 1);
  assert.ok(w.log.beats >= 2, String(w.log.beats));
});

timed('storage failing from the first write: the run still says where it is and why it ended; nothing stored is lost; a later try works', async () => {
  const w = world(), runner = w.runner();
  await make(w, 2, runner);
  const before = structuredClone(w.data);
  w.fail(true);
  assert.equal(await runner.start({ pages: 2, windowId: 1 }), true);
  assert.deepEqual([(await runner.state()).state, (await runner.state()).vol], ['running', 2]);
  await runner.idle();
  assert.deepEqual([(await runner.state()).state, (await runner.state()).reason], ['failed', 'The newspaper was not saved: the browser could not store it.']);
  assert.deepEqual(w.data, before);
  w.fail(false);
  await make(w, 2, runner);
  assert.deepEqual([w.data.making.state, w.data.making.vol, (await runner.state()).state], ['done', 2, 'done']);
});

timed('a background started again with storage still full says the run was cut short', async () => {
  const w = world({ store: { making: { v: 1, state: 'running', vol: 3, percent: 40, doing: 'Reading' } } });
  w.fail(true);
  assert.equal((await w.runner().state()).state, 'interrupted');
});

// ---- bg.js: who may ask, and the link that opens in barefeed's article view ----
const BG = fs.readFileSync(new URL('../bg.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '');
function background() {
  const log = { started: [], stopped: 0, tabs: [], injected: [], muted: 0 };
  let message;
  const browser = {
    pageAction: { onClicked: { addListener() {} } },
    commands: { onCommand: { addListener() {} } },
    scripting: { executeScript: async (o) => { if (o.files) log.injected.push([o.target.tabId, ...o.files]); return [{}]; } },
    runtime: { onStartup: { addListener() {} }, onConnect: { addListener() {} }, onMessage: { addListener: (f) => { message = f; } }, getURL: (p) => 'moz-extension://abc/' + p },
    tabs: { create: async (o) => { log.tabs.push(o); return { id: 30, status: 'loading', url: 'about:blank' }; }, get: async () => ({ id: 30, status: 'complete', url: log.tabs[0].url }), update: async () => { log.muted++; } },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
  };
  const runner = () => ({ start: async (o) => { log.started.push(o); return true; }, stop: () => { log.stopped++; } });
  new Function('browser', 'createChecker', 'createPapers', 'createRunner', 'createLayout', BG)(browser, () => ({ sweep: async () => {} }), createPapers, runner, null);
  return { log, send: async (m, sender) => message(m, sender) };
}
const own = (extra) => ({ url: 'moz-extension://abc/dashboard/dashboard.html', tab: { id: 8, windowId: 2, index: 1, ...extra } });

test('bg: Generate and Stop are for our own pages, never from a private window', async () => {
  const bg = background();
  assert.equal(await bg.send({ type: 'bf-paper-start', pages: 6 }, own()), true);
  assert.equal(await bg.send({ type: 'bf-paper-start', pages: 6 }, own({ incognito: true })), false);
  await bg.send({ type: 'bf-paper-start', pages: 6 }, { url: 'https://a.example/', tab: { id: 1 } });
  await bg.send({ type: 'bf-paper-stop' }, { url: 'https://a.example/', tab: { id: 1 } });
  await bg.send({ type: 'bf-paper-stop' }, own());
  assert.deepEqual([bg.log.started, bg.log.stopped], [[{ pages: 6, windowId: 2 }], 1]);
});

timed('bg: a link of the paper opens a tab of the user’s on it and reads it, without a click; not muted', async () => {
  const bg = background();
  await bg.send({ type: 'bf-read-link', url: 'https://u:p@far.example/story' }, own());
  await sleep(600);
  assert.deepEqual(bg.log.tabs, [{ url: 'https://far.example/story', windowId: 2, index: 2, openerTabId: 8 }]);
  assert.deepEqual([bg.log.injected, bg.log.muted], [[[30, 'dist/barefeed.js']], 0]);
  await bg.send({ type: 'bf-read-link', url: 'javascript:alert(1)' }, own());
  await bg.send({ type: 'bf-read-link', url: 'https://far.example/' }, { url: 'https://a.example/', tab: { id: 1 } });
  await sleep(600);
  assert.equal(bg.log.tabs.length, 1);
});

// ---- the note on a followed page: the real runner inside bg.js, on the world's storage ----
function wired(w) {
  let message, runner;
  const browser = {
    ...w.browser,
    pageAction: { onClicked: { addListener() {} } },
    commands: { onCommand: { addListener() {} } },
    runtime: { ...w.browser.runtime, onStartup: { addListener() {} }, onConnect: { addListener() {} }, onMessage: { addListener: (f) => { message = f; } } },
  };
  new Function('browser', 'createChecker', 'createPapers', 'createRunner', 'createLayout', BG)(browser, () => ({ sweep: async () => {} }), () => w.parts.papers,
    (o) => (runner = createRunner({ ...o, ...w.parts })), null);
  const send = async (m) => message(m, own());
  return { send, start: (pages = 2) => send({ type: 'bf-paper-start', pages }), idle: () => runner.idle(), stop: () => send({ type: 'bf-paper-stop' }) };
}
const entry = (w, name) => w.data.follows.pages.find((p) => p.name === name);
const noted = (w) => w.data.follows.pages.filter((p) => 'unread' in p).map((p) => p.name);

timed('bg: a Delete that cannot be stored answers false and leaves the paper; later it works', async () => {
  const w = world(), bg = wired(w);
  await bg.start();
  await bg.idle();
  w.fail(true);
  assert.equal(await bg.send({ type: 'bf-paper-delete', vol: 1 }), false);
  assert.equal(w.data.papers.kept.length, 1);
  w.fail(false);
  assert.equal(await bg.send({ type: 'bf-paper-delete', vol: 1 }), true);
  assert.equal(w.data.papers.kept.length, 0);
});

timed('note: a page that could not be read gets the reason and date; a later run that reads it takes them away', async () => {
  const sites = { a: 40, b: 'The page showed no posts.' }, w = world({ sites }), bg = wired(w);
  await bg.start();
  await bg.idle();
  assert.deepEqual(noted(w), ['b']);
  assert.equal(entry(w, 'b').unread.reason, 'The page showed no posts.');
  assert.ok(Date.parse(entry(w, 'b').unread.date) >= 1_000_000);
  assert.deepEqual(entry(w, 'a'), { url: 'https://a.example/', name: 'a', way: 'tab' });
  sites.b = 40;
  await bg.start();
  await bg.idle();
  assert.deepEqual([noted(w), Object.keys(entry(w, 'b'))], [[], ['url', 'name', 'way']]);
});

timed('note: recorded also when no page could be read and no paper is made', async () => {
  const w = world({ sites: { a: 'Reason A.', b: 'Reason B.' } }), bg = wired(w);
  await bg.start();
  await bg.idle();
  assert.deepEqual([w.data.making.state, noted(w), entry(w, 'b').unread.reason], ['failed', ['a', 'b'], 'Reason B.']);
});

timed('note: nothing new, or a failure further down, is not a failure', async () => {
  const w = world({ sites: { a: 12 } }), bg = wired(w);
  await bg.start(6);
  await bg.idle();
  await bg.start(6);
  await bg.idle();
  assert.deepEqual([w.data.making.state, noted(w)], ['failed', []]);
  const far = world({ sites: { a: 40 }, breaks: ['a'] }), b2 = wired(far);
  await b2.start(8);
  await b2.idle();
  assert.match(far.data['paper:1'].paper.note[0].reason, /further down/);
  assert.deepEqual(noted(far), []);
});

timed('note: a page whose loading was cut short is named in the paper; an empty paper does not call it unreadable', async () => {
  const w = world({ sites: { a: 40 }, short: { a: 'The next page could not be loaded.' } });
  await make(w, 6);
  assert.deepEqual(w.data['paper:1'].paper.note, [{ name: 'a', reason: 'It could not be read further down. The next page could not be loaded.' }]);
  await make(w, 6);
  assert.doesNotMatch(w.data.making.reason, /could be read/);
});

timed('note: a page unfollowed during the run stays gone; one followed again is not marked by the old reading', async () => {
  const w = world({ sites: { a: 'Reason A.', b: 'Reason B.', c: 40 }, delay: 40 }), bg = wired(w);
  await bg.start();
  await sleep(10);
  await bg.send({ type: 'bf-unfollow', url: 'https://a.example/' });
  w.data.follows.pages = w.data.follows.pages.map((p) => (p.name === 'b' ? { ...p, added: 'later' } : p));
  await bg.idle();
  assert.deepEqual([w.data.follows.pages.map((p) => p.name), noted(w)], [['b', 'c'], []]);
});

timed('note: Stop records the readings that ended; one cut off is left as it was', async () => {
  // a fails fast; b's first way fails and its second is cut off; c is cut off and had a note
  const old = { date: '2026-12-01T10:00:00.000Z', reason: 'An earlier reason.' };
  const w = world({ sites: { a: 'Reason A.', b: 'Reason B.', c: 40 }, slow: { 'b window': 500, 'c tab': 500 } }), bg = wired(w);
  w.data.follows.pages[2].unread = old;
  await bg.start();
  await sleep(100);
  await bg.stop();
  await bg.idle();
  assert.deepEqual([w.data.making.state, noted(w), entry(w, 'c').unread], ['stopped', ['a', 'c'], old]);
});

timed('a post put in two places is printed once, and the copy left out is not in the next paper either', async () => {
  const w = world({ sites: { a: 40 } }), head = 'My invented tide clock is finished';
  // the same headline over the same link to another site, written in each
  const two = [1, 2].map((n) => post('a', n, { headlines: 1, text: `${head}\nPosted in place number ${n}.`, blocks: [{ tag: 'p', runs: [head] }, { tag: 'p', runs: [`Posted in place number ${n}.`] }, { tag: 'p', runs: [{ k: 'a', href: 'https://far.example/clock', c: ['the plans'] }] }] }));
  w.parts.checker.visit = async () => ({ reason: '', got: { list: two, drawn: true } });
  await make(w);
  assert.deepEqual(links(w, 1), ['https://a.example/s/1']);
  assert.deepEqual(await w.papers.printed(two), [true, true]);
});
