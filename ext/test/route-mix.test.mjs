// The route rule and what a post is known by, read through the real finders from two invented pages: a timeline that labels its
// rows (posts, reposts, adverts, promoted rows with a Follow button, a card that is no post) and a link list. One page load each:
// the list is filled again for every mix of rows and read by readPage.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bundle } from '../bundle.mjs';
import { namesOf } from '../lib/paper/store.mjs';
import { toStory, headline } from '../lib/paper/story.mjs';
import { splitNonPosts } from '../lib/extract/normalize.mjs';
import { runInPage, skipChromium } from './page.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// window.__read(mixes) -> for each mix (a list of row kinds) both finders' posts and the rule's choice
function reader() {
  execFileSync('node', [path.join(EXT, 'build.mjs')], { stdio: 'ignore' });
  const dir = fs.mkdtempSync(path.join(EXT, 'dist', 'mix-'));
  try {
    const entry = path.join(dir, 'entry.mjs');
    fs.writeFileSync(entry, `import { readPage } from '../../lib/extract/pipeline.mjs';
import { readFields } from '../../lib/extract/page-fields.mjs';
import { findShape, readShape } from '../../lib/extract/shape.mjs';
import { prune } from '../../vendor/prune.js';
import { formatTree } from '../../vendor/aria.js';
let top = 0;
async function read(mixes) {
  const out = [];
  for (const mix of mixes) {
    list.textContent = '';
    mix.forEach((kind, i) => list.insertAdjacentHTML('beforeend', row(i, kind)));
    globalThis.__bfAX = { base: top, keep: false };
    const snap = JSON.parse(axInPage()); top = snap.top;
    const page = await readPage({ site: 'demo', base: BASE, trees: [formatTree(prune(snap.tree, { mode: 'read' }))], fetchFields: readFields, readShape: async (o) => readShape(findShape, readFields, o) });
    out.push({ route: page.route.route, reason: page.route.reason, posts: page.posts, tree: page.tree.posts, dom: page.dom.posts });
  }
  return out;
}
globalThis.__read = read;
`);
    const ax = fs.readFileSync(path.join(EXT, 'vendor', 'ax-inpage.js'), 'utf8');
    return bundle(entry, { prologue: `function axInPage() {\nreturn ${ax}}` });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const lit = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
function readMixes(row, base, mixes) {
  const html = '<!doctype html><title>Home</title><body><main><div id="list"></div></main></body>';
  const js = `(async () => { globalThis.BASE = ${lit(base)}; (0, eval)(${lit(`var row = ${row};`)}); (0, eval)(${lit(reader())}); return globalThis.__read(${lit(mixes)}); })()`;
  return runInPage(html, js, { base });
}

// n rows from 3 (under that neither finder calls it a list) to 12, p of them posts (few, half, all), the rest all of one other kind or one of each in turn; `extra` rows are added to each
function mixesOf(others, extras) {
  const out = [];
  for (let n = 3; n <= 12; n++) for (const p of new Set([1, 2, 3, Math.ceil(n / 2), n].filter((p) => p <= n))) for (const kinds of p === n ? [[]] : [...others.map((k) => [k]), others]) {
    for (const extra of extras) {
      const rest = Array.from({ length: n - p }, (_, i) => kinds[i % kinds.length]), rows = [];
      for (let i = 0, posts = p; i < n; i++) rows.push(posts && (i % 2 === 0 || !rest.length) ? (posts--, 'post') : rest.length ? rest.shift() : (posts--, 'post'));
      out.push([...rows, ...extra]);
    }
  }
  return out;
}

const names = (posts) => posts.map((p) => namesOf(p));
const shares = (a, b) => a.some((n) => b.includes(n));
// every post of either reading has a row of the other that is known by one of its names
function unmatched(read, rows) {
  const tree = splitNonPosts(read.tree).posts, dom = splitNonPosts(read.dom).posts.filter((p) => p.author || p.time || p.time_text);
  // (under 4 rows the DOM finder calls nothing a list: there is nothing to hold the tree finder's posts against)
  const lone = (a, b) => (rows < 4 && !read.dom.length ? [] : a).filter((p) => !b.some((q) => shares(namesOf(p), namesOf(q)))).map((p) => p.link);
  return { tree: lone(tree, dom), dom: lone(dom, tree) };
}

// ---- the timeline ----
const TIMELINE = String.raw`function (i, kind) {
  const who = ['Ada Fern', 'Bo Quill', 'Cy Marsh', 'Di Stone', 'Ed Vale', 'Fay Brook'][i % 6], h = who.toLowerCase().replace(' ', '_');
  if (kind === 'card') return '<div class="cell"><a href="/i/game/77' + i + '"><span>Harbour Hawks against Quay Rovers, the late match of the evening</span></a></div>';
  const ctx = kind === 'repost' ? '<div><a href="/zed_pool">Zed Pool reposted</a></div>' : '';
  const mark = '<span>' + (kind === 'ad' ? 'Ad' : '') + '</span>';
  const follow = kind === 'promoted' ? '<button>Follow</button>' : '<button aria-label="More"></button>';
  const written = '<a href="https://s.example/w' + i + '"><span style="display:block">https://</span><span style="display:block">quay.example/tides/the-long-wa</span><span style="display:block">y-round</span><span style="display:block">…</span></a>';
  const card = '<div><a href="https://s.example/c' + i + '">A long card headline about the harbour, number ' + i + '</a></div>';
  return '<div class="cell"><article class="post">' + ctx + '<div><a href="/' + h + '"><img src="data:," width="40" height="40" alt=""></a></div>'
    + '<div><a href="/' + h + '"><span>' + who + '</span></a> <a href="/' + h + '"><span>@' + h + '</span></a> · <a href="/' + h + '/status/90' + i + '"><time datetime="2026-12-29T1' + (i % 10) + ':00:00Z">' + (i + 1) + 'h</time></a>' + mark + follow + '</div>'
    + '<div><span>Invented words number ' + i + ' about the harbour tide and the weather on the quay today.</span></div>'
    + '<div>' + (i % 3 === 1 ? written : '') + '</div><div>' + (i % 3 === 0 ? card : '') + '</div><div><button>Reply</button></div></article></div>';
}`;
const SOCIAL = 'https://social.test/home';

test('a timeline: the same reader and the same posts in every mix of posts, reposts, adverts and promoted rows', { skip: skipChromium }, () => {
  const mixes = mixesOf(['repost', 'ad', 'promoted'], [[], ['card', 'card']]);
  const reads = readMixes(TIMELINE, SOCIAL, mixes);
  const known = new Map();   // row number -> the names it was first read with
  const wrong = [];
  for (const [m, read] of reads.entries()) {
    const rows = mixes[m].flatMap((k, i) => (k === 'post' ? [i] : []));
    const posts = read.posts.filter((p) => p.author);   // the card is no post of the timeline
    const bad = [];
    if (read.route !== reads[0].route) bad.push(`route ${read.route}`);
    if (posts.length !== rows.length) bad.push(`${posts.length} posts for ${rows.length}`);
    else for (const [n, i] of rows.entries()) {
      const got = JSON.stringify(namesOf(posts[n]));
      if (!known.has(i)) known.set(i, got);
      else if (known.get(i) !== got) bad.push(`row ${i} known as something else`);
    }
    const u = unmatched(read, mixes[m].length);
    if (u.tree.length || u.dom.length) bad.push(`no name in common: ${u.tree.length} tree, ${u.dom.length} dom`);
    if (bad.length) wrong.push(`${mixes[m].join(',')}: ${bad.join('; ')}`);
  }
  assert.deepEqual([wrong.length, wrong.slice(0, 3)], [0, []], `${wrong.length} of ${mixes.length}`);
});

test('a timeline read by either finder: the writer, never the writer’s name as a headline, the address written out left to the link line', { skip: skipChromium }, () => {
  const [read] = readMixes(TIMELINE, SOCIAL, [['post', 'post', 'post', 'post', 'post', 'post', 'promoted']]);
  for (const finder of ['tree', 'dom']) {
    const posts = read[finder];
    assert.equal(posts.length, 6, `${finder}: the promoted row is left out`);
    for (const [i, p] of posts.entries()) {
      assert.ok(p.author, `${finder} ${i}: writer`);
      assert.match(p.link, /\/status\/90/, `${finder} ${i}: its own address`);
      assert.equal(headline(p, 'social.test').title, '', `${finder} ${i}: headline`);
      const said = toStory(p, { id: 's', source: 'x', pageHost: 'social.test' });
      assert.equal(said.blocks.filter((b) => b.t !== 'link').some((b) => /https:|quay\.example/.test(b.text)), false, `${finder} ${i}: ${JSON.stringify(said.blocks.map((b) => b.text))}`);
    }
  }
});

// ---- the link list ----
const LIST = String.raw`function (i, kind) {
  const who = ['ada', 'bo', 'cy', 'di', 'ed', 'fay'][i % 6], out = 'https://paper' + i + '.example/2026/a-story-' + i;
  const mark = '<span>' + (kind === 'ad' ? 'Sponsored' : '') + '</span>';
  return '<div class="cell"><article class="post"><div><h2><a href="' + out + '">A headline about the harbour and its tides, story ' + i + '</a></h2>' + mark + '</div>'
    + '<div><a href="/u/' + who + '"><span>' + who + '</span></a> to <a href="/c/harbour">harbour</a> <span title="Tuesday, December 29th, 2026 at 3:29:44 AM GMT+01:00">1 day ago</span></div>'
    + '<div><a href="' + out + '"><img src="data:," width="120" height="90" alt=""></a></div>'
    + '<div><a href="/post/55' + i + '">' + (i % 2 ? i + 2 + ' Comments' : String(i + 2)) + '</a></div></article></div>';
}`;

test('a link list: the same reader and the same posts in every mix of posts and adverts', { skip: skipChromium }, () => {
  const mixes = mixesOf(['ad'], [[]]);
  const reads = readMixes(LIST, 'https://links.test/', mixes);
  const wrong = [];
  for (const [m, read] of reads.entries()) {
    const rows = mixes[m].flatMap((k, i) => (k === 'post' ? [i] : []));
    const bad = [];
    // (under 4 rows the DOM finder calls nothing a list, so the tree finder's posts stand)
    if (read.route !== (mixes[m].length < 4 ? 3 : reads.at(-1).route)) bad.push(`route ${read.route}`);
    if (read.posts.length !== rows.length) bad.push(`${read.posts.length} posts for ${rows.length}`);
    else for (const [n, i] of rows.entries()) {
      const got = namesOf(read.posts[n]);
      if (!got.some((x) => x.includes(`/post/55${i}`))) bad.push(`row ${i}: not known by its own page`);
      if (!read.posts[n].author) bad.push(`row ${i}: no writer`);
    }
    const u = unmatched(read, mixes[m].length);
    if (u.tree.length || u.dom.length) bad.push(`no name in common: ${u.tree.length} tree, ${u.dom.length} dom`);
    if (bad.length) wrong.push(`${mixes[m].join(',')}: ${bad.join('; ')}`);
  }
  assert.deepEqual([wrong.length, wrong.slice(0, 3)], [0, []], `${wrong.length} of ${mixes.length}`);
});

// The other shape of a link list: the headline opens the post's own page, the site's name beside it opens the story, and an icon
// link whose picture is named for screen readers opens the post on the server it came from. Every third row is a text post: no
// story to carry.
const OWNED = String.raw`function (i) {
  const who = ['ada', 'bo', 'cy', 'di', 'ed', 'fay'][i % 6], out = 'https://paper' + i + '.example/2026/a-story-' + i;
  return '<div class="cell"><article class="post"><div><h2><a href="/post/55' + i + '">A headline about the harbour and its tides, story ' + i + '</a></h2> ' + (i % 3 === 2 ? '<span></span>' : '<a href="' + out + '"><i>paper' + i + '.example</i></a>') + '</div>'
    + '<div><a href="/u/' + who + '"><span>' + who + '</span></a> <time datetime="2026-12-29T1' + i + ':00:00Z">' + (i + 1) + 'h</time></div>'
    + '<div><a href="/post/55' + i + '">' + (i + 2) + ' Comments</a> <a title="link" href="https://far.example/post/9' + i + '"><svg width="16" height="16"><desc><span style="position:absolute;clip:rect(0,0,0,0)">fedilink</span></desc></svg></a></div></article></div>';
}`;

test('a link list: the paper’s story is the same whichever finder read the row', { skip: skipChromium }, () => {
  for (const [name, list] of [['headline to the story', LIST], ['headline to the own page', OWNED]]) {
    const [read] = readMixes(list, 'https://links.test/', [Array(6).fill('post')]);
    const said = (posts) => posts.map((p) => { const s = toStory(p, { id: 's', source: 'x', pageHost: 'links.test' }); return [s.title, s.url, s.open, s.by]; });
    assert.equal(read.tree.length, 6, name);
    assert.deepEqual(said(read.dom), said(read.tree), name);
    for (const [i, [title, url, open, by]] of said(read.tree).entries()) {
      assert.deepEqual([/^A headline .* story/.test(title), url, open, !!by], [true, `https://links.test/post/55${i}`, name === 'headline to the own page' && i % 3 === 2 ? null : `https://paper${i}.example/2026/a-story-${i}`, true], `${name}, row ${i}`);
    }
  }
});

// Rows that each link to another site and whose dates all lead to one page of the site (a day or archive page), the date before
// the story's link or after it. A row's number is given, so that the same row can stand twice.
const ARCHIVE = (first) => String.raw`function (i, n) {
  const day = '<p><a href="/day/0504"><time datetime="2026-05-04T1' + n + ':00:00Z">' + (n + 1) + ' hours ago</time></a></p>';
  const story = '<p><a href="https://other.example/story-' + n + '">A long headline about invented story number ' + n + ' and its tides</a></p>';
  return '<article aria-label="post"><a href="/users/writer' + n + '">writer' + n + '</a>' + ${first ? 'day + story' : 'story + day'} + '<p>Some words of my own about invented thing number ' + n + ', long enough to count.</p></article>';
}`;

test('a day page every date leads to: neither finder takes it for a post’s own page, and every post is known apart', { skip: skipChromium }, () => {
  for (const first of [true, false]) {
    const reads = readMixes(ARCHIVE(first), 'https://links.test/', [[0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 2]]);
    for (const [m, stories] of [[0, [0, 1, 2, 3, 4, 5]], [1, [0, 1, 2, 3, 4]]]) {
      for (const finder of ['tree', 'dom', 'posts']) {
        const posts = reads[m][finder], at = `${first ? 'date first' : 'date last'}, ${finder}, mix ${m}`;
        assert.deepEqual(posts.map((p) => [p.link_kind, p.link, p.discussion]), stories.map((n) => ['post', `https://other.example/story-${n}`, undefined]), at);
        const all = names(posts).flat();
        assert.equal(new Set(all).size, all.length, at);
      }
    }
  }
});
