// Which story comes next (lib/paper/choose.mjs): turns, no story twice, reading further down, failed pages. All invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createChooser, pool, WANTS } from '../lib/paper/choose.mjs';

const post = (site, n) => ({ text: `Invented story number ${n} of the ${site} page, long enough to be known by`, link: `https://${site}.example/s/${n}`, link_kind: 'post', images: [], videos: [] });
const range = (site, to) => Array.from({ length: to }, (_, i) => post(site, i + 1));
const follow = (...sites) => sites.map((s) => ({ url: `https://${s}.example/`, name: s, way: 'tab' }));
// pages: { site: how many posts it has in all, or a fail sentence }
function make(pages, { before = [] } = {}) {
  const reads = [], printedLinks = new Set(before.map((p) => p.link));
  const chooser = createChooser({
    follows: follow(...Object.keys(pages)),
    read: async (source, want) => {
      reads.push([source.name, want]);
      const has = pages[source.name];
      return typeof has === 'string' ? { reason: has, posts: [] } : { reason: '', posts: range(source.name, Math.min(want, has)) };
    },
    printed: async (posts) => posts.map((p) => printedLinks.has(p.link)),
  });
  return { chooser, reads };
}
const names = async (chooser, n = 1e4) => { const out = []; for (let x; out.length < n && (x = await chooser.next());) out.push(x.source.name + x.post.link.split('/').pop()); return out; };

test('turns: round the followed pages, the next from the top of each; a page with no more is passed over', async () => {
  const { chooser } = make({ a: 3, b: 1, c: 2 });
  await chooser.start();
  assert.deepEqual(await names(chooser), ['a1', 'b1', 'c1', 'a2', 'c2', 'a3']);
});

test('no story twice in a paper: the same address or words from two pages is one story', async () => {
  const shared = post('a', 1);
  const chooser = createChooser({ follows: follow('a', 'b'), printed: async (p) => p.map(() => false), read: async (s) => ({ reason: '', posts: s.name === 'a' ? [shared] : [{ ...shared, link: shared.link + '?utm_source=b' }, post('b', 2)] }) });
  await chooser.start();
  assert.deepEqual(await names(chooser), ['a1', 'b2']);
});

test('the entries of one page and two threads with one opening are each their own story', async () => {
  const open = 'The invented weekly thread of the harbour club, where members say what they are building and reading, and ask the others for help. Please be kind. This week: ';
  const posts = [
    { ...post('a', 1), link: 'https://a.example/log#v2' }, { ...post('a', 2), link: 'https://a.example/log#v3' },
    { ...post('a', 3), text: `${open}tide tables` }, { ...post('a', 4), text: `${open}rope knots` },
  ];
  const chooser = createChooser({ follows: follow('a'), printed: async (p) => p.map(() => false), read: async () => ({ reason: '', posts }) });
  await chooser.start();
  assert.equal((await names(chooser)).length, 4);
});

test('no story of an earlier paper: the page is read further down until it brings something new, and no more', async () => {
  const { chooser, reads } = make({ a: 80 }, { before: range('a', 60) });
  await chooser.start();
  assert.deepEqual(await names(chooser, 3), ['a61', 'a62', 'a63']);
  assert.deepEqual(reads, [['a', 25], ['a', 50], ['a', 100]]);
});

test('a page read to its end stops being read; with everything printed before there is nothing', async () => {
  const { chooser, reads } = make({ a: 30 }, { before: range('a', 30) });
  await chooser.start();
  assert.equal(await chooser.next(), null);
  assert.deepEqual(reads, [['a', 25], ['a', 50], ['a', 100]], 'the third read brought no more than the second');
  assert.equal(await chooser.next(), null);
  assert.equal(reads.length, 3);
});

test('a page is never read further down than the last step', async () => {
  const { chooser, reads } = make({ a: 100000 });
  await chooser.start();
  assert.equal((await names(chooser)).length, WANTS.at(-1));
  assert.equal(reads.length, WANTS.length);
});

test('a page that already shows more than the next step is asked for more than it shows', async () => {
  const asked = [];
  const chooser = createChooser({ follows: follow('a'), printed: async (p) => p.map(() => false), read: async (s, want) => { asked.push(want); return { reason: '', posts: range('a', Math.max(60, want)) }; } });
  await chooser.start();
  assert.equal((await names(chooser, 100)).length, 100);
  assert.deepEqual(asked, [25, 100]);
});

test('a page whose loading was cut short is named once it gives no more; one that ended by itself is not', async () => {
  for (const cut of ['The next page could not be loaded.', '']) {
    const chooser = createChooser({ follows: follow('a'), printed: async (p) => p.map(() => false), read: async (s, want) => ({ reason: '', posts: range('a', 30), cut: want > 25 ? cut : '' }) });
    await chooser.start();
    assert.equal((await names(chooser)).length, 30);
    assert.equal(chooser.sources[0].failure, cut && `It could not be read further down. ${cut}`);
  }
});

test('a page that cannot be read is kept with its reason; the others go on', async () => {
  const { chooser, reads } = make({ a: 'The page showed no posts.', b: 2 });
  const seen = [];
  await chooser.start((done, of) => seen.push([done, of]));
  assert.deepEqual(await names(chooser), ['b1', 'b2']);
  assert.deepEqual(chooser.sources.map((s) => s.failure), ['The page showed no posts.', '']);
  assert.equal(reads.filter((r) => r[0] === 'a').length, 1);
  assert.deepEqual(seen, [[1, 2], [2, 2]]);
});

test('pool: every job has ended before a failure is passed on', async () => {
  const ended = [];
  await assert.rejects(pool([1, 2, 3, 4], 2, async (x) => { await new Promise((r) => setTimeout(r, x)); ended.push(x); if (x === 1) throw new Error('one'); }), /one/);
  assert.deepEqual(ended.sort(), [1, 2, 3, 4]);
});

// One writer putting one thing in two places: once per paper, and the copy left out is handed on to be recorded as printed.
test('the same writer and headline, or words, on one site is one story; no writer, another link or another site is not', async () => {
  const p = (n, o) => ({ author: 'ada_fern', headlines: 1, link: `https://forum.example/c/${n}/t`, link_kind: 'post', images: [], videos: [], blocks: null, ...o });
  const head = 'My invented tide clock is finished', spelt = 'https://forum.example/c';
  // over one link to another site, written in the post; its own address is its own page
  const carried = (n, words, extra = {}) => p(n, { blocks: [...words.split('\n').map((t) => ({ tag: 'p', runs: [t] })), { tag: 'p', runs: [{ k: 'a', href: 'https://a.example/clock', c: ['the plans'] }] }], text: `${words}\nthe plans`, ...extra });
  const cases = {
    'one headline, other words': [[p(1, { text: `${head}\nPosted to the makers.` }), p(2, { text: `${head}\nPosted to the sailors.` })], 2],
    'one copy read without its headline': [[p(1, { text: `${head}\nIt took a month.` }), p(2, { headlines: 0, text: `${head}\nIt took a month.\nada_fern` })], 1],
    'the same short words, no headline': [[p(1, { headlines: 0, text: 'Yes, today.' }), p(2, { headlines: 0, text: 'Yes, today.' })], 2],
    'the same short words, the same picture': [[p(1, { headlines: 0, text: 'Look.', images: ['https://img.example/a.jpg'] }), p(2, { headlines: 0, text: 'Look.', images: ['https://img.example/a.jpg'] })], 1],
    'one outside link and headline, other words': [[carried(1, `${head}\nPosted to the makers.`), carried(2, `${head}\nPosted to the sailors.`)], 1],
    'one outside link, the title spelled in each address': [[carried(1, `${head}\nPosted to the makers.`, { headlines: 0, link: `${spelt}/1/my_invented_tide_clock` }), carried(2, `${head}\nPosted to the sailors.`, { headlines: 0, link: `${spelt}/2/my_invented_tide_clock` })], 1],
    'one outside link and words, no headline': [[carried(1, 'Yes, today.', { headlines: 0 }), carried(2, 'Yes, today.', { headlines: 0 })], 1],
    'the same short words, other pictures': [[p(1, { headlines: 0, text: 'Look.', images: ['https://img.example/a.jpg'] }), p(2, { headlines: 0, text: 'Look.', images: ['https://img.example/b.jpg'] })], 2],
    'no headline read, the title spelled in each address': [[p(1, { headlines: 0, link: `${spelt}/1/my_invented_tide_clock`, text: `${head}\nPosted to the makers.` }), p(2, { headlines: 0, link: `${spelt}/2/my_invented_tide_clock`, text: `${head}\nPosted to the sailors.` })], 2],
    'one opening line, numbered addresses': [[p(1, { headlines: 0, link: `${spelt}/status/101`, text: `${head}\nDay one.` }), p(2, { headlines: 0, link: `${spelt}/status/102`, text: `${head}\nDay two.` })], 2],
    'two writers': [[p(1, { text: `${head}\nOne.` }), p(2, { author: 'bo_quill', text: `${head}\nTwo.` })], 2],
    'no writer': [[p(1, { author: null, text: `${head}\nOne.` }), p(2, { author: null, text: `${head}\nTwo.` })], 2],
    'one headline over two outside links': [[p(1, { link: 'https://a.example/1', discussion: 'https://forum.example/i/1', text: `${head}\nOne.` }), p(2, { link: 'https://a.example/2', discussion: 'https://forum.example/i/2', text: `${head}\nTwo.` })], 2],
    'two words apart, no headline': [[p(1, { headlines: 0, text: 'A first invented remark' }), p(2, { headlines: 0, text: 'A second invented remark' })], 2],
  };
  for (const [name, [[first, second], count]] of Object.entries(cases)) {
    const chooser = createChooser({ follows: follow('forum', 'other'), printed: async (x) => x.map(() => false), read: async (s) => ({ reason: '', posts: s.name === 'forum' ? [first, second] : [] }) });
    await chooser.start();
    const out = [];
    for (let x; (x = await chooser.next());) out.push(x);
    assert.equal(out.length, count, name);
    if (count === 1) assert.deepEqual(out[0].copies, [second], name);
  }
  // the same on another site is another story
  const chooser = createChooser({ follows: follow('forum', 'other'), printed: async (x) => x.map(() => false), read: async (s) => ({ reason: '', posts: [p(s.name === 'forum' ? 1 : 2, { link: `https://${s.name}.example/t`, text: `${head}\n${s.name}` })] }) });
  await chooser.start();
  assert.equal((await names(chooser)).length, 2);
});
