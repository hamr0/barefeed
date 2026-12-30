// Test helpers: saved runs (private, gitignored: ext/test/fixtures/<site>/), page-side replay, small synthetic trees.
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const haveRun = (site) => fs.existsSync(path.join(FIX, site, 'tree-screen0.txt')) && fs.existsSync(path.join(FIX, site, 'items.json'));
export const skipRun = (site) => (haveRun(site) ? false : `fixture missing: ext/test/fixtures/${site}/ (private run copied from ~/Downloads/barefeed-m0, gitignored)`);

export function loadRun(site) {
  const dir = path.join(FIX, site);
  const trees = fs.readdirSync(dir).filter((f) => /^tree-screen\d+\.txt$/.test(f))
    .sort((a, b) => parseInt(a.slice(11)) - parseInt(b.slice(11))).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  return { site, trees, saved: JSON.parse(fs.readFileSync(path.join(dir, 'items.json'), 'utf8')) };
}

// No DOM offline: replay what the page-side reader found in the saved run (kept items only). Blocks it never
// reported (dropped ones, or posts M0 found nothing for) get an empty reading.
export function replayFields(saved) {
  const byRef = new Map(saved.items.map((i) => [i.ref, i]));
  return async (reqs) => reqs.map((r) => {
    const i = byRef.get(r.ref);
    if (!i) return { ref: r.ref, images: [], posters: [], author: null };
    return {
      ref: r.ref, images: i.images, posters: (i.videos || []).map((v) => v.poster), time: i.time,
      link: i.link_kind === 'post' ? i.link : null, authorHref: i.link_kind === 'author' ? i.link : null,
      author: i.author, x: i.x, y: i.y, w: i.w, h: i.h, dbg: i.dbg,
    };
  });
}
export const emptyFields = async (reqs) => reqs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null }));
export const fieldsWith = (extra = () => ({})) => async (reqs) => reqs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null, ...extra(r) }));

// synthetic tree: n substantial list items (>= 40 chars of text + a link) starting at ref `base`
export const listItems = (base, n, tag) => Array.from({ length: n }, (_, k) => {
  const r = base + k * 10;
  return [`      - listitem [ref=${r}]`, `        - StaticText "${tag} number ${k}: long enough text to count as a substantial block" [ref=${r + 1}]`, `        - link "${tag} author ${k}" [ref=${r + 2}]`];
}).flat();
export const block = (r, head, txt, extra = []) => [`  - listitem [ref=${r}]`, ...(head ? [`    - heading "${head}" [level=2] [ref=${r + 1}]`] : []), `    - StaticText "${txt}" [ref=${r + 2}]`, `    - link "Author ${r}" [ref=${r + 3}]`, ...extra];

// Live page -> tree text. axJson = the JSON string vendor/ax-inpage.js returns in the page.
// prune/aria are barebrowse's own modules (ext/vendor/, built by ext/build.mjs); loaded on demand so the tests
// that need no build stay runnable without it. The extension itself does this in layer/run.mjs.
export async function treeTextFromPage(axJson) {
  const { prune } = await import('../vendor/prune.js');
  const { formatTree } = await import('../vendor/aria.js');
  const { tree } = typeof axJson === 'string' ? JSON.parse(axJson) : axJson;
  const pruned = prune(tree, { mode: 'read' });
  return pruned ? formatTree(pruned) : '';
}

// -> timed(name, run): a test on a made-up clock that starts at `now` and moves 1 ms only when all work due has run. So a busy
// machine cannot use up a wait of a few ms before the next step, and every time in the test is the same on any machine. A test
// still not done `limit` ms on that clock fails.
export const onClock = (now = 0, limit = 60000) => (name, run) => test(name, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now });
  let done = false;
  const result = run().finally(() => { done = true; });
  result.catch(() => {});
  while (!done) {
    await new Promise(setImmediate);
    if (Date.now() >= now + limit) throw new Error('the test did not end on its clock');
    t.mock.timers.tick(1);
  }
  await result;
});
