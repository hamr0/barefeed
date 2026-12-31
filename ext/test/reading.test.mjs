// Reading faults closed before publishing: the whole layer, run on small invented pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createFeedSession, readFields } from '../lib/extract/index.mjs';
import { treeTextFromPage } from './helpers.mjs';
import { headlineLinked } from '../lib/extract/normalize.mjs';
import { leaves } from '../lib/extract/article.mjs';
import { fetchFeed } from '../lib/routes/rss.mjs';
import { pickLink } from '../lib/extract/dom-post.mjs';
import { runInPage, skipChromium } from './page.mjs';

let built = true;
try { execFileSync(process.execPath, [fileURLToPath(new URL('../build.mjs', import.meta.url))], { stdio: 'ignore' }); } catch { built = false; }
const skip = skipChromium || (built ? false : 'node ext/build.mjs failed (set BAREBROWSE_SRC)');
const lit = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
const doc = (head, body) => `<!doctype html><html><head><title>Invented page</title>${head}</head><body>${body}</body></html>`;
// runs the layer on `html`; `after` fills `out` from the layer's state `s` (layer `L`), `before` runs ahead of it
const read = (html, { base = 'https://news.test/', before = '', after = '' } = {}) => runInPage(html, `(async () => {
  globalThis.__bfNoAuto = true; (0, eval)(${built ? lit(fs.readFileSync(new URL('../dist/barefeed.js', import.meta.url), 'utf8')) : '""'}); ${before}
  await globalThis.__barefeed.run({ settleMs: 20, autoFill: false, quiet: true });
  const L = globalThis.__barefeedLayer, s = L.state, out = {};
  out.route = s.stats && s.stats.route.id; out.single = s.single;
  out.posts = s.posts.map((p) => ({ text: p.text, link: p.link, blocks: p.blocks }));
  ${after} return out; })()`, { base });
// the labelled route alone (the whole layer may prefer the repeated-blocks route for the same page)
async function labelled(html, base = 'https://news.test/') {
  const ax = fs.readFileSync(new URL('../vendor/ax-inpage.js', import.meta.url), 'utf8').trim().replace(/;$/, '');
  const o = runInPage(html, `({ ax: ${ax}, fields: (${readFields})([...document.querySelectorAll('article')].map((a) => ({ ref: a.getAttribute('data-bb-ref') })), { base: '${base}' }) })`, { base });
  const by = new Map(o.fields.map((f) => [f.ref, f]));
  const session = createFeedSession({ site: 'news', fetchFields: async (rs) => rs.map((r) => by.get(r.ref)) });
  return (await session.read(await treeTextFromPage(o.ax))).posts.map(headlineLinked);
}
const feed = (card, n = 8) => doc('', `<main role="feed">${Array.from({ length: n }, (_, i) => `<article aria-label="post ${i}">${card(i)}</article>`).join('')}</main>`);
const list = (card, n = 8) => doc('', `<main><ul>${Array.from({ length: n }, (_, i) => `<li class="c">${card(i)}</li>`).join('')}</ul></main>`);
const para = (i) => `<p>Opening paragraph of invented post ${i}, a normal sentence about the harbour.</p>`;

test('a post that links to another site in its words does not take that as its own link', { skip }, async () => {
  const card = (i) => `<h3><a href="/n/${i}">Headline number ${i} about a story</a></h3>${para(i)}<p>See <a href="https://elsewhere.test/article/${i}">this report from another place</a>.</p>`;
  for (const [what, posts] of [['labelled', await labelled(feed(card))], ['whole layer', read(list(card)).posts]]) {
    assert.equal(posts.length, 8, what);
    posts.forEach((p, i) => assert.equal(p.link, `https://news.test/n/${i}`, what));
  }
  // no heading: the outside link inside a sentence is still not the post's
  for (const p of await labelled(feed((i) => `${para(i)}<p>See <a href="https://elsewhere.test/article/${i}">this report from another place</a>.</p>`))) assert.equal(p.link, null);
});

test('a link list still links off the site: a title in a heading, or on a line of its own', { skip }, async () => {
  for (const [what, card] of [
    ['heading', (i) => `<h3><a href="https://elsewhere.test/article/${i}">Invented outside story number ${i}</a></h3>${para(i)}`],
    ['own line', (i) => `<div><a href="https://elsewhere.test/article/${i}">Invented outside story number ${i}</a> (elsewhere.test)</div>${para(i)}`],
  ]) for (const [route, posts] of [['labelled', await labelled(feed(card))], ['whole layer', read(list(card)).posts]]) {
    assert.equal(posts.length, 8, `${what} ${route}`);
    posts.forEach((p, i) => assert.equal(p.link, `https://elsewhere.test/article/${i}`, `${what} ${route}`));
  }
});

test('a site’s own subdomain is not another site: the title stays the link, not the comment count beside it', { skip }, async () => {
  const card = (i) => `<h2><a href="https://science.news.test/story/${i}">Invented headline number ${i} about a story</a> (<a href="https://elsewhere.test/x">elsewhere.test</a>) <a href="https://science.news.test/story/${i}#comments">12</a></h2>${para(i)}`;
  for (const [what, posts] of [['labelled', await labelled(feed(card))], ['whole layer', read(list(card)).posts]]) {
    assert.equal(posts.length, 8, what);
    posts.forEach((p, i) => assert.equal(p.link, `https://science.news.test/story/${i}`, what));
  }
});

test('a card that names the owner and the project links the project, with a heading or without', { skip }, () => {
  const o = read(list((i) => `<h3><a href="/a-rather-long-owner-name-${i}">a-rather-long-owner-name-${i}</a> / <a href="/a-rather-long-owner-name-${i}/tool${i}">tool${i}</a></h3>${para(i)}`), { base: 'https://code.test/explore' });
  assert.equal(o.posts.length, 8);
  o.posts.forEach((p, i) => assert.equal(p.link, `https://code.test/a-rather-long-owner-name-${i}/tool${i}`));
  // no heading, and a longer "forked from" name beside it (the repeated-blocks choice of link)
  const a = (path, text) => ({ href: `https://code.test${path}`, text, heading: false });
  const card = [a('/a-rather-long-owner-name', 'a-rather-long-owner-name'), a('/a-rather-long-owner-name/tool', 'tool'), a('/other/a-longer-source', 'other/a-longer-source')];
  assert.equal(pickLink(card, 'https://code.test'), 'https://code.test/a-rather-long-owner-name/tool');
});

test('a title that is a plain link, not a heading, is in the post text once; tags, names and counters stay out', { skip }, async () => {
  const card = (i) => `<a href="/tags/harbour">Harbour and shipping news</a><div><a href="/users/w${i}">Ada Writer of the Harbour Desk</a></div><div><a href="/n/${i}">Invented plain title number ${i} of a post</a></div>${para(i)}<div><a href="/n/${i}#c">View all 42 comments on this</a></div>`;
  const posts = await labelled(feed(card));
  assert.equal(posts.length, 8);
  posts.forEach((p, i) => {
    assert.equal(p.text.split(`Invented plain title number ${i} of a post`).length, 2, p.text);
    assert.ok(p.blocks.some((b) => b.text === `Invented plain title number ${i} of a post`), 'in the blocks');
    for (const no of ['Harbour and shipping', 'Ada Writer', 'comments on this']) assert.ok(!p.text.includes(no), p.text);
  });
  // a bare address is no title, and a title the text already holds is not set twice or moved
  const more = await labelled(feed((i) => `<div><a href="https://elsewhere.test/a-long-page-address-${i}">https://elsewhere.test/a-long-page-address-${i}</a></div><div><a href="/n/${i}">Invented title given twice, number ${i}</a></div>${para(i)}<div>Invented title given twice, number ${i}</div>`));
  more.forEach((p, i) => {
    assert.ok(!p.text.includes('a-long-page-address'), p.text);
    assert.equal(p.text.split(`Invented title given twice, number ${i}`).length, 2, p.text);
    assert.ok(p.text.indexOf('Opening paragraph') < p.text.indexOf('given twice'), p.text);
  });
});

test('a first line of the post that ends in an activity verb is not a header; a linked or repost one still is', { skip }, async () => {
  const lines = ['UK economy boosted', 'The schedule is as follows', 'Here is one that everyone likes this', 'Nobody on the council commented on this'];
  const plain = (i) => `<p>${lines[i % 4]}</p>${para(i)}<div><a href="/n/${i}">Read on ${i}</a></div>`;
  for (const [what, posts] of [['labelled', await labelled(feed(plain))], ['whole layer', read(list(plain)).posts]]) {
    assert.equal(posts.length, 8, what);
    posts.forEach((p, i) => assert.ok(p.text.includes(lines[i % 4]), `${what} ${p.text}`));
  }
  for (const head of ['<a href="/who">Invented Person boosted</a>', '<a href="/who">Invented Person likes this</a>', '<div><a href="/who">Invented Person</a> <span>boosted</span></div>', '<div>Invented Person reposted</div>']) {
    const card = (i) => `${i === 3 ? head : ''}<h3><a href="/n/${i}">Headline number ${i} about a story that matters</a></h3>${para(i)}`;
    for (const [what, posts] of [['labelled', await labelled(feed(card))], ['whole layer', read(list(card)).posts]]) {
      assert.equal(posts.length, 7, `${what} ${head}`);
      assert.ok(!posts.some((p) => p.text.includes('Headline number 3 ')), `${what} ${head}`);
    }
  }
});

test('closing puts an inner scroll box back where the user had it, after Load more and after pictures were brought into view', { skip }, () => {
  const card = (i) => `<h3><a href="/n/${i}">Headline number ${i} about a story</a></h3>${i === 10 ? '<img data-src="/p.png" width="200" height="200">' : ''}${para(i)}`;
  const html = doc('<style>#box{height:400px;overflow:auto}li{min-height:200px}</style>', `<div id="box"><ul>${Array.from({ length: 12 }, (_, i) => `<li class="c">${card(i)}</li>`).join('')}</ul></div>`);
  for (const [what, after] of [['after Load more', 'await L.loadMore({ settle: 20, cap: 2000 });'], ['on opening', '']]) {
    const o = read(html, { before: `document.getElementById('box').scrollTop = 100;`, after: `${after} L.close(); out.top = document.getElementById('box').scrollTop;` });
    assert.equal(o.top, 100, what);
  }
});

test('a fetched next page is decoded as it says it is written: the answer’s charset, else the page’s meta, else UTF-8', { skip }, () => {
  const items = (from, word) => Array.from({ length: 6 }, (_, i) => `<li class="c"><h3><a href="/n/${from + i}">${word} story number ${from + i} of the list</a></h3><p>A summary sentence for story ${from + i}.</p></li>`).join('');
  const page = (body, head = '') => doc(head, `<main><ul>${body}</ul><a href="/more?page=2">Next page</a></main>`);
  for (const [what, type, head] of [
    ['charset of the answer', 'text/html; charset=iso-8859-1', ''],
    ['meta charset', 'text/html', '<meta charset="windows-1252">'],
    ['meta http-equiv', 'text/html', '<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">'],
    ['nothing said: UTF-8', 'text/html', ''],
  ]) {
    const next = page(items(10, 'Café'), head), utf8 = what.startsWith('nothing');
    const o = read(page(items(0, 'First')), {
      before: `globalThis.fetch = async () => new Response(${utf8 ? `new TextEncoder().encode(${lit(next)})` : `Uint8Array.from(${lit(next)}, (c) => c.charCodeAt(0))`}, { headers: { 'content-type': '${type}' } });`,
      after: 'await L.loadMore({ settle: 20, cap: 8000 }); out.posts = s.posts.map((p) => ({ text: p.text }));',
    });
    assert.equal(o.posts.length, 12, what);
    assert.ok(o.posts[11].text.includes('Café story number 15'), `${what}: ${o.posts[11].text}`);
  }
});

// ---- code blocks ----
const sentence = (i, j) => `Invented sentence ${i}-${j} about the harbour works and what the council decided on the matter after a long meeting that ran late into the evening.`;
const article = (code) => doc('<meta property="og:type" content="article">', `<main><article><h1>Invented page</h1>${[0, 1, 2, 3].map((j) => `<p>${sentence(1, j)}</p>`).join('')}${code}${[0, 1, 2, 3].map((j) => `<p>${sentence(2, j)}</p>`).join('')}</article></main>`);
const codeOf = (o) => leaves(o.posts[0].blocks).filter((b) => b.tag === 'pre').map((b) => b.text);
const readArticlePage = (code) => read(article(code), { base: 'https://news.test/2026/harbour' });

test('a <br> in a code block of a post card is a line break; two leave a blank line', { skip }, async () => {
  const card = (i) => `<h3><a href="/n/${i}">Headline number ${i} about a story</a></h3>${para(i)}<pre>first line<br>second line<br><br><span>fourth line</span></pre>`;
  for (const [what, posts] of [['labelled', await labelled(feed(card))], ['whole layer', read(list(card)).posts]]) {
    assert.deepEqual(leaves(posts[0].blocks).filter((b) => b.tag === 'pre').map((b) => b.text), ['first line\nsecond line\n\nfourth line'], what);
  }
});

test('article code with one element per line keeps its lines', { skip }, () => {
  for (const [what, code, want] of [
    ['a div per line', '<pre><div>alpha1</div><div>  alpha2</div></pre>', 'alpha1\n  alpha2'],
    ['a block span per line', '<style>.l{display:block}</style><pre><code><span class="l">beta1</span><span class="l">beta2</span></code></pre>', 'beta1\nbeta2'],
    ['block lines in the source on lines of their own', '<pre><div>gamma1</div>\n<div>gamma2</div></pre>', 'gamma1\ngamma2'],
    ['an empty line', '<pre><div>delta1</div><div><br></div><div>delta3<br></div><div>delta4</div></pre>', 'delta1\n\ndelta3\ndelta4'],
    ['a grid of one column', '<style>code{display:grid}</style><pre><code><span>eps1</span><span>eps2</span></code></pre>', 'eps1\neps2'],
    ['a row per line, its parts side by side', '<style>.r{display:flex}</style><pre><span class="r"><span>let </span><span>a</span></span><span class="r"><span>let </span><span>b</span></span></pre>', 'let a\nlet b'],
    ['plain newlines and coloured words', '<pre><span>const</span> <span>x</span>;\n<span>done</span></pre>', 'const x;\ndone'],
  ]) assert.deepEqual(codeOf(readArticlePage(code)), [want], what);
});

// a body cut into chunks by ad slots is gathered from a second copy of the page: the code blocks' lines must be written into that one too
test('article cut into chunks by ad slots: a <br> in its code block is still a line break', { skip }, () => {
  const chunk = (k, extra = '') => `<div><div><div>${Array.from({ length: k ? 3 : 8 }, (_, i) => `<p>${sentence(k, i)}</p>`).join('')}${extra}</div></div></div>`;
  const chunks = [chunk(0), chunk(1, '<pre>one<br>two</pre>'), chunk(2)].join('<div class="ad"></div>');
  const o = read(doc('<meta property="og:type" content="article">', `<main><h1>Invented page</h1><article><div>${chunks}</div></article></main>`), { base: 'https://news.test/2026/harbour' });
  assert.ok(leaves(o.posts[0].blocks).some((b) => (b.text || '').startsWith('Invented sentence 2-0')), 'the later chunks are gathered');
  assert.deepEqual(codeOf(o), ['one\ntwo']);
});

test('a code listing’s line-number gutter is not read as code of its own; a table of numbers stays', { skip }, () => {
  const listing = (numbers) => `<table><tr><td class="gutter">${numbers}</td><td class="code"><pre>let a\nlet b\nlet c</pre></td></tr></table>`;
  for (const [what, numbers] of [['numbers in a pre', '<pre>1\n2\n3</pre>'], ['numbers in divs', '<div>7</div><div>8</div><div>9</div>']]) {
    const o = readArticlePage(listing(numbers));
    assert.deepEqual(codeOf(o), ['let a\nlet b\nlet c'], what);
    assert.ok(!o.posts[0].blocks.some((b) => /^\s*[\d\s]+$/.test(b.text || '')), what);
  }
  const o = readArticlePage('<table><tr><th>Exit code</th><th>Meaning</th></tr><tr><td>2</td><td>Invented bad usage</td></tr></table>');
  assert.ok(o.posts[0].blocks.some((b) => b.table && b.table[1][0].text === '2'));
});

// Chromium allows subarray() on fetched bytes; a Firefox content script refuses it, so the refusal is stood in for here.
test('a feed whose answer names no charset is read without the call Firefox refuses on fetched bytes', async () => {
  const real = Uint8Array.prototype.subarray;
  const xml = '<?xml version="1.0"?><rss version="2.0"><channel><title>Site</title><item><title>Invented item</title><link>https://news.test/f/1</link></item></channel></rss>';
  const fetch = async () => ({ ok: true, headers: { get: () => 'application/rss+xml' }, arrayBuffer: async () => new TextEncoder().encode(xml).buffer });
  Uint8Array.prototype.subarray = () => { throw new Error('Permission denied to access property "constructor"'); };
  try { assert.equal((await fetchFeed('https://news.test/rss', 'news', { fetch })).length, 1); } finally { Uint8Array.prototype.subarray = real; }
});

// Each row sits in a wrapper of another kind, so the repeated-blocks finder has no list to read: the labelled feed is all there is.
test('a labelled feed whose posts show only a headline link has links: the page is not left empty', { skip }, () => {
  const wraps = ['div', 'section', 'blockquote', 'figure', 'center', 'fieldset', 'details open', 'dl'];
  for (const [what, extra] of [['headline only', ''], ['and an outside link in the words', '<p>See <a href="https://elsewhere.test/article/1">this report from another place</a>.</p>']]) {
    const o = read(doc('', `<main role="feed">${wraps.map((w, i) => `<${w}><article aria-label="post ${i}"><h3><a href="/n/${i}">Headline number ${i} about a story</a></h3>${para(i)}${extra}</article></${w.split(' ')[0]}>`).join('')}</main>`));
    assert.equal(o.route, 3, what);
    assert.ok(o.posts.length >= 5, `${what}: ${o.posts.length}`);
    for (const p of o.posts) assert.ok(p.link.startsWith('https://news.test/n/'), p.link);
  }
});

test('a counter’s word goes with its number and a time line with a note is no text; sentences with such words stay', { skip }, async () => {
  const flex = 'style="display:flex;gap:4px"';
  const card = (i) => `<h3><a href="/n/${i}">Invented headline number ${i} about a story</a></h3>${para(i)}<p>3 hrs ago I went to the harbour and counted ${i} boats.</p><div>2h ago by editor</div><div><a href="/n/${i}#comments" ${flex}>4${i}<span>&nbsp;comments</span></a> <a href="/n/${i}" ${flex}><span>8${i}<span>&nbsp;reactions</span></span></a></div>`;
  for (const [what, posts] of [['labelled', await labelled(feed(card))], ['whole layer', read(list(card)).posts]]) {
    assert.equal(posts.length, 8, what);
    posts.forEach((p, i) => {
      assert.doesNotMatch(p.text, /^(?:comments|reactions|2h ago by editor)$/m, `${what} ${p.text}`);
      assert.match(p.text, new RegExp(`3 hrs ago I went to the harbour and counted ${i} boats\\.`), what);
    });
  }
});

test('a project with a very short name is still the card’s link, not its owner; a count under the owner is not', () => {
  const a = (path, text) => ({ href: `https://code.test${path}`, text, heading: false });
  const card = [a('/a-rather-long-owner-name', 'a-rather-long-owner-name'), a('/a-rather-long-owner-name/ed', 'ed'), a('/a-rather-long-owner-name/ed/stars', '3')];
  assert.equal(pickLink(card, 'https://code.test'), 'https://code.test/a-rather-long-owner-name/ed');
  assert.equal(pickLink([card[0], card[2]], 'https://code.test'), 'https://code.test/a-rather-long-owner-name');
});

test('an ad’s slot line goes from an article; a sentence with the same words stays', { skip }, () => {
  const kept = 'The article continues below this ad for the fair, she said.';
  const got = leaves(readArticlePage(`<p>Article continues below this ad</p><p>${kept}</p>`).posts[0].blocks).map((b) => b.text);
  assert.ok(!got.includes('Article continues below this ad') && got.includes(kept), got.join(' | '));
});

// A feed that holds only its first posts yet, too few for the repeated-blocks finder to see a list, beside a box of links to
// other sites in no landmark: the box is the only list that finder has, and no row of it is one the labelled feed holds.
test('a labelled feed of a few posts is the reading, not the box of links beside it', { skip }, () => {
  const post = (i) => `<article aria-label="post ${i}"><a href="/u/writer${i}">writer${i}</a> <time datetime="2026-12-0${i + 1}T10:00:00Z">2 days ago</time><h3><a href="/n/${i}">Invented headline number ${i} about the harbour</a></h3>${para(i)}</article>`;
  const link = (name, i) => `<li><a href="https://company.test/legal/${i}">${name}</a></li>`;
  const box = `<div><ul>${['House Rules', 'Terms of Service', 'Data Statement', 'Your Choices', 'Help for Readers'].map(link).join('')}</ul></div>`;
  const o = read(doc('', `<main role="feed">${[0, 1, 2].map(post).join('')}</main>${box}`));
  assert.deepEqual(o.posts.map((p) => p.link), [0, 1, 2].map((i) => `https://news.test/n/${i}`));
  assert.equal(o.route, 3);
});

test('a list of bare headlines that link to other sites is still read', { skip }, () => {
  const o = read(doc('', `<main><ul>${Array.from({ length: 6 }, (_, i) => `<li><a href="https://paper${i}.test/story">Invented outside headline number ${i} about the harbour</a></li>`).join('')}</ul></main>`));
  assert.deepEqual(o.posts.map((p) => p.link), Array.from({ length: 6 }, (_, i) => `https://paper${i}.test/story`));
});
