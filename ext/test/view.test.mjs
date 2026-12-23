import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { detectView, findViewSwitch, findMenuChoice, findSortTab, menuNamesSeen } from '../lib/extract/view.mjs';
import { FIX } from './helpers.mjs';

const fx = (f) => path.join(FIX, 'views', f);
const skip = (f) => (fs.existsSync(fx(f)) ? false : `fixture missing: ext/test/fixtures/views/${f} (private, gitignored)`);

test('detectView: selected tab, feed-view control, unlabelled', () => {
  assert.deepEqual(detectView('- tablist [ref=1]\n  - tab "For youFor you" [selected] [ref=2]\n    - StaticText "For you" [ref=3]\n  - tab "Following" [ref=4]'), { label: 'For you', via: 'tab', algorithmic: true });
  assert.deepEqual(detectView('- button "Select feed view: Most relevant first" [expanded=false] [ref=2]'), { label: 'Most relevant first', via: 'control', algorithmic: true });
  assert.equal(detectView('- tab "Following" [selected] [ref=2]\n  - StaticText "Following" [ref=3]').algorithmic, false);
  assert.equal(detectView('- button "Hello" [ref=2]'), null);
});
test('findViewSwitch: real X tree -> Following tab', { skip: skip('x.txt') }, () => {
  assert.deepEqual(findViewSwitch(fs.readFileSync(fx('x.txt'), 'utf8')), { ref: '73', label: 'Following', kind: 'tab' });
});
test('findViewSwitch: real Reddit tree -> Following tab', { skip: skip('reddit.txt') }, () => {
  const r = findViewSwitch(fs.readFileSync(fx('reddit.txt'), 'utf8'));
  assert.equal(r.kind, 'tab'); assert.equal(r.label, 'Following');
});
test('findViewSwitch: real LinkedIn tree -> feed view menu button', { skip: skip('linkedin.txt') }, () => {
  const r = findViewSwitch(fs.readFileSync(fx('linkedin.txt'), 'utf8'));
  assert.equal(r.kind, 'menu'); assert.equal(r.ref, '264'); assert.match(r.label, /^Select feed view/);
});
test('findViewSwitch: null when already chronological or only engagement buttons exist', () => {
  assert.equal(findViewSwitch('- tablist [ref=1]\n  - tab "For you" [ref=2]\n  - tab "Following" [selected] [ref=3]'), null);
  assert.equal(findViewSwitch('- tablist [ref=1]\n  - tab "For you" [selected] [ref=2]\n  - button "Follow" [ref=3]'), null);
});
test('findMenuChoice: picks "Most recent first"; never a Follow/Like button; "New" only as the whole name; menu roles preferred', () => {
  assert.equal(findMenuChoice('- button "Follow" [ref=1]\n- menu [ref=2]\n  - menuitem "Most relevant first" [ref=3]\n  - menuitem "Most recent first" [ref=4]'), '4');
  assert.equal(findMenuChoice('- button "Follow" [ref=1]\n- button "Like" [ref=2]\n- button "Recent posts to follow" [ref=3]'), null);
  assert.equal(findMenuChoice('- menu "Sort by" [ref=1]\n  - menuitem "Best" [ref=2]\n  - menuitem "New" [ref=3]\n  - menuitem "Top" [ref=4]'), '3');
  assert.equal(findMenuChoice('- listbox [ref=1]\n  - option "Nieuw" [ref=2]'), '2');
  assert.equal(findMenuChoice('- button "Sort by: Best" [ref=1]\n- link "News" [ref=2]\n- link "New posts" [ref=3]'), null);
  assert.equal(findMenuChoice('- generic "New" [ref=1]\n- menuitem "New" [ref=2]'), '2');
});
test('findSortTab: selected tab with popup (X Following) -> ref 73; plain selected tab -> null', () => {
  assert.deepEqual(findSortTab('- tablist [ref=70]\n  - tab "For youFor you" [ref=71]\n  - tab "FollowingFollowing" [expanded=false, selected] [ref=73]'), { ref: '73', label: 'Following' });
  assert.equal(findSortTab('- tab "For youFor you" [selected] [ref=67]'), null);
});
test('menuNamesSeen: lists children of an open menu/listbox, capped at 20', () => {
  const names = menuNamesSeen('- menu "Sort by" [ref=1]\n' + Array.from({ length: 25 }, (_, i) => `  - generic "Choice ${i}" [ref=${i + 10}]`).join('\n'));
  assert.equal(names.length, 20);
  assert.ok(names.some((n) => n.includes('Choice 0')));
  assert.ok(menuNamesSeen('- listbox [ref=1]\n  - generic "Hot" [ref=2]').some((n) => n.includes('Hot')));
});
