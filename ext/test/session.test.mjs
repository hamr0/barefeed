import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeedSession } from '../lib/extract/index.mjs';
import { emptyFields, fieldsWith, listItems, block } from './helpers.mjs';

const counted = () => { const calls = []; return { calls, fetch: async (reqs) => { calls.push(reqs.map((r) => r.ref)); return reqs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null })); } }; };
const tree = (n, tag = 'Main') => ['- main [ref=1]', '  - list [ref=2]', ...listItems(100, n, tag)].join('\n');

test('session: each read returns only posts not returned before; blocks already read are not read from the page again', async () => {
  const c = counted();
  const s = createFeedSession({ site: 'x', fetchFields: c.fetch });
  const a = await s.read(tree(3), 0);
  const b = await s.read(tree(5), 1);
  const same = await s.read(tree(5), 2);
  assert.deepEqual(a.posts.map((p) => p.ref), ['100', '110', '120']);
  assert.deepEqual(b.posts.map((p) => p.ref), ['130', '140']);
  assert.deepEqual(same.posts, []);
  assert.deepEqual(c.calls, [['100', '110', '120'], ['130', '140']]);   // nothing asked for twice, no call when nothing is new
  assert.equal(s.result().kept.length, 5);
});

test('session: a labelled feed is learned on the first read and only that container is looked at afterwards', async () => {
  const art = (r, tx) => [`    - article [ref=${r}]`, `      - StaticText "${tx}" [ref=${r + 1}]`, `      - link "A${r}" [ref=${r + 2}]`];
  const t = (n, side) => ['- main [ref=1]', '  - feed [ref=2]', ...Array.from({ length: n }, (_, k) => art(10 + k * 10, 'Post number ' + k)).flat(),
    ...(side ? ['- complementary [ref=90]', ...art(100, 'side'), ...art(110, 'side'), ...art(120, 'side')] : [])].join('\n');
  const c = counted();
  const s = createFeedSession({ site: 'x', fetchFields: c.fetch });
  await s.read(t(3, true), 0);
  assert.deepEqual(s.learned, { layer: 'labels', container: '2' });
  const r = await s.read(t(4, true), 1);
  assert.deepEqual(r.posts.map((p) => p.ref), ['40']);
  assert.equal(r.layer, 'labels');
  assert.equal(r.anchorRef, '40');   // last block: scrolling it into view always moves forward
});

test('session: growth is learned once one container gained two kids and no other grew as much', async () => {
  const t = (n) => ['- main [ref=1]', '  - list [ref=2]', ...listItems(100, n, 'Main'), '  - list [ref=4]', ...listItems(500, 3, 'Side')].join('\n');
  const s = createFeedSession({ site: 'x', fetchFields: emptyFields });
  await s.read(t(3), 0);
  assert.equal(s.learned, null);
  await s.read(t(4), 1);
  assert.equal(s.learned, null);     // one kid gained: not final yet
  await s.read(t(5), 2);
  assert.deepEqual(s.learned, { layer: 'growth', container: '2' });
  const r = await s.read(t(6), 3);
  assert.deepEqual(r.posts.map((p) => p.ref), ['150']);
});

test('session: a learned container that disappears from the page is looked for again', async () => {
  const art = (r) => [`  - article [ref=${r}]`, `    - StaticText "post ${r}" [ref=${r + 1}]`];
  const s = createFeedSession({ site: 'x', fetchFields: emptyFields });
  await s.read(['- feed [ref=2]', ...art(10), ...art(20), ...art(30)].join('\n'), 0);
  assert.equal(s.learned.container, '2');
  const r = await s.read(['- feed [ref=7]', ...art(40), ...art(50), ...art(60)].join('\n'), 1);
  assert.deepEqual(r.posts.map((p) => p.ref), ['40', '50', '60']);
  assert.equal(s.learned.container, '7');
});

test('session: the same post on two screens is one post (same link, else same author + text start)', async () => {
  const f = fieldsWith((r) => ({ link: 'https://x/p/' + (r.ref === '130' ? '100' : r.ref), author: 'A' }));
  const s = createFeedSession({ site: 'x', fetchFields: f });
  await s.read(tree(3), 0);
  const r = await s.read(tree(4), 1);
  assert.deepEqual(r.posts, []);      // 130 is the post already returned as 100
  assert.equal(s.result().kept.length, 3);
});

test('counts: M0 finalize-style counters', async () => {
  const t = ['- list [ref=1]', ...block(10, null, 'First ordinary post, long enough to count as a block'), ...block(20, null, 'Sponsored post, long enough to count as a block', ['    - StaticText "Sponsored" [ref=29]']),
    ...block(30, null, 'Third ordinary post, long enough to count as a block', ['    - button "Follow" [ref=39]']), ...block(40, null, 'Fourth ordinary post, long enough to count as a block')].join('\n');
  const s = createFeedSession({ site: 'x', fetchFields: emptyFields });
  await s.read(t, 0);
  assert.deepEqual(s.counts(), { kept: 2, ads: 1, dropped_offcolumn: 0, dropped_unlabelled: 0, dropped_social: 0, dropped_notfollowed: 1 });
  assert.deepEqual(Object.keys(s.result()), ['kept', 'ads', 'feed', 'dropped_offcolumn', 'dropped_unlabelled', 'dropped_social', 'dropped_notfollowed']);
});

test('post: published posts carry no filter flags; dbg only without a post link; text falls back to the block text', async () => {
  const f = fieldsWith((r) => ({ dbg: { hrefs: [] }, ...(r.ref === '100' ? { link: 'https://x/p/1' } : {}) }));
  const s = createFeedSession({ site: 'x', fetchFields: f });
  const { posts } = await s.read(tree(3), 0);
  for (const p of posts) for (const k of ['ad', 'heading', 'context', 'contextOnly', 'notFollowed', 'fallbackText']) assert.ok(!(k in p), k);
  assert.ok(!('dbg' in posts[0]));
  assert.deepEqual(posts[1].dbg, { hrefs: [] });
  const bare = ['- list [ref=1]', ...[10, 20, 30].map((r) => `  - listitem [ref=${r}]\n    - link "${'Only a link with a long enough name to count as text ' + r}" [ref=${r + 1}]`)].join('\n');
  const s2 = createFeedSession({ site: 'x', fetchFields: emptyFields });
  assert.equal((await s2.read(bare, 0)).posts.length, 0);   // no StaticText: not substantial, nothing to read
});
