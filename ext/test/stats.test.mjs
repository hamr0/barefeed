// The counts and their part of the Dashboard: bg.js (the one writer) run in Node against a fake browser, and
// dashboard/dashboard.html drawn in headless Chromium with a stubbed one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExtPage, skipChromium } from './page.mjs';
import { splitNonPosts } from '../lib/extract/normalize.mjs';
import { createPapers } from '../lib/paper/store.mjs';
import { monthOf, oldestMonth } from '../lib/months.mjs';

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
    pageAction: { onClicked: { addListener() {} } }, scripting: {},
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
  new Function('browser', 'Date', 'console', 'createChecker', 'createPapers', 'monthOf', 'oldestMonth', 'createRunner', 'createLayout', BG)(
    browser, FakeDate, { warn: (...a) => warned.push(a) }, noCheck, (area) => createPapers(area, () => new FakeDate()), monthOf, oldestMonth, () => ({}), null);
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

test('counts: clear is taken from our own pages only; "Dashboard" opens the options page', async () => {
  const bg = background();
  await bg.send(reading(), tab('https://a.example/'));
  await bg.send({ type: 'bf-clear' }, tab('https://a.example/'));
  assert.ok(bg.store.stats);
  await bg.send({ type: 'bf-clear' }, { url: 'moz-extension://abc/dashboard/dashboard.html', tab: { url: 'moz-extension://abc/dashboard/dashboard.html' } });
  assert.deepEqual(bg.store, {});
  await bg.send({ type: 'bf-open-stats' }, tab('https://a.example/'));
  assert.equal(bg.opened.length, 1);
});

test('counts: Clear zeros the volumes of the months too; papers, Vol., printed stories and followed pages stay', async () => {
  const own = { url: 'moz-extension://abc/dashboard/dashboard.html', tab: { url: 'moz-extension://abc/dashboard/dashboard.html' } };
  const follows = { v: 1, pages: [{ url: 'https://a.example/', name: 'A', added: '2026-12-01T00:00:00.000Z', way: 'tab' }] };
  const papers = { v: 1, vol: 4, made: { '2026-12': 4 }, kept: [{ vol: 4, date: new Date(2026, 11, 25).toISOString(), pages: 6, posts: 40, articles: 3 }] };
  const printed = { v: 1, keys: ['0123456789abcdef'] }, paper = { v: 1, paper: { vol: 4 } };
  const bg = background({ store: structuredClone({ follows, papers, printed, 'paper:4': paper, stats: { v: 1, months: {} } }) });
  await bg.send({ type: 'bf-clear' }, own);
  assert.deepEqual(bg.store, { follows, papers: { ...papers, made: {} }, printed, 'paper:4': paper });
});

test('papers: an old one stays when the background starts; Delete is taken from our own pages only', async () => {
  const own = { url: 'moz-extension://abc/dashboard/dashboard.html', tab: { url: 'moz-extension://abc/dashboard/dashboard.html' } };
  const old = { vol: 1, date: new Date(2026, 9, 1).toISOString(), pages: 1, posts: 1, articles: 0 };
  const bg = background({ store: { papers: { v: 1, vol: 1, made: {}, kept: [old] }, 'paper:1': { v: 1, paper: {} } } });
  await new Promise((r) => setTimeout(r, 30));
  await bg.send({ type: 'bf-paper-delete', vol: 1 }, tab('https://a.example/'));
  assert.deepEqual([bg.store.papers.kept, 'paper:1' in bg.store], [[old], true]);
  await bg.send({ type: 'bf-paper-delete', vol: 1 }, own);
  assert.deepEqual([bg.store.papers.kept, 'paper:1' in bg.store, bg.store.papers.vol], [[], false, 1]);
});

test('manifest: storage and the Dashboard in a tab, nothing more', () => {
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.deepEqual(m.permissions, ['activeTab', 'scripting', 'storage']);
  assert.deepEqual(m.options_ui, { page: 'dashboard/dashboard.html', open_in_tab: true });
  assert.ok(fs.existsSync(path.join(EXT, m.options_ui.page)));
});

// ---- the counts on the Dashboard ----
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
// the Dashboard with these counts stored and no page followed
function page(data, steps, { width = 800, confirmAnswer = true, papers = null } = {}) {
  return runExtPage('dashboard/dashboard.html', `let data = ${JSON.stringify(data).replace(/</g, '\\u003c')};
    let papers = ${JSON.stringify(papers)};
    const stored = { stats: () => data, papers: () => papers };
    w.browser = { storage: { local: { get: async (k) => (stored[k]?.() ? { [k]: stored[k]() } : {}) }, onChanged: { addListener() {} } }, runtime: { sendMessage: async (m) => { sent.push(m); if (m.type === 'bf-clear') { data = null; if (papers) papers = { ...papers, made: {} }; } } } };
    w.confirm = () => ${confirmAnswer};`, steps, { width });
}
const facts = `out.month = d.getElementById('monthname').hidden ? d.getElementById('month').selectedOptions[0].textContent : text('#monthname')[0];
  out.totals = text('.totals div'); out.h2 = text('#counts h2'); out.h4 = text('#counts h4'); out.body = d.getElementById('counts').textContent;
  out.pick = shown('month'); out.clear = shown('clear'); out.version = text('.version')[0];`;

test('Dashboard: totals, what the feeds are made of, sites most used first, problems in plain words', { skip: skipChromium }, () => {
  const o = page({ v: 1, months: MONTHS }, `${facts}
    out.shares = text('.share'); out.items = text('#counts li'); out.hidden = [...d.querySelectorAll('.bar')].map((b) => b.getAttribute('aria-hidden'));
    d.getElementById('month').value = '2026-11'; d.getElementById('month').dispatchEvent(new w.Event('change')); await tick();
    out.oldMonth = d.getElementById('month').value; out.oldTotals = text('.totals dd'); out.oldSites = text('#counts h4'); out.oldH2 = text('#counts h2');`);
  assert.deepEqual([o.month, o.version], ['December 2026', 'v1.2']);
  assert.deepEqual(o.totals, ['volumes generated0', 'posts read545', 'articles read7', 'ads hidden61', 'sites5']);
  assert.deepEqual(o.h2, ['What your feeds are made of', 'Your sites']);
  // only social.example has something hidden and 10 items or more (broken.example has 5, the others nothing hidden)
  assert.deepEqual(o.shares, ['75% posts 15% ads 10% reposts and suggestions']);
  assert.deepEqual(o.hidden, ['true']);
  assert.deepEqual(o.h4, ['social.example', 'news.example', 'social.example', 'broken.example', 'feedonly.example', '<img src=x onerror=alert(1)>']);
  assert.equal(o.imgs, 0, 'a name is text, never markup');
  const item = (h) => o.items.filter((t) => t.startsWith(h)).pop();
  assert.match(item('news.example'), /^news\.exampleread 12 timesRead from: page layout \(5\), article \(7\)$/);
  assert.match(item('broken.example'), /read 6 times, 1 of 6 failed/);
  assert.match(item('feedonly.example'), /read 2 times, page unreadable, feed usedRead from: the site's feed/);
  assert.doesNotMatch(o.body, /people you follow|blocked| ms\b|route/);
  assert.equal(o.pick, true);
  assert.deepEqual([o.oldMonth, o.oldTotals, o.oldSites, o.oldH2], ['2026-11', ['0', '30', '0', '0', '1'], ['old.example'], ['Your sites']], 'an earlier month; no share section when nothing was hidden');
});

test('Dashboard: no month list with one month; Clear asks first; empty state', { skip: skipChromium }, () => {
  const one = { v: 1, months: { '2026-12': MONTHS['2026-12'] } };
  const no = page(one, `d.getElementById('clear').click(); await tick(); ${facts} out.sent = sent;`, { confirmAnswer: false });
  assert.deepEqual([no.pick, no.month], [false, 'December 2026']);
  assert.deepEqual(no.sent, [], 'not confirmed: nothing cleared');
  assert.equal(no.h4.length, 6);
  const yes = page(one, `d.getElementById('clear').click(); await tick(); ${facts} out.sent = sent;`);
  assert.deepEqual(yes.sent, [{ type: 'bf-clear' }]);
  assert.match(yes.body, /Nothing counted yet/);
  assert.equal(yes.clear, false);
  const empty = page(null, facts);
  assert.match(empty.body, /Nothing counted yet/);
  assert.deepEqual([empty.pick, empty.clear, empty.h2, empty.totals.length], [false, false, [], 5]);
});

test('Dashboard: volumes generated is the stored count of the month picked, a month with papers only included', { skip: skipChromium }, () => {
  const papers = { v: 1, vol: 9, made: { '2026-12': 3, '2026-10': 2 }, kept: [] };
  const o = page({ v: 1, months: { '2026-12': MONTHS['2026-12'], '2026-11': MONTHS['2026-11'] } }, `${facts}
    const pick = async (m) => { d.getElementById('month').value = m; d.getElementById('month').dispatchEvent(new w.Event('change')); await tick(); return text('.totals dd'); };
    out.months = [...d.getElementById('month').options].map((o) => o.value);
    out.nov = await pick('2026-11'); out.oct = await pick('2026-10'); out.octBody = d.getElementById('counts').textContent;
    d.getElementById('clear').click(); await tick(); out.after = text('.totals dd'); out.clearShown = shown('clear');`, { papers });
  assert.equal(o.totals[0], 'volumes generated3');
  assert.deepEqual(o.months, ['2026-12', '2026-11', '2026-10']);
  assert.deepEqual([o.nov[0], o.oct], ['0', ['2', '0', '0', '0', '0']]);
  assert.match(o.octBody, /Nothing counted yet/);
  assert.deepEqual([o.after[0], o.clearShown], ['0', false]);
});

test('Dashboard: at 320 px nothing scrolls sideways, long site names included', { skip: skipChromium }, () => {
  const data = { v: 1, months: { '2026-12': { ...MONTHS['2026-12'], [`${'averylongsubdomainname'.repeat(4)}.example`]: s({ readings: 1000, posts: 123456, ads: 7890 }) }, '2026-11': MONTHS['2026-11'] } };
  const o = page(data, facts, { width: 320 });
  assert.ok(o.wide <= 320, `scroll width ${o.wide}`);
});

test('Dashboard: the latest paper is one row at 1000 px, idle and being made; at 360 px nothing sticks out', { skip: skipChromium }, () => {
  // paper.js is a module and not run here: the two states are set by hand, as it draws them
  const states = `const $ = (id) => d.getElementById(id);
    const row = (...els) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
    const height = () => Math.round($('paper').getBoundingClientRect().height);
    $('paperline').textContent = 'Vol. 1  |  27 December  |  6 pages'; $('paperopen').hidden = false; $('generate').textContent = 'Generate a new one';
    $('pages').add(new w.Option('6'));
    out.idle = row($('paperline'), $('paperopen'), $('generate'), $('pages').parentElement); out.idleHeight = height(); out.idleWide = d.documentElement.scrollWidth;
    $('paperidle').hidden = true; $('making').hidden = false; $('makingline').textContent = 'Printing Vol. 2'; $('percent').textContent = '62%';
    out.making = row($('makingline'), $('bar'), $('percent'), $('stop')); out.bar = $('bar').getBoundingClientRect().width; out.makingHeight = height();`;
  const big = page(null, states, { width: 1000 });
  for (const centres of [big.idle, big.making]) assert.ok(Math.max(...centres) - Math.min(...centres) <= 2, `one row: ${centres}`);
  assert.ok(big.bar > 300, `the bar takes the free width: ${big.bar}`);
  assert.ok(big.idleHeight <= 90, `low: ${big.idleHeight}`);
  const small = page(null, states, { width: 360 });
  assert.ok(small.idleWide <= 360 && small.wide <= 360, `scroll width ${small.idleWide}, ${small.wide}`);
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
