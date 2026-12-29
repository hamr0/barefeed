// The page-side reader on DOM-shape items (elements, not tree refs): links against a given base, pictures, time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInPage, skipChromium } from './page.mjs';
import { readFields } from '../lib/extract/page-fields.mjs';

const BASE = 'https://site.test/section/';
const run = (body, opts = { base: BASE }, pageBase = 'https://other.test/') => runInPage(`<!doctype html><html><head></head><body>${body}</body></html>`,
  `(${readFields})([{ els: [document.getElementById('it')], facts: true }], ${JSON.stringify(opts)})[0]`, { base: pageBase });

test('relative links and pictures resolve against the base given, not the page address', { skip: skipChromium }, () => {
  const body = '<div id="it"><a href="post/1">Title of the post</a><img src="pic/a.jpg" width="300" height="200"></div>';
  assert.equal(run(body).facts.anchors[0].href, 'https://site.test/section/post/1');
  // the read runs after load, when a picture's currentSrc is already resolved by the browser against the page address; a live
  // page's address is the base, so the picture is checked with the two equal
  assert.deepEqual(run(body, { base: BASE }, BASE).images, ['https://site.test/section/pic/a.jpg']);
});

test('pictures: best srcset entry; no data: URLs; no icons or avatars', { skip: skipChromium }, () => {
  const f = run(`<div id="it">
    <img srcset="/s/small.jpg 320w, /s/big.jpg 1280w" width="400" height="300">
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="400" height="300">
    <img src="/i/icon.png" width="16" height="16">
    <img class="avatar" src="/i/me.jpg" width="200" height="200">
  </div>`);
  assert.deepEqual(f.images, ['https://site.test/s/big.jpg']);
});

test('pictures: a blurred backdrop copy and a hidden lightbox copy of the shown picture are not read; hidden-only pictures still are', { skip: skipChromium }, () => {
  const shown = '<img src="https://cdn-a.test/p/shown-v0-abcdefgh1234.jpg?width=640" width="400" height="300">';
  const f = run(`<div id="it"><img src="https://cdn-a.test/p/back-v0-zzzzzzzz9999.jpg" width="400" height="300" style="filter:blur(8px)">${shown}
    <div style="display:none"><img src="https://cdn-b.test/original.jpg" width="3000" height="2000"></div></div>`);
  assert.deepEqual(f.images, ['https://cdn-a.test/p/shown-v0-abcdefgh1234.jpg?width=640']);
  const g = run('<div id="it"><div style="display:none"><img src="https://cdn-b.test/only.jpg" width="900" height="600"></div></div>');
  assert.deepEqual(g.images, ['https://cdn-b.test/only.jpg']);
});

test('time: a <time datetime> wins; the item has no other time', { skip: skipChromium }, () => {
  const f = run('<div id="it"><a href="/p">A post title here</a><time datetime="2026-12-08T10:00:00Z">2 hours ago</time></div>');
  assert.equal(f.time, '2026-12-08T10:00:00Z');
});

test('several elements are read as one item', { skip: skipChromium }, () => {
  const r = runInPage('<!doctype html><body><div id="a"><a href="/one">First row title</a></div><div id="b"><span title="2026-12-08T07:00:00Z">x</span><a href="/two">discuss</a></div></body>',
    `(${readFields})([{ els: [document.getElementById('a'), document.getElementById('b')], facts: true }], { base: 'https://site.test/' })[0]`);
  assert.deepEqual(r.facts.anchors.map((a) => a.href), ['https://site.test/one', 'https://site.test/two']);
  assert.equal(r.time, '2026-12-08T07:00:00.000Z');
});

test('the old tree-ref call (no opts) still works: the base defaults to the page location', { skip: skipChromium }, () => {
  const r = runInPage('<!doctype html><body><article data-bb-ref="9"><a href="/status/5">x</a></article></body>', `(${readFields})([{ ref: '9' }])[0]`, { base: 'https://site.test/' });
  assert.equal(new URL(r.link).pathname, '/status/5');   // (the harness page sits at file://: only the path is compared)
});

// srcset is read as the HTML standard reads it: an address runs to white space and may hold commas (image CDNs put their
// settings there), and a candidate ends at trailing commas or at a comma after its descriptors, outside parentheses
test('pictures: srcset addresses that hold commas stay whole; candidates without a space after the comma are told apart', { skip: skipChromium }, () => {
  const cdn = 'https://cdn.test/image/fetch/w_424,c_limit,f_auto/https%3A%2F%2Fimg.test%2Fa.jpg';
  for (const [srcset, want] of [
    [`${cdn.replace('w_424', 'w_212')} 212w, ${cdn} 424w`, cdn],
    [`${cdn} 424w,${cdn.replace('w_424', 'w_212')} 212w`, cdn],
    ['a.jpg, b.jpg 2x', 'https://site.test/section/b.jpg'],
    ['a.jpg 3x,b.jpg 2x', 'https://site.test/section/a.jpg'],
    ['a.jpg,, b.jpg 100w, c.jpg 50w,', 'https://site.test/section/b.jpg'],
    ['  \n a,1.jpg 1x ,\n b,2.jpg 2x ', 'https://site.test/section/b,2.jpg'],
    ['a.jpg 2x future(1x, 3x), b.jpg', 'https://site.test/section/a.jpg'],
    ['one.jpg', 'https://site.test/section/one.jpg'],
  ]) assert.deepEqual(run(`<div id="it"><img data-srcset="${srcset.replace(/"/g, '&quot;')}" width="400" height="300"></div>`).images, [want], srcset);
});

test('a post with no permalink mark takes its headline link; not a profile, a label or a later heading', { skip: skipChromium }, () => {
  const read = (inner) => runInPage(`<!doctype html><html><head></head><body><article data-bb-ref="1">${inner}</article></body></html>`,
    `(${readFields})([{ ref: 1 }], ${JSON.stringify({ base: BASE })})[0]`, { base: BASE });
  const head = 'A headline long enough to count as one';
  const cat = '<a href="/topics/tech/">Tech</a>';
  const want = 'https://site.test/2026/07/01/a-slug';
  assert.equal(read(`${cat}<h2><a href="/2026/07/01/a-slug">${head}</a></h2>`).headLink, want);
  assert.equal(read(`${cat}<h3>Label</h3><a href="/2026/07/01/a-slug"><h2>${head}</h2></a>`).headLink, want);
  // a permalink the page marks (the age) still wins
  assert.equal(read(`<h2><a href="/2026/07/01/a-slug">${head}</a></h2><a href="/n/5"><time datetime="2026-07-01T00:00:00Z">1h</time></a>`).link, 'https://site.test/n/5');
  assert.equal(read(`<h2><a href="/2026/07/01/a-slug">${head}</a></h2><a href="/n/5"><time datetime="2026-07-01T00:00:00Z">1h</time></a>`).headLink, null);
  assert.equal(read(`${cat}<h2><a href="/user/somebody">Somebody With A Very Long Display Name</a></h2>`).headLink, null);
  assert.equal(read(`${cat}<h2>${head}</h2><h3><a href="/2026/06/01/related">Another related story with a long headline</a></h3>`).headLink, null);
  assert.equal(read(`${cat}<h2>${head} <a href="/2026/07/01/a-slug">#</a></h2>`).headLink, null);
});

// ---- the author is what the page shows as one, never the first link of the card ----
const card = (inner) => runInPage(`<!doctype html><html><head></head><body><article data-bb-ref="1">${inner}</article></body></html>`,
  `(${readFields})([{ ref: 1 }], ${JSON.stringify({ base: BASE })})[0]`, { base: BASE });
const at = (p) => `https://site.test${p}`;

test('a short headline is not the author and is the post\'s link', { skip: skipChromium }, () => {
  const f = card('<h3><a href="/n/0">Short headline</a></h3><p>Summary</p>');
  assert.equal(f.author, null);
  assert.equal(f.authorHref, null);
  assert.equal(f.headLink, at('/n/0'));
});

test('a section, topic or community link is not the author', { skip: skipChromium }, () => {
  for (const inner of [
    '<a href="/sections/asia/">Asia</a><p>Summary</p>',
    '<a href="/c/technology">technology</a><p>Summary</p>',
    '<a href="/~games">~games</a><a href="/~games/1x/a-topic">A topic in the group</a>',
    '<a href="/politics">Politics</a><a href="/politics/a-story">A story</a>',
    '<p>Read <a href="/newsletter">the newsletter</a></p>',
  ]) assert.equal(card(inner).author, null, inner);
});

test('a link to a person\'s own page names the author, also in a heading', { skip: skipChromium }, () => {
  for (const [inner, want] of [
    ['<h3><a href="/@ann">Ann Example</a></h3><p>Text</p>', 'Ann Example'],
    ['<a href="/profile/ann.example">Ann Example</a><p>Text</p>', 'Ann Example'],
    ['<a href="/users/12/ann">Ann Example</a><p>Text</p>', 'Ann Example'],
    ['<a href="/~ann">ann</a><a href="/s/abc/a-story">A story</a>', 'ann'],
    ['<a href="/annx">Ann Example</a><span>@annx</span><p>Text</p>', 'Ann Example'],   // a bare /name with its handle shown
    ['<a href="/annx">annx</a><a href="/annx/tool">tool</a>', 'annx'],                  // an owner beside what they own
    ['<a href="/c/films@host"><img src="a.jpg" alt=""></a><a href="/c/films@host">films</a>', 'films'],   // a channel: its picture links there too
  ]) assert.equal(card(inner).author, want, inner);
});

test('a headline link under a profile address is the post\'s link, not the author', { skip: skipChromium }, () => {
  const f = card('<h2><a href="/@ann/a-story-of-some-length">A story with a headline long enough</a></h2>');
  assert.equal(f.author, null);
  assert.equal(f.headLink, at('/@ann/a-story-of-some-length'));
});

test('a short heading is no link when it labels another story link', { skip: skipChromium }, () => {
  const f = card('<h3><a href="/sections/asia/">Asia</a></h3><a href="/2026/07/01/a-slug">The story that the label sits over</a>');
  assert.equal(f.headLink, null);
  assert.equal(f.author, null);
});
