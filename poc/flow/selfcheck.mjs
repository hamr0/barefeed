// Self-check scorer: NO answer key. Uses a candidate's own posts and facts of the page only (the pictures the page renders big, the
// repeated-controls count, the page's own meta, the feed when the page advertises one and it is cached).
//   selfCheck(posts, ctx, cfg) -> { n, fields: { chrome, title, link, media, author, count, shape, feed }, total, facts }
//   every field score is 0..1 (1 = best) or null (the check does not apply); total = weighted mean over the non-null fields.
//   ctx = { bigKeys: Set of imageKey, countRef: number | null, meta: { siteName, title, author, host }, feed: { items:[{link}], hrefs:Set } | null,
//           mediaExpected: number | null }
import { imageKey } from '../../ext/lib/extract/fields.mjs';
import { normUrl, looseLink } from '../../ext/test/survey.mjs';
import { CFG } from './config.mjs';

const mask = (t) => t.replace(/\d/g, '0');
const clamp = (x) => Math.max(0, Math.min(1, x));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const lines = (p) => String(p.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// a link that is a section / group / profile page, not a post: category-shaped path, or one bare word with no query
const SECTION = /^\/(?:c|r|t|tag|tags|category|categories|topic|topics|section|sections|channel|channels|user|users|u|profile|profiles|author|authors|people|company|in|pub|publication|forum|forums|board|boards|group|groups|feed|news|blog)(?:\/[^/]+)?\/?$/i;
export function sectionShaped(href) {
  let u;
  try { u = new URL(href); } catch { return true; }
  if (u.search || u.pathname === '/' || u.pathname === '') return u.pathname === '/' || u.pathname === '' ? !u.search : false;
  const segs = u.pathname.split('/').filter(Boolean);
  if (SECTION.test(u.pathname)) return true;
  if (segs.length === 1 && /^@?[\p{L}\p{N}_.]+$/u.test(segs[0]) && !/\d/.test(segs[0]) && !/\.\w{2,4}$/.test(segs[0])) return true;   // one bare word: /politics, /elonmusk
  return false;
}

export function selfCheck(posts, ctx = {}, cfg = CFG) {
  const n = posts.length;
  const facts = { n };
  const out = { n, fields: { chrome: null, title: null, link: null, media: null, author: null, count: null, shape: null, feed: null }, total: 0, facts };
  if (!n) { facts.empty = true; return out; }
  const F = out.fields;

  // ---- chrome: a digit-masked text unit repeated in >= 60% of the posts is page furniture
  const unitPosts = new Map();
  posts.forEach((p) => { for (const u of new Set(lines(p).map(mask))) unitPosts.set(u, (unitPosts.get(u) || 0) + 1); });
  const need = Math.max(cfg.chrome.minPosts, Math.ceil(cfg.chrome.share * n));
  const chromeUnits = new Set([...unitPosts].filter(([, c]) => c >= need && n >= cfg.chrome.minPosts).map(([u]) => u));
  const leak = posts.map((p) => lines(p).some((l) => chromeUnits.has(mask(l))));
  const leakShare = leak.filter(Boolean).length / n;
  facts.leakShare = leakShare;
  facts.cleanShare = posts.filter((p, i) => p.text.trim() && !leak[i]).length / n;
  F.chrome = clamp(1 - leakShare / cfg.chrome.zero) * facts.cleanShare;

  // ---- title: the first line; present, and different from post to post
  const titles = posts.map((p) => lines(p)[0] || '');
  const hasTitle = titles.filter((t) => t.length >= cfg.title.min && t.length <= cfg.title.max);
  facts.titleShare = hasTitle.length / n;
  facts.titleDistinct = hasTitle.length ? new Set(hasTitle.map(norm)).size / hasTitle.length : 0;
  F.title = facts.titleShare * facts.titleDistinct;

  // ---- link: an own, absolute, https link that no other post shares and that is not a section / profile page
  const linkCount = new Map();
  posts.forEach((p) => { if (p.link) linkCount.set(normUrl(p.link), (linkCount.get(normUrl(p.link)) || 0) + 1); });
  const sharedAt = Math.max(cfg.link.sharedMin, Math.ceil(cfg.link.shared * n));
  const own = posts.map((p) => !!p.link && /^https:\/\//.test(p.link) && p.link_kind !== 'author' && (linkCount.get(normUrl(p.link)) || 0) < sharedAt && !sectionShaped(p.link));
  facts.ownLink = own.filter(Boolean).length / n;
  facts.sectionLinks = posts.filter((p) => p.link && sectionShaped(p.link)).length;
  facts.sharedLinks = posts.filter((p) => p.link && (linkCount.get(normUrl(p.link)) || 0) >= sharedAt).length;
  F.link = facts.ownLink;

  // ---- media: real pictures only (rendered big on the page, not a placeholder, not shared by many posts, one size per picture)
  const PH = new RegExp(cfg.media.placeholder, 'i');
  const picsOf = (p) => [...p.images, ...(p.videos || []).map((v) => v.poster)].filter(Boolean);
  const keyCount = new Map();
  posts.forEach((p) => { for (const k of new Set(picsOf(p).map(imageKey))) keyCount.set(k, (keyCount.get(k) || 0) + 1); });
  const mSharedAt = Math.max(cfg.media.sharedMin, Math.ceil(cfg.media.shared * n));
  const withMedia = posts.filter((p) => picsOf(p).length);
  const big = ctx.bigKeys || null;
  const realPost = (p) => { const u = picsOf(p); return u.length > 0 && u.some((x) => !/^data:/i.test(x) && !PH.test(x) && (!big || big.has(imageKey(x))) && keyCount.get(imageKey(x)) < mSharedAt); };
  const dupPost = (p) => { const u = picsOf(p); return u.length > new Set(u.map(imageKey)).size; };
  facts.withMedia = withMedia.length; facts.realMedia = withMedia.filter(realPost).length; facts.dupMedia = withMedia.filter(dupPost).length;
  facts.mediaReal = withMedia.length ? facts.realMedia / withMedia.length : null;
  if (withMedia.length) {
    let s = facts.mediaReal * (1 - facts.dupMedia / withMedia.length);
    if (ctx.mediaExpected) s *= Math.min(1, facts.realMedia / ctx.mediaExpected);   // the page shows pictures in this many items
    F.media = s;
  } else if (ctx.mediaExpected) F.media = 0;   // the page shows pictures, the candidate has none
  else F.media = null;

  // ---- author: only when present. Must look like names, must vary unless the page looks single-author
  const authors = posts.map((p) => (p.author || '').trim()).filter(Boolean);
  facts.authorShare = authors.length / n;
  facts.authorCategory = false;
  if (authors.length) {
    const nameOk = authors.filter((a) => a.split(/\s+/).length <= cfg.author.words && a.length <= cfg.author.chars && /\p{L}/u.test(a)).length / authors.length;
    const freq = new Map(); authors.forEach((a) => freq.set(norm(a), (freq.get(norm(a)) || 0) + 1));
    const [topVal, topN] = [...freq].sort((a, b) => b[1] - a[1])[0];
    const topShare = topN / authors.length;
    const m = ctx.meta || {};
    const single = !!topVal && [m.siteName, m.title, m.author, (m.host || '').replace(/^www\./, '').split('.')[0]].some((t) => { const x = norm(t); return x && (x.includes(topVal) || (topVal.length >= 4 && topVal.includes(x))); });
    facts.authorTop = { value: topVal, share: +topShare.toFixed(2), single };
    if (authors.length >= cfg.author.minPosts && topShare >= cfg.author.category && !single) { facts.authorCategory = true; F.author = 0; }
    else F.author = nameOk * (topShare >= cfg.author.weak && authors.length >= cfg.author.minPosts && !single ? 0.5 : 1);
  }

  // ---- count: agreement with the repeated-controls count
  if (ctx.countRef) {
    const rel = Math.abs(n - ctx.countRef) / ctx.countRef;
    facts.countRel = +rel.toFixed(2);
    F.count = clamp(1 - Math.max(0, rel - cfg.count.tol) / (cfg.count.zero - cfg.count.tol));
  }

  // ---- shape: spread of the text length (merged items are huge, split items tiny)
  const len = posts.map((p) => p.text.length), med = median(len);
  const bad = len.filter((l) => l > cfg.shape.huge * Math.max(med, 1) || l < cfg.shape.tiny).length / n;
  facts.shapeBad = +bad.toFixed(2);
  F.shape = clamp(1 - bad / cfg.shape.zero);

  // ---- feed (OPTIONAL runtime check: the page advertises a feed; in the product one same-origin request): feed items visible on the page that this candidate has
  if (ctx.feed) {
    const vis = ctx.feed.items.filter((i) => i.link && ctx.feed.hrefs.has(normUrl(i.link)));
    if (vis.length >= cfg.feed.minVisible) {
      const links = posts.flatMap((p) => [p.link, p.discussion]).filter(Boolean);
      const hit = vis.filter((i) => links.some((l) => normUrl(l) === normUrl(i.link) || looseLink(l, i.link))).length;
      facts.feed = `${hit}/${vis.length}`;
      F.feed = hit / vis.length;
    }
  }

  let w = 0, s = 0;
  for (const [k, v] of Object.entries(F)) if (v !== null) { w += cfg.weights[k]; s += cfg.weights[k] * v; }
  out.total = w ? s / w : 0;
  return out;
}

// the six floor checks of the brief, on the self-check facts. -> { pass, failed: [names], checks }
export function gate(chk, ctx = {}, cfg = CFG) {
  const g = cfg.gate, f = chk.facts, checks = {};
  checks.posts = chk.n >= g.minPosts;
  checks.text = chk.n > 0 && f.cleanShare >= g.clean;
  checks.chrome = chk.n > 0 && f.leakShare <= g.leak;
  checks.media = f.mediaReal === null ? true : f.mediaReal >= g.media;
  checks.link = chk.n > 0 && f.ownLink >= g.link;
  checks.count = chk.fields.count === null ? true : f.countRel <= g.count;
  checks.author = !f.authorCategory;
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  return { pass: failed.length === 0, failed, checks };
}
