import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMarkdown, postToMarkdown } from '../lib/extract/markdown.mjs';

const post = { author: 'Jane *Doe*', time: '2026-12-08T07:56:31.771Z', text: 'First line\n# not a heading\n- not a list', images: ['https://a.b/i.jpg'], videos: [{ poster: 'https://a.b/v.jpg', link: 'https://a.b/p/1' }], link: 'https://a.b/p/1', link_kind: 'post' };

test('markdown: author, time, text, pictures, link, in that order; markdown characters in content are escaped', () => {
  const md = postToMarkdown(post);
  assert.equal(md, ['## Jane \\*Doe\\* · 2026-12-08 07:56 UTC', 'First line\n\n\\# not a heading\n\n\\- not a list', '[![video](https://a.b/v.jpg)](https://a.b/p/1)\n![](https://a.b/i.jpg)', '[Original](https://a.b/p/1)'].join('\n\n'));
});
test('markdown: relative time text when there is no exact time; author-only link is labelled; no author -> Unknown', () => {
  assert.match(postToMarkdown({ text: 'x', time_text: { text: '5h' }, link: 'https://a.b/u', link_kind: 'author' }), /^## Unknown · 5h\n\nx\n\n\[Author\]\(https:\/\/a\.b\/u\)$/);
});
test('markdown: only http(s) URLs are emitted; parentheses and spaces cannot break out of a link', () => {
  const md = postToMarkdown({ author: 'A', text: 't', images: ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'https://a.b/x (1).jpg'], link: 'javascript:alert(1)' });
  assert.doesNotMatch(md, /javascript|data:/);
  assert.match(md, /!\[\]\(https:\/\/a\.b\/x%20%281%29\.jpg\)/);
});
test('markdown: posts are separated by a rule; no posts -> empty string', () => {
  assert.equal(toMarkdown([]), '');
  assert.equal(toMarkdown([{ author: 'A', text: 'one' }, { author: 'B', text: 'two' }]), '## A\n\none\n\n---\n\n## B\n\ntwo\n');
});
