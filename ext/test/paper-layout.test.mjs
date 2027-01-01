// The layout (lib/paper/layout.mjs) in headless Chromium with invented stories: nothing lost or doubled, articles whole over
// their pages, nothing overlapping or taller than its place, little blank, at 1, 6 and 50 pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInPage, runInLivePage, skipChromium } from './page.mjs';
import { bundle } from '../bundle.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CSS = fs.readFileSync(path.join(HERE, '..', 'paper', 'paper.css'), 'utf8').replace('../font/Chomsky.otf', new URL('../font/Chomsky.otf', import.meta.url).href);

// in the page: invented stories, the paper set from them, and everything that must hold of it
const HELPERS = `
  const W = 'the harbour council will open a new quay near the old market next spring and several boats expect to use it before winter comes again'.split(' ');
  let seed = 11; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const words = (chars) => { const out = []; for (let n = 0; n < chars;) { const w = W[rnd(W.length)]; out.push(w); n += w.length + 1; } return out.join(' '); };
  const post = (i) => ({ id: 's' + i, kind: 'post', source: 'Feed ' + (i % 3), by: 'A Writer', url: 'https://a.example/' + i, ...(i % 3 === 0 ? { title: words(40 + rnd(50)) } : {}),
    ...(i % 4 === 0 ? { pic: { src: 'https://i.example/' + i + '.jpg', ratio: 0.6 } } : {}), blocks: [{ t: 'p', text: words(40 + rnd(500)) }] });
  const article = (i, chars) => ({ id: 'a' + i, kind: 'article', source: 'News', by: 'A Reporter', url: 'https://n.example/' + i, open: 'https://n.example/' + i, title: words(60), pic: { src: 'https://i.example/a.jpg', ratio: 0.6 },
    blocks: Array.from({ length: Math.ceil(chars / 400) }, (_, k) => ({ t: k % 7 === 6 ? 'h' : 'p', text: words(k % 7 === 6 ? 30 : 400) })) });
  // as the runner does: a trial of the page, and stories as long as the layout asks for them
  async function setPaper(maxPages, next) {
    const L = await paper.createLayout({ maxPages }), added = [];
    let dry = false;
    for (;;) {
      while (L.pages.length < maxPages) {
        if (L.page({ final: dry })) continue;
        if (dry) break;
        for (let k = 0; k < 6 && !dry; k++) { const s = next(); if (!s) dry = true; else { added.push(s); L.add(s); } }
      }
      if (L.finish()) break;
    }
    return { L, added, result: L.result() };
  }
  function check({ result }) {
    const bad = [], seen = new Map(), { SHEET, pieceEl, wordsOf } = paper;
    const host = document.body.appendChild(document.createElement('div'));
    host.className = 'sheet sheetlike';
    result.pages.forEach((page, n) => {
      const boxes = [];
      for (const piece of page.pieces) {
        const story = piece.id ? result.stories[piece.id] : null;
        const e = host.appendChild(pieceEl(story, piece, { pictures: false }));
        const real = e.getBoundingClientRect().height;
        if (piece.kind !== 'rule' && real > piece.h + 1.5) bad.push('page ' + (n + 1) + ' ' + piece.kind + ' ' + piece.id + ' draws ' + Math.round(real) + ' in ' + piece.h);
        e.remove();
        const x1 = piece.x + piece.w, y1 = piece.y + piece.h;
        if (piece.x < SHEET.margin - 1 || x1 > SHEET.w - SHEET.margin + 1 || y1 > SHEET.h - SHEET.foot + 1 || piece.y < (n ? SHEET.running : SHEET.mast) - 1) bad.push('page ' + (n + 1) + ' outside: ' + piece.kind);
        for (const b of boxes) if (piece.x < b.x1 - 1 && b.x < x1 - 1 && piece.y < b.y1 - 1 && b.y < y1 - 1) bad.push('page ' + (n + 1) + ' overlap: ' + piece.kind + ' ' + b.kind);
        boxes.push({ x: piece.x, y: piece.y, x1, y1, kind: piece.kind });
        if (!story) continue;
        const at = seen.get(piece.id) || { posts: 0, frags: [], pages: [] };
        if (piece.kind === 'post') at.posts++;
        if (piece.kind === 'text') at.frags.push(...piece.frags);
        if (at.pages.at(-1) !== n + 1) at.pages.push(n + 1);
        seen.set(piece.id, at);
      }
    });
    host.remove();
    for (const [id, story] of Object.entries(result.stories)) {
      const at = seen.get(id);
      if (!at) { bad.push(id + ' stored but on no page'); continue; }
      if (story.kind === 'post') { if (at.posts !== 1) bad.push(id + ' printed ' + at.posts + ' times'); continue; }
      let b = 0, w = 0;   // the fragments follow on from one another to the very end
      for (const [fb, from, to] of at.frags) {
        if (fb !== b || from !== w) { bad.push(id + ' text jumps at block ' + fb + ' word ' + from); break; }
        if (to >= wordsOf(story.blocks[fb]).length) { b = fb + 1; w = 0; } else w = to;
      }
      if (b !== story.blocks.length) bad.push(id + ' is cut at block ' + b + ' of ' + story.blocks.length);
    }
    return { bad: bad.slice(0, 8), pages: result.pages.length, posts: result.posts, articles: result.articles, blank: result.pages.map((p) => Math.round(p.blank * 1000) / 10),
      spread: Object.fromEntries([...seen].filter(([id]) => id[0] === 'a').map(([id, at]) => [id, at.pages])),
      alone: result.pages.map((p) => p.pieces.filter((x) => x.kind === 'post').length) };
  }`;

let code;
const run = (body) => {
  code ||= bundle(path.join(HERE, 'paper-layout-page.mjs'));
  return runInPage(`<!doctype html><html lang="en"><head><style>${CSS}</style></head><body><script>${code}</script></body></html>`,
    `(async () => { ${HELPERS} ${body} })()`, { stripScripts: false });
};
const sound = (o, pages) => {
  assert.deepEqual(o.bad, []);
  assert.equal(o.pages, pages);
  for (const [i, b] of o.blank.slice(0, -1).entries()) assert.ok(b <= 10, `page ${i + 1} is ${b}% blank`);
};

test('six pages of posts and articles: nothing lost, doubled, overlapping or cut; at most 10% blank', { skip: skipChromium }, () => {
  const o = run(`let i = 0; return check(await setPaper(6, () => { i++; return i % 9 === 1 ? article(i, 3000) : post(i); }));`);
  sound(o, 6);
  assert.ok(o.posts > 60 && o.articles >= 4, JSON.stringify([o.posts, o.articles]));
});

test('one page, and fifty pages', { skip: skipChromium }, () => {
  sound(run(`let i = 0; return check(await setPaper(1, () => { i++; return i % 9 === 1 ? article(i, 2500) : post(i); }));`), 1);
  const o = run(`let i = 0; return check(await setPaper(50, () => { i++; return i % 9 === 1 ? article(i, 3000) : post(i); }));`);
  sound(o, 50);
  assert.ok(o.posts > 500, String(o.posts));
});

test('a 40,000 character article runs whole over several pages, with posts on each of them', { skip: skipChromium }, () => {
  const o = run(`let i = 0; return check(await setPaper(8, () => { i++; return i === 1 ? article(i, 40000) : post(i); }));`);
  sound(o, 8);
  const pages = o.spread.a1;
  assert.ok(pages.length >= 4, `on pages ${pages}`);
  assert.deepEqual(pages, pages.map((_, i) => pages[0] + i), 'no page skipped');
  for (const n of pages) assert.ok(o.alone[n - 1] >= 3, `page ${n} has ${o.alone[n - 1]} posts`);
});

test('an article longer than the paper is told apart from one that only comes too late', { skip: skipChromium }, () => {
  const o = run(`const L = await paper.createLayout({ maxPages: 2 });
    const before = L.fits(article(1, 3000)), never = L.fits(article(2, 60000));
    for (let i = 3; i < 90; i++) L.add(post(i));
    L.page({ final: true });
    return { before, never, late: L.fits(article(90, 11000)), room: L.room() };`);
  assert.deepEqual([o.before, o.never, o.late], ['yes', 'never', 'later']);
});

test('an article the paper’s end would cut off is taken out whole, and its pages set again', { skip: skipChromium }, () => {
  const o = run(`let i = 0; const r = await setPaper(2, () => { i++; return i === 1 ? article(i, 40000) : post(i); }); return { ...check(r), has: !!r.result.stories.a1 };`);
  sound(o, 2);
  assert.equal(o.has, false);
});

test('when the stories run out the paper is shorter and its last page ends level', { skip: skipChromium }, () => {
  const o = run(`let i = 0; const r = await setPaper(6, () => (++i > 14 ? null : post(i)));
    const ends = {}; for (const p of r.result.pages.at(-1).pieces) ends[p.col] = Math.max(ends[p.col] || 0, p.y + p.h);
    return { ...check(r), ends: Object.values(ends) };`);
  assert.deepEqual(o.bad, []);
  assert.deepEqual([o.pages, o.posts], [1, 14]);
  assert.ok(Math.max(...o.ends) < 900, `ends ${o.ends}`);
});

test('a post of many short lines, taller than any column, is printed cut to fit, its link kept', { skip: skipChromium }, () => {
  const o = run(`const lines = Array.from({ length: 150 }, (_, i) => ({ t: 'li', text: 'item ' + i })), link = { t: 'link', text: 'far.example', url: 'https://far.example/s' };
    const tall = { id: 's1', kind: 'post', source: 'Feed', by: 'A Writer', url: 'https://a.example/1', blocks: [...lines, link] };
    const r = await setPaper(2, ((q) => () => q.shift())([tall]));
    const got = r.result.stories.s1?.blocks || [];
    return { ...check(r), n: got.length, last: got.at(-2)?.text, kind: got.at(-1)?.t, h: r.result.pages[0]?.pieces.find((p) => p.id === 's1')?.h, whole: tall.blocks.length };`);
  assert.deepEqual([o.bad, o.pages, o.posts, o.whole], [[], 1, 1, 151]);
  assert.ok(o.n > 30 && o.n < 151, String(o.n));
  assert.match(o.last, /^item \d+ …$/);
  assert.equal(o.kind, 'link');
  assert.ok(o.h > 1000 && o.h <= 1400 - 40 - 214, String(o.h));
});

test('a post that only the later, taller columns can take is printed whole; alone, it is cut and still printed', { skip: skipChromium }, () => {
  const o = run(`const tall = (lines) => ({ id: 't1', kind: 'post', source: 'Feed', by: 'A Writer', url: 'https://a.example/t', blocks: Array.from({ length: lines }, (_, i) => ({ t: 'li', text: 'item ' + i })) });
    const L0 = await paper.createLayout({ maxPages: 2 });
    let lines = 30, h = 0;   // the fewest lines that stand taller than the first page's column
    for (; h <= 1400 - 40 - 214; lines++) { const e = document.body.appendChild(paper.pieceEl(tall(lines), { kind: 'post', w: paper.COLW })); e.parentElement.classList.add('sheetlike'); h = e.getBoundingClientRect().height; e.remove(); }
    lines--; L0.close();
    const set = async (pages, list) => { const r = await setPaper(pages, ((q) => () => q.shift())([...list])); return { ...check(r), where: r.result.pages.findIndex((p) => p.pieces.some((x) => x.id === 't1')), blocks: r.result.stories.t1?.blocks.length }; };
    let i = 0; const many = Array.from({ length: 150 }, () => post(++i));
    return { lines, h: Math.ceil(h), two: await set(2, [tall(lines), ...many]), alone: await set(3, [tall(lines)]), one: await set(1, [tall(lines)]) };`);
  assert.ok(o.h > 1400 - 40 - 214 && o.h <= 1400 - 40 - 56, String(o.h));
  assert.deepEqual([o.two.bad, o.two.where, o.two.blocks], [[], 1, o.lines], 'on page two, whole');
  for (const x of [o.alone, o.one]) {
    assert.deepEqual([x.bad, x.pages, x.where], [[], 1, 0]);
    assert.ok(x.blocks < o.lines, String(x.blocks));
  }
});

// ---- the runner and the layout together: how full the pages are, and what it costs to fill them ----
// in the page: the real runner over invented followed pages. sources = { name: [tall|short, how many posts] }; papers: made in turn
const RUNNER = `
  async function make(sources, pages, papers = 1) {
    const posts = (name, [kind, n]) => Array.from({ length: n }, (_, i) => ({ author: 'A Writer', text: name + ' ' + i + ' ' + words(kind === 'tall' ? 620 + rnd(70) : 60 + rnd(160)),
      images: kind === 'tall' ? ['https://i.example/' + name + i + '.jpg'] : [], videos: [], link: 'https://' + name + '.example/s/' + i, link_kind: 'post', headlines: 0, blocks: null }));
    const made = Object.fromEntries(Object.entries(sources).map(([name, s]) => [name, posts(name, s)]));
    const data = { follows: { v: 1, pages: Object.keys(sources).map((s) => ({ url: 'https://' + s + '.example/', name: s, way: 'tab' })) } };
    const browser = { storage: { local: { get: async (k) => (k in data ? { [k]: structuredClone(data[k]) } : {}), set: async (o) => { Object.assign(data, structuredClone(o)); }, remove: async (k) => { for (const x of [].concat(k)) delete data[x]; } } },
      permissions: { contains: async () => true }, windows: { get: async (id) => ({ id }), getAll: async () => [] }, runtime: { getURL: () => '', getPlatformInfo: async () => {} } };
    let loads = 0, added = 0;
    const checker = { async visit(url, way, { want }) { loads++; return { reason: '', got: { list: made[new URL(url).hostname.split('.')[0]].slice(0, want) } }; } };
    const createLayout = async (o) => { const L = await paper.createLayout({ maxPages: o.maxPages }); const add = L.add; L.add = (s) => { added++; add(s); }; return L; };
    const runner = paper.createRunner({ browser, checker, papers: paper.createPapers(browser.storage.local), createLayout, look: async () => ({ ratio: 1.4 }) });
    const made_ = [];
    for (let vol = 1; vol <= papers; vol++) {
      await runner.start({ pages, windowId: 1 });
      await runner.idle();
      const p = data['paper:' + vol].paper;
      const onPages = new Set(p.pages.flatMap((x) => x.pieces.map((c) => c.id)).filter(Boolean));
      made_.push({ vol: p.vol, pages: p.pages.length, asked: p.asked, held: p.held, blank: p.pages.map((x) => Math.round(x.blank * 1000) / 10), printed: p.posts,
        onPages: onPages.size, stored: Object.keys(p.stories).length, links: Object.values(p.stories).map((x) => x.url), listed: data.papers.kept.find((e) => e.vol === vol).pages });
    }
    return { ...made_[0], added, loads, state: data.making.state, all: made_ };
  }`;
const together = (body) => {
  code ||= bundle(path.join(HERE, 'paper-layout-page.mjs'));
  return runInLivePage(`<!doctype html><html lang="en"><head><link data-paper><style>${CSS}</style></head><body><script>${code}</script></body></html>`,
    `(async () => { ${HELPERS} ${RUNNER} ${body} })()`);
};
const full = (o) => { assert.equal(o.state, 'done'); for (const [i, b] of o.blank.slice(0, -1).entries()) assert.ok(b <= 10, `page ${i + 1} of ${o.blank} is over 10% blank`); };

test('tall posts waiting and small ones still to be had: the pages are full', { skip: skipChromium }, async () => {
  const o = await together(`return make({ a: ['tall', 60], b: ['tall', 60], c: ['short', 200] }, 4);`);
  full(o);
  assert.equal(o.pages, 4);
});

test('when the followed pages have no more, the paper ends: one post over is left for the next', { skip: skipChromium }, async () => {
  const o = await together(`return make({ a: ['tall', 7] }, 6);`);
  assert.deepEqual([o.state, o.pages, o.printed, o.added], ['done', 1, 6, 7]);
});

test('when more does not help, it stops asking: little is loaded that is not printed', { skip: skipChromium }, async () => {
  const o = await together(`return make({ a: ['tall', 200], b: ['tall', 200] }, 3);`);
  assert.equal(o.pages, 3);
  assert.ok(o.added - o.printed <= 3 * 12, `${o.added} taken for ${o.printed} printed`);   // at most 12 a page
  assert.ok(o.loads <= 6, `${o.loads} loads`);
});

test('a trial that is not kept leaves no trace', { skip: skipChromium }, () => {
  const o = run(`
    const stories = [article(1, 9000), ...Array.from({ length: 80 }, (_, i) => post(i + 2))];
    const set = async (trials) => {
      const L = await paper.createLayout({ maxPages: 4 });
      let kept = 0;
      for (const [i, s] of stories.entries()) { L.add(s); if (trials && i < 8 && L.page()) kept++; }
      while (L.page({ final: true }));
      L.finish();
      return { kept, result: JSON.stringify(L.result()) };
    };
    const a = await set(false), b = await set(true);
    return { kept: b.kept, same: a.result === b.result };`);
  assert.deepEqual(o, { kept: 0, same: true });
});

test('the last pages that what there is cannot fill are left off, and the next paper has their stories', { skip: skipChromium }, async () => {
  const o = await together(`return make({ a: ['short', 130] }, 6, 2);`);
  const [one, two] = o.all;
  assert.equal(o.state, 'done');
  for (const b of one.blank) assert.ok(b <= 10, `blank ${one.blank}`);
  assert.deepEqual([one.vol, one.asked, one.listed, one.onPages, one.stored], [1, 6, one.pages, one.printed, one.printed]);
  assert.ok(one.pages >= 2 && one.printed < 130, JSON.stringify([one.pages, one.printed]));
  assert.deepEqual([two.vol, two.printed, two.links.filter((l) => one.links.includes(l))], [2, 130 - one.printed, []]);
  assert.deepEqual([one.held, two.held], [130 - one.printed, 0]);   // what the paper says it left out
});

test('an article that runs on into a thin last page is not cut off', { skip: skipChromium }, () => {
  const o = run(`let i = 0; const r = await setPaper(8, () => (++i > 8 ? null : i === 1 ? article(i, 16000) : post(i)));
    return { ...check(r), has: !!r.result.stories.a1 };`);
  assert.deepEqual(o.bad, []);
  assert.equal(o.has, true);
  assert.ok(o.pages > 1 && o.spread.a1.length === o.pages, JSON.stringify([o.spread, o.blank]));   // it reaches the last page
});
