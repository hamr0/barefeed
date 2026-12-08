// Run: node --test m0/test
// Ad-label and repost fixes, proven on the REAL saved LinkedIn trees (private, gitignored: m0/test/fixtures/).
// Without the fixtures the real-data tests skip with a message; the synthetic tests still run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTree, walk, findBlocks, adMarker, AD_RE, CONTEXT_RE, cleanAuthor, createSession, extractScreen, finalize } from '../extract.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const have = fs.existsSync(path.join(FIX, 'tree-screen1.txt'));
const skipReal = have ? false : 'fixtures missing: copy m0/out/linkedin/tree-screen*.txt into m0/test/fixtures/ (private data, gitignored)';
const tree = (n) => fs.readFileSync(path.join(FIX, `tree-screen${n}.txt`), 'utf8');
const noMeta = async (reqs) => reqs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null }));   // no DOM here: tree-only checks

test('ad label: real LinkedIn "Promoted by <company>" post is marked as an ad', { skip: skipReal }, () => {
  const block = findBlocks(parseTree(tree(1))).kids.find((b) => b.ref === '1598');
  assert.ok(block, 'fixture block 1598 (Marga Buijs, Promoted by Cellnex) not found');
  assert.match(adMarker(block) || '', /^Promoted by/);
});

test('ad label: finalize drops the promoted post, keeps the others', { skip: skipReal }, async () => {
  const sess = createSession(); let all = [];
  for (let s = 0; s < 4; s++) all = all.concat((await extractScreen(tree(s), noMeta, 'linkedin', s, sess)).items);
  const { kept, ads } = finalize(all, sess);
  assert.equal(ads.length, 1);
  assert.ok(!kept.some((i) => i.ref === '1598'));
});

test('ad label: wording inside sentences is not an ad; real labels are', () => {
  for (const ok of ['Promoted', 'Promoted by Cellnex Telecom', 'Promoted by', 'Sponsored', 'Ad', 'Advertisement', 'Suggested', 'Gesponsord', 'Gepromoot', 'Advertentie', 'Voorgesteld']) assert.ok(AD_RE.test(ok), ok);
  for (const no of ['Our ad campaign worked', 'I was promoted to director', 'Promoted to Director today', 'Ad hoc meeting notes', 'This post is not sponsored by anyone', 'Suggested reading for the weekend']) assert.ok(!AD_RE.test(no), no);
});

test('repost: real "Nishant Jaju reposted this" keeps the reposted content and records the context', { skip: skipReal }, async () => {
  const { items } = await extractScreen(tree(1), noMeta, 'linkedin', 1, new Set());
  const it = items.find((i) => i.ref === '1482');
  assert.ok(it, 'fixture block 1482 not found');
  assert.equal(it.context, 'Nishant Jaju reposted this');
  assert.match(it.text, /1Staff Global Private Limited/);
  assert.doesNotMatch(it.text, /reposted this/);
});

test('repost: a header-only block merges into the post it introduces', async () => {
  const post = (r, txt) => [`  - listitem [ref=${r}]`, `    - StaticText "${txt}" [ref=${r + 1}]`, `    - link "Author ${r}" [ref=${r + 2}]`];
  const t = ['- list [ref=1]',
    ...post(10, 'First ordinary post, long enough to count as a block'), ...post(20, 'Second ordinary post, long enough to count as a block'),
    '  - listitem [ref=40]', '    - link "Patricia Alexandra" [ref=41]', '    - StaticText "Patricia Alexandra Longname-Example likes this" [ref=42]',
    ...post(50, 'The post Patricia likes, long enough to be a block of its own')].join('\n');
  const { kept } = finalize((await extractScreen(t, noMeta, 'x', 0, new Set())).items);
  assert.equal(kept.length, 3);
  const liked = kept.find((i) => /The post Patricia likes/.test(i.text));
  assert.equal(liked.context, 'Patricia Alexandra Longname-Example likes this');
  assert.ok(!kept.some((i) => /likes this$/.test(i.text)));
});

// ---------- layered feed detection ----------
const haveReddit = fs.existsSync(path.join(FIX, 'reddit', 'tree-screen0.txt'));
const skipReddit = haveReddit ? false : 'fixtures missing: copy m0/out/reddit/tree-screen*.txt into m0/test/fixtures/reddit/ (private data, gitignored)';
const rtree = (n) => fs.readFileSync(path.join(FIX, 'reddit', `tree-screen${n}.txt`), 'utf8');
const metaWith = (extra = () => ({})) => async (reqs) => reqs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null, ...extra(r) }));

test('layers: real Reddit trees use the article labels, one block per outermost article in main', { skip: skipReddit }, async () => {
  for (let s = 0; s < 4; s++) {
    const root = parseTree(rtree(s));
    let main = null; walk(root, (n) => { if (!main && n.role === 'main') main = n; });
    let want = 0;
    const rec = (n) => { if (n.role === 'complementary') return; if (n.role === 'article') { want++; return; } n.children.forEach(rec); };
    rec(main);
    const f = findBlocks(root);
    assert.equal(f.layer, 'labels');
    assert.equal(f.kids.length, want, `screen ${s}`);
    assert.ok(want >= 20);
  }
});

test('layers: real LinkedIn trees are not labelled; growth picks container 180 (3 -> 5 kids)', { skip: skipReal }, async () => {
  const sess = createSession(); let all = [];
  for (let s = 0; s < 4; s++) {
    const f = findBlocks(parseTree(tree(s)));
    assert.notEqual(f.layer, 'labels');
    assert.ok(f.candidates.length <= 3);
    all = all.concat((await extractScreen(tree(s), noMeta, 'linkedin', s, sess)).items);
  }
  const { feed, kept } = finalize(all, sess);
  assert.equal(feed.layer, 'growth');
  assert.equal(feed.container, '180');
  assert.equal(feed.grew['180'], 2);
  assert.ok(kept.every((i) => i.container === '180'));
});

// synthetic page: list(ref) of n post items, each substantial (>=40 chars + a link)
const items = (base, n, tag) => Array.from({ length: n }, (_, k) => {
  const r = base + k * 10;
  return [`      - listitem [ref=${r}]`, `        - StaticText "${tag} number ${k}: long enough text to count as a substantial block" [ref=${r + 1}]`, `        - link "${tag} author ${k}" [ref=${r + 2}]`];
}).flat();
const page = (mainN, sideN, sideRole = 'complementary') => ['- main [ref=1]', '  - list [ref=2]', ...items(100, mainN, 'Main'), `- ${sideRole} [ref=3]`, '  - list [ref=4]', ...items(500, sideN, 'Side')].join('\n');

test('growth: a sidebar list that never changes is dropped even though it was fetched', async () => {
  const sess = createSession(); let all = [];
  // sidebar is NOT a landmark here (as on LinkedIn), so only growth can tell them apart
  const t0 = ['- main [ref=1]', '  - list [ref=2]', ...items(100, 3, 'Main'), '  - list [ref=4]', ...items(500, 3, 'Side')].join('\n');
  const t1 = ['- main [ref=1]', '  - list [ref=2]', ...items(100, 5, 'Main'), '  - list [ref=4]', ...items(500, 3, 'Side')].join('\n');
  all = all.concat((await extractScreen(t0, metaWith(), 'x', 0, sess)).items, (await extractScreen(t1, metaWith(), 'x', 1, sess)).items);
  assert.ok(all.some((i) => /Side number/.test(i.text)), 'sidebar items were fetched');
  const { kept, feed } = finalize(all, sess);
  assert.equal(feed.layer, 'growth');
  assert.equal(feed.container, '2');
  assert.deepEqual(feed.grew, { 2: 2, 4: 0 });
  assert.equal(kept.length, 5);
  assert.ok(!kept.some((i) => /Side number/.test(i.text)));
});

test('repeat: a candidate inside complementary is never chosen, even when it scores higher', () => {
  for (const role of ['complementary', 'navigation', 'banner', 'contentinfo', 'search']) {
    const f = findBlocks(parseTree(page(3, 6, role)));
    assert.equal(f.layer, 'repeat');
    assert.equal(f.container, '2', role);
    assert.ok(f.candidates.every((c) => c.ref !== '4'));
  }
});

test('labels: feed role wins; nested article is not a block; articles inside complementary do not count', () => {
  const art = (r, nested) => [`  - article [ref=${r}]`, `    - StaticText "post ${r}" [ref=${r + 1}]`, ...(nested ? [`    - article [ref=${r + 5}]`, `      - StaticText "quoted" [ref=${r + 6}]`] : [])];
  const t = ['- main [ref=1]', ...art(10, true), ...art(20), ...art(30), '- complementary [ref=90]', ...art(100), ...art(110), ...art(120), ...art(130)].join('\n');
  const f = findBlocks(parseTree(t));
  assert.equal(f.layer, 'labels');
  assert.deepEqual(f.kids.map((k) => k.ref), ['10', '20', '30']);
  const feed = ['- feed [ref=7]', '  - generic [ref=8]', '  - generic [ref=9]', '  - generic [ref=11]'].join('\n');
  const g = findBlocks(parseTree(feed));
  assert.equal(g.layer, 'labels'); assert.equal(g.container, '7'); assert.equal(g.kids.length, 3);
});

test('column check: an item outside the majority column is dropped and reported', async () => {
  const t = ['- list [ref=1]', ...items(10, 4, 'Col')].join('\n');
  const geo = (r) => (r.ref === '30' ? { x: 900, w: 300 } : { x: 300 + (r.ref === '20' ? 10 : 0), w: 600 });
  const sess = createSession();
  const { items: its } = await extractScreen(t, metaWith(geo), 'x', 0, sess);
  its.push({ ...its[0], ref: '999', text: 'not rendered', link: null, link_kind: null, w: 0, x: 0 });
  const { kept, dropped_offcolumn } = finalize(its, sess);
  assert.equal(kept.length, 4);
  assert.ok(kept.some((i) => i.ref === '999'), 'w==0 kept');
  assert.ok(!kept.some((i) => i.ref === '30'));
  assert.equal(dropped_offcolumn.length, 1);
  assert.match(dropped_offcolumn[0].text, /^Col number 2/);
  assert.ok(dropped_offcolumn[0].text.length <= 60);
});

test('context: "Followed by <name>" is a social-context header; ordinary text is not', async () => {
  assert.ok(CONTEXT_RE.test('Followed by Avishek Ghoshal'));
  assert.ok(CONTEXT_RE.test('Gevolgd door Jan Jansen'));
  assert.ok(!CONTEXT_RE.test('Followed by'));
  const t = ['- list [ref=1]', ...items(10, 3, 'P').map((l) => l)].join('\n').replace('StaticText "P number 0: long enough text to count as a substantial block" [ref=11]', 'StaticText "Followed by Avishek Ghoshal" [ref=11]\n        - StaticText "Body text of the post that is long enough to be substantial" [ref=15]');
  const { items: its } = await extractScreen(t, metaWith(), 'x', 0, new Set());
  const it = its.find((i) => i.ref === '10');
  assert.equal(it.context, 'Followed by Avishek Ghoshal');
  assert.doesNotMatch(it.text, /Followed by/);
});

test('author: "View X\u2019s profile" aria-labels are reduced to the bare name', async () => {
  assert.equal(cleanAuthor('View Avishek Ghoshal\u2019s profile'), 'Avishek Ghoshal');
  assert.equal(cleanAuthor("View Jane O'Neil's profile"), "Jane O'Neil");
  assert.equal(cleanAuthor('Plain Name'), 'Plain Name');
  assert.equal(cleanAuthor(null), null);
  const t = ['- list [ref=1]', ...items(10, 3, 'P')].join('\n');
  const { items: its } = await extractScreen(t, metaWith(() => ({ author: 'View Avishek Ghoshal\u2019s profile' })), 'x', 0, new Set());
  assert.equal(its[0].author, 'Avishek Ghoshal');
});

// ---------- round 2: odd-one-out, time, split context, author suffixes, view ----------
import { relTime, detectView } from '../extract.mjs';
const blk = (r, head, txt, extra = []) => [`  - listitem [ref=${r}]`, ...(head ? [`    - heading "${head}" [level=2] [ref=${r + 1}]`] : []), `    - StaticText "${txt}" [ref=${r + 2}]`, `    - link "Author ${r}" [ref=${r + 3}]`, ...extra];
test('odd one out: block lacking the shared heading is dropped and reported', async () => {
  const t = ['- list [ref=1]', ...blk(10, 'Post', 'First ordinary post, long enough to count as a block'), ...blk(20, 'Post', 'Second ordinary post, long enough to count as a block'),
    ...blk(30, null, 'A promo block with no heading but enough text to count'), ...blk(40, 'Post', 'Third ordinary post, long enough to count as a block')].join('\n');
  const { kept, dropped_unlabelled } = finalize((await extractScreen(t, noMeta, 'x', 0, new Set())).items);
  assert.equal(kept.length, 3);
  assert.equal(dropped_unlabelled.length, 1);
  assert.match(dropped_unlabelled[0].text, /^A promo block/);
});
test('odd one out: no shared heading means nothing dropped', async () => {
  const t = ['- list [ref=1]', ...blk(10, 'A', 'First ordinary post, long enough to count as a block'), ...blk(20, 'B', 'Second ordinary post, long enough to count as a block'),
    ...blk(30, null, 'Third ordinary post, long enough to count as a block')].join('\n');
  const r = finalize((await extractScreen(t, noMeta, 'x', 0, new Set())).items);
  assert.equal(r.kept.length, 3); assert.equal(r.dropped_unlabelled.length, 0);
});
test('relTime: link short names and month-day forms', () => {
  const b = (name, role = 'link') => parseTree(`- article [ref=1]\n  - ${role} "${name}" [ref=2]`);
  assert.ok(Math.abs(Date.now() - 9 * 3600e3 - Date.parse(relTime(b('9h')).approx)) < 5000);
  assert.ok(relTime(b('3d')));
  assert.equal(relTime(b('5 comments')), null);
  const d = Date.parse(relTime(b('Dec 5')).approx), d2 = Date.parse(relTime(b('5 dec.')).approx);
  assert.equal(d, d2); assert.ok(d <= Date.now());
  assert.ok(Date.parse(relTime(b('Dec 31')).approx) <= Date.now());   // future day -> last year
});
test('context: split "Followed by" leaf + sibling profile link', async () => {
  const t = ['- list [ref=1]', ...blk(10, 'Post', 'First ordinary post, long enough to count as a block'), ...blk(20, 'Post', 'Second ordinary post, long enough to count as a block'),
    ...blk(30, 'Post', 'Third post with a split header, long enough to count', ['    - paragraph [ref=40]', '      - StaticText "Followed by" [ref=41]', '      - link "View Dr. Jane Doe’s profile" [ref=42]', '        - StaticText "Dr. Jane Doe" [ref=43]'])].join('\n');
  const { items } = await extractScreen(t, noMeta, 'x', 0, new Set());
  const it = items.find((i) => i.ref === '30');
  assert.equal(it.context, 'Followed by Dr. Jane Doe');
  assert.doesNotMatch(it.text, /Followed by|Jane Doe/);
});
test('cleanAuthor strips degree, following and badge suffixes', () => {
  for (const [a, e] of [['Jane Doe • 1st', 'Jane Doe'], ['Jane Doe • 3rd+', 'Jane Doe'], ['Jane Doe · 2nd', 'Jane Doe'], ['Jane Doe • Following', 'Jane Doe'], ['Jane Doe Verified', 'Jane Doe'], ['Jane Doe Premium • 1st', 'Jane Doe'], ['View Jane Doe’s profile', 'Jane Doe'], ['Premium Bob', 'Premium Bob']]) assert.equal(cleanAuthor(a), e, a);
});
test('detectView: selected tab, feed-view control, unlabelled', () => {
  assert.deepEqual(detectView('- tablist [ref=1]\n  - tab "For youFor you" [selected] [ref=2]\n    - StaticText "For you" [ref=3]\n  - tab "Following" [ref=4]'), { label: 'For you', via: 'tab', algorithmic: true });
  assert.deepEqual(detectView('- button "Select feed view: Most relevant first" [expanded=false] [ref=2]'), { label: 'Most relevant first', via: 'control', algorithmic: true });
  assert.equal(detectView('- tab "Following" [selected] [ref=2]\n  - StaticText "Following" [ref=3]').algorithmic, false);
  assert.equal(detectView('- button "Hello" [ref=2]'), null);
});

// ---------- findViewSwitch / findMenuChoice ----------
import { findViewSwitch, findMenuChoice } from '../extract.mjs';
const viewFx = (f) => path.join(FIX, 'views', f);
const skipView = (f) => fs.existsSync(viewFx(f)) ? false : `fixture missing: m0/test/fixtures/views/${f}`;
test('findViewSwitch: real X tree -> Following tab', { skip: skipView('x.txt') }, () => {
  assert.deepEqual(findViewSwitch(fs.readFileSync(viewFx('x.txt'), 'utf8')), { ref: '73', label: 'Following', kind: 'tab' });
});
test('findViewSwitch: real Reddit tree -> Following tab', { skip: skipView('reddit.txt') }, () => {
  const r = findViewSwitch(fs.readFileSync(viewFx('reddit.txt'), 'utf8'));
  assert.equal(r.kind, 'tab'); assert.equal(r.label, 'Following');
});
test('findViewSwitch: real LinkedIn tree -> feed view menu button', { skip: skipView('linkedin.txt') }, () => {
  const r = findViewSwitch(fs.readFileSync(viewFx('linkedin.txt'), 'utf8'));
  assert.equal(r.kind, 'menu'); assert.equal(r.ref, '264'); assert.match(r.label, /^Select feed view/);
});
test('findViewSwitch: null when already chronological or only engagement buttons exist', () => {
  assert.equal(findViewSwitch('- tablist [ref=1]\n  - tab "For you" [ref=2]\n  - tab "Following" [selected] [ref=3]'), null);
  assert.equal(findViewSwitch('- tablist [ref=1]\n  - tab "For you" [selected] [ref=2]\n  - button "Follow" [ref=3]'), null);
});
test('findMenuChoice: picks "Most recent first"; never a Follow/Like button', () => {
  const menu = '- button "Follow" [ref=1]\n- menu [ref=2]\n  - menuitem "Most relevant first" [ref=3]\n  - menuitem "Most recent first" [ref=4]';
  assert.equal(findMenuChoice(menu), '4');
  assert.equal(findMenuChoice('- button "Follow" [ref=1]\n- button "Like" [ref=2]\n- button "Recent posts to follow" [ref=3]'), null);
});

test('cleanAuthor strips company/page view prefixes', () => {
  for (const [a, e] of [['View company: Acme BV', 'Acme BV'], ['View page: Foo', 'Foo'], ['Bekijk bedrijf: Bar', 'Bar']]) assert.equal(cleanAuthor(a), e, a);
});

import { findSortTab } from '../extract.mjs';
test('findSortTab: selected tab with popup (X Following) -> ref 73; plain selected tab -> null', () => {
  const x = '- tablist [ref=70]\n  - tab "For youFor you" [ref=71]\n  - tab "FollowingFollowing" [expanded=false, selected] [ref=73]';
  assert.deepEqual(findSortTab(x), { ref: '73', label: 'Following' });
  assert.equal(findSortTab('- tab "For youFor you" [selected] [ref=67]'), null);
});

// ---------- "New" choice and open-menu children (Reddit "Sort by: Best" menu) ----------
import { menuNamesSeen } from '../extract.mjs';
test('findMenuChoice: accepts exactly "New"/"Nieuw", not "News" or "Newest first" prefixes of other words', () => {
  assert.equal(findMenuChoice('- menu "Sort by" [ref=1]\n  - menuitem "Best" [ref=2]\n  - menuitem "New" [ref=3]\n  - menuitem "Top" [ref=4]'), '3');
  assert.equal(findMenuChoice('- listbox [ref=1]\n  - option "Nieuw" [ref=2]'), '2');
  assert.equal(findMenuChoice('- button "Sort by: Best" [ref=1]\n- link "News" [ref=2]\n- link "New posts" [ref=3]'), null);
  assert.equal(findMenuChoice('- generic "New" [ref=1]\n- menuitem "New" [ref=2]'), '2');   // menu roles preferred
});
test('menuNamesSeen: lists children of an open menu/listbox, capped at 20', () => {
  const kids = Array.from({ length: 25 }, (_, i) => `  - generic "Choice ${i}" [ref=${i + 10}]`).join('\n');
  const names = menuNamesSeen('- menu "Sort by" [ref=1]\n' + kids);
  assert.equal(names.length, 20);
  assert.ok(names.some((n) => n.includes('Choice 0')));
  assert.ok(menuNamesSeen('- listbox [ref=1]\n  - generic "Hot" [ref=2]').some((n) => n.includes('Hot')));
});
