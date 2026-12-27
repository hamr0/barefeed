// The layout (lib/paper/layout.mjs) in headless Chromium with invented stories: nothing lost or doubled, articles whole over
// their pages, nothing overlapping or taller than its place, little blank, at 1, 6 and 50 pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInPage, skipChromium } from './page.mjs';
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
  // as the runner does: stories until a page's worth waits, one page, and again
  async function setPaper(maxPages, next) {
    const L = await paper.createLayout({ maxPages }), added = [];
    let dry = false;
    for (;;) {
      while (L.pages.length < maxPages) {
        while (!dry && !L.enough()) { const s = next(); if (!s) dry = true; else { added.push(s); L.add(s); } }
        if (!L.page({ final: dry })) break;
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
    L.page({});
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
