import test from 'node:test';
import assert from 'node:assert/strict';
import { pickLink, pickDiscussion, pickAuthor, pickTime, relativeTime, buildDomPost } from '../lib/extract/dom-post.mjs';
import { domRoute } from '../lib/extract/pipeline.mjs';
import { createShapeSession } from '../lib/extract/shape-session.mjs';
import { createFeedSession } from '../lib/extract/index.mjs';
import { namesOf } from '../lib/paper/store.mjs';

const O = 'https://news.test';
const a = (text, href, extra = {}) => ({ text, href, heading: false, title: '', cls: '', ...extra });
const hn = [a('', `${O}/vote?id=1`), a('Great article title', 'https://out.example/post'), a('out.example', `${O}/from?site=out.example`), a('alice', `${O}/user?id=alice`), a('2 hours ago', `${O}/item?id=1`), a('past', 'https://algolia.test/?q=x'), a('discuss', `${O}/item?id=1`)];

test('link choice: the title link, not votes, user, counters; discussion kept when the title goes elsewhere', () => {
  assert.equal(pickLink(hn, O), 'https://out.example/post');
  assert.equal(pickDiscussion(hn, O, 'https://out.example/post'), `${O}/item?id=1`);
  assert.equal(pickAuthor(hn, O), 'alice');
});

test('discussion: the "N comments" link wins over the age link; none when the title is on-site', () => {
  const lob = [a('A story about parsers', 'https://blog.example/p'), a('bob', 'https://lob.test/~bob'), a('3 hours ago', 'https://lob.test/s/abc/parsers'), a('12 comments', 'https://lob.test/s/abc/parsers#c')];
  assert.equal(pickDiscussion(lob, 'https://lob.test', 'https://blog.example/p'), 'https://lob.test/s/abc/parsers#c');
  const so = [a('How do I parse X in Y?', 'https://so.test/questions/1/how'), a('0 answers', 'https://so.test/questions/1/how#answers')];
  assert.equal(pickDiscussion(so, 'https://so.test', 'https://so.test/questions/1/how'), null);
});

test('the discussion link by its age: short and dated forms, on the site only, never a person’s page or the main link', () => {
  const at = (text, href = 'https://s.test/p/1', dates) => pickDiscussion([{ href, text }], 'https://s.test', 'https://far.test/a', dates);
  for (const age of ['3h', '2d • Edited', 'Jul 2', '2 Jul']) assert.equal(at(age), 'https://s.test/p/1', age);
  assert.equal(at('yesterday', undefined, [{ datetime: '2026-07-02T10:00:00Z', text: 'yesterday' }]), 'https://s.test/p/1');
  assert.equal(at('3h', 'https://other.test/p/1'), null, 'another site');
  for (const person of ['/user/ann', '/@ann', '/u/ann/', '/user?id=ann']) assert.equal(at('3h', `https://s.test${person}`), null, person);
  assert.equal(at('3h', 'https://s.test/@ann/123'), 'https://s.test/@ann/123', 'a post under its author’s page');
  assert.equal(at('3h', 'https://far.test/a'), null, 'the main link');
  assert.equal(at('3 hrs a day of practice'), null, 'a sentence');
  for (const reading of ['12 min read', '5 min read • Harbour']) assert.equal(at(reading), null, `an article's reading time: ${reading}`);
  for (const word of ['Market 5', 'Decks 12', '5 Juniors', 'Sector 9']) assert.equal(at(word), null, `starts like a month only: ${word}`);
  for (const day of ['May 5', 'Sept 3', 'December 27', '5 mrt.', '3 augustus']) assert.equal(at(day), 'https://s.test/p/1', day);
});

test('link choice: a watch link beats other links; a heading link beats longer text', () => {
  assert.equal(pickLink([a('Channel name here', 'https://yt.test/@x'), a('Video title', 'https://yt.test/watch?v=abc')], 'https://yt.test'), 'https://yt.test/watch?v=abc');
  const withHeading = [a('A much longer link text that is not the title', 'https://s.test/other'), a('Real title', 'https://s.test/real', { heading: true })];
  assert.equal(pickLink(withHeading, 'https://s.test'), 'https://s.test/real');
});

test('time: view counts are never a time ("1M", "87K", "12m"); words are', () => {
  for (const t of ['1M', '87K', '12m', '3.2M views', '2d', '5']) assert.equal(relativeTime(t), null, t);
  assert.equal(relativeTime('2 hours ago').text, '2 hours ago');
  assert.equal(relativeTime('3d ago').text, '3d ago');
  assert.equal(relativeTime('Streamed 5 minutes ago').text, '5 minutes ago');
  assert.equal(relativeTime('3 hours ago by sam').text, '3 hours ago by sam');
  assert.equal(relativeTime('3 hrs ago I went to the harbour to look.'), null);
  const t = pickTime(null, [], [{ t: '1M', b: 0 }, { t: '87K views', b: 0 }, { t: '4 days ago', b: 1 }]);
  assert.equal(t.time_text.text, '4 days ago');
  assert.deepEqual(pickTime(null, [], [{ t: '1M', b: 0 }]), { time: null, time_text: null });
});

test('time: exact time from the reader, then from an attribute, in that order', () => {
  assert.equal(pickTime('2026-12-08T10:00:00Z', [{ datetime: '2020-01-01T00:00:00Z', title: '', text: '' }], []).time, '2026-12-08T10:00:00.000Z');
  assert.equal(pickTime('PT4M13S', [{ datetime: '', title: '2026-12-08T07:44:48 1796718288', text: '' }], []).time, '2026-12-08T07:44:48.000Z');   // a duration is not a time
});

test('text: count lines and UI words are not text', () => {
  const segs = ['Score of 1', '0 answers', '1 answer', '219 stars today', 'Please reload this page.', 'Sponsor', 'View profile', 'The actual question text lives here', 'reputation score 11'].map((t) => ({ t, b: 0 }));
  const facts = { anchors: [], segs: segs.map((s, i) => ({ ...s, b: i })), dates: [] };
  const lines = buildDomPost('s', { images: [], posters: [], time: null }, facts, O).text.split('\n');
  assert.deepEqual(lines, ['The actual question text lives here']);
});

test('buildDomPost: author from the same-origin user link, else the page owner; discussion on the post', () => {
  const f = { images: [], posters: [], time: null };
  const facts = { anchors: hn, segs: [{ t: 'Great article title', b: 0 }, { t: '2 hours ago', b: 1 }], dates: [] };
  const p = buildDomPost('hn', f, facts, O);
  assert.equal(p.author, 'alice');
  assert.equal(p.link, 'https://out.example/post');
  assert.equal(p.discussion, `${O}/item?id=1`);
  assert.equal(p.time_text.text, '2 hours ago');
  const yt = buildDomPost('yt', f, { anchors: [a('Video title here', 'https://yt.test/watch?v=1')], segs: [{ t: 'Video title here', b: 0 }, { t: '4 days ago', b: 1 }], dates: [] }, 'https://yt.test', 'NASA');
  assert.equal(yt.author, 'NASA');
  assert.equal(yt.discussion, undefined);
});

test('pickAuthor: a person\'s own page only: not a category, a group or a post under a profile', () => {
  for (const list of [
    [a('Help and Support', `${O}/c/support/6`)],
    [a('~games', `${O}/~games`), a('A topic', `${O}/~games/1x/a-topic`)],
    [a('A story title', `${O}/@ann/a-story`)],
  ]) assert.equal(pickAuthor(list, O), null, list[0].href);
  assert.equal(pickAuthor([a('Films', `${O}/c/films`), a('', `${O}/c/films`)], O), null);
  assert.equal(pickAuthor([a('', `${O}/c/films`), a('Films', `${O}/c/films`)].map((x, i) => ({ ...x, picture: i === 0 })), O), 'Films');
});

test('buildDomPost: a row whose tooltip holds a date is marked as dated', () => {
  const f = { images: [], posters: [], time: null };
  const post = (title) => buildDomPost('s', f, { anchors: [a('A topic title', `${O}/t/1`)], segs: [{ t: 'A topic title', b: 0 }], dates: [{ datetime: '', title, text: '' }] }, O);
  assert.equal(post('Created: Dec 4, 2026 6:16 pm').dated, true);
  assert.equal(post('this topic has been viewed 181 times').dated, undefined);
});

test('a story with a one-segment address stays the link, not the page under it that reads as its own address', () => {
  for (const title of ['Quay opens late', 'Harbour']) for (const word of ['comments', 'reply', 'share', 'amp', 'print']) {
    if (title === 'Harbour' && (word === 'amp' || word === 'print')) continue;   // a one-word title reads as its address: only menu words are told apart
    const slug = title.toLowerCase().replace(/ /g, '-');
    const card = [a(title, `${O}/${slug}`), a(word, `${O}/${slug}/${word}`)];
    assert.equal(pickLink(card, O), `${O}/${slug}`, `${title} ${word}`);
  }
});

// A timeline row: the writer's place (picture, name, handle), the age on the post's own address, words, a view count.
const T = 'https://social.test';
const place = `${T}/ada_fern`, own = `${place}/status/901`;
const row = [a('', place), a('Ada Fern', place), a('@ada_fern', place), a('3h', own), a('2.1K', `${own}/analytics`)];
const built = (anchors, extra = {}) => buildDomPost('s', { images: [], posters: [], time: null, ...extra }, { anchors, segs: anchors.filter((x) => x.text).map((x, b) => ({ t: x.text, b })).concat({ t: 'Invented words about the tide on the quay today', b: 9 }), dates: [] }, T);

test('a row whose words name only its writer: the post\'s own address is the one on its age, not the writer\'s', () => {
  const p = built(row);
  assert.deepEqual([p.link, p.link_kind, p.discussion], [own, 'post', undefined]);
  assert.match(p.text, /^Ada Fern$/m);   // no author is read here, so the name stays in the words
  // a name mentioned in the words is longer than the writer's: it is still no post's address
  assert.equal(built([...row, a('@bartholomew_quillfeather', `${T}/bartholomew_quillfeather`)]).link, own);
  // a card to another site stays the link, the post's address beside it
  const carried = built([...row, a('A long card headline about the harbour', 'https://t.example/c1')]);
  assert.deepEqual([carried.link, carried.link_kind, carried.discussion], ['https://t.example/c1', 'post', own]);
});

test('nothing but a place or a name: it is said to be the author\'s, never a post\'s address', () => {
  for (const anchors of [
    row.slice(0, 3),                                               // the handle shows whose address it is
    [a('Ada Fern', place), a('2.1K', `${own}/analytics`)],         // an address others lie two parts under
    [a('@bartholomew_quillfeather', `${T}/bartholomew_quillfeather`)],
  ]) assert.equal(built(anchors).link_kind, 'author', anchors.map((x) => x.href).join(' '));
});

test('a one-part address is a place only with a link two parts or more under it, on the same site', () => {
  const at = `${T}/ada_fern`;
  const kind = (below) => built([a('Ada Fern', at), a('2.1K', below)]).link_kind;
  for (const two of [`${at}/status/901`, `${at}/status/901?s=1`, `${at}//status/901/`]) assert.equal(kind(two), 'author', two);
  for (const not of [`${at}/status`, `${at}/?a=/b/c`, `${T}/ada_fernery/status/901`, 'https://other.test/ada_fern/status/901', 'http://social.test/ada_fern/status/901']) assert.equal(kind(not), 'post', not);
  assert.equal(built([a('Ada Fern', `${at}/`), a('2.1K', `${at}/status/901`)]).link_kind, 'author');
});

test('a story at a one-part address with its comments and age under it stays the post', () => {
  const slug = `${T}/quay-opens-late`;
  for (const under of [[a('12 comments', `${slug}/comments`), a('2 hours ago', `${slug}/comments`)], [a('2 hours ago', `${slug}#c`)]]) {
    const p = built([a('Quay opens late', slug), ...under]);
    assert.deepEqual([p.link, p.link_kind], [slug, 'post']);
  }
  const headed = built([a('Quay opens late', slug, { heading: true }), a('2 hours ago', `${slug}/thread/1`)]);
  assert.deepEqual([headed.link, headed.link_kind], [slug, 'post']);
});

// One address several rows give as their conversation (an archive behind each date) is no row's own page.
test('domRoute: a discussion address shared by several posts is left out', () => {
  const item = (n, talk) => ({ fields: { images: [], posters: [], time: null, facts: { anchors: [a(`A story title number ${n}`, `https://out.example/${n}`), a('Dec 4', talk)], segs: [{ t: `A story title number ${n}`, b: 0 }], dates: [] } } });
  const shared = domRoute('s', { items: [item(1, `${T}/archive/12/04`), item(2, `${T}/archive/12/04`), item(3, `${T}/post/3`)] }, T).posts;
  assert.deepEqual(shared.map((p) => p.discussion), [undefined, undefined, `${T}/post/3`]);
});

// ---------- a page several posts share ----------
// invented rows of one list, each a writer, a link to another site, a date leading to one shared day page, and some words
const DAY = `${T}/day/0504`;
const outside = (n) => a(`A long headline about invented story number ${n} and its tides`, `https://other.test/story-${n}`);
const who = (n) => a(`writer${n}`, `${T}/users/writer${n}`);
const piece = (t, b) => ({ t, b });
const archiveRow = (n, order, extra = {}) => {
  const day = a(`${n} hours ago`, DAY), links = order === 'date first' ? [who(n), day, outside(n)] : [who(n), outside(n), day];
  return { images: [], posters: [], files: [], time: null, link: DAY, facts: { anchors: links, segs: links.map((l, i) => piece(l.text, i)).concat(piece(`Some words of my own about invented thing number ${n}.`, 3)), dates: [] }, ...extra };
};
// a text post: nothing but its words tells it apart
const textRow = (n) => ({ images: [], posters: [], files: [], time: null, link: DAY, facts: { anchors: [a('2 hours ago', DAY)], segs: [piece(`Invented remark number ${n} about the quay`, 0)], dates: [] } });
const known = (posts) => posts.map((p) => [p.link_kind === 'post' ? p.link : null, p.discussion]);
const apart = (posts) => { const names = posts.flatMap((p) => namesOf(p)); return new Set(names).size === names.length; };
const OWN_OUT = (...n) => n.map((i) => [`https://other.test/story-${i}`, undefined]);

test('a day page every date leads to is no post’s own page: each keeps the outside link it carries, date before it or after', () => {
  for (const order of ['date first', 'date last']) {
    const { posts } = domRoute('s', { items: [1, 2, 3, 4, 5, 6].map((n) => ({ fields: archiveRow(n, order) })) }, T);
    assert.deepEqual(known(posts), OWN_OUT(1, 2, 3, 4, 5, 6), order);
    assert.ok(apart(posts), order);
  }
});

test('the same row twice keeps its own address and is one post; text posts under one day page are told apart by their words', () => {
  for (const order of ['date first', 'date last']) {
    const { posts } = domRoute('s', { items: [1, 1].map((n) => ({ fields: archiveRow(n, order) })) }, T);
    assert.equal(posts.length, 1, order);
    assert.ok([posts[0].link, posts[0].discussion].includes(DAY), order);
  }
  const { posts } = domRoute('s', { items: [1, 2].map((n) => ({ fields: textRow(n) })) }, T);
  assert.deepEqual(known(posts), [[null, undefined], [null, undefined]]);
  assert.deepEqual(posts.map((p) => /number \d/.exec(p.text)[0]), ['number 1', 'number 2']);
});

test('the same post read again with a card that came late, or without one, keeps its own address', () => {
  const its = `${T}/post/3`, row = (...more) => ({ fields: { images: [], posters: [], time: null, link: its, facts: { anchors: [a('2 hours ago', its), ...more], segs: [piece('The first invented post', 0)], dates: [] } } });
  const card = outside(1);
  for (const items of [[row(), row(card)], [row(card), row()]]) {
    const { posts } = domRoute('s', { items }, T);
    assert.ok(posts.every((p) => [p.link, p.discussion].includes(its)), JSON.stringify(known(posts)));
  }
});

test('a site page every row is left with, once the day page is gone, is nobody’s either', () => {
  const rows = [1, 2].map((n) => { const r = textRow(n); r.facts.anchors.unshift(a('harbour news section', `${T}/section/harbour`)); return { fields: r }; });
  assert.deepEqual(known(domRoute('s', { items: rows }, T).posts), [[null, undefined], [null, undefined]]);
});

test('a row that only links another post’s page does not take that page from it', () => {
  const its = `${T}/post/3`, mine = `${T}/post/4`;
  const row = (own, anchors, words) => ({ fields: { images: [], posters: [], time: null, link: own, facts: { anchors, segs: [piece(words, 0)], dates: [] } } });
  const { posts } = domRoute('s', { items: [row(its, [a('2 hours ago', its)], 'The first invented post'), row(mine, [a('1 hour ago', mine), a('what was said before about the tides', its)], 'A reply to it')] }, T);
  assert.deepEqual(posts.map((p) => p.link), [its, mine]);
});

// A link post as a link list shows it: a headline on the post's own page, the site it links to, the comment count. And the
// same post shown bare: the two addresses, no words (barefeed's own card, read where the list was gone while it loaded).
const PAGE = (n) => `${T}/post/${n}`;
const site = (n) => a('other.test', `https://other.test/story-${n}`);
const listed = (n) => ({ images: [], posters: [], files: [], time: null, link: PAGE(n), facts: { anchors: [who(n), a(`Invented headline number ${n} about the harbour`, PAGE(n), { heading: true }), site(n), a('12 comments', PAGE(n))], segs: [piece(`Invented headline number ${n} about the harbour`, 0), piece('other.test', 1)], dates: [] } });
const bare = (n) => ({ images: [], posters: [], files: [], time: null, link: PAGE(n), facts: { anchors: [site(n), a('Comments', PAGE(n))], segs: [], dates: [] } });
const ownPage = (posts) => posts.map((p) => [p.link, p.discussion].find((u) => u?.startsWith(`${T}/post/`)) || null);

test('a post read again bare, with no words and the outside link now first, keeps its own page: nothing it lacks is evidence', async () => {
  const batches = [[1, 2, 3].map((n) => ({ key: n, fields: listed(n) })), [1, 2, 3].map((n) => ({ key: `bare ${n}`, fields: bare(n) })), [4, 5].map((n) => ({ key: n, fields: listed(n) }))];
  const first = domRoute('s', { items: [1, 2, 3].map((n) => ({ fields: listed(n) })) }, T);
  assert.deepEqual(ownPage(first.posts), [1, 2, 3].map(PAGE));
  const s = createShapeSession({ site: 's', base: `${T}/`, pages: first.pages, readShape: async () => ({ items: batches.shift(), found: 3 }) });
  await s.read();
  assert.deepEqual(ownPage((await s.read()).posts), [1, 2, 3].map(PAGE));
  assert.deepEqual(ownPage((await s.read()).posts), [4, 5].map(PAGE));
});

test('a condemned address takes nothing from the rows of that list whose own addresses are theirs alone', () => {
  const story = `${T}/story/3`, headed = { images: [], posters: [], files: [], time: null, link: story, facts: { anchors: [a('Invented headline number 3 about the harbour', story, { heading: true }), a('12 comments', `${story}/comments`)], segs: [piece('Invented headline number 3 about the harbour', 0)], dates: [] } };
  const linked = { images: [], posters: [], files: [], time: null, facts: { anchors: [outside(4), a('12 comments', PAGE(4))], segs: [piece(outside(4).text, 0)], dates: [] } };
  const { posts } = domRoute('s', { items: [archiveRow(1, 'date first'), archiveRow(2, 'date first'), headed, linked].map((fields) => ({ fields })) }, T);
  assert.deepEqual(known(posts), [...OWN_OUT(1, 2), [story, undefined], [`https://other.test/story-4`, PAGE(4)]]);
});

test('the same post twice in one list, one copy cut short after a long start, keeps its own page', () => {
  const words = 'Invented remark about the quay and the tide tables, said again and again so that it runs on well past the first hundred and twenty letters of the post, and on past that to the far end';
  const row = (t) => ({ fields: { images: [], posters: [], files: [], time: null, link: PAGE(1), facts: { anchors: [a('2 hours ago', PAGE(1))], segs: [piece(t, 0)], dates: [] } } });
  const { posts } = domRoute('s', { items: [row(words), row(`${words.slice(0, 170)}…`)] }, T);
  assert.deepEqual(posts.map((p) => p.link), [PAGE(1)]);
});

test('the tree finder holds rows against each other within one list only: a side box does not take a post’s page', async () => {
  const list = (ref, name, n) => [`  - ${name} [ref=${ref}]`, ...Array.from({ length: n }, (_, i) => [`    - listitem [ref=${ref * 100 + i}]`, `      - StaticText "Invented line number ${i + 1} of the ${name} list, long enough to read as a post of its own." [ref=${ref * 100 + i + 50}]`, `      - link "2 hours ago" [ref=${ref * 100 + i + 70}]`]).flat()].join('\n');
  const fetchFields = async (reqs) => reqs.map((r) => {
    const n = (r.ref % 100) + 1, side = r.ref >= 300;
    return { ref: r.ref, images: [], posters: [], files: [], time: null, link: PAGE(n), facts: { origin: T, anchors: [a('2 hours ago', PAGE(n))], dates: [] }, segs: undefined, author: side ? 'box' : null };
  });
  const s = createFeedSession({ site: 's', fetchFields });
  await s.read(['- main [ref=1]', list(2, 'list', 5), list(3, 'group', 4)].join('\n'), 0);
  assert.deepEqual(s.result().kept.map((p) => p.link), [1, 2, 3, 4, 5].map(PAGE));
});

test('a day page condemned once stays condemned after Load more; one post to a reading, each keeps it, the accepted limit', async () => {
  for (const order of ['date first', 'date last']) {
    // one post to a reading: nothing in any of them says the page is shared
    const batches = [[1], [2], [3]];
    const s = createShapeSession({ site: 's', base: `${T}/`, readShape: async () => ({ items: batches.shift().map((n) => ({ key: n, fields: archiveRow(n, order) })), found: 1 }) });
    const alone = [...(await s.read()).posts, ...(await s.read()).posts, ...(await s.read()).posts];
    assert.ok(alone.every((p) => [p.link, p.discussion].includes(DAY)), order);
    // and from the reading the page was first read with
    const first = domRoute('s', { items: [1, 2].map((n) => ({ fields: archiveRow(n, order) })) }, T);
    const next = createShapeSession({ site: 's', base: `${T}/`, pages: first.pages, readShape: async () => ({ items: [{ key: 7, fields: archiveRow(7, order) }], found: 1 }) });
    assert.deepEqual(known((await next.read()).posts), OWN_OUT(7), order);
  }
});

test('the tree finder, over screens and Load more reads: the same rule, the same addresses as the DOM finder', async () => {
  const tree = (n) => ['- main [ref=1]', '  - feed [ref=2]', ...Array.from({ length: n }, (_, i) => [`    - article [ref=${10 * (i + 1)}]`, `      - StaticText "Some words of my own about invented thing number ${i + 1}." [ref=${10 * (i + 1) + 1}]`]).flat()].join('\n');
  for (const order of ['date first', 'date last']) {
    const fetchFields = async (reqs) => reqs.map((r) => { const f = archiveRow(r.ref / 10, order); return { ref: r.ref, ...f, facts: { ...f.facts, origin: T, segs: undefined } }; });
    const s = createFeedSession({ site: 's', fetchFields });
    await s.read(tree(3), 0);
    assert.deepEqual(known(s.result().kept), OWN_OUT(1, 2, 3), order);
    const more = await s.read(tree(4), 1);
    assert.deepEqual(known(more.posts), OWN_OUT(4), order);
    assert.ok(!('claims' in more.posts[0]) && !('picked' in more.posts[0]));
    // two rows first, the rest one at a time: what the first reading condemned stays condemned
    const t = createFeedSession({ site: 's', fetchFields });
    await t.read(tree(2), 0);
    await t.read(tree(3), 1);
    assert.deepEqual(known(t.result().kept), OWN_OUT(1, 2, 3), order);
  }
});
