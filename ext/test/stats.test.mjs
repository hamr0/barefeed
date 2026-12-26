// The counts and the stats page: bg.js (the one writer) run in Node against a fake browser, and stats/stats.html drawn in
// headless Chromium with a stubbed one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInPage, skipChromium } from './page.mjs';
import { splitNonPosts } from '../lib/extract/normalize.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// bg.js is a module: its one import is handed in by hand, so each test can run a fresh copy against its own fake browser.
// The check behind + has its own tests (follow.test.mjs); here it does nothing.
const BG = fs.readFileSync(path.join(EXT, 'bg.js'), 'utf8').replace(/^import .*$/gm, '');
const noCheck = () => ({ sweep: async () => {}, check: async () => ({ ok: false, reason: '' }) });

// bg.js as Firefox runs it: a classic script with a `browser` global. Storage answers late, so writes that are not taken in turn
// would overwrite each other.
function background({ store = {}, now, broken } = {}) {
  let listener; const opened = [], warned = [];
  const late = () => new Promise((r) => setTimeout(r, 5));
  const browser = {
    action: { onClicked: { addListener() {} } }, scripting: {},
    permissions: { getAll: async () => ({ origins: [] }) },
    runtime: { onStartup: { addListener() {} }, onConnect: { addListener() {} }, onMessage: { addListener: (f) => { listener = f; } }, getURL: (p) => 'moz-extension://abc/' + p, openOptionsPage: async () => { opened.push(1); } },
    storage: { local: {
      async get(k) { await late(); if (broken && broken.get) throw new Error('storage get failed'); return k in store ? { [k]: structuredClone(store[k]) } : {}; },
      async set(o) { await late(); if (broken && broken.set) throw new Error('quota'); Object.assign(store, structuredClone(o)); },
      async remove(k) { await late(); delete store[k]; },
    } },
  };
  const clock = { now: now || new Date(2026, 11, 26) };
  const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [clock.now.getTime()])); } };
  new Function('browser', 'Date', 'console', 'createChecker', BG)(browser, FakeDate, { warn: (...a) => warned.push(a) }, noCheck);
  const send = (msg, sender) => Promise.resolve(listener(msg, sender));
  return { store, send, clock, opened, warned };
}
const tab = (url, extra = {}) => ({ url, tab: { url, incognito: false, ...extra } });
const reading = (m = {}) => ({ type: 'bf-count', reading: true, posts: 10, articles: 0, ads: 2, other: 1, how: 'dom', failed: false, rescued: false, ...m });
const more = (m) => ({ type: 'bf-count', reading: false, posts: 0, articles: 0, ads: 0, other: 0, ...m });

test('counts: a page reading, an article, a feed rescue and a failure add up per month and site (host without www)', async () => {
  const bg = background();
  await bg.send(reading(), tab('https://www.news.example/a/b?q=secret'));
  await bg.send(more({ posts: 5, ads: 1 }), tab('https://news.example/a'));
  await bg.send(reading({ posts: 0, articles: 1, ads: 0, other: 0, how: 'article' }), tab('https://news.example/story'));
  await bg.send(reading({ posts: 3, ads: 0, other: 0, how: 'feed', rescued: true }), tab('https://news.example/'));
  await bg.send(reading({ posts: 0, ads: 0, other: 0, how: null, failed: true }), tab('https://news.example/'));
  await bg.send(reading({ how: 'labelled' }), tab('https://social.example:8443/home'));
  assert.deepEqual(bg.store.stats, { v: 1, months: { '2026-12': {
    'news.example': { readings: 4, posts: 18, articles: 1, ads: 3, other: 1, failed: 1, rescued: 1, how: { dom: 1, article: 1, feed: 1 } },
    'social.example': { readings: 1, posts: 10, articles: 0, ads: 2, other: 1, failed: 0, rescued: 0, how: { labelled: 1 } },
  } } });
});

test('counts: two tabs finishing at once lose nothing', async () => {
  const bg = background();
  await Promise.all(Array.from({ length: 6 }, (_, i) => bg.send(reading(), tab(i % 2 ? 'https://a.example/' : 'https://b.example/'))));
  const m = bg.store.stats.months['2026-12'];
  assert.deepEqual([m['a.example'].readings, m['a.example'].posts, m['b.example'].readings, m['b.example'].posts], [3, 30, 3, 30]);
});

test('counts: a new month is kept apart, and only the last 12 months stay', async () => {
  const bg = background({ now: new Date(2025, 11, 31, 23, 59) });
  await bg.send(reading(), tab('https://a.example/'));
  bg.clock.now = new Date(2026, 0, 1, 0, 1);
  await bg.send(reading(), tab('https://a.example/'));
  assert.deepEqual(Object.keys(bg.store.stats.months), ['2025-12', '2026-01']);
  bg.clock.now = new Date(2026, 10, 30);   // November: December 2025 is the 12th month back and stays
  await bg.send(reading(), tab('https://a.example/'));
  assert.deepEqual(Object.keys(bg.store.stats.months), ['2025-12', '2026-01', '2026-11']);
  bg.clock.now = new Date(2026, 11, 1);
  await bg.send(reading(), tab('https://a.example/'));
  assert.deepEqual(Object.keys(bg.store.stats.months), ['2026-01', '2026-11', '2026-12']);
});

test('counts: a private window, a page that is no web page and a message with no tab store nothing', async () => {
  const bg = background();
  await bg.send(reading(), tab('https://a.example/', { incognito: true }));
  await bg.send(reading(), tab('file:///home/x/page.html'));
  await bg.send(reading(), { url: 'https://a.example/' });
  assert.deepEqual(bg.store, {});
});

test('counts: the host comes from the tab, never from the page side; no text or address gets in, whatever the message holds', async () => {
  const bg = background();
  await bg.send(reading({ host: 'other.example', title: 'A title', text: 'post text', url: 'https://a.example/p/1', author: 'Somebody', how: 'Somebody', posts: 'many', ads: -4 }), tab('https://a.example/private/path?q=1'));
  assert.doesNotMatch(JSON.stringify(bg.store), /other\.example|title|text|http|path|Somebody/);
  assert.deepEqual(bg.store.stats.months['2026-12']['a.example'], { readings: 1, posts: 0, articles: 0, ads: 0, other: 1, failed: 0, rescued: 0, how: {} });
});

test('counts: a storage failure loses that write only; a failed read never overwrites what is stored', async () => {
  const store = {}, broken = {};
  const bg = background({ store, broken });
  await bg.send(reading(), tab('https://a.example/'));
  for (const k of ['set', 'get']) {
    broken[k] = true;
    await bg.send(reading(), tab('https://a.example/'));   // answers, does not throw
    broken[k] = false;
  }
  await bg.send(reading(), tab('https://a.example/'));
  assert.equal(store.stats.months['2026-12']['a.example'].readings, 2);
  assert.equal(bg.warned.length, 2);
});

test('counts: clear is taken from our own pages only; "Stats" opens the options page', async () => {
  const bg = background();
  await bg.send(reading(), tab('https://a.example/'));
  await bg.send({ type: 'bf-clear' }, tab('https://a.example/'));
  assert.ok(bg.store.stats);
  await bg.send({ type: 'bf-clear' }, { url: 'moz-extension://abc/stats/stats.html', tab: { url: 'moz-extension://abc/stats/stats.html' } });
  assert.deepEqual(bg.store, {});
  await bg.send({ type: 'bf-open-stats' }, tab('https://a.example/'));
  assert.equal(bg.opened.length, 1);
});

test('manifest: storage and the stats page in a tab, nothing more', () => {
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.deepEqual(m.permissions, ['activeTab', 'scripting', 'storage']);
  assert.deepEqual(m.options_ui, { page: 'stats/stats.html', open_in_tab: true });
  assert.ok(fs.existsSync(path.join(EXT, m.options_ui.page)));
});

// ---- the stats page ----
const HTML = fs.readFileSync(path.join(EXT, 'stats', 'stats.html'), 'utf8')
  .replace('<link rel="stylesheet" href="../ui.css">', () => `<style>${fs.readFileSync(path.join(EXT, 'ui.css'), 'utf8')}</style>`);
const JS = fs.readFileSync(path.join(EXT, 'stats', 'stats.js'), 'utf8');
const lit = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
const s = (o) => ({ readings: 1, posts: 0, articles: 0, ads: 0, other: 0, failed: 0, rescued: 0, how: {}, ...o });
const MONTHS = {
  '2026-12': {
    'social.example': s({ readings: 9, posts: 300, ads: 60, other: 40, how: { labelled: 9 } }),
    'news.example': s({ readings: 12, posts: 200, articles: 7, how: { dom: 5, article: 7 } }),
    'broken.example': s({ readings: 6, posts: 4, ads: 1, failed: 1, how: { dom: 5 } }),
    'feedonly.example': s({ readings: 2, posts: 40, rescued: 2, how: { feed: 2 } }),
    '<img src=x onerror=alert(1)>': s({ posts: 1 }),
  },
  '2026-11': { 'old.example': s({ readings: 3, posts: 30 }) },
};
// The page with its script run against a stubbed browser, in a frame `width` wide (headless Chromium has no 320 px window).
function page(data, steps, { width = 800, confirmAnswer = true } = {}) {
  return runInPage('<!doctype html><body></body>', `(async () => {
    const f = document.createElement('iframe'); f.style.cssText = 'width:${width}px;height:900px;border:0'; document.body.appendChild(f);
    const w = f.contentWindow; w.document.open(); w.document.write(${lit(HTML.replace(/<script\b[\s\S]*?<\/script>/, ''))}); w.document.close();
    let data = JSON.parse(${lit(JSON.stringify(data))});
    const sent = [];
    w.browser = { storage: { local: { get: async () => (data ? { stats: data } : {}) }, onChanged: { addListener() {} } }, runtime: { sendMessage: async (m) => { sent.push(m); if (m.type === 'bf-clear') data = null; } } };
    w.confirm = () => ${confirmAnswer};
    w.eval(${lit(JS)});
    const tick = () => new Promise((r) => setTimeout(r, 50));
    await tick();
    const d = w.document, out = {}, text = (sel) => [...d.querySelectorAll(sel)].map((e) => e.textContent.trim());
    const shown = (id) => !d.getElementById(id).hidden;
    ${steps}
    return out; })()`);
}
const facts = `out.title = d.getElementById('title').textContent; out.totals = text('.totals div'); out.h2 = text('h2'); out.h3 = text('h3'); out.body = d.getElementById('content').textContent;
  out.pick = shown('pick'); out.clear = shown('clear'); out.wide = d.documentElement.scrollWidth; out.imgs = d.querySelectorAll('img').length;`;

test('stats page: totals, what the feeds are made of, sites most used first, problems in plain words', { skip: skipChromium }, () => {
  const o = page({ v: 1, months: MONTHS }, `${facts}
    out.shares = text('.share'); out.items = text('li'); out.hidden = [...d.querySelectorAll('.bar')].map((b) => b.getAttribute('aria-hidden'));
    d.getElementById('month').value = '2026-11'; d.getElementById('month').dispatchEvent(new w.Event('change')); await tick();
    out.oldTitle = d.getElementById('title').textContent; out.oldSites = text('h3'); out.oldH2 = text('h2');`);
  assert.equal(o.title, 'December 2026');
  assert.deepEqual(o.totals, ['posts read545', 'articles read7', 'ads hidden61', 'sites5']);
  assert.deepEqual(o.h2, ['What your feeds are made of', 'Your sites']);
  // only social.example has something hidden and 10 items or more (broken.example has 5, the others nothing hidden)
  assert.deepEqual(o.shares, ['75% posts 15% ads 10% reposts and suggestions']);
  assert.deepEqual(o.hidden, ['true']);
  assert.deepEqual(o.h3, ['social.example', 'news.example', 'social.example', 'broken.example', 'feedonly.example', '<img src=x onerror=alert(1)>']);
  assert.equal(o.imgs, 0, 'a name is text, never markup');
  const item = (h) => o.items.filter((t) => t.startsWith(h)).pop();
  assert.match(item('news.example'), /Read 12 times.*Read from: page layout \(5\), article \(7\).*Problems: none/);
  assert.match(item('broken.example'), /Problems: 1 of 6 failed/);
  assert.match(item('feedonly.example'), /Read from: the site's feed.*Problems: page unreadable, feed used/);
  assert.doesNotMatch(o.body, /people you follow|blocked| ms\b|route/);
  assert.equal(o.pick, true);
  assert.deepEqual([o.oldTitle, o.oldSites, o.oldH2], ['November 2026', ['old.example'], ['Your sites']], 'an earlier month; no share section when nothing was hidden');
});

test('stats page: no month list with one month; Clear asks first; empty state', { skip: skipChromium }, () => {
  const one = { v: 1, months: { '2026-12': MONTHS['2026-12'] } };
  const no = page(one, `d.getElementById('clear').click(); await tick(); ${facts} out.sent = sent;`, { confirmAnswer: false });
  assert.equal(no.pick, false);
  assert.deepEqual(no.sent, [], 'not confirmed: nothing cleared');
  assert.equal(no.h3.length, 6);
  const yes = page(one, `d.getElementById('clear').click(); await tick(); ${facts} out.sent = sent;`);
  assert.deepEqual(yes.sent, [{ type: 'bf-clear' }]);
  assert.match(yes.body, /Nothing counted yet/);
  assert.equal(yes.clear, false);
  const empty = page(null, facts);
  assert.match(empty.body, /Nothing counted yet/);
  assert.deepEqual([empty.title, empty.pick, empty.clear, empty.h2], ['barefeed stats', false, false, []]);
});

test('stats page: at 320 px nothing scrolls sideways, long site names included', { skip: skipChromium }, () => {
  const data = { v: 1, months: { '2026-12': { ...MONTHS['2026-12'], [`${'averylongsubdomainname'.repeat(4)}.example`]: s({ readings: 1000, posts: 123456, ads: 7890 }) }, '2026-11': MONTHS['2026-11'] } };
  const o = page(data, facts, { width: 320 });
  assert.ok(o.wide <= 320, `scroll width ${o.wide}`);
});

test('a row with a link and nothing to show (a list\'s own "More") is no post', () => {
  const more = { text: '', images: [], videos: [], link: 'https://a.test/news?p=1' };
  const story = { text: 'A story title', images: [], videos: [], link: 'https://a.test/p/1' };
  const pictured = { text: '', images: ['https://a.test/i.jpg'], videos: [], link: 'https://a.test/p/2' };
  const signed = { ...more, author: 'Ann' };   // read badly, but someone's post: not this rule's to drop
  assert.deepEqual(splitNonPosts([more, story, pictured, signed]).posts, [story, pictured, signed]);
});

test('a short "Word: Title" row that shows a date is a topic, not a label card', () => {
  const row = (text, extra = {}) => ({ text, images: [], videos: [], link: 'https://a.test/t/1', ...extra });
  const label = row('Topic: War'), byline = row('Analysis by Ann Sampleson');
  const dated = row('Wikis: Relaunched\nDecember 7, 2026'), tooltip = row('Sample: Many Things, One App', { dated: true });
  assert.deepEqual(splitNonPosts([label, byline, dated, tooltip]).posts, [dated, tooltip]);
});
