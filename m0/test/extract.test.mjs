// Run: node --test m0/test
// Ad-label and repost fixes, proven on the REAL saved LinkedIn trees (private, gitignored: m0/test/fixtures/).
// Without the fixtures the real-data tests skip with a message; the synthetic tests still run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTree, findBlocks, adMarker, AD_RE, extractScreen, finalize } from '../extract.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const have = fs.existsSync(path.join(FIX, 'tree-screen1.txt'));
const skipReal = have ? false : 'fixtures missing: copy m0/out/linkedin/tree-screen*.txt into m0/test/fixtures/ (private data, gitignored)';
const tree = (n) => fs.readFileSync(path.join(FIX, `tree-screen${n}.txt`), 'utf8');
const noMeta = async (reqs) => reqs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null }));   // no DOM here: tree-only checks

test('ad label: real LinkedIn "Promoted by <company>" post is marked as an ad', { skip: skipReal }, () => {
  const block = findBlocks(parseTree(tree(1))).kids.find((b) => b.ref === '1598');
  assert.ok(block, 'fixture block 1598 (Marga Buijs, Promoted by Cellnex) not found');
  assert.match(adMarker(block) || '', /^Promoted by/);
});

test('ad label: finalize drops the promoted post, keeps the others', { skip: skipReal }, async () => {
  const seen = new Set(); let all = [];
  for (let s = 0; s < 4; s++) all = all.concat((await extractScreen(tree(s), noMeta, 'linkedin', s, seen)).items);
  const { kept, ads } = finalize(all);
  assert.equal(ads.length, 1);
  assert.ok(!kept.some((i) => i.ref === '1598'));
});

test('ad label: wording inside sentences is not an ad; real labels are', () => {
  for (const ok of ['Promoted', 'Promoted by Cellnex Telecom', 'Promoted by', 'Sponsored', 'Ad', 'Advertisement', 'Suggested', 'Gesponsord', 'Gepromoot', 'Advertentie', 'Voorgesteld']) assert.ok(AD_RE.test(ok), ok);
  for (const no of ['Our ad campaign worked', 'I was promoted to director', 'Promoted to Director today', 'Ad hoc meeting notes', 'This post is not sponsored by anyone', 'Suggested reading for the weekend']) assert.ok(!AD_RE.test(no), no);
});

test('repost: real "Nishant Jaju reposted this" keeps the reposted content and records the context', { skip: skipReal }, async () => {
  const { items } = await extractScreen(tree(1), noMeta, 'linkedin', 1, new Set());
  const it = items.find((i) => i.ref === '1482');
  assert.ok(it, 'fixture block 1482 not found');
  assert.equal(it.context, 'Nishant Jaju reposted this');
  assert.match(it.text, /1Staff Global Private Limited/);
  assert.doesNotMatch(it.text, /reposted this/);
});

test('repost: a header-only block merges into the post it introduces', async () => {
  const post = (r, txt) => [`  - listitem [ref=${r}]`, `    - StaticText "${txt}" [ref=${r + 1}]`, `    - link "Author ${r}" [ref=${r + 2}]`];
  const t = ['- list [ref=1]',
    ...post(10, 'First ordinary post, long enough to count as a block'), ...post(20, 'Second ordinary post, long enough to count as a block'),
    '  - listitem [ref=40]', '    - link "Patricia Alexandra" [ref=41]', '    - StaticText "Patricia Alexandra Longname-Example likes this" [ref=42]',
    ...post(50, 'The post Patricia likes, long enough to be a block of its own')].join('\n');
  const { kept } = finalize((await extractScreen(t, noMeta, 'x', 0, new Set())).items);
  assert.equal(kept.length, 3);
  const liked = kept.find((i) => /The post Patricia likes/.test(i.text));
  assert.equal(liked.context, 'Patricia Alexandra Longname-Example likes this');
  assert.ok(!kept.some((i) => /likes this$/.test(i.text)));
});
