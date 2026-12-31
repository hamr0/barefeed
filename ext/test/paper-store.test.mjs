// The store of finished newspapers (lib/paper/store.mjs) against a fake storage.local, on a made-up clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPapers, KEPT, PRINTED_MAX } from '../lib/paper/store.mjs';

const DAY = 24 * 3600 * 1000;
const turn = () => new Promise((r) => setImmediate(r));   // storage answers a step later, so unordered writes would collide

// storage.local: set() is all or nothing, like the real one; `broken` makes one call fail
function storage(store = {}) {
  const broken = {}, writes = [];
  const fail = (k) => { if (broken[k]) throw broken[k] === true ? new Error(`${k} failed`) : broken[k]; };
  return {
    store, broken, writes,
    async get(k) { await turn(); fail('get'); return Object.hasOwn(store, k) ? { [k]: structuredClone(store[k]) } : {}; },
    async set(o) { await turn(); fail('set'); writes.push(Object.keys(o)); Object.assign(store, structuredClone(o)); },
    async remove(k) { await turn(); fail('remove'); for (const x of [].concat(k)) delete store[x]; },
  };
}
function setup(store, at = new Date(2026, 11, 20, 12)) {
  const area = storage(store), clock = { now: at };
  return { area, clock, papers: createPapers(area, () => new Date(clock.now)), later: (ms) => { clock.now = new Date(+clock.now + ms); } };
}
const paper = (n = 2, extra = {}) => ({ pages: Array.from({ length: n }, () => ({ pieces: [] })), posts: 3, articles: 1, stories: { s0: { title: 'An invented headline' } }, ...extra });
const story = (id, extra = {}) => ({ link: `https://news.example/p/${id}`, link_kind: 'post', text: `The invented harbour report number ${id} says the quay opens next year`, images: [], videos: [], ...extra });

test('save: gives the Vol. and date, stores the paper whole; list and get read it back', async () => {
  const { papers, later } = setup();
  const first = await papers.save(paper(6, { vol: 'test', date: 'x' }), [story(1)]);
  later(1000);
  const second = await papers.save(paper(2, { posts: 9, articles: 0 }), [story(2)]);
  assert.deepEqual([first.vol, second.vol], [1, 2]);
  assert.equal(first.date, new Date(2026, 11, 20, 12).toISOString());
  assert.deepEqual(await papers.list(), [
    { vol: 2, date: second.date, pages: 2, posts: 9, articles: 0 },
    { vol: 1, date: first.date, pages: 6, posts: 3, articles: 1 },
  ]);
  assert.deepEqual(await papers.get(1), { ...paper(6), vol: 1, date: first.date });
  assert.equal(await papers.get(3), null);
});

test('save: two at the same moment get different Vol. numbers and neither is lost', async () => {
  const { papers } = setup();
  const got = await Promise.all([1, 2, 3].map((i) => papers.save(paper(i), [story(i)])));
  assert.deepEqual(got.map((g) => g.vol), [1, 2, 3]);
  assert.deepEqual((await papers.list()).map((p) => [p.vol, p.pages]), [[3, 3], [2, 2], [1, 1]]);
  assert.deepEqual(await papers.printed([story(1), story(2), story(3), story(4)]), [true, true, true, false]);
});

test('save: paper, list and printed stories go in one write; a failed one advances nothing, and the next works', async () => {
  const { area, papers } = setup();
  await papers.save(paper(), [story(1)]);
  assert.deepEqual(area.writes, [['papers', 'printed', 'paper:1']]);
  const before = structuredClone(area.store);
  for (const k of ['set', 'get']) {
    area.broken[k] = true;
    await assert.rejects(papers.save(paper(), [story(2)]));
    delete area.broken[k];
    assert.deepEqual(area.store, before);
  }
  assert.equal((await papers.save(paper(), [story(2)])).vol, 2);
});

test('save: full storage gives a plain error', async () => {
  const { area, papers } = setup();
  area.broken.set = Object.assign(new Error('QuotaExceededError: the quota has been exceeded'), { name: 'QuotaExceededError' });
  await assert.rejects(papers.save(paper(), []), { message: 'The newspaper was not saved: the browser could not store it.' });
  assert.deepEqual(area.store, {});
});

test('save: what is no finished paper is refused and stores nothing', async () => {
  const { area, papers } = setup();
  for (const bad of [null, {}, paper(0), paper(2, { posts: -1 }), paper(2, { articles: 'one' })]) await assert.rejects(papers.save(bad, []), /not a finished newspaper/);
  await assert.rejects(papers.save(paper(), null), /not a finished newspaper/);
  assert.deepEqual(area.store, {});
});

test('data of a version it does not know is never overwritten or removed', async () => {
  const later = { v: 2, something: 'newer' };
  for (const key of ['papers', 'printed']) {
    const { area, papers } = setup({ [key]: later });
    await assert.rejects(papers.save(paper(), [story(1)]), /newer version/);
    assert.deepEqual(area.store, { [key]: later });
  }
  const { area, papers } = setup({ papers: later, 'paper:1': later });
  for (const job of [() => papers.list(), () => papers.get(1), () => papers.remove(1), () => papers.clearCounts()]) await assert.rejects(job(), /newer version/);
  assert.deepEqual(area.store, { papers: later, 'paper:1': later });
  const own = setup();
  await own.papers.save(paper(), []);
  own.area.store['paper:1'] = later;
  await assert.rejects(own.papers.get(1), /newer version/);
});

const vols = async (papers) => (await papers.list()).map((p) => p.vol);
const files = (area) => Object.keys(area.store).filter((k) => k.startsWith('paper:')).map((k) => +k.slice(6)).sort((a, b) => a - b);
async function seven() {
  const s = setup();
  for (let i = 1; i <= 7; i++) await s.papers.save(paper(), [story(i)]);
  return s;
}

test('kept: the 7 newest; the 8th drops the 1st, its Vol. stays used and its stories printed', async () => {
  assert.equal(KEPT, 7);
  const { area, papers } = await seven();
  assert.deepEqual([await vols(papers), files(area)], [[7, 6, 5, 4, 3, 2, 1], [1, 2, 3, 4, 5, 6, 7]]);
  assert.equal((await papers.save(paper(), [story(8)])).vol, 8);
  assert.deepEqual([await vols(papers), files(area), await papers.get(1)], [[8, 7, 6, 5, 4, 3, 2], [2, 3, 4, 5, 6, 7, 8], null]);
  assert.deepEqual(area.store.papers.kept.map((p) => p.vol), [2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(await papers.printed([story(1)]), [true]);
});

test('kept: age is nothing: papers weeks and months old stay, over saves too', async () => {
  const { papers, later } = setup();
  await papers.save(paper(), []);
  later(30 * DAY);
  await papers.save(paper(), []);
  later(300 * DAY);
  assert.deepEqual(await vols(papers), [2, 1]);
  assert.ok(await papers.get(1));
});

test('kept: a save that cannot be stored keeps all 7', async () => {
  const { area, papers } = await seven();
  const before = structuredClone(area.store);
  area.broken.set = true;
  await assert.rejects(papers.save(paper(), [story(8)]), /not saved/);
  delete area.broken.set;
  assert.deepEqual(area.store, before);
  assert.ok(await papers.get(1));
});

test('kept: a removal that fails leaves the save good and the old paper unseen; the next save takes its file', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { area, papers } = await seven();
  area.broken.remove = true;
  assert.equal((await papers.save(paper(), [])).vol, 8);
  assert.deepEqual([await papers.get(1), files(area).length], [null, 8]);
  delete area.broken.remove;
  await papers.save(paper(), []);
  assert.deepEqual(files(area), [3, 4, 5, 6, 7, 8, 9]);
});

test('kept: more than 7 left by an earlier version: only the 7 newest are shown, the rest go at the next save', async () => {
  const kept = Array.from({ length: 10 }, (_, i) => ({ vol: i + 1, date: new Date(2026, 11, 19).toISOString(), pages: 1, posts: 1, articles: 0 }));
  const { area, papers } = setup({ papers: { v: 1, vol: 10, made: {}, kept }, ...Object.fromEntries(kept.map((p) => [`paper:${p.vol}`, { v: 1, paper: {} }])) });
  assert.deepEqual([await vols(papers), await papers.get(3)], [[10, 9, 8, 7, 6, 5, 4], null]);
  await papers.save(paper(), []);
  assert.deepEqual(files(area), [5, 6, 7, 8, 9, 10, 11]);
});

test('remove: the paper and its file go, the next is the latest; no Vol. again, the month count and printed stories stay', async () => {
  const { area, papers } = setup();
  for (let i = 1; i <= 3; i++) await papers.save(paper(), [story(i)]);
  const { made } = area.store.papers, printed = structuredClone(area.store.printed);
  await papers.remove(3);
  assert.deepEqual([await vols(papers), files(area), await papers.get(3)], [[2, 1], [1, 2], null]);
  assert.deepEqual([area.store.papers.made, area.store.printed], [made, printed]);
  assert.deepEqual(await papers.printed([story(3)]), [true]);
  assert.equal((await papers.save(paper(), [])).vol, 4);
  await papers.remove(1);
  assert.deepEqual(await vols(papers), [4, 2]);
  const before = structuredClone(area.store);
  for (const none of [1, 99, undefined, '2']) await papers.remove(none);
  assert.deepEqual(area.store, before);
  await papers.remove(4);
  await papers.remove(2);
  assert.deepEqual([await vols(papers), await papers.nextVol()], [[], 5]);
});

test('remove: in turn with a save; a failed write removes no file', async () => {
  const { area, papers } = setup();
  await papers.save(paper(), []);
  await Promise.all([papers.save(paper(), []), papers.remove(1), papers.save(paper(), [])]);
  assert.deepEqual([await vols(papers), files(area)], [[3, 2], [2, 3]]);
  area.broken.set = true;
  await assert.rejects(papers.remove(2));
  delete area.broken.set;
  assert.deepEqual([await vols(papers), files(area)], [[3, 2], [2, 3]]);
});

test('printed: by its address (tracking and www aside), by its words, or for a picture alone by the picture', async () => {
  const { papers } = setup();
  const pic = { link: null, link_kind: null, text: 'gm', author: 'Somebody Invented', images: ['https://img.example/a.jpg'], videos: [] };
  const short = story(2, { text: 'Yes.' }), routed = story(3, { link: 'https://app.example/#/p/1', text: 'One' });
  await papers.save(paper(), [story(1), short, pic, routed]);
  assert.deepEqual(await papers.printed([
    story(1, { link: 'https://www.news.example/p/1/?utm_source=x#top', text: 'other words' }),   // same address
    story(9, { link: 'https://elsewhere.example/r', text: story(1).text.toUpperCase() + '!' }),   // same words
    { ...pic },
    story(8, { text: 'Yes.' }),                                   // short words at another address: another story
    { ...pic, images: ['https://img.example/b.jpg'] },
    story(3, { link: 'https://app.example/#/p/2', text: 'Two' }), // the path is after the #
    { link: null, text: '', images: [], videos: [] },             // nothing to know it by
  ]), [true, true, true, false, false, false, false]);
});

// pairs of posts: is the second the same story as the first, printed already?
const page = 'https://news.example/changelog';
const long = 'The invented weekly thread of the harbour club: say here what you are building, what you have read and what you would like the others to look at. ';
const at = (link, text) => story(0, { link, text });
const PAIRS = [
  ['one address, tracking, www and #top aside, another title', at(`${page}`, 'The invented quay report says it opens next year'), at('https://www.news.example/changelog/?utm_source=x#top', 'Quay to open next year, the invented report says'), true],
  ['a page and its comments', at(page, 'The invented quay report says it opens next year'), at(`${page}#comments`, 'The invented quay report says it opens next year'), true],
  ['a page and its comments, a short title', at(page, 'Quay reopens'), at(`${page}#comments`, '14 comments'), true],
  ['two entries of one page', at(`${page}#v2`, 'Version two of the invented tool can print a map of the quay'), at(`${page}#v3`, 'Version three of the invented tool can print a tide table'), false],
  ['two short entries of one page', at(`${page}#v2`, 'Adds maps'), at(`${page}#v3`, 'Adds tides'), false],
  ['one entry read again, edited', at(`${page}#v2`, 'Adds maps'), at(`${page}#v2`, 'Adds maps and charts'), true],
  ['an entry and its page, the same words', at(`${page}#v2`, 'Version two of the invented tool can print a map of the quay'), at(page, 'Version two of the invented tool can print a map of the quay'), true],
  ['two weekly threads that open the same way', at('https://forum.example/t/1', `${long}This week: tide tables.`), at('https://forum.example/t/2', `${long}This week: rope knots.`), false],
  ['one story at two addresses', at('https://forum.example/t/1', `${long}This week: tide tables.`), at('https://feeds.example/r/abc', `${long}This week: tide tables.`), true],
  ['no address of its own, read again with a later age at its foot', { ...at(null, `${long}asked 3 hours ago`), link_kind: 'author' }, { ...at(null, `${long}asked 5 hours ago`), link_kind: 'author' }, true],
  ['two pages of a page that routes by #', at('https://app.example/#/p/1', 'One'), at('https://app.example/#/p/2', 'Two'), false],
];
test('printed: what makes two posts the same story', async () => {
  const wrong = [];
  for (const [name, first, second, same] of PAIRS) {
    const { papers } = setup();
    await papers.save(paper(), [first]);
    if ((await papers.printed([second]))[0] !== same) wrong.push(`${name}: should be ${same ? 'one story' : 'two'}`);
  }
  assert.deepEqual(wrong, []);
});

test('printed: only hashes are kept, at most PRINTED_MAX of them, the oldest dropped first', async () => {
  const { area, papers } = setup();
  await papers.save(paper(1, { stories: {} }), [story(1, { author: 'Somebody Invented' })]);
  assert.equal(area.store.printed.keys.length, 2);
  for (const k of area.store.printed.keys) assert.match(k, /^[0-9a-f]{16}$/);
  assert.doesNotMatch(JSON.stringify(area.store), /news\.example|harbour|Somebody/);
  area.store.printed.keys.push(...Array.from({ length: PRINTED_MAX - 2 }, (_, i) => i.toString(16).padStart(16, 'f')));
  await papers.save(paper(), [story(2)]);
  assert.equal(area.store.printed.keys.length, PRINTED_MAX);
  assert.deepEqual(await papers.printed([story(1), story(2)]), [false, true]);
});

test('volumes per month: counted by local month, 12 months kept; clearing zeros them and nothing else', async () => {
  const { area, papers, clock } = setup(undefined, new Date(2025, 11, 31, 23, 59));
  await papers.save(paper(), [story(1)]);
  clock.now = new Date(2026, 0, 1, 0, 1);
  await papers.save(paper(), []);
  await papers.save(paper(), []);
  assert.deepEqual(area.store.papers.made, { '2025-12': 1, '2026-01': 2 });
  clock.now = new Date(2026, 11, 1);
  await papers.save(paper(), []);
  assert.deepEqual(area.store.papers.made, { '2026-01': 2, '2026-12': 1 });
  const before = structuredClone(area.store);
  await papers.clearCounts();
  assert.deepEqual(area.store, { ...before, papers: { ...before.papers, made: {} } });
  assert.equal((await papers.save(paper(), [])).vol, 5);
});

// The same post read by one finder has its own address; by the other it carries a card's link and has its address beside it.
test('printed: a post is known by its own page too, whichever way it was read; a writer\'s page is no post', async () => {
  const own = 'https://social.example/ada/status/9', carried = 'https://t.example/card9';
  const byOwn = story(0, { link: own, text: 'Invented words about the tide' });
  const byCard = story(0, { link: carried, discussion: own, text: 'Ada Fern · Invented words about the tide · a card headline' });
  for (const [first, second] of [[byOwn, byCard], [byCard, byOwn]]) {
    const { papers } = setup();
    await papers.save(paper(), [first]);
    assert.deepEqual(await papers.printed([second]), [true]);
  }
  // a link list: the article, or the item's own page
  const { papers } = setup();
  await papers.save(paper(), [story(0, { link: 'https://a.example/x', discussion: 'https://list.example/item?id=1', text: 'Title' })]);
  assert.deepEqual(await papers.printed([
    story(0, { link: 'https://a.example/x', discussion: 'https://list.example/item?id=2', text: 'Other' }),
    story(0, { link: 'https://a.example/y', discussion: 'https://list.example/item?id=1', text: 'Other' }),
    story(0, { link: 'https://a.example/y', discussion: 'https://list.example/item?id=3', text: 'Other' }),
  ]), [true, true, false]);
  // a writer's page: stored as a post's address by an earlier version, it matches no post read now
  await papers.save(paper(), [story(0, { link: 'https://social.example/bo', text: 'Old' })]);
  assert.deepEqual(await papers.printed([story(0, { link: 'https://social.example/bo', link_kind: 'author', text: 'Another post altogether by the same invented writer' })]), [false]);
});
