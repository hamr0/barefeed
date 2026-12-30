// Following pages: the check's ladder (lib/follow/check.mjs), the list and permissions (bg.js) against a fake browser, and
// the Follow page and the Dashboard's list drawn in headless Chromium with a stubbed one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChecker, lostPictures, verdict } from '../lib/follow/check.mjs';
import { runExtPage, skipChromium } from './page.mjs';
import { createPapers } from '../lib/paper/store.mjs';
import { monthOf, oldestMonth } from '../lib/months.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(EXT, ...p), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAST = { load: 60, step: 40, read: 200, retry: 5, wait: { tab: 30, window: 60 }, blind: 20, poll: 2 };
const good = { posts: 12, pictures: 0.5, single: false, ok: true, why: '' };
const none = { posts: 0, pictures: 0, single: false, ok: false, why: 'no posts found' };

// The check and bg.js tests run on a made-up clock: it moves 1 ms only when all work due has run. So a busy machine cannot use
// up a wait of a few ms before the next reading, and every time in them (FAST, sleep, Date.now) is the same on any machine.
const timed = (name, run) => test(name, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let done = false;
  const result = run().finally(() => { done = true; });
  result.catch(() => {});
  while (!done) {
    await new Promise(setImmediate);
    if (Date.now() >= 60000) throw new Error('the test did not end within a minute on its clock');
    t.mock.timers.tick(1);
  }
  await result;
});

// A browser with tabs and windows. `page(way, attempt)` says what one reading in a tab of that way gives: a reading, 'gone'
// (the page loaded anew under the reader), 'hang' (the script never returns).
function fakeBrowser({ page = () => good, address = (url) => url, tabs = [], focused = true, store = {}, origins = [], noPageAction = false } = {}) {
  const log = { opened: [], closed: [], windows: [], focus: [], muted: [] };
  const live = new Map(tabs.map((t) => [t.id, t]));
  let next = 100, listener, connect;
  const open = (url, way, windowId) => { const t = { id: ++next, url: address(url), status: 'complete', way, windowId, attempts: 0 }; live.set(t.id, t); log.opened.push(way); return t; };
  const granted = new Set(origins);
  const browser = {
    log, live, store, granted,
    tabs: {
      create: async (o) => { if (o.active === false) return open(o.url, 'tab', o.windowId); log.made = [...(log.made || []), o]; return { id: 1 }; },
      update: async (id, o) => { if (o.muted) { live.get(id).mutedInfo = { muted: true, extensionId: 'me@barefeed' }; log.muted.push(id); } },
      get: async (id) => { const t = live.get(id); if (!t) throw new Error('no tab'); return { ...t }; },
      query: async ({ muted }) => [...live.values()].filter((t) => !!t.mutedInfo?.muted === muted),
      remove: async (id) => { live.delete(id); log.closed.push(id); },
    },
    windows: {
      get: async () => ({ width: 1200, height: 800, focused }),
      create: async (o) => { log.windows.push(o); return { id: 9, tabs: [open(o.url, 'window', 9)] }; },
      update: async (id, o) => { log.focus.push([id, o]); },
    },
    scripting: {
      async executeScript({ target, func, args }) {
        const t = live.get(target.tabId);
        if (!t) throw new Error('no tab');
        if (func?.name === 'startReading') { log.wants = [...(log.wants || []), args[0]]; t.got = page(t.way, ++t.attempts, t.url); if (t.got === 'hang') await new Promise(() => {}); }
        if (func?.name === 'collect') return [{ result: t.got === 'gone' ? null : { done: true, got: t.got } }];
        return [{}];
      },
    },
    permissions: {
      getAll: async () => ({ origins: [...granted] }),
      contains: async ({ origins }) => origins.every((o) => granted.has(o) || granted.has(o.replace(/\/\/[^/]+\//, '//*/'))),
      remove: async ({ origins }) => { origins.forEach((o) => granted.delete(o)); },
    },
    storage: { local: {
      async get(k) { await sleep(2); return k in store ? { [k]: structuredClone(store[k]) } : {}; },
      async set(o) { await sleep(2); Object.assign(store, structuredClone(o)); },
      async remove(k) { delete store[k]; },
    } },
    runtime: {
      id: 'me@barefeed', getURL: (p) => 'moz-extension://abc/' + p, openOptionsPage: async () => { log.options = (log.options || 0) + 1; },
      onStartup: { addListener() {} }, onMessage: { addListener: (f) => { listener = f; } }, onConnect: { addListener: (f) => { connect = f; } },
    },
    pageAction: noPageAction ? undefined : { onClicked: { addListener() {} } },
    commands: { onCommand: { addListener() {} } },
    send: (msg, sender) => Promise.resolve(listener(msg, sender)),
    // our own "Follow?" tab connecting: say(msg) from it, heard = what it was told, leave() = the tab is closed
    port({ sender = { url: 'moz-extension://abc/following/follow.html', tab: { id: 5, windowId: 1 } }, name = 'bf-check' } = {}) {
      const heard = [], on = { message: [], gone: [] };
      let dropped = false;
      const port = { name, sender, disconnect: () => { dropped = true; }, postMessage: (m) => heard.push(m), onMessage: { addListener: (f) => on.message.push(f) }, onDisconnect: { addListener: (f) => on.gone.push(f) } };
      connect(port);
      const until = async (type) => { for (let i = 0; i < 400; i++) { const m = heard.find((x) => x.type === type); if (m) return m; await sleep(5); } throw new Error(`no ${type}: ${JSON.stringify(heard)}`); };
      return { heard, until, dropped: () => dropped, say: (m) => on.message.forEach((f) => f(m)), leave: () => on.gone.forEach((f) => f()) };
    },
  };
  return browser;
}
const checked = async (o = {}, opts = {}) => { const b = fakeBrowser(o); const r = await createChecker(b, FAST).check('https://a.example/x', { homeWindowId: 1, ...opts }); return { r, b }; };
const WHY = { nothing: /showed no posts\. The site may be blocking/, open: /could not be opened, or took too long/, elsewhere: /sends barefeed on to another site/, article: /read as one article/, thread: /^This page is a single post, not a list of posts\.$/ };

timed('check: a good hidden tab is enough; muted and closed, no window', async () => {
  const { r, b } = await checked();
  assert.deepEqual(r, { ok: true, way: 'tab' });
  assert.deepEqual([b.log.opened, b.log.windows.length, b.log.closed.length, b.log.muted.length, b.live.size], [['tab'], 0, 1, 1, 0]);
});

timed('check: each failing hidden reading is tried in a window the size of the front one, focus given back', async () => {
  for (const bad of [none, { ...good, ok: false, why: 'posts missing links' }, { ...good, posts: 3 }, { ...good, single: true }]) {
    let told = 0;
    const { r, b } = await checked({ page: (way) => (way === 'tab' ? bad : good) }, { onWindow: () => told++ });
    assert.deepEqual(r, { ok: true, way: 'window' }, JSON.stringify(bad));
    assert.deepEqual([b.log.windows[0].width, b.log.windows[0].height, b.log.focus, told, b.live.size], [1200, 800, [[1, { focused: true }]], 1, 0]);
  }
  const { b } = await checked({ page: (way) => (way === 'tab' ? none : good), focused: false });
  assert.deepEqual(b.log.focus, [], 'the front window had no focus: none is taken');
});

timed('check: lost pictures move on to the window; fewer pictures there are accepted', async () => {
  assert.equal(lostPictures(0.92, 0.38), true);
  assert.equal(lostPictures(0.92, 0.5), false);
  assert.equal(lostPictures(0.3, 0.14), true);
  assert.equal(lostPictures(0.29, 0), false, 'few pictures in front: nothing to lose');
  const x = (way) => ({ ...good, pictures: way === 'tab' ? 0.38 : 0.85 });
  assert.equal((await checked({ page: x }, { pictures: 0.92 })).r.way, 'window');
  assert.equal((await checked({ page: x })).r.way, 'tab', 'nothing known from the front');
  assert.deepEqual((await checked({ page: () => ({ ...good, pictures: 0 }) }, { pictures: 0.92 })).r, { ok: true, way: 'window' });
});

timed('check: no posts is read again until the page shows them, also after it loaded anew', async () => {
  const late = await checked({ page: (way, n) => (n === 1 ? none : n === 2 ? 'gone' : good) });
  assert.deepEqual([late.r, late.b.log.opened], [{ ok: true, way: 'tab' }, ['tab']], 'the same tab is kept');
  let windowReads = 0;
  const never = await checked({ page: (way, n) => { if (way === 'window') windowReads = n; return none; } });
  assert.match(never.r.reason, WHY.nothing);
  assert.ok(windowReads > 1, `read ${windowReads} times`);
  assert.equal(never.b.live.size, 0);
});

timed('check: a reading that is not good enough is taken again: bad then good, an article then the list, a failed read between', async () => {
  const sidebar = { ...good, posts: 10, ok: false, why: 'posts missing links' };
  for (const first of [sidebar, { ...good, single: true }, { ...good, posts: 2 }]) {
    let reads = 0;
    const { r, b } = await checked({ page: (way, n) => { reads = n; return n === 1 ? first : good; } });
    assert.deepEqual([r, b.log.opened, reads, b.live.size], [{ ok: true, way: 'tab' }, ['tab'], 2, 0], JSON.stringify(first));
  }
  const gone = await checked({ page: (way, n) => (n === 1 ? sidebar : 'gone') });
  assert.match(gone.r.reason, /not good enough: posts missing links\./, 'a read that gives nothing does not lose the last one');
  const reads = { tab: 0, window: 0 };
  const t0 = Date.now();
  const bad = await checked({ page: (way, n) => { reads[way] = n; return sidebar; } });
  assert.match(bad.r.reason, /not good enough: posts missing links\./);
  assert.ok(reads.tab > 1 && reads.window > 1, JSON.stringify(reads));
  assert.ok(Date.now() - t0 < 1000, 'ends with the waits');
  assert.equal(bad.b.live.size, 0);
  const thin = await checked({ page: (way, n) => { reads[way] = n; return { ...good, pictures: 0 }; } }, { pictures: 0.92 });
  assert.deepEqual([thin.r.way, reads.tab], ['window', 1], 'lost pictures: straight to the window, no second reading');
});

timed('check: plain reasons, and everything closed: stuck script, another site, article, quality, too few', async () => {
  const stuck = await checked({ page: () => 'hang' });
  assert.match(stuck.r.reason, WHY.open);
  assert.equal(stuck.b.live.size, 0);
  assert.match((await checked({ address: () => 'https://other.example/' })).r.reason, WHY.elsewhere);
  assert.match((await checked({ address: () => undefined })).r.reason, WHY.elsewhere, 'no permission there: no address');
  assert.match((await checked({ address: () => 'about:blank' })).r.reason, WHY.open);
  assert.match((await checked({ page: () => ({ ...good, single: true }) })).r.reason, WHY.article);
  assert.match((await checked({ page: () => ({ ...good, ok: false, why: 'posts merged together' }) })).r.reason, /not good enough: posts merged together\./);
  assert.match((await checked({ page: () => ({ ...good, posts: 2 }) })).r.reason, /Only 2 posts were found/);
});

timed('check: rereadUndrawn: a good tab that was not drawn and came up short is read in a window too', async () => {
  const run = async (tab, win, rereadUndrawn = true) => {
    let told = 0;
    const b = fakeBrowser({ page: (way) => (way === 'tab' ? { ...good, ...tab } : { ...good, ...win }) });
    const r = await createChecker(b, FAST, { rereadUndrawn }).check('https://a.example/', { homeWindowId: 1, onWindow: () => told++ });
    assert.deepEqual([r.ok, b.live.size, told], [true, 0, b.log.windows.length]);
    return [r.way, b.log.windows.length, b.log.wants[0], b.log.wants.at(-1)];
  };
  const short = { posts: 8, drawn: false };
  assert.deepEqual(await run({ posts: 25, drawn: false }, {}), ['tab', 0, 25, 25], 'the tab gave enough');
  assert.deepEqual(await run({ posts: 8, drawn: true }, {}), ['tab', 0, 25, 25], 'drawn: the page has no more');
  assert.deepEqual(await run(short, { posts: 40, drawn: true }), ['window', 1, 25, 25]);
  assert.deepEqual(await run({ posts: 20, drawn: false }, { posts: 25, drawn: true }), ['tab', 1, 25, 25], '80% of the window is enough');
  assert.deepEqual(await run({ posts: 19, drawn: false }, { posts: 25, drawn: true }), ['window', 1, 25, 25]);
  assert.deepEqual(await run(short, { posts: 40, ok: false, why: 'posts missing links' }), ['tab', 1, 25, 25], 'the window reading fails: the tab stands');
  assert.deepEqual(await run(short, { posts: 40 }, false), ['tab', 0, 4, 4], 'without the option: as before');
});

test('verdict: a single post is refused with that reason, read or not; a followed page that is one fails the same way', () => {
  for (const got of [{ ...good, posts: 1, single: true, thread: true }, { ...good, posts: 0, single: true, thread: true, ok: false, why: 'no posts found' }]) assert.match(verdict(got), WHY.thread);
});

timed('check: stopped midway closes what it opened and says so', async () => {
  const b = fakeBrowser({ page: () => 'hang' }), stop = new AbortController();
  const run = createChecker(b, { ...FAST, step: 5000 }).check('https://a.example/', { homeWindowId: 1, signal: stop.signal });
  await sleep(20);
  assert.equal(b.live.size, 1);
  stop.abort();
  await assert.rejects(run, { name: 'Stopped' });
  assert.deepEqual([b.live.size, b.log.opened], [0, ['tab']]);
});

timed('check: a leftover sweep closes only tabs this add-on muted', async () => {
  const b = fakeBrowser({ tabs: [
    { id: 1, mutedInfo: { muted: false } },
    { id: 2, mutedInfo: { muted: true, reason: 'user' } },
    { id: 3, mutedInfo: { muted: true, extensionId: 'other@addon' } },
    { id: 4, mutedInfo: { muted: true, extensionId: 'me@barefeed' } },
  ] });
  await createChecker(b, FAST).sweep();
  assert.deepEqual([b.log.closed, [...b.live.keys()]], [[4], [1, 2, 3]]);
});

// ---- bg.js ----
const ALL = ['http://*/*', 'https://*/*'];
const BG = read('bg.js').replace(/^import .*$/gm, '');
function background(o) {
  const b = fakeBrowser(o), warned = [];
  new Function('browser', 'console', 'createChecker', 'createPapers', 'monthOf', 'oldestMonth', 'createRunner', 'createLayout', BG)(b, { warn: (...a) => warned.push(a) }, (x, t, o) => createChecker(x, FAST, o), createPapers, monthOf, oldestMonth, () => ({}), null);
  return { ...b, warned };
}
// Chrome: no address bar button
const inChrome = (o) => background({ ...o, noPageAction: true });
const web = (url, extra) => ({ url, tab: { id: 3, windowId: 1, index: 2, url, ...extra } });
const own = { url: 'moz-extension://abc/dashboard/dashboard.html', tab: { id: 8, url: 'moz-extension://abc/dashboard/dashboard.html' } };
async function follow(b, url, name = 'A site') {
  const p = b.port();
  p.say({ type: 'check', url, name });
  return p.until('done');
}
const pages = (b) => (b.store.follows ? b.store.follows.pages : []);

timed('follows: a good check adds the page without its #fragment, with the way that worked; the same address once', async () => {
  const b = background();
  const done = await follow(b, 'https://a.example/news?tab=new#top', `  A\n site\u202e ${'x'.repeat(90)}`);
  assert.equal(done.ok, true);
  assert.equal(done.count, 1);
  assert.deepEqual(Object.keys(pages(b)[0]), ['url', 'name', 'added', 'way']);
  assert.deepEqual([b.store.follows.v, pages(b)[0].url, pages(b)[0].way, pages(b)[0].name.length, done.name], [1, 'https://a.example/news?tab=new', 'tab', 60, pages(b)[0].name]);
  assert.ok(pages(b)[0].name.startsWith('A site x'));
  const added = pages(b)[0].added;
  await follow(b, 'https://a.example/news?tab=new', 'A site');
  assert.deepEqual([pages(b).length, pages(b)[0].added], [1, added]);
});

timed("follows: the window for a short, undrawn tab is Chrome's alone: with an address bar button the tab is kept", async () => {
  const page = (way) => ({ ...good, posts: way === 'tab' ? 8 : 40, drawn: way !== 'tab' });
  for (const [make, way, opened] of [[background, 'tab', ['tab']], [inChrome, 'window', ['tab', 'window']]]) {
    const b = make({ page });
    await follow(b, 'https://a.example/x');
    assert.deepEqual([pages(b)[0].way, b.log.opened], [way, opened]);
  }
});

timed('follows: two added at once both land; a page not read is not added', async () => {
  const b = background({ page: (way, n, url) => (url.includes('bad') ? none : good) });
  await Promise.all([follow(b, 'https://a.example/1'), follow(b, 'https://a.example/2')]);
  assert.equal(pages(b).length, 2);
  const no = await follow(b, 'https://a.example/bad');
  assert.deepEqual([no.ok, pages(b).length], [false, 2]);
  assert.match(no.reason, WHY.nothing);
});

timed('follows: the Follow tab closing midway stops, closes and adds nothing; leftover tabs are closed at a start', async () => {
  const b = background({ page: () => 'hang' });
  const p = b.port();
  p.say({ type: 'check', url: 'https://a.example/', name: 'A' });
  await sleep(20);
  assert.equal(b.live.size, 1);
  p.leave();
  await sleep(60);
  assert.deepEqual([b.live.size, pages(b)], [0, []]);
  const again = background({ tabs: [{ id: 4, mutedInfo: { muted: true, extensionId: 'me@barefeed' } }] });
  await sleep(40);
  assert.deepEqual(again.log.closed, [4]);
});

timed('follows: a permission, for all sites or for one given by hand, is never taken away', async () => {
  const HELD = ['https://a.example/*', 'https://c.example/*', 'https://other.example/*', ...ALL];
  const b = background({ origins: HELD, page: (way, n, url) => (url.includes('bad') ? none : url.includes('hang') ? 'hang' : good) });
  const run = async (url) => { const p = b.port(); p.say({ type: 'check', url, name: 'A' }); return p; };
  assert.equal((await (await run('https://a.example/bad')).until('done')).ok, false);
  const closed = await run('https://b.example/hang');
  await sleep(20);
  closed.leave();
  await sleep(60);
  assert.deepEqual([b.live.size, pages(b)], [0, []]);
  assert.equal((await (await run('https://c.example/x')).until('done')).ok, true);
  await b.send({ type: 'bf-unfollow', url: 'https://c.example/x' }, own);
  assert.deepEqual(pages(b), []);
  const again = background({ origins: HELD, store: b.store });
  await sleep(40);
  assert.deepEqual([[...b.granted], [...again.granted]], [HELD, HELD]);
});

timed('follows: a web page or content script can neither add, remove nor list; it may only ask about its own tab', async () => {
  const b = background();
  await follow(b, 'https://a.example/x');
  assert.equal(await b.send({ type: 'bf-unfollow', url: 'https://a.example/x' }, web('https://a.example/x')), undefined);
  assert.equal(pages(b).length, 1);
  for (const sender of [web('https://evil.example/'), { url: 'moz-extension://other/x', tab: { id: 2, windowId: 1 } }]) {
    const p = b.port({ sender });
    assert.equal(p.dropped(), true);
    p.say({ type: 'check', url: 'https://evil.example/', name: 'e' });
  }
  await sleep(40);
  assert.deepEqual([pages(b).length, b.log.opened.length], [1, 1]);
  assert.deepEqual(await b.send({ type: 'bf-follow-state', url: 'https://a.example/x' }, web('https://other.example/')), { followed: false }, 'the tab\'s address counts, not one in the message');
  assert.deepEqual(await b.send({ type: 'bf-follow-state' }, web('https://a.example/x#part')), { followed: true });
});

timed('follows: nothing from private windows', async () => {
  const b = background();
  const priv = web('https://a.example/', { incognito: true });
  assert.deepEqual(await b.send({ type: 'bf-follow-state' }, priv), { hidden: true });
  await b.send({ type: 'bf-follow-open', name: 'A' }, priv);
  await b.send({ type: 'bf-open-following' }, priv);
  const p = b.port({ sender: { url: 'moz-extension://abc/following/follow.html', tab: { id: 5, windowId: 1, incognito: true } } });
  assert.deepEqual([p.dropped(), b.log.made, b.log.options, b.store], [true, undefined, undefined, {}]);
});

timed('follows: + opens our Allow tab beside the page, with the address from the tab; "Following" opens the Dashboard', async () => {
  const b = background();
  await b.send({ type: 'bf-follow-open', name: 'A site', pictures: 0.5, url: 'https://evil.example/' }, web('https://a.example/r/x?s=new#c'));
  const made = b.log.made[0], u = new URL(made.url);
  assert.deepEqual([made.index, made.windowId, made.openerTabId, u.pathname], [3, 1, 3, '/following/follow.html']);
  assert.deepEqual(Object.fromEntries(u.searchParams), { url: 'https://a.example/r/x?s=new', name: 'A site', pictures: '0.5' });
  await b.send({ type: 'bf-open-following' }, web('https://a.example/'));
  assert.deepEqual([b.log.options, b.log.made.length], [1, 1]);
});

timed('follows: Clear on the Dashboard leaves the list alone', async () => {
  const b = background();
  await follow(b, 'https://a.example/x');
  await b.send({ type: 'bf-count', reading: true, posts: 3 }, web('https://a.example/x'));
  await b.send({ type: 'bf-clear' }, own);
  assert.deepEqual([Object.keys(b.store), pages(b).length], [['follows'], 1]);
});

test('manifest: site permissions are optional, none given at install; our pages are not web accessible', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert.equal(m.host_permissions, undefined);
  assert.equal(m.web_accessible_resources, undefined);
  assert.equal(m.background.type, 'module');
});

test('manifest: every icon it names is a PNG of exactly the stated size', () => {
  const m = JSON.parse(read('manifest.json'));
  const named = [m.icons, m.action.default_icon, m.page_action.default_icon].flatMap((x) => Object.entries(x));
  assert.equal(named.length, 9);
  for (const [size, file] of named) {
    const png = fs.readFileSync(path.join(EXT, file));
    assert.equal(png.toString('latin1', 0, 8), '\x89PNG\r\n\x1a\n', file);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [+size, +size], file);
  }
});

// ---- the Follow page and the Dashboard's list ----
const lit = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
const page = (name, stub, steps, opts) => runExtPage(name === 'dashboard' ? 'dashboard/dashboard.html' : `following/${name}.html`, stub, steps, opts);
const listStub = (n) => `let data = { v: 1, pages: Array.from({ length: ${n} }, (_, i) => ({ url: 'https://a.example/' + 'averylongpath'.repeat(6) + i, name: i ? 'Site ' + i : '<img src=x>' })) }, changed;
  w.browser = { storage: { local: { get: async (k) => (k === 'follows' ? { follows: data } : {}) }, onChanged: { addListener: (f) => { changed = f; } } }, runtime: { sendMessage: async (m) => { sent.push(m); data = { v: 1, pages: data.pages.filter((p) => p.url !== m.url) }; changed(); } } };`;

test('Dashboard list: entries as text with link and Unfollow, focus kept; the note from 20 on; empty state; fits 320 px', { skip: skipChromium }, () => {
  const o = page('dashboard', listStub(20), `const rows = () => d.querySelectorAll('#follows li'), first = () => d.querySelector('#follows button');
    out.n = rows().length; out.head = text('#followhead')[0]; out.more = shown('more'); out.h3 = text('#follows h3')[0]; out.label = first().getAttribute('aria-label');
    out.href = d.querySelector('#follows a').href.slice(0, 18);
    first().focus(); first().click(); await tick(); out.after = rows().length; out.sent = sent.length; out.type = sent[0].type; out.moreAfter = shown('more'); out.focus = d.activeElement === first();
    const last = [...d.querySelectorAll('#follows button')].pop(); last.focus(); last.click(); await tick(); out.lastFocus = d.activeElement === [...d.querySelectorAll('#follows button')].pop();`, { width: 320 });
  assert.deepEqual([o.n, o.head, o.more, o.h3, o.href, o.imgs], [20, 'Pages you follow (20)', true, '<img src=x>', 'https://a.example/', 0]);
  assert.deepEqual([o.after, o.sent, o.type, o.moreAfter, o.focus, o.lastFocus], [19, 1, 'bf-unfollow', false, true, true]);
  assert.match(o.label, /^Unfollow <img src=x>: https:/);
  assert.ok(o.wide <= 320, `scroll width ${o.wide}`);
  const only = page('dashboard', listStub(1), `const b = d.querySelector('#follows button'); b.focus(); b.click(); await tick(); out.focus = d.activeElement.id;`);
  assert.equal(only.focus, 'followhead', 'the last one gone: the keyboard stays at the list');
  const empty = page('dashboard', listStub(0), `out.body = d.getElementById('follows').textContent; out.buttons = d.querySelectorAll('#follows button').length;`);
  assert.match(empty.body, /press Read, then press \+/);
  assert.equal(empty.buttons, 0);
});

test('Dashboard list: a page the last run could not read says when and why, as text; others say nothing', { skip: skipChromium }, () => {
  const stub = `const data = { v: 1, pages: [{ url: 'https://a.example/', name: 'A', unread: { date: '2026-12-28T12:00:00.000Z', reason: '<img src=x> ' + 'averylongreason'.repeat(12) } }, { url: 'https://b.example/', name: 'B' }] };
    w.browser = { storage: { local: { get: async (k) => (k === 'follows' ? { follows: data } : {}) }, onChanged: { addListener() {} } }, runtime: {} };`;
  const o = page('dashboard', stub, `out.notes = [...d.querySelectorAll('#follows li')].map((li) => [...li.querySelectorAll('.note')].map((n) => n.textContent));`, { width: 320 });
  assert.match(o.notes[0][0], /^Could not be read on 28 December: <img src=x> averylong/);
  assert.deepEqual([o.notes[0].length, o.notes[1], o.imgs], [1, [], 0]);
  assert.ok(o.wide <= 320, `scroll width ${o.wide}`);
});

// `granted` = the patterns Firefox holds; a wildcard one covers its scheme
const followStub = ({ granted = [], grant = true, followedAlready = false } = {}) => `let onMessage, onDisconnect; const asked = [], granted = ${lit(granted)};
  w.browser = { permissions: { contains: async ({ origins }) => origins.every((o) => granted.includes(o) || granted.includes(o.replace(/\\/\\/[^/]+\\//, '//*/'))), request: async (o) => { asked.push(o); return ${grant}; } },
    runtime: { connect: () => ({ postMessage: (m) => { sent.push(m.type); if (m.type === 'hello') setTimeout(() => onMessage({ type: 'ready', followed: ${followedAlready} })); }, onMessage: { addListener: (f) => { onMessage = f; } }, onDisconnect: { addListener: (f) => { onDisconnect = f; } } }) } };
  const seen = () => ({ title: d.getElementById('title').textContent, address: d.getElementById('address').textContent, say: d.getElementById('say').textContent, buttons: [...d.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent), list: shown('list'), more: shown('more') });`;
const QUERY = '?url=https%3A%2F%2Fwww.a.example%3A8080%2Fr%2Fx%3Fs%3Dnew&name=%3Cb%3EA&pictures=0.5';

test('follow page: one Allow button asking for all sites, said on the page; refused stays; allowed checks at once; Added', { skip: skipChromium }, () => {
  const no = page('follow', followStub({ grant: false }), `out.first = seen(); d.getElementById('allow').click(); await tick(); out.after = seen(); out.asked = asked; out.sent = sent;`, { query: QUERY, width: 320 });
  assert.deepEqual(no.first, { title: 'Follow <b>A?', address: 'https://www.a.example:8080/r/x?s=new', say: 'To check it, barefeed opens this page by itself. Your browser asks you once, for all sites, and barefeed only opens pages you follow or are adding.', buttons: ['Allow'], list: false, more: false });
  assert.deepEqual(no.asked, [{ origins: ALL }]);
  assert.deepEqual([no.after.say, no.after.buttons, no.sent], ['Not added. The browser did not give the permission, so barefeed cannot open the page.', ['Allow'], ['hello']]);
  assert.ok(no.wide <= 320, `scroll width ${no.wide}`);
  const yes = page('follow', followStub(), `d.getElementById('allow').click(); await tick(); out.checking = seen(); onMessage({ type: 'done', ok: true, name: 'A', count: 20 }); out.done = seen(); out.sent = sent;`, { query: QUERY });
  assert.match(yes.checking.say, /^Checking:/);
  assert.deepEqual(yes.checking.buttons, []);
  assert.deepEqual([yes.done.title, yes.done.say, yes.done.list, yes.done.more, yes.sent], ['Added', 'You now follow A.', true, true, ['hello', 'check']]);
});

test('follow page: permission already there needs no button; Not added with its reason; already followed', { skip: skipChromium }, () => {
  const has = page('follow', followStub({ granted: ALL }), `out.first = seen(); out.sent = sent; onMessage({ type: 'done', ok: false, reason: 'The page showed no posts.' }); out.done = seen();`, { query: QUERY });
  assert.deepEqual([has.first.buttons, has.sent, has.done.title, has.done.say, has.done.more], [[], ['hello', 'check'], 'Not added', 'The page showed no posts.', false]);
  // one site alone, given by hand: the newspaper needs all sites, so the button still asks for them
  const one = page('follow', followStub({ granted: ['https://www.a.example/*'] }), `out.first = seen(); d.getElementById('allow').click(); await tick(); out.asked = asked; out.sent = sent;`, { query: QUERY });
  assert.deepEqual([one.first.buttons, one.asked, one.sent], [['Allow'], [{ origins: ALL }], ['hello', 'check']]);
  const old = page('follow', followStub({ followedAlready: true }), `out.first = seen(); out.sent = sent;`, { query: QUERY });
  assert.deepEqual([old.first.say, old.first.list, old.sent], ['You already follow this page.', true, ['hello']]);
});

// the tab's own timers on a made-up clock: nothing waits, `pass` says how much time went by
const CLOSING = `let now = 0; const timers = [], closed = [];
  w.setTimeout = (f, ms) => timers.push({ f, at: now + ms }); w.clearTimeout = (n) => { if (timers[n - 1]) timers[n - 1].f = null; };
  w.browser.tabs = { getCurrent: async () => ({ id: 7 }), remove: async (id) => { closed.push(id); } };
  const pass = async (ms) => { now += ms; for (const t of timers) if (t.f && t.at <= now) { const f = t.f; t.f = null; f(); } await tick(); };
  d.addEventListener('click', (e) => e.preventDefault(), true);`;

test('follow page: its own tab closes a moment after Added, not when the Dashboard link is taken, never otherwise', { skip: skipChromium }, () => {
  const run = (opts, steps) => page('follow', followStub(opts) + CLOSING, `${steps} out.closed = closed;`, { query: QUERY }).closed;
  const added = `onMessage({ type: 'done', ok: true, name: 'A', count: 1 });`;
  assert.deepEqual(run({ granted: ALL }, `${added} await pass(2400);`), [], 'the words stay long enough to be read');
  assert.deepEqual(run({ granted: ALL }, `${added} await pass(2500);`), [7]);
  assert.deepEqual(run({ granted: ALL }, `${added} await pass(1000); d.querySelector('#list a').click(); await pass(60000);`), [], 'the Dashboard link wins');
  assert.deepEqual(run({ granted: ALL }, `onMessage({ type: 'done', ok: false, reason: 'The page showed no posts.' }); await pass(60000);`), [], 'not added');
  assert.deepEqual(run({ grant: false }, `d.getElementById('allow').click(); await tick(); await pass(60000);`), [], 'refused');
  assert.deepEqual(run({ followedAlready: true }, `await pass(60000);`), [], 'already followed');
  assert.deepEqual(run({ granted: ALL }, `onDisconnect(); await pass(60000);`), [], 'barefeed restarted');
});

