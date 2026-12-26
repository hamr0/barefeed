import test from 'node:test';
import assert from 'node:assert/strict';
import { pickLink, pickDiscussion, pickAuthor, pickTime, relativeTime, buildDomPost } from '../lib/extract/dom-post.mjs';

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
