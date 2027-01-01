// DOM-shape finder and its session, on small synthetic pages in headless Chromium (skipped when there is none).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInPage, skipChromium } from './page.mjs';
import { shapeExpression } from '../lib/extract/shape.mjs';
import { pickTime } from '../lib/extract/dom-post.mjs';
import { createShapeSession } from '../lib/extract/shape-session.mjs';

const BASE = 'https://site.test/';
const read = (html, opts = {}) => runInPage(html, shapeExpression({ base: BASE, ...opts }), { base: BASE });
const page = (body) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
const li = (n, extra = '') => `<li><a href="/p/${n}">Story number ${n} with a long enough title</a> <span class="meta">by user${n}</span>${extra}</li>`;
const list = (n, from = 1) => Array.from({ length: n }, (_, k) => li(from + k)).join('');

test('finds a plain repeated list and reads each item', { skip: skipChromium }, () => {
  const r = read(page(`<ul id="feed">${list(6)}</ul>`));
  assert.equal(r.found, 6);
  assert.equal(r.items.length, 6);
  assert.match(r.container, /ul#feed/);
  assert.equal(r.items[0].fields.facts.anchors[0].href, 'https://site.test/p/1');   // relative link resolved against the page's address
});

test('prefers the real feed over a short side list on the same page', { skip: skipChromium }, () => {
  const r = read(page(`<main><ul id="side">${list(4, 100)}</ul><ul id="feed">${list(12)}</ul></main>`));
  assert.equal(r.found, 12);
  assert.match(r.container, /ul#feed/);
});

test('nothing inside nav / header / footer / aside is a feed', { skip: skipChromium }, () => {
  const r = read(page(`<nav><ul>${list(8)}</ul></nav><aside><ul>${list(8, 50)}</ul></aside>`));
  assert.equal(r.found, 0);
  assert.deepEqual(r.items, []);
});

test('one item made of two sibling rows (Hacker News shape) is one item', { skip: skipChromium }, () => {
  const rows = Array.from({ length: 6 }, (_, k) => `<tr class="athing"><td><a href="https://out.test/a${k}">Story ${k} has a title of some length</a></td></tr><tr><td class="subtext"><div><span class="age" title="2026-12-08T07:4${k}:00 17967180${k}0">${k} minutes ago</span> <a href="item?id=${k}">${k + 1} comments</a></div></td></tr>`).join('');
  const r = read(page(`<table><tbody id="t">${rows}</tbody></table>`));
  assert.equal(r.found, 6);
  assert.equal(r.items.length, 6);
  const f = r.items[2].fields;
  assert.equal(f.facts.anchors.length, 2);                            // both rows were read together
  assert.equal(pickTime(f.time, f.facts.dates, f.facts.segs).time, '2026-12-08T07:42:00.000Z');   // time from the second row's title
  assert.ok(f.facts.anchors.some((a) => a.href === 'https://site.test/item?id=2'));
});

// Cards of one kind that differ only in an optional part (a cover preview), bunched as they happen to come, with empty
// helper divs after them: no single inner shape covers most of the children, and pairs of cards are not an item.
const card = (k, cover) => `<div class="story"><a href="/s/${k}"></a><div>${cover ? `<div><p><a href="/s/${k}"><img src="/c/${k}.jpg" width="600" height="100"></a></p></div>` : ''}<h3><a href="/s/${k}">Card headline number ${k} long enough</a></h3><div><a href="/user/u${k}">user${k}</a></div></div></div>`;
test('cards of one class that differ in an optional part are one item each, never paired up', { skip: skipChromium }, () => {
  const cards = Array.from({ length: 17 }, (_, k) => card(k, k < 10)).join('');
  const r = read(page(`<div id="list">${cards}<div class="placeholder"></div><div class="widget"></div></div>`));
  assert.equal(r.found, 17);
  assert.deepEqual(r.items.map((i) => i.fields.facts.anchors.filter((a) => a.heading).length), Array(17).fill(1));
});

test('story, meta and spacer rows with classes stay one item per story, also when some meta rows differ', { skip: skipChromium }, () => {
  const rows = Array.from({ length: 9 }, (_, k) => `<tr class="athing"><td>${k + 1}.</td><td><a href="vote?id=${k}">up</a></td><td><a href="https://out.test/a${k}">Story ${k} has a title of some length</a></td></tr><tr><td colspan="2"></td><td class="subtext"><div>${k % 3 ? `<a href="user?id=u${k}">user${k}</a> <a href="item?id=${k}">${k + 1} comments</a>` : `<span>posted ${k} minutes ago</span>`}</div></td></tr><tr class="spacer" style="height:5px"></tr>`).join('');
  const r = read(page(`<table><tbody>${rows}</tbody></table>`));
  assert.equal(r.found, 9);
});

test('two rows per story that share a class but hold different parts stay one item per story', { skip: skipChromium }, () => {
  const rows = Array.from({ length: 6 }, (_, k) => `<div class="row"><h3><a href="/p/${k}">Story ${k} has a title of some length</a></h3></div><div class="row"><span>by user${k}</span> <a href="/c/${k}">${k + 1} comments here</a></div>`).join('');
  const r = read(page(`<div id="list">${rows}</div>`));
  assert.equal(r.found, 6);
});

test('a grid of cards is found as a grid', { skip: skipChromium }, () => {
  const cards = Array.from({ length: 8 }, (_, k) => `<div class="card" style="width:200px;height:120px;float:left"><a href="/v/${k}"><img src="/t/${k}.jpg" width="200" height="110"></a><a href="/v/${k}">Video title number ${k} here</a></div>`).join('');
  const r = read(page(`<div id="grid">${cards}</div>`));
  assert.equal(r.found, 8);
  assert.equal(r.layout, 'grid');
  assert.equal(r.items[0].fields.images[0], 'https://site.test/t/0.jpg');
});

test('items inside an open shadow root are found', { skip: skipChromium }, () => {
  const html = page('<div id="host"></div>');
  const ul = `<ul>${list(6)}</ul>`;
  const r = runInPage(html, `(() => { document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(ul)}; return ${shapeExpression({ base: BASE })}; })()`, { base: BASE });
  assert.equal(r.found, 6);
  assert.ok(r.container.includes('::shadow'));
  assert.equal(r.items.length, 6);
});

test('scattered or text-less repeats are not a feed', { skip: skipChromium }, () => {
  const r = read(page(`<div id="x">${Array.from({ length: 6 }, () => '<div><a href="/a">a</a></div>').join('')}</div>`));
  assert.equal(r.found, 0);
});

test('session: learns the container, then reads only items it has not seen', { skip: skipChromium }, async () => {
  const pages = [page(`<ul id="feed">${list(5)}</ul>`), page(`<ul id="feed">${list(8)}</ul>`)];
  let i = 0;
  const calls = [];
  const s = createShapeSession({ site: 'demo', base: BASE, readShape: async (o) => { calls.push({ ...o, seen: [...(o.seen || [])] }); return runInPage(pages[i], shapeExpression(o), { base: BASE }); } });
  const first = await s.read();
  assert.equal(first.posts.length, 5);
  assert.ok(s.learned && s.learned.ids !== undefined);
  i = 1;
  const second = await s.read();
  assert.equal(second.posts.length, 3);                       // only the three new items
  assert.deepEqual(second.posts.map((p) => p.link), [6, 7, 8].map((n) => `https://site.test/p/${n}`));
  assert.ok(calls[1].learned && calls[1].seen.length === 5);   // the second read looked at the learned container only
  const third = await s.read();
  assert.equal(third.posts.length, 0);
  assert.equal(s.result().posts.length, 8);
});

test('session: a learned container that left the page is found again', { skip: skipChromium }, async () => {
  const a = page(`<ul id="feed">${list(5)}</ul>`), b = page(`<div><div><ol>${list(6, 20)}</ol></div></div>`);
  let cur = a;
  const s = createShapeSession({ site: 'demo', base: BASE, readShape: async (o) => runInPage(cur, shapeExpression(o), { base: BASE }) });
  await s.read();
  cur = b;
  const r = await s.read();
  assert.equal(r.posts.length, 6);
});

test('session: while the learned list is empty or gone, a side box that stood beside it is not read in its place', { skip: skipChromium }, async () => {
  const box = `<div><ol>${list(5, 100)}</ol></div>`;
  const full = page(`<div><ul>${list(8)}</ul></div>${box}`);
  for (const while_loading of ['<ul></ul>', '<p>Loading</p>']) {
    let cur = full;
    const s = createShapeSession({ site: 'demo', base: BASE, readShape: async (o) => runInPage(cur, shapeExpression(o), { base: BASE }) });
    assert.equal((await s.read()).posts.length, 8);
    const learned = s.learned.ids;
    cur = page(`<div>${while_loading}</div>${box}`);
    for (let i = 0; i < 2; i++) assert.equal((await s.read()).posts.length, 0, while_loading);
    assert.equal(s.learned.ids, learned, while_loading);
    cur = page(`<div><ul>${list(11)}</ul></div>${box}`);
    assert.deepEqual((await s.read()).posts.map((p) => p.link), [9, 10, 11].map((n) => `https://site.test/p/${n}`), while_loading);
  }
});

test("barefeed's own layer is never looked into: not by the whole-page search, not at a learned address", { skip: skipChromium }, () => {
  const add = (mark) => `const h = document.createElement('div'); h.id = 'barefeed-layer'; ${mark} document.documentElement.appendChild(h); h.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(`<ul>${list(6)}</ul>`)};`;
  const found = (mark, opts = {}) => runInPage(page(''), `(() => { ${add(mark)} return ${shapeExpression({ base: BASE, ...opts })}; })()`, { base: BASE }).found;
  assert.equal(found("h.dataset.barefeed = '';"), 0);
  assert.equal(found("h.dataset.barefeed = '';", { learned: { ids: '2/#/0', how: 'sig', beside: [] } }), 0);
  assert.equal(found(''), 6);   // a page's own element that happens to use the id is read
});

test("a slider's slides outside its frame count for nothing: the list on the page wins over it", { skip: skipChromium }, () => {
  const style = '<style>.win{width:800px;overflow:hidden}.track{display:flex;width:5600px}.slide{width:800px;height:500px;flex:none}#latest li{height:70px;width:800px}</style>';
  const slides = Array.from({ length: 7 }, (_, k) => `<div class="slide"><h2><a href="/feat/${k}">Featured invented story ${k} of the slider</a></h2><p>A short standfirst for slide ${k}.</p></div>`).join('');
  const r = read(page(`${style}<main><div class="win"><div class="track">${slides}</div></div><ul id="latest">${list(7)}</ul></main>`));
  assert.match(r.container, /ul#latest/);
  assert.equal(r.found, 7);
});

test('a list in its own scroll box, mostly below the fold of it, is still the list', { skip: skipChromium }, () => {
  const style = '<style>#box{height:120px;overflow:auto}#box li{height:90px}#side li{height:40px;width:300px}</style>';
  const r = read(page(`${style}<main><ul id="side">${list(4, 100)}</ul><div id="box"><ul id="feed">${list(12)}</ul></div></main>`));
  assert.match(r.container, /ul#feed/);
  assert.equal(r.found, 12);
});

// ---- several stories in one item, told apart by their headlines ----
// Invented news front: many one-story cards, and a few packages. A package is far too rare here to be guessed from its length.
const headline = (n) => `<a href="/story/${n}">Invented headline number ${n} about the harbour</a>`;
const single = (n) => `<div class="wrap"><article><h2>${headline(n)}</h2><p><a href="/story/${n}">A short line about story ${n}.</a></p></article></div>`;
const front = (packages) => page(`<main><div id="list">${Array.from({ length: 30 }, (_, i) => single(i)).join('')}${packages}</div></main>`);
const storiesOfItems = (r) => r.items.map((i) => i.fields.headlines);
const links = (r) => r.items.flatMap((i) => i.fields.facts.anchors.map((a) => a.href));

test('a package of several stories, each an article with its own linked headline, is cut into them', { skip: skipChromium }, () => {
  const promo = (n) => `<div><article><a href="/topic/x">Topic</a><h2>${headline(n)}</h2><figure><img src="/p/${n}.jpg" width="300" height="200"></figure></article></div>`;
  const r = read(front(`<div class="area"><h3>A name for the whole section of the page</h3><div>${promo(100)}${promo(101)}</div><div>${promo(102)}</div></div>`));
  assert.equal(r.found, 33);
  assert.deepEqual(storiesOfItems(r), Array(33).fill(1));
  for (const n of [100, 101, 102]) assert.ok(links(r).includes(`https://site.test/story/${n}`), `story ${n} kept`);
});

test('teasers under one section heading, with no article marks, are cut into one card each, pictures kept', { skip: skipChromium }, () => {
  const teaser = (n) => `<div class="teaser"><div><img src="/t/${n}.jpg" width="300" height="200"></div><a href="/story/${n}"><h3><span>Harbour</span> <span>Invented headline number ${n} about the harbour</span></h3><p>A short text.</p></a></div>`;
  const r = read(front(`<div class="group"><div><h2>Weather</h2></div>${teaser(200)}${teaser(201)}${teaser(202)}</div>`));
  assert.equal(r.found, 33);
  assert.deepEqual(r.items.slice(30).map((i) => i.fields.images), [200, 201, 202].map((n) => [`https://site.test/t/${n}.jpg`]));
});

test('one long post with several linked headings stays one post', { skip: skipChromium }, () => {
  const sub = (n, k) => `<h2><a href="/release/${n}-${k}">What changed in part ${k} of release ${n}</a></h2><p>A sentence about it, long enough to count.</p>`;
  const title = (n) => `<h2><a href="/post/${n}">Invented release notes number ${n} of the tool</a></h2>`;
  const posts = [
    // bare headings in the flow of the text
    (n) => `<div class="post">${title(n)}<p>Opening words.</p>${sub(n, 1)}${sub(n, 2)}</div>`,
    (n) => `<div class="post"><div><span>by someone</span>${title(n)}</div><div><p>Opening words.</p>${sub(n, 1)}${sub(n, 2)}</div></div>`,
    // one article that boxes its own parts
    (n) => `<div class="post"><article>${title(n)}<section>${sub(n, 1)}</section><section>${sub(n, 2)}</section></article></div>`,
    // a title above boxed parts of a lower rank
    (n) => `<div class="post"><header><span>by someone</span>${title(n)}</header><div><section>${sub(n, 1).replace(/h2/g, 'h3')}</section><section>${sub(n, 2).replace(/h2/g, 'h3')}</section></div></div>`,
  ];
  for (const post of posts) {
    const r = read(page(`<div id="list">${Array.from({ length: 8 }, (_, i) => post(i)).join('')}</div>`));
    assert.equal(r.found, 8, post(0));
  }
});

test('a post with its own words and two link previews is not cut into the previews', { skip: skipChromium }, () => {
  const preview = (n) => `<a href="https://elsewhere.test/${n}"><img src="/t/${n}.jpg" width="300" height="200"><h3>Invented headline number ${n} about the harbour</h3></a>`;
  const post = (i, words, previews = '') => `<div class="post"><div><a href="/u/ann">Ann Example</a> <a href="/p/${i}">2h ago</a></div>${words}${previews}</div>`;
  const plain = Array.from({ length: 7 }, (_, i) => post(i, `<p>Own words of invented post ${i}.</p>`)).join('');
  for (const words of ['<p>Look at these two.</p>', '<div>Two reports that say quite different things about the quay.</div>', '<div><div><p>Look at these.</p></div></div>']) {
    const r = read(page(`<div id="list">${plain}${post(7, words, preview(1) + preview(2))}</div>`));
    assert.equal(r.found, 8, words);
    const last = r.items[7].fields;
    assert.ok(last.facts.segs.some((s) => words.includes(s.t)), `${words} ${JSON.stringify(last.facts.segs.map((s) => s.t))}`);
    assert.ok(links(r).includes('https://site.test/p/7'), words);
  }
});
