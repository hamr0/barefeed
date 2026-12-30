// The generic fixes of M1 step 2 (findings 2026-12-08, "public sites"), each with the wording that failed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTree } from '../lib/extract/tree.mjs';
import { CONTEXT_RE, contextKind, isEngagement, socialContext } from '../lib/extract/filters.mjs';
import { cleanAuthor } from '../lib/extract/fields.mjs';
import { postText, buildDraft } from '../lib/extract/post.mjs';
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
  assert.equal(cleanAuthor('View Testa Sampleson’s profile'), 'Testa Sampleson');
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

test('post text: from the page pieces, a heading gives its linked words only when the tree kept its name but no text below it', () => {
  const b = tree(['- article [ref=1]', '  - heading "Invented title" [ref=2]', '    - StaticText "Invented title" [ref=3]', '  - heading "Another invented title" [ref=4]', '  - heading [ref=5]', '  - heading "Card label" [ref=6]']).children[0];
  const link = [{ k: 'a' }];
  const segs = [{ t: 'Invented title', head: '2', path: link }, { t: 'Another invented title', head: '4', path: link }, { t: 'Hidden words', head: '4', path: link, sr: true },
    { t: 'Words that reach the tree by another way', head: '5', path: link }, { t: 'Card label', head: '6', path: [{ k: 'h' }] }];
  assert.equal(postText(b, null, null, segs), 'Invented title\nAnother invented title');
  assert.equal(postText(b, null), 'Invented title');   // no page pieces (a saved run replayed without them): the tree's leaf still counts
});

test('Markdown: the discussion link is written after the original; absent when there is none', () => {
  const p = { author: 'a', text: 't', link: 'https://out.test/x', link_kind: 'post', discussion: 'https://hn.test/item?id=1' };
  assert.match(postToMarkdown(p), /\[Original\]\(https:\/\/out\.test\/x\)\n\n\[Discussion\]\(https:\/\/hn\.test\/item\?id=1\)$/);
  assert.doesNotMatch(postToMarkdown({ ...p, discussion: undefined }), /Discussion/);
  assert.doesNotMatch(postToMarkdown({ ...p, discussion: 'javascript:alert(1)' }), /Discussion/);
});

// An account named in the same line as the verb heads a post: nothing but that name comes before it, and it is no heading.
// The same words further down, or as a title, are the post's own.
test('share headers: a headline or a sentence of the post that ends in a verb is not a header; a named header that opens the post is', () => {
  const block = (...lines) => tree(['- article [ref=1]', ...lines]).children[0];
  const body = '  - StaticText "Body of the invented post, long enough to be a post" [ref=9]';
  for (const [what, lines] of [
    ['a title heading with text', ['  - heading "UK economy boosted" [ref=2]', '    - StaticText "UK economy boosted" [ref=3]', body]],
    ['a title heading that is only a link', ['  - heading "The schedule is as follows" [ref=2]', body]],
    ['a linked title heading', ['  - heading "Exports boosted" [ref=2]', '    - link "Exports boosted" [ref=3]', body]],
    ['a sentence below the title', ['  - heading "Invented title" [ref=2]', '  - StaticText "The schedule is as follows" [ref=3]', body]],
    ['a sentence below the author and a first paragraph', ['  - link "Invented Writer" [ref=2]', body, '  - StaticText "The schedule is as follows" [ref=3]']],
  ]) assert.equal(socialContext(block(...lines)), null, what);
  for (const [what, lines] of [
    ['a link that is the whole line', ['  - link "Invented Person reposted" [ref=2]', body]],
    ['plain text that opens the post', ['  - StaticText "Jan heeft gerepost" [ref=2]', body]],
    ['the name linked first, then the line', ['  - link "Ann Invented" [ref=2]', '  - StaticText "Ann Invented likes this" [ref=3]', body]],
    ['a bare verb after the linked name, below a hidden card label', ['  - heading "Feed post" [ref=2]', '  - link "Ann Invented" [ref=3]', '  - StaticText "celebrates this" [ref=4]', body]],
  ]) assert.ok(socialContext(block(...lines)), what);
});

test('post text: a counter word alone with its number is no text; beside other words, or in running text, it stays', () => {
  const text = (...lines) => postText(tree(['- article [ref=1]', '  - StaticText "Invented title of a post" [ref=2]', ...lines]).children[0], null);
  const pair = (role) => [`  - ${role} [ref=3]`, '    - StaticText "12" [ref=4]', '    - StaticText "votes" [ref=5]'];
  assert.equal(text(...pair('generic')), 'Invented title of a post');
  for (const role of ['paragraph', 'blockquote', 'code']) assert.equal(text(...pair(role)), 'Invented title of a post\nvotes', role);
  assert.equal(text(...pair('generic'), '    - StaticText "were cast" [ref=6]'), 'Invented title of a post\nvotes\nwere cast');
});

test('post text: an age in whole words, alone in its element, goes only where the post has an exact time', () => {
  const block = tree(['- article [ref=1]', '  - StaticText "Invented title of a post" [ref=2]', '  - time [ref=3]', '    - StaticText "16 hours ago" [ref=4]', '  - paragraph [ref=5]', '    - StaticText "2 days ago" [ref=6]', '  - generic [ref=7]', '    - StaticText "We left" [ref=8]', '    - StaticText "3 years ago" [ref=9]']).children[0];
  const draft = (time) => buildDraft(block, { time }, null, {}).text;
  assert.equal(draft('2026-07-02T10:00:00Z'), 'Invented title of a post\n2 days ago\nWe left\n3 years ago');
  assert.equal(draft(null), 'Invented title of a post\n16 hours ago\n2 days ago\nWe left\n3 years ago');
});
