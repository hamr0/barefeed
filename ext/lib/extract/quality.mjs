// The preview's simple self-check of a page reading (a small slice of the PRD's quality floor; no answer key, only the posts).
//   qualityCheck(posts) -> { ok, problems: [plain words], reasons: [the same in a few words, for the pill], measures }
// Problems: posts without a text, posts without an own link, chrome (a short line repeated across most posts, e.g. "Share"),
// merged posts (one post that is several: its element holds two or more headlines, counted by the page reader; a feed's posts
// have no element and are items of their own).
export const FLOOR = { minPosts: 4, text: 0.9, link: 0.9, chrome: 0.1, merged: 0.15, chromeLines: 0.6, repeatShare: 0.4 };

// the share of posts that show a picture or a video
export const pictureShare = (posts) => (posts.length ? posts.filter((p) => (p.images || []).length || (p.videos || []).length).length / posts.length : 0);

const textLines = (p) => String(p.text || '').split('\n').filter(Boolean);

export function qualityCheck(posts, floor = FLOOR) {
  const n = posts.length;
  if (!n) return { ok: false, problems: ['no posts found'], reasons: ['no posts found'], measures: {} };
  const share = (k) => posts.filter(k).length / n;
  const withText = share((p) => textLines(p).length > 0), withLink = share((p) => !!p.link);
  // a line (short, identical) shared by many posts is page chrome; a post made mostly of such lines is chrome, not a post
  const count = new Map();
  for (const p of posts) for (const l of new Set(textLines(p))) if (l.length <= 40) count.set(l, (count.get(l) || 0) + 1);
  const repeated = (l) => n >= floor.minPosts && count.get(l) >= floor.repeatShare * n;
  const chrome = share((p) => { const ls = textLines(p); return ls.length > 0 && ls.filter(repeated).length > ls.length * floor.chromeLines; });
  const merged = share((p) => n >= floor.minPosts && p.headlines >= 2);
  const problems = [], reasons = [];
  const bad = (why, problem) => { reasons.push(why); problems.push(problem); };
  if (withText < floor.text) bad('posts missing text', `${Math.round((1 - withText) * 100)}% of the posts have no text`);
  if (withLink < floor.link) bad('posts missing links', `${Math.round((1 - withLink) * 100)}% of the posts have no link`);
  if (chrome > floor.chrome) bad('page clutter mixed in', `${Math.round(chrome * 100)}% of the posts are mostly page chrome repeated across posts`);
  if (merged > floor.merged) bad('posts merged together', `${Math.round(merged * 100)}% of the posts look like several posts merged into one`);
  return { ok: !problems.length, problems, reasons, measures: { withText, withLink, chrome, merged } };
}
