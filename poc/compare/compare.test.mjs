// The comparison step on synthetic parts (no browser): roles come from comparing items, not from word lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePosts } from './compare.mjs';
import { confidence, flagItems } from './controls.mjs';

const BASE = 'https://site.test/';
const WORDS = ['apple', 'river', 'engine', 'forest', 'garden', 'harbor', 'island', 'jungle'];
const item = (i, { title = `${WORDS[i]} story ${WORDS[i + 1]}`, by = `Writer${i}`, extra = [] } = {}) => {
  const href = `https://site.test/p/${1000 + i}`;
  return {
    units: [
      { ord: 0, text: title, path: 'div>h2', heading: true, fig: false },
      { ord: 2, text: `Posted by ${by}`, path: 'div>span', heading: false, fig: false },
      { ord: 4, text: `${i + 3} comments`, path: 'div>span', heading: false, fig: false },
      { ord: 6, text: `Body about the ${WORDS[i + 2]} and the ${WORDS[i]}.`, path: 'div>p', heading: false, fig: false },
      ...extra,
    ],
    links: [{ ord: 0, href, text: title, pre: '', heading: true, hasImg: false, path: 'div>h2' }, { ord: 4, href: 'https://site.test/c/general', text: 'General', pre: '', heading: false, hasImg: false, path: 'div>span' }],
    images: [], videos: [], frames: [], auth: [], ctl: ['T:Reply', 'A:data-post-id'], time: null, probe: { media: false, video: false },
  };
};
const parts = (items) => ({ items, bigPics: [] });

test('chrome by comparison, title heading, author from the "by" text, category link never the post link', () => {
  const { posts } = comparePosts(parts([0, 1, 2, 3, 4, 5].map((i) => item(i))), { site: 's', base: BASE });
  assert.equal(posts.length, 6);
  const p = posts[3];
  assert.equal(p.link, 'https://site.test/p/1003');
  assert.equal(p.author, 'Writer3');
  assert.deepEqual(p.text.split('\n'), ['forest story garden', 'Body about the harbor and the forest.']);   // "N comments" is identical once digits are masked: chrome
});

test('no author shown: none is invented', () => {
  const items = [0, 1, 2, 3, 4, 5].map((i) => { const it = item(i); it.units = it.units.filter((u) => !/Posted by/.test(u.text)); return it; });
  const { posts } = comparePosts(parts(items), { site: 's', base: BASE });
  assert.ok(posts.every((p) => p.author === null));
});

test('repeated controls: item count agreement and items without the controls most items have', () => {
  const items = [0, 1, 2, 3, 4, 5].map((i) => item(i));
  const counts = [['T:Reply', 6], ['A:data-post-id', 6], ['T:Share', 30]];
  assert.equal(confidence(items, counts).agree, true);
  assert.equal(confidence(items, [['T:Reply', 20], ['A:data-post-id', 20]]).agree, false);
  const odd = [...items, { ...item(7), ctl: [] }];
  odd.push({ ...item(8), ctl: ['T:Reply', 'T:Sponsored'] }); odd[0].ctl.push('T:Mute');
  const f = flagItems(odd.map((it, i) => (i < 6 ? { ...it, ctl: [...it.ctl, 'T:Like'] } : it))).flags;
  assert.equal(f[6] && f[6].startsWith('lacks'), true);
  assert.equal(f[0], null);
});
