// node --test ext/test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseTree } from '../lib/extract/tree.mjs';
import { findBlocks } from '../lib/extract/find.mjs';
import { AD_RE, adMarker, CONTEXT_RE, socialContext, notFollowed, ENGAGEMENT_RE, oddOneOut, isCounter, isLeftWord } from '../lib/extract/filters.mjs';
import { createFeedSession } from '../lib/extract/index.mjs';
import { FIX, emptyFields, block } from './helpers.mjs';

const early = (n) => path.join(FIX, 'early', 'linkedin', `tree-screen${n}.txt`);
const skipEarly = fs.existsSync(early(1)) ? false : 'fixtures missing: ext/test/fixtures/early/linkedin (private, gitignored)';
const read = async (site = 'x') => createFeedSession({ site, fetchFields: emptyFields });

test('ads: real LinkedIn "Promoted by <company>" block is marked; finalize-style result drops it, keeps the rest', { skip: skipEarly }, async () => {
  const b = findBlocks(parseTree(fs.readFileSync(early(1), 'utf8'))).kids.find((k) => k.ref === '1598');
  assert.ok(b, 'fixture block 1598 (Promoted by Cellnex) not found');
  assert.match(adMarker(b) || '', /^Promoted by/);
  const s = await read(); for (let n = 0; n < 4; n++) await s.read(fs.readFileSync(early(n), 'utf8'), n);
  const r = s.result();
  assert.equal(r.ads.length, 1);
  assert.ok(!r.kept.some((p) => p.ref === '1598'));
});

test('ads: wording inside sentences is not an ad; real labels are', () => {
  for (const ok of ['Promoted', 'Promoted by Cellnex Telecom', 'Promoted by', 'Sponsored', 'Ad', 'Advertisement', 'Suggested', 'Gesponsord', 'Gepromoot', 'Advertentie', 'Voorgesteld']) assert.ok(AD_RE.test(ok), ok);
  for (const no of ['Our ad campaign worked', 'I was promoted to director', 'Promoted to Director today', 'Ad hoc meeting notes', 'This post is not sponsored by anyone', 'Suggested reading for the weekend']) assert.ok(!AD_RE.test(no), no);
});

test('repost: a real "reposted this" header keeps the reposted content and records the context', { skip: skipEarly }, async () => {
  const s = await read('linkedin');
  await s.read(fs.readFileSync(early(1), 'utf8'), 1);
  // dropped from kept (activity), but the draft keeps the content without the header: read it from the social report
  const r = s.result();
  const d = r.dropped_social.find((x) => /^\S.* reposted this$/.test(x.context));
  assert.ok(d, 'repost header not reported');
  assert.doesNotMatch(d.text, /reposted this/);
});

test('context: header-only block is dropped and reported; the next post is kept without context', async () => {
  const post = (r, txt) => [`  - listitem [ref=${r}]`, `    - StaticText "${txt}" [ref=${r + 1}]`, `    - link "Author ${r}" [ref=${r + 2}]`];
  const t = ['- list [ref=1]', ...post(10, 'First ordinary post, long enough to count as a block'), ...post(20, 'Second ordinary post, long enough to count as a block'),
    '  - listitem [ref=40]', '    - link "Exampla Samplina" [ref=41]', '    - StaticText "Exampla Samplina Longname-Example likes this" [ref=42]',
    ...post(50, 'The post Exampla likes, long enough to be a block of its own')].join('\n');
  const s = await read(); await s.read(t, 0);
  const { kept, dropped_social } = s.result();
  assert.equal(kept.length, 3);
  assert.ok(kept.every((p) => !('context' in p) && !('contextOnly' in p)));
  assert.equal(dropped_social.length, 1);
  assert.equal(dropped_social[0].context, 'Exampla Samplina Longname-Example likes this');
  assert.ok(dropped_social[0].text.length <= 60);
  assert.ok(kept.some((p) => /The post Exampla likes/.test(p.text)));
});

test('context: "Followed by <name>" and Dutch forms are headers; a sentence is not', async () => {
  assert.ok(CONTEXT_RE.test('Followed by Testa Sampleson'));
  assert.ok(CONTEXT_RE.test('Gevolgd door Jan Jansen'));
  assert.ok(!CONTEXT_RE.test('Followed by'));
  for (const ok of ['Airways Magazine reposted', 'Jan heeft gerepost', 'Jan reposte', 'Jan reposted this']) assert.ok(CONTEXT_RE.test(ok), ok);
  assert.ok(!CONTEXT_RE.test('He reposted my photo of the plane yesterday'));
});

test('context: split "Followed by" leaf + sibling profile link; header text is not in the post text', async () => {
  const t = ['- list [ref=1]', ...block(10, 'Post', 'First ordinary post, long enough to count as a block'), ...block(20, 'Post', 'Second ordinary post, long enough to count as a block'),
    ...block(30, 'Post', 'Third post with a split header, long enough to count', ['    - paragraph [ref=40]', '      - StaticText "Followed by" [ref=41]', '      - link "View Dr. Jane Doe’s profile" [ref=42]', '        - StaticText "Dr. Jane Doe" [ref=43]'])].join('\n');
  const b = findBlocks(parseTree(t)).kids.find((k) => k.ref === '30');
  const c = socialContext(b);
  assert.equal(c.line, 'Followed by Dr. Jane Doe');
  const s = await read(); await s.read(t, 0);
  assert.equal(s.result().dropped_social[0].context, 'Followed by Dr. Jane Doe');
});

test('context: bare link "<name> reposted" is the header and the block is not header-only; plain and Dutch blocks', () => {
  const t = `- feed [ref=1]
  - article [ref=10]
    - link "Airways Magazine reposted" [ref=11]
    - article [ref=12]
      - link "Benjamin" [ref=13]
        - StaticText "Benjamin" [ref=14]
      - StaticText "A long enough post body that is certainly more than eighty characters long so it is real content." [ref=15]
  - article [ref=20]
    - StaticText "Plain post body that is certainly more than eighty characters long so it is real content here." [ref=21]
  - article [ref=30]
    - StaticText "Jan heeft gerepost" [ref=31]
    - StaticText "Another post body that is certainly more than eighty characters long so it is real content." [ref=32]
`;
  const kids = parseTree(t).children[0].children;
  const c = socialContext(kids[0]);
  assert.equal(c.line, 'Airways Magazine reposted');
  assert.equal(c.hdr.ref, '11');
  assert.equal(c.only, false);
  assert.equal(socialContext(kids[1]), null);
  assert.equal(socialContext(kids[2]).line, 'Jan heeft gerepost');
});

test('context: every post with a header is dropped and reported, none is kept', async () => {
  // the header as real pages set it: the line with the name is a link
  const hdr = (r, line) => [`  - listitem [ref=${r}]`, `    - link "${line}" [ref=${r + 1}]`, `    - StaticText "Body of the post ${r}, long enough to be a block by itself" [ref=${r + 2}]`, `    - link "A${r}" [ref=${r + 3}]`];
  const plain = (r) => hdr(r, 'x').filter((l, i) => i !== 1);
  const t = ['- list [ref=1]', ...hdr(10, 'Testy likes this'), ...hdr(20, 'Testy likes this'), ...plain(30), ...plain(40), ...plain(50)].join('\n');
  const s = await read(); await s.read(t, 0);
  const r = s.result();
  assert.deepEqual(r.kept.map((p) => p.ref), ['30', '40', '50']);
  assert.deepEqual(r.dropped_social.map((d) => d.context), ['Testy likes this', 'Testy likes this']);
});

test('real LinkedIn: a "likes this" post really carries its own header', { skip: !fs.existsSync(path.join(process.env.HOME || '', 'Downloads/barefeed-m0/linkedin-2026-12-08T07-51-45-798Z/tree-screen2.txt')) && 'evidence dir missing' }, () => {
  const t = fs.readFileSync(path.join(process.env.HOME, 'Downloads/barefeed-m0/linkedin-2026-12-08T07-51-45-798Z/tree-screen2.txt'), 'utf8');
  assert.match(socialContext(findBlocks(parseTree(t)).kids.find((b) => b.ref === '2068')).line, /^\S.* likes this$/);
});

test('notFollowed: Follow / + Follow / Volgen / Join buttons or links match; Following, Unfollow and prose do not', () => {
  const b = (role, name) => parseTree(`- article [ref=1]\n  - ${role} "${name}" [ref=2]`).children[0];
  for (const [r, n] of [['button', 'Follow'], ['button', '+ Follow'], ['button', 'Volgen'], ['link', 'Follow'], ['button', 'Join'], ['button', 'Lid worden'], ['button', 'Follow Jane Doe'], ['button', 'Follow @rtvutrecht'], ['button', 'FollowFollow']]) assert.ok(notFollowed(b(r, n)), n);
  for (const [r, n] of [['button', 'Following'], ['button', 'Unfollow'], ['button', 'Unfollow Jane'], ['button', 'Volgend'], ['link', 'Follow-up questions'], ['link', 'Follow Jane Doe on her trip'], ['button', 'Joined'], ['link', 'Join us for the meetup']]) assert.ok(!notFollowed(b(r, n)), n);
  assert.ok(!notFollowed(parseTree('- article [ref=1]\n  - StaticText "Follow" [ref=2]').children[0]));
});

test('notFollowed: the post is dropped into dropped_notfollowed', async () => {
  const t = ['- list [ref=1]', ...block(10, null, 'First ordinary post, long enough to count as a block'), ...block(20, null, 'Second ordinary post, long enough to count as a block'),
    ...block(30, null, 'Third post from somebody not followed, long enough', ['    - button "Follow" [ref=39]'])].join('\n');
  const s = await read(); await s.read(t, 0);
  const { kept, dropped_notfollowed } = s.result();
  assert.equal(kept.length, 2);
  assert.ok(kept.every((p) => !('notFollowed' in p)));
  assert.equal(dropped_notfollowed.length, 1);
  assert.match(dropped_notfollowed[0].text, /^Third post/);
});

test('engagement: UI/count lines are dropped from post text, normal sentences are kept', async () => {
  const lines = ['19 reactions', '3 comments', '6 reposts', '712 views', '1.2K views', 'and 1 other connection like this', 'Jane Doe and 12 others', 'upvote', 'Downvote', 'Reply', 'Share', 'Save', 'Bookmark', 'Like', 'Comment', 'Repost', 'Send', 'Follow', 'Join', 'more', '…more', 'See more', 'Show more', 'See translation', 'Translated from German', 'Show translation', '0:00', '0:06 / 0:06', '1:02:03', 'NSFW', 'Promoted', 'Verified account', '• 2nd', 'Visible to anyone on or off LinkedIn', '12 reacties', 'Vertaald uit het Engels', 'Meer weergeven', 'Reageer', 'Jan en 12 anderen'];
  for (const l of lines) assert.ok(ENGAGEMENT_RE.some((re) => re.test(l)), l);
  const keep = ['I like this approach', 'Share your thoughts below about the 3 comments policy', 'Reply to all customers within 5 minutes', 'We saw 712 views of the old page and 3 comments', 'The match ended 2:1', 'Follow the instructions carefully', 'More than 19 reactions were recorded', 'Join us on Friday'];
  for (const l of keep) assert.ok(!ENGAGEMENT_RE.some((re) => re.test(l)), l);
  const noisy = (r) => [`  - listitem [ref=${r}]`, `    - StaticText "Real post body that is long enough to be a block" [ref=${r + 1}]`, `    - StaticText "19 reactions" [ref=${r + 2}]`, `    - StaticText "I like this approach" [ref=${r + 3}]`, `    - StaticText "0:06 / 0:06" [ref=${r + 4}]`, `    - StaticText "See more" [ref=${r + 5}]`, `    - link "A" [ref=${r + 6}]`];
  const s = await read(); await s.read(['- list [ref=1]', ...noisy(10), ...noisy(20), ...noisy(30)].join('\n'), 0);
  assert.equal(s.result().kept[0].text, 'Real post body that is long enough to be a block\nI like this approach');
});

test('oddOneOut: a block lacking the shared heading is dropped and reported; no shared heading drops nothing', async () => {
  const t = ['- list [ref=1]', ...block(10, 'Post', 'First ordinary post, long enough to count as a block'), ...block(20, 'Post', 'Second ordinary post, long enough to count as a block'),
    ...block(30, null, 'A promo block with no heading but enough text to count'), ...block(40, 'Post', 'Third ordinary post, long enough to count as a block')].join('\n');
  const s = await read(); await s.read(t, 0);
  const r = s.result();
  assert.equal(r.kept.length, 3);
  assert.equal(r.dropped_unlabelled.length, 1);
  assert.match(r.dropped_unlabelled[0].text, /^A promo block/);
  const t2 = ['- list [ref=1]', ...block(10, 'A', 'First ordinary post, long enough to count as a block'), ...block(20, 'B', 'Second ordinary post, long enough to count as a block'), ...block(30, null, 'Third ordinary post, long enough to count as a block')].join('\n');
  const s2 = await read(); await s2.read(t2, 0);
  assert.equal(s2.result().kept.length, 3); assert.equal(s2.result().dropped_unlabelled.length, 0);
  assert.deepEqual(oddOneOut([{ heading: 'x' }, { heading: 'x' }]).dropped, []);   // under 3 sharing: nothing to decide
});

test('votes is a counter word like the others; a counter word behind a bare number is one the number left', () => {
  assert.ok(isCounter('12 votes') && isCounter('1 vote'));
  for (const [t, before] of [['votes', '12'], ['vote', '1'], ['reactions', '1.2k'], ['Comments', '88']]) assert.ok(isLeftWord(t, before), t);
  for (const [t, before] of [['votes', 'Harbour'], ['votes', '12 days'], ['votes were cast', '12'], ['boats', '12']]) assert.ok(!isLeftWord(t, before), `${before} ${t}`);
});

test('video badges and "more coverage" are engagement; the same words in a line of text are not', () => {
  const hit = (t) => ENGAGEMENT_RE.some((r) => r.test(t));
  for (const t of ['CC', 'chapters', '7 chapters', 'Streamed 1mo ago', 'Premiered 3 days ago', 'Volume 90%', 'More coverage', 'more coverage']) assert.ok(hit(t), t);
  for (const t of ['Chapters', 'cc', 'Three chapters', 'Streamed from the harbour a day ago', 'Volume 2', 'Volume of trade up 90%', 'More coverage of the harbour vote']) assert.ok(!hit(t), t);
});
