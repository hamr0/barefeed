import test from 'node:test';
import assert from 'node:assert/strict';
import { runInPage, skipChromium } from './page.mjs';
import { pageSignals, detectRoute, siteTitle } from '../lib/routes/detect.mjs';

const sig = (o) => ({ url: 'https://site.test/', links: [], generator: '', siteName: '', mastodonRoot: false, mastodonState: false, ...o });
const L = (type, href, title = '') => ({ type, href, title });

test('feed links: RSS, Atom and JSON Feed are all found; the comments feed is not preferred', () => {
  assert.deepEqual(detectRoute(sig({ links: [L('application/rss+xml', 'https://site.test/feed.xml', 'Site')] })), { route: 1, feedUrl: 'https://site.test/feed.xml', format: 'rss', title: 'Site', others: [] });
  assert.equal(detectRoute(sig({ links: [L('application/atom+xml', 'https://site.test/atom')] })).format, 'atom');
  assert.equal(detectRoute(sig({ links: [L('application/feed+json', 'https://site.test/feed.json')] })).format, 'json');
  const r = detectRoute(sig({ links: [L('application/rss+xml', 'https://site.test/comments.xml', 'Comments on Site'), L('application/rss+xml', 'https://site.test/posts.xml', 'Posts')] }));
  assert.equal(r.feedUrl, 'https://site.test/posts.xml');
  assert.deepEqual(r.others, ['https://site.test/comments.xml']);
});

test('no feed link, no protocol marker: a page route', () => {
  assert.deepEqual(detectRoute(sig({ links: [L('', 'https://site.test/fr'), L('application/activity+json', 'https://site.test/x')] })), { route: 'page' });
});

test('Bluesky: handle from a profile address, or the did from the page\'s at:// link; not from a feed link', () => {
  assert.deepEqual(detectRoute(sig({ url: 'https://bsky.app/profile/bsky.app', links: [L('application/rss+xml', 'https://bsky.app/profile/did:plc:z/rss')] })), { route: 2, network: 'bluesky', handle: 'bsky.app' });
  assert.deepEqual(detectRoute(sig({ url: 'https://social.example/profile/alice.example', generator: 'bskyweb' })), { route: 2, network: 'bluesky', handle: 'alice.example' });
  assert.deepEqual(detectRoute(sig({ url: 'https://bsky.app/', links: [L('', 'at://did:plc:abc123/app.bsky.actor.profile/self')] })), { route: 2, network: 'bluesky', handle: 'did:plc:abc123' });
  assert.equal(detectRoute(sig({ url: 'https://bsky.app/' })).route, 'page');   // the home page names no account
});

test('Mastodon: instance from the page markers, any instance; the profile feed link does not win', () => {
  const r = detectRoute(sig({ url: 'https://chaos.example/@alice', mastodonRoot: true, links: [L('application/rss+xml', 'https://chaos.example/@alice.rss'), L('application/activity+json', 'https://chaos.example/users/alice')] }));
  assert.deepEqual(r, { route: 2, network: 'mastodon', instance: 'chaos.example', handle: 'alice' });
  assert.deepEqual(detectRoute(sig({ url: 'https://other.example/@bob', mastodonState: true })), { route: 2, network: 'mastodon', instance: 'other.example', handle: 'bob' });
  assert.equal(detectRoute(sig({ url: 'https://blog.example/', links: [L('application/activity+json', 'https://blog.example/users/x')] })).route, 'page');   // an ActivityPub link alone is not a Mastodon API
});

test('pageSignals reads a real page: feed links resolved, Mastodon markers, generator', { skip: skipChromium }, () => {
  const html = '<!doctype html><html><head><link rel="alternate" type="application/rss+xml" title="Feed" href="/feed.xml"><link rel="alternate" href="at://did:plc:q/app.bsky.actor.profile/self"><meta name="generator" content="bskyweb"></head><body><div id="mastodon"></div></body></html>';
  const s = runInPage(html, `(${pageSignals})(document, { base: 'https://site.test/a/' })`, { base: 'https://site.test/a/' });
  assert.deepEqual(s.links.map((l) => l.href), ['https://site.test/feed.xml', 'at://did:plc:q/app.bsky.actor.profile/self']);
  assert.equal(s.generator, 'bskyweb');
  assert.equal(s.mastodonRoot, true);
  assert.equal(detectRoute(s).network, 'bluesky');
});

test('feed links: only feed types count; plain application/json is taken only when no other feed is advertised', () => {
  for (const type of ['application/json+oembed', 'application/activity+json', 'application/ld+json', 'application/rss+xml-not'])
    assert.deepEqual(detectRoute(sig({ links: [L(type, 'https://site.test/x')] })), { route: 'page' }, type);
  const wp = L('application/json', 'https://site.test/wp-json/wp/v2/posts/1', 'JSON'), rssLink = L('application/rss+xml; charset=UTF-8', 'https://site.test/feed', 'Posts');
  assert.equal(detectRoute(sig({ links: [wp, rssLink] })).feedUrl, 'https://site.test/feed');
  assert.equal(detectRoute(sig({ links: [wp, L('application/rss+xml', 'https://site.test/c', 'Comments')] })).feedUrl, wp.href, 'still ahead of a comments feed');
  assert.equal(detectRoute(sig({ links: [L('application/json', 'https://site.test/feed.json')] })).format, 'json');   // JSON Feed 1.0 was advertised this way
});

test('site title: og:site_name first, tidied and without a trailing bracketed note', () => {
  for (const [og, want] of [['Invented Gazette', 'Invented Gazette'], ['  Invented \n Gazette ', 'Invented Gazette'], ['Q (formerly Chirper)', 'Q'], ['Gazette [beta]', 'Gazette'], ['The (Old) Gazette', 'The (Old) Gazette']]) assert.equal(siteTitle(og, 'www.other.test'), want, og);
});

test('site title: else the main label of the domain with a capital; an IP address or localhost as it is', () => {
  for (const [host, want] of [['www.gazette.test', 'Gazette'], ['old.gazette.test', 'Gazette'], ['q.test', 'Q'], ['gazette.world', 'Gazette'], ['example.co.uk', 'Example'], ['news.example.com.au', 'Example'], ['192.168.1.10', '192.168.1.10'], ['[::1]', '[::1]'], ['localhost', 'localhost'], ['', '']]) assert.equal(siteTitle('', host), want, host);
  assert.equal(siteTitle('A very long tagline '.repeat(6), 'gazette.test'), 'Gazette');
  assert.equal(siteTitle('(only a note)', 'gazette.test'), 'Gazette');
});

