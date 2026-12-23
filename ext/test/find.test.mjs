import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseTree, walk } from '../lib/extract/tree.mjs';
import { findBlocks, columnCheck } from '../lib/extract/find.mjs';
import { createFeedSession } from '../lib/extract/index.mjs';
import { FIX, emptyFields, fieldsWith, listItems } from './helpers.mjs';

const treeAt = (dir, n) => fs.readFileSync(path.join(FIX, dir, `tree-screen${n}.txt`), 'utf8');
const haveEarly = (d) => fs.existsSync(path.join(FIX, 'early', d, 'tree-screen0.txt'));
const skipEarly = (d) => (haveEarly(d) ? false : `fixtures missing: ext/test/fixtures/early/${d} (private, gitignored)`);

const page = (mainN, sideN, sideRole = 'complementary') => ['- main [ref=1]', '  - list [ref=2]', ...listItems(100, mainN, 'Main'), `- ${sideRole} [ref=3]`, '  - list [ref=4]', ...listItems(500, sideN, 'Side')].join('\n');

test('layers: real Reddit trees use the article labels, one block per outermost article in main', { skip: skipEarly('reddit') }, () => {
  for (let s = 0; s < 4; s++) {
    const root = parseTree(treeAt('early/reddit', s));
    let main = null; walk(root, (n) => { if (!main && n.role === 'main') main = n; });
    let want = 0;
    const rec = (n) => { if (n.role === 'complementary') return; if (n.role === 'article') { want++; return; } n.children.forEach(rec); };
    rec(main);
    const f = findBlocks(root);
    assert.equal(f.layer, 'labels');
    assert.equal(f.kids.length, want, `screen ${s}`);
    assert.ok(want >= 20);
  }
});

test('layers: real LinkedIn trees are not labelled; growth picks container 180 (3 -> 5 kids)', { skip: skipEarly('linkedin') }, async () => {
  const s = createFeedSession({ site: 'linkedin', fetchFields: emptyFields });
  for (let n = 0; n < 4; n++) {
    const f = findBlocks(parseTree(treeAt('early/linkedin', n)));
    assert.notEqual(f.layer, 'labels');
    assert.ok(f.candidates.length <= 3);
    await s.read(treeAt('early/linkedin', n), n);
  }
  const { feed, kept } = s.result();
  assert.equal(feed.layer, 'growth');
  assert.equal(feed.container, '180');
  assert.equal(feed.grew['180'], 2);
  assert.ok(kept.every((p) => p.container === '180'));
});

test('growth: a sidebar list that never changes is dropped even though it was read', async () => {
  // sidebar is NOT a landmark here (as on LinkedIn), so only growth can tell them apart
  const t = (n) => ['- main [ref=1]', '  - list [ref=2]', ...listItems(100, n, 'Main'), '  - list [ref=4]', ...listItems(500, 3, 'Side')].join('\n');
  const s = createFeedSession({ site: 'x', fetchFields: fieldsWith() });
  await s.read(t(3), 0);
  await s.read(t(5), 1);
  const { kept, feed } = s.result();
  assert.equal(feed.layer, 'growth');
  assert.equal(feed.container, '2');
  assert.deepEqual(feed.grew, { 2: 2, 4: 0 });
  assert.equal(kept.length, 5);
  assert.ok(!kept.some((p) => /Side number/.test(p.text)));
});

test('repeat: a candidate inside a landmark is never chosen, even when it scores higher', () => {
  for (const role of ['complementary', 'navigation', 'banner', 'contentinfo', 'search']) {
    const f = findBlocks(parseTree(page(3, 6, role)));
    assert.equal(f.layer, 'repeat');
    assert.equal(f.container, '2', role);
    assert.ok(f.candidates.every((c) => c.ref !== '4'));
  }
});

test('labels: feed role wins; nested article is not a block; articles inside complementary do not count', () => {
  const art = (r, nested) => [`  - article [ref=${r}]`, `    - StaticText "post ${r}" [ref=${r + 1}]`, ...(nested ? [`    - article [ref=${r + 5}]`, `      - StaticText "quoted" [ref=${r + 6}]`] : [])];
  const t = ['- main [ref=1]', ...art(10, true), ...art(20), ...art(30), '- complementary [ref=90]', ...art(100), ...art(110), ...art(120), ...art(130)].join('\n');
  const f = findBlocks(parseTree(t));
  assert.equal(f.layer, 'labels');
  assert.deepEqual(f.kids.map((k) => k.ref), ['10', '20', '30']);
  const g = findBlocks(parseTree(['- feed [ref=7]', '  - generic [ref=8]', '  - generic [ref=9]', '  - generic [ref=11]'].join('\n')));
  assert.equal(g.layer, 'labels'); assert.equal(g.container, '7'); assert.equal(g.kids.length, 3);
});

test('column: a post outside the majority column is dropped and reported; one without a rendered width is kept', async () => {
  const geo = (r) => (r.ref === '30' ? { x: 900, w: 300 } : { x: 300 + (r.ref === '20' ? 10 : 0), w: 600 });
  const s = createFeedSession({ site: 'x', fetchFields: fieldsWith(geo) });
  await s.read(['- list [ref=1]', ...listItems(10, 4, 'Col')].join('\n'), 0);
  const { kept, dropped_offcolumn } = s.result();
  assert.deepEqual(kept.map((p) => p.ref), ['10', '20', '40']);
  assert.equal(dropped_offcolumn.length, 1);
  assert.match(dropped_offcolumn[0].text, /^Col number 2/);
  assert.ok(dropped_offcolumn[0].text.length <= 60);
  const noW = { ref: '999', w: 0, x: 0 };
  assert.ok(columnCheck([{ ref: 'a', x: 0, w: 100 }, { ref: 'b', x: 0, w: 100 }, { ref: 'c', x: 500, w: 100 }, noW]).kept.includes(noW));
});
