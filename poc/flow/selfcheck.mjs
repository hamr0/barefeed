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

// ---- round-2 helpers
// path template of a link: host + path with id-like segments -> :id + the query keys: news.example/item?id, site.example/user/:id
export function linkTemplate(href) {
  let u;
  try { u = new URL(href); } catch { return href; }
  const segs = u.pathname.split('/').filter(Boolean).map((x) => (/\d|^[0-9a-f]{8,}$|^.{25,}$/i.test(x) ? ':id' : x.toLowerCase()));
  return u.hostname.replace(/^www\./, '') + '/' + segs.join('/') + (u.search ? '?' + [...u.searchParams.keys()].sort().join('&') : '');
}
const USER_PATH = /^\/(?:user|users|u|profile|profiles|member|members|people)(?:\/|$)/i;
// token-class signature of a line. Tokens in >= fixedShare of the posts stay literal, the rest become their class
// (N number, W capitalised word, w lowercase word); punctuation stays. -> { sig, words, fixed } | null
const TOK = /\p{L}[\p{L}\p{N}'\u2019_-]*|\p{N}+(?:[.,:]\p{N}+)*|[^\s\p{L}\p{N}]/gu;
function fixedTokens(posts, cfg) {
  const df = new Map();
  posts.forEach((p) => { const s = new Set(); for (const l of lines(p)) for (const t of l.match(TOK) || []) if (/^\p{L}/u.test(t)) s.add(t.toLowerCase()); for (const t of s) df.set(t, (df.get(t) || 0) + 1); });
  const need = Math.max(cfg.chrome.minPosts, Math.ceil(cfg.template.fixedShare * posts.length));
  return new Set([...df].filter(([, c]) => c >= need).map(([t]) => t));
}
export function templateKey(line, fixed, cfg = CFG) {
  let words = 0, nfixed = 0;
  const sig = (line.match(TOK) || []).map((t) => {
    if (/^\p{N}/u.test(t)) return 'N';
    if (!/^\p{L}/u.test(t)) return t;
    words++;
    if (fixed.has(t.toLowerCase())) { nfixed++; return t.toLowerCase(); }
    return /^\p{Lu}/u.test(t) ? 'W' : 'w';
  }).join(' ');
  return words >= cfg.template.minWords && nfixed >= cfg.template.fixedMin ? '~' + sig : null;
}
// declared width of a picture from its URL (query w / width, /resize/400/, -300x200, /300x200/); null when the URL says nothing
export function declaredWidth(u) {
  let x;
  try { x = new URL(u); } catch { return null; }
  for (const k of ['w', 'width', 'imwidth', 's', 'size']) { const v = x.searchParams.get(k); if (v && /^\d{1,4}$/.test(v)) return +v; }
  const m = x.pathname.match(/\/resize\/(\d{2,4})(?:\/|$)/) || x.pathname.match(/(?<![\d+x])(\d{2,4})x\d{2,4}(?![\d+x])/) || x.pathname.match(/[/_-]w(\d{2,4})(?:[/_.-]|$)/);
  return m ? +m[1] : null;
}
const titleNorm = (p) => norm(lines(p)[0] || '').slice(0, 60);
// does another candidate show the same post (same title / its title inside this post's text) with a link that is not a discussion / user page?
function betterLink(p, ctx) {
  const t = titleNorm(p), body = norm(p.text);
  return (ctx.others || []).some((o) => {
    if (!o.link || normUrl(o.link) === normUrl(p.link)) return false;
    const ot = titleNorm(o);
    if (!ot || ot.length < 12 || !(ot === t || body.includes(ot))) return false;
    let path = ''; try { path = new URL(o.link).pathname; } catch { return false; }
    return !ctx.discussion.has(linkTemplate(o.link)) && !USER_PATH.test(path);
  });
}

export function selfCheck(posts, ctx = {}, cfg = CFG) {
  const n = posts.length;
  const facts = { n };
  const out = { n, fields: { chrome: null, title: null, link: null, media: null, author: null, count: null, shape: null, feed: null }, total: 0, facts };
  if (!n) { facts.empty = true; return out; }
  const F = out.fields;

  // ---- chrome: a digit-masked text unit repeated in >= 60% of the posts is page furniture
  // round 2 (fix.template): a line is also keyed by its token-class signature, so "1 point by X 1 minute ago | past | discuss" repeats
  const fixed = cfg.fix.template ? fixedTokens(posts, cfg) : new Set();
  const keysOfLine = (l) => (cfg.fix.template ? [mask(l), templateKey(l, fixed, cfg)].filter(Boolean) : [mask(l)]);
  const unitPosts = new Map();
  posts.forEach((p) => { for (const u of new Set(lines(p).flatMap(keysOfLine))) unitPosts.set(u, (unitPosts.get(u) || 0) + 1); });
  const need = Math.max(cfg.chrome.minPosts, Math.ceil(cfg.chrome.share * n));
  const chromeUnits = new Set([...unitPosts].filter(([, c]) => c >= need && n >= cfg.chrome.minPosts).map(([u]) => u));
  const leak = posts.map((p) => lines(p).some((l) => keysOfLine(l).some((k) => chromeUnits.has(k))));
  const leakShare = leak.filter(Boolean).length / n;
  facts.leakShare = leakShare;
  facts.cleanShare = posts.filter((p, i) => p.text.trim() && !leak[i]).length / n;
  F.chrome = clamp(1 - leakShare / cfg.chrome.zero) * facts.cleanShare;

  // ---- title: the first line; present, and different from post to post
  const titles = posts.map((p) => lines(p)[0] || '');
  const hasTitle = titles.filter((t) => t.length >= cfg.title.min && t.length <= cfg.title.max);
  facts.titleShare = hasTitle.length / n;
  facts.titleDistinct = hasTitle.length ? new Set(hasTitle.map(norm)).size / hasTitle.length : 0;
  facts.titleTemplate = cfg.fix.template ? titles.filter((t) => { const k = t && templateKey(t, fixed, cfg); return k && chromeUnits.has(k); }).length / n : 0;   // a title that is a templated line
  F.title = facts.titleShare * facts.titleDistinct * (1 - facts.titleTemplate);

  // ---- link: an own, absolute, https link that no other post shares and that is not a section / profile page
  const linkCount = new Map();
  posts.forEach((p) => { if (p.link) linkCount.set(normUrl(p.link), (linkCount.get(normUrl(p.link)) || 0) + 1); });
  const sharedAt = Math.max(cfg.link.sharedMin, Math.ceil(cfg.link.shared * n));
  // round 2 (fix.link): own link unique per post; a link to the site's discussion / user page template, while another candidate shows the same post with another link, is not own
  const discussionLink = (p) => { let path = ''; try { path = new URL(p.link).pathname; } catch { return false; } return (ctx.discussion && ctx.discussion.has(linkTemplate(p.link)) || USER_PATH.test(path)) && betterLink(p, ctx); };
  // ADJUSTED (fix.offsite): a section / profile page belongs to the site; an off-site link (a root or /blog/x of another host) is never one
  const siteHost = String((ctx.meta && ctx.meta.host) || '').replace(/^www\./, '').toLowerCase();
  const onSiteSection = (h) => sectionShaped(h) && !(cfg.fix.offsite && siteHost && (() => { try { return new URL(h).hostname.replace(/^www\./, '').toLowerCase() !== siteHost; } catch { return false; } })());
  const own = posts.map((p) => !!p.link && /^https:\/\//.test(p.link) && p.link_kind !== 'author' && (linkCount.get(normUrl(p.link)) || 0) < (cfg.fix.link ? 2 : sharedAt) && !onSiteSection(p.link) && !(cfg.fix.link && discussionLink(p)));
  facts.ownLink = own.filter(Boolean).length / n;
  facts.discussionLinks = cfg.fix.link ? posts.filter((p) => p.link && discussionLink(p)).length : 0;
  facts.sectionLinks = posts.filter((p) => p.link && onSiteSection(p.link)).length;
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
  const JUNK = /\/(?:null|undefined)(?:[/?#]|$)/;   // ADJUSTED: a URL that ends in /null or /undefined is a script bug, not a picture
  const TINY = new RegExp(cfg.mediaDeclared.tinyWords, 'i');
  // round 2 (fix.media): judged by what the URL declares (width, icon-like name, placeholder), never by the size rendered while it loads
  const content = (x) => !/^data:/i.test(x) && !PH.test(x) && !(cfg.fix.junk && JUNK.test(x)) && !TINY.test(x) && !((declaredWidth(x) ?? Infinity) < cfg.mediaDeclared.minPx);
  const realPost = cfg.fix.media
    ? (p) => picsOf(p).some((x) => content(x) && keyCount.get(imageKey(x)) < mSharedAt)
    : (p) => { const u = picsOf(p); return u.length > 0 && u.some((x) => !/^data:/i.test(x) && !PH.test(x) && (!big || big.has(imageKey(x))) && keyCount.get(imageKey(x)) < mSharedAt); };
  const dupPost = (p) => { const u = picsOf(p); return u.length > new Set(u.map(imageKey)).size; };
  facts.withMedia = withMedia.length; facts.realMedia = withMedia.filter(realPost).length; facts.dupMedia = withMedia.filter(dupPost).length;
  facts.mediaReal = withMedia.length ? facts.realMedia / withMedia.length : null;
  if (withMedia.length) {
    const dup = 1 - facts.dupMedia / withMedia.length;
    let sc = facts.mediaReal * dup;
    if (ctx.mediaExpected) sc *= Math.min(1, facts.realMedia / ctx.mediaExpected);   // the page shows pictures in this many items
    F.media = sc;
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
