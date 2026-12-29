import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTree } from '../lib/extract/tree.mjs';
import { cleanAuthor, relTime, imageKey, dedupeImages, splitPictures, safeUrl, TIME_LINE } from '../lib/extract/fields.mjs';
import { urnToLink, urnsIn } from '../lib/extract/page-fields.mjs';
import { createFeedSession } from '../lib/extract/index.mjs';
import { listItems, fieldsWith } from './helpers.mjs';

test('author: "View X’s profile" labels are reduced to the bare name; plain, null and prefixed names', () => {
  assert.equal(cleanAuthor('View Testa Sampleson’s profile'), 'Testa Sampleson');
  assert.equal(cleanAuthor("View Jane O'Neil's profile"), "Jane O'Neil");
  assert.equal(cleanAuthor('Plain Name'), 'Plain Name');
  assert.equal(cleanAuthor(null), null);
  for (const [a, e] of [['View company: Acme BV', 'Acme BV'], ['View page: Foo', 'Foo'], ['Bekijk bedrijf: Bar', 'Bar'], ['Premium Bob', 'Premium Bob']]) assert.equal(cleanAuthor(a), e, a);
});

test('author: degree, following and badge suffixes are stripped', () => {
  for (const [a, e] of [['Jane Doe • 1st', 'Jane Doe'], ['Jane Doe • 3rd+', 'Jane Doe'], ['Jane Doe · 2nd', 'Jane Doe'], ['Jane Doe • Following', 'Jane Doe'], ['Jane Doe Verified', 'Jane Doe'], ['Jane Doe Premium • 1st', 'Jane Doe'], ['View Jane Doe’s profile', 'Jane Doe']]) assert.equal(cleanAuthor(a), e, a);
});

test('author: a name ending in "reposted" is never an author', () => {
  assert.equal(cleanAuthor('Airways Magazine reposted'), null);
  assert.equal(cleanAuthor('Jan heeft gerepost'), null);
  assert.equal(cleanAuthor('Benjamin'), 'Benjamin');
});

test('author: the page-side name is cleaned on its way into the post', async () => {
  const s = createFeedSession({ site: 'x', fetchFields: fieldsWith(() => ({ author: 'View Testa Sampleson’s profile' })) });
  const { posts } = await s.read(['- list [ref=1]', ...listItems(10, 3, 'P')].join('\n'));
  assert.equal(posts[0].author, 'Testa Sampleson');
});

test('relTime: short link names, month-day forms, future day -> last year', () => {
  const b = (name, role = 'link') => parseTree(`- article [ref=1]\n  - ${role} "${name}" [ref=2]`);
  assert.ok(Math.abs(Date.now() - 9 * 3600e3 - Date.parse(relTime(b('9h')).approx)) < 5000);
  assert.ok(relTime(b('3d')));
  assert.equal(relTime(b('5 comments')), null);
  const d = Date.parse(relTime(b('Dec 5')).approx), d2 = Date.parse(relTime(b('5 dec.')).approx);
  assert.equal(d, d2); assert.ok(d <= Date.now());
  assert.ok(Date.parse(relTime(b('Dec 31')).approx) <= Date.now());
  assert.equal(relTime(b('2d • Edited', 'StaticText')).text, '2d • Edited');
  assert.equal(relTime(b('2d • Edited', 'link')), null);   // links must be the time alone
});

test('pictures: same picture in two sizes collapses to the original; document pages stay apart; stills leave the pictures', () => {
  const a = 'https://preview.redd.it/slug-v0-lvs7m2yuka6i1.jpeg?width=1080&crop=smart', b = 'https://i.redd.it/lvs7m2yuka6i1.jpeg';
  assert.notEqual(imageKey(a), imageKey('https://i.redd.it/other-v0-zzzzzzzzzz.jpeg'));
  assert.deepEqual(dedupeImages([a, b]), [b]);
  const p1 = 'https://media.licdn.com/feedshare-document-images_480/x/1/12345678', p2 = 'https://media.licdn.com/feedshare-document-images_480/x/2/12345678';
  assert.equal(dedupeImages([p1, p2]).length, 2);
  const s = splitPictures(['https://a.b/img/abcdefgh12.jpg', 'https://a.b/img/qrstuvwx34.jpg'], ['https://a.b/img/abcdefgh12.jpg?x=1']);
  assert.deepEqual(s.images, ['https://a.b/img/qrstuvwx34.jpg']);
  assert.deepEqual(s.stills, ['https://a.b/img/abcdefgh12.jpg?x=1']);
  // the largest variant wins: no width asked (the original), else the widest
  const w = (n) => `https://preview.redd.it/slug-v0-lvs7m2yuka6i1.jpeg?width=${n}&crop=smart&s=x${n}`;
  assert.deepEqual(dedupeImages([w(320), w(1080), w(640)]), [w(1080)]);
  assert.deepEqual(dedupeImages([w(1080), 'https://preview.redd.it/slug-v0-lvs7m2yuka6i1.jpeg?auto=webp&s=y']), ['https://preview.redd.it/slug-v0-lvs7m2yuka6i1.jpeg?auto=webp&s=y']);
  assert.equal(imageKey('not a url'), 'not a url');
});

test('LinkedIn hint: share/activity/ugcPost urns map to /feed/update/<urn>/, others do not', () => {
  assert.equal(urnToLink('urn:li:activity:7123456789012345678', 'https://www.example.com'), 'https://www.example.com/feed/update/urn:li:activity:7123456789012345678/');
  assert.equal(urnToLink('urn:li:share:7123456789012345678', 'https://a.b'), 'https://a.b/feed/update/urn:li:share:7123456789012345678/');
  assert.equal(urnToLink('urn:li:ugcPost:7123456789012345678', 'https://a.b'), 'https://a.b/feed/update/urn:li:ugcPost:7123456789012345678/');
  assert.equal(urnToLink('urn:li:member:123456789', 'https://a.b'), null);
  assert.equal(urnToLink('urn:li:activity:123', 'https://a.b'), null);
});

test('LinkedIn hint: urns are found in plain, URI-encoded and JSON-ish values; bad input does not throw', () => {
  assert.deepEqual(urnsIn('urn:li:activity:7123456789012345678'), ['urn:li:activity:7123456789012345678']);
  assert.deepEqual(urnsIn('urn%3Ali%3Ashare%3A7123456789012345678'), ['urn:li:share:7123456789012345678']);
  assert.deepEqual(urnsIn('{"id":"urn:li:fsd_update:(urn:li:activity:7123456789012345678,FEED)"}'), ['urn:li:activity:7123456789012345678']);
  assert.deepEqual(urnsIn('urn:li:activity:12'), []);
  assert.deepEqual(urnsIn('%E0%A4%A urn:x:Y:123456'), ['urn:x:Y:123456']);
  assert.deepEqual(urnsIn(null), []);
});

test('link: post link wins over author link; author link is marked as such; none stays null', async () => {
  const s = createFeedSession({ site: 'x', fetchFields: fieldsWith((r) => ({ 10: { link: 'https://x/p/1', authorHref: 'https://x/u/1' }, 20: { authorHref: 'https://x/u/2' } }[r.ref] || {})) });
  const { posts } = await s.read(['- list [ref=1]', ...listItems(10, 3, 'P')].join('\n'));
  assert.deepEqual(posts.map((p) => [p.link, p.link_kind]), [['https://x/p/1', 'post'], ['https://x/u/2', 'author'], [null, null]]);
});

test('safeUrl: http(s) only, as the normalized href; relative against a base only when one is given; anything else null', () => {
  assert.equal(safeUrl('https://a.test/x?y=1#z'), 'https://a.test/x?y=1#z');
  assert.equal(safeUrl('HTTP://A.test'), 'http://a.test/');
  assert.equal(safeUrl('/p/1', 'https://a.test/dir/'), 'https://a.test/p/1');
  assert.equal(safeUrl('/p/1'), null, 'relative without a base');
  assert.equal(safeUrl('', 'https://a.test/dir/'), 'https://a.test/dir/', 'empty resolves to the base');
  for (const v of ['javascript:alert(1)', 'data:text/html,x', 'blob:https://a.test/1', 'ftp://a.test/', 'mailto:a@b.test', 'http://[bad', 'not a url', '', null, undefined, 5]) assert.equal(safeUrl(v), null, String(v));
  assert.equal(safeUrl(new URL('https://a.test/o')), 'https://a.test/o', 'a URL object is read as its string');
});

test('a time or reading time with a mark or a note after it is still a time line; a sentence that starts with one is not', () => {
  for (const t of ['4 min lezen', '10 min. leestijd', '3 min read more', '3h ago*', '5d (edited)', '2h ago by editor', '1d ago, edited', '2 h - updated', '2 uur geleden door Sam', '5d edited', '3h • Edited', '3 min read', '19m']) assert.match(t, TIME_LINE, t);
  for (const t of ['3 hrs ago I went to the harbour', '2 h ago by the time we got home', '3 min read more of this below', '4 min lezen is genoeg voor vandaag', '5 d updated the map', '2 h - updated the whole plan', '3 hrs a day of practice', '1d ago, edited the film myself', '2 m by 3 m', '10 min. later we left', '3h ago*, then nothing']) assert.doesNotMatch(t, TIME_LINE, t);
});
