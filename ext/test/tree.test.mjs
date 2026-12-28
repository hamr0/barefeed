import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseTree, textOf, hasLink, findByRef, firstHeading, undouble, nodeName } from '../lib/extract/tree.mjs';
import { treeTextFromPage } from './helpers.mjs';

const T = ['- main [ref=1]', '  - article [ref=2]', '    - heading "Title" [level=2] [ref=3]', '    - StaticText "Hello" [ref=4]', '    - link "Go \\"there\\"" [ref=5]', '      - StaticText "world" [ref=6]', '  - tab "On" [selected, expanded=false] [ref=7]'].join('\n');

test('parseTree: roles, names (with escaped quotes), refs, flags, parents, depth', () => {
  const root = parseTree(T);
  const a = findByRef(root, '2');
  assert.equal(a.role, 'article'); assert.equal(a.parent.role, 'main'); assert.equal(a.depth, 1);
  assert.equal(findByRef(root, '5').name, 'Go "there"');
  const tab = findByRef(root, '7');
  assert.ok(tab.selected && tab.expanded);
  assert.equal(findByRef(root, '99'), null);
});
test('tree helpers: text, links, heading, doubled names', () => {
  const a = findByRef(parseTree(T), '2');
  assert.equal(textOf(a), 'Hello world');
  assert.ok(hasLink(a));
  assert.equal(firstHeading(a), 'Title');
  assert.equal(undouble('FollowFollow'), 'Follow'); assert.equal(undouble('Follow'), 'Follow'); assert.equal(undouble(''), '');
  assert.equal(nodeName(findByRef(parseTree('- button [ref=1]\n  - StaticText "Join" [ref=2]'), '1')), 'Join');
});
const vendored = fs.existsSync(fileURLToPath(new URL('../vendor/prune.js', import.meta.url)));
test('treeTextFromPage: barebrowse prune + aria turn the page-side tree into the text parseTree reads', { skip: vendored ? false : 'ext/vendor missing: run node ext/build.mjs' }, async () => {
  const node = (nodeId, role, name, children = []) => ({ nodeId, role, name, properties: {}, ignored: false, children });
  const ax = { tree: node('1', 'main', '', [node('2', 'heading', 'Hello there'), node('3', 'link', 'More news')]), top: 3 };
  const text = await treeTextFromPage(JSON.stringify(ax));
  assert.equal(typeof text, 'string');
  assert.match(text, /Hello there/);
  assert.ok(findByRef(parseTree(text), '3'), text);
});
