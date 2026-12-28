// The paper page (paper/paper.js) and today's paper on the Dashboard (dashboard/paper.js), drawn in headless Chromium with a
// stubbed browser. Both are ES modules in the add-on; here they are bundled into one script each. All stories are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runExtPage, skipChromium } from './page.mjs';
import { bundle } from '../bundle.mjs';

const EXT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-paper-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const lit = (s) => JSON.stringify(s).replace(/</g, '\\u003c');

// the page with its module bundled; `change` edits the bundle
function asScript(entry, name, change = (c) => c) {
  const file = path.join(TMP, name);
  fs.writeFileSync(file, change(bundle(path.join(EXT, entry))));
  return `<script src="${pathToFileURL(file).href}"></script>`;
}

const SHEET = { w: 1280, h: 1400, margin: 30, cols: 6, gutter: 19, mast: 214, running: 56, foot: 40 };
const at = (col, y, h, o) => ({ col, x: 30 + col * 205, y, w: 186, h, ...o });
const stories = {
  s1: { id: 's1', kind: 'post', source: 'Social', by: 'A Writer', url: 'https://social.example/p/1', open: 'https://far.example/story', blocks: [{ t: 'p', text: 'Words about the quay <b>here</b>' }, { t: 'link', text: 'far.example', url: 'https://far.example/story' }], pic: { src: 'https://pictures.invalid/a.jpg', ratio: 0.6 } },
  a1: { id: 'a1', kind: 'article', source: 'News', by: 'A Reporter', url: 'https://news.example/a', open: 'https://news.example/a', title: 'The invented quay opens', blocks: [{ t: 'p', text: 'First words of the article and more' }] },
};
const paper = (vol, extra = {}) => ({ vol, date: new Date(Date.now() - (3 - vol) * 3600000).toISOString(), sheet: SHEET, posts: 1, articles: 1, note: [], stories,
  pages: [
    { pieces: [at(0, 214, 260, { kind: 'post', id: 's1', picH: 111 }), at(1, 214, 80, { kind: 'head', id: 'a1', style: 'roman', span: 2, w: 391, from: 0 }), at(1, 300, 36, { kind: 'text', id: 'a1', frags: [[0, 0, 3]], jump: 2 })] },
    { pieces: [at(0, 56, 80, { kind: 'head', id: 'a1', style: 'cont', span: 1, from: 1 }), at(0, 140, 36, { kind: 'text', id: 'a1', frags: [[0, 3, 7]], jump: 0 })] },
  ], ...extra });
const store = (papers) => ({ papers: { v: 1, vol: papers.length, made: {}, kept: papers.map((p) => ({ vol: p.vol, date: p.date, pages: p.pages.length, posts: p.posts, articles: p.articles })) },
  ...Object.fromEntries(papers.map((p) => [`paper:${p.vol}`, { v: 1, paper: p }])) });

const stub = (data, { granted = true } = {}) => `const data = ${lit(data)}, asked = [];
  w.browser = {
    storage: { local: { get: async (k) => (k in data ? { [k]: data[k] } : {}), set: async (o) => { Object.assign(data, o); sent.push(['set', o]); } }, onChanged: { addListener: (f) => { w.changed = f; } } },
    permissions: { request: async (o) => { asked.push(o.origins); return ${granted}; } },
    runtime: { sendMessage: async (m) => { sent.push(m); return true; } },
    tabs: { create: async (o) => { sent.push(['tab', o.url]); } },
  };`;
const page = (data, steps, { width = 1200, query = '', ...o } = {}) => runExtPage('paper/paper.html', `w.location.hash = ${lit(query)};
  w.open = () => {}; ${stub(data, o)}
  w.__goto = (u) => sent.push(u); w.document.addEventListener('click', (e) => { const a = e.target.closest('a[href]'); if (a && !e.defaultPrevented) { e.preventDefault(); sent.push(['link', a.getAttribute('href')]); } }, false);
  const real = w.HTMLAnchorElement.prototype.click; w.HTMLAnchorElement.prototype.click = function () { if (this.isConnected) real.call(this); else sent.push(['link', this.getAttribute('href')]); };`,
  `for (let i = 0; i < 40 && !d.querySelector('#stage > *'); i++) await tick();
   const press = (key) => d.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true }));
   const click = async (sel) => { d.querySelector(sel).click(); await tick(); };
   const where = () => d.getElementById('where').textContent;
   ${steps} out.sent = sent;`,
  { width, edit: (h) => h.replace('<link rel="stylesheet" href="paper.css">', () => `<style>${fs.readFileSync(path.join(EXT, 'paper/paper.css'), 'utf8')}</style>`).replace('<script type="module" src="paper.js"></script>', asScript('paper/paper.js', 'paper.js', (c) => c.replace('location.replace(', 'window.__goto('))) });

test('paper page: the masthead line, the latest paper, and turning by button and keyboard', { skip: skipChromium }, () => {
  const o = page(store([paper(1), paper(2)]), `
    out.line = text('.dateline > *'); out.first = where(); out.prev = d.getElementById('prev').disabled;
    await click('#next'); out.second = where(); out.running = text('.running .logo'); out.jumped = text('h2.again');
    press('ArrowRight'); out.stays = where(); press('ArrowLeft'); await tick(); out.back = where();`);
  assert.deepEqual([o.line[0], o.line[2], o.line[3], o.line[4], o.line[5]], ['Vol. 2', '2 pages', '1 post', '1 article', 'View last 7 days’ issues']);
  assert.deepEqual([o.first, o.prev, o.second, o.stays, o.back], ['Page 1 of 2', true, 'Page 2 of 2', 'Page 2 of 2', 'Page 1 of 2']);
  assert.deepEqual([o.running, o.jumped], [['Barefeed'], ['The invented quay opens']]);
});

test('paper page: the last 7 days’ issues are listed and one picked opens', { skip: skipChromium }, () => {
  const o = page(store([paper(1), paper(2)]), `
    await click('.issues'); out.shown = shown('issues'); out.list = text('#issues li button').map((t) => t.split('|')[0].trim()); out.current = text('#issues [aria-current]').length;
    d.querySelectorAll('#issues li button')[1].click(); for (let i = 0; i < 10; i++) await tick(); out.after = shown('issues'); out.vol = text('.dateline > *')[0];`);
  assert.deepEqual([o.shown, o.list, o.current, o.after, o.vol], [true, ['Vol. 2', 'Vol. 1'], 1, false, 'Vol. 1']);
});

test('paper page: the toggle turns it black and white and back', { skip: skipChromium }, () => {
  const o = page(store([paper(1)]), `const b = d.getElementById('ink'); b.click(); out.on = [d.body.classList.contains('bw'), b.textContent, b.getAttribute('aria-pressed')]; b.click(); out.off = [d.body.classList.contains('bw'), b.textContent];`);
  assert.deepEqual([o.on, o.off], [[true, 'Colour', 'true'], [false, 'Black and white']]);
});

test('paper page: a carried link and an article open in barefeed’s article view, a post opens its original', { skip: skipChromium }, () => {
  const o = page(store([paper(1)]), `
    await click('p.link a'); await click('.pc.head h2 a'); await click('.pc.text p'); await click('.pc.post p:not(.who):not(.link)'); out.href = d.querySelector('.pc.post .pill').getAttribute('href'); out.asked = asked.length; out.injected = d.querySelectorAll('#stage b').length;`);
  assert.deepEqual(o.sent, [{ type: 'bf-read-link', url: 'https://far.example/story' }, { type: 'bf-read-link', url: 'https://news.example/a' }, { type: 'bf-read-link', url: 'https://news.example/a' }, ['link', 'https://social.example/p/1']]);
  assert.deepEqual([o.href, o.asked, o.injected], ['https://social.example/p/1', 3, 0]);
});

test('paper page: with the permission refused it says so and opens the page plainly', { skip: skipChromium }, () => {
  const o = page(store([paper(1)]), `await click('p.link a'); out.say = d.getElementById('toast').textContent;`, { granted: false });
  assert.deepEqual(o.sent, [['tab', 'https://far.example/story']]);
  assert.match(o.say, /did not give the permission/);
});

test('paper page: a picture that does not load leaves an ornament of its size, no broken picture', { skip: skipChromium }, () => {
  const o = page(store([paper(1)]), `for (let i = 0; i < 40 && d.querySelector('img'); i++) await tick(); const x = d.querySelector('.ornament'); out.h = x && x.style.height;`);
  assert.deepEqual([o.imgs, o.h], [0, '111px']);
});

test('paper page: the last page names the pages that failed and says why it is short', { skip: skipChromium }, () => {
  const o = page(store([paper(1, { asked: 6, note: [{ name: 'A Forum', reason: 'The page showed no posts.' }] })]), `
    out.first = text('.foot .endnote').length; await click('#next'); out.note = text('.foot .endnote p'); out.short = text('.foot .short')[0];`);
  assert.deepEqual([o.first, o.note], [0, ['A Forum: The page showed no posts.']]);
  assert.match(o.short, /could not get more .* this paper has 2 of its 6 pages/);
});

test('paper page: 360 px wide, one column with everything, nothing sideways', { skip: skipChromium }, () => {
  const o = page(store([paper(1)]), `out.flow = d.querySelectorAll('.flow').length; out.jump = text('.jump'); out.title = text('#stage h2');`, { width: 360 });
  assert.equal(o.flow, 1);
  assert.deepEqual([o.jump, o.title], [['Continued on page 2'], ['The invented quay opens']]);
  assert.ok(o.wide <= 360, `scroll width ${o.wide}`);
});

test('paper page: with no paper it goes to the Dashboard', { skip: skipChromium }, () => {
  const o = page({}, `for (let i = 0; i < 5; i++) await tick();`);
  assert.deepEqual(o.sent, ['../dashboard/dashboard.html']);
});

// ---- the latest paper on the Dashboard ----
const panel = (data, steps = '', o = {}) => runExtPage('dashboard/dashboard.html', `${stub(data, o)} w.setInterval = () => 1; w.clearInterval = () => {};`,
  `for (let i = 0; i < 40 && !d.getElementById('pages').options.length; i++) await tick(); await tick();
   const line = () => d.getElementById('paperline').textContent, say = () => d.getElementById('papersay').textContent;
   ${steps} out.sent = sent;`,
  { width: o.width || 800, edit: (h) => h.replace('<script type="module" src="paper.js"></script>', asScript('dashboard/paper.js', 'panel.js')) });

test('Dashboard: no paper yet leads to Generate; the size is offered 1 to 50, starts at 6 and is remembered', { skip: skipChromium }, () => {
  const o = panel({}, `const s = d.getElementById('pages'); out.head = text('#paperhead')[0]; out.line = line(); out.open = shown('paperopen'); out.button = text('#generate')[0]; out.size = [s.options.length, s.value];
    s.value = '12'; s.dispatchEvent(new w.Event('change')); await tick();`);
  assert.deepEqual([o.head, o.line, o.open, o.button, o.size], ['Latest paper', 'No paper yet.', false, 'Generate', [50, '6']]);
  assert.deepEqual(o.sent.filter((m) => m[0] === 'set'), [['set', { 'paper-pages': 12 }]]);
});

test('Dashboard: the latest paper with Open, and Generate asks for the permission and starts a run', { skip: skipChromium }, () => {
  const o = panel({ ...store([paper(1), paper(2)]), 'paper-pages': 3 }, `out.line = line(); out.head = text('#paperhead')[0]; out.href = d.getElementById('paperopen').getAttribute('href'); out.button = text('#generate')[0];
    d.getElementById('generate').click(); await tick(); out.asked = asked.length;`);
  assert.match(o.line, /^Vol\. 2  \|  \d+ \w+  \|  2 pages$/);
  assert.deepEqual([o.head, o.href, o.button, o.asked], ['Latest paper', '../paper/paper.html', 'Generate a new one', 1]);
  assert.deepEqual(o.sent.filter((m) => m.type === 'bf-paper-start'), [{ type: 'bf-paper-start', pages: 3 }]);
});

test('Dashboard: a refused permission is said plainly and nothing starts', { skip: skipChromium }, () => {
  const o = panel({}, `d.getElementById('generate').click(); await tick(); out.say = say();`, { granted: false });
  assert.match(o.say, /did not give the permission/);
  assert.ok(!o.sent.some((m) => m.type === 'bf-paper-start'));
});

test('Dashboard: while a paper is made, its Vol., bar, percent, what it is doing and Stop; after it, how it ended', { skip: skipChromium }, () => {
  const running = { v: 1, state: 'running', vol: 13, percent: 62, doing: 'Reading articles from <b>news.example' };
  const o = panel({ making: running }, `out.idle = shown('paperidle'); out.line = text('#makingline')[0]; out.bar = [d.getElementById('bar').getAttribute('aria-valuenow'), d.querySelector('#bar span').style.width, text('#percent')[0]]; out.doing = text('#doing')[0];
    d.getElementById('stop').click(); await tick(); data.making = { v: 1, state: 'stopped', vol: 13 }; w.changed(); await tick(); await tick(); out.after = [shown('making'), say()];
    data.making = { v: 1, state: 'interrupted' }; w.changed(); await tick(); await tick(); out.cut = say(); out.injected = d.querySelectorAll('#paper b').length;`, { width: 320 });
  assert.deepEqual([o.idle, o.line, o.bar, o.doing, o.injected], [false, 'Printing Vol. 13', ['62', '62%', '62%'], 'Reading articles from <b>news.example', 0]);
  assert.deepEqual(o.after, [false, 'Stopped. Nothing was stored.']);
  assert.match(o.cut, /did not finish/);
  assert.ok(o.sent.some((m) => m.type === 'bf-paper-stop') && o.sent.some((m) => m.type === 'bf-paper-wake'));
  assert.ok(o.wide <= 320, `scroll width ${o.wide}`);
});
