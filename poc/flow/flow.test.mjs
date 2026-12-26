// Pure tests of the self-check scorer, the picker, the gate and the lookup release logic. No browser, no fixtures.
//   node --test poc/flow/flow.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { selfCheck, gate, sectionShaped } from './selfcheck.mjs';
import { scoreAll, wholePick, fieldPick, decide } from './pick.mjs';
import { keyOf, newTable, visit } from './lookup.mjs';
import { spearman, ranks } from './stats.mjs';
import { CFG } from './config.mjs';

const W = (i) => 'abcdefghijklmnopqrstuvwxyz'[(i - 1) % 26].repeat(3) + 'qrst'[i % 4] + 'zyxwvu'[i % 6];   // letters only: digits are masked
const TXT = (i) => `${W(i)} ${W(i + 3)} ${W(i + 7)}\n${W(i)} ${W(i + 5)} ${W(i + 9)} ${W(i + 11)} ${W(i + 13)} ${W(i + 17)}`;   // no shared words: not a template
const post = (i, o = {}) => ({ author: null, text: TXT(i), images: [], videos: [], link: `https://site.test/post/${i}-slug-${W(i)}`, link_kind: 'post', time: null, time_text: null, ...o });
const many = (n, f = (i) => ({})) => Array.from({ length: n }, (_, i) => post(i + 1, f(i + 1)));

test('chrome: a digit-masked line in >= 60% of posts is page furniture', () => {
  const posts = many(10, (i) => ({ text: `Headline ${W(i)} unique\n${i} comments\nShare` }));
  const c = selfCheck(posts);
  assert.equal(c.facts.leakShare, 1);
  assert.equal(c.fields.chrome, 0);
  const clean = selfCheck(many(10));
  assert.equal(clean.facts.leakShare, 0);
  assert.equal(clean.fields.chrome, 1);
});

test('link: shared and section-shaped links are not own links', () => {
  const shared = selfCheck(many(10, () => ({ link: 'https://site.test/news/' })));
  assert.ok(shared.fields.link < 0.1);
  const profile = selfCheck(many(10, (i) => ({ link: `https://x.test/user${i === 1 ? 'a' : 'b'}${'abcdefghij'[i - 1]}` })));
  assert.equal(profile.fields.link, 0, 'one bare word = profile page');
  assert.ok(sectionShaped('https://site.test/r/python'));
  assert.ok(!sectionShaped('https://site.test/item?id=123'));
  assert.ok(!sectionShaped('https://site.test/2026/12/a-post'));
  assert.equal(selfCheck(many(10)).fields.link, 1);
});

test('author: one repeated value on a multi-author page is a category; a single-author page may repeat', () => {
  const cat = selfCheck(many(10, () => ({ author: 'r/technology' })), { meta: { host: 'www.reddit.com', siteName: 'Reddit', title: 'Reddit', author: '' } });
  assert.equal(cat.facts.authorCategory, true);
  assert.equal(cat.fields.author, 0);
  assert.equal(gate(cat).checks.author, false);
  const single = selfCheck(many(10, () => ({ author: 'Sample Writer' })), { meta: { host: 'samplewriter.test', siteName: '', title: 'Sample Writer', author: '' } });
  assert.equal(single.facts.authorCategory, false);
  assert.equal(single.fields.author, 1);
  const names = selfCheck(many(10, (i) => ({ author: `Person ${String.fromCharCode(64 + i)}` })));
  assert.equal(names.fields.author, 1);
  assert.equal(selfCheck(many(10)).fields.author, null, 'no author shown: the check does not apply');
});

test('media: placeholders, small pictures and one picture in many posts are not real', () => {
  const big = new Set();
  const posts = many(10, (i) => ({ images: [`https://cdn.test/img/photo-${i}-abcdefgh.jpg`] }));
  posts.forEach((p) => big.add(p.images[0].replace(/.*\//, '')));
  const real = selfCheck(posts, { bigKeys: new Set(posts.map((p) => 'img|' + p.images[0].split('-').pop().replace('.jpg', '')).concat(posts.map((p) => 'cdn.test' + new URL(p.images[0]).pathname))) });
  assert.equal(real.facts.withMedia, 10);
  const same = selfCheck(many(10, () => ({ images: ['https://cdn.test/img/logo-aaaaaaaa.png'] })));
  assert.equal(same.facts.realMedia, 0, 'the same picture in every post');
  const ph = selfCheck(many(5, (i) => ({ images: [`https://cdn.test/placeholder-${i}.gif`] })));
  assert.equal(ph.facts.realMedia, 0);
  const dup = selfCheck(many(5, (i) => ({ images: [`https://cdn.test/a/pic-${i}-12345678.jpg?w=100`, `https://cdn.test/a/pic-${i}-12345678.jpg?w=800`] })));
  assert.equal(dup.facts.dupMedia, 5, 'one picture in two sizes');
});

test('count and shape', () => {
  assert.equal(selfCheck(many(20), { countRef: 20 }).fields.count, 1);
  assert.equal(selfCheck(many(20), { countRef: 22 }).fields.count, 1);
  assert.equal(selfCheck(many(20), { countRef: 60 }).fields.count, 0);
  const merged = many(10, (i) => ({ text: i <= 3 ? 'x'.repeat(2000) : 'short text of normal size here' }));
  assert.ok(selfCheck(merged).fields.shape < 1);
  assert.equal(selfCheck([]).total, 0);
});

test('gate lists every failed check', () => {
  const g = gate(selfCheck(many(2)));
  assert.ok(g.failed.includes('posts'));
  const bad = gate(selfCheck(many(10, () => ({ link: 'https://site.test/news/' }))));
  assert.deepEqual(bad.failed, ['link']);
  assert.equal(gate(selfCheck(many(10))).pass, true);
});

// ---- picker
const input = (cands, extra = {}) => ({
  base: 'https://site.test/', route: 4, meta: { siteName: '', title: '', author: '', host: 'site.test' },
  parts: Object.fromEntries(['T', 'D', 'C'].map((k) => [k, { items: [], bigPics: [], conf: { c: null } }])),
  feed: { advertised: false, cached: false, items: [], posts: [] }, hrefs: [],
  cands: Object.fromEntries(Object.entries(cands).map(([id, posts]) => [id, { finder: id[0], reader: 'x', posts }])), ...extra,
});

test('field pick: each field from the candidate with the best page-level score, aligned by link', () => {
  const good = many(10, (i) => ({ author: `Person ${String.fromCharCode(64 + i)}` }));
  const cat = many(10, (i) => ({ author: 'Section', link: `https://site.test/post/${i}-slug-${W(i)}` }));
  const noAuthorBadLink = many(10, (i) => ({ link: 'https://site.test/news/', text: TXT(i) }));
  const s = scoreAll(input({ Dcur: good, Dcmp: cat, Tcur: noAuthorBadLink }));
  const fp = fieldPick(s);
  assert.equal(fp.source.author, 'Dcur');
  assert.equal(fp.source.link, 'Dcur');
  assert.equal(fp.posts[2].author, 'Person C');
  assert.match(fp.posts[2].link, /post\/3-/);
});

test('field pick: whole pick is the best total', () => {
  const s = scoreAll(input({ Dcur: many(10, () => ({ link: 'https://site.test/news/' })), Dcmp: many(10) }));
  assert.equal(wholePick(s).id, 'Dcmp');
});

test('decide: publish, then feed, then readability, then cannot-read, each with its failed checks', () => {
  const ok = decide(input({ Dcur: many(10) }), scoreAll(input({ Dcur: many(10) })));
  assert.equal(ok.outcome, 'publish');
  const badCands = { Dcur: many(10, () => ({ link: 'https://site.test/news/' })) };
  const withFeed = input(badCands, { feed: { advertised: true, cached: true, items: [], posts: [post(1)] } });
  const f = decide(withFeed, scoreAll(withFeed));
  assert.equal(f.outcome, 'feed'); assert.deepEqual(f.failed, ['link']);
  const single = input({ Dcur: [post(1)] }, { meta: { siteName: '', title: '', author: '', host: 'x', ogType: 'article' } });
  assert.equal(decide(single, scoreAll(single)).outcome, 'readability');
  const hopeless = input(badCands);
  hopeless.parts.D.conf.c = 10;
  const h = decide(hopeless, scoreAll(hopeless));
  assert.equal(h.outcome, 'cannot-read');
  assert.ok(h.failed.includes('link') && h.stats.n === 10);
});

// ---- lookup
test('keyOf: domain + path pattern, ids replaced', () => {
  assert.equal(keyOf('https://www.reddit.com/'), 'reddit.com/');
  assert.equal(keyOf('https://news.site.test/r/python/comments/1abc23/some-long-slug-here/'), 'news.site.test/r/python/comments');
  assert.equal(keyOf('https://a.test/item/123456'), 'a.test/item');
  assert.equal(keyOf('https://a.test/news'), 'a.test/news');
});

test('lookup: store, reuse (search skipped), release and re-decide when the page changes', () => {
  const table = newTable(), key = 'site.test/';
  const A = input({ Dcur: many(10), Dcmp: many(10, () => ({ link: 'https://site.test/news/' })), Tcur: many(10, () => ({ text: 'x' })) });
  const r1 = visit(table, key, A, { now: 'd1' });
  assert.equal(r1.event, 'store'); assert.equal(r1.runs, 3);
  assert.deepEqual(table[key].choice.ids, ['Dcur']);
  const r2 = visit(table, key, A, { now: 'd2' });
  assert.equal(r2.event, 'reuse'); assert.equal(r2.runs, 1, 'only the stored candidate ran'); assert.equal(r2.all, 3);
  // redesign: the stored candidate now reads junk (shared link everywhere), another one is fine
  const B = input({ Dcur: many(10, () => ({ link: 'https://site.test/news/' })), Dcmp: many(10), Tcur: many(10, () => ({ text: 'x' })) });
  const r3 = visit(table, key, B, { now: 'd3' });
  assert.equal(r3.event, 're-decide'); assert.deepEqual(table[key].choice.ids, ['Dcmp']);
  assert.deepEqual(r3.events.map((e) => e.event), ['release', 're-decide']);
  assert.equal(table[key].failures.length, 1); assert.match(table[key].failures[0].reason, /gate failed: link/);
  assert.deepEqual(table[key].history.map((h) => h.event), ['store', 'reuse', 'release', 're-decide']);
  assert.equal(visit(table, key, B, { now: 'd4' }).event, 'reuse', 'the new default is reused');
});

test('lookup: nothing publishable -> fallback, failure recorded, nothing stored; a small score drop within the margin keeps the choice', () => {
  const table = newTable();
  const bad = input({ Dcur: many(10, () => ({ link: 'https://site.test/news/' })) });
  const r = visit(table, 'k/', bad, { now: 'd' });
  assert.equal(r.event, 'fallback'); assert.equal(table['k/'].choice, null); assert.deepEqual(table['k/'].failures[0].failed, ['link']);
  const good = input({ Dcur: many(10) });
  assert.equal(visit(table, 'k/', good, { now: 'd' }).event, 'store', 'the next visit searches again and stores');
  const stricter = { ...CFG, lookup: { margin: 0.1, floorTotal: 1.1 } };   // floor above any score: only "stored - margin" can keep the choice
  assert.equal(visit(table, 'k/', good, { now: 'd', cfg: stricter }).event, 'reuse');
  table['k/'].scores.total = 1.5;   // stored far above anything reachable
  assert.equal(visit(table, 'k/', good, { now: 'd', cfg: stricter }).event, 're-decide');
});

test('stats: spearman', () => {
  assert.deepEqual(ranks([3, 1, 1, 2]), [4, 1.5, 1.5, 3]);
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  assert.equal(spearman([1, 2], [1, 2]), null);
  assert.equal(spearman([1, 1, 1], [1, 2, 3]), null);
});

// ---- round 2 judge fixes
const cfgWith = (fix) => ({ ...CFG, fix: { ...CFG.fix, ...fix } });

test('template line: a "title" with the same token-class signature in most posts is chrome and no clean title', () => {
  const NAMES = ['alice', 'bobby', 'carol', 'dmitri', 'erika', 'franz', 'gwen', 'hiro', 'ines', 'jonas'];
  const posts = many(10, (i) => ({ text: `${i} points by ${NAMES[i - 1]} ${i + 2} minutes ago | past | discuss\n${W(i)} ${W(i + 5)} ${W(i + 9)} ${W(i + 11)} ${W(i + 13)}` }));
  const on = selfCheck(posts, {}, cfgWith({ template: 1 })), off = selfCheck(posts, {}, cfgWith({ template: 0 }));
  assert.equal(off.facts.leakShare, 0, 'digits masked only: the varying names hide the template');
  assert.equal(on.facts.leakShare, 1);
  assert.equal(on.facts.titleTemplate, 1);
  assert.equal(on.fields.title, 0);
  assert.equal(on.fields.chrome, 0);
  const clean = selfCheck(many(10), {}, cfgWith({ template: 1 }));
  assert.equal(clean.facts.leakShare, 0);
  assert.equal(clean.facts.titleTemplate, 0);
});

test('media: judged by declared size and URL shape, not by the size rendered while loading', () => {
  const lazy = many(10, (i) => ({ images: [`https://cdn.test/img/photo-${W(i)}${W(i + 1)}.jpg?w=800`] }));
  const empty = new Set();   // nothing was rendered big: the old rule called every picture small
  assert.equal(selfCheck(lazy, { bigKeys: empty }, cfgWith({ media: 0 })).facts.realMedia, 0);
  assert.equal(selfCheck(lazy, { bigKeys: empty }, cfgWith({ media: 1 })).facts.realMedia, 10);
  const tiny = many(5, (i) => ({ images: [`https://cdn.test/a/pic-${W(i)}${W(i + 1)}.jpg?w=48`] }));
  assert.equal(selfCheck(tiny, {}, cfgWith({ media: 1 })).facts.realMedia, 0, 'declared 48 px');
  const data = many(5, (i) => ({ images: [`data:image/gif;base64,R0lGOD${i}`] }));
  assert.equal(selfCheck(data, {}, cfgWith({ media: 1 })).facts.realMedia, 0);
  assert.equal(selfCheck(many(5, (i) => ({ images: [`https://cdn.test/avatar/u${W(i)}${W(i + 1)}.jpg`] })), {}, cfgWith({ media: 1 })).facts.realMedia, 0, 'icon-like name');
  assert.equal(selfCheck(many(5, (i) => ({ images: [`https://cdn.test/x/${i}/null`] })), {}, cfgWith({ junk: 1 })).facts.realMedia, 0, 'script bug URL');
  // posts that show media on the page: fewer pictures than the page shows is a coverage loss, not a bonus
  const few = many(10, (i) => ({ images: i <= 2 ? [`https://cdn.test/img/photo-${W(i)}${W(i + 1)}.jpg?w=800`] : [] }));
  assert.ok(selfCheck(few, { mediaExpected: 10 }, cfgWith({ media: 1 })).fields.media <= 0.2 + 1e-9);
});

test('count: the controls count is a reference only; the candidate that came from it is not compared with it', () => {
  const inp = input({ Dcur: many(20), Ccmp: many(20) });
  inp.cinfo = { n: 20 };
  const on = scoreAll(inp, {}, cfgWith({ count: 1, noCcmp: 0 }));
  assert.equal(on.find((s) => s.id === 'Ccmp').check.fields.count, null);
  assert.equal(on.find((s) => s.id === 'Dcur').check.fields.count, 1);
  const off = scoreAll(inp, {}, cfgWith({ count: 0, noCcmp: 0 }));
  assert.equal(off.find((s) => s.id === 'Ccmp').check.fields.count, null, 'no reference at all in this input');
  inp.parts.C.conf.c = 20;
  assert.equal(scoreAll(inp, {}, cfgWith({ count: 0, noCcmp: 0 })).find((s) => s.id === 'Ccmp').check.fields.count, 1, 'round 1: compared with its own count');
});

test('Ccmp is not a candidate any more (the switch can bring it back)', () => {
  const inp = input({ Dcur: many(10), Ccmp: many(10) });
  assert.deepEqual(scoreAll(inp, {}, cfgWith({ noCcmp: 1 })).map((s) => s.id), ['Dcur']);
  assert.deepEqual(scoreAll(inp, {}, cfgWith({ noCcmp: 0 })).map((s) => s.id), ['Dcur', 'Ccmp']);
});

test('link: unique per post; a discussion page is not own when another candidate shows the same post with another link; off-site roots are not sections', () => {
  const dup = many(10, (i) => ({ link: i <= 2 ? 'https://site.test/post/same-one-here' : `https://site.test/post/${i}-slug-${W(i)}` }));
  assert.equal(selfCheck(dup, {}, cfgWith({ link: 1 })).facts.ownLink, 0.8);
  assert.equal(selfCheck(dup, {}, cfgWith({ link: 0 })).facts.ownLink, 1, 'round 1 tolerated a link on 2 of 10 posts');
  const article = many(10, (i) => ({ link: `https://other${i}.example/a/${W(i)}-story-page`, discussion: `https://news.test/item?id=${1000 + i}` }));
  const thread = article.map((p) => ({ ...p, link: p.discussion, discussion: null }));
  const inp = input({ Dcur: article, Dcmp: thread });
  const sc = scoreAll(inp, {}, cfgWith({ link: 1, noCcmp: 1 }));
  assert.equal(sc.find((s) => s.id === 'Dcur').check.facts.ownLink, 1);
  assert.equal(sc.find((s) => s.id === 'Dcmp').check.facts.discussionLinks, 10);
  assert.equal(sc.find((s) => s.id === 'Dcmp').check.fields.link, 0);
  const only = scoreAll(inp, {}, cfgWith({ link: 1 }), ['Dcmp']);
  assert.equal(only[0].check.facts.discussionLinks, 0, 'a lone stored candidate has no alternative to compare with');
  const roots = many(10, (i) => ({ link: `https://shop${W(i)}.example/` }));
  const meta = { meta: { host: 'news.test' } };
  assert.equal(selfCheck(roots, meta, cfgWith({ offsite: 0 })).fields.link, 0);
  assert.equal(selfCheck(roots, meta, cfgWith({ offsite: 1 })).fields.link, 1);
  assert.equal(selfCheck(many(10, (i) => ({ link: `https://news.test/${i % 2 ? 'a' : 'b'}${'cdefghijkl'[i]}` })), meta, cfgWith({ offsite: 1 })).fields.link, 0, 'on-site profile-shaped links stay sections');
});

test('whole pick: an answer under the minimum posts ranks below one with enough', () => {
  const s = scoreAll(input({ Dcur: many(1), Dcmp: many(10, () => ({ link: 'https://site.test/news/' })) }), {}, cfgWith({ smallLast: 1 }));
  s.find((x) => x.id === 'Dcur').check.total = 0.99; s.find((x) => x.id === 'Dcmp').check.total = 0.5;
  assert.equal(wholePick(s, cfgWith({ smallLast: 1 })).id, 'Dcmp');
  assert.equal(wholePick(s, cfgWith({ smallLast: 0 })).id, 'Dcur');
});
