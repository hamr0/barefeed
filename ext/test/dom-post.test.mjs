import test from 'node:test';
import assert from 'node:assert/strict';
import { pickLink, pickDiscussion, pickAuthor, pickTime, relativeTime, buildDomPost } from '../lib/extract/dom-post.mjs';
import { domRoute } from '../lib/extract/pipeline.mjs';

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

// invented rows of one list: a post that stands twice on the page, the second time in other words
test('domRoute: one post standing twice with different words keeps its own address both times it is read', () => {
  const st = (n) => `${T}/story/${n}`, headed = (n, title, ...more) => ({ fields: { images: [], posters: [], time: null, headLink: st(n), facts: { anchors: [a(title, st(n), { heading: true })], segs: [title, ...more].map((t, b) => ({ t, b })), dates: [] } } });
  const social = (n, body) => ({ fields: { images: [], posters: [], time: null, link: `${T}/ann/${n}`, author: 'ann', facts: { anchors: [a('ann', `${T}/ann`), a('2h', `${T}/ann/${n}`)], segs: ['ann', '2h', body].map((t, b) => ({ t, b })), dates: [] } } });
  const links = (items) => domRoute('s', { items }, T).posts.map((p) => [p.link_kind, p.link]);
  const front = [headed(1, 'Harbour bridge to close for a month', 'Top story of the morning'), headed(2, 'Ferry timetable changes from spring'), headed(1, 'Harbour bridge to close for a month', 'Most read this week')];
  assert.deepEqual(links(front), [1, 2].map((n) => ['post', st(n)]));
  const feed = [social(1, 'We are closing the slipway for repairs from Monday until further notice, use the north one.'), social(2, 'The tide tables for spring are up on the board now.'), social(1, 'We are closing the slipway for repairs from… Show more')];
  assert.deepEqual(links(feed), [1, 2].map((n) => ['post', `${T}/ann/${n}`]));
});
