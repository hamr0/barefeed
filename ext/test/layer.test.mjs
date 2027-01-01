// The extension: bundler, manifest, and the layer run for real in headless Chromium on saved pages (bundle injected, reader
// triggered, layer checked in its shadow root, Esc closes it and the page is as it was).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bundle } from '../bundle.mjs';
import { relTime, samePage } from '../lib/extract/fields.mjs';
import { qualityCheck } from '../lib/extract/quality.mjs';
import { createFeedSession, readFields } from '../lib/extract/index.mjs';
import { FIX, treeTextFromPage } from './helpers.mjs';
import { runInPage, runInLivePage, skipChromium, runInFirefox, skipFirefox, sleep } from './page.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let built = null;
try { execFileSync('node', [path.join(EXT, 'build.mjs')], { stdio: 'ignore' }); built = fs.readFileSync(path.join(EXT, 'dist', 'barefeed.js'), 'utf8'); } catch { /* barebrowse source missing */ }
const skipBuild = built ? false : 'node ext/build.mjs failed (barebrowse/src not found: set BAREBROWSE_SRC)';

test('bundler: same name in two modules is fine, a cycle or an alias fails loudly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-bundle-'));
  try {
    const w = (n, s) => fs.writeFileSync(path.join(dir, n), s);
    w('a.mjs', "import { two } from './b.mjs';\nconst helper = () => 1;\nexport const one = () => helper() + two();\nglobalThis.__r = one();\n");
    w('b.mjs', 'const helper = () => 10;\nexport function two() { return helper(); }\n');
    w('c.mjs', "import { d } from './d.mjs';\nexport const c = d;\n");
    w('d.mjs', "import { c } from './c.mjs';\nexport const d = c;\n");
    w('e.mjs', "import { two as t } from './b.mjs';\n");
    new Function(bundle(path.join(dir, 'a.mjs')))();
    assert.equal(globalThis.__r, 11);
    assert.throws(() => bundle(path.join(dir, 'c.mjs')), /cycle/);
    assert.throws(() => bundle(path.join(dir, 'e.mjs')), /alias/);
  } finally { delete globalThis.__r; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('manifest: MV3 keys Firefox reads, files it names exist', () => {
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.match(m.browser_specific_settings.gecko.id, /@/);
  assert.equal(m.browser_specific_settings.gecko.strict_min_version, '148.0', 'the first Firefox with Element.setHTML, which a fetched next page goes through');
  assert.deepEqual(m.background.scripts, ['bg.js']);
  assert.ok(m.action && m.page_action && m.permissions.includes('activeTab') && m.permissions.includes('scripting'));
  assert.equal(m.host_permissions, undefined);
  assert.ok(m.commands._execute_page_action.suggested_key.default);
  assert.ok(fs.existsSync(path.join(EXT, 'bg.js')));
  assert.match(fs.readFileSync(path.join(EXT, 'bg.js'), 'utf8'), /dist\/barefeed\.js/);
});

test('build: vendor/ and dist/ are never missing or half-written while a build runs (test files run in parallel and read them)', { skip: skipBuild }, async () => {
  const { spawn } = await import('node:child_process');
  const files = ['vendor/prune.js', 'vendor/aria.js', 'vendor/links.js', 'vendor/ax-inpage.js', 'dist/barefeed.js'].map((f) => path.join(EXT, f));
  let running = 0, missing = 0, empty = 0, n = 0;
  const startBuild = () => { running++; spawn('node', [path.join(EXT, 'build.mjs')], { stdio: 'ignore' }).on('exit', () => { running--; if (n++ < 6) startBuild(); }); };
  startBuild();
  while (running) {
    for (const f of files) { try { if (!fs.statSync(f).size) empty++; } catch { missing++; } }
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(missing + empty, 0, `${missing} reads found a file missing and ${empty} found it empty while building`);
});

test('bundle: one classic script that parses and does not load modules', { skip: skipBuild }, () => {
  new Function(built);   // parse only
  assert.doesNotMatch(built, /^(import|export)\s/m);
});

// ---- in the browser ----
const lit = (s) => JSON.stringify(s).replace(/</g, '\\u003c').split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
// one browser run: inject the bundle, run the reader, look at the layer, Esc, compare the page
const scenario = (steps, { pre = '', runOpts = '' } = {}) => `(async () => {
  globalThis.__bfNoAuto = true; (0, eval)(${lit(built)});
  const body0 = document.body.outerHTML;
  const layerOf = () => { const h = document.getElementById('barefeed-layer'); return h && h.shadowRoot; };
  const capText = (r) => { const c = r.querySelector('.caption').cloneNode(true); c.querySelectorAll('.tag').forEach((t) => t.remove()); return c.textContent; };
  const capTag = (r) => { const t = r.querySelector('.caption .tag'); return t ? t.textContent : null; };
  const out = {};
  ${pre}
  await globalThis.__barefeed.run({ settleMs: 20${runOpts} });
  ${steps}
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  out.closed = !document.getElementById('barefeed-layer');
  out.pageSame = document.body.outerHTML === body0;
  return out;
})()`;
const describe = `const r = layerOf(); out.pill = r.querySelector('.pill').textContent; out.details = r.querySelector('.details').checkVisibility(); out.cards = r.querySelectorAll('article').length; out.strip = r.querySelector('.strip').textContent; out.heads = [...r.querySelectorAll('.head')].slice(0, 3).map((e) => e.textContent);
  out.hasMore = !r.querySelector('.more').hidden; out.caption = capText(r); out.tag = capTag(r); out.badLinks = [...r.querySelectorAll('a[href],img[src]')].filter((e) => !/^https?:/.test(e.getAttribute('href') || e.getAttribute('src'))).length;`;
// pages saved by the M0 run still carry its tree marks; a live page does not, and the page-unchanged check needs it clean
const clean = (f) => fs.readFileSync(f, 'utf8').replace(/ data-bb-ref="\d+"/g, '');
const need = (p) => (fs.existsSync(p) ? false : `fixture missing: ${path.relative(EXT, p)} (private, gitignored)`);
const survey = (name) => { const d = path.join(FIX, 'survey', 'dev'); const f = fs.existsSync(d) && fs.readdirSync(d).find((x) => x.startsWith(name)); return f ? path.join(d, f) : path.join(d, name); };
const STRIP_PARTS = [/route \d \w+/, /why /, /found \d+/, /kept \d+/, /author \d+/, /picture \d+/, /dropped /, /injection \d+ ms/, /finding the feed \d+ ms/, /reading posts \d+ ms/, /drawing \d+ ms/];

const TAG = { 3: 'Page · labelled', 4: 'Page · DOM' };
const CAPTION = { 3: /^Read from the page — labelled feed \(tree finder\)$/, 4: /^Read from the page — repeated blocks \(DOM shape\)$/ };
for (const [name, file, base, route] of [['reddit', path.join(FIX, 'reddit', 'page.html'), 'https://www.reddit.com/', 3], ['ycombinator', path.join(FIX, 'ycombinator', 'page.html'), 'https://news.ycombinator.com/', 4]]) {
  test(`layer on saved ${name}: cards and stats strip in a shadow root, Esc restores the page`, { skip: skipChromium || skipBuild || need(file) }, () => {
    const o = runInPage(clean(file), scenario(`${describe}
  out.more = await globalThis.__barefeedLayer.loadMore({ settle: 20 }); out.cardsAfter = layerOf().querySelectorAll('article').length; out.noteAfter = layerOf().querySelector('.note').textContent;`), { base });
    assert.ok(o.cards >= 5, `cards ${o.cards}`);
    for (const re of STRIP_PARTS) assert.match(o.strip, re);
    assert.equal(o.details, false, 'the caption and strip are hidden until the pill is pressed');
    assert.equal(o.pill, 'Page');
    assert.match(o.strip, new RegExp(`route ${route} `));
    assert.match(o.caption, CAPTION[route]);
    assert.equal(o.tag, TAG[route]);
    assert.match(o.strip, /Load 50 more|Load more/);
    assert.equal(o.badLinks, 0);
    assert.ok(o.hasMore);
    assert.match(o.noteAfter, /Load more: \+\d+ posts/);
    assert.ok(o.cardsAfter >= o.cards);
    assert.equal(o.closed, true);
    assert.equal(o.pageSame, true, 'document.body must be exactly as before (tree marks removed)');
  });
}

test('layer on saved lemmy: feed advertised, button fetches it (stubbed) and redraws; failure is said, not hidden', { skip: skipChromium || skipBuild || need(survey('lemmyworld')) }, () => {
  const dir = survey('lemmyworld');
  const xml = fs.readFileSync(path.join(dir, 'feed.xml'), 'utf8');
  const o = runInPage(clean(path.join(dir, 'page.html')), scenario(`${describe}
  const btn = [...layerOf().querySelectorAll('button')].find((b) => /feed/.test(b.textContent));
  out.feedBtn = !!btn && !btn.hidden;
  globalThis.fetch = async () => { throw new TypeError('blocked'); };
  btn.click(); await new Promise((r) => setTimeout(r, 200));
  out.failNote = layerOf().querySelector('.note').textContent; out.cardsAfterFail = layerOf().querySelectorAll('article').length;
  globalThis.fetch = async () => new Response(${lit(xml)});
  btn.click(); await new Promise((r) => setTimeout(r, 200));
  out.feedCaption = capText(layerOf()); out.feedTag = capTag(layerOf()); out.feedStrip = layerOf().querySelector('.strip').textContent; out.feedCards = layerOf().querySelectorAll('article').length; out.feedMore = !layerOf().querySelector('.more').hidden;`), { base: 'https://lemmy.world/' });
  assert.ok(o.feedBtn, 'button shown');
  assert.match(o.failNote, /could not fetch the feed/);
  assert.equal(o.cardsAfterFail, o.cards, 'a failed fetch leaves the page reading in place');
  assert.match(o.feedStrip, /route 1 rss/);
  assert.equal(o.feedCaption, "Read from this site's RSS feed");
  assert.equal(o.feedTag, 'RSS');
  assert.ok(o.feedCards > 0);
  assert.equal(o.feedMore, false, 'no Load more on a feed');
  assert.equal(o.closed && o.pageSame, true);
});

test('layer on a page with no posts: honest "cannot read" panel with the stats, not an empty layer', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage('<!doctype html><body><h1>About</h1><p>Just one paragraph of text, nothing like a feed.</p></body>', scenario(`const r = layerOf(); out.cards = r.querySelectorAll('article').length; out.panel = (r.querySelector('.empty') || {}).textContent; out.strip = r.querySelector('.strip').textContent; out.tag = capTag(r); out.caption = capText(r);`));
  assert.equal(o.cards, 0);
  assert.match(o.panel, /Can't read this page cleanly/);
  assert.equal(o.tag, null, 'nothing read: no tag');
  assert.match(o.strip, /found 0/);
  assert.equal(o.closed && o.pageSame, true);
});

test('post card head: author and time, time alone, and no head line at all without both (never "Unknown")', { skip: skipChromium || skipBuild }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-card-'));
  try {
    const entry = path.join(dir, 'entry.mjs');
    fs.writeFileSync(entry, `import { card } from '${path.relative(dir, path.join(EXT, 'layer', 'draw.mjs'))}';\nglobalThis.__card = card;\n`);
    const time = '2026-03-05T10:00:00Z';
    const posts = [{ author: 'Invented Writer', time, text: 'One' }, { time, text: 'Two' }, { text: 'Three' }];
    const o = runInPage('<!doctype html><body></body>', `((0, eval)(${lit(bundle(entry))}), ${lit(posts)}.map((p) => { const a = globalThis.__card(p); return { head: a.querySelector('.head')?.textContent ?? null, first: a.firstChild.textContent, all: a.textContent }; }))`);
    assert.deepEqual(o.map((c) => c.head), ['Invented Writer · 2026-03-05 10:00 UTC', '2026-03-05 10:00 UTC', null]);
    assert.equal(o[2].first, 'Three', 'the card starts with the text: no empty head line');
    assert.doesNotMatch(o.map((c) => c.all).join(' '), /Unknown/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- synthetic pages for the preview fixes (no private fixture needed) ----
const doc = (head, body) => `<!doctype html><html><head><title>t</title>${head}</head><body>${body}</body></html>`;
const rss = (n) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Site</title>${Array.from({ length: n }, (_, i) => `<item><title>Feed item ${i}</title><link>https://feeds.test/i/${i}</link><description>Feed body ${i}</description></item>`).join('')}</channel></rss>`;
const stubFeed = (xml) => `globalThis.fetch = async () => new Response(${lit(xml)});`;
const caps = `const r = layerOf(); out.caption = capText(r); out.tag = capTag(r); out.cards = r.querySelectorAll('article').length; out.feedBtn = [...r.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent);`;

// BBC-like: many teasers of one section merged into one post (one card holds six headlines)
const mergedCards = Array.from({ length: 8 }, (_, i) => (i % 4 === 1
  ? `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>Teaser ${i}.</p>${Array.from({ length: 5 }, (_, k) => `<h3>Another headline ${i}-${k} about a story</h3><p>Teaser ${i}-${k}.</p>`).join('')}</div>`
  : `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`)).join('');
const mergedHtml = (head) => doc(head, `<main>${mergedCards}</main>`);

test('quality floor: a picture or video is content; neither, or mostly no text, is not good enough', () => {
  // 24 posts, the first `textless` without a text, the first `withPicture` of those with a picture or a video
  const posts = (textless, withPicture) => Array.from({ length: 24 }, (_, i) => ({ text: i < textless ? '' : `Text of post ${i}`, link: `https://a.example/p/${i}`,
    images: i < withPicture && i % 2 === 0 ? ['p.jpg'] : [], videos: i < withPicture && i % 2 === 1 ? [{ poster: 'v.jpg' }] : [] }));
  assert.deepEqual(qualityCheck(posts(3, 3)).reasons, []);
  assert.deepEqual(qualityCheck(posts(12, 12)).reasons, [], 'half with text is enough');
  assert.deepEqual(qualityCheck(posts(3, 0)).reasons, ['posts with no text or picture']);
  assert.match(qualityCheck(posts(3, 0)).problems[0], /^13% of the posts have no text or picture$/);
  assert.deepEqual(qualityCheck(posts(13, 13)).reasons, ['most posts have no text']);
  assert.match(qualityCheck(posts(13, 13)).problems[0], /^54% of the posts have no text$/);
});

test('quality floor: a page of merged teasers falls back to its advertised feed, with the caption saying why', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(mergedHtml('<link rel="alternate" type="application/rss+xml" href="/feed.xml" title="News">'), scenario(`${caps}
  out.btn = [...layerOf().querySelectorAll('.caption button')].map((b) => b.textContent); out.strip = layerOf().querySelector('.strip').textContent;
  out.hidden = !layerOf().querySelector('.caption button').offsetParent; layerOf().querySelector('.pill').click(); out.shown = !!layerOf().querySelector('.caption button').offsetParent;
  layerOf().querySelector('.caption button').click(); await new Promise((r) => setTimeout(r, 50));
  out.after = capText(layerOf()); out.afterTag = capTag(layerOf()); out.cardsAfter = layerOf().querySelectorAll('article').length;`, { pre: stubFeed(rss(3)) }), { base: 'https://news.test/' });
  assert.match(o.caption, /^This page is many sections \(.*merged.*\); showing its RSS feed\./);
  assert.equal(o.cards, 3, 'the feed is drawn');
  assert.match(o.strip, /route 1 rss/);
  assert.deepEqual(o.btn, ['Show page reading anyway']);
  assert.deepEqual([o.hidden, o.shown], [true, true], 'the caption and its button are behind the pill');
  assert.match(o.after, /^Read from the page/);
  assert.equal(o.tag, 'RSS');
  assert.equal(o.afterTag, 'Page · DOM');
  assert.ok(o.cardsAfter >= 6);
  assert.equal(o.closed && o.pageSame, true);
});

test('quality floor: no feed advertised -> the page reading stays, with a visible warning', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(mergedHtml(''), scenario(caps), { base: 'https://news.test/' });
  assert.match(o.caption, /^Read from the page — repeated blocks \(DOM shape\)\. Warning: this reading may be unreliable \(.*merged.*\); the site advertises no feed to fall back to\./);
  assert.equal(o.tag, 'Page · DOM');
  assert.ok(o.cards >= 6);
});

test('quality floor: a feed that cannot be fetched leaves the page reading, with the warning and the fetch error', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(mergedHtml('<link rel="alternate" type="application/rss+xml" href="/feed.xml">'), scenario(`${caps} out.note = layerOf().querySelector('.note').textContent;`, { pre: "globalThis.fetch = async () => { throw new TypeError('blocked'); };" }), { base: 'https://news.test/' });
  assert.match(o.caption, /Warning: this reading may be unreliable/);
  assert.equal(o.tag, 'Page · DOM');
  assert.match(o.note, /could not fetch the feed/);
});

// Forum-like text posts: a few long ones made of short lines, with links and headings in the body and a section label over the
// title. Long and line-shaped is not merged: each card holds one story.
const textPosts = Array.from({ length: 12 }, (_, i) => `<div class="card"><h4><a href="/s/${i % 3}">Asia</a></h4><h2><a href="/t/${i}">Topic number ${i}: what did you read this week</a></h2><p>Share anything here, ${i}.</p><p>See <a href="/w/${i}">the thread from last week</a> first.</p><h3>Some things you could mention ${i}</h3><ul>${Array.from({ length: i % 3 === 0 ? 8 : 1 }, (_, k) => `<li>A short line ${i}-${k} about one of the books</li>`).join('')}</ul><h3>Where the earlier lists are ${i}: <a href="/old/${i}">archive</a></h3></div>`).join('');

test('quality floor: long text posts of short lines with links and headings in the body are not merged posts', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('<link rel="alternate" type="application/rss+xml" href="/feed.xml">', `<main>${textPosts}</main>`), scenario(`${caps} out.check = globalThis.__barefeedLayer.state.check; out.headlines = globalThis.__barefeedLayer.state.posts.map((p) => p.headlines);`, { pre: stubFeed(rss(3)) }), { base: 'https://forum.test/' });
  assert.equal(o.check.ok, true, o.check.problems.join('; '));
  assert.equal(o.tag, 'Page · DOM');
  assert.equal(o.cards, 12);
  assert.deepEqual(o.headlines, Array(12).fill(1));
});

// Some cards hold a second story under their own: a related one with its own linked headline; a button reveals one more card
const headlined = (h, id) => `<h${h}><a href="/n/${id}">Story ${id}: a headline long enough to be one</a></h${h}>`;
const linkedCard = (i) => `<div class="card">${headlined(3, i)}<p>Teaser ${i}.</p>${i % 3 === 1 ? `<ul><li><article>${headlined(5, `${i}-related`)}</article></li></ul>` : ''}</div>`;

test('quality floor: cards holding more than one linked headline are merged posts; posts read by Load more carry the count too', { skip: skipChromium || skipBuild }, () => {
  const more = `<button type="button" onclick='document.querySelector("main").insertAdjacentHTML("beforeend", ${JSON.stringify(linkedCard(10))}); this.remove();'>Load more</button>`;
  const o = runInPage(doc('', `<main>${Array.from({ length: 9 }, (_, i) => linkedCard(i)).join('')}</main>${more}`), scenario(`${caps} out.headlines = globalThis.__barefeedLayer.state.posts.map((p) => p.headlines);`), { base: 'https://news.test/' });
  assert.match(o.caption, /Warning: this reading may be unreliable \(.*merged.*\)/);
  assert.equal(o.headlines.length, 10, 'the button was pressed and its card read');
  assert.deepEqual(o.headlines, [1, 2, 1, 1, 2, 1, 1, 2, 1, 2]);
});

// a labelled feed of 8 posts, each with a linked headline and the given body
const feedOf = (body) => doc('', `<main role="feed">${Array.from({ length: 8 }, (_, i) => `<article aria-label="post ${i}"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3>${body(i)}</article>`).join('')}</main>`);
const feedPosts = `${caps} out.first = (r.querySelector('article') || {}).textContent; out.check = globalThis.__barefeedLayer.state.check; out.headlines = globalThis.__barefeedLayer.state.posts.map((p) => p.headlines); out.texts = globalThis.__barefeedLayer.state.posts.map((p) => p.text);`;

test('a line that only starts with a number and a unit is text; a line that is a time or reading time is dropped', { skip: skipChromium || skipBuild }, () => {
  const kept = ['3 hrs a day of practice made the difference for me.', '2 h of sleep is not enough, whatever they say.', '5 m of rope is what you need for this.', '3 hrs ago I went to the harbour to look.', '10 min reading is all the plan asks of you.'];
  const dropped = ['3h • Edited', '5 hrs ago', '2d · Public', '4 min read', '3 uur geleden', '6mo ago | updated'];
  const o = runInPage(feedOf((i) => `<p>Opening paragraph of post ${i}, a normal sentence.</p>${[...kept, ...dropped].map((t) => `<p>${t}</p>`).join('')}<p>Closing paragraph of the post.</p>`), scenario(feedPosts), { base: 'https://feed.test/' });
  assert.equal(o.cards, 8);
  const lines = o.texts[0].split('\n');
  assert.deepEqual(kept.filter((t) => !lines.includes(t)), [], 'text lines lost');
  assert.deepEqual(dropped.filter((t) => lines.includes(t)), [], 'time lines kept');
});

test('a section heading inside a post, at the level of its linked title, is no second story', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(feedOf((i) => `<p>Opening paragraph of post ${i}, a normal sentence.</p><h3>A section heading inside the body of the post</h3><p>More text of the section, a full sentence.</p>`), scenario(feedPosts), { base: 'https://feed.test/' });
  assert.deepEqual(o.headlines, Array(8).fill(1));
  assert.equal(o.check.ok, true, o.check.problems.join('; '));
});

// The labelled route by itself (the whole layer may pick the DOM route for the same page): the in-page tree reader, prune,
// the page-side field reader and the session, as run.mjs puts them together.
async function labelledPosts(html) {
  const ax = fs.readFileSync(path.join(EXT, 'vendor', 'ax-inpage.js'), 'utf8').trim().replace(/;$/, '');
  const o = runInPage(html, `({ ax: ${ax}, fields: (${readFields})([...document.querySelectorAll('article')].map((a) => ({ ref: a.getAttribute('data-bb-ref') })), { base: 'https://feed.test/' }) })`, { base: 'https://feed.test/' });
  const byRef = new Map(o.fields.map((f) => [f.ref, f]));
  const s = createFeedSession({ site: 'feed', fetchFields: async (rs) => rs.map((r) => byRef.get(r.ref)) });
  return (await s.read(await treeTextFromPage(o.ax))).posts;
}
// a heading's name is made from its content, so the pruned tree keeps no text below it: the words come from the page's pieces
const srOnly = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
const titled = (title) => doc('', `<main role="feed">${Array.from({ length: 8 }, (_, i) => `<article aria-label="post ${i}"><h2 style="${srOnly}">Hidden card label ${i}</h2><a href="/u/writer${i}">Invented Writer ${i}</a><h4>Unlinked card label ${i}</h4>${title(i)}<p>Opening paragraph of post ${i}, a normal sentence.</p></article>`).join('')}</main>`);

for (const [what, title, line] of [
  ['a linked heading', (i) => `<h3><a href="/n/${i}"><svg width="12" height="12"><title>decorative icon name</title></svg>Invented title number ${i} of a post</a></h3>`, (i) => `Invented title number ${i} of a post`],
  ['a heading in several elements', (i) => `<h3><a href="/n/${i}"><span>Ask:</span> <span>invented title ${i} in two parts</span></a></h3>`, (i) => `Ask: invented title ${i} in two parts`],
  ['an element with the heading role', (i) => `<div role="heading" aria-level="3"><a href="/n/${i}">Invented role title number ${i}</a></div>`, (i) => `Invented role title number ${i}`],
]) {
  test(`a post title that is ${what} is in the text and the blocks, once; screen-reader-only and unlinked headings are not`, { skip: skipChromium || skipBuild }, async () => {
    const posts = await labelledPosts(titled(title));
    assert.equal(posts.length, 8);
    posts.forEach((p, i) => {
      const want = [line(i), `Opening paragraph of post ${i}, a normal sentence.`];
      assert.deepEqual(p.text.split('\n'), want);
      assert.deepEqual((p.blocks || []).map((b) => b.text), want);
    });
  });
}

test('a list item of a post keeps its links: beside its own words, or alone in a list whose items are mostly worded; a list of nothing but links stays out', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(feedOf((i) => `<p>Opening paragraph of post ${i}, a normal sentence.</p><ul><li><a href="https://x.test/a">Rust compiler</a></li><li>Docs: <a href="https://x.test/b">here</a></li><li>A plain bullet of text</li></ul><ul><li><a href="/tag/one">first-tag</a></li><li><a href="/tag/two">second-tag</a></li></ul><ul><li>Sunday at 6:37 PM</li><li><a href="/u/poster">SomePoster</a></li></ul>`), scenario(feedPosts), { base: 'https://feed.test/' });
  const lines = o.texts[0].split('\n');
  for (const l of ['Rust compiler', 'Docs: here', 'A plain bullet of text']) assert.ok(lines.includes(l), `"${l}" in ${JSON.stringify(lines)}`);
  assert.doesNotMatch(o.texts[0], /first-tag|second-tag|SomePoster/);
});

test('caption: open protocol detected is said, and not read', { skip: skipChromium || skipBuild || need(path.join(FIX, 'bsky', 'page.html')) }, () => {
  const o = runInPage(clean(path.join(FIX, 'bsky', 'page.html')), scenario(caps), { base: 'https://bsky.app/profile/someone.bsky.social' });
  assert.match(o.caption, /^Open protocol detected: Bluesky \(not read as a protocol\)\. Read from the page/);
  assert.equal(o.tag, 'Page · DOM');
});

// YouTube: related videos whose thumbnails the page has not loaded yet (<img> with no src until near the screen)
const videoItems = Array.from({ length: 8 }, (_, i) => `<div class="v"><a href="/watch?v=vid${i}"><img class="th" alt="" style="width:320px;height:180px;display:block" ${i < 3 ? `src="https://img.test/${i}.jpg"` : ''}></a><h3><a href="/watch?v=vid${i}">Video title number ${i} for the list</a></h3><span>Channel ${i}</span></div>`).join('');

test('lazy thumbnails: an <img> without an address is no picture (never the page itself), and a video card shows a placeholder with its link', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('', `<div id="contents">${videoItems}</div>`), scenario(`const r = layerOf(); out.srcs = [...r.querySelectorAll('article img')].map((i) => i.getAttribute('src')); out.ph = [...r.querySelectorAll('article a.vph')].map((a) => a.getAttribute('href')); out.cards = r.querySelectorAll('article').length;`), { base: 'https://video.test/watch?v=now' });
  assert.equal(o.cards, 8);
  assert.equal(o.srcs.length, 3, 'only the 3 loaded thumbnails are pictures');
  assert.ok(o.srcs.every((u) => /^https:\/\/img\.test\/\d\.jpg$/.test(u)), o.srcs.join());
  assert.equal(o.ph.length, 5, 'the 5 unloaded ones get a video placeholder');
  assert.ok(o.ph.every((u) => /^https:\/\/video\.test\/watch\?v=vid\d$/.test(u)));
});

test('lazy thumbnails: the page is scrolled to each unloaded picture once so it can load them, then put back', { skip: skipChromium || skipBuild }, () => {
  // the page sets the address when the picture is on screen (checked on a timer here: a headless run has no frames to observe)
  const html = doc('', `<div style="height:300px"></div><div id="contents">${videoItems.replace(/<img class="th" alt=""/g, '<img class="th lazy" alt=""')}</div>
    <script>setInterval(() => document.querySelectorAll('.lazy:not([src])').forEach((i, n) => { const r = i.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) i.src = 'https://img.test/lazy-' + Math.random() + '.jpg'; }), 10);</script>`);
  const o = runInPage(html, scenario(`const r = layerOf(); out.srcs = [...r.querySelectorAll('article img')].length; out.ph = r.querySelectorAll('article a.vph').length; out.scroll = window.scrollY;`, { runOpts: ', autoFill: false' }), { base: 'https://video.test/watch?v=now', stripScripts: false });
  assert.equal(o.scroll, 0, 'scroll position restored');
  assert.equal(o.srcs, 8, 'every thumbnail was loaded by the scroll-in and then read');
  assert.equal(o.ph, 0);
});

// dev.to: the featured card (with the cover) sits next to the list, not in it
test('lead item: a featured card beside the list, same kind as the items, is read too (its cover shows)', { skip: skipChromium || skipBuild }, () => {
  const story = (i) => `<div class="story"><h2><a href="/p/${i}">Story title number ${i} in the list</a></h2><p>Summary ${i} of the story.</p><time datetime="2026-12-0${(i % 8) + 1}T10:00:00Z">Dec</time></div>`;
  const html = doc('', `<main><div class="story featured"><img src="https://img.test/cover.jpg" style="width:640px;height:260px;display:block" alt=""><h2><a href="/p/featured">The featured story with the cover image</a></h2><p>Featured summary text.</p><time datetime="2026-12-08T10:00:00Z">Dec</time></div><div id="substories">${Array.from({ length: 8 }, (_, i) => story(i)).join('')}</div><div class="loading">loading</div></main>`);
  const o = runInPage(html, scenario(`const r = layerOf(); out.first = r.querySelector('article').textContent; out.firstImg = !!r.querySelector('article img'); out.cards = r.querySelectorAll('article').length; out.cap = capText(r);`), { base: 'https://dev.test/' });
  assert.match(o.first, /featured story/);
  assert.equal(o.firstImg, true, 'the cover picture is on the card');
  assert.equal(o.cards, 9);
});

// Reddit: one post page, text under the video
test('single post page: the main text (below the video) and the video still are read, not the sidebar list', { skip: skipChromium || skipBuild }, () => {
  const paras = Array.from({ length: 6 }, (_, i) => `<p>Paragraph ${i} of the post body that goes on for a while to make real text of it, below the media.</p>`).join('');
  const html = doc('', `<main><div class="post"><h1>Post Title: I built a thing</h1><video poster="https://img.test/poster.jpg" style="width:400px;height:300px"></video><div class="body">${paras}</div></div><div id="side"><ul><li><a href="/r/popular/">Popular</a></li><li><a href="/r/all/">All things</a></li><li><a href="/r/x/">Best of Reddit</a></li><li><a href="/r/y/">Rules and more</a></li></ul></div></main>`);
  const o = runInPage(html, scenario(`const r = layerOf(); out.cards = r.querySelectorAll('article').length; out.text = r.querySelector('article').textContent; out.imgs = r.querySelectorAll('article img').length; out.caption = capText(r); out.tag = capTag(r); out.more = !r.querySelector('.more').hidden;`), { base: 'https://www.reddit.test/r/x/comments/1/thing/' });
  assert.equal(o.cards, 1);
  assert.match(o.text, /I built a thing/);
  assert.match(o.text, /Paragraph 5 of the post body/, 'text below the media is there');
  assert.equal(o.imgs, 1, 'the video still');
  assert.equal(o.caption, 'Article (Readability)');
  assert.equal(o.tag, 'Article');
  assert.equal(o.more, false);
});

// ---- article pages: Readability finds the main text; a related-stories list, comments or a sidebar never wins ----
const sentence = (i, w) => `Sentence ${i} of the ${w} text: the council met on Tuesday and discussed the plan for the harbour, the budget for next year and how residents will be told about it.`;
const para = (i, w = 'story') => `<p>${sentence(i, w)} ${sentence(i + 100, w)}</p>`;
const artFacts = `const r = layerOf(); const c = r.querySelector('article'); out.cards = r.querySelectorAll('article').length; out.text = c ? c.textContent : ''; out.caption = capText(r); out.tag = capTag(r); out.more = !r.querySelector('.more').hidden;
  out.imgs = [...r.querySelectorAll('article img')].map((i) => i.getAttribute('src')); out.heads = [...r.querySelectorAll('article h2,article h3')].map((h) => h.textContent); out.links = [...r.querySelectorAll('article a')].map((a) => a.getAttribute('href'));`;
const pic = (n) => `<img src="https://img.test/pic-${n}-aaaaaaaa.jpg" width="640" height="360" style="width:640px;height:360px;display:block" alt="">`;
const BASE = 'https://news.test/world/2026/story-one';
const asArticle = (o) => {
  assert.equal(o.cards, 1, 'one card');
  assert.equal(o.caption, 'Article (Readability)');
  assert.equal(o.tag, 'Article');
  assert.equal(o.more, false, 'no Load more');
  assert.match(o.text, /Headline of the story/);
  assert.match(o.text, /Sentence 7 of the story text/, 'the last paragraph is there');
  assert.match(o.text, /Sentence 0 of the story text/, 'the first paragraph is there');
  assert.ok(o.heads.includes('A section heading'), `the heading is a heading: ${o.heads}`);
  assert.deepEqual(o.imgs, ['https://img.test/pic-1-aaaaaaaa.jpg'], 'the picture, once');
  assert.ok(o.links.includes(BASE), 'a link to the original');
  assert.doesNotMatch(o.text, /Teaser headline|Comment by|Most read item|Newsletter/, 'nothing from the related list, comments or sidebar');
  assert.equal(o.closed && o.pageSame, true);
};
const storyBody = `<h1>Headline of the story</h1><p class="by">By Jane Reporter</p>${pic(1)}${[0, 1, 2, 3].map((i) => para(i)).join('')}<h2>A section heading</h2>${[4, 5, 6, 7].map((i) => para(i)).join('')}`;

// a body cut into chunks by empty ad slots, each chunk under its own single-child wrappers inside one <article> (BBC): Readability keeps
// only the first (largest) chunk, the rest score under its sibling threshold
const chunked = (chunks = 3) => {
  const chunk = (k) => `<div><div><div>${Array.from({ length: k ? 3 : 8 }, (_, i) => para(k * 20 + i, 'chunk')).join('')}</div></div></div>`;
  return `<h1>Headline of the story</h1><p class="by">By Jane Reporter</p><article><div>${Array.from({ length: chunks }, (_, k) => chunk(k)).join('<div class="ad"></div>')}</div></article>`;
};
test('article cut into chunks by ad slots under deep wrappers: one Article card with every chunk, in order', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('<meta property="og:type" content="article">', `<main>${chunked()}</main>`), scenario(artFacts), { base: BASE });
  assert.equal(o.cards, 1, 'one card');
  assert.equal(o.tag, 'Article');
  const at = [2, 22, 42].map((i) => o.text.indexOf(`Sentence ${i} of the chunk text`));
  assert.ok(at.every((n) => n >= 0) && at[0] < at[1] && at[1] < at[2], `all three chunks in order: ${at}`);
});
const chunksOnly = (chunks = 3) => chunked(chunks).replace(/<\/?article>/g, '');
const inOrder = (o) => {
  const at = [2, 22, 42].map((i) => o.text.indexOf(`Sentence ${i} of the chunk text`));
  assert.ok(at.every((n) => n >= 0) && at[0] < at[1] && at[1] < at[2], `all three chunks in order: ${at}`);
};
test('chunks in <main> or a plain <div> with no <article>: every chunk, in order', { skip: skipChromium || skipBuild }, () => {
  for (const wrap of ['<main>%</main>', '<div class="content">%</div>']) {
    const o = runInPage(doc('<meta property="og:type" content="article">', wrap.replace('%', chunksOnly())), scenario(artFacts), { base: BASE });
    assert.equal(o.cards, 1, 'one card');
    inOrder(o);
  }
});
test('one <article> and a promo <article>: every chunk, in order', { skip: skipChromium || skipBuild }, () => {
  const promo = '<article class="promo"><h3><a href="/x">Promo</a></h3><p>Short.</p></article>';
  const o = runInPage(doc('<meta property="og:type" content="article">', `<main>${chunked()}${promo}</main>`), scenario(artFacts), { base: BASE });
  assert.equal(o.cards, 1, 'one card');
  inOrder(o);
});
test('comments inside the article never reach the card, however many', { skip: skipChromium || skipBuild }, () => {
  const comments = Array.from({ length: 40 }, (_, i) => `<p>Comment by user${i}: I think the harbour plan is a good idea, and the budget for next year seems reasonable to me overall.</p>`).join('');
  const o = runInPage(doc('<meta property="og:type" content="article">', `<main><article>${storyBody}<section class="comments">${comments}</section></article></main>`), scenario(artFacts), { base: BASE });
  assert.doesNotMatch(o.text, /Comment by/);
  assert.match(o.text, /Sentence 7 of the story text/);
});
test('article in one chunk: read as Readability finds it, not gathered', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('<meta property="og:type" content="article">', `<main>${chunked(1)}</main>`), scenario(artFacts), { base: BASE });
  assert.equal(o.cards, 1);
  assert.match(o.text, /Sentence 7 of the chunk text/);
  assert.match(o.text, /Headline of the story/);
});

test('a wrapper inside the article whose class names comments but holds the text is not a comment region; its comment section still is', { skip: skipChromium || skipBuild }, () => {
  const comments = `<section class="comments">${Array.from({ length: 10 }, (_, i) => `<p>Comment by user${i}: I think the harbour plan is a good idea, and the budget seems reasonable to me.</p>`).join('')}</section>`;
  for (const og of ['<meta property="og:type" content="article">', '']) {
    const html = doc(og, `<main>${chunked().replace('<article><div>', '<article><div class="story-body has-comments">').replace('</article>', `${comments}</article>`)}</main>`);
    const o = runInPage(html, scenario(artFacts), { base: BASE });
    inOrder(o);
    assert.doesNotMatch(o.text, /Comment by/);
  }
});

// ---- what a page keeps apart from its article: it is neither weighed against the article nor read with it ----
const many = (w, n = 24) => Array.from({ length: n }, (_, i) => para(i, w)).join('');
const panel = (attrs) => `<div ${attrs}><h2>Choices</h2>${many('consent')}<ul><li>checkbox label</li></ul></div>`;
const whole = (o, name) => {
  assert.equal(o.tag, 'Article', name);
  for (const i of [0, 4, 7]) assert.match(o.text, new RegExp(`Sentence ${i} of the story text`), `${name}: paragraph ${i}`);
};
const readOg = (body) => runInPage(doc('<meta property="og:type" content="article">', body), scenario(artFacts), { base: BASE });
test('a consent panel, dialog or banner longer than the article: not one line of it in the card, with or without <main>', { skip: skipChromium || skipBuild }, () => {
  const apart = {
    'closed consent panel': panel('style="display:none;position:fixed" role="region"'),
    'short banner fixed on the screen': `<div style="position:fixed;bottom:0;height:80px;overflow:auto">${many('consent', 4)}</div>`,
    'open dialog': panel('role="dialog"'),
    'closed <dialog>': `<dialog><div>${many('consent')}</div></dialog>`,
    'hidden box in the flow': panel('style="display:none"'),
  };
  for (const [name, box] of Object.entries(apart)) {
    const o = readOg(`<div class="page"><div class="story">${storyBody}</div></div>${box}`);
    whole(o, name);
    assert.doesNotMatch(o.text, /consent text|checkbox label|Choices/, name);
  }
});
test('text outside <main> does not count against the article: the page is not gathered whole', { skip: skipChromium || skipBuild }, () => {
  const links = Array.from({ length: 40 }, (_, i) => `<li><a href="/m/${i}">${sentence(i, 'menu')}</a></li>`).join('');
  const o = readOg(`<div class="site"><ul>${links}</ul></div><main><div class="story">${storyBody}</div></main>`);
  whole(o, 'main');
  assert.doesNotMatch(o.text, /menu text/);
});
test('a closed share menu inside a body cut by ad slots: every chunk is read, the menu is not', { skip: skipChromium || skipBuild }, () => {
  const menu = '<div style="display:none;position:absolute"><ul><li>Copy the link</li><li>Link copied</li></ul></div>';
  const o = readOg(`<main>${chunked().replace('<article><div>', `<article><div>${menu}`)}</main>${panel('style="display:none;position:fixed"')}`);
  inOrder(o);
  assert.doesNotMatch(o.text, /Link copied|consent text/);
});
test('the article\'s own hidden or folded text stays: <details>, "read more", a box fixed on the screen that is the page itself', { skip: skipChromium || skipBuild }, () => {
  const folded = `<details><summary>Background</summary>${para(1, 'folded')}</details><div class="rest">${para(2, 'more')}</div><button>Read more</button>`;
  const o = readOg(`<style>.rest{display:none}</style><main><article>${storyBody}${folded}</article></main>`);
  whole(o, 'folded');
  assert.match(o.text, /Sentence 1 of the folded text/);
  assert.match(o.text, /Sentence 2 of the more text/);
  // a body in chunks with a hidden one: gathered, the hidden chunk too
  const cut = readOg(`<main>${chunked().replace('<div class="ad"></div><div>', '<div class="ad"></div><div style="display:none">')}</main>`);
  inOrder(cut);
  for (const [name, html] of [['with a title', `<div style="position:fixed;inset:0;overflow:auto">${storyBody}</div>`], ['most of the paragraphs', `<h1>Headline of the story</h1><div style="position:fixed;inset:0;overflow:auto">${storyBody.replace(/<h1>.*?<\/h1>/, '')}</div>`]]) whole(readOg(html), name);
});

test('article code block: its line breaks, <br> and first-line indentation are drawn; a long line scrolls inside the block on a narrow screen', { skip: skipChromium || skipBuild }, () => {
  const long = `const address = '${'x'.repeat(200)}';`;
  const code = `    indented first line\nsecond line<br>third line<br><br>after a blank line\n  indented again\n${long}`;
  const html = doc('<meta property="og:type" content="article"><meta name="viewport" content="width=device-width">', `<main><article>${storyBody}<pre><code>${code}</code></pre>${para(8)}</article></main>`);
  const o = runInPage(html, scenario(`${artFacts} const pre = c.querySelector('pre'), layer = layerOf().querySelector('.layer'); const st = getComputedStyle(pre);
    out.pre = pre.textContent; out.space = st.whiteSpace; out.drawn = pre.innerText.split('\\n').length; out.preScrolls = pre.scrollWidth > pre.clientWidth;
    out.wider = layer.scrollWidth - layer.clientWidth; out.cardWider = c.getBoundingClientRect().right - layer.clientWidth; out.width = layer.clientWidth;`), { base: BASE, width: 500 });
  asArticle({ ...o, more: false });
  assert.equal(o.pre, `    indented first line\nsecond line\nthird line\n\nafter a blank line\n  indented again\n${long}`);
  assert.equal(o.space, 'pre');
  assert.equal(o.drawn, 7);
  assert.ok(o.width <= 500, `narrow screen: ${o.width}`);
  assert.ok(o.preScrolls, 'the long line scrolls inside the block');
  assert.ok(o.wider <= 0 && o.cardWider <= 0, `nothing else scrolls sideways: ${o.wider} ${o.cardWider}`);
});

// a hidden button must not draw: the layer's own `.more{display:block}` once beat the UA [hidden] rule, so "Load 50 more" showed under an article
const moreDraws = `const m = layerOf().querySelector('.more'); out.hidden = m.hidden; out.display = getComputedStyle(m).display; out.drawn = m.getBoundingClientRect().height > 0;`;
test('Load more button: not drawn under an article card (hidden), drawn under a feed', { skip: skipChromium || skipBuild }, () => {
  const art = runInPage(doc('<meta property="og:type" content="article">', `<main>${chunked(1)}</main>`), scenario(`${moreDraws} out.cards = layerOf().querySelectorAll('article').length;`), { base: BASE });
  assert.equal(art.cards, 1);
  assert.equal(art.hidden, true);
  assert.equal(art.display, 'none', 'hidden attribute wins over the .more rule');
  assert.equal(art.drawn, false);
  const cards = Array.from({ length: 8 }, (_, i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`).join('');
  const feed = runInPage(doc('', `<main>${cards}</main>`), scenario(`${moreDraws} out.cards = layerOf().querySelectorAll('article').length;`), { base: 'https://news.test/' });
  assert.ok(feed.cards > 1, `feed cards ${feed.cards}`);
  assert.equal(feed.hidden, false);
  assert.equal(feed.display, 'block');
  assert.equal(feed.drawn, true);
});

test('article page with a related-stories list of <article> teasers: the article, not the teasers', { skip: skipChromium || skipBuild }, () => {
  const teasers = Array.from({ length: 5 }, (_, i) => `<article class="teaser"><h3><a href="/world/2026/t${i}">Teaser headline number ${i} about another story</a></h3><p>Teaser summary ${i} in a sentence or two.</p><time datetime="2026-12-0${i + 1}T10:00:00Z">${i}h ago</time></article>`).join('');
  const html = doc('<meta property="og:type" content="article">', `<header><nav><a href="/">Home</a> <a href="/world">World</a></nav></header><main><div class="story">${storyBody}</div><section class="related"><h2>Related stories</h2>${teasers}</section></main>`);
  asArticle(runInPage(html, scenario(artFacts), { base: BASE }));
});

test('article page with comments below it (no og:type): the article, not the comments', { skip: skipChromium || skipBuild }, () => {
  const comments = Array.from({ length: 14 }, (_, i) => `<li class="comment"><a href="/u/${i}">user${i}</a> <time datetime="2026-12-0${(i % 8) + 1}T10:00:00Z">${i}h ago</time><p>Comment by user ${i}: I think the plan for the harbour is a good idea, and I would like to hear more about the budget.</p></li>`).join('');
  const html = doc('', `<main><article><div class="story">${storyBody}</div></article><section id="comments"><h2>Comments</h2><ul>${comments}</ul></section></main>`);
  asArticle(runInPage(html, scenario(artFacts), { base: BASE }));
});

test('article page with a long "most read" sidebar and a newsletter box: the article, not the sidebar', { skip: skipChromium || skipBuild }, () => {
  const side = Array.from({ length: 16 }, (_, i) => `<li><a href="/world/2026/m${i}">Most read item number ${i} with a headline of some length</a></li>`).join('');
  const html = doc('<meta property="og:type" content="article">', `<div class="page"><div class="story">${storyBody}</div><aside><h2>Most read</h2><ol>${side}</ol><div class="newsletter"><h3>Newsletter</h3><p>Get our newsletter every morning, free, in your inbox.</p></div></aside></div>`);
  asArticle(runInPage(html, scenario(artFacts), { base: BASE }));
});

test('a page with no <h1> (a job posting: title in an <h2>, place and team line, Apply button) is read as an article with its meta line and button', { skip: skipChromium || skipBuild }, () => {
  const html = doc('', `<div class="posting"><div class="head"><div class="headline"><h2>Field Guide</h2><div class="cats"><div>Oslo</div><div>Expeditions /</div><div>Full time</div></div></div><div class="btn-wrap"><a class="postings-btn" href="https://jobs.test/acme/1/apply">Apply for this job</a></div></div><div class="body"><div><strong>WHO WE ARE</strong></div>${Array.from({ length: 6 }, (_, i) => `<div>${sentence(i, 'job')} ${sentence(i + 50, 'job')}</div>`).join('')}<div><strong>WHAT YOU WILL DO</strong></div>${Array.from({ length: 4 }, (_, i) => `<div>${sentence(i + 9, 'job')}</div>`).join('')}</div></div>`).replace('<title>t</title>', '<title>Acme - Field Guide</title>');
  const o = runInPage(html, scenario(`${artFacts} out.actions = [...layerOf().querySelectorAll('article .links a')].map((a) => a.textContent + ' ' + a.getAttribute('href'));`), { base: 'https://jobs.test/acme/1' });
  assert.equal(o.cards, 1);
  assert.equal(o.caption, 'Article (Readability)');
  assert.equal(o.tag, 'Article');
  assert.match(o.text, /Field Guide/);
  assert.match(o.text, /Oslo · Expeditions · Full time/, 'the place and team line');
  assert.match(o.text, /WHAT YOU WILL DO/);
  assert.match(o.text, /Sentence 12 of the job text/);
  assert.deepEqual(o.actions, ['Apply for this job https://jobs.test/acme/1/apply', 'Original https://jobs.test/acme/1']);
});

test('article header: author, date and reading time are separate dir=auto parts, so Arabic and Latin do not scramble', { skip: skipChromium || skipBuild }, () => {
  const html = doc('<meta property="og:type" content="article">', `<main><div class="story">${storyBody.replace('<p class="by">By Jane Reporter</p>', '<p class="byline">أحمد السباعي</p><time datetime="2026-03-05T10:00:00Z">5 March</time>')}</div></main>`);
  const o = runInPage(html, scenario(`${richFacts} out.parts = q('.by bdi').map((e) => [e.textContent, getComputedStyle(e).unicodeBidi]); out.byDir = c.querySelector('.by').dir;`), { base: BASE });
  assert.equal(o.parts.length, 3, JSON.stringify(o.parts));
  assert.equal(o.parts[0][0], 'أحمد السباعي');
  assert.match(o.parts[1][0], /^2026-03-05/);
  assert.match(o.parts[2][0], /min read$/);
  assert.ok(o.parts.every((x) => /isolate/.test(x[1])), 'each part is its own isolate');
  assert.equal(o.byDir, 'ltr', 'an English title: the line reads left to right');
  assert.equal(o.by, 'أحمد السباعي · ' + o.parts[1][0] + ' · ' + o.parts[2][0]);
});

test('article header: an Arabic article has its byline line right to left', { skip: skipChromium || skipBuild }, () => {
  const html = doc('<meta property="og:type" content="article">', `<main><div class="story">${storyBody.replace('Headline of the story', 'عنوان الخبر الرئيسي اليوم')}</div></main>`);
  const o = runInPage(html, scenario(`${richFacts} out.byDir = c.querySelector('.by').dir;`), { base: BASE });
  assert.equal(o.byDir, 'rtl');
});

test('article header: a date in the meta line that names the byline day is dropped; another day and non-date parts stay', { skip: skipChromium || skipBuild }, () => {
  const mk = (meta) => doc('<meta property="og:type" content="article">', `<main><header><h1>Headline of the story</h1><div class="m">${meta}</div><time datetime="2026-03-05T10:00:00Z">Mar 5, 2026</time></header><div class="story">${[0, 1, 2, 3, 4, 5, 6].map((i) => para(i)).join('')}</div></main>`);
  const run = (meta) => runInPage(mk(meta), scenario(`${artFacts} out.meta = [...layerOf().querySelectorAll('article .cap')].map((e) => e.textContent);`), { base: BASE });
  const same = run('<span>The economics of jobs</span><span>Mar 5, 2026</span>');
  assert.ok(same.meta.some((m) => m === 'The economics of jobs'), JSON.stringify(same.meta));
  assert.ok(!same.meta.some((m) => /Mar 5, 2026/.test(m)), 'same day dropped: ' + JSON.stringify(same.meta));
  const other = run('<span>The economics of jobs</span><span>Mar 6, 2026</span>');
  assert.ok(other.meta.some((m) => m === 'The economics of jobs · Mar 6, 2026'), 'other day kept: ' + JSON.stringify(other.meta));
  const only = run('<span>Mar 5, 2026</span>');
  assert.ok(!only.meta.some((m) => /2026/.test(m)), 'a meta line that is only the date goes: ' + JSON.stringify(only.meta));
});

test('a feed of long posts is still a feed, never one article', { skip: skipChromium || skipBuild }, () => {
  const post = (i) => `<article class="post"><h2><a href="/p/${i}">Post title number ${i} of the feed</a></h2><div class="who"><a href="/u/${i}">author${i}</a> <time datetime="2026-12-0${i + 1}T10:00:00Z">${i}h ago</time></div>${para(i, 'post')}${para(i + 20, 'post')}</article>`;
  const html = doc('', `<main><h1>Latest posts</h1><div id="feed">${Array.from({ length: 6 }, (_, i) => post(i)).join('')}</div></main>`);
  const o = runInPage(html, scenario(`const r = layerOf(); out.cards = r.querySelectorAll('article').length; out.caption = capText(r); out.tag = capTag(r);`), { base: 'https://blog.test/' });
  assert.ok(o.cards >= 5, `cards ${o.cards}`);
  assert.doesNotMatch(o.caption, /Article \(Readability\)/);
});

// An encyclopedia article: no og:type, no <article>, a long text full of links, and a long reference list the list reader takes for posts.
test('a long article that says nothing about itself, with a long reference list under it: the article, not the references', { skip: skipChromium || skipBuild }, () => {
  const refs = Array.from({ length: 10 }, (_, i) => `<li id="cite_note-${i}"><a href="#cite_ref-${i}">^</a> <cite>"Source title number ${i} of the references". <a href="https://refs.test/s/${i}">Publisher ${i}</a>. 12 May 2020. Retrieved 3 June 2021.</cite></li>`).join('');
  const linked = (i) => `${sentence(i, 'story').replace(/harbour/, '<a href="/wiki/Harbour">harbour</a>')} ${[1, 2, 3, 4, 5].map((k) => sentence(i + 100 * k, 'story')).join(' ')}`;
  const wrap = [(t) => `<div>${t}</div>`, (t) => `<section><p>${t}</p></section>`, (t) => `<p>${t}</p><hr>`, (t) => `<blockquote>${t}</blockquote>`];   // paragraphs that do not repeat one shape, so the list reader finds only the references
  const text = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => wrap[i % 4](linked(i))).join('<h3>A part</h3>');
  const html = doc('', `<div id="content"><h1>Headline of the story</h1><div id="body">${pic(1)}${text}<h2>References</h2><ol class="references">${refs}</ol></div></div>`);
  const o = runInPage(html, scenario(artFacts), { base: 'https://wiki.test/wiki/Story' });
  assert.equal(o.cards, 1, 'one card');
  assert.equal(o.caption, 'Article (Readability)');
  assert.match(o.text, /Headline of the story/);
  assert.match(o.text, /Sentence 7 of the story text/);
  assert.deepEqual(o.imgs, ['https://img.test/pic-1-aaaaaaaa.jpg']);
  assert.equal(o.closed && o.pageSame, true);
});

test('a short page of 12 short items that says nothing about itself stays a list', { skip: skipChromium || skipBuild }, () => {
  const items = Array.from({ length: 12 }, (_, i) => `<li><a href="/n/${i}">Item headline ${i} that is long enough to count as a block</a> <span>by author${i}, 3 hours ago</span></li>`).join('');
  const html = doc('', `<div id="content"><h1>Newest items</h1><ol>${items}</ol></div>`);
  const o = runInPage(html, scenario(artFacts), { base: 'https://list.test/new' });
  assert.notEqual(o.caption, 'Article (Readability)');
});

test('article HTML is never inserted raw: script, event handlers, iframes, javascript: links and styles from the page do not reach the layer', { skip: skipChromium || skipBuild }, () => {
  const html = doc('<meta property="og:type" content="article">', `<main><div class="story"><h1>Headline of the story</h1>${para(0)}<p>Text with <a href="javascript:1" onclick="1">a bad link</a> and <script>1</script><img src="https://img.test/x-aaaaaaaa.jpg" width="640" height="360" onerror="1" style="width:640px;height:360px"> an image.</p><iframe src="https://evil.test/"></iframe>${[1, 2, 3, 4, 5, 6].map((i) => para(i)).join('')}</div></main>`);
  const o = runInPage(html, scenario(`${artFacts} const all = [...layerOf().querySelectorAll('*')]; out.on = all.flatMap((e) => [...e.attributes].map((a) => a.name)).filter((n) => /^on|^style$/i.test(n)); out.frames = layerOf().querySelectorAll('iframe,script,object,embed').length; out.bad = [...layerOf().querySelectorAll('a')].map((a) => a.getAttribute('href')).filter((h) => !/^https?:/.test(h));`), { base: BASE, stripScripts: false });
  assert.equal(o.cards, 1);
  assert.deepEqual(o.on, []);
  assert.equal(o.frames, 0);
  assert.deepEqual(o.bad, []);
});

// The same picture comes twice on one post page: a blurred background copy and the picture itself, one path, different signature
test('single post page: one picture shown as a blurred copy and again (same path, other query) is one picture; a different picture stays', { skip: skipChromium || skipBuild }, () => {
  const paras = Array.from({ length: 6 }, (_, i) => `<p>Paragraph ${i} of the post body that goes on for a while to make real text of it, below the media.</p>`).join('');
  const u = (id, q) => `https://preview.test/p/some-slug-v0-${id}.jpeg?${q}`;
  const html = doc('', `<main><div class="post"><h1>Post Title: I built a thing</h1>
    <img src="${u('abcdefgh12345', 'width=640&s=aaa')}" style="width:400px;height:300px;filter:blur(6px)" alt="">
    <img src="${u('abcdefgh12345', 'width=640&s=bbb')}" style="width:400px;height:300px" alt="">
    <img src="${u('zzzzzzzz98765', 'width=640&s=ccc')}" style="width:400px;height:300px" alt="">
    <div class="body">${paras}</div></div></main>`);
  const o = runInPage(html, scenario(`const r = layerOf(); out.srcs = [...r.querySelectorAll('article img')].map((i) => i.getAttribute('src'));`), { base: 'https://www.reddit.test/r/x/comments/1/thing/' });
  assert.equal(o.srcs.length, 2, o.srcs.join('\n'));
  assert.ok(o.srcs.some((x) => /abcdefgh12345/.test(x)) && o.srcs.some((x) => /zzzzzzzz98765/.test(x)));
});

// An endless list in its own scroll box that unloads old items (LinkedIn, BBC style)
const endless = (limit) => doc('<style>#box{height:400px;overflow:auto}.item{box-sizing:border-box;height:80px}</style>', `<div id="box"><div id="top"></div><div id="list"></div></div>
<script>
const H = 80, WIN = 30; let loaded = 20; const box = document.getElementById('box'), spacer = document.getElementById('top'), list = document.getElementById('list');
function render() { const first = Math.max(0, loaded - WIN); spacer.style.height = first * H + 'px'; list.replaceChildren(); for (let i = first; i < loaded; i++) { const d = document.createElement('div'); d.className = 'item'; d.innerHTML = '<h3><a href="/p/' + i + '">Post number ' + i + ' with a long enough title</a></h3><p>Body text of post ' + i + ', some more words.</p>'; list.appendChild(d); } }
render();
box.addEventListener('scroll', () => { if (box.scrollTop + box.clientHeight >= box.scrollHeight - 120 && loaded < ${limit}) setTimeout(() => { loaded = Math.min(${limit}, loaded + 10); render(); }, 10); });
</script>`);

// A headless page gets scroll events only when it gets a frame, which a virtual-time run gives at its own pace; these pages watch
// the scroll position on a short timer instead, so what is tested is the reader's loop and not the browser's event timing.
const press = `const L = globalThis.__barefeedLayer; const press = async () => { layerOf().querySelector('.more').click(); await new Promise((r) => setTimeout(r, 30)); while (L.state.loading) await new Promise((r) => setTimeout(r, 30)); return L.state.posts.length; };`;
const polled = (limit) => endless(limit).replace(/box\.addEventListener\('scroll', \(\) => \{(.*)\}\);/, (m, body) => `setInterval(() => {${body}}, 5);`);
test('load more: an inner scroll box that unloads old items is walked step by step until 50 posts are read', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(polled(300), scenario(`const r = layerOf(); out.cards = r.querySelectorAll('article').length; out.links = new Set(S().posts.map((p) => p.link)).size; out.inPage = document.querySelectorAll('.item').length; out.firstGone = !document.querySelector('a[href="/p/0"]'); out.note = (r.querySelector('.note') || {}).textContent; out.btn = r.querySelector('.more').textContent; out.winScroll = window.scrollY;
  out.more = await globalThis.__barefeedLayer.loadMore({ settle: 20 }); out.after = S().posts.length; out.afterNote = r.querySelector('.note').textContent;`.replace(/S\(\)/g, 'globalThis.__barefeedLayer.state')), { base: 'https://feed.test/', stripScripts: false });
  assert.ok(o.cards >= 50, `cards ${o.cards}`);
  assert.equal(o.links, o.cards, 'no post twice');
  assert.ok(o.inPage <= 30 && o.firstGone, 'the page really unloaded its old items');
  assert.match(o.note, /reached 50 more|Load more/);
  assert.equal(o.btn, 'Load 50 more');
  assert.ok(o.after >= o.cards + 50, `after ${o.after}`);
});

test('load more: a list that ends stops after three rounds with nothing new and says so', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(polled(35), scenario(`const r = layerOf(); out.cards = r.querySelectorAll('article').length; out.note = r.querySelector('.note').textContent;`), { base: 'https://feed.test/', stripScripts: false });
  assert.equal(o.cards, 35);
  assert.match(o.note, /nothing new in 3 tries/);
});

// ---- round 2: "Load 50 more" pressed again and again ----
const polledFeed = (limit) => polled(limit).replace('<div id="list"></div>', '<div id="list" role="feed"></div>').replace("d.className = 'item';", "d.className = 'item'; d.setAttribute('role', 'article'); d.setAttribute('aria-label', 'Post ' + i);");

for (const [name, html] of [['inner scroller (repeated blocks)', polled(5000)], ['inner scroller (labelled feed)', polledFeed(5000)]]) {
  test(`load more pressed again: ${name} grows by 50 on every press`, { skip: skipChromium || skipBuild }, () => {
    const o = runInPage(html, scenario(`${press} out.n0 = L.state.posts.length; out.route = layerOf().querySelector('.strip').textContent.match(/route \\d/)[0]; out.n1 = await press(); out.n2 = await press(); out.note = layerOf().querySelector('.note').textContent; out.cards = layerOf().querySelectorAll('article').length; out.btn = layerOf().querySelector('.more').textContent;`), { base: 'https://feed.test/', stripScripts: false });
    assert.ok(o.n0 >= 50, `auto ${o.n0} (${o.route})`);
    assert.ok(o.n1 >= o.n0 + 50, `1st press ${o.n0} -> ${o.n1} (${o.route}) ${o.note}`);
    assert.ok(o.n2 >= o.n1 + 50, `2nd press ${o.n1} -> ${o.n2} ${o.note}`);
    assert.equal(o.cards, o.n2);
    assert.equal(o.btn, 'Load 50 more');
  });
}

// A list in the window, items the page adds when the window is near its end; a button; HN-style "More" pages.
const story = (i) => `<div class="story"><h2><a href="/p/${i}">Story title number ${i} in the list</a></h2><p>Summary ${i} of the story, a sentence long.</p></div>`;
const stories = (a, b) => Array.from({ length: b - a }, (_, k) => story(a + k)).join('');
const windowList = doc('<style>li{margin-bottom:40px}</style>', `<ul>${Array.from({ length: 25 }, (_, i) => `<li><a href="/p/${i}">Story title number ${i} in the list</a> <span>by someone ${i}</span></li>`).join('')}</ul><script>
let n = 25; setInterval(() => { if (scrollY > 0 && innerHeight + scrollY >= document.body.scrollHeight - 200) { document.querySelector("ul").insertAdjacentHTML("beforeend", Array.from({ length: 1 }, (_, k) => '<li><a href="/p/' + (n + k) + '">Story title number ' + (n + k) + ' in the list</a> <span>by someone ' + (n + k) + '</span></li>').join('')); n += 1; } }, 5);
</script>`);
const buttonList = (label, attrs = '') => doc('<style>.story{height:100px;box-sizing:border-box}</style>', `<main id="m">${stories(0, 25)}</main><button id="b" ${attrs}>${label}</button><script>
let n = 25; document.getElementById('b').addEventListener('click', () => { document.getElementById('m').insertAdjacentHTML('beforeend', Array.from({ length: 25 }, (_, k) => '<div class="story"><h2><a href="/p/' + (n + k) + '">Story title number ' + (n + k) + ' in the list</a></h2><p>Summary ' + (n + k) + ' of the story, a sentence long.</p></div>').join('')); n += 25; });
</script>`);
const pagesOf = (href) => `(() => { const pg = (p) => '<!doctype html><html><body><table><tbody>' + Array.from({ length: 25 }, (_, k) => { const i = p * 25 + k; return '<tr class="story"><td><a href="p/' + i + '">Story title number ' + i + ' in the list</a><span>Summary ' + i + ' of the story, a sentence long.</span></td></tr>'; }).join('') + '<tr><td><a class="more" rel="next" href="${href}' + (p + 1) + '">More</a></td></tr></tbody></table></body></html>';
  globalThis.__fetched = []; globalThis.fetch = async (u) => { globalThis.__fetched.push(String(u)); const p = Number(String(u).split('=').pop()); return new Response(pg(p)); }; })();`;
const nextPage = doc('', `<table><tbody>${Array.from({ length: 25 }, (_, i) => `<tr class="story"><td><a href="p/${i}">Story title number ${i} in the list</a><span>Summary ${i} of the story, a sentence long.</span></td></tr>`).join('')}<tr><td><a class="more" rel="next" href="/news?p=1">More</a></td></tr></tbody></table>`);

test('load more pressed again: a list in the window, filled when the window nears its end, grows on every press and the layer is never the list read', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(windowList, scenario(`${press} out.n0 = L.state.posts.length; out.n1 = await press(); out.n2 = await press(); out.learned = L.state.shapeSession && L.state.shapeSession.learned && L.state.shapeSession.learned.ids; out.cards = layerOf().querySelectorAll('article').length;`), { base: 'https://feed.test/', stripScripts: false });
  assert.ok(o.n0 >= 50, `auto ${o.n0}`);
  assert.ok(o.n1 >= o.n0 + 50, `1st press ${o.n0} -> ${o.n1}`);
  assert.ok(o.n2 >= o.n1 + 50, `2nd press ${o.n1} -> ${o.n2}`);
  assert.doesNotMatch(o.learned, /#/, `the reader learned the layer's own shadow root as the list: ${o.learned}`);
  assert.equal(o.cards, o.n2);
});

test('more control: a "Show more" button after the list is pressed when scrolling brings nothing', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(buttonList('Show more'), scenario(`${press} out.n0 = L.state.posts.length; out.n1 = await press(); out.note = layerOf().querySelector('.note').textContent;`), { base: 'https://feed.test/', stripScripts: false });
  assert.ok(o.n0 >= 50, `auto ${o.n0}`);
  assert.ok(o.n1 >= o.n0 + 50, `press ${o.n0} -> ${o.n1}`);
  assert.match(o.note, /used the page's "more" control/);
});

test('more control: a menu or a form submit that says "More" is not pressed', { skip: skipChromium || skipBuild }, () => {
  for (const attrs of ['aria-haspopup="menu"', 'aria-expanded="false"']) {
    const o = runInPage(buttonList('More', attrs), scenario(`out.n0 = globalThis.__barefeedLayer.state.posts.length;`), { base: 'https://feed.test/', stripScripts: false });
    assert.equal(o.n0, 25, attrs);
  }
});

test('more control: HN-style "More" link to the next page of the same site is fetched into the list, page after page; a link off the site is not', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(nextPage, scenario(`${press} out.n0 = L.state.posts.length; out.n1 = await press(); out.fetched = globalThis.__fetched; out.injected = L.state.injected.length; out.links = [...layerOf().querySelectorAll('article a')].map((a) => a.href).filter((h) => !h.startsWith('https://news.test/')).length;`, { pre: pagesOf('/news?p=') }), { base: 'https://news.test/news', stripScripts: false });
  assert.ok(o.n0 >= 50, `auto ${o.n0}`);
  assert.ok(o.n1 >= o.n0 + 50, `press ${o.n0} -> ${o.n1}`);
  assert.deepEqual(o.fetched.slice(0, 2), ['https://news.test/news?p=1', 'https://news.test/news?p=2'], 'one page after the other, each once');
  assert.equal(new Set(o.fetched).size, o.fetched.length);
  assert.equal(o.links, 0);
  assert.ok(o.injected > 0);
  assert.equal(o.pageSame, true, 'closing the layer takes the fetched rows out of the page again');
  const off = runInPage(nextPage.replace('/news?p=1', 'https://elsewhere.test/news?p=1'), scenario(`out.n0 = globalThis.__barefeedLayer.state.posts.length; out.fetched = globalThis.__fetched;`, { pre: pagesOf('/news?p=') }), { base: 'https://news.test/news', stripScripts: false });
  assert.equal(off.n0, 25);
  assert.deepEqual(off.fetched, []);
});

test('more control: items fetched from the next page keep no event attributes and no javascript: addresses, so nothing of the fetched page runs in the host page', { skip: skipChromium || skipBuild }, () => {
  const hostile = `<tr class="story"><td><img src="data:image/x,bad" onerror="window.__onerror=(window.__onerror||0)+1"><a href="javascript:window.__js=1">Hostile story title in the list</a><span onclick="window.__c=1">Summary of it, a sentence long.</span><iframe srcdoc="<script>parent.__srcdoc=1<\\/script>"></iframe><svg><a xlink:href="javascript:window.__x=1"><text>x</text></a></svg><meta http-equiv="refresh" content="3600;url=https://elsewhere.test/"><object data="/plugin.swf"></object><form><button formaction="javascript:window.__f=1">b</button></form></td></tr>`;
  const pre = pagesOf('/news?p=').replace("<table><tbody>' +", `<table><tbody>${hostile}' +`);
  const o = runInPage(nextPage, scenario(`${press} out.n0 = L.state.posts.length; out.n1 = await press(); await new Promise((r) => setTimeout(r, 300));
    out.injected = L.state.injected.length; out.fired = window.__onerror || 0; out.handlers = document.querySelectorAll('[onerror],[onclick]').length;
    out.srcdoc = window.__srcdoc || 0; out.live = [...document.querySelectorAll('iframe,object,meta[http-equiv],a,[formaction]')].filter((e) => e.matches('iframe,object,meta') || [...e.attributes].some((a) => /^javascript:/i.test(a.value))).length;
    out.jsHrefs = [...document.querySelectorAll('a')].filter((a) => /^javascript:/i.test(a.getAttribute('href') || '')).length; out.kept = document.querySelectorAll('a[href^="https://news.test/news/p/"],a[href^="https://news.test/p/"]').length;`, { pre }), { base: 'https://news.test/news', stripScripts: false });
  assert.ok(o.injected > 0, 'rows were fetched into the page');
  assert.equal(o.fired, 0, 'an onerror of the fetched page ran in the host page');
  assert.equal(o.handlers, 0, 'event attributes were kept');
  assert.equal(o.jsHrefs, 0, 'a javascript: address was kept');
  assert.equal(o.srcdoc, 0, 'a script in an iframe srcdoc ran in the host page');
  assert.equal(o.live, 0, 'an iframe, object, meta refresh or javascript: svg / form address was kept');
  assert.ok(o.kept > 0, 'ordinary links are still there');
});

// ---- round 2: video stills and slow lazy pictures ----
test('lazy thumbnails: a page that needs a moment on screen before it sets the address gets that moment', { skip: skipChromium || skipBuild }, () => {
  const html = doc('', `<div style="height:300px"></div><div id="contents">${videoItems.replace(/height:180px/g, 'height:900px').replace(/<img class="th" alt=""/g, '<img class="th lazy" alt=""')}</div>
    <script>setInterval(() => document.querySelectorAll('.lazy:not([src])').forEach((i) => { const r = i.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) { i._t = (i._t || 0) + 10; if (i._t >= 90) i.src = 'https://img.test/slow-' + Math.random() + '.jpg'; } }), 10);</script>`);
  const o = runInPage(html, scenario(`const r = layerOf(); out.srcs = r.querySelectorAll('article img').length; out.scroll = window.scrollY;`, { runOpts: ', autoFill: false' }), { base: 'https://video.test/watch?v=now', stripScripts: false });
  assert.equal(o.scroll, 0);
  assert.equal(o.srcs, 8, 'each picture was kept on screen long enough to load');
});

const ytLinks = Array.from({ length: 5 }, (_, i) => `https://www.youtube.com/watch?v=dQw4w9WgXc${i}`);
const linkList = (hrefs) => doc('', `<ul>${hrefs.map((h, i) => `<li><a href="${h}">Story title number ${i} in the list</a> <span>by someone ${i}</span> <a href="/s/${i}">${i} comments</a></li>`).join('')}</ul>`);
test('video stills: a card whose link is a YouTube video gets its published still; a host with no public still keeps no invented one', { skip: skipChromium || skipBuild }, () => {
  const hrefs = [...ytLinks, 'https://youtu.be/abcdefghij1', 'https://vimeo.com/123456789', 'https://example.org/a-story'];
  const o = runInPage(linkList(hrefs), scenario(`const r = layerOf(); out.imgs = [...r.querySelectorAll('article img')].map((i) => i.getAttribute('src')); out.ph = r.querySelectorAll('a.vph').length; out.cards = r.querySelectorAll('article').length;`, { runOpts: ', autoFill: false' }), { base: 'https://lobste.rs/' });
  assert.equal(o.cards, 8);
  assert.deepEqual(o.imgs, [...ytLinks.map((h) => `https://i.ytimg.com/vi/${h.split('=')[1]}/hqdefault.jpg`), 'https://i.ytimg.com/vi/abcdefghij1/hqdefault.jpg']);
  assert.equal(o.ph, 0);
});

test('video stills: on a video page, cards that link back to that same video (its comments) get no still; other videos do', { skip: skipChromium || skipBuild }, () => {
  const hrefs = ['https://www.youtube.com/watch?v=dQw4w9WgXc0&lc=Ugx1', 'https://www.youtube.com/watch?v=dQw4w9WgXc0&lc=Ugx2', 'https://www.youtube.com/watch?v=dQw4w9WgXc0&lc=Ugx3', 'https://www.youtube.com/watch?v=dQw4w9WgXc0&lc=Ugx4', 'https://www.youtube.com/watch?v=otherVideo1'];
  const o = runInPage(linkList(hrefs), scenario(`const r = layerOf(); out.imgs = [...r.querySelectorAll('article img')].map((i) => i.getAttribute('src')); out.ph = r.querySelectorAll('a.vph').length; out.cards = r.querySelectorAll('article').length;`, { runOpts: ', autoFill: false' }), { base: 'https://www.youtube.com/watch?v=dQw4w9WgXc0' });
  assert.equal(o.ph, 0, 'no video box on a comment either');
  assert.equal(o.cards, 5);
  assert.deepEqual(o.imgs, ['https://i.ytimg.com/vi/otherVideo1/hqdefault.jpg']);
});

test('more control: a next page that cannot be fetched is said, and the loop ends normally with what it has', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(nextPage, scenario(`out.n0 = globalThis.__barefeedLayer.state.posts.length; out.note = layerOf().querySelector('.note').textContent;`, { pre: "globalThis.fetch = async () => { throw new TypeError('blocked by the page policy'); };" }), { base: 'https://news.test/news', stripScripts: false });
  assert.equal(o.n0, 25);
  assert.match(o.note, /nothing new in 3 tries.*the next page could not be fetched \(blocked by the page policy\)/);
  assert.doesNotMatch(o.note, /failed:/);
});

test('more control: a next page the site refuses is said, and the reading carries why it ended short', { skip: skipChromium || skipBuild }, () => {
  for (const status of [429, 503]) {
    const o = runInPage(nextPage, scenario(`out.cut = globalThis.__barefeedLayer.reading().cut; out.note = layerOf().querySelector('.note').textContent;`, { pre: `globalThis.fetch = async () => new Response('Sorry', { status: ${status} });` }), { base: 'https://news.test/news', stripScripts: false });
    assert.match(o.note, new RegExp(`the next page could not be fetched \\(the site answered ${status}\\)`));
    assert.equal(o.cut, `The next page could not be loaded (the site answered ${status}).`);
  }
});

// ---- a sectioned news page: several sections, each a grid of story cards (one slot of each grid holds three stories) ----
const storyCard = (id) => `<div class="card"><a href="/story/${id}"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="300" height="160"><h3>Story headline number ${id} about something that matters</h3></a><p>Summary of story ${id} in one sentence.</p></div>`;
const sectioned = (head) => doc(head, `<main>${[0, 1, 2].map((s) => `<section><h2>Section ${s}</h2><div class="grid">${storyCard(`${s}-0`)}${storyCard(`${s}-1`)}<div class="slot">${[2, 3, 4].map((k) => storyCard(`${s}-${k}`)).join('')}</div>${storyCard(`${s}-5`)}${storyCard(`${s}-6`)}</div></section>`).join('')}</main>`);

test('sectioned page: every story of every section is its own card, no merged warning', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(sectioned(''), scenario(`${describe}
  out.links = [...layerOf().querySelectorAll('article a[href]')].map((a) => a.getAttribute('href')).filter((h) => /story/.test(h)); out.texts = [...layerOf().querySelectorAll('article')].map((c) => c.textContent);`), { base: 'https://news.test/' });
  assert.equal(o.cards, 21, 'three sections of seven stories');
  assert.doesNotMatch(o.caption, /Warning|many sections/);
  assert.equal(new Set(o.links).size, 21);
  assert.ok(o.texts.every((t) => (t.match(/Story headline/g) || []).length === 1), 'one headline per card');
});

test('prose with several inline links is not cut into pieces', { skip: skipChromium || skipBuild }, () => {
  const para = (i) => `<p>Paragraph ${i} of an essay that goes on for a good while about one subject, with <a href="/a/${i}">a long link text number one ${i}</a> and <a href="/b/${i}">a long link text number two ${i}</a> inside the sentence.</p>`;
  const o = runInPage(doc('', `<article><h1>An essay</h1>${Array.from({ length: 12 }, (_, i) => para(i)).join('')}</article>`), scenario(describe), { base: 'https://blog.test/' });
  assert.ok(o.cards <= 12, `cards ${o.cards}`);
});

// A front page of mixed sections: single-story items and sections of 3 to 5 stories side by side. The median item is already a
// section, so "far longer than the median" finds nothing to cut; the reference is a single card. Each section also repeats
// one short label link (3 times): those are labels, not stories.
test('mixed sections: sections of several stories are cut into their stories whatever the median item is; a repeated label link is no story', { skip: skipChromium || skipBuild }, () => {
  const lab = '<div class="lab"><a href="/t/sport">Sport news</a></div>';
  const blk = (id, n) => `<div class="blk">${Array.from({ length: n }, (_, k) => (k % 2 ? lab : '') + storyCard(`${id}-${k}`)).join('')}${lab}</div>`;
  const html = doc('', `<main>${[1, 1, 1, 1, 1, 1, 3, 4, 5, 3, 4, 5].map((n, i) => blk(i, n)).join('')}</main>`);
  const o = runInPage(html, scenario(`${describe} out.links = [...layerOf().querySelectorAll('article a[href]')].map((a) => a.getAttribute('href'));`), { base: 'https://news.test/' });
  assert.equal(o.cards, 6 + 24, 'every story is its own card');
  assert.equal(o.links.filter((h) => /\/t\/sport/.test(h)).length, 0, 'no label card');
  assert.doesNotMatch(o.caption, /Warning|many sections/);
});

// Playable video in the card: a plain file Firefox plays itself (<video src>, <source type=mp4/webm/ogg>) is played in the card;
// HLS / DASH is not playable without a library, so such a card keeps its still and the link.
const videoPosts = (inner) => doc('', `<div id="contents">${Array.from({ length: 8 }, (_, i) => `<div class="v"><h3><a href="/watch/${i}">Video title number ${i} for the list</a></h3><span>Channel ${i}</span>${inner(i)}</div>`).join('')}</div>`);
const videoFacts = `const r = layerOf(); out.cards = r.querySelectorAll('article').length;
  out.vids = [...r.querySelectorAll('article video')].map((v) => ({ src: v.getAttribute('src'), poster: v.getAttribute('poster'), controls: v.controls, preload: v.getAttribute('preload'), muted: v.muted, autoplay: v.autoplay }));
  out.imgs = r.querySelectorAll('article img').length; out.links = [...r.querySelectorAll('article a')].filter((a) => /video/.test(a.textContent)).length;`;
const vidBase = { base: 'https://video.test/' };

test('video in the card: a <video><source type=video/mp4> post plays in the card (controls, preload none, muted, no autoplay) and keeps the video link', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(videoPosts((i) => `<video poster="https://img.test/p${i}.jpg" width="320" height="180" style="display:block"><source src="https://cdn.test/v${i}.mp4" type="video/mp4"><source src="https://cdn.test/v${i}.m3u8" type="application/vnd.apple.mpegURL"></video>`), scenario(videoFacts), vidBase);
  assert.equal(o.vids.length, 8);
  assert.deepEqual(o.vids[0], { src: 'https://cdn.test/v0.mp4', poster: 'https://img.test/p0.jpg', controls: true, preload: 'none', muted: true, autoplay: false });
  assert.equal(o.links, 8, 'the video link stays');
  assert.equal(o.imgs, 0, 'the still is the player poster, not a second picture');
});

test('video in the card: a post whose video is only HLS keeps the still and the link, no player', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(videoPosts((i) => `<video poster="https://img.test/p${i}.jpg" width="320" height="180" style="display:block"><source src="https://cdn.test/v${i}/HLSPlaylist.m3u8?f=hd" type="application/vnd.apple.mpegURL"></video>`), scenario(videoFacts), vidBase);
  assert.equal(o.vids.length, 0);
  assert.equal(o.imgs, 8);
  assert.equal(o.links, 8);
});

test('video in the card: a post with a poster only keeps the still and the link, no player', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(videoPosts((i) => `<video poster="https://img.test/p${i}.jpg" width="320" height="180" style="display:block"></video>`), scenario(videoFacts), vidBase);
  assert.equal(o.vids.length, 0);
  assert.equal(o.imgs, 8);
  assert.equal(o.links, 8);
});

test('video in the card: a media JSON the page declares that names mp4 files gives the file up to 854 px; HLS beside it is ignored; a non-http file is never kept', { skip: skipChromium || skipBuild }, () => {
  const json = (i) => JSON.stringify({ playbackMp4s: { permutations: [220, 480, 854, 1920].map((w) => ({ source: { dimensions: { width: w, height: w * 2 }, url: `https://cdn.test/${i}/res_${w}.mp4?m=DASH` } })) } }).replace(/"/g, '&quot;');
  const o = runInPage(videoPosts((i) => `<div class="pl" media-json="x" packaged-media-json="${json(i)}" src="https://cdn.test/${i}/HLSPlaylist.m3u8" poster="https://img.test/p${i}.jpg" style="display:block;width:320px;height:180px"></div>`), scenario(videoFacts), vidBase);
  assert.equal(o.vids.length, 8);
  assert.equal(o.vids[0].src, 'https://cdn.test/0/res_220.mp4?m=DASH', 'largest listed file whose long side is up to 854 px (width 220, height 440)');
  const bad = runInPage(videoPosts((i) => `<video poster="https://img.test/p${i}.jpg" src="javascript:alert(1)" width="320" height="180" style="display:block"></video><video src="blob:https://video.test/${i}" width="320" height="180" style="display:block"></video>`), scenario(videoFacts), vidBase);
  assert.equal(bad.vids.length, 0);
});

// A list that loads more only when a sentinel below it comes into view (a real IntersectionObserver), after a short network
// delay. (Run in a painting browser: an IntersectionObserver only reports on a rendered frame.) `sections`: each batch arrives as its own new container after the last one (a result list that adds a section per
// batch), else into the one container. Batches of 20, 12 in all.
const sentinelList = (sections) => doc('<style>.item{height:90px;box-sizing:border-box}#end{height:40px}</style>', `<main id="main">${sections ? '<section><div class="c" id="c0"></div></section>' : '<div class="c" id="c0"></div>'}</main><div id="end"></div><script>
let n = 0, batches = 0, busy = false;
const add = () => {
  const html = Array.from({ length: 20 }, (_, k) => { const i = n + k; return '<div class="item"><h3><a href="/v/' + i + '">Video title number ' + i + ' in the list</a></h3><p>Channel number ' + i + '</p></div>'; }).join('');
  if (${sections} && batches) { const s = document.createElement('section'); s.innerHTML = '<div class="c">' + html + '</div>'; document.getElementById('main').appendChild(s); }
  else document.querySelector('.c').insertAdjacentHTML('beforeend', html);
  n += 20; batches++; busy = false;
};
add();
new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting) && !busy && batches < 12) { busy = true; setTimeout(add, 10); } }).observe(document.getElementById('end'));
</script>`);
for (const sections of [false, true]) {
  test(`load more pressed again: a list that grows when a sentinel below it intersects the window (${sections ? 'each batch is a new section container' : 'one container'}) grows by 50 on every press`, { skip: skipChromium || skipBuild }, async () => {
    const o = await runInLivePage(sentinelList(sections), scenario(`${press} out.n0 = L.state.posts.length; out.n1 = await press(); out.n2 = await press(); out.note = layerOf().querySelector('.note').textContent; out.cards = layerOf().querySelectorAll('article').length;`, { runOpts: ', settleMs: 150' }), { base: 'https://feed.test/' });
    assert.ok(o.n0 >= 50, `auto ${o.n0} ${o.note}`);
    assert.ok(o.n1 >= o.n0 + 50, `1st press ${o.n0} -> ${o.n1} ${o.note}`);
    assert.ok(o.n2 >= o.n1 + 50, `2nd press ${o.n1} -> ${o.n2} ${o.note}`);
    assert.equal(o.cards, o.n2);
  });
}

// A virtualised window-scrolled timeline (labelled feed: <article> rows, each in an absolutely positioned <li> moved by translateY inside one
// tall <ul>; only the rows near the window are in the page; the next batch of rows is added when the window nears the bottom). Row 0 is a
// long notice that is no post (a service announcement), so the first read finds few posts while the page holds a lot of text.
// Options: rows `from` to `from + run - 1` are reposts (read, then dropped); `over` px of rows kept in the page beyond the view;
// `boxed`: the list scrolls in its own box, not the window; `plain`: headline cards in bare divs, no list or article marks (read by DOM shape); `held`: no
// batch beyond that many rows until window.__go is set; `notice: false`: row 0 is a post like the others. window.__back is the furthest the page was seen to move backwards.
const virtualTimeline = ({ from = 15, run = 0, over = 3000, boxed = false, plain = false, held = 0, notice = true } = {}) => doc('<style>body{margin:0}#box{height:700px;overflow:auto}main{width:600px;margin:0 auto}ul{margin:0;padding:0;position:relative}li{list-style:none}article{height:500px;box-sizing:border-box;padding:8px}</style>', `${boxed ? '<div id="box">' : ''}<main><h1>Home</h1><section aria-labelledby="tl"><h2 id="tl">Your Home Timeline</h2><div><${plain ? 'div' : 'ul'} id="ul" style="display:block;position:relative;height:10400px"></${plain ? 'div' : 'ul'}></div></section></main>${boxed ? '</div>' : ''}<script>
const H = 520, OVER = ${over}, BATCH = 20, box = document.getElementById('box'); window.__back = 0; let far = 0; let total = 20, busy = false; const ul = document.getElementById('ul'), live = new Map();
const repost = (i) => i >= ${from} && i < ${from + run} ? '<div><a href="/u' + (i % 7) + '"><span>User ' + (i % 7) + ' reposted</span></a></div>' : '';
const card = (i) => '<div class="post"><div><span>User ' + (i % 7) + (repost(i) ? ' reposted' : ' wrote') + '</span></div><h3><a href="/p/' + i + '">Story number ' + i + ' about topic ' + (i * 37 % 101) + ' for the reader</a></h3><p>A summary sentence for story ' + i + ' of the day.</p></div>';
const row = (i) => ${plain} ? card(i) : ${notice} && i === 0 ? '<div><div role="heading" aria-level="1">Update on the service</div><div dir="auto"><span>' + 'This notice explains a policy in many words. '.repeat(60) + '</span></div></div>'
  : '<div role="link" data-href="/u' + (i % 7) + '/status/' + (9000 + i) + '"><article>' + repost(i) + '<div><a href="/u' + (i % 7) + '"><span>User ' + (i % 7) + '</span></a> <a href="/u' + (i % 7) + '/status/' + (9000 + i) + '">' + (1 + i % 23) + 'h</a></div><div dir="auto"><span>Post number ' + i + ' says something distinct about topic ' + (i * 37 % 101) + ' for the reader.</span></div></article></div>';
const render = () => {
  const y = box ? box.scrollTop : scrollY, h = box ? box.clientHeight : innerHeight;
  const top = ul.getBoundingClientRect().top - (box ? box.getBoundingClientRect().top : 0) + y, a = y - top - OVER, b = y + h - top + OVER;
  for (const [i, li] of [...live]) if (i * H + H <= a || i * H >= b) { live.delete(i); li.remove(); }
  for (let i = 0; i < total; i++) if (i * H + H > a && i * H < b && !live.has(i)) {
    const li = document.createElement(${plain} ? 'div' : 'li'); li.className = 'row'; li.dataset.index = i; li.style.cssText = 'left:0;position:absolute;top:0;width:100%;transform:translateY(' + i * H + 'px)'; li.innerHTML = row(i); ul.appendChild(li); live.set(i, li);
  }
  if (!busy && (!${held} || total < ${held} || window.__go) && y + h > top + total * H - 1500) { busy = true; setTimeout(() => { total += BATCH; ul.style.height = total * H + 'px'; busy = false; render(); }, 60); }
};
let queued = false; addEventListener('scroll', () => {
  const y = box ? box.scrollTop : scrollY; window.__back = Math.max(window.__back, far - y); far = Math.max(far, y);
  if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render(); }); } }, true); render();
</script>`);
test('load more: a labelled timeline whose rows are <article>s is a list even when the first read finds few posts next to a long notice (not one article)', { skip: skipChromium || skipBuild }, async () => {
  const o = await runInLivePage(virtualTimeline(), scenario(`${press} out.n0 = L.state.posts.length; out.single = L.state.single; out.n1 = await press(); out.n2 = await press(); out.note = (layerOf().querySelector('.note') || {}).textContent; out.cards = layerOf().querySelectorAll('article').length;`, { runOpts: ', settleMs: 150' }), { base: 'https://feed.test/home' });
  assert.equal(o.single, false, 'read as one article');
  assert.ok(o.n0 >= 50, `auto ${o.n0} ${o.note}`);
  assert.ok(o.n1 >= o.n0 + 50, `1st press ${o.n0} -> ${o.n1} ${o.note}`);
  assert.ok(o.n2 >= o.n1 + 50, `2nd press ${o.n1} -> ${o.n2} ${o.note}`);
  assert.equal(o.cards, o.n2);
});

const runFacts = `out.route = L.state.stats.route.id; out.reposts = L.state.stats.dropped.repost; out.note = (layerOf().querySelector('.note') || {}).textContent; out.cards = layerOf().querySelectorAll('article').length;`;
for (const [name, opts, route] of [['the window (labelled feed)', {}, 3], ['an inner scroll box (labelled feed)', { boxed: true }, 3], ['the window (repeated blocks)', { plain: true, over: 1500 }, 4]]) {
  test(`load more: a long run of dropped reposts is passed, never moving back, in ${name}`, { skip: skipChromium || skipBuild }, async () => {
    const o = await runInLivePage(virtualTimeline({ run: 12, over: 600, notice: false, ...opts }), scenario(`const L = globalThis.__barefeedLayer; out.n = L.state.posts.length; out.back = window.__back; ${runFacts}`, { runOpts: ', settleMs: 150' }), { base: 'https://feed.test/home' });
    assert.equal(o.route, route);
    assert.ok(o.n >= 50, `auto ${o.n} ${o.note}`);
    assert.equal(o.reposts, 12);
    assert.equal(o.back, 0, 'the page moved backwards');
    assert.equal(o.cards, o.n);
  });
}
for (const [name, boxed] of [['the window', false], ['an inner scroll box', true]]) {
  test(`load more pressed again after a load that ended among dropped reposts carries on from there, never moving back, in ${name}`, { skip: skipChromium || skipBuild }, async () => {
    // the list stops at row 20, inside the reposts (rows 15 to 39), with the next batch late; it arrives before the second press
    const o = await runInLivePage(virtualTimeline({ run: 25, over: 2000, held: 20, notice: false, boxed }), scenario(`${press} out.n0 = L.state.posts.length; const box = document.getElementById('box'); const at = () => (box ? box.scrollTop : window.scrollY);
      const at0 = at(); window.__go = true; (box || window).dispatchEvent(new Event('scroll')); await new Promise((r) => setTimeout(r, 200)); window.__back = 0; out.n1 = await press(); out.on = at() - at0; out.back = window.__back; ${runFacts}`, { runOpts: ', settleMs: 150' }), { base: 'https://feed.test/home' });
    assert.ok(o.n0 < 20, `the first load ran past the reposts: ${o.n0}`);
    assert.ok(o.n1 >= o.n0 + 50, `press ${o.n0} -> ${o.n1} ${o.note}`);
    assert.ok(o.on > 0 && o.back === 0, `moved back ${o.back} px`);
    assert.equal(o.cards, o.n1);
  });
}

// a real Esc press with the keyboard focus inside an iframe of the page: the key goes to the iframe's window, so the layer must hold focus itself
test('Esc closes the layer when the page had its keyboard focus moved into an iframe of the page after it opened (real key press)', { skip: skipChromium || skipBuild }, async () => {
  const html = doc('', `<main>${Array.from({ length: 8 }, (_, i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`).join('')}</main><iframe id="f" srcdoc="<input id=i>" style="width:200px;height:50px"></iframe><div style="height:4000px"></div>`);
  const expr = `(async () => { globalThis.__bfNoAuto = true; (0, eval)(${lit(built)});
    window.scrollTo(0, 120);
    await globalThis.__barefeed.run({ settleMs: 20 });
    const f = document.getElementById('f'); f.contentDocument.getElementById('i').focus(); f.contentWindow.focus();   // the page puts the keyboard in a frame after the layer is open
    for (let i = 0; i < 100 && document.activeElement === f; i++) await new Promise((r) => setTimeout(r, 50));   // the layer's check comes round
    return !!document.getElementById('barefeed-layer'); })()`;
  const o = await runInLivePage(html, expr, { base: 'https://news.test/', key: 'Escape', then: `({ closed: !document.getElementById('barefeed-layer'), y: window.scrollY })` });
  assert.equal(o.closed, true, 'the layer is still open after Esc');
  assert.equal(o.y, 120, 'the page scroll is not put back');
});

// ---- close works at any moment ----
const listPage = (extra = '', tall = true) => doc('', `<main>${Array.from({ length: 8 }, (_, i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`).join('')}</main>${extra}${tall ? '<div style="height:4000px"></div>' : ''}`);
const esc = "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));";
const tick = (ms) => `await new Promise((r) => setTimeout(r, ${ms}));`;

test('close during a running load: the loop stops, the page own control is not pressed afterwards, scroll is put back, no layer reappears', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(listPage('<button id="more" onclick="window.__pressed=(window.__pressed||0)+1">Load more</button>'), scenario(`
  window.__pressed = 0;
  const p = globalThis.__barefeedLayer.loadMore({ settle: 150, want: 50, cap: 60000 });
  ${tick(40)}
  ${esc}
  out.closedAtOnce = !document.getElementById('barefeed-layer') && !globalThis.__barefeedLayer;
  const pressedAtClose = window.__pressed;
  const r = await p;
  ${tick(1200)}
  out.pressedAfterClose = window.__pressed - pressedAtClose;
  out.scrollY = window.scrollY;
  out.layers = document.querySelectorAll('#barefeed-layer').length;
  out.settled = r.added === 0;`), { base: 'https://news.test/', stripScripts: false });
  assert.equal(o.closedAtOnce, true);
  assert.equal(o.pressedAfterClose, 0, 'the load went on after close and pressed the page control');
  assert.equal(o.scrollY, 0, 'scroll position restored');
  assert.equal(o.layers, 0);
  assert.equal(o.settled, true);
  assert.equal(o.closed && o.pageSame, true);
});

test('close after the page replaces its body: the button still closes, and a toggle closes too', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(listPage('', false), scenario(`
  const nb = document.createElement('body'); nb.innerHTML = '<p>the page drew itself again</p>';
  document.body.replaceWith(nb);
  out.stillThere = !!layerOf();
  const close = [...layerOf().querySelectorAll('button')].find((b) => /Close/.test(b.textContent));
  close.click();
  out.closedByButton = !document.getElementById('barefeed-layer') && !globalThis.__barefeedLayer;`).replace('const body0 = document.body.outerHTML;', 'const body0 = null;'), { base: 'https://news.test/' });
  assert.equal(o.stillThere, true);
  assert.equal(o.closedByButton, true);
});

test('toggle twice: the second press closes the open layer, the third opens a new one; a layer left by a dead earlier copy is removed by the press', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(listPage('', false), scenario(`
  out.opened = !!layerOf();
  out.second = (await globalThis.__barefeed.run({ settleMs: 20 })).closed === true && !document.getElementById('barefeed-layer');
  await globalThis.__barefeed.run({ settleMs: 20 });
  out.third = document.querySelectorAll('#barefeed-layer').length;
  delete globalThis.__barefeedLayer;   // what a reloaded extension looks like: the layer is in the page, nothing alive owns it
  out.orphanPress = (await globalThis.__barefeed.run({ settleMs: 20 })).closed === true;
  out.orphanGone = document.querySelectorAll('#barefeed-layer').length;`), { base: 'https://news.test/' });
  assert.equal(o.opened, true);
  assert.equal(o.second, true);
  assert.equal(o.third, 1);
  assert.equal(o.orphanPress, true);
  assert.equal(o.orphanGone, 0, 'a layer nothing owns stayed on the page');
});

test('a page element that uses the id barefeed-layer is not taken for a leftover layer: it stays and the layer opens on the first press', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('', `<div id="barefeed-layer" class="page-own">mine</div><main>${Array.from({ length: 8 }, (_, i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`).join('')}</main>`), scenario(`
  out.pageOwn = document.querySelectorAll('.page-own').length;
  out.layers = [...document.querySelectorAll('#barefeed-layer')].filter((e) => e.shadowRoot).length;`), { base: 'https://news.test/' });
  assert.equal(o.pageOwn, 1, 'the page element was removed');
  assert.equal(o.layers, 1, 'the layer did not open on the first press');
});

test('a modal dialog the page opens over the layer does not make Close unreachable', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(listPage('<dialog id="wall">Sign in to continue</dialog>', false), scenario(`
  const closeBtn = () => [...layerOf().querySelectorAll('button')].find((b) => /Close/.test(b.textContent));
  const reachable = () => { const r = closeBtn().getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === document.getElementById('barefeed-layer'); };
  out.before = reachable();
  document.getElementById('wall').showModal();
  ${tick(50)}
  out.after = reachable();`), { base: 'https://news.test/' });
  assert.equal(o.before, true);
  assert.equal(o.after, true, 'the page dialog sits over the layer and takes its clicks');
});

// ---- right-to-left pages ----
test('a right-to-left page keeps the layer frame as it is: column centred in the viewport, left-to-right frame, each post text dir=auto', { skip: skipChromium || skipBuild }, () => {
  const ar = (i) => `<div class="card"><h3><a href="/n/${i}">${i % 2 ? `عنوان الخبر رقم ${i} عن موضوع مهم جدا` : `Headline number ${i} about a story that matters`}</a></h3><p>${i % 2 ? 'هذا نص الخبر الطويل الذي يشرح ما حدث اليوم في المدينة' : 'A summary sentence in English for story ' + i}</p></div>`;
  const page = `<!doctype html><html dir="rtl" lang="ar"><head><title>t</title></head><body><main>${Array.from({ length: 8 }, (_, i) => ar(i)).join('')}</main></body></html>`;
  const o = runInPage(page, scenario(`const r = layerOf(); const c = r.querySelector('.col').getBoundingClientRect(); const L = r.querySelector('.layer');
  out.vw = L.clientWidth; out.left = c.left; out.right = c.right; out.vwFull = innerWidth;
  out.dirs = [...r.querySelectorAll('article p')].map((p) => p.getAttribute('dir'));
  out.frameDir = [getComputedStyle(r.querySelector('.strip')).direction, getComputedStyle(r.querySelector('.col')).direction, getComputedStyle(r.querySelector('.links')).direction];
  out.barFirst = r.querySelector('.bar').firstElementChild.getBoundingClientRect().left;
  out.arabicAligned = [...r.querySelectorAll('article p')].filter((p) => /[\\u0600-\\u06ff]/.test(p.textContent)).map((p) => getComputedStyle(p).direction);
  out.cards = r.querySelectorAll('article').length;`), { base: 'https://news.test/' });
  assert.ok(o.cards >= 6);
  assert.ok(o.dirs.length && o.dirs.every((d) => d === 'auto'), o.dirs.join());
  assert.deepEqual(o.frameDir, ['ltr', 'ltr', 'ltr']);
  assert.ok(o.left >= 0 && o.right <= o.vwFull, `column ${o.left}..${o.right} in ${o.vwFull}`);
  assert.ok(Math.abs(o.left - (o.vw - o.right)) < 2 && o.left > 100, `column off centre: ${o.left}..${o.right} in ${o.vw} (scrollbar excluded)`);
  assert.ok(o.barFirst < 40, 'the layer title starts at the left, as on a left-to-right page');
  assert.ok(o.arabicAligned.every((d) => d === 'rtl'), 'Arabic text reads right-to-left inside its card');
});

// ---- the article card reads like a reader view: inline links and emphasis, lists, quotes, tables, a header ----
const richBody = `<h1>Headline of the story</h1><p class="by">By Jane Reporter</p>${pic(1)}
  <p>Intro with <a href="/wiki/Harbour">a good link</a>, <a href="javascript:alert(1)" onclick="1">a bad link</a>, <em>some emphasis</em> and <b>bold <i>both</i></b>. ${sentence(0, 'story')} ${sentence(1, 'story')}</p>
  <ul><li>First item with <a href="https://other.test/x">a link</a><ul><li>Nested item</li></ul></li><li>Second item</li></ul>
  <ol><li>Step one</li><li>Step two</li></ol>
  <blockquote><p>A quoted <em>line</em> from someone.</p></blockquote>
  <table><tr><th>Name</th><th colspan="2">Score</th></tr><tr><td>Ann</td><td>1</td><td><a href="/ann">2</a></td></tr></table>
  <figure><img src="https://img.test/fig-bbbbbbbb.jpg" width="640" height="360" alt=""><figcaption>The caption of the figure</figcaption></figure>
  ${[2, 3, 4, 5].map((i) => para(i)).join('')}`;
const richFacts = `const c = layerOf().querySelector('article'); const q = (s) => [...c.querySelectorAll(s)];
  out.cards = layerOf().querySelectorAll('article').length; out.cls = c.className;
  out.links = q('p a').map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel]); out.em = q('em').map((e) => e.textContent); out.strong = q('strong').map((e) => e.textContent);
  out.nested = q('ul > li > ul > li').map((e) => e.textContent); out.ul = q('.read > ul > li').map((e) => e.firstChild.textContent); out.ol = q('ol > li').map((e) => e.textContent);
  out.quote = q('blockquote').map((e) => e.textContent); out.cells = q('.tw table tr').map((tr) => [...tr.children].map((x) => x.tagName + x.textContent + x.colSpan)); out.cellLink = q('td a').map((a) => a.getAttribute('href'));
  out.order = [...c.children].map((e) => e.tagName === 'DIV' && e.className === 'tw' ? 'table' : e.tagName === 'FIGURE' ? 'fig' : e.tagName + (e.className ? '.' + e.className : ''));
  out.site = (q('.site a')[0] || {}).textContent; out.siteHref = (q('.site a')[0] || {}).getAttribute('href'); out.title = q('h2').map((e) => e.textContent); out.by = (q('.by')[0] || {}).textContent; out.hr = q('hr').length;
  out.badEls = q('script,iframe,style,form,[onclick],[style]').length;`;
// The frame is always ltr (all:initial leaves direction inherited), so every block the article renderer makes reads in the direction of
// its own text. A list left without dir=auto kept its markers on the left of Arabic text (Al Jazeera).
const dirFacts = `const c = layerOf().querySelector('article'); const q = (s) => [...c.querySelectorAll(s)]; const d = (e) => getComputedStyle(e).direction;
  out.dirs = { h2: q('h2').map(d), ul: q('ul').map(d), ol: q('ol').map(d), li: q('li').map(d), quote: q('blockquote').map(d), cells: q('th,td').map(d) };
  out.liOffsets = (() => { const l = q('.read > ul')[0], t = l.getBoundingClientRect(), b = l.firstElementChild.getBoundingClientRect(); return [b.left - t.left, t.right - b.right]; })();`;
const arBody = `<h1>عنوان الخبر الرئيسي</h1><p class="by">بقلم محرر</p>${pic(1)}
  <p>مقدمة طويلة عن الخبر ${sentence(0, 'story')} ${sentence(1, 'story')}</p>
  <ul><li>البند الأول من القائمة</li><li>البند الثاني من القائمة</li></ul>
  <ol><li>الخطوة الأولى</li><li>الخطوة الثانية</li></ol>
  <blockquote><p>اقتباس من أحد المتحدثين.</p></blockquote>
  <table><tr><th>الاسم</th><th>النتيجة</th></tr><tr><td>أحمد</td><td>ممتاز</td></tr></table>
  <figure><img src="https://img.test/fig-bbbbbbbb.jpg" width="640" height="360" alt=""><figcaption>شرح الصورة</figcaption></figure>
  ${[2, 3, 4, 5].map((i) => para(i)).join('')}`;
test('article card: an Arabic article reads right-to-left block by block (lists, quote, table); an English one stays left-to-right', { skip: skipChromium || skipBuild }, () => {
  const run = (body) => runInPage(doc('<meta property="og:type" content="article">', `<main><div class="story">${body}</div></main>`), scenario(dirFacts), { base: BASE });
  const ar = run(arBody), en = run(richBody);
  for (const k of ['h2', 'ul', 'ol', 'li', 'quote', 'cells']) assert.ok(ar.dirs[k].length && ar.dirs[k].every((x) => x === 'rtl'), `${k} rtl: ${ar.dirs[k]}`);
  assert.ok(ar.liOffsets[1] > ar.liOffsets[0], `the list's indent is on the right: ${ar.liOffsets}`);
  for (const k of ['h2', 'ul', 'ol', 'quote', 'cells']) assert.ok(en.dirs[k].every((x) => x === 'ltr'), `English ${k} ltr: ${en.dirs[k]}`);
  assert.ok(en.liOffsets[0] > en.liOffsets[1], `English indent on the left: ${en.liOffsets}`);
});
test('article card keeps links, emphasis, lists, quote, table and a figure caption as structure (data, never raw HTML)', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('<meta property="og:type" content="article">', `<main><div class="story">${richBody}</div></main>`), scenario(richFacts), { base: BASE });
  assert.equal(o.cards, 1);
  assert.deepEqual(o.links.find((l) => l[0] === 'a good link'), ['a good link', 'https://news.test/wiki/Harbour', '_blank', 'noopener noreferrer']);
  assert.ok(!o.links.some((l) => /javascript/.test(l[1])), 'a javascript: link is not a link');
  assert.ok(o.links.some((l) => l[0] === 'a link' && l[1] === 'https://other.test/x'), 'a link inside a list item');
  assert.deepEqual(o.em.slice(0, 3), ['some emphasis', 'both', 'line']);
  assert.deepEqual(o.strong, ['bold both']);
  assert.deepEqual(o.nested, ['Nested item']);
  assert.deepEqual(o.ul, ['First item with a link', 'Second item']);
  assert.deepEqual(o.ol, ['Step one', 'Step two']);
  assert.deepEqual(o.quote, ['A quoted line from someone.']);
  assert.deepEqual(o.cells, [['THName1', 'THScore2'], ['TDAnn1', 'TD11', 'TD21']]);
  assert.deepEqual(o.cellLink, ['https://news.test/ann']);
  assert.equal(o.badEls, 0);
  const t = o.order.indexOf('table'), f = o.order.indexOf('IMG', t), cap = o.order.indexOf('P.cap', f);
  assert.ok(f > t && cap === f + 1, `the caption directly under its picture: ${o.order}`);
});

test('article card header: site (links to the article), the title large, byline, date and reading time, then a rule', { skip: skipChromium || skipBuild }, () => {
  const html = doc('<meta property="og:type" content="article">', `<main><div class="story">${storyBody.replace('<p class="by">By Jane Reporter</p>', '<p class="byline">Jane Reporter</p><time datetime="2026-03-05T10:00:00Z">5 March</time>')}</div></main>`);
  const o = runInPage(html, scenario(richFacts), { base: BASE });
  assert.equal(o.cls, 'read');
  assert.equal(o.site, 'news.test');
  assert.equal(o.siteHref, BASE);
  assert.deepEqual(o.title.slice(0, 1), ['Headline of the story']);
  assert.match(o.by, /Jane Reporter/);
  assert.match(o.by, /2026-03-05/);
  assert.match(o.by, /\b\d+ min read$/);
  assert.equal(o.hr, 1);
  assert.deepEqual(o.order.slice(0, 4).map((x) => x.split('.')[0]), ['DIV', 'H2', 'DIV', 'HR'], o.order.join());
});

test('article title: the <h1> the page title agrees with, not a section heading set in an earlier <h1>', { skip: skipChromium || skipBuild }, () => {
  const html = `<!doctype html><html><head><title>The Real Title of the Post</title><meta property="og:title" content="The Real Title of the Post"><meta property="og:type" content="article"></head><body><main><div class="story"><h1>Ghosts of a Section</h1>${para(0)}<h1 class="post-title">The Real Title of the Post</h1>${[1, 2, 3, 4, 5].map((i) => para(i)).join('')}</div></main></body></html>`;
  const o = runInPage(html, scenario(richFacts), { base: BASE });
  assert.equal(o.cards, 1);
  assert.deepEqual(o.title.slice(0, 1), ['The Real Title of the Post']);
});

// saved real pages (gitignored): ext/test/fixtures/articles/ and ext/test/fixtures/wikipedia/
const savedPage = (rel) => path.join(FIX, rel);
const haveSaved = (rel) => (fs.existsSync(savedPage(rel)) ? false : `fixture missing: ext/test/fixtures/${rel} (gitignored)`);
test('real page: Substack post is titled by its own <h1>, with its byline', { skip: skipChromium || skipBuild || haveSaved('articles/substack-article.html') }, () => {
  const o = runInPage(fs.readFileSync(savedPage('articles/substack-article.html'), 'utf8'), scenario(`${richFacts} out.own = [...document.querySelectorAll('h1')].map((h) => h.textContent.trim());`), { base: 'https://samplewriter.substack.com/p/an-invented-post' });
  assert.equal(o.cards, 1);
  assert.ok(o.title[0] && o.own.includes(o.title[0]), 'the title is one of the page\'s own <h1>');
  assert.match(o.by, /^\p{Lu}[^·\d]* · /u, 'the byline comes first: a name');
  assert.match(o.by, /2026-03-23/);
});
for (const name of ['firefox', 'netherlands']) {
  test(`real page: Wikipedia ${name}: no date made up from a link's title text, no stray "video" marker`, { skip: skipChromium || skipBuild || haveSaved(`wikipedia/${name}.html`) }, () => {
    const o = runInPage(fs.readFileSync(savedPage(`wikipedia/${name}.html`), 'utf8'), scenario(`${richFacts} out.markers = q('a').filter((a) => /^\u25b6 video/.test(a.textContent)).map((a) => a.textContent); out.player = q('video').length;`), { base: `https://en.wikipedia.org/wiki/${name[0].toUpperCase()}${name.slice(1)}` });
    assert.equal(o.cards, 1);
    assert.doesNotMatch(o.by, /\d{4}-\d\d-\d\d/, `no date: ${o.by}`);
    assert.deepEqual(o.markers, []);
    if (name === 'firefox') assert.equal(o.player, 1, 'the page video itself stays');
  });
}

test('article date: a link title that only has a number in it ("Windows Server 2016", "ISO 4217") is not a date; a real date label still is', { skip: skipChromium || skipBuild }, () => {
  const mk = (extra) => doc('<meta property="og:type" content="article">', `<main><div class="story"><h1>Headline of the story</h1>${para(0)}<p>See <a href="/a" title="Windows Server 2016">one</a> and <a href="/b" title="ISO 4217">two</a> ${extra}.</p>${[1, 2, 3, 4, 5].map((i) => para(i)).join('')}</div></main>`);
  const none = runInPage(mk(''), scenario(richFacts), { base: BASE });
  assert.doesNotMatch(none.by || '', /\d{4}-\d\d/, none.by);
  const dated = runInPage(mk('<a href="/c" title="Thursday, December 5, 2024 at 3:12 PM">three</a>'), scenario(richFacts), { base: BASE });
  assert.match(dated.by, /2024-12-05/);
});

// A labelled-feed text post keeps its structure (the user's Reddit post came out one word group per line). Markup made up here.
const richPost = (i) => `<article aria-label="Post ${i}" author="someone${i}">
  <a class="over" href="/r/s/comments/${i}/slug"><span class="sr">A tool built for shells ${i}</span></a>
  <div><a href="/who/someone${i}">someone${i}</a> <span><time datetime="2026-12-20T10:00:00Z">21 hr. ago</time></span></div>
  <div><a href="/r/s/comments/${i}/slug"><span>A tool built for shells ${i}</span></a></div>
  <div class="body">
    <p>It cleans history for <strong>Bash</strong>, <code>zsh</code>, and <em>Fish</em> in one go.</p>
    <ul><li><p>Search</p><ul><li><p>Press <code>Alt+P</code> to <a href="https://tool.test/sum">sum it up</a> quickly.</p></li></ul></li><li><p>Preview</p></li></ul>
    <ol><li><p>Download it</p></li><li><p>Run <strong>smart-history</strong>.</p></li></ol>
    <blockquote><p>No key required.</p></blockquote>
    <pre>sudo apt install x
smart-history</pre>
    <p dir="auto">Do not <a href="javascript:alert(1)">press here</a> ever.</p>
  </div>
  <div><button>Upvote</button> <span>12</span> <button>Share</button> <button>Reply</button></div>
</article>`;
const richPage = `<!doctype html><title>Feed</title><style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.over{display:block;height:1px}</style><body><main><div role="feed">${[0, 1, 2, 3, 4, 5].map(richPost).join('')}</div></main></body>`;
test('labelled-feed post: paragraphs, nested bullets, numbered list, bold, code and links inside their sentences; title once; no time, author or buttons', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(richPage, scenario(`const c = layerOf().querySelectorAll('article')[0]; const q = (s) => [...c.querySelectorAll(s)].map((e) => e.textContent);
  out.tag = capTag(layerOf()); out.cls = c.className; out.p = q('p'); out.nested = q('ul > li > ul > li'); out.ul = q(':scope > ul > li > p'); out.ol = q('ol > li'); out.strong = q('strong'); out.em = q('em'); out.quote = q('blockquote'); out.pre = q('pre');
  out.links = [...c.querySelectorAll('p a')].map((a) => [a.textContent, a.getAttribute('href')]); out.body = [...c.children].filter((e) => e.className !== 'head' && e.className !== 'links').map((e) => e.textContent).join(' ');
  out.text = globalThis.__barefeedLayer.state.posts[0].text;`, { runOpts: ', autoFill: false' }), { base: BASE });
  assert.equal(o.tag, TAG[3]);
  assert.equal(o.cls, '', 'a feed card, not the reader view');
  assert.equal(o.p[1], 'It cleans history for Bash, zsh, and Fish in one go.');
  assert.deepEqual(o.nested, ['Press Alt+P to sum it up quickly.']);
  assert.deepEqual(o.ul, ['Search', 'Preview']);
  assert.deepEqual(o.ol, ['Download it', 'Run smart-history.']);
  assert.deepEqual(o.strong, ['Bash', 'smart-history']);
  assert.deepEqual(o.em, ['Fish']);
  assert.deepEqual(o.quote, ['No key required.']);
  assert.deepEqual(o.pre, ['sudo apt install x\nsmart-history']);
  assert.deepEqual(o.links, [['sum it up', 'https://tool.test/sum']], 'the javascript: link is plain text, and so is the title (a link to the post itself)');
  assert.ok(o.p.includes('Do not press here ever.'), o.p.join(' / '));
  assert.equal(o.text.match(/A tool built for shells 0/g).length, 1, o.text);
  assert.equal(o.body.match(/A tool built for shells 0/g).length, 1, o.body);
  for (const t of [o.text, o.body]) assert.doesNotMatch(t, /hr\. ago|someone0|Upvote|Share|Reply|\b12\b/);
  assert.equal(o.closed && o.pageSame, true);
});

test('time written "21 hr." is read as a time', () => {
  const b = { role: 'article', name: '', children: [{ role: 'StaticText', name: '21 hr. ago', children: [] }] };
  assert.ok(Math.abs(Date.now() - 21 * 3600e3 - Date.parse(relTime(b).approx)) < 5000);
});

// Reddit's home wraps a post's preview (and title) in a link to the post itself: that is how the site opens it, not a link of the
// text. Markup made up here.
const wrappedPost = (i) => `<article aria-label="Post ${i}" author="maker${i}"><div><a href="/who/maker${i}">maker${i}</a> <time datetime="2026-12-20T10:00:00Z">2 hr. ago</time></div>
  <a href="/r/s/comments/${i}/slug/#top"><div><span>A question about deciding things ${i}</span></div></a>
  <a href="/r/s/comments/${i}/slug"><div><p>The whole preview of this post sits inside a link to the post, long enough to be a paragraph of its own.</p></div></a>
  <div><p>See <a href="https://other.test/paper">the paper</a> and <a href="/r/s/comments/${i}/slug?sort=new">the newest replies</a> first.</p></div>
  <div><button>Share</button></div></article>`;
test('a link to the post itself is plain text (wrapper, title); a link elsewhere and one with another query stay', { skip: skipChromium || skipBuild }, () => {
  const html = `<!doctype html><title>Feed</title><body><main><div role="feed">${[0, 1, 2, 3, 4, 5].map(wrappedPost).join('')}</div></main></body>`;
  const o = runInPage(html, scenario(`const c = layerOf().querySelector('article'); out.links = [...c.querySelectorAll('p a')].map((a) => [a.textContent, a.getAttribute('href')]);
  out.p = [...c.querySelectorAll('p')].map((e) => e.textContent); out.own = [...c.querySelectorAll('.links a')].map((a) => a.getAttribute('href'));`, { runOpts: ', autoFill: false' }), { base: BASE });
  assert.deepEqual(o.links, [['the paper', 'https://other.test/paper'], ['the newest replies', 'https://news.test/r/s/comments/0/slug?sort=new']]);
  assert.ok(o.p.includes('The whole preview of this post sits inside a link to the post, long enough to be a paragraph of its own.'), o.p.join(' / '));
  assert.ok(o.p.includes('A question about deciding things 0'));
  assert.match(o.own[0], /^https:\/\/news\.test\/r\/s\/comments\/0\/slug/, 'the card still links the post');
});

test('samePage: hash and trailing slash do not count, the query does', () => {
  assert.ok(samePage('https://a.test/p/1/#c', 'https://a.test/p/1'));
  assert.ok(!samePage('https://a.test/item?id=1', 'https://a.test/item?id=2'));
  assert.ok(!samePage('https://a.test/p/1', 'https://b.test/p/1'));
  assert.ok(!samePage('not a url', 'not a url'));
});

// ---- the next page of a list: nothing reaches the page once the layer is closed, and it never waits past the time cap ----
const card = (i, extra = '') => `<li class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p>${extra}</li>`;
const paged = (from, n, extra = () => '') => Array.from({ length: n }, (_, k) => card(from + k, extra(from + k))).join('');
const secondPage = doc('', `<main><ul>${paged(8, 5)}</ul></main>`);
const listWithNext = doc('', `<main><ul>${paged(0, 8)}</ul><a href="/page/2">Next</a></main>`);
const answer = `new Response(${lit(secondPage)})`;
const loadOnce = (steps, pre, opts) => runInPage(listWithNext, scenario(`const L = globalThis.__barefeedLayer, wait = (t) => new Promise((r) => setTimeout(r, t));
  ${steps}`, { pre, runOpts: ', autoFill: false' }), { base: 'https://news.test/', ...opts });

test('load more: the next page of a list is fetched and read', { skip: skipChromium || skipBuild }, () => {
  const o = loadOnce(`await L.loadMore({ settle: 20 }); out.posts = L.state.posts.length;`, `globalThis.fetch = async () => (${answer});`);
  assert.equal(o.posts, 13);
  assert.equal(o.closed && o.pageSame, true, 'the items are taken out again');
});

test('load more: Esc while the next page is on its way aborts the fetch and nothing is put in the page', { skip: skipChromium || skipBuild }, () => {
  // two answers: one from a fetch that gives up when told to, one that arrives anyway
  for (const heeds of [true, false]) {
    const o = loadOnce(`const p = L.loadMore({ settle: 20 }); for (let i = 0; i < 100 && !window.__answer; i++) await wait(20);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      out.aborted = !!window.__signal && window.__signal.aborted; window.__answer(); await p; await wait(50); out.items = document.querySelectorAll('li').length;`,
    `globalThis.fetch = (u, o = {}) => new Promise((res, rej) => { window.__signal = o.signal; window.__answer = () => res(${answer});
      if (${heeds} && o.signal) o.signal.addEventListener('abort', () => rej(o.signal.reason)); });`);
    assert.equal(o.items, 8, `heeds the signal: ${heeds}`);
    assert.equal(o.aborted, true);
    assert.equal(o.closed && o.pageSame, true);
  }
});

test('load more: a next page that never answers, or whose body never does, ends within the time cap and the button works again', { skip: skipChromium || skipBuild }, () => {
  const hang = `new Promise((res, rej) => { if (o.signal) o.signal.addEventListener('abort', () => rej(o.signal.reason)); })`;
  for (const stub of [`(u, o = {}) => { window.__calls = (window.__calls || 0) + 1; return ${hang}; }`, `async (u, o = {}) => { window.__calls = (window.__calls || 0) + 1; return { ok: true, headers: { get: () => null }, arrayBuffer: () => ${hang} }; }`]) {
    const o = loadOnce(`const ended = (p) => Promise.race([p.then(() => true), wait(1500).then(() => false)]); const more = () => layerOf().querySelector('.more');
      out.ended = await ended(L.loadMore({ settle: 20, cap: 400 })); out.loading = L.state.loading; out.disabled = more().disabled; out.note = (layerOf().querySelector('.note') || {}).textContent; out.cut = L.reading().cut;
      await ended(L.loadMore({ settle: 20, cap: 400 })); out.calls = window.__calls; out.items = document.querySelectorAll('li').length;`, `globalThis.fetch = ${stub};`);
    assert.equal(o.ended, true, stub);
    assert.equal(o.loading, false);
    assert.equal(o.disabled, false);
    assert.match(o.note, /time cap/);
    assert.equal(o.cut, 'barefeed ran out of time loading it.');
    assert.equal(o.calls, 2, 'a page the cap cut off is asked for again by the next press');
    assert.equal(o.items, 8);
  }
});

// ---- a "Show more" that belongs to a post is never pressed; the list's own control after the posts is ----
const own = '<button type="button" onclick="window.__own = (window.__own || 0) + 1">Show more</button>';
const listMore = (tag = 'button type="button"') => `<${tag} onclick="window.__list = (window.__list || 0) + 1">Load more</${tag.split(' ')[0]}>`;
const pressed = (body) => runInPage(doc('', body), scenario(`out.own = window.__own || 0; out.list = window.__list || 0; out.posts = globalThis.__barefeedLayer.state.posts.length;`), { base: 'https://news.test/' });

test('load more: a button inside a post is not pressed, on the last post or any other', { skip: skipChromium || skipBuild }, () => {
  for (const body of [`<main><ul>${paged(0, 8, (i) => (i === 7 ? own : ''))}</ul></main>`, `<main><ul>${paged(0, 8, () => `<div><div>${own}</div></div>`)}</ul></main>`,
    `<main>${Array.from({ length: 8 }, (_, i) => `<div class="wrap"><div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i}.</p></div>${own}</div>`).join('')}</main>`]) {
    const o = pressed(body);
    assert.equal(o.posts, 8);
    assert.equal(o.own, 0);
  }
});

test("load more: the list's own control is still pressed: after the list, inside it, or in the last row of it", { skip: skipChromium || skipBuild }, () => {
  for (const body of [`<main><ul>${paged(0, 8, () => own)}</ul>${listMore()}</main>`, `<main><ul>${paged(0, 8, () => own)}<li>${listMore()}</li></ul></main>`,
    `<main><div>${Array.from({ length: 8 }, (_, i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i}.</p></div>`).join('')}<div class="foot"><span role="button" onclick="window.__list = (window.__list || 0) + 1">More</span></div></div></main>`]) {
    const o = pressed(body);
    assert.equal(o.own, 0, body.slice(0, 60));
    assert.ok(o.list >= 1, body.slice(-200));
  }
});

test('a headline or a sentence ending in "boosted" or "follows" is read; a header over a post still drops it', { skip: skipChromium || skipBuild }, () => {
  const item = (head, i) => `<div class="card">${head}<h3><a href="/n/${i}">${['UK economy boosted', 'Village follows'][i] || `Headline number ${i} about a story that matters`}</a></h3><p>A summary sentence for story ${i} of the day.</p>${i === 2 ? '<p>The schedule is as follows</p>' : ''}</div>`;
  const o = runInPage(doc('', `<main>${Array.from({ length: 8 }, (_, i) => item(i === 3 ? '<a href="/who">Invented Person reposted</a>' : '', i)).join('')}</main>`), scenario(`${caps} out.texts = globalThis.__barefeedLayer.state.posts.map((p) => p.text);`), { base: 'https://news.test/' });
  const all = o.texts.join('\n');
  for (const t of ['UK economy boosted', 'Village follows', 'The schedule is as follows']) assert.ok(all.includes(t), t);
  assert.equal(o.cards, 7);
  assert.doesNotMatch(all, /Headline number 3 /);
});

test('quality floor: a feed with no posts in it never replaces the page reading', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(mergedHtml('<link rel="alternate" type="application/rss+xml" href="/feed.xml">'), scenario(`${caps} out.note = (layerOf().querySelector('.note') || {}).textContent;`, { pre: stubFeed(rss(0)) }), { base: 'https://news.test/' });
  assert.match(o.caption, /^Read from the page .* Warning: this reading may be unreliable/);
  assert.ok(o.cards >= 6, `cards ${o.cards}`);
  assert.match(o.note, /holds no posts/);
});

test('a labelled feed that marks no permalinks: each post shown, Load more too, takes its headline link', { skip: skipChromium || skipBuild }, () => {
  const card = (i) => `<article aria-label="post ${i}"><a href="/topics/tech">Tech</a><h3><a href="/2026/07/01/story-${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day, long enough to read as text.</p><p>By <a rel="author" href="/by/w${i}">Ada Writer</a></p></article>`;
  const more = `<button type="button" onclick='document.querySelector("main").insertAdjacentHTML("beforeend", ${JSON.stringify(card(8))}); this.remove();'>Load more</button>`;
  const o = runInPage(doc('', `<main role="feed">${Array.from({ length: 8 }, (_, i) => card(i)).join('')}</main>${more}`), scenario(`${caps} const s = globalThis.__barefeedLayer.state; out.route = s.stats.route.id; out.links = s.posts.map((p) => p.link_kind + ' ' + p.link);`), { base: 'https://news.test/' });
  assert.equal(o.route, 3, 'the labelled route reads this page');
  assert.deepEqual(o.links, Array.from({ length: 9 }, (_, i) => `post https://news.test/2026/07/01/story-${i}`));
});

// ---- the pill, and what a reading sends to be counted ----
// A stand-in background that keeps what the layer sends. (bg.js adds it up: test/stats.test.mjs.)
const spy = "globalThis.__msgs = []; globalThis.browser = { runtime: { sendMessage: (m) => { globalThis.__msgs.push(m); return Promise.resolve(); } } };";
const pillFacts = `const pill = () => { const r = layerOf(), p = r.querySelector('.pill'); return [p.textContent, p.classList.contains('warn')]; };`;
const added = (msgs) => msgs.filter((m) => m.type === 'bf-count').reduce((a, m) => { for (const k of ['posts', 'articles', 'ads', 'other']) a[k] += m[k] || 0; a.readings += m.reading ? 1 : 0; return a; }, { readings: 0, posts: 0, articles: 0, ads: 0, other: 0 });
const first = (o) => o.msgs.find((m) => m.reading);
const NEWS = { base: 'https://news.test/' };
const sent = 'out.msgs = globalThis.__msgs;';

test('pill: by default only it and the controls show; pressing it shows and hides the details; "Dashboard" asks for the Dashboard', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(listPage('', false), scenario(`${pillFacts} const r = layerOf(), p = r.querySelector('.pill'), d = r.querySelector('.details');
    const state = () => [p.getAttribute('aria-expanded'), d.checkVisibility()];
    out.opensOnDialog = r.activeElement === r.querySelector('dialog'); out.name = r.querySelector('dialog').getAttribute('aria-label'); out.pill = pill(); out.tag = [p.tagName, p.type, p.getAttribute('aria-controls') === d.id];
    p.focus(); out.focused = r.activeElement === p;
    out.bar = [...r.querySelectorAll('.bar button')].filter((b) => b.checkVisibility()).map((b) => b.textContent); out.progress = r.querySelector('.progress').textContent;
    out.a = state(); p.click(); out.b = state(); out.strip = d.textContent; p.click(); out.c = state();
    [...r.querySelectorAll('button')].find((b) => b.textContent === 'Dashboard').click(); ${sent}`, { pre: spy }), NEWS);
  assert.deepEqual(o.pill, ['Page', false]);
  assert.equal(o.opensOnDialog, true);
  assert.equal(o.name, 'barefeed');
  assert.deepEqual(o.tag, ['BUTTON', 'button', true]);
  assert.equal(o.focused, true);
  assert.deepEqual(o.bar, ['Page', 'Dashboard', 'Close (Esc)']);
  assert.equal(o.progress, '');
  assert.deepEqual([o.a, o.b, o.c], [['false', false], ['true', true], ['false', false]]);
  assert.match(o.strip, /Read from the page.*route \d.*found 8/);
  assert.deepEqual(o.msgs.at(-1), { type: 'bf-open-stats' });
  assert.deepEqual(added(o.msgs), { readings: 1, posts: 8, articles: 0, ads: 0, other: 0 });
  assert.deepEqual(first(o), { type: 'bf-count', reading: true, posts: 8, articles: 0, ads: 0, other: 0, how: 'dom', failed: false, rescued: false });
  assert.doesNotMatch(JSON.stringify(o.msgs), /Headline|summary|https?:|news\.test|\/n\//, 'no text and no address is sent');
});

test('counted and shown: an article is one article, no post', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('<meta property="og:type" content="article">', `<main><article>${storyBody}</article></main>`), scenario(`${pillFacts} out.pill = pill(); ${sent}`, { pre: spy }), { base: BASE });
  assert.deepEqual(o.pill, ['Article', false]);
  assert.deepEqual(added(o.msgs), { readings: 1, posts: 0, articles: 1, ads: 0, other: 0 });
  assert.equal(first(o).how, 'article');
  assert.equal(first(o).failed, false);
});

test('counted and shown: a feed rescue is one reading, rescued and not failed; switching views adds nothing', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(mergedHtml('<link rel="alternate" type="application/rss+xml" href="/feed.xml">'), scenario(`${pillFacts} const r = layerOf(); const tick = () => new Promise((z) => setTimeout(z, 100));
    const press = async (re) => { [...r.querySelectorAll('button')].find((b) => re.test(b.textContent)).click(); await tick(); };
    out.a = pill(); out.n = globalThis.__msgs.length;
    await press(/^Read the page again/); out.b = pill(); await press(/^Use this site/); out.c = pill(); await press(/^Read the page again/); ${sent}`, { pre: stubFeed(rss(3)) + spy }), NEWS);
  assert.deepEqual(o.a, ['RSS · page could not be read well', true]);
  assert.deepEqual(o.b, ['Page · posts merged together', true]);
  assert.deepEqual(o.c, ['RSS', false], 'the feed the user asked for');
  assert.equal(o.msgs.length, o.n, 'switching sent nothing');
  assert.deepEqual(added(o.msgs), { readings: 1, posts: 3, articles: 0, ads: 0, other: 0 });
  assert.deepEqual([first(o).how, first(o).rescued, first(o).failed], ['feed', true, false]);
});

test('counted and shown: uncertain with no feed to replace it, nothing readable, and a crash of the reader are each a failed reading', { skip: skipChromium || skipBuild }, () => {
  const read = (html, pre = '') => runInPage(html, scenario(`${pillFacts} out.pill = pill(); ${sent}`, { pre: pre + spy }), NEWS);
  const unsure = read(mergedHtml(''));
  assert.deepEqual(unsure.pill, ['Page · posts merged together', true]);
  assert.deepEqual([first(unsure).failed, first(unsure).how, first(unsure).rescued], [true, 'dom', false]);
  const none = read('<!doctype html><body><h1>About</h1><p>Just one paragraph.</p></body>');
  assert.deepEqual(none.pill, ['Nothing could be read', true]);
  assert.deepEqual(first(none), { type: 'bf-count', reading: true, posts: 0, articles: 0, ads: 0, other: 0, how: null, failed: true, rescued: false });
  const crash = read(listPage('', false), "const cloneNode = document.cloneNode; document.cloneNode = () => { throw new Error('boom'); };");
  assert.deepEqual(crash.pill, ['Nothing could be read', true]);
  assert.deepEqual(crash.msgs, [{ type: 'bf-count', reading: true, failed: true }]);
});

test('pill: a feed the user asked for that does not load leaves the page reading, amber, saying so', { skip: skipChromium || skipBuild }, () => {
  const html = listPage('', false).replace('<head>', '<head><link rel="alternate" type="application/rss+xml" href="/feed.xml">');
  const o = runInPage(html, scenario(`${pillFacts} out.a = pill(); [...layerOf().querySelectorAll('button')].find((b) => /feed/.test(b.textContent)).click(); await new Promise((z) => setTimeout(z, 100)); out.b = pill();`, { pre: "globalThis.fetch = async () => { throw new TypeError('blocked'); };" }), NEWS);
  assert.deepEqual([o.a, o.b], [['Page', false], ["Page · site feed didn't load", true]]);
});

test('counted: ads and reposts hidden from a labelled feed', { skip: skipChromium || skipBuild }, () => {
  const html = feedOf((i) => `${i === 2 || i === 5 ? '<span>Promoted</span>' : ''}<p>Opening paragraph of post ${i}, a normal sentence.</p>`);
  const o = runInPage(html, scenario(`out.dropped = globalThis.__barefeedLayer.state.stats.dropped; ${sent}`, { pre: spy }), { base: 'https://feed.test/' });
  assert.equal(o.dropped.ads, 2);
  assert.deepEqual(added(o.msgs), { readings: 1, posts: 6, articles: 0, ads: 2, other: 0 });
});

test('counted: Load more adds its new posts to the same reading, each once; the progress says loading, then nothing left; closing and pressing again is a new reading', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(nextPage, scenario(`${press} const r = layerOf(); const progress = () => r.querySelector('.progress').textContent;
    out.n0 = L.state.posts.length;
    r.querySelector('.more').click(); out.during = progress(); while (L.state.loading) await new Promise((z) => setTimeout(z, 30));
    await press();
    globalThis.fetch = async () => ({ ok: false });   // the site has no further page
    for (let i = 0; i < 4 && progress() !== 'no more posts found'; i++) await press();
    out.after = progress(); out.n = L.state.posts.length; out.first = globalThis.__msgs.slice();
    L.close(); await globalThis.__barefeed.run({ settleMs: 20, autoFill: false }); ${sent}`, { pre: pagesOf('/news?p=') + spy, runOpts: ', autoFill: false' }), { base: 'https://news.test/news' });
  assert.match(o.during, /^loading… \d+\/\d+$/);
  assert.equal(o.after, 'no more posts found');
  assert.ok(o.n > o.n0, `${o.n0} -> ${o.n}`);
  assert.deepEqual(added(o.first), { readings: 1, posts: o.n, articles: 0, ads: 0, other: 0 });
  assert.equal(added(o.msgs).readings, 2);
  assert.ok(added(o.msgs).posts > o.n);
});

test('counted: a load that ends among dropped posts leaves the numbers up to date (strip and counts)', { skip: skipChromium || skipBuild }, async () => {
  // rows 15 to 39 are reposts and the list stops at row 40: the last rounds read reposts only
  const o = await runInLivePage(virtualTimeline({ run: 25, over: 600, held: 40, notice: false }), scenario(`const L = globalThis.__barefeedLayer; out.n = L.state.posts.length; out.reposts = L.state.stats.dropped.repost; out.strip = layerOf().querySelector('.strip').textContent; ${sent}`, { pre: spy, runOpts: ', settleMs: 150' }), { base: 'https://feed.test/' });
  assert.equal(o.n, 15, 'every row after the 15th was a repost');
  assert.equal(o.reposts, 25);
  assert.match(o.strip, /repost 25/);
  assert.deepEqual(added(o.msgs), { readings: 1, posts: 15, articles: 0, ads: 0, other: 25 });
});

test('a background that fails or is gone does not break the reading', { skip: skipChromium || skipBuild }, () => {
  for (const send of ["() => { throw new Error('gone'); }", "() => Promise.reject(new Error('storage failed'))", '() => undefined']) {
    const o = runInPage(nextPage, scenario(`${press} out.n0 = L.state.posts.length; out.n1 = await press(); out.cards = layerOf().querySelectorAll('article').length; out.pill = layerOf().querySelector('.pill').textContent;
      [...layerOf().querySelectorAll('button')].find((b) => b.textContent === 'Dashboard').click();`, { pre: `${pagesOf('/news?p=')} globalThis.browser = { runtime: { sendMessage: ${send} } };`, runOpts: ', autoFill: false' }), { base: 'https://news.test/news' });
    assert.ok(o.n1 > o.n0, send);
    assert.equal(o.cards, o.n1);
    assert.equal(o.pill, 'Page');
    assert.equal(o.closed && o.pageSame, true);
  }
});

// ---- the site's name over the reading ----
const nameCards = `<main>${Array.from({ length: 8 }, (_, i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`).join('')}</main>`;
const nameFacts = `const nameOf = () => { const r = layerOf(), h = [...r.querySelectorAll('h1')]; return { n: h.length, text: h.map((e) => e.textContent).join('|'), shown: !!h[0] && h[0].checkVisibility(), first: !!h[0] && r.querySelector('.col').firstElementChild === h[0], kids: h[0] ? h[0].children.length : 0 }; };`;
const oneName = (text) => ({ n: 1, text, shown: true, first: true, kids: 0 });

test("site name: og:site_name as one heading over the cards, kept single through Load more and feed and page", { skip: skipChromium || skipBuild }, () => {
  const html = doc('<meta property="og:site_name" content="  Invented \n  Gazette "><link rel="alternate" type="application/rss+xml" href="/feed.xml">', nameCards);
  const o = runInPage(html, scenario(`${nameFacts} out.first = nameOf(); out.posts = globalThis.__barefeedLayer.state.posts.map((p) => p.text).join(' ');
  await globalThis.__barefeedLayer.loadMore({ settle: 20 }); out.more = nameOf();
  const press = async (re) => { [...layerOf().querySelectorAll('button')].find((b) => re.test(b.textContent)).click(); await new Promise((r) => setTimeout(r, 100)); };
  await press(/feed/); out.feed = nameOf(); out.feedTag = capTag(layerOf()); await press(/page again/); out.page = nameOf();`, { pre: stubFeed(rss(3)) }), { base: 'https://www.gazette.test/' });
  for (const k of ['first', 'more', 'feed', 'page']) assert.deepEqual(o[k], oneName('Invented Gazette'), k);
  assert.equal(o.feedTag, 'RSS');
  assert.doesNotMatch(o.posts, /Invented Gazette/);
  assert.equal(o.closed && o.pageSame, true);
});

test('site name: the domain name when the page gives none or a long one; also on an article and when nothing is read', { skip: skipChromium || skipBuild }, () => {
  const run = (head, body) => runInPage(doc(head, body), scenario(`${nameFacts} out.name = nameOf(); out.tag = capTag(layerOf()); out.sizes = [...layerOf().querySelectorAll('h1,.read h2')].slice(0, 2).map((e) => parseFloat(getComputedStyle(e).fontSize));`), { base: 'https://www.gazette.test/world' });
  assert.deepEqual(run('', nameCards).name, oneName('Gazette'));
  assert.deepEqual(run(`<meta property="og:site_name" content="${'A very long tagline '.repeat(6)}">`, nameCards).name, oneName('Gazette'));
  const article = run('<meta property="og:type" content="article"><meta property="og:site_name" content="Invented Gazette">', `<main><div class="story">${storyBody}</div></main>`);
  assert.equal(article.tag, 'Article');
  assert.deepEqual(article.name, oneName('Invented Gazette'));
  assert.ok(article.sizes[0] > article.sizes[1], `the site's name is set larger than the article's title: ${article.sizes}`);
  assert.deepEqual(run('', '<p>Just one paragraph of text, nothing like a feed.</p>').name, oneName('Gazette'));
});

test('site name: markup in the name is shown as text', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(doc('<meta property="og:site_name" content="&lt;img src=x onerror=alert(1)&gt; &lt;b&gt;News">', nameCards), scenario(`${nameFacts} out.name = nameOf();`), { base: 'https://gazette.test/' });
  assert.deepEqual(o.name, oneName('<img src=x onerror=alert(1)> <b>News'));
});

// ---- + (follow this page) ----
const followRun = (body, { answer = '{ followed: false }', runOpts = '' } = {}) => runInPage(`<!doctype html><body>${body}</body>`, scenario(`
  const r = layerOf(), f = () => r.querySelector('.follow');
  await new Promise((done) => setTimeout(done, 100));
  out.hidden = f().hidden; out.disabled = f().disabled; out.text = f().textContent; out.title = f().title; out.label = f().getAttribute('aria-label');
  const why = f().getAttribute('aria-describedby'); out.described = why ? r.getElementById(why).textContent : null; out.details = r.querySelector('.details').textContent;
  f().click(); out.reading = globalThis.__barefeedLayer.reading();
  answer = { followed: true }; document.dispatchEvent(new Event('visibilitychange')); await new Promise((done) => setTimeout(done, 50));
  out.later = f().textContent; out.laterHidden = f().hidden; f().click();
  out.msgs = msgs;`, { runOpts, pre: `const msgs = []; let answer = ${answer}; globalThis.browser = { runtime: { sendMessage: async (m) => { msgs.push(m); return m.type === 'bf-follow-state' ? answer : undefined; } } };` }), { base: 'https://www.gazette.test/news' });
const FOLLOWABLE = Array.from({ length: 6 }, (_, i) => `<article><h2><a href="/story/${i}">Story number ${i} about the harbour plan</a></h2><p>${`The council of the old harbour says report ${i} will open next year near the market. `.repeat(2)}</p>${i < 3 ? `<img src="/p${i}.jpg" width="200" height="100">` : ''}</article>`).join('');

test('+: a page read well offers it; pressing asks the background with the site name and picture share; followed says Following', { skip: skipChromium || skipBuild }, () => {
  const o = followRun(`<main>${FOLLOWABLE}</main>`);
  assert.deepEqual([o.hidden, o.disabled, o.text, o.title, o.label, o.described], [false, false, '+', 'Follow this page', 'Follow this page', null]);
  assert.deepEqual(o.msgs.find((m) => m.type === 'bf-follow-open'), { type: 'bf-follow-open', name: 'Gazette', pictures: 0.5 });
  assert.deepEqual([o.later, o.laterHidden], ['Following', false]);
  assert.equal(o.msgs.at(-1).type, 'bf-open-following');
  assert.deepEqual(o.reading, { posts: 6, pictures: 0.5, single: false, thread: false, ok: true, why: '', cut: '' });
});

test('+: off with the plain reason when the page was not read well enough', { skip: skipChromium || skipBuild }, () => {
  const o = followRun(`<main>${Array.from({ length: 6 }, (_, i) => `<article><h2>Story number ${i} about the harbour plan</h2><p>${`The council says report ${i} will open next year near the market. `.repeat(2)}</p><time datetime="2026-07-01">Jul 1</time></article>`).join('')}</main>`);
  assert.deepEqual([o.hidden, o.disabled, o.text], [false, true, '+']);
  assert.match(o.title, /posts missing links|could not read/);
  assert.equal(o.described, o.title);
  assert.ok(o.details.includes(`following not possible here: ${o.title}`), o.details);
  assert.ok(!o.msgs.some((m) => m.type === 'bf-follow-open'));
});

test('+: not there on a single article, in a private window, or in the check\'s own quiet reading (which tells nothing)', { skip: skipChromium || skipBuild }, () => {
  const article = `<article><h1>One long story</h1>${'<p>The council of the old harbour says the report will open next year near the market, and the ferry will follow.</p>'.repeat(12)}</article>`;
  const one = followRun(article, { answer: '{ followed: false }' });
  assert.equal(one.reading.single, true);
  assert.equal(one.hidden, true);
  const quiet = followRun(`<main>${FOLLOWABLE}</main>`, { runOpts: ', quiet: true' });
  assert.deepEqual([quiet.hidden, quiet.laterHidden, quiet.msgs], [true, true, []]);
});

test('+: nothing before the first reading, and nothing in a private window', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(`<!doctype html><body><main>${FOLLOWABLE}</main></body>`, scenario(`await run; out.after = layerOf().querySelector('.follow').hidden;`, { pre: `globalThis.browser = { runtime: { sendMessage: async (m) => (m.type === 'bf-follow-state' ? { hidden: true } : undefined) } };` }).replace("await globalThis.__barefeed.run({ settleMs: 20 });", "const run = globalThis.__barefeed.run({ settleMs: 20 }); out.before = document.getElementById('barefeed-layer').shadowRoot.querySelector('.follow').hidden;"), { base: 'https://www.gazette.test/news' });
  assert.deepEqual([o.before, o.after], [true, true]);
});

// ---- a single post, with or without comments, is not a list ----
const THREAD_WHY = 'This page is a single post, not a list of posts.';
const threadRun = (html, base) => runInPage(`<!doctype html><body>${html}</body>`, scenario(`
  await new Promise((done) => setTimeout(done, 100));
  const r = layerOf(), l = globalThis.__barefeedLayer, f = r.querySelector('.follow');
  out.reading = l.reading(); out.cards = r.querySelectorAll('article').length; out.pill = r.querySelector('.pill').textContent;
  out.text = l.state.posts.map((p) => p.text).join('\\n'); out.links = l.state.posts.map((p) => p.link); out.images = l.state.posts.flatMap((p) => p.images).length;
  out.follow = { hidden: f.hidden, disabled: f.disabled, why: f.disabled ? f.title : '' };`, { pre: "globalThis.browser = { runtime: { sendMessage: async (m) => (m.type === 'bf-follow-state' ? { followed: false } : undefined) } };" }), { base });
const TOPICS = ['trains', 'bread', 'rivers', 'maps', 'chairs', 'lamps', 'boats', 'hills'];
const said = (i) => `Invented reply number ${i}, a whole sentence about ${TOPICS[i % 8]} that is long enough to read. ${i % 2 ? 'I am a bot and this action was performed automatically.' : 'Another line of ordinary discussion here.'}`;
const onlyThePost = (o, base, words) => {
  assert.equal(o.cards, 1, o.text);
  assert.doesNotMatch(o.text, /Invented reply|I am a bot/);
  for (const w of words) assert.ok(o.text.includes(w), `${w} in: ${o.text}`);
  assert.deepEqual(o.links, [base]);
  assert.deepEqual([o.reading.single, o.reading.thread], [true, true]);
  assert.deepEqual(o.follow, { hidden: false, disabled: true, why: THREAD_WHY });
};

const tagged = (post, n = 6) => `<main><shreddit-post style="display:block" permalink="/r/a/comments/b/c/">${post}</shreddit-post><shreddit-comment-tree style="display:block">${Array.from({ length: n }, (_, i) => `<shreddit-comment style="display:block;padding:12px" permalink="/r/a/comments/b/comment/c${i}/"><div><a href="/user/user_${i}/">user_${i}</a> <a href="/r/a/comments/b/comment/c${i}/"><time datetime="2026-12-0${i + 1}T10:00:00Z">${i + 1}d ago</time></a></div><div slot="comment"><p>${said(i)}</p></div><button>Reply</button></shreddit-comment>`).join('')}</shreddit-comment-tree></main>`;
const POST_URL = 'https://forum.test/r/a/comments/b/c/';
for (const [what, post, words] of [
  ['a title and a picture only', '<h1>A picture of the old harbour</h1><img src="/harbour.jpg" width="400" height="300">', ['A picture of the old harbour']],
  ['a short text', '<h1>A short question</h1><a href="/user/op/">op</a><p>Does anyone know when the ferry runs?</p>', ['A short question', 'Does anyone know when the ferry runs?']],
]) {
  test(`thread with comment elements, post of ${what}: the post is the one card, never the comments, and no +`, { skip: skipChromium || skipBuild }, () => {
    onlyThePost(threadRun(tagged(post), POST_URL), POST_URL, words);
  });
}

test('thread with no comment marks at all: the post that links to the page itself is the one card', { skip: skipChromium || skipBuild }, () => {
  const base = 'https://social.test/@ada/100';
  const status = (path, who, i, text) => `<div class="status" style="padding:12px"><a href="/${who}">${who}</a> <a href="${path}"><time datetime="2026-12-0${i}T10:00:00Z">${i}h</time></a><p>${text}</p></div>`;
  const o = threadRun(`<main><div class="column">${status('/@ada/100', '@ada', 1, 'The bakery on the corner opens again on Monday, says <a href="https://elsewhere.test/news/bakery">the notice on the door</a>, at eight.')}${Array.from({ length: 6 }, (_, i) => status(`/@bo${i}/10${i + 1}`, `@bo${i}`, i + 2, said(i))).join('')}</div></main>`, base);
  onlyThePost(o, base, ['The bakery on the corner opens again on Monday', 'the notice on the door', 'at eight']);
});

test('thread laid out as table rows (item pages of link boards): the post on top is the one card, not the rows of comments', { skip: skipChromium || skipBuild }, () => {
  const base = 'https://board.test/item?id=1';
  const rows = Array.from({ length: 8 }, (_, i) => `<tr class="athing comtr"><td><a href="user?id=u${i}">u${i}</a> <span class="age"><a href="item?id=${i + 2}">${i + 1} hours ago</a></span><div class="comment">${said(i)}</div></td></tr>`).join('');
  const o = threadRun(`<center><table id="hnmain"><tbody><tr><td><a href="news">Board</a></td></tr><tr><td><table class="fatitem"><tbody><tr class="athing"><td><span class="titleline"><a href="https://elsewhere.test/plan">The plan for the old harbour bridge</a></span></td></tr><tr><td class="subtext">40 points by <a href="user?id=op">op</a> <span class="age"><a href="item?id=1">9 hours ago</a></span></td></tr></tbody></table><br><table class="comment-tree"><tbody>${rows}</tbody></table></td></tr></tbody></table></center>`, base);
  onlyThePost(o, base, ['The plan for the old harbour bridge']);
});

test('thread whose post is one long text: read as the article it is, the comments left out, and no +', { skip: skipChromium || skipBuild }, () => {
  const base = 'https://forum.test/r/a/comments/b/c/';
  const body = Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${i} of the post: the council of the old harbour says the report will open next year near the market, and the ferry will follow the same route.</p>`).join('');
  const o = threadRun(tagged(`<h1>A long report from the harbour</h1>${body}`, 12), base);
  onlyThePost(o, base, ['Paragraph 0 of the post', 'Paragraph 7 of the post']);
});

// ---- a single post is known from the page itself, however few comments it has ----
const BODY = ['The ferry office has moved to the old harbour house, next to the bakery with the blue door.', 'Tickets are sold there from Monday, and the first boat leaves at eight in the morning.'];
const TITLE = 'News about the ferry tickets';
// a post element as component sites build it: a byline bar (hidden avatar label, community, age) above the title, then the text
const element = (body = BODY.map((t) => `<p>${t}</p>`).join(''), path = '/r/a/comments/b/c/') => `<shreddit-post style="display:block" permalink="${path}"><div slot="credit-bar"><a href="/user/op/"><span>u/op avatar</span></a> <a href="/r/a/">r/harbour</a> <a href="/user/op/">u/op</a> <time datetime="2026-12-08T10:00:00Z">2d ago</time></div><h1 slot="title">${TITLE}</h1><div slot="text-body">${body}</div><button>Share</button></shreddit-post>`;
const replies = (n) => Array.from({ length: n }, (_, i) => `<shreddit-comment style="display:block" permalink="/r/a/comments/b/comment/c${i}/"><div><a href="/user/user_${i}/">user_${i}</a> <a href="/r/a/comments/b/comment/c${i}/"><time datetime="2026-12-09T10:00:00Z">1d ago</time></a></div><div slot="comment"><p>${said(i)}</p></div>${i ? '' : `<shreddit-comment style="display:block" permalink="/r/a/comments/b/comment/n/"><p>${said(7)}</p></shreddit-comment>`}</shreddit-comment>`).join('');
const related = `<div class="related">${Array.from({ length: 3 }, (_, i) => `<article><h3><a href="/r/a/comments/x${i}/other-${i}/">Another story ${i} from the same harbour</a></h3><a href="/r/a/comments/x${i}/other-${i}/">${i + 2} comments</a></article>`).join('')}</div>`;
const threadPage = (post, after = '') => `<title>${TITLE} : r/harbour</title><main>${post}${after}</main><aside>${related}</aside>`;
const oneCard = (o, base, parts, what) => {
  assert.deepEqual([o.reading.single, o.reading.thread, o.cards], [true, true, 1], `${what}: ${o.text}`);
  assert.deepEqual(o.follow, { hidden: false, disabled: true, why: THREAD_WHY }, what);
  assert.doesNotMatch(o.text, /Invented reply|I am a bot|Another story|u\/op avatar|r\/harbour|Share/, what);
  for (const w of parts) assert.equal(o.text.split(w).length, 2, `${what}: once "${w}" in: ${o.text}`);
  assert.deepEqual(o.links, [base], what);
};
for (const [what, base, html] of [
  ['no comments', POST_URL, threadPage(element())],
  ['one comment', POST_URL, threadPage(element(), replies(1))],
  ['two comments, in a comments section', POST_URL, threadPage(element(), `<faceplate-batch><section aria-label="Comments">${replies(2)}</section></faceplate-batch>`)],
  ['three comments, a related list before them', POST_URL, threadPage(element(), related + replies(3))],
  ['comments that have not arrived', POST_URL, threadPage(element(), '<shreddit-comment-tree></shreddit-comment-tree>' + related)],
  ['a query on the address', `${POST_URL}?sort=new&utm_source=x`, threadPage(element(), replies(1))],
  ['no trailing slash', POST_URL.replace(/\/$/, ''), threadPage(element(), replies(1))],
  ['an address without the title slug', POST_URL.replace(/c\/$/, ''), threadPage(element(), replies(1))],
  ['comments inside the post element', POST_URL, threadPage(element().replace('<button>', `<div>${replies(2)}</div><button>`))],
]) {
  test(`a single post element, ${what}: title and text once, no comment, no +`, { skip: skipChromium || skipBuild }, () => {
    oneCard(threadRun(html, base), base, [TITLE, ...BODY], what);
  });
}
test('a single post element that is a link or a gallery: the one card, however little it says', { skip: skipChromium || skipBuild }, () => {
  oneCard(threadRun(threadPage(element('<p><a href="https://elsewhere.test/ferry">elsewhere.test/ferry</a></p>'), replies(1)), POST_URL), POST_URL, [TITLE], 'link post');
  const pics = [1, 2, 3].map((i) => `<img src="/g${i}.jpg" width="400" height="300">`).join('');
  const o = threadRun(threadPage(element(pics), replies(2)), POST_URL);
  oneCard(o, POST_URL, [TITLE], 'gallery');
  assert.equal(o.images, 3);
});

const row = (i) => `<li class="comments_subtree" style="padding:12px"><div class="comment"><a href="/u/u${i}">u${i}</a> <a href="/c/c${i}"><time datetime="2026-12-09T10:00:00Z">1d ago</time></a><p>${said(i)}</p></div></li>`;
for (const n of [1, 2, 3]) {
  test(`a board's story page with ${n} comment(s) and no post element: the self link and the marked comments say it`, { skip: skipChromium || skipBuild }, () => {
    const base = 'https://board.test/s/ab12/plan';
    const o = threadRun(`<title>The plan for the old harbour bridge | Board</title><main><div class="story"><a href="https://elsewhere.test/plan">The plan for the old harbour bridge</a> <span>by <a href="/u/op">op</a> <a href="/s/ab12/plan"><time datetime="2026-12-08T10:00:00Z">2d ago</time></a></span></div><ol class="comments">${Array.from({ length: n }, (_, i) => row(i)).join('')}</ol><ul>${Array.from({ length: 5 }, (_, i) => `<li><a href="/t/tag${i}">A longer link about subject ${i}</a></li>`).join('')}</ul></main>`, base);
    onlyThePost(o, base, ['The plan for the old harbour bridge']);
  });
}

// the other way round: a long article that links itself from its date, with comments below, is still the Article view
const PARA = (i) => `Paragraph ${i} of the report: the council of the old harbour says the new pier will open next year near the market, and the ferry will keep the same route.`;
const commentList = (n) => `<section id="comments"><h2>Comments</h2><ol class="comment-list">${Array.from({ length: n }, (_, i) => `<li class="comment" style="padding:12px"><a href="/u/u${i}">u${i}</a> <a href="/2026/report/#c${i}"><time datetime="2026-12-09T10:00:00Z">1d ago</time></a><p>${said(i)}</p></li>`).join('')}</ol></section>`;
for (const [what, og, n] of [['og:type article, many comments', '<meta property="og:type" content="article">', 14], ['no og:type, two comments', '', 2], ['no og:type, many comments', '', 14]]) {
  test(`a long article with a self-linked date and comments below stays an article: ${what}`, { skip: skipChromium || skipBuild }, () => {
    const o = runInPage(`<!doctype html><head>${og}<title>A long report from the harbour</title></head><body><main><article><h1>A long report from the harbour</h1><a href="/2026/report/"><time datetime="2026-12-08T10:00:00Z">8 December 2026</time></a>${Array.from({ length: 12 }, (_, i) => `<p>${PARA(i)}</p>`).join('')}</article>${commentList(n)}</main></body>`, scenario(`
    const r = layerOf(); out.pill = r.querySelector('.pill').textContent; out.article = !!globalThis.__barefeedLayer.state.posts[0].article; out.n = globalThis.__barefeedLayer.state.posts.length; out.text = globalThis.__barefeedLayer.state.posts.map((p) => p.text).join(' ');`), { base: 'https://news.test/2026/report/' });
    assert.deepEqual([o.pill, o.article, o.n], ['Article', true, 1]);
    assert.ok(o.text.includes('Paragraph 0 of') && o.text.includes('Paragraph 11 of'));
    assert.doesNotMatch(o.text, /Invented reply|I am a bot/);
  });
}

// a saved real post page, invented comments set in as the site builds them (own elements, open shadow roots, slots)
const REDDIT_POST = path.join(FIX, 'preview', 'reddit-post-2026-12-08T19-31-58Z');
test('a saved post page with 0, 1, 2, 3 and 6 comments: the post alone, the same card each time', { skip: skipChromium || skipBuild || (!fs.existsSync(REDDIT_POST) && 'private fixture not present') }, async () => {
  const meta = JSON.parse(fs.readFileSync(path.join(REDDIT_POST, 'meta.json'), 'utf8')), base = meta.finalUrl;
  const html = fs.readFileSync(path.join(REDDIT_POST, 'page.html'), 'utf8').replace(/<script\b[\s\S]*?<\/script>/gi, '');
  const cards = [];
  for (const n of [0, 1, 2, 3, 6]) {
    const o = await runInLivePage(html, `(async () => {
      const post = document.querySelector('shreddit-post'), at = new URL(post.getAttribute('permalink'), location.href).pathname;
      for (let i = 0; i < ${n}; i++) {
        const c = document.createElement('shreddit-comment'); c.setAttribute('permalink', at + 'comment/c' + i + '/'); c.style.display = 'block';
        c.innerHTML = '<div slot="commentMeta"><a href="/user/user_' + i + '/">user_' + i + '</a></div><div slot="comment"><p>Invented reply number ' + i + ', a whole sentence that is long enough to read.</p></div>';
        c.attachShadow({ mode: 'open' }).innerHTML = '<details role="article" aria-label="comment" open><summary><slot name="commentMeta"></slot></summary><slot name="comment"></slot></details>';
        document.querySelector('shreddit-comment-tree-stats').after(c);
      }
      globalThis.__bfNoAuto = true; (0, eval)(${lit(built)});
      await globalThis.__barefeed.run({ autoFill: false, settleMs: 300, quiet: true });
      const l = globalThis.__barefeedLayer, p = l.state.posts[0];
      const squash = (t) => t.replace(/\\s+/g, ' ').trim();
      return { thread: l.reading().thread, n: l.state.posts.length, replies: /Invented reply/.test(p.text), first: p.blocks[0].text === squash(post.querySelector('h1').textContent), text: p.text,
        ratio: squash(p.text).length / (squash(post.querySelector('h1').textContent).length + squash(post.querySelector('[slot="text-body"]').textContent).length + 1), author: !!p.author };
    })()`, { base, timeout: 80000 });
   
    assert.deepEqual([o.thread, o.n, o.replies, o.first, o.author], [true, 1, false, true, true], `${n} comments`);
    assert.ok(o.ratio > 0.95 && o.ratio < 1.05, `${n} comments: the title and the text once, ${o.ratio}`);
    cards.push(o.text);
  }
  assert.equal(new Set(cards).size, 1);
});

// ---- and the opposite: real lists that carry comment words, counts or a comments sidebar stay lists ----
const listCard = (i, href) => `<article class="post has-comments comments-open"><h2><a href="${href}">Story number ${i} about the harbour plan</a></h2><p>The council of the old harbour says report ${i} will open next year near the market.</p><a class="comments-link comment-count" href="${href}#comments">${i + 3} comments</a></article>`;
const stays = (o, n) => {
  assert.deepEqual([o.reading.single, !!o.reading.thread, o.reading.posts, o.reading.ok], [false, false, n, true], o.text);
  assert.deepEqual([o.follow.hidden, o.follow.disabled], [false, false]);
};
for (const [what, base, html] of [
  ['cards with comment counts and classes', 'https://news.test/latest', `<main class="has-comments">${Array.from({ length: 6 }, (_, i) => listCard(i, `/story/${i}`)).join('')}</main>`],
  ['a board whose posts live under its own address', 'https://forum.test/r/a/', `<main>${Array.from({ length: 6 }, (_, i) => listCard(i, `/r/a/comments/p${i}/story-${i}/`)).join('')}</main>`],
  ['a news section whose stories live under it, "updated" linked to the section itself', 'https://news.test/news/world', `<main><a href="/news/world"><time datetime="2026-12-09T10:00:00Z">2 hours ago</time></a><div class="list">${Array.from({ length: 6 }, (_, i) => listCard(i, `/news/world/story-${i}`)).join('')}</div></main>`],
  ['a section that links itself as "updated", with its comment counts classed "comments"', 'https://news.test/latest', `<main><a href="/latest"><time datetime="2026-12-09T10:00:00Z">2 hours ago</time></a>${Array.from({ length: 6 }, (_, i) => listCard(i, `/story/${i}`).replace('</article>', '<span class="comments">12 comments</span></article>')).join('')}</main>`],
  ['a section that links itself as "updated", a comments box outside its main content', 'https://news.test/latest', `<main><a href="/latest"><time datetime="2026-12-09T10:00:00Z">2 hours ago</time></a>${Array.from({ length: 6 }, (_, i) => listCard(i, `/story/${i}`)).join('')}</main><div class="comments"><p>${said(1)}</p></div>`],
  ['one card carries its own permalink', 'https://forum.test/r/a/', `<main>${Array.from({ length: 6 }, (_, i) => listCard(i, `/r/a/comments/p${i}/story-${i}/`).replace('<article', i ? '<article' : '<article permalink="/r/a/comments/p0/story-0/"')).join('')}</main>`],
  ['cards one level under a section, stamped with their permalinks', 'https://news.test/world', `<title>World news</title><main>${Array.from({ length: 6 }, (_, i) => listCard(i, `/world/story-${i}`).replace('<article', `<article permalink="/world/story-${i}"`)).join('')}</main>`],
  ['a list beside a "recent comments" sidebar', 'https://news.test/blog', `<main>${Array.from({ length: 6 }, (_, i) => listCard(i, `/blog/story-${i}`)).join('')}</main><aside><h3>Recent comments</h3><ul class="comments">${Array.from({ length: 3 }, (_, i) => `<li class="comment"><a href="/blog/story-${i}#comment-${i}">${said(i)}</a></li>`).join('')}</ul></aside>`],
  ['entries whose permalinks are anchors of the page', 'https://news.test/changes', `<main>${Array.from({ length: 6 }, (_, i) => `<article><h2><a href="/changes#v${i}">Version ${i} of the harbour timetable</a></h2><a href="/changes#v${i}"><time datetime="2026-12-0${i + 1}T10:00:00Z">${i + 1}d ago</time></a><p>The council of the old harbour says report ${i} will open next year near the market.</p></article>`).join('')}</main>`],
]) {
  test(`a list stays a list: ${what}`, { skip: skipChromium || skipBuild }, () => { stays(threadRun(html, base), 6); });
}

test('thread with no permalink to itself: the post is under the heading the page title names, not the site name in its header', { skip: skipChromium || skipBuild }, () => {
  const base = 'https://board.test/s/ab12/plan';
  const o = threadRun(`<header><div><h1><a href="/">Board</a></h1></div></header><main><ol><li><div><h2><a href="https://elsewhere.test/plan">The plan for the old harbour bridge</a></h2><a href="/s/ab12/plan#comments">6 comments</a></div></li></ol><ol class="comments">${Array.from({ length: 6 }, (_, i) => `<li style="padding:12px"><a href="/u/u${i}">u${i}</a> <a href="/c/c${i}"><time datetime="2026-12-0${i + 1}T10:00:00Z">${i + 1}d ago</time></a><p>${said(i)}</p></li>`).join('')}</ol></main>`.replace(/^/, '<title>The plan for the old harbour bridge | Board</title>'), base);
  onlyThePost(o, base, ['The plan for the old harbour bridge']);
});

test('thread whose post cannot be read: nothing is shown, never the comments, and + says why', { skip: skipChromium || skipBuild }, () => {
  const o = threadRun(`<main><ul>${Array.from({ length: 6 }, (_, i) => `<li class="comment" style="padding:12px"><a href="/u/u${i}">u${i}</a> <a href="/c/${i}"><time datetime="2026-12-0${i + 1}T10:00:00Z">${i + 1}d ago</time></a><p>${said(i)}</p></li>`).join('')}</ul></main>`, 'https://board.test/x/1');
  assert.deepEqual([o.cards, o.text, o.pill], [0, '', 'Nothing could be read']);
  assert.deepEqual([o.reading.posts, o.reading.thread], [0, true]);
  assert.deepEqual(o.follow, { hidden: false, disabled: true, why: THREAD_WHY });
});

test('a list stays a list: a comment that sits among its posts is left out, and the counts say so', { skip: skipChromium || skipBuild }, () => {
  const stray = `<article class="post has-comments comments-open" itemprop="comment"><h2><a href="/story/9">Invented reply number 9 among the stories</a></h2><p>${said(1)}</p><a class="comments-link comment-count" href="/story/9#comments">12 comments</a></article>`;
  const o = runInPage(`<!doctype html><body><main>${Array.from({ length: 6 }, (_, i) => listCard(i, `/story/${i}`)).join('')}${stray}</main></body>`, scenario(`
  const l = globalThis.__barefeedLayer; out.reading = l.reading(); out.text = l.state.posts.map((p) => p.text).join(' '); out.stats = l.state.stats;`), { base: 'https://news.test/latest' });
  assert.doesNotMatch(o.text, /Invented reply|I am a bot/);
  assert.deepEqual([o.reading.posts, !!o.reading.thread, o.stats.kept, o.stats.found - o.stats.dropped.nonpost], [6, false, 6, 6]);
});

test('load more: a comment that arrives among the next posts is left out too', { skip: skipChromium || skipBuild }, () => {
  const next = listCard(6, '/story/6') + listCard(7, '/story/7').replace('<article', '<article itemprop="comment"');
  const o = runInPage(`<!doctype html><body><main>${Array.from({ length: 6 }, (_, i) => listCard(i, `/story/${i}`)).join('')}</main><button type="button" onclick='document.querySelector("main").insertAdjacentHTML("beforeend", ${JSON.stringify(next)}); this.remove();'>Load more</button></body>`, scenario(`
  out.links = globalThis.__barefeedLayer.state.posts.map((p) => p.link);`), { base: 'https://news.test/latest' });
  assert.deepEqual(o.links, [0, 1, 2, 3, 4, 5, 6].map((i) => `https://news.test/story/${i}`));
});

// ---- the bar in barefeed's own look ----
// the bundle run in a frame `width` wide (headless Chromium has no window as narrow as a phone); `steps` sees the layer as `r`
const inFrame = (html, width, steps) => runInPage('<!doctype html><body></body>', `(async () => {
  const f = document.createElement('iframe'); f.style.cssText = 'width:${width}px;height:900px;border:0'; document.body.appendChild(f);
  const w = f.contentWindow; w.document.open(); w.document.write(${lit(html)}); w.document.close();
  w.__bfNoAuto = true; w.eval(${lit(built)});
  await w.__barefeed.run({ settleMs: 20 });
  const r = w.document.getElementById('barefeed-layer').shadowRoot, out = {};
  const q = (s) => r.querySelector(s), style = (e, p) => w.getComputedStyle(e, p);
  const rect = (e) => e.getBoundingClientRect(), shown = (e) => w.getComputedStyle(e).display !== 'none' && rect(e).width > 1;
  ${steps}
  return out; })()`);
const warned = () => mergedHtml('');

test('bar: the name is drawn and named, the controls keep their order, and the bar loads nothing', { skip: skipChromium || skipBuild }, () => {
  const o = inFrame(listPage('', false), 1000, `q('.pill').click();
    out.order = [...q('.bar').children].map((e) => e.getAttribute('class') || e.textContent);
    const marks = [...r.querySelectorAll('.word')];
    out.names = marks.map((m) => [m.getAttribute('role'), m.getAttribute('aria-label'), m.querySelector('path').getAttribute('d').length > 50, shown(m)]);
    out.loads = q('.strip').querySelectorAll('[src],[href],img,image,use,link,iframe').length;
    out.css = r.querySelector('style').textContent; out.fonts = w.document.fonts.size;`);
  assert.deepEqual(o.order, ['word long', 'word short', 'pill', 'progress', 'Use this site\'s feed', 'Read the page again', 'follow', 'sr', 'Dashboard', 'Close (Esc)']);
  assert.deepEqual(o.names, [['img', 'Barefeed', true, true], ['img', 'Barefeed', true, false]]);
  assert.deepEqual([o.loads, o.fonts], [0, 0]);
  assert.doesNotMatch(o.css, /url\(|@font-face|@import/);
});

test("bar: ui.css's colours and Times, on the bar and the details panel, at a readable contrast", { skip: skipChromium || skipBuild }, () => {
  const vars = ['--paper', '--ink', '--soft', '--rule', '--hair'];
  const ui = fs.readFileSync(path.join(EXT, 'ui.css'), 'utf8');
  const o = inFrame(warned(), 1000, `q('.pill').click(); q('.follow').hidden = false; q('.follow').disabled = true; q('.progress').textContent = 'loading';
    out.vars = ${JSON.stringify(vars)}.map((v) => style(q('.strip')).getPropertyValue(v).trim());
    const lum = (c) => { const [R, G, B] = c.match(/[\\d.]+/g).slice(0, 3).map((n) => n / 255).map((n) => (n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)); return 0.2126 * R + 0.7152 * G + 0.0722 * B; };
    const behind = (e) => { for (; e; e = e.parentElement) { const c = style(e).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)') return c; } };
    out.low = []; out.fonts = [];
    for (const e of [q('.strip'), ...q('.strip').querySelectorAll('*')]) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !e.checkVisibility() || e.classList.contains('sr')) continue;
      const a = lum(style(e).color), b = lum(behind(e)), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) out.low.push([e.className, e.textContent.slice(0, 30), ratio]);
      out.fonts.push(style(e).fontFamily);
    }
    out.bg = style(q('.strip')).backgroundColor; out.greyed = [style(q('.follow')).color, style(q('.follow')).borderTopStyle, style(q('.pill')).borderRadius];`);
  assert.deepEqual(o.vars, vars.map((v) => ui.match(new RegExp(`${v}:(#[0-9a-f]+)`))[1]));
  assert.equal(o.bg, 'rgb(233, 229, 216)');
  assert.deepEqual(o.low, []);
  assert.ok(o.fonts.length > 8 && o.fonts.every((f) => f.startsWith('"Times New Roman"')), o.fonts.join(' | '));
  assert.deepEqual(o.greyed, ['rgb(106, 101, 90)', 'dashed', '0px']);
});

test('bar: a warning stands out by a double rule and a mark, not by colour', { skip: skipChromium || skipBuild }, () => {
  const facts = `const of = (s) => { const e = q(s); return [style(e).borderTopStyle, style(e, '::before').content.startsWith('"!"'), style(e).color, style(e).backgroundColor]; };
    out.pill = of('.pill'); q('.pill').click(); out.caption = of('.caption');`;
  const bad = inFrame(warned(), 1000, facts), good = inFrame(listPage('', false), 1000, facts);
  assert.deepEqual([bad.pill[0], bad.pill[1], bad.caption[0], bad.caption[1]], ['double', true, 'double', true]);
  assert.deepEqual([good.pill[0], good.pill[1], good.caption[0], good.caption[1]], ['solid', false, 'solid', false]);
});

test('bar: at 360 px no sideways scroll and no overlap, and the name shrinks to the "b"', { skip: skipChromium || skipBuild }, () => {
  const o = inFrame(warned(), 360, `q('.follow').hidden = false; q('button:nth-of-type(2)').hidden = false; q('.progress').textContent = 'no more posts found';
    const bar = [...q('.bar').children].filter((e) => shown(e) && !e.classList.contains('sr'));
    out.vw = w.innerWidth; out.n = bar.length; out.wide = q('.layer').scrollWidth - q('.layer').clientWidth;
    out.out = bar.filter((e) => rect(e).left < 0 || rect(e).right > q('.layer').clientWidth).map((e) => e.textContent);
    out.over = bar.flatMap((a, i) => bar.slice(i + 1).filter((b) => { const x = rect(a), y = rect(b); return x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5; }).map((b) => a.textContent + ' / ' + b.textContent));
    out.words = [shown(q('.word.long')), shown(q('.word.short'))];`);
  assert.equal(o.vw, 360);
  assert.ok(o.n >= 6, `${o.n} in the bar`);
  assert.deepEqual([o.wide, o.out, o.over, o.words], [0, [], [], [false, true]]);
});

// ---- a Firefox content script cannot iterate the iterator a browser object hands out (URLSearchParams, Headers) ----
// Chromium can, so the test takes it away the same way; real Firefox is the proof that this is how it behaves
const noIterators = `for (const C of [URLSearchParams, Headers]) for (const m of ['keys', 'values', 'entries']) C.prototype[m] = () => ({});`;
test('thread: replies with addresses of their own, on a path or a query address, are read where a browser object\'s iterators cannot be walked', { skip: skipChromium || skipBuild }, () => {
  const status = (path, i, text) => `<div class="status" style="padding:12px"><a href="/@u${i}">@u${i}</a> <a href="${path}"><time datetime="2026-12-0${i + 1}T10:00:00Z">${i + 1}h</time></a><p>${text}</p></div>`;
  for (const at of [(i) => `/@u${i}/${100 + i}`, (i) => `/item?id=${100 + i}`]) {
    const base = `https://social.test${at(0)}`;
    const o = runInPage(`<!doctype html><body><main><div class="column">${status(at(0), 0, 'The bakery on the corner opens again on Monday, says the notice on the door, at eight.')}${Array.from({ length: 6 }, (_, i) => status(at(i + 1), i + 1, said(i))).join('')}</div></main></body>`, scenario(`
      const r = layerOf(); out.pill = r.querySelector('.pill').textContent; out.links = globalThis.__barefeedLayer.state.posts.map((p) => p.link); out.panel = r.querySelector('.empty')?.textContent || '';`, { pre: noIterators }), { base });
    assert.deepEqual([o.pill, o.links, o.panel], ['Post', [base], ''], base);
  }
});

// the guard for what Chromium cannot show: page-side code walks the object itself (for-of, spread, Array.from), never its iterator,
// and reads fetched bytes by a view with its own length: subarray() on them is refused
test('page-side code never takes an iterator from searchParams, URLSearchParams or Headers, and never calls subarray', () => {
  const taken = /(searchParams|URLSearchParams\([^)]*\)|Headers\([^)]*\)|\.headers)\s*\.\s*(keys|values|entries)\s*\(|\.subarray\s*\(/;
  const files = ['lib', 'layer'].flatMap((d) => fs.readdirSync(path.join(EXT, d), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(d, f)));
  assert.ok(files.length > 20, `${files.length} files`);
  assert.deepEqual(files.flatMap((f) => fs.readFileSync(path.join(EXT, f), 'utf8').split('\n').map((l, i) => (taken.test(l) ? `${f}:${i + 1}` : '')).filter(Boolean)), []);
});

// a front page with two layouts: wide, a long stream beside the top stories; narrow, the stream sits in a closed tab. Readability
// reads the closed tab's text all the same, and it must not make the page "one article" against the short list that shows.
test('a narrow window with the long stream in a closed tab: the stories that show are read as a list, not the hidden stream as one article', { skip: skipChromium || skipBuild }, () => {
  const top = Array.from({ length: 6 }, (_, k) => `<div class="card"><h3><a href="/top/${k}">Top invented story number ${k} of the day</a></h3><p>A short standfirst for top story ${k}.</p></div>`).join('');
  const stream = Array.from({ length: 16 }, (_, k) => `<div class="entry"><h3><a href="/s/${k}">Invented stream headline number ${k}</a></h3><p>${sentence(k, 'stream')}</p><p>${sentence(k + 100, 'stream')}</p></div>`).join('');
  const html = doc('<style>.card,.entry{width:500px}@media (max-width:1200px){#stream{display:none}}</style>', `<main><div id="top">${top}</div><div id="stream"><div>${stream}</div></div></main>`);
  const look = `const s = globalThis.__barefeedLayer.state; out.single = s.single; out.links = s.posts.map((p) => p.link); out.hidden = getComputedStyle(document.getElementById('stream')).display === 'none';`;
  const wide = runInPage(html, scenario(look, { runOpts: ', autoFill: false' }), { base: 'https://news.test/', width: 1600 });
  assert.deepEqual([wide.hidden, wide.single, wide.links.length], [false, false, 16]);
  const narrow = runInPage(html, scenario(look, { runOpts: ', autoFill: false' }), { base: 'https://news.test/', width: 1100 });
  assert.equal(narrow.hidden, true);
  assert.equal(narrow.single, false, 'a list, not an article');
  assert.deepEqual(narrow.links, Array.from({ length: 6 }, (_, k) => `https://news.test/top/${k}`));
});

// ---- a declared article is one article: what its own body holds does not make it a list or a bare post ----
const OG = '<meta property="og:type" content="article">';
const sentences = (n) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i} of the report: the council of the old harbour says the work will open next year near the market, and the ferry will follow the same route as before.</p>`).join('');
const oneArticle = (o, words) => {
  assert.equal(o.reading.single, true, o.text);
  assert.equal(o.cards, 1, o.text);
  assert.equal(o.pill, 'Article');
  assert.doesNotMatch(o.text, /Invented reply/);
  for (const w of words) assert.ok(o.text.includes(w), `${w} in: ${o.text}`);
};

test('article with comments: a short line of its own that a reply happens to hold does not leave only a bare post', { skip: skipChromium || skipBuild }, () => {
  const replied = Array.from({ length: 6 }, (_, i) => `<div class="comment-node" style="padding:12px"><a href="/u${i}">u${i}</a> <a href="/p/report/c${i}"><time datetime="2026-12-09T10:00:00Z">1d ago</time></a><p>${said(i)}</p></div>`).join('');
  const short = `<ul>${TOPICS.slice(0, 4).map((t) => `<li>${t}</li>`).join('')}</ul>`;
  const o = threadRun(`${OG}<title>A report from the harbour</title><main><article><h1>A report from the harbour</h1><a href="/p/report"><time datetime="2026-12-08T10:00:00Z">2d ago</time></a>${sentences(12)}${short}</article><div id="comments">${replied}</div></main>`, 'https://blog.test/p/report');
  oneArticle(o, ['Paragraph 0 of the report', 'Paragraph 11 of the report']);
});

test('article whose body holds embedded <article> boxes is not a feed of them', { skip: skipChromium || skipBuild }, () => {
  const embeds = Array.from({ length: 4 }, (_, i) => `<div class="embed"><article class="markdown-body"><h3><a href="https://code.test/r${i}">Invented tool number ${i} for the harbour</a></h3>${sentences(6).replaceAll('of the report', `of tool ${i}`)}</article></div>`).join('');
  const o = threadRun(`${OG}<main><article><h1>A report from the harbour</h1>${sentences(6)}${embeds}${sentences(6)}</article></main>`, 'https://blog.test/p/tools');
  oneArticle(o, ['Paragraph 0 of the report', 'Invented tool number 3']);
});

test('short article that the page declares twice (og:type and one <article>) is an article, though its bullet points read as a list', { skip: skipChromium || skipBuild }, () => {
  const points = `<ul>${Array.from({ length: 10 }, (_, i) => `<li><a href="/p/step-${i}">Step ${i}</a>: check rope and plank.</li>`).join('')}</ul>`;
  const o = threadRun(`${OG}<main><article><h1>A short note from the harbour</h1>${sentences(4)}${points}</article></main>`, 'https://blog.test/p/note');
  oneArticle(o, ['Paragraph 3 of the report', 'Step 9']);
});

// ---- Close and Esc in Firefox, with real key presses and clicks ----
const ESC = '\uE00C';
const cardsOf = (n) => Array.from({ length: n }, (_, i) => `<div class="card"><h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day.</p></div>`).join('');
// the bundle put in the page and started, not waited for
const start = (opts = '{ autoFill: false }') => `(globalThis.__bfNoAuto = true, (0, eval)(${lit(built)}), globalThis.__barefeed.run(${opts}).then((r) => { globalThis.__ran = r; }), true)`;
const ROOT = `document.getElementById('barefeed-layer')?.shadowRoot`;
const up = `!!document.getElementById('barefeed-layer')`;
const closeAt = `(() => { const r = [...${ROOT}.querySelectorAll('button')].find((b) => b.textContent === 'Close (Esc)').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
const till = async (page, js, what) => { for (let i = 0; i < 300; i++) { if (await page.value(js)) return; await sleep(100); } assert.fail('never happened: ' + what); };
const opened = async (page, opts) => { await page.value(start(opts)); await till(page, `!!globalThis.__ran`, 'the first reading'); };
const firefox = { skip: skipFirefox || skipBuild };
const swallow = (type, how) => `<script>addEventListener('${type}', (e) => { ${how.map((h) => `e.${h}();`).join(' ')} }, true);</script>`;
const closingPage = (scripts) => doc(scripts, `<main>${cardsOf(8)}</main>`);
// after one try: the layer is gone and nothing of the run is left
const gone = async (page, what) => { await sleep(500); assert.deepEqual(await page.value(`[${up}, !!globalThis.__barefeedLayer, document.querySelectorAll('[data-bb-ref]').length]`), [false, false, 0], what); };

for (const clickFirst of [false, true]) {
  test(`Esc closes a layer on a page that stops the key press at the window${clickFirst ? ', after a click inside the layer' : ''}`, firefox, async () => {
    await runInFirefox(closingPage(swallow('keydown', ['stopImmediatePropagation'])), async (page) => {
      await opened(page);
      if (clickFirst) await page.click({ x: 1000, y: 700 });
      await page.key(ESC);
      await gone(page, 'one Esc');
    });
  });
}

test('the dialog closed by the browser ends the run: the loading stops and the page is not scrolled any more', firefox, async () => {
  const more = `<script>let at = 8; addEventListener('scroll', () => { if (scrollY + innerHeight > document.body.scrollHeight - 600) document.querySelector('main').insertAdjacentHTML('beforeend', Array.from({ length: 4 }, () => { const i = at++; return '<div class="card"><h3><a href="/n/' + i + '">Headline number ' + i + ' about a story that matters</a></h3><p>A summary sentence for story ' + i + ' of the day.</p></div>'; }).join('')); });</script>`;
  await runInFirefox(doc(swallow('keydown', ['stopImmediatePropagation']), `<main>${cardsOf(8)}</main><div style="height:1500px"></div>${more}`), async (page) => {
    await page.value(start('{ settleMs: 150, target: 200 }'));
    await till(page, `globalThis.__barefeedLayer?.state.loading && scrollY > 0`, 'Load more scrolling the page');
    await page.key(ESC);
    await sleep(1000);
    const seen = [];
    for (let i = 0; i < 4; i++) { seen.push(await page.value('scrollY')); await sleep(400); }
    assert.deepEqual(seen, [0, 0, 0, 0]);
    await gone(page, 'nothing left of the run');
  });
});

for (const [what, how] of [['stops the click', ['stopPropagation']], ['cancels the click', ['preventDefault']]]) {
  test(`Close works on a page that ${what} at the window`, firefox, async () => {
    await runInFirefox(closingPage(swallow('click', how)), async (page) => {
      await opened(page);
      await page.click(await page.value(closeAt));
      await gone(page, 'one click');
    });
  });
}
for (const how of [['preventDefault'], ['preventDefault', 'stopPropagation']]) {
  test(`Esc works on a page that calls ${how.join(' and ')} on the key press at the window`, firefox, async () => {
    await runInFirefox(closingPage(swallow('keydown', how)), async (page) => {
      await opened(page);
      await page.key(ESC);
      await gone(page, 'one Esc');
    });
  });
}

test('a raise over a page dialog closes the dialog for a moment and does not close the run', firefox, async () => {
  await runInFirefox(doc('', `<main>${cardsOf(8)}</main><dialog id="wall"><p>Sign in to go on</p></dialog>`), async (page) => {
    await opened(page);
    assert.equal(await page.value(`(document.getElementById('wall').showModal(), true)`), true);
    await sleep(500);
    assert.deepEqual(await page.value(`[${up}, !!globalThis.__barefeedLayer, ${ROOT}.querySelector('dialog').open]`), [true, true, true]);
    await page.click(await page.value(closeAt));
    await gone(page, 'Close is on top again');
  });
});

// close() puts the scroll back once: a second run of it would scroll a second time
const countScrolls = `(window.__scrolls = 0, window.__to = window.scrollTo, window.scrollTo = (...a) => { __scrolls++; __to(...a); }, true)`;
for (const [way, act] of [
  ['the Close button', async (page) => page.click(await page.value(closeAt))],
  ['Esc', async (page) => page.key(ESC)],
  ['a second press of the toolbar button', async (page) => page.value('globalThis.__barefeed.run().then(() => true)')],
  ['the dialog closed by the browser', async (page) => page.value(`(${ROOT}.querySelector('dialog').close(), true)`)],
]) {
  test(`${way}: the run is closed, once`, firefox, async () => {
    await runInFirefox(closingPage(''), async (page) => {
      await opened(page);
      await page.value(countScrolls);
      await act(page);
      await gone(page, way);
      assert.equal(await page.value('__scrolls'), 1);
    });
  });
}

test('a layer left hidden by a dead earlier copy is removed and the same press reads the page', firefox, async () => {
  const dead = `<script>const h = document.createElement('div'); h.id = 'barefeed-layer'; h.dataset.barefeed = ''; h.attachShadow({ mode: 'open' }).innerHTML = '<dialog></dialog>'; document.documentElement.appendChild(h);</script>`;
  await runInFirefox(doc('', `<main>${cardsOf(8)}</main>${dead}`), async (page) => {
    await opened(page);
    assert.deepEqual(await page.value(`[!!globalThis.__barefeedLayer, document.querySelectorAll('#barefeed-layer').length]`), [true, 1]);
  });
});

// a page heavy enough that the first read takes a while
const heavy = () => Array.from({ length: 700 }, (_, i) => { let d = `<h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3><p>A summary sentence for story ${i} of the day, with <b>some</b> <i>marks</i> and <a href="/a/${i % 9}">a link</a>.</p>`; for (let k = 0; k < 8; k++) d = `<div>${d}</div>`; return `<div class="card">${d}</div>`; }).join('');
test('Esc pressed during the first read closes the layer before any card is drawn, and nothing reads on', firefox, async () => {
  const watch = `<script>window.__cards = false; new MutationObserver((m, o) => { const h = document.getElementById('barefeed-layer'); if (!h) return; o.disconnect(); new MutationObserver(() => { if (h.shadowRoot.querySelector('article')) window.__cards = true; }).observe(h.shadowRoot, { childList: true, subtree: true }); }).observe(document.documentElement, { childList: true });</script>`;
  await runInFirefox(doc(watch, `<main>${heavy()}</main>`), async (page) => {
    await page.value(start());
    await page.key(ESC);
    await till(page, `!!globalThis.__ran`, 'the run ending');
    assert.deepEqual(await page.value(`[__cards, ${up}, document.querySelectorAll('[data-bb-ref]').length, __ran]`), [false, false, 0, { closed: true }]);
  });
});

// ---- the layer stays on top and keeps the keyboard ----
// A page and frames of another site, both served from this machine (127.0.0.1 and localhost are two sites), so a frame runs
// apart from the page as an ad or a sign-in frame does. /held takes the keyboard when told to, /eager as it loads.
const frames = async (body, use, cards = 8) => {
  const { createServer } = await import('node:http');
  let html = '';
  const srv = createServer((q, r) => {
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    r.end(q.url === '/eager' ? '<!doctype html><input id="i" autofocus><script>window.focus(); i.focus(); addEventListener("load", () => setTimeout(() => parent.postMessage("taken", "*"), 100));</script>'
      : q.url === '/held' ? '<!doctype html><input id="i"><script>addEventListener("message", (e) => { if (e.data !== "take") return; window.focus(); document.getElementById("i").focus(); parent.postMessage("taken", "*"); });</script>' : html);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const other = `http://localhost:${srv.address().port}`;
  html = doc(hears, `<main>${cardsOf(cards)}</main>${body(other)}`);
  try { await runInFirefox(html, (page) => use(page, other), { at: `http://127.0.0.1:${srv.address().port}/` }); } finally { srv.closeAllConnections(); srv.close(); }
};
const hears = `<script>addEventListener('message', (e) => { if (e.data === 'taken') window.__taken = true; });</script>`;
const heard = async (page) => { await till(page, `!!globalThis.__taken`, 'the frame taking the keyboard'); await sleep(1200); };   // longer than the layer's check takes to come round
for (const [what, body, take] of [
  ['a frame of another site takes the keyboard', (o) => `<iframe src="${o}/held"></iframe>`, `(document.querySelector('iframe').contentWindow.postMessage('take', '*'), true)`],
  ['a frame of another site inside a shadow root takes the keyboard', (o) => `<div id="host"></div><script>host.attachShadow({ mode: 'open' }).innerHTML = '<iframe src="${o}/held"></iframe>';</script>`, `(document.getElementById('host').shadowRoot.querySelector('iframe').contentWindow.postMessage('take', '*'), true)`],
  ['a frame of another site added later focuses itself', () => '', (o) => `(document.body.appendChild(Object.assign(document.createElement('iframe'), { src: '${o}/eager' })), true)`],
]) {
  test(`Esc closes the layer after ${what}`, firefox, () => frames(body, async (page, o) => {
    await opened(page);
    await sleep(1500);   // a page that has settled: in its first moments a `blur` listener still noticed this, later it did not
    await page.value(typeof take === 'function' ? take(o) : take);
    await heard(page);
    await page.key(ESC);
    await gone(page, 'one Esc');
  }));
}

const shadowBox = `<div id="host"></div><script>host.attachShadow({ mode: 'open' }).innerHTML = '<dialog><p>Sign in to go on</p></dialog>';</script>`;
for (const [what, body, show] of [
  ['a page dialog inside a shadow root opens over it', shadowBox, `(document.getElementById('host').shadowRoot.querySelector('dialog').showModal(), true)`],
  ['the page keeps opening its own dialog again', '<dialog id="wall"><p>Sign in to go on</p></dialog>', `(setInterval(() => { const d = document.getElementById('wall'); if (d.open) d.close(); d.showModal(); }, 300), true)`],
]) {
  test(`Close works when ${what}`, firefox, async () => {
    await runInFirefox(doc('', `<main>${cardsOf(8)}</main>${body}`), async (page) => {
      await opened(page);
      await page.value(show);
      await sleep(1200);
      await page.click(await page.value(closeAt));
      await gone(page, 'one click');
    });
  });
}

test('in a hidden tab the layer leaves the page alone, and takes the top when the tab is shown again', firefox, async () => {
  await runInFirefox(doc('', `<main>${cardsOf(8)}</main><dialog id="wall"><p>Sign in to go on</p></dialog>`), async (page) => {
    await opened(page);
    // the layer shown again = its dialog closed and opened: seen from the page as its `open` attribute changing
    await page.value(`(window.__moves = 0, new MutationObserver((m) => { window.__moves += m.length; }).observe(${ROOT}, { attributes: true, attributeFilter: ['open'], subtree: true }), true)`);
    await page.front();
    await page.value(`(document.getElementById('wall').showModal(), true)`);
    await sleep(1200);
    assert.deepEqual(await page.value('[document.visibilityState, window.__moves]'), ['hidden', 0]);
    await page.back();
    await till(page, 'window.__moves > 0', 'the layer back on top');
    await page.click(await page.value(closeAt));
    await gone(page, 'Close is on top');
  });
});

const inLayer = `(() => { const r = ${ROOT}; const [s] = document.getSelection().getComposedRanges({ shadowRoots: [r] }); return [r.activeElement?.textContent ?? null, s ? String(s.startContainer.textContent).slice(s.startOffset, s.endOffset) : '']; })()`;
const selectCard = `(() => { const t = ${ROOT}.querySelector('article p').firstChild; document.getSelection().setBaseAndExtent(t, 0, t, 9); return true; })()`;
test('focus and a text selection inside the layer are left alone', firefox, async () => {
  await runInFirefox(doc('', `<main>${cardsOf(8)}</main>`), async (page) => {
    await opened(page);
    await page.value(`([...${ROOT}.querySelectorAll('button')].find((b) => b.textContent === 'Dashboard').focus(), true)`);
    await page.value(selectCard);
    const before = await page.value(inLayer);
    assert.equal(before[0], 'Dashboard');
    assert.equal(before[1].length, 9);
    await sleep(1200);
    assert.deepEqual(await page.value(inLayer), before);
  });
});

test('while text is selected in the layer the keyboard is not taken back, even from a frame', firefox, () => frames((o) => `<iframe src="${o}/held"></iframe>`, async (page) => {
  await opened(page);
  await sleep(1500);
  await page.value(selectCard);
  await page.value(`(document.querySelector('iframe').contentWindow.postMessage('take', '*'), true)`);
  await heard(page);
  assert.notEqual(await page.value('document.activeElement.id'), 'barefeed-layer');
  await page.click(await page.value(closeAt));
  await gone(page, 'Close still works');
}));

// ---- the keys a person scrolls with ----
// Wherever the layer put the keyboard by itself, it must not be on a button: Space and Enter would press it.
const SPACE = ' ', PAGEDOWN = '\uE00F', ENTER = '\uE007', TAB = '\uE004';
const scrolled = `${ROOT}.querySelector('dialog').scrollTop`;
const firstText = `(() => { const r = ${ROOT}.querySelector('article p').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
const keysScroll = async (page) => {
  for (const [name, key] of [['Space', SPACE], ['PageDown', PAGEDOWN]]) {
    const from = await page.value(scrolled);
    await page.key(key);
    await sleep(500);
    assert.equal(await page.value(up), true, `${name} closed the layer`);
    assert.ok(await page.value(scrolled) > from, `${name} did not scroll the layer`);
  }
  await page.key(ENTER);
  await sleep(500);
  assert.equal(await page.value(up), true, 'Enter closed the layer');
};
const long = (extra = '') => doc('', `<main>${cardsOf(40)}</main>${extra}`);

test('opening the layer leaves Space and PageDown to scroll it, and Enter to do nothing, without moving the page', firefox, async () => {
  await runInFirefox(long(), async (page) => {
    await page.value('(window.scrollTo(0, 600), true)');
    await opened(page);
    assert.equal(await page.value('window.scrollY'), 600);
    await keysScroll(page);
  });
});

test('Space and Enter pressed while the first read is still going do not close the layer', firefox, async () => {
  await runInFirefox(long(), async (page) => {
    // the reading waits at its first step until let go
    await page.value(`(() => { const gate = new Promise((ok) => { globalThis.__go = ok; }), y = scheduler.yield.bind(scheduler); scheduler.yield = () => gate.then(y); return true; })()`);
    await page.value(start());
    await sleep(500);
    for (const key of [SPACE, ENTER]) { await page.key(key); await sleep(500); }
    assert.deepEqual(await page.value(`[${up}, !!globalThis.__ran]`), [true, false]);
    await page.value('(__go(), true)');
    await till(page, `!!globalThis.__ran`, 'the first reading');
    await keysScroll(page);
  });
});

test('just opened, the first Tab goes to the first button in the bar', firefox, async () => {
  await runInFirefox(long(), async (page) => {
    await opened(page);
    await page.key(TAB);
    assert.equal(await page.value(`${ROOT}.activeElement === ${ROOT}.querySelector('.bar button')`), true);
  });
});

test('Esc pressed right after opening closes the layer', firefox, async () => {
  await runInFirefox(long(), async (page) => {
    await opened(page);
    await page.key(ESC);
    await gone(page, 'one Esc');
  });
});

test('a click on plain card text leaves Space and PageDown to scroll the layer, and Enter to do nothing', firefox, async () => {
  await runInFirefox(long(), async (page) => {
    await opened(page);
    await page.click(await page.value(firstText));
    await sleep(1200);
    await keysScroll(page);
  });
});

test('after Load more was pressed, which greys the button out, leaves Space and PageDown to scroll the layer', firefox, async () => {
  await runInFirefox(long(), async (page) => {
    await opened(page, '{ autoFill: false, settleMs: 50 }');
    await page.click(await page.value(`(() => { const b = ${ROOT}.querySelector('.more'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
    await till(page, `!!globalThis.__barefeedLayer?.state.loadNote && !globalThis.__barefeedLayer.state.loading`, 'the loading ending');
    await sleep(1200);
    await page.value(`(${ROOT}.querySelector('dialog').scrollTo(0, 0), true)`);
    await keysScroll(page);
  });
});

test('after the layer took the top again over a page dialog, leaves Space and PageDown to scroll the layer', firefox, async () => {
  await runInFirefox(long('<dialog id="wall"><p>Sign in to go on</p></dialog>'), async (page) => {
    await opened(page);
    await page.value(`(document.getElementById('wall').showModal(), true)`);
    await sleep(1200);
    await keysScroll(page);
  });
});

test('after the layer took the keyboard back from a frame, leaves Space and PageDown to scroll the layer', firefox, () => frames((o) => `<iframe src="${o}/held"></iframe>`, async (page) => {
  await opened(page);
  await sleep(1500);
  await page.value(`(document.querySelector('iframe').contentWindow.postMessage('take', '*'), true)`);
  await heard(page);
  await keysScroll(page);
}, 40));

// A timeline as a signed-in page sets it: a few rows, most of them reposts and adverts, each with its writer's links, its age
// on its own address and, on some, a card to another site.
const timeline = (kinds) => doc('', `<main>${kinds.map((kind, i) => {
  const name = ['Ada Fern', 'Bo Quill', 'Cy Marsh', 'Di Stone', 'Ed Vale'][i], at = `/${name.toLowerCase().replace(' ', '_')}`;
  return `<article>${kind === 'repost' ? '<div><a href="/zed_pool">Zed Pool reposted</a></div>' : ''}<div><a href="${at}"><img src="data:," width="40" height="40" alt=""></a> <a href="${at}"><span>${name}</span></a> <a href="${at}"><span>@${at.slice(1)}</span></a> · <a href="${at}/status/90${i}"><time datetime="2026-12-29T1${i}:00:00Z">${i + 1}h</time></a>${kind === 'ad' ? ' <span>Ad</span>' : ''}</div><div><span>Invented words number ${i} about the harbour tide and the weather on the quay today.</span></div>${i === 2 ? '<div><a href="https://t.example/c2">A long card headline about the harbour</a></div>' : ''}<div><a href="${at}/status/90${i}/analytics">${i + 2}K</a></div></article>`;
}).join('')}</main>`);
const readTimeline = `(async () => { globalThis.__bfNoAuto = true; (0, eval)(${built && lit(built)});
  await globalThis.__barefeed.run({ autoFill: false, settleMs: 20, quiet: true });
  const s = globalThis.__barefeedLayer.state, of = (p) => [p.author, new URL(p.link).pathname, p.link_kind, p.discussion ? new URL(p.discussion).pathname : ''];
  return { route: s.stats.route.id, posts: s.posts.map(of), dom: s.page.dom.posts.map(of) }; })()`;
const TWO = [['Ada Fern', '/ada_fern/status/900', 'post', ''], ['Cy Marsh', '/cy_marsh/status/902', 'post', '']];
const TIMELINE = { route: 3, posts: TWO, dom: TWO };   // the card's link stays in the post's words
for (const [engine, skip, read] of [['Chromium', skipChromium, (h) => runInPage(h, readTimeline, { base: 'https://social.test/home' })], ['Firefox', skipFirefox, (h) => runInFirefox(h, (page) => page.value(readTimeline), { base: 'https://social.test/home' })]]) {
  test(`${engine}: a timeline of few rows, mostly reposts and adverts, is read by its labels; either finder gives each post its own address`, { skip: skip || skipBuild }, async () => {
    assert.deepEqual(await read(timeline(['post', 'repost', 'post', 'repost', 'ad'])), TIMELINE);
  });
}

// A list in the window that grows a row at a time, each row a link to another site under a date that leads to one day page.
const dayRow = `(n) => '<li><a href="/day/0504"><time datetime="2026-05-04T10:00:00Z">' + (1 + n % 20) + ' hours ago</time></a> <a href="https://other.example/story-' + n + '">Invented story number ' + n + ' about the tides</a> <span>by someone ' + n + '</span></li>'`;
const dayList = doc('<style>li{margin-bottom:40px}</style>', `<ul></ul><script>
const row = ${dayRow}, list = document.querySelector('ul'); let n = 0; const add = () => list.insertAdjacentHTML('beforeend', row(n++)); while (n < 25) add();
setInterval(() => { if (scrollY > 0 && innerHeight + scrollY >= document.body.scrollHeight - 200 && n < 80) add(); }, 5);
</script>`);
test('load more over a day page every date leads to: every post keeps its own story', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage(dayList, scenario(`${press} await press(); out.links = L.state.posts.map((p) => p.link); out.talk = L.state.posts.filter((p) => p.discussion).length;`), { base: 'https://feed.test/', stripScripts: false });
  assert.ok(o.links.length >= 75, `posts ${o.links.length}`);
  assert.deepEqual([new Set(o.links).size, o.links.filter((l) => !/^https:\/\/other\.example\/story-/.test(l)).length, o.talk], [o.links.length, 0, 0]);
});

// A link list whose "load more" button takes its rows away to load others, as a single-page site does, and puts them back with
// the next ones at the next press (the same stories, their comment counts moved on). While the list is empty the finder finds
// no list on the page and takes barefeed's own cards, bare of words, for one.
const reloadingList = doc('<style>li{margin-bottom:40px}</style>', `<ul></ul><button>Load more</button><script>
const list = document.querySelector('ul'); let presses = 0;
const row = (n, c) => '<li><h3><a href="/post/' + n + '">Invented headline number ' + n + ' about the harbour tides</a></h3> <a href="https://other.example/story-' + n + '"><img src="https://pics.example/' + n + '.jpg" width="200" height="150" alt=""></a> <a href="https://other.example/story-' + n + '">other.example</a> <a href="/post/' + n + '">' + c + ' comments</a><p>' + ('Some invented words about the harbour, the tide tables and the late ferry, told for story ' + n + '. ').repeat(3) + '</p></li>';
const fill = (to, c) => { list.innerHTML = Array.from({ length: to }, (_, n) => row(n, c)).join(''); };
fill(12, 3);
document.querySelector('button').onclick = () => { presses++; if (presses === 1) list.replaceChildren(); else if (presses === 2) fill(18, 4); };
</script>`);
const sideBox = '<div class="side"><ol>' + Array.from({ length: 6 }, (_, i) => `<li><a href="/side/${i}">Invented side box entry number ${i} about the quay</a> <p>A few invented words under side entry ${i}.</p></li>`).join('') + '</ol></div>';
const besideSideBox = reloadingList.replace('<ul></ul>', '<ul></ul>' + sideBox);
// the same, and the list's own element is taken out while it loads, a line of text in its place
const replacedList = besideSideBox.replace('<ul></ul>', '<div id="wrap"><ul></ul></div>').replace('if (presses === 1) list.replaceChildren(); else if (presses === 2) fill(18, 4);', "const wrap = document.getElementById('wrap'); if (presses === 1) wrap.innerHTML = '<p>Loading</p>'; else if (presses === 2) { wrap.replaceChildren(list); fill(18, 4); }");
for (const [name, html] of [['', reloadingList], [', a side box on the page', besideSideBox], [', its element replaced, a side box on the page', replacedList]]) {
  test(`load more over a list that empties while it loads its next rows${name}: every story stands once, with its own page and text, and the list is read on`, { skip: skipChromium || skipBuild }, () => {
    const o = runInPage(html, scenario(`${press} await press(); out.rows = L.state.posts.map((p) => [p.link, p.discussion || '', p.text.split('\\n')[0]]); out.cards = layerOf().querySelectorAll('article').length;`), { base: 'https://feed.test/', stripScripts: false });
    assert.deepEqual(o.rows.map((r) => r.slice(0, 2).find((u) => /^https:\/\/feed\.test\/post\/\d+$/.test(u)) || r[0]), Array.from({ length: 18 }, (_, n) => `https://feed.test/post/${n}`));
    assert.deepEqual([o.cards, o.rows.filter((r) => !r[2]).length], [18, 0]);
  });
}

// shape.mjs writes the layer's marks out again (it is sent into the page as text): this is what fails when they part from draw.mjs's
test('the finder looks at the page with the layer on it and finds no list in the layer', { skip: skipChromium || skipBuild }, async () => {
  const { shapeExpression } = await import('../lib/extract/shape.mjs');
  const o = runInPage(reloadingList, scenario(`out.cards = layerOf().querySelectorAll('article').length; out.lists = ${shapeExpression({ base: 'https://feed.test/' })}.candidates.map((c) => c.path);`, { runOpts: ', autoFill: false' }), { base: 'https://feed.test/', stripScripts: false });
  assert.ok(o.cards >= 12 && o.lists.length, `cards ${o.cards}, lists ${o.lists.length}`);
  assert.deepEqual(o.lists.filter((p) => p.includes('::shadow')), []);
});
