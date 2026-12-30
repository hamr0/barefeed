import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMarkdown, postToMarkdown } from '../lib/extract/markdown.mjs';
import { compose, linesOf } from '../lib/extract/rich.mjs';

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

// pages put text, quotes and lists straight into a <ul>: a list still holds items only
test('card blocks: what a page puts straight into a list becomes an item of its own', () => {
  const ul = { id: 1, k: 'ul', block: true };
  const seg = (t, ...path) => ({ t, path: [ul, ...path] });
  const segs = [
    seg('loose line'),
    seg('nested list', { id: 2, k: 'ul', block: true }, { id: 3, k: 'li', block: true }),
    seg('quoted', { id: 4, k: 'quote', block: true }),
    seg('an item', { id: 5, k: 'li', block: true }),
  ];
  const blocks = compose(segs, new Set(segs), () => false);
  assert.equal(linesOf(blocks), 'loose line\nnested list\nquoted\nan item');
  assert.ok(blocks[0].items.every(Array.isArray));
});

test('card blocks: a counter set in two elements goes as a whole; a sentence that starts with one stays', () => {
  const p = (id, t, sp = false) => ({ t, sp, path: [{ id, block: true, k: 'p' }] });
  const inner = (t, id) => ({ t, sp: true, path: [{ id, block: true }] });
  const segs = [p(1, 'A post about something'), inner('88', 2), inner('reactions', 2), p(3, '5'), p(3, 'comments were enough to decide it.', true)];
  const kept = new Set(segs.filter((s) => !/^\d+$/.test(s.t) || s.path[0].id === 3));
  assert.equal(linesOf(compose(segs, kept, (t) => /^\d+$/.test(t))), 'A post about something\n5 comments were enough to decide it.');
});

test('card blocks: a link that is only a counter goes, though the number and the word are on lines of their own', () => {
  const box = { id: 1, block: true }, a = (id) => ({ id, k: 'a', href: `https://example.test/${id}`, block: true });
  const own = (id) => ({ id, block: true });
  const segs = [
    { t: 'A post about something', path: [own(9)] },
    { t: '49', path: [box, a(2)] }, { t: 'comments', path: [box, a(2), own(3)] },
    { t: 'Comments', path: [box, a(4)] }, { t: 'on the harbour plan', path: [box, a(4), own(5)] },
    { t: 'comments', path: [box, a(6)] },   // no number beside it: not known to be a counter's label
    // in running text the link is part of its sentence
    { t: 'The thread drew', path: [{ id: 7, k: 'p', block: true }] }, { t: '88', sp: true, path: [{ id: 7, k: 'p', block: true }, a(8)] },
    { t: 'comments', sp: true, br: true, path: [{ id: 7, k: 'p', block: true }, a(8)] },
  ];
  const kept = new Set(segs.filter((s) => !/^\d+$/.test(s.t) || s.path[0].k === 'p'));
  assert.equal(linesOf(compose(segs, kept, (t) => /^\d+$/.test(t))), 'A post about something\nComments\non the harbour plan\ncomments\nThe thread drew\n88\ncomments');
});

test('card blocks: a counter link among other words on its line stays in the sentence, in a list item or heading too', () => {
  const li = [{ id: 1, k: 'ul', block: true }, { id: 2, k: 'li', block: true }], h = [{ id: 3, k: 'h', block: true }], div = [{ id: 4, block: true }];
  const link = (at, id) => [...at, { id, k: 'a', href: `https://example.test/${id}` }];
  for (const [what, at] of [['list item', li], ['heading', h], ['plain line', div]]) {
    const segs = [{ t: 'The thread drew', path: at }, { t: '300 replies', sp: true, path: link(at, 9) }, { t: 'in one busy night', sp: true, path: at }];
    // the reader's line filters call the link's words chrome, or do not
    for (const chrome of [(t) => /^\d+ replies$/.test(t), () => false]) {
      const kept = new Set(segs.filter((s) => !chrome(s.t)));
      assert.equal(linesOf(compose(segs, kept, chrome)), 'The thread drew 300 replies in one busy night', what);
    }
  }
  // alone on its line it is a counter, in a list item too
  const segs = [{ t: 'A post about something', path: div }, { t: '300 replies', path: link(li, 9) }];
  assert.equal(linesOf(compose(segs, new Set([segs[0]]), (t) => /^\d+ replies$/.test(t))), 'A post about something');
});

test('card blocks: a counter word on a line of its own goes when its number stood before it; in running text, code or a list item with other words it stays', () => {
  const own = (id, k) => ({ id, block: true, ...(k ? { k } : {}) });
  const read = (...rest) => {
    const segs = [{ t: 'A post about something', path: [own(1)] }, ...rest];
    return linesOf(compose(segs, new Set(segs.filter((s) => !s.sr && !/^\d+$/.test(s.t))), (t) => /^\d+$/.test(t)));
  };
  const pair = (word, ...path) => [{ t: '12', path: [own(2)] }, { t: word, path }];
  assert.equal(read(...pair('votes', own(3))), 'A post about something');
  assert.equal(read({ t: '12', path: [own(2)] }, { t: 'a hidden copy', sr: true, path: [own(4)] }, { t: 'reactions', path: [own(3)] }), 'A post about something');
  const list = [own(5, 'ul'), own(6, 'li')];
  assert.equal(read({ t: '12', path: [...list, own(7)] }, { t: 'points', path: [...list, own(8)] }), 'A post about something', 'the two alone in a list item');
  for (const k of ['p', 'quote', 'pre', 'h']) assert.match(read(...pair('votes', own(3, k))), /\nvotes$/, k);
  assert.match(read({ t: 'Still counting', path: [...list, own(9)] }, { t: '12', path: [...list, own(7)] }, { t: 'votes', path: [...list, own(8)] }), /\nvotes$/, 'a list item that says more');
  assert.match(read({ t: 'Comments', path: [own(3)] }), /\nComments$/, 'no number before it');
});
