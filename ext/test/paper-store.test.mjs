// The store of finished newspapers (lib/paper/store.mjs) against a fake storage.local, on a made-up clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPapers, KEPT_MS, PRINTED_MAX } from '../lib/paper/store.mjs';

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
  for (const job of [() => papers.list(), () => papers.get(1), () => papers.prune(), () => papers.clearCounts()]) await assert.rejects(job(), /newer version/);
  assert.deepEqual(area.store, { papers: later, 'paper:1': later });
  const own = setup();
  await own.papers.save(paper(), []);
  own.area.store['paper:1'] = later;
  await assert.rejects(own.papers.get(1), /newer version/);
});

test('7 days: a paper stays until it is 7 days old, then it goes; Vol. and printed stories stay', async () => {
  assert.equal(KEPT_MS, 7 * DAY);
  const { area, papers, later } = setup();
  await papers.save(paper(), [story(1)]);
  later(7 * DAY - 1);
  await papers.prune();
  assert.deepEqual((await papers.list()).map((p) => p.vol), [1]);
  later(1);
  assert.deepEqual(await papers.list(), [], 'not listed even before it is removed');
  assert.equal(await papers.get(1), null);
  await papers.prune();
  assert.ok(!('paper:1' in area.store));
  assert.deepEqual(area.store.papers.kept, []);
  assert.deepEqual(await papers.printed([story(1)]), [true]);
  assert.equal((await papers.save(paper(), [])).vol, 2);
});

test('7 days: saving removes the old ones too', async () => {
  const { area, papers, later } = setup();
  await papers.save(paper(), []);
  later(8 * DAY);
  await papers.save(paper(), []);
  assert.deepEqual(Object.keys(area.store).filter((k) => k.startsWith('paper:')), ['paper:2']);
  assert.deepEqual(area.store.papers.kept.map((p) => p.vol), [2]);
});

test('7 days: the clock moving back or another time zone never removes a fresh paper', async () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = 'Pacific/Kiritimati';
    const { papers, later } = setup();
    await papers.save(paper(), []);
    for (const [move, tz] of [[0, 'Pacific/Pago_Pago'], [-400 * DAY, 'Europe/Amsterdam'], [400 * DAY + 6 * DAY, 'Pacific/Pago_Pago']]) {
      later(move);
      process.env.TZ = tz;
      await papers.prune();
      assert.deepEqual((await papers.list()).map((p) => p.vol), [1], tz);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test('7 days: a removal that fails leaves no broken paper and is done the next time', async () => {
  const { area, papers, later } = setup();
  await papers.save(paper(), []);
  later(8 * DAY);
  for (const k of ['remove', 'set']) {
    area.broken[k] = true;
    await assert.rejects(papers.prune());
    delete area.broken[k];
    assert.deepEqual(await papers.list(), []);
  }
  await papers.prune();
  assert.deepEqual([area.store.papers.kept, 'paper:1' in area.store], [[], false]);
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
