// The generic fixes of M1 step 2 (findings 2026-12-08, "public sites"), each with the wording that failed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTree } from '../lib/extract/tree.mjs';
import { CONTEXT_RE, contextKind, isEngagement, socialContext } from '../lib/extract/filters.mjs';
import { cleanAuthor } from '../lib/extract/fields.mjs';
import { postText } from '../lib/extract/post.mjs';
import { postToMarkdown } from '../lib/extract/markdown.mjs';

const tree = (lines) => parseTree(lines.join('\n'));

test('share headers: "Reposted by X" and other wording are activity headers; sentences are not', () => {
  for (const t of ['Reposted by Bluesky', 'Alice reposted', 'Alice retweeted', 'Bob boosted', 'Bob reshared this', 'Carol shared this', 'Shared by Dan', 'Gerepost door Eva', 'Gedeeld door Eva', 'Followed by Zed']) assert.ok(CONTEXT_RE.test(t), t);
  for (const t of ['I reposted this on my blog yesterday and it went well', 'Reposting is fun', 'Shared memory in Linux', 'The boost converter circuit']) assert.ok(!CONTEXT_RE.test(t), t);
  assert.equal(contextKind('Reposted by Bluesky'), 'repost');
  assert.equal(contextKind('Alice likes this'), 'social');
});

test('share header found in a block', () => {
  const b = tree(['- article [ref=1]', '  - StaticText "Reposted by Bluesky" [ref=2]', '  - StaticText "The post itself, long enough to be a post" [ref=3]']).children[0];
  const c = socialContext(b);
  assert.ok(c);
  assert.match(c.line, /^Reposted by Bluesky/);
});

test('author: a button or label that was the first link is not a name', () => {
  for (const t of ['Please reload this page', 'Sponsor @alice', 'Sponsor', 'View profile', 'View Ann Lee profile', 'Follow', 'Sign in']) assert.equal(cleanAuthor(t), null, t);
  assert.equal(cleanAuthor('Sponsored Content Inc'), 'Sponsored Content Inc');   // a name that merely starts alike is kept
  assert.equal(cleanAuthor('View Avishek Ghoshal’s profile'), 'Avishek Ghoshal');
  assert.equal(cleanAuthor('Alice Smith'), 'Alice Smith');
});

test('count and label lines are not text: "Score of 1", "0 answers", "reputation score 11", "asked", stars', () => {
  for (const t of ['Score of 1', 'Score of -3', '0 answers', '1 answer', '12 votes', 'reputation score 11', 'asked', '219 stars today', 'Built by', 'Please reload this page.', 'Sponsor @alice', 'Pinned', 'View profile']) assert.ok(isEngagement(t), t);
  for (const t of ['I got 0 answers to my question about parsing', 'The score of 1 to 0 was a surprise', 'Asked and answered in detail below']) assert.ok(!isEngagement(t), t);
});

test('post text: a relative time "4 mins ago" is not text; counters are not text', () => {
  const b = tree(['- article [ref=1]', '  - StaticText "Score of 1" [ref=2]', '  - StaticText "0 answers" [ref=3]', '  - StaticText "How do I parse a long string with a regex?" [ref=4]', '  - StaticText "4 mins ago" [ref=5]']).children[0];
  assert.equal(postText(b, null), 'How do I parse a long string with a regex?');
});

test('post text: raw HTML in a text node does not leak', () => {
  const b = tree(['- article [ref=1]', '  - StaticText "<p>Only half of our new plushies remain! We&#39;ve reinstated shipping.</p>" [ref=2]']).children[0];
  assert.equal(postText(b, null), "Only half of our new plushies remain! We've reinstated shipping.");
});

test('Markdown: the discussion link is written after the original; absent when there is none', () => {
  const p = { author: 'a', text: 't', link: 'https://out.test/x', link_kind: 'post', discussion: 'https://hn.test/item?id=1' };
  assert.match(postToMarkdown(p), /\[Original\]\(https:\/\/out\.test\/x\)\n\n\[Discussion\]\(https:\/\/hn\.test\/item\?id=1\)$/);
  assert.doesNotMatch(postToMarkdown({ ...p, discussion: undefined }), /Discussion/);
  assert.doesNotMatch(postToMarkdown({ ...p, discussion: 'javascript:alert(1)' }), /Discussion/);
});
