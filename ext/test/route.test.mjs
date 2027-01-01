import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseRoute, fillIn, ROUTE_CONFIG } from '../lib/extract/route.mjs';
import { buildStats } from '../lib/extract/stats.mjs';
import { normPost, isNonPost, splitNonPosts } from '../lib/extract/normalize.mjs';

const post = (o = {}) => normPost({ author: 'a', time: '2026-12-08T10:00:00Z', text: 't', link: 'https://x.test/1', link_kind: 'post', ...o }, 3);
const many = (n, o) => Array.from({ length: n }, (_, i) => post({ link: `https://x.test/${i}`, ...(typeof o === 'function' ? o(i) : o) }));

test('config: share and weights are in one object', () => {
  assert.equal(ROUTE_CONFIG.treeShare, 0.5);
  assert.deepEqual(Object.keys(ROUTE_CONFIG.fill).sort(), ['author', 'postLink', 'profileLink', 'sharedLink', 'text', 'time']);
});

test('fill-in: own link 1, distinct profile link 0.3, shared link 0', () => {
  assert.equal(fillIn([post()]), 4);
  assert.equal(fillIn([post({ link_kind: 'author', link: 'https://x.test/u1' })]), 3.3);
  assert.equal(fillIn([post({ link_kind: 'author', link: 'https://x.test/u' }), post({ link_kind: 'author', link: 'https://x.test/u' })]), 6);
});

test('tree wins: enough items and more fields filled', () => {
  const r = chooseRoute({ tree: { posts: many(10) }, dom: { posts: many(10, { author: null }) }, domTop: 12 });
  assert.equal(r.route, 3);
  assert.match(r.reason, /tree kept 10 vs DOM top 12; fill-in tree 40\.00 > dom 30\.00/);
});

test('DOM wins: the tree finder keeps less than half of the DOM top', () => {
  const r = chooseRoute({ tree: { posts: many(4) }, dom: { posts: many(30, { author: null }) }, domTop: 30, domPath: 'ol#list' });
  assert.equal(r.route, 4);
  assert.match(r.reason, /tree kept 4 < 0\.5 x DOM top 30 \(ol#list\)/);
});

test('share edge: exactly half is enough; one less is not', () => {
  assert.equal(chooseRoute({ tree: { posts: many(5) }, dom: { posts: [] }, domTop: 10 }).route, 3);
  assert.equal(chooseRoute({ tree: { posts: many(4) }, dom: { posts: [] }, domTop: 10 }).route, 4);
});

test('a tie goes to the DOM finder; no tree posts goes to the DOM finder', () => {
  const r = chooseRoute({ tree: { posts: many(5) }, dom: { posts: many(5) }, domTop: 5 });
  assert.equal(r.route, 4);
  assert.match(r.reason, /fill-in tree 20\.00 <= dom 20\.00/);
  assert.equal(chooseRoute({ tree: { posts: [] }, dom: { posts: many(3) }, domTop: 3 }).route, 4);
});

test('non-posts do not count towards the fill-in', () => {
  const junk = { author: null, time: null, time_text: null, link: null, link_kind: null, text: 'Start a post' };
  assert.ok(isNonPost(post(junk)));
  const r = chooseRoute({ tree: { posts: [...many(5), ...many(5, junk)] }, dom: { posts: many(5, { author: null }) }, domTop: 10 });
  assert.equal(r.fill.tree, 20);
  assert.equal(r.route, 3);
});

test('stats: found, kept, field counts, dropped per filter', () => {
  const ps = [post(), post({ author: null, link: null, link_kind: null, images: ['https://x.test/i.jpg'] })];
  const s = buildStats({ route: { id: 4, reason: 'why' }, found: 5, posts: ps, dropped: { ads: 1, repost: 2 } });
  assert.deepEqual(s.route, { id: 4, name: 'dom', reason: 'why' });
  assert.equal(s.found, 5);
  assert.equal(s.kept, 2);
  assert.deepEqual(s.has, { author: 1, time: 2, text: 2, picture: 1, link: 1 });
  assert.deepEqual(s.dropped, { ads: 1, social: 0, notfollowed: 0, repost: 2, nonpost: 0, offcolumn: 0, unlabelled: 0 });
});

test('non-post notice among dated posts is dropped; a list where nothing has an author or time keeps its items', () => {
  const notice = post({ author: null, time: null, time_text: null, link: 'https://help.test/blue-check', text: "Update on X's blue checkmark" });
  const r = splitNonPosts([...many(5), notice]);
  assert.equal(r.posts.length, 5);
  assert.deepEqual(r.dropped, [notice]);
  const bare = many(6, { author: null, time: null });   // GitHub Trending: no author, no time on any item
  assert.equal(splitNonPosts(bare).posts.length, 6);
  assert.equal(splitNonPosts([...many(2), notice]).posts.length, 3);   // too short a list to judge
});

// Label cards: a topic or kicker laid out like a story is not a post; short real posts stay.
const bare = (text, o) => post({ author: null, time: null, time_text: null, text, ...o });
const stories = (n) => many(n, (i) => ({ author: null, time: null, text: `A full headline about story number ${i} of the day` }));
test('label cards are non-posts: "Topic: War", "Analysis by Name", a kicker over a section name, the label read again as the author', () => {
  const labels = [bare('Topic: War'), bare('Topic:\nAI'), bare('Analysis by Casey Sample'), bare('Analysis\nAustralian cricket'), bare('Topic: Cyber Crime', { author: 'Topic:Cyber Crime' }), bare('Analysis by Dummy Zedsample', { author: 'DAnalysis by Dummy Zedsample' })];
  for (const l of labels) { const r = splitNonPosts([...stories(6), l]); assert.equal(r.posts.length, 6, l.text); assert.deepEqual(r.dropped, [l]); }
});
test('label cards: a short text repeated across many posts is a label whatever its shape; the same text from different authors is not', () => {
  const rep = Array.from({ length: 4 }, (_, i) => bare('Live blog', { link: `https://x.test/l/${i}` }));
  assert.equal(splitNonPosts([...stories(8), ...rep]).posts.length, 8);
  const social = Array.from({ length: 4 }, (_, i) => post({ author: `user${i}`, text: 'lol same', link: `https://x.test/s/${i}` }));
  assert.equal(splitNonPosts([...stories(8), ...social]).posts.length, 12);
});
test('label cards: short real posts stay (an author, a time, a picture, a sentence, a headline, a repo with its description)', () => {
  const keep = [post({ author: 'alice', text: 'lol same' }), post({ author: 'bob', text: 'TIL' }), post({ author: 'carol', text: 'Update: fixed it' }),
    bare('Topic: War', { images: ['https://x.test/p.jpg'] }), bare('Sunset', { images: ['https://x.test/p.jpg'] }), bare('Topic: it works.'), bare('Clayton opens up on emotional debut'), bare('Live blog: the final hour'),
    post({ author: 'NASA', text: 'NASA Moon Base: The First Six Months' }), bare('k3s-io / k3s\nLightweight Kubernetes\nGo'), bare('Topic: War', { time: '2026-12-08T10:00:00Z' })];
  for (const k of keep) assert.equal(splitNonPosts([...stories(6), k]).posts.length, 7, k.text);
});

// The DOM container counts every row in it, the adverts and reposts too: the tree finder's share is of all it saw, not of what it kept.
test('a few rows, most of them reposts and adverts: the rows the tree finder dropped still count as seen', () => {
  const dom = { posts: many(2, { author: null }) };
  const r = chooseRoute({ tree: { posts: many(2), drops: { ads: 1, repost: 2 } }, dom, domTop: 5 });
  assert.equal(r.route, 3, r.reason);
  const few = chooseRoute({ tree: { posts: many(2), drops: { ads: 1 } }, dom, domTop: 30 });
  assert.deepEqual([few.route, /tree kept 2 \(saw 3\) < 0\.5 x DOM top 30/.test(few.reason)], [4, true], few.reason);
  // rows outside the feed's column are no rows of that container
  const beside = chooseRoute({ tree: { posts: many(2), drops: { ads: 1, offcolumn: 20 } }, dom, domTop: 30 });
  assert.equal(beside.route, 4, beside.reason);
});

// The finders are compared on the rows both read, not on their sums.
test('rows only one finder kept do not decide; a tie goes to the tree for a labelled timeline, or a DOM reading that missed most of it', () => {
  const tree = { posts: many(4), container: 'labels:articles' };
  const extra = many(3, (i) => ({ link: `https://x.test/card${i}` }));
  const r = chooseRoute({ tree, dom: { posts: [...many(4), ...extra] }, domTop: 7 });
  assert.equal(r.route, 3, r.reason);
  assert.deepEqual(r.fill, { tree: 16, dom: 16 });
  assert.equal(chooseRoute({ tree: { posts: many(4) }, dom: { posts: many(4) }, domTop: 4 }).route, 4, 'no labels: the DOM finder');
  assert.equal(chooseRoute({ tree: { posts: many(9) }, dom: { posts: many(3) }, domTop: 9 }).route, 3, 'the DOM finder read a third of them');
});

test('no row in common: the two lists are compared whole, and the fuller one is used', () => {
  const links = many(5, () => ({ author: null, time: null })).map((p, i) => ({ ...p, link: `https://help.test/page-${i}` }));
  const r = chooseRoute({ tree: { posts: many(3) }, dom: { posts: links }, domTop: 5 });
  assert.equal(r.route, 3, r.reason);
  // one full labelled post beside a longer list does not take its place
  const other = many(4).map((p, i) => ({ ...p, author: null, link: `https://y.test/${i}` }));
  assert.equal(chooseRoute({ tree: { posts: many(1) }, dom: { posts: other }, domTop: 2 }).route, 4);
});
