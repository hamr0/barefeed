// What a read post becomes in the paper (lib/paper/story.mjs). All text is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDomPost } from '../lib/extract/dom-post.mjs';
import { plainBlocks, tidy, isFurniture, headline, linksOf, toStory, isEmpty, probesOf, isArticlePage, isFull, opensAsArticle, webUrl, siteOf, POST_MAX } from '../lib/paper/story.mjs';

const PAGE = 'https://news.example/front';
const p = (text) => ({ t: 'p', text });
const texts = (blocks) => blocks.map((b) => b.text);
const post = (n, o = {}) => ({ text: `A headline about matter number ${n} in the town\nSome short words.`, link: `https://news.example/s/${n}`, link_kind: 'post', headlines: 1, images: [], videos: [], ...o });
const article = (chars, o = {}) => ({ blocks: [{ tag: 'h1', text: 'The invented title' }, { tag: 'p', text: 'x'.repeat(chars) }], images: [], ...o });
const link = (href, words) => ({ k: 'a', href, c: [words] });
const about = { id: 's1', source: 'Gazette', pageHost: 'news.example' };

test('furniture: times, counters, handles and buttons; a sentence that holds such a word stays', () => {
  for (const line of ['3h', '1 day ago', 'an hour ago', '1/2', '12 / 30', '@ann', '@ann@social.example', 'Site search', 'Expand this post', 'Show more', 'Translate post', 'Load more comments', 'Share', 'upvotes', 'downvotes',
    'Jul 6', 'Dec 27 (1 hour ago)', 'Jul 6 (3 days ago)', '6 July 2026', 'December 27th, 2026', 'Tue, Jul 6', '4 comments Jul 2', '1,204 points', '3k views']) assert.ok(isFurniture(line), line);
  for (const line of ['It was 3 days ago.', 'We share the harbour', 'Read more books, she said', 'Half is 1/2 of it', 'Search parties went out at dawn', 'upvotes helped a lot', 'May 5 boats sail?', 'March on, she said', '40 comments were unkind', 'Jul 6 was the day']) assert.ok(!isFurniture(line), line);
});

test('leftover lines of a post: a label that comes back, and under a headline the section or a name with a date', () => {
  assert.deepEqual(texts(tidy(['Picture Agency', 'The boats came in.', 'Picture Agency', 'Yes.', 'Yes.'].map(p))), ['The boats came in.', 'Yes.', 'Yes.']);
  assert.deepEqual(texts(tidy(['Fares rise again in the spring.', 'Ann Leeson 12/22/2026', 'North & South'].map(p), { title: 'T' })), ['Fares rise again in the spring.']);
  assert.deepEqual(texts(tidy([p('World')])), ['World'], 'a post of one word stays');
});

test('leftover lines of an article: the lines before the first sentence, credits, and the list of other stories at the end', () => {
  const blocks = ['Site search', 'Ann Leeand', 'Bo Ray,The Desk, Northport', 'The first sentence of it.', 'Picture Agency', 'A second sentence.', 'Third one.', 'Fourth one.'].map(p);
  assert.deepEqual(tidy([p('A sentence here.'), { t: 'h', text: 'A heading with nothing under it' }], { article: true }).map((b) => b.t), ['p'], 'no article ends on a heading');
  blocks.push({ t: 'h', text: 'You may also be interested in:' }, p('Another broadcast.'));
  assert.deepEqual(texts(tidy(blocks, { article: true, author: 'Ann Lee' })), ['The first sentence of it.', 'A second sentence.', 'Third one.', 'Fourth one.']);
});

test('blocks: lists and quotes keep their kind, tables and long code are named, short code keeps its lines, "()" goes', () => {
  const got = plainBlocks({ blocks: [{ tag: 'h', runs: ['A ', { k: 'em', c: ['b'] }] }, { list: 'ul', items: [[{ tag: 'p', text: 'one' }]] }, { quote: [{ tag: 'p', text: 'two' }] },
    { table: [[{ text: 'c' }]] }, { tag: 'pre', runs: ['a = 1\n  b = 2\n'] }, { tag: 'pre', runs: ['x\n'.repeat(30)] }, { img: 'https://i.example/a.jpg' }, { tag: 'cap', text: 'cap' }, { tag: 'p', text: 'the value () of it' }] });
  assert.deepEqual(got.map((b) => [b.t, b.text]), [['h', 'A b'], ['li', 'one'], ['q', 'two'], ['note', '(table: see the original)'], ['code', 'a = 1\n  b = 2'], ['note', '(code: see the original)'], ['p', 'the value of it']]);
  assert.ok(plainBlocks({ text: 'a'.repeat(200) })[0].text.split(' ').every((w) => w.length <= 40), 'a long word is cut to fit a column');
});

test('headline: a heading, a first line that is one link, or the first line of a post that has one', () => {
  assert.equal(headline({ blocks: [{ tag: 'p', text: 'Harbour' }, { tag: 'h', text: 'The heading of it' }, { tag: 'p', text: 'body' }] }, 'news.example').title, 'The heading of it');
  assert.equal(headline({ blocks: [{ tag: 'p', runs: [link('https://x.example/', 'A linked line')], text: 'A linked line' }, { tag: 'p', text: '3 points' }] }, 'news.example').title, 'A linked line');
  assert.equal(headline(post(1), 'news.example').title, 'A headline about matter number 1 in the town');
  assert.equal(headline(post(1, { headlines: 0 }), 'news.example').title, '');
  assert.equal(headline(post(1, { text: 'w'.repeat(30) + ' ' + 'long '.repeat(60) }), 'news.example').title, '', 'a paragraph is no headline');
});

test('headline: never a name, a time, a button or a handle', () => {
  const social = post(1, { link: 'https://social.example/@ann/1', author: 'Ann Lee', blocks: [{ tag: 'h', text: 'Ann Lee' }, { tag: 'h', text: '4h' }, { tag: 'p', text: 'Expand this post' }, { tag: 'p', runs: [link('https://social.example/@ann', '@ann')], text: '@ann' }, { tag: 'p', text: 'some words of hers about the day' }] });
  const s = toStory(social, { id: 's1', source: 'Social', pageHost: 'social.example' });
  assert.equal(s.title, undefined);
  assert.deepEqual(texts(s.blocks), ['some words of hers about the day']);
});

test('links: a link list carries its link and its original is the discussion', () => {
  assert.deepEqual(linksOf(post(1, { link: 'https://far.example/a', discussion: 'https://news.example/item/1' }), 'news.example'), { url: 'https://news.example/item/1', carried: 'https://far.example/a' });
  assert.deepEqual(linksOf(post(1, { link: 'https://far.example/a' }), 'news.example'), { url: 'https://far.example/a', carried: 'https://far.example/a' });
});

test('links: a social post keeps its own address as original and carries the first link that leaves the site', () => {
  const blocks = [{ tag: 'p', runs: ['see ', link('https://news.example/tags/harbour', '#harbour'), ' ', link('https://far.example/story', 'this'), link('https://other.example/', 'that')], text: 'see #harbour thisthat' }];
  assert.deepEqual(linksOf(post(1, { blocks }), 'news.example'), { url: 'https://news.example/s/1', carried: 'https://far.example/story' });
  const s = toStory(post(1, { blocks, headlines: 0 }), about);
  assert.equal(s.open, 'https://far.example/story');
  assert.deepEqual(s.blocks.at(-1), { t: 'link', text: 'far.example', url: 'https://far.example/story' });
});

const FAR = 'https://far.example/item/1234567';
const said = (text, o = {}) => post(1, { headlines: 0, link: 'https://social.example/@ann/1', blocks: [{ tag: 'p', runs: [text + ' '], text }, ...(o.more || [])], text, ...o });
const social = { id: 's1', source: 'Social', pageHost: 'social.example' };
const withLink = (text, address) => [{ tag: 'p', runs: [text + ' ', link(FAR, address)], text: `${text} ${address}` }];

test('a carried link is shown once: its address at the end of the text goes, in the middle it stays; the link line is kept', () => {
  const line = { t: 'link', text: 'far.example', url: FAR };
  for (const address of ['far.example/item/1234567', FAR, 'far.example/item/123…', 'www.far.example/item/1...']) {
    const s = toStory(said('', { blocks: withLink('Look at this one', address) }), social);
    assert.deepEqual(s.blocks, [{ t: 'p', text: 'Look at this one' }, line], address);
    assert.equal(s.open, FAR);
  }
  const long = `https://far.example/${'a'.repeat(90)}`;
  assert.deepEqual(toStory(said('', { blocks: [{ tag: 'p', runs: ['Read ', link(long, long)], text: `Read ${long}` }] }), social).blocks, [{ t: 'p', text: 'Read' }, { t: 'link', text: 'far.example', url: long }], 'a long address cut into pieces');
  const only = toStory(said('', { link: FAR, titleLine: 'far.example/item/1234567', blocks: withLink('', 'far.example/item/1234567') }), social);
  assert.deepEqual([only.title, only.blocks], [undefined, [line]], 'a post that is only an address: no headline, the link line');
  const middle = toStory(said('', { blocks: [{ tag: 'p', runs: ['See ', link(FAR, 'far.example/item/1234567'), ' before it closes'], text: 'See far.example/item/1234567 before it closes' }] }), social);
  assert.deepEqual(middle.blocks, [{ t: 'p', text: 'See far.example/item/1234567 before it closes' }, line]);
  assert.equal(toStory(said('', { blocks: withLink('Look at far.example/item', 'and more') }), social).blocks[0].text, 'Look at far.example/item and more', 'another address stays');
});

test('a person’s text with a link in it is no headline; a link list’s title is one', () => {
  const words = 'The boats came in early today and the whole quay was out to see them.';
  const read = (anchors, segs) => buildDomPost('Social', { images: [], posters: [], files: [], headlines: 0 }, { anchors, segs: segs.map((t, b) => ({ t, b })), dates: [] }, 'https://social.example');
  const person = read([{ href: 'https://social.example/@ann/1', text: 'Jul 6' }, { href: FAR, text: 'far.example/item/1234567' }], [words, 'far.example/item/1234567']);
  const inside = read([{ href: FAR, text: 'far.example/item/1234567' }], [`${words} far.example/item/1234567`]);
  assert.equal(inside.titleLine, '');
  assert.equal(headline(inside, 'social.example').title, '', 'written inside the text');
  assert.equal(headline({ ...person, titleLine: '' }, 'social.example').title, '');
  const listedStory = read([{ href: FAR, text: 'A harbour engine that runs on tides' }, { href: 'https://social.example/item/9', text: '42 comments' }], ['A harbour engine that runs on tides', '42 comments']);
  assert.equal(listedStory.titleLine, 'A harbour engine that runs on tides');
  assert.equal(headline(listedStory, 'social.example').title, 'A harbour engine that runs on tides');
  assert.deepEqual(linksOf(listedStory, 'social.example'), { url: 'https://social.example/item/9', carried: FAR }, 'its original is the comments page');
});

test('a post with a link in its text opens the original on its site, by the link on its age; the written link is carried', () => {
  const own = 'https://social.example/@ann/1';
  for (const [age, dates] of [['3h', []], ['Jul 2', []], ['2 Jul', []], ['last Tuesday', [{ datetime: '2026-07-02T10:00:00Z', title: '', text: 'last Tuesday' }]]]) {
    const read = buildDomPost('Social', { images: [], posters: [], files: [], headlines: 0 }, { anchors: [{ href: own, text: age }, { href: FAR, text: 'far.example/item/1234567' }],
      segs: [{ t: 'The boats came in early, see far.example/item/1234567', b: 0 }], dates }, 'https://social.example');
    const s = toStory(read, social);
    assert.deepEqual([s.url, s.open, s.title], [own, FAR, undefined], age);
    assert.deepEqual(s.blocks, [{ t: 'p', text: 'The boats came in early, see' }, { t: 'link', text: 'far.example', url: FAR }], age);
  }
});

test('a card with a title, tags and a comment button: the title is the headline, the tags and button go', () => {
  const line = (text) => ({ tag: 'p', runs: [text], text });
  const tag = (word) => ({ tag: 'p', runs: [link(`https://news.example/t/${word}`, word)], text: word });
  const card = post(1, { author: 'Aida Ray', blocks: [line('A small engine that runs on the tides of the bay'), line('A submission to the autumn building round'), tag('ai'), tag('harbour'), line('comments'), line('Add Comment')] });
  const s = toStory(card, about);
  assert.equal(s.title, 'A small engine that runs on the tides of the bay');
  assert.deepEqual(texts(s.blocks), ['A submission to the autumn building round']);
  const word = post(2, { headlines: 0, author: 'Kate Hayes', blocks: [line('Did the boats come in?'), line('yes')] });
  assert.deepEqual(texts(toStory(word, about).blocks), ['Did the boats come in?', 'yes'], 'a word inside the author’s name is not the name');
  const one = post(3, { headlines: 0, blocks: [line('Read about this word for word today.'), tag('harbour')] });
  assert.deepEqual(texts(toStory(one, about).blocks), ['Read about this word for word today.', 'harbour'], 'a single linked word is no tag list');
});

test('addresses: only http and https are kept, of the post, its links and its pictures', () => {
  assert.equal(webUrl('javascript:alert(1)'), null);
  assert.equal(webUrl('data:text/html,x'), null);
  const s = toStory(post(1, { link: 'javascript:alert(1)', images: ['data:image/png;base64,AA', 'https://i.example/grey-placeholder.png', 'https://i.example/real.jpg'],
    blocks: [{ tag: 'p', runs: [link('javascript:alert(2)', 'press me')], text: 'press me and read on about it' }] }), about);
  assert.equal(s.url, null);
  assert.equal(s.open, null);
  assert.deepEqual(s.pics, ['https://i.example/real.jpg']);
  assert.ok(!JSON.stringify(s).includes('javascript:'));
});

test('a long post is cut at a word; an empty one is nothing', () => {
  const s = toStory(post(1, { headlines: 0, text: 'word '.repeat(400) }), about);
  assert.ok(s.blocks[0].text.length <= POST_MAX + 2 && s.blocks[0].text.endsWith('word …'));
  assert.ok(isEmpty(toStory(post(1, { text: '1h', headlines: 0 }), about)));
});

test('an article story has its title, its whole text and the address to read it', () => {
  const s = toStory(post(1), { ...about, article: article(40000, { author: 'Ann Lee', images: ['https://i.example/a.jpg'] }) });
  assert.deepEqual([s.kind, s.title, s.by, s.open, s.pics[0]], ['article', 'The invented title', 'Ann Lee', 'https://news.example/s/1', 'https://i.example/a.jpg']);
  assert.ok(s.blocks.reduce((n, b) => n + b.text.replace(/ /g, '').length, 0) === 40000, 'nothing cut');
});

test('article pages: headlines with short text and own addresses; both probes must read as much longer articles', () => {
  assert.deepEqual(probesOf([post(1), post(2), post(3)], PAGE).map((x) => x.link.slice(-1)), ['1', '2']);
  const social = (n) => post(n, { headlines: 0, text: `just some words of mine number ${n}` });
  assert.equal(probesOf([social(1), social(2), social(3)], PAGE), null);
  assert.equal(probesOf([1, 2, 3].map((n) => post(n, { link: `https://elsewhere.example/${n}` })), PAGE), null, 'a list of links to other sites is a list of posts');
  const pair = (a) => ({ post: post(1), article: a });
  assert.equal(isArticlePage([pair(article(3000)), pair(article(2000))]), true);
  assert.equal(isArticlePage([pair(article(3000)), pair(null)]), false);
  assert.equal(isArticlePage([pair(article(3000)), pair(article(900))]), false);
  assert.equal(isArticlePage([pair(article(3000))]), false);
  assert.deepEqual([isFull(article(2000), post(1)), isFull(article(800), post(1)), isFull(null, post(1))], [true, false, false]);
});

test('an article only where the link stays on the followed page’s own site', () => {
  assert.equal(siteOf('news.paper.co.uk'), 'paper.co.uk');
  assert.equal(opensAsArticle(post(1, { link: 'https://blog.news.example/a' }), PAGE), true);
  assert.equal(opensAsArticle(post(1, { link: 'https://news.example.org/a' }), PAGE), false);
  assert.equal(opensAsArticle(post(1, { link: PAGE + '#x' }), PAGE), false);
});

test('a paper post does not say again the carried link’s host or the author’s name, unless that is all it says', () => {
  const told = (lines, o = {}) => texts(toStory({ text: lines.join('\n'), link: 'https://www.far.example/a', link_kind: 'post', author: 'annq@server.example', images: [], videos: [], headlines: 0, titleLine: '', discussion: 'https://news.example/i/1', ...o }, about).blocks);
  const words = 'The boats came in early today.';
  assert.deepEqual(told([words, 'far.example', '(www.far.example)', 'AnnQ', '@server.example']), [words, 'far.example']);
  assert.deepEqual(told([words, 'other.example', 'annq was on the quay']), [words, 'other.example', 'annq was on the quay', 'far.example']);
  assert.deepEqual(told(['far.example', 'annq']), ['far.example', 'annq', 'far.example'], 'nothing else would be left');
});

test('a picture credit on a line of its own goes from an article; a line that only names an agency or a slash stays', () => {
  const told = (line, t = 'p') => tidy([p('The first sentence of it.'), { t, text: line }, p('The last sentence of it.')], { article: true }).length === 3;
  for (const line of ['Image source, Getty Images', 'Ann Leeson/AP', 'Harbour Post/AP', 'Ann B. Leeson/Getty Images', 'Film Still Art/Picturebank/Getty Images', 'AFP via Getty Images',
    'Ann de la Ray/XYZ', 'Ann Leeson/AP; Bo Ray/Getty Images; Cy Dale/XYZ']) assert.ok(!told(line), line);
  for (const line of ['TCP/IP', 'Input/Output', 'He sold it via Getty Images.', 'The photo came via Getty Images', 'Ann Leeson/AP said the boats came in.', 'Image sources differ on the matter']) assert.ok(told(line), line);
  assert.ok(told('Bo Ray/AP', 'li'), 'a list item stays');
});

test('the closing lines of an article: the newsletter ask, the date it was changed, more from the outlet', () => {
  const body = ['The first sentence of it.', 'A second sentence.', 'Third one.'];
  const told = (...lines) => texts(tidy([...body, ...lines].map(p), { article: true }));
  for (const line of ["For stories about the harbour, subscribe to the Gazette's Tides newsletter.", 'Sign up for our morning newsletter', 'Updated Dec 9, 2026', 'Dec 9, 2026|Updated Dec 9, 2026 7:29 p.m.']) assert.deepEqual(told(line), body, line);
  for (const line of ['She told them to subscribe to her newsletter.', 'Subscribe to a newsletter. It helps, she said.', 'Updated Dec 9, 2026 plans show a new pier.']) assert.deepEqual(told(line), [...body, line]);
  assert.deepEqual(told('More on the harbour vote from the Gazette:', 'Gazette podcasts'), body);
  assert.deepEqual(told('More on that later:', 'Gazette podcasts'), [...body, 'More on that later:', 'Gazette podcasts']);
});

test('a link shown as its own address on lines of its own goes with them; a linked sentence stays', () => {
  const short = 'https://sho.rt/abc';
  const line = (words, href = short) => ({ tag: 'p', runs: [link(href, words)], text: words });
  const told = (lines) => texts(toStory({ blocks: [{ tag: 'p', runs: ['The boats came in early today.'] }, ...lines], link: 'https://news.example/s/1', link_kind: 'post', headlines: 0, titleLine: '', images: [], videos: [] }, about).blocks);
  const kept = 'The boats came in early today.';
  assert.deepEqual(told([line('https://'), line('far.example/harbour-new'), line('s-of-the-day-12?utm_campaign=x'), line('…')]), [kept, 'sho.rt']);
  assert.deepEqual(told([line('https://'), line('far.example/4abcd')]), [kept, 'sho.rt']);
  assert.deepEqual(told([line('Read the whole report')]), [kept, 'Read the whole report', 'sho.rt']);
  assert.deepEqual(told([line('Node.js')]), [kept, 'Node.js', 'sho.rt']);
  assert.deepEqual(told([line('https://'), { tag: 'p', runs: ['is what every address starts with'] }]), [kept, 'https://', 'is what every address starts with', 'sho.rt']);
});

test('a post with a link card does not say its own long line twice; short lines said twice stay', () => {
  const long = 'Earn three times the points and save on every single stay by the wide invented sea';
  const told = (lines) => texts(toStory({ blocks: lines.map((l) => ({ tag: 'p', runs: [l] })).concat({ tag: 'p', runs: [link('https://far.example/a', 'Book a room by the sea')] }), link: 'https://news.example/s/1', link_kind: 'post', headlines: 0, titleLine: '', images: [], videos: [] }, about).blocks);
  assert.deepEqual(told([long, `${long}...`]), [long, 'Book a room by the sea', 'far.example']);
  assert.deepEqual(told(['Row, row the boat', 'Row, row the boat']), ['Row, row the boat', 'Row, row the boat', 'Book a room by the sea', 'far.example']);
});

test('a line that only says where it goes is no story: a place’s own name, or a topic’s page', () => {
  const made = (text, url, o = {}) => isEmpty({ by: '', url, blocks: [p(text)], ...o });
  assert.ok(made('r/Harbour', 'https://forum.example/r/Harbour/'));
  assert.ok(made('Harbour council', 'https://news.example/hub/harbour-council'));
  assert.ok(!made('Farm bill becomes law', 'https://news.example/article/farm-bill-12ab'), 'a short headline of a story');
  assert.ok(!made('Big win', 'https://news.example/category/sport/big-win'), 'a story filed under a section');
  assert.ok(!made('Harbour council', 'https://news.example/hub/harbour-council', { by: 'Ann Lee' }));
  assert.ok(!made('Harbour council', 'https://news.example/hub/harbour-council', { pic: { src: 'https://i.example/a.jpg' } }));
  assert.ok(!made('We met about r/Harbour', 'https://forum.example/r/Harbour/'));
  assert.ok(!made('lol same', null));
});
