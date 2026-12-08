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
import { FIX } from './helpers.mjs';
import { runInPage, skipChromium } from './page.mjs';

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
  assert.deepEqual(m.background.scripts, ['bg.js']);
  assert.ok(m.action && m.permissions.includes('activeTab') && m.permissions.includes('scripting'));
  assert.equal(m.host_permissions, undefined);
  assert.ok(m.commands._execute_action.suggested_key.default);
  assert.ok(fs.existsSync(path.join(EXT, 'bg.js')));
  assert.match(fs.readFileSync(path.join(EXT, 'bg.js'), 'utf8'), /dist\/barefeed\.js/);
});

test('bundle: one classic script that parses and does not load modules', { skip: skipBuild }, () => {
  new Function(built);   // parse only
  assert.doesNotMatch(built, /^(import|export)\s/m);
});

// ---- in the browser ----
const lit = (s) => JSON.stringify(s).replace(/</g, '\\u003c').split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
// one browser run: inject the bundle, run the reader, look at the layer, Esc, compare the page
const scenario = (steps) => `(async () => {
  globalThis.__bfNoAuto = true; (0, eval)(${lit(built)});
  const body0 = document.body.outerHTML;
  const layerOf = () => { const h = document.getElementById('barefeed-layer'); return h && h.shadowRoot; };
  const out = {};
  await globalThis.__barefeed.run({ settleMs: 20 });
  ${steps}
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  out.closed = !document.getElementById('barefeed-layer');
  out.pageSame = document.body.outerHTML === body0;
  return out;
})()`;
const describe = `const r = layerOf(); out.cards = r.querySelectorAll('article').length; out.strip = r.querySelector('.strip').textContent; out.heads = [...r.querySelectorAll('.head')].slice(0, 3).map((e) => e.textContent);
  out.hasMore = !r.querySelector('.more').hidden; out.badLinks = [...r.querySelectorAll('a[href],img[src]')].filter((e) => !/^https?:/.test(e.getAttribute('href') || e.getAttribute('src'))).length;`;
// pages saved by the M0 run still carry its tree marks; a live page does not, and the page-unchanged check needs it clean
const clean = (f) => fs.readFileSync(f, 'utf8').replace(/ data-bb-ref="\d+"/g, '');
const need = (p) => (fs.existsSync(p) ? false : `fixture missing: ${path.relative(EXT, p)} (private, gitignored)`);
const survey = (name) => { const d = path.join(FIX, 'survey', 'dev'); const f = fs.existsSync(d) && fs.readdirSync(d).find((x) => x.startsWith(name)); return f ? path.join(d, f) : path.join(d, name); };
const STRIP_PARTS = [/route \d \w+/, /why /, /found \d+/, /kept \d+/, /author \d+/, /picture \d+/, /dropped /, /injection \d+ ms/, /finding the feed \d+ ms/, /reading posts \d+ ms/, /drawing \d+ ms/];

for (const [name, file, base, route] of [['reddit', path.join(FIX, 'reddit', 'page.html'), 'https://www.reddit.com/', 3], ['ycombinator', path.join(FIX, 'ycombinator', 'page.html'), 'https://news.ycombinator.com/', 4]]) {
  test(`layer on saved ${name}: cards and stats strip in a shadow root, Esc restores the page`, { skip: skipChromium || skipBuild || need(file) }, () => {
    const o = runInPage(clean(file), scenario(`${describe}
  out.more = await globalThis.__barefeedLayer.loadMore({ settle: 20 }); out.cardsAfter = layerOf().querySelectorAll('article').length; out.noteAfter = layerOf().querySelector('.note').textContent;`), { base });
    assert.ok(o.cards >= 5, `cards ${o.cards}`);
    for (const re of STRIP_PARTS) assert.match(o.strip, re);
    assert.match(o.strip, new RegExp(`route ${route} `));
    assert.equal(o.badLinks, 0);
    assert.ok(o.hasMore);
    assert.match(o.noteAfter, /Load more/);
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
  globalThis.fetch = async () => ({ ok: true, text: async () => ${lit(xml)} });
  btn.click(); await new Promise((r) => setTimeout(r, 200));
  out.feedStrip = layerOf().querySelector('.strip').textContent; out.feedCards = layerOf().querySelectorAll('article').length; out.feedMore = !layerOf().querySelector('.more').hidden;`), { base: 'https://lemmy.world/' });
  assert.ok(o.feedBtn, 'button shown');
  assert.match(o.failNote, /could not fetch the feed/);
  assert.equal(o.cardsAfterFail, o.cards, 'a failed fetch leaves the page reading in place');
  assert.match(o.feedStrip, /route 1 rss/);
  assert.ok(o.feedCards > 0);
  assert.equal(o.feedMore, false, 'no Load more on a feed');
  assert.equal(o.closed && o.pageSame, true);
});

test('layer on a page with no posts: honest "cannot read" panel with the stats, not an empty layer', { skip: skipChromium || skipBuild }, () => {
  const o = runInPage('<!doctype html><body><h1>About</h1><p>Just one paragraph of text, nothing like a feed.</p></body>', scenario(`const r = layerOf(); out.cards = r.querySelectorAll('article').length; out.panel = (r.querySelector('.empty') || {}).textContent; out.strip = r.querySelector('.strip').textContent;`));
  assert.equal(o.cards, 0);
  assert.match(o.panel, /Can't read this page cleanly/);
  assert.match(o.strip, /found 0/);
  assert.equal(o.closed && o.pageSame, true);
});
