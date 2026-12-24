// Routes 1 and 2: feed text and public API data -> the common post shape. Small inline samples, plus the cached public samples
// of the POCs (poc/combined/out, poc/protocol/out; gitignored) when they are there. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFeed, fetchFeed } from '../lib/routes/rss.mjs';
import { htmlToText } from '../lib/routes/text.mjs';
import { mapBlueskyFeed } from '../lib/routes/bluesky.mjs';
import { mapStatuses } from '../lib/routes/mastodon.mjs';
import { mergeByTime } from '../lib/routes/merge.mjs';
import { toMarkdown } from '../lib/extract/markdown.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const cached = (rel) => { const f = ROOT + rel; return fs.existsSync(f) ? f : null; };
const skipIfMissing = (rel) => (cached(rel) ? false : `cached sample missing: ${rel} (gitignored POC output)`);

test('text: tags and entities become text; HTML that was entity-encoded in XML does not leak', () => {
  assert.equal(htmlToText('<p>Hello &amp; <b>world</b></p><p>Second</p>'), 'Hello & world\nSecond');
  assert.equal(htmlToText('&lt;p&gt;Only half of our plushies &amp;amp; more&lt;/p&gt;'), 'Only half of our plushies & more');
  assert.equal(htmlToText('It&#39;s &#x41; &hellip;'), 'It\'s A …');
  assert.equal(htmlToText('a<br>b<script>alert(1)</script>c'), 'a\nbc');
});

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Site News</title>
<item><title><![CDATA[First &amp; best]]></title><link>https://site.test/1</link><pubDate>Tue, 08 Dec 2026 12:17:00 +0100</pubDate><description><![CDATA[<p>Body <b>text</b></p>]]></description><enclosure url="https://site.test/a.mp3" type="audio/mpeg"/><media:thumbnail url="https://site.test/t.jpg"/></item>
<item><title>Second</title><link>https://site.test/2</link><dc:creator>Ann</dc:creator><dc:date>2026-12-08T10:00:00Z</dc:date><description>&lt;p&gt;Escaped &lt;i&gt;html&lt;/i&gt;&lt;/p&gt;</description><enclosure url="https://site.test/e.jpg" type="image/jpeg"/></item></channel></rss>`;
test('RSS 2.0: author falls back to the feed title; audio enclosures are not pictures; no raw HTML', () => {
  const [a, b] = parseFeed(RSS, 'site');
  assert.equal(a.author, 'Site News');
  assert.equal(a.time, '2026-12-08T11:17:00.000Z');
  assert.equal(a.text, 'First &amp; best\nBody text'.replace('&amp;', '&'));
  assert.deepEqual(a.images, ['https://site.test/t.jpg']);
  assert.equal(a.link, 'https://site.test/1');
  assert.equal(b.author, 'Ann');
  assert.equal(b.text, 'Second\nEscaped html');
  assert.deepEqual(b.images, ['https://site.test/e.jpg']);
});

test('Atom: alternate link, published time, author name, media thumbnail', () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><title>Chan</title><entry><title>Vid</title><link rel="alternate" href="https://yt.test/watch?v=1"/><published>2026-12-08T09:00:00+00:00</published><author><name>NASA</name></author><media:group><media:thumbnail url="https://i.test/1.jpg"/><media:description>Desc here</media:description></media:group></entry></feed>`;
  const [p] = parseFeed(atom, 'yt');
  assert.equal(p.author, 'NASA');
  assert.equal(p.link, 'https://yt.test/watch?v=1');
  assert.equal(p.time, '2026-12-08T09:00:00.000Z');
  assert.deepEqual(p.images, ['https://i.test/1.jpg']);
  assert.equal(p.text, 'Vid\nDesc here');
});

test('JSON Feed', () => {
  const j = JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'J', items: [{ id: '1', url: 'https://j.test/1', title: 'T', content_text: 'x', summary: 'Sum', date_published: '2026-12-08T08:00:00Z', image: 'https://j.test/i.png', authors: [{ name: 'Jo' }] }] });
  const [p] = parseFeed(j, 'j');
  assert.deepEqual([p.author, p.time, p.text, p.link, p.images], ['Jo', '2026-12-08T08:00:00.000Z', 'T\nSum', 'https://j.test/1', ['https://j.test/i.png']]);
  assert.throws(() => parseFeed('<html></html>', 'x'), /not a feed/);
});

test('cached NOS feed: every item has author, time, text, picture, link; Markdown is clean', { skip: skipIfMissing('poc/combined/out/rss-nos.xml') }, () => {
  const posts = parseFeed(fs.readFileSync(cached('poc/combined/out/rss-nos.xml'), 'utf8'), 'nos');
  assert.ok(posts.length >= 10);
  for (const p of posts) { assert.ok(p.author && p.time && p.text && p.link && p.images.length, JSON.stringify(p).slice(0, 200)); assert.doesNotMatch(p.text, /<\/?[a-z]+[^>]*>/i); }
});

const bsky = (extra = {}) => ({ post: { uri: 'at://did:plc:x/app.bsky.feed.post/3abc', author: { handle: 'alice.test', displayName: 'Alice' }, record: { text: 'hi', createdAt: '2026-12-08T07:42:00.000Z' }, embed: { $type: 'app.bsky.embed.images#view', images: [{ fullsize: 'https://cdn.test/f.jpg' }] } }, ...extra });
test('Bluesky: post shape; reposts flagged; video still links to the post', () => {
  const [p, r, v] = mapBlueskyFeed({ feed: [bsky(), bsky({ reason: { $type: 'app.bsky.feed.defs#reasonRepost', by: { handle: 'b' } } }), { post: { ...bsky().post, embed: { $type: 'app.bsky.embed.video#view', thumbnail: 'https://cdn.test/s.jpg' } } }] });
  assert.deepEqual([p.author, p.link, p.images, p.is_repost, p.route], ['Alice', 'https://bsky.app/profile/alice.test/post/3abc', ['https://cdn.test/f.jpg'], false, undefined]);
  assert.equal(r.is_repost, true);
  assert.deepEqual(v.videos, [{ poster: 'https://cdn.test/s.jpg', link: 'https://bsky.app/profile/alice.test/post/3abc' }]);
});

const masto = (o = {}) => ({ id: '1', created_at: '2026-12-08T11:48:00.000Z', content: '<p>Hello &amp; <a href="x">link</a></p>', url: 'https://m.test/@a/1', account: { display_name: 'Ann', acct: 'a' }, media_attachments: [{ type: 'image', url: 'https://m.test/i.png' }, { type: 'video', preview_url: 'https://m.test/v.png' }], ...o });
test('Mastodon: HTML content becomes text; a boost is the original post, flagged', () => {
  const [p, b] = mapStatuses([masto(), { id: '2', content: '', reblog: masto({ url: 'https://m.test/@o/9', account: { display_name: '', acct: 'o' } }), account: { acct: 'a' } }]);
  assert.equal(p.text, 'Hello & link');
  assert.deepEqual(p.images, ['https://m.test/i.png']);
  assert.deepEqual(p.videos, [{ poster: 'https://m.test/v.png', link: 'https://m.test/@a/1' }]);
  assert.equal(b.is_repost, true);
  assert.equal(b.author, 'o');
  assert.equal(b.link, 'https://m.test/@o/9');
});

test('merge: newest first across accounts, reposts dropped by default and counted', () => {
  const mk = (time, is_repost = false) => ({ time, is_repost, text: time });
  const r = mergeByTime([[mk('2026-12-08T10:00:00Z'), mk('2026-12-06T10:00:00Z', true)], [mk('2026-12-08T12:00:00Z'), mk(null)]]);
  assert.deepEqual(r.posts.map((p) => p.time), ['2026-12-08T12:00:00Z', '2026-12-08T10:00:00Z', null]);
  assert.equal(r.reposts, 1);
  assert.equal(mergeByTime([[mk('2026-12-06T10:00:00Z', true)]], { keepReposts: true }).posts.length, 1);
});

test('cached Bluesky and Mastodon samples map without UI text or empty fields', { skip: skipIfMissing('poc/protocol/out/bluesky-bsky.app-api.json') }, () => {
  const dir = ROOT + 'poc/protocol/out/';
  const b = mapBlueskyFeed(JSON.parse(fs.readFileSync(dir + 'bluesky-bsky.app-api.json', 'utf8')));
  assert.ok(b.length > 5 && b.every((p) => p.author && p.time && p.link.startsWith('https://bsky.app/profile/')));
  const mf = fs.readdirSync(dir).filter((f) => f.startsWith('mastodon-') && f.endsWith('-api.json'));
  const m = mf.flatMap((f) => mapStatuses(JSON.parse(fs.readFileSync(dir + f, 'utf8'))));
  assert.ok(m.length > 20 && m.every((p) => p.author && p.time && p.link.startsWith('https://')));
  assert.ok(m.every((p) => !/<\/?[a-z]+[^>]*>/i.test(p.text)));
  assert.match(toMarkdown(m.slice(0, 3)), /\[Original\]\(https:/);
});

test('JSON that is no JSON Feed (no list of items) is not a feed; an empty list is an empty feed', () => {
  assert.throws(() => parseFeed('{"id":1,"title":{"rendered":"A page"}}', 'x'), /not a feed/);
  assert.deepEqual(parseFeed('{"version":"https://jsonfeed.org/version/1.1","title":"J","items":[]}', 'x'), []);
});

// The feed is decoded as it says it is written: a byte-order mark, else the answer's charset, else the XML declaration, else UTF-8
const WORD = 'Caf\u00e9 \u00e0 l\u2019\u00e9t\u00e9';
const xmlOf = (encoding, title) => `<?xml version="1.0"${encoding ? ` encoding="${encoding}"` : ''}?><rss version="2.0"><channel><title>Site</title><item><title>${title}</title><link>https://site.test/1</link></item></channel></rss>`;
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));   // ISO-8859-1: one byte per code point below 256
const utf8 = (s) => new TextEncoder().encode(s);
const utf16 = (s) => new Uint8Array(Buffer.from('\ufeff' + s, 'utf16le'));
const title = async (bytes, type) => (await fetchFeed('https://site.test/feed', 'x', { fetch: async () => new Response(bytes, { headers: type ? { 'content-type': type } : {} }) }))[0].text;
test('feed text is decoded by byte-order mark, charset of the answer, XML declaration, else UTF-8', async () => {
  const L1 = 'Caf\u00e9 \u00e0 la mer';
  assert.equal(await title(latin(xmlOf('ISO-8859-1', L1))), L1, 'the declaration');
  assert.equal(await title(latin(xmlOf(null, L1)), 'text/xml; charset="ISO-8859-1"'), L1, 'the charset of the answer');
  assert.equal(await title(utf8(xmlOf('ISO-8859-1', WORD)), 'application/rss+xml; charset=utf-8'), WORD, 'the answer before the declaration');
  assert.equal(await title(utf8('\ufeff' + xmlOf('ISO-8859-1', WORD)), 'text/xml; charset=iso-8859-1'), WORD, 'the mark before both');
  assert.equal(await title(utf16(xmlOf('UTF-16', WORD)), 'text/xml; charset=iso-8859-1'), WORD, 'a UTF-16 mark');
  assert.equal(await title(utf8(xmlOf(null, WORD))), WORD, 'nothing said');
  assert.equal(await title(utf8(xmlOf('x-invented', WORD))), WORD, 'an unknown label in the declaration');
  assert.equal(await title(utf8(xmlOf(null, WORD)), 'text/xml; charset=x-invented'), WORD, 'an unknown label in the answer');
});
