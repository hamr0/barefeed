// The preview's simple self-check of a page reading (a small slice of the PRD's quality floor; no answer key, only the posts).
//   qualityCheck(posts) -> { ok, problems: [plain words], measures }
// Problems: posts without a text, posts without an own link, chrome (a short line repeated across most posts, e.g. "Share"),
// merged posts (one post that is several: much longer than the others, many lines, each line headline-sized).
export const FLOOR = { minPosts: 4, text: 0.9, link: 0.9, chrome: 0.1, merged: 0.15, chromeLines: 0.6, headlineLen: 120, repeatShare: 0.4, mergedSize: 2.5, mergedLines: 5 };

const linesOf = (p) => String(p.text || '').split('\n').filter(Boolean);

export function qualityCheck(posts, floor = FLOOR) {
  const n = posts.length;
  if (!n) return { ok: false, problems: ['no posts found'], measures: {} };
  const share = (k) => posts.filter(k).length / n;
  const withText = share((p) => linesOf(p).length > 0), withLink = share((p) => !!p.link);
  // a line (short, identical) shared by many posts is page chrome; a post made mostly of such lines is chrome, not a post
  const count = new Map();
  for (const p of posts) for (const l of new Set(linesOf(p))) if (l.length <= 40) count.set(l, (count.get(l) || 0) + 1);
  const repeated = (l) => n >= floor.minPosts && count.get(l) >= floor.repeatShare * n;
  const chrome = share((p) => { const ls = linesOf(p); return ls.length > 0 && ls.filter(repeated).length > ls.length * floor.chromeLines; });
  // merged: far above the median size, many lines, each one headline-sized (a long body of paragraphs is one post)
  const lens = posts.map((p) => String(p.text || '').length).sort((a, b) => a - b), med = lens[lens.length >> 1] || 1;
  const merged = share((p) => { const len = String(p.text || '').length, k = linesOf(p).length; return n >= floor.minPosts && len >= floor.mergedSize * med && k >= floor.mergedLines && len / k <= floor.headlineLen; });
  const problems = [];
  if (withText < floor.text) problems.push(`${Math.round((1 - withText) * 100)}% of the posts have no text`);
  if (withLink < floor.link) problems.push(`${Math.round((1 - withLink) * 100)}% of the posts have no link`);
  if (chrome > floor.chrome) problems.push(`${Math.round(chrome * 100)}% of the posts are mostly page chrome repeated across posts`);
  if (merged > floor.merged) problems.push(`${Math.round(merged * 100)}% of the posts look like several posts merged into one`);
  return { ok: !problems.length, problems, measures: { withText, withLink, chrome, merged } };
}
