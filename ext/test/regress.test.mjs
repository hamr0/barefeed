// M0 bar: on the saved Reddit / X / LinkedIn runs the new extractor keeps the same posts as M0 did.
// Compared with the run's items.json and with m0/extract.mjs on the same trees (page-side reading replayed from the run).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { toMarkdown } from '../lib/extract/index.mjs';
import { splitPictures, imageKey } from '../lib/extract/fields.mjs';
import { loadRun, skipRun } from './helpers.mjs';
import { runNew, runM0, diff } from './regress.mjs';
import { readPageFields } from './dom-check.mjs';

const COUNTERS = ['dropped_offcolumn', 'dropped_unlabelled', 'dropped_social', 'dropped_notfollowed'];

for (const site of ['reddit', 'x', 'linkedin']) {
  test(`regression ${site}: same posts, same order, same counters as the saved M0 run and as m0/extract.mjs`, { skip: skipRun(site) }, async () => {
    const run = loadRun(site);
    const { res, handedOut } = await runNew(run), old = await runM0(run);
    assert.deepEqual(diff(run.saved.items, res.kept), [], 'vs saved items.json');
    assert.deepEqual(diff(old.kept, res.kept), [], 'vs m0/extract.mjs');
    for (const k of COUNTERS) assert.equal(res[k].length, old[k].length, k);
    assert.equal(res.ads.length, old.ads.length, 'ads');
    assert.equal(res.ads.length, run.saved.dropped_ads, 'ads vs saved');
    assert.equal(res.feed.layer, old.feed.layer);
    assert.equal(res.feed.container, old.feed.container);
    // the posts handed out screen by screen are the final posts: nothing twice, nothing lost
    assert.deepEqual(handedOut.map((p) => p.ref), res.kept.map((p) => p.ref));
    assert.ok(toMarkdown(res.kept).length > 100);
  });
}

test('regression: the numbers the M0 result section names', { skip: skipRun('reddit') || skipRun('x') || skipRun('linkedin') }, async () => {
  const n = async (site) => (await runNew(loadRun(site))).res;
  const [r, x, l] = [await n('reddit'), await n('x'), await n('linkedin')];
  assert.equal(r.kept.length, 28);
  assert.equal(x.kept.length, 13); assert.equal(x.ads.length, 2); assert.equal(x.dropped_social.length, 3);
  assert.equal(l.kept.length, 8); assert.equal(l.dropped_social.length, 3); assert.equal(l.dropped_notfollowed.length, 3);
});

// Page-side reader against the saved Reddit page in headless Chromium (skipped without the binary or the fixture).
const chromium = (() => { try { return execFileSync('which', ['chromium-browser'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
test('page-side reader on the saved Reddit page: link, time, author, pictures and stills match M0 for all 28 posts', { skip: skipRun('reddit') || (!chromium && 'chromium-browser not found'), timeout: 120000 }, () => {
  const run = loadRun('reddit');
  const got = new Map(readPageFields('reddit', run.saved.items.map((i) => i.ref), chromium).map((g) => [g.ref, g]));
  const path = (u) => new URL(u).pathname;   // the page was opened from file://, so compare paths
  for (const it of run.saved.items) {
    const g = got.get(it.ref), pics = splitPictures(g.images, g.posters);
    assert.ok(g && !g.missing, it.ref);
    assert.equal(path(g.link), path(it.link), 'link ' + it.ref);
    assert.equal(g.time, it.time, 'time ' + it.ref);
    assert.equal(g.author, it.author, 'author ' + it.ref);
    // same pictures by identity (the size variant the page serves depends on layout, which differs from the live window)
    assert.deepEqual(pics.images.map(imageKey), it.images.map(imageKey), 'images ' + it.ref);
    assert.deepEqual(pics.stills.map(imageKey), it.videos.map((v) => imageKey(v.poster)), 'stills ' + it.ref);
  }
});
