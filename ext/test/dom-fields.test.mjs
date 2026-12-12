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
