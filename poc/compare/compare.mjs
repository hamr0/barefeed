// Comparison reader, node side: roles are decided by comparing ALL items of the page with each other (record alignment),
// not by word lists. Input: the items' parts (parts.mjs). Output: posts in the common shape (docs/wiki/layout.md).
//
// Every threshold below was fixed BEFORE the first run over the DEV pages (marker `pre`); a change made after looking at
// results would be marked `adjusted` here and in the report.
import { dedupeImages, imageKey } from '../../ext/lib/extract/fields.mjs';
import { pickLink, pickDiscussion, isUserLink, relativeTime, iso } from '../../ext/lib/extract/dom-post.mjs';
import { normPost } from '../../ext/lib/extract/normalize.mjs';
import { flagItems } from './controls.mjs';

export const CFG = {
  chromeShare: 0.6, chromeMinItems: 3,      // pre: a digit-masked text unit in >= 60% of items (and >= 3) is chrome
  slotMinItems: 5, slotMaxDistinct: 3,      // pre: a slot in >= 5 items with <= 3 distinct masked values is chrome
  catText: 0.4, catHref: 0.6,               // pre: slot with distinct/count below this = category / group (never author, never post link)
  titleDistinct: 0.8,                       // pre: title slot: near-unique text
  minShare: 0.5,                            // pre: a slot / key must be present in >= 50% of items (and >= 3) to be a field of the page
  authorWords: 4, authorChars: 40,          // pre: author = 1-4 words
  imgSmall: 90, imgRound: 130,              // pre: same size rule as ext/lib page-fields.mjs (a size, not a word list)
  imgShared: 0.5,                           // pre: a picture in >= 50% of items (and >= 3) is chrome
  splitHeadings: 2,                         // pre: >= 2 linked headings in an item while most items have 1 -> split
  hrefShare: 0.3,                           // adjusted after the first run: a link whose href is in >= 30% of items (and >= 3) is a group / category link; slot-level href ratio pooled post and author links (path-only slots)
  perItemMax: 1.2,                          // adjusted after the first run: a profile link group has ~1 link per item (tag lists have several)
  slotOrdinal: process.env.COMPARE_VARIANT === 'ord',   // pre: v1 slot = tag path + ordinal among same-path units; the brief says path only. Both variants are run and reported
};

const mask = (t) => t.replace(/\d/g, '0');
const words = (t) => t.split(/\s+/).filter(Boolean);
const need = (n, share = CFG.minShare) => Math.max(3, Math.ceil(share * n));
const VIDEO_PATH = /\/(?:watch|w|talks?|videos?|shorts?|clips?|reels?|embed|v)(?:\/|\?|$)/i;
const VIDEO_FILE = /\.(?:gifv|mp4|webm|mov)(?:[?#]|$)/i;
const DURATION = /^\d{1,2}:\d{2}(?::\d{2})?$|\bduration\b.*\d/i;

const unitOf = (item, l) => item.units.find((u) => u.ord >= l.ord) || null;
const slotsOf = (item) => {   // slot = tag path of the block + ordinal among units with the same path in this item
  const seen = new Map();
  for (const u of item.units) { const k = seen.get(u.path) || 0; seen.set(u.path, k + 1); u.slot = CFG.slotOrdinal ? u.path + '#' + k : u.path; }
};
const goodLink = (l, origin) => l.text.length > 0 && !isUserLink(l.href, origin);

// ---------- merged items: >= 2 headings that each carry their own link, where most items have exactly 1 ----------
function splitMerged(items) {
  const linked = (it) => it.units.filter((u) => u.heading && it.links.some((l) => unitOf(it, l) === u && l.text));
  const counts = items.map((it) => linked(it).length);
  if (items.length < 3 || counts.filter((c) => c === 1).length < 0.5 * items.length || !counts.some((c) => c >= CFG.splitHeadings)) return { items, split: 0 };
  const out = []; let split = 0;
  items.forEach((it, i) => {
    if (counts[i] < CFG.splitHeadings) { out.push(it); return; }
    const cuts = linked(it).map((u) => u.ord);
    cuts.forEach((c, k) => {
      const lo = k === 0 ? -1 : c, hi = k + 1 < cuts.length ? cuts[k + 1] : Infinity;
      const inR = (o) => o >= lo && o < hi;
      out.push({ ...it, units: it.units.filter((u) => inR(u.ord)), links: it.links.filter((l) => inR(l.ord)), images: it.images.filter((m) => inR(m.ord)), videos: it.videos.filter((v) => inR(v.ord)), frames: it.frames.filter((f) => inR(f.ord)), split: true });
    });
    split += cuts.length - 1;
  });
  return { items: out, split };
}

// ---------- the comparison ----------
// parts = readParts result ({ items, bigPics }); ctx = { site, base }. -> { posts, info }
export function comparePosts(parts, ctx) {
  const origin = new URL(ctx.base).origin;
  const info = { items: parts.items.length, flagged: [], split: 0, chromeLines: 0, titleHow: {}, authorHow: {}, slots: {} };

  // 0. repeated controls: items that lack what most items have, or carry an ad label, are not posts
  const fl = flagItems(parts.items);
  info.flagged = fl.flags.map((f, i) => (f ? { i, why: f } : null)).filter(Boolean);
  let raw = parts.items.filter((_, i) => !fl.flags[i]);
  // 1. merged items
  const sp = splitMerged(raw); raw = sp.items; info.split = sp.split;
  const items = raw, n = items.length;
  if (!n) return { posts: [], info };
  items.forEach(slotsOf);
  for (const it of items) for (const l of it.links) l.unit = unitOf(it, l);

  // 2. chrome: text (digit-masked) identical in many items, and slots with few distinct values
  const textItems = new Map(), slots = new Map();
  items.forEach((it, i) => {
    for (const m of new Set(it.units.map((u) => mask(u.text)))) textItems.set(m, (textItems.get(m) || 0) + 1);
    for (const u of it.units) { const s = slots.get(u.slot) || slots.set(u.slot, { items: new Set(), vals: new Map(), n: 0, heading: false, fig: false }).get(u.slot); s.items.add(i); s.n++; const m = mask(u.text); s.vals.set(m, (s.vals.get(m) || 0) + 1); if (u.heading) s.heading = true; if (u.fig) s.fig = true; }
  });
  const chromeText = (m) => (textItems.get(m) || 0) >= need(n, CFG.chromeShare);
  const slotChrome = (u) => { const s = slots.get(u.slot); return s.items.size >= CFG.slotMinItems && s.vals.size <= CFG.slotMaxDistinct && !s.heading; };
  const isChrome = (u) => chromeText(mask(u.text)) || slotChrome(u);
  for (const it of items) { it.keep = it.units.filter((u) => !isChrome(u)); info.chromeLines += it.units.length - it.keep.length; }

  // 3. link slots: a slot whose hrefs or texts barely vary across items is a group / category, never the post
  const linkSlots = new Map();
  for (const it of items) for (const l of it.links) { if (!l.unit) continue; const k = l.unit.slot; (linkSlots.get(k) || linkSlots.set(k, []).get(k)).push(l); }
  const hrefItems = new Map();
  items.forEach((it, i) => { for (const h of new Set(it.links.map((l) => l.href))) (hrefItems.get(h) || hrefItems.set(h, new Set()).get(h)).add(i); });
  const categoryHref = (h) => hrefItems.get(h).size >= need(n, CFG.hrefShare);
  const lowTextSlot = new Set();
  for (const [k, ls] of linkSlots) if (ls.length >= CFG.slotMinItems && new Set(ls.map((l) => mask(l.text))).size / ls.length < CFG.catText) lowTextSlot.add(k);
  const isCategory = (l) => categoryHref(l.href);

  // 4. title slot (used when an item has no heading): near-unique text, longest, that is or contains the main link
  const slotTitleStats = new Map();
  for (const it of items) for (const u of it.keep) {
    if (u.heading || u.fig) continue;
    const ls = it.links.filter((l) => l.unit === u && goodLink(l, origin) && !isCategory(l));
    if (!ls.length) continue;
    const cover = Math.max(...ls.map((l) => l.text.length)) / u.text.length;
    const s = slotTitleStats.get(u.slot) || slotTitleStats.set(u.slot, { n: 0, is: 0, vals: new Set(), len: 0 }).get(u.slot);
    s.n++; if (cover >= 0.7) s.is++; s.vals.add(u.text); s.len += u.text.length;
  }
  const slotOK = (s) => s.n >= need(n) && s.vals.size / s.n >= CFG.titleDistinct;
  const rank = (pred) => [...slotTitleStats].filter(([, s]) => slotOK(s) && pred(s)).sort((a, b) => b[1].len / b[1].n - a[1].len / a[1].n)[0];
  const titleSlot = (rank((s) => s.is >= 0.5 * s.n) || rank((s) => true) || [null])[0];
  info.slots.title = titleSlot;

  // 5. pass 1 per item: title, link, discussion
  const pre = items.map((it) => {
    const keep = it.keep;
    const heads = keep.filter((u) => u.heading);
    const withLink = (u) => it.links.some((l) => l.unit === u && l.text && !isCategory(l));
    const longest = (a) => a.slice().sort((x, y) => y.text.length - x.text.length)[0] || null;   // adjusted after the first run: a kicker / series heading next to the title is shorter than it
    let title = longest(heads.filter(withLink)) || longest(heads), how = title ? 'heading' : null;
    if (!title && titleSlot) { title = keep.find((u) => u.slot === titleSlot) || null; if (title) how = 'slot'; }
    if (!title) {
      const c = keep.filter((u) => !u.fig && it.links.some((l) => l.unit === u && goodLink(l, origin) && !isCategory(l) && l.text.length >= 0.7 * u.text.length)).sort((a, b) => b.text.length - a.text.length)[0];
      if (c) { title = c; how = 'longest-link'; }
    }
    info.titleHow[how || 'none'] = (info.titleHow[how || 'none'] || 0) + 1;
    // link: the title's anchor, else the existing main-link choice over the non-category anchors
    const anchors = it.links.filter((l) => !isCategory(l)).map((l) => ({ href: l.href, text: l.text, heading: l.heading, title: '', cls: '' }));
    let link = null;
    if (title) { const tl = it.links.filter((l) => l.unit === title && l.text && !isCategory(l)).sort((a, b) => b.text.length - a.text.length)[0]; if (tl) link = tl.href; }   // the title's own anchor, never judged a user link (ext/lib's rule reads /~topic/ as a user home: Tildes)
    if (!link) link = pickLink(anchors, origin);
    return { title, link, discussion: pickDiscussion(anchors, origin, link) };
  });
  const noHash = (h) => (h ? h.replace(/[#?].*$/, '').replace(/\/+$/, '') : null);

  // 6. author plan: profile-shaped link groups (same first path segment, same place in the item, different last segment), generic short-value slot
  const profileKey = (href) => { try { const u = new URL(href); if (u.origin !== origin) return null; const sg = u.pathname.split('/').filter(Boolean); if (!sg.length || sg.length > 2) return null; return { key: sg[0].startsWith('@') ? '@' : sg[0].toLowerCase() + '/' + sg.length, last: sg[sg.length - 1] }; } catch { return null; } };
  const nameOk = (t) => { const w = words(t); return t.length >= 1 && t.length <= CFG.authorChars && w.length >= 1 && w.length <= CFG.authorWords; };
  const ownLink = (l, p) => l.unit === p.title || noHash(l.href) === noHash(p.link) || noHash(l.href) === noHash(p.discussion);
  const profile = new Map();
  items.forEach((it, i) => { for (const l of it.links) { const p = profileKey(l.href); if (!p || !l.unit || !nameOk(l.text) || l.heading || ownLink(l, pre[i])) continue; const k = p.key + '@' + l.unit.slot; const g = profile.get(k) || profile.set(k, { items: new Set(), lasts: new Set(), texts: new Set(), n: 0 }).get(k); g.items.add(i); g.lasts.add(p.last); g.texts.add(mask(l.text)); g.n++; } });
  const profileKeys = new Set([...profile].filter(([, g]) => g.items.size >= need(n) && g.n <= CFG.perItemMax * g.items.size && g.lasts.size / g.n >= CFG.catText && g.texts.size / g.n >= CFG.catText).map(([k]) => k));
  const genericSlot = (() => {
    const cand = [];
    for (const [k, s] of slots) {
      if (s.heading || s.fig || lowTextSlot.has(k) || s.items.size < need(n) || s.vals.size < CFG.catText * s.n || s.vals.size <= CFG.slotMaxDistinct) continue;
      let ok = 0, digits = 0, chars = 0, rel = 0;
      for (const it of items) for (const u of it.keep) if (u.slot === k) { if (nameOk(u.text)) ok++; digits += (u.text.match(/\d/g) || []).length; chars += u.text.length; if (relativeTime(u.text) || iso(u.text)) rel++; }
      if (ok >= 0.8 * s.n && digits / Math.max(1, chars) < 0.3 && rel === 0 && chars / s.n <= 30) cand.push([k, s.items.size * (s.vals.size / s.n)]);
    }
    cand.sort((a, b) => b[1] - a[1]);
    return cand[0] ? cand[0][0] : null;
  })();
  info.slots.author = { profile: [...profileKeys], generic: genericSlot };

  const squashName = (t) => t.replace(/\s+/g, ' ').trim();
  const cleanName = (t) => squashName(t.replace(/^(?:by|von|door|par|por|posted by|submitted by|written by|authored by)\s+/i, '').replace(/\s+(?:on|at|in|-|–|—|·|•|\|)\s.*$/i, '').replace(/[:,;]\s*$/, ''));
  const BYLINE = /^(?:by|von|door|par|por|posted by|submitted by|written by|authored by)\s+\S/i;
  const BY_IN = /\bby\s+([^\s,;|·•–—-]+(?:\s+(?!on\b|at\b|from\b|in\b|\d)[^\s,;|·•–—-]+){0,2})/i;

  // 6. build one post per item
  const posts = []; const seen = new Set();
  const authorCache = [];
  for (let i = 0; i < n; i++) {
    const it = items[i], keep = it.keep, { title, link, discussion } = pre[i];

    // author: page markup, profile-shaped link, "by" text, generic varying short slot. Never the title, never chrome / a category.
    let author = null, ahow = null; const aunits = new Set();
    const notTitle = (t) => !!t && (!title || t !== title.text) && nameOk(t);
    const okName = (t) => notTitle(t) && !chromeText(mask(t));
    for (const a of it.auth) { const t = cleanName(a.text); if (notTitle(t)) { author = t; ahow = 'markup'; for (const u of it.units) if (u.text === a.text) aunits.add(u); break; } }
    if (!author) for (const l of it.links) { const p = profileKey(l.href); if (p && l.unit && profileKeys.has(p.key + '@' + l.unit.slot) && !l.heading && !ownLink(l, pre[i]) && okName(l.text)) { author = l.text; ahow = 'profile'; if (l.unit && l.unit.text === l.text) aunits.add(l.unit); break; } }
    if (!author) for (const l of it.links) if (/\bby\s*$/i.test(l.pre) && !l.heading && nameOk(l.text) && l.text !== (title && title.text)) { author = l.text; ahow = 'by-link'; if (l.unit) aunits.add(l.unit); break; }
    if (!author) for (const u of it.units) if (!u.heading && !u.fig && u !== title && u.text.length <= 120) { const m = BYLINE.test(u.text) ? [null, cleanName(u.text)] : u.text.match(BY_IN); if (m && notTitle(m[1])) { author = m[1]; ahow = 'by-text'; aunits.add(u); break; } }
    if (!author && genericSlot) { const u = keep.find((x) => x.slot === genericSlot); if (u && okName(u.text)) { author = u.text; ahow = 'slot'; aunits.add(u); } }
    if (author) info.authorHow[ahow] = (info.authorHow[ahow] || 0) + 1;
    authorCache.push(author);

    // text: the title first, then the other non-chrome block text in order
    const lines = [];
    if (title) lines.push(title.text);
    for (const u of keep) { if (u === title || aunits.has(u) || u.text.length < 2 || /^[\W_]+$/.test(u.text)) continue; lines.push(u.text); }
    const text = [...new Set(lines)].join('\n');

    // pictures and video
    const { images, videos } = mediaOf(it, parts, items, link, origin);

    const post = { source: ctx.site, author, time: it.time && iso(it.time) ? iso(it.time) : null, time_text: null, text, images, videos, link, link_kind: link ? 'post' : null };
    if (discussion) post.discussion = discussion;
    if (!link && !text && !images.length && !videos.length) continue;
    const key = link || text;
    if (seen.has(key)) continue;
    seen.add(key);
    posts.push(normPost(post, 5));
  }
  return { posts, info };
}

// ---------- pictures and video of one item ----------
function mediaOf(it, parts, items, link, origin) {
  const n = items.length;
  // pictures identical across items are page chrome
  const keyCount = parts._imgCount || (parts._imgCount = (() => { const m = new Map(); for (const x of items) for (const k of new Set(x.images.map((i) => imageKey(i.url)))) m.set(k, (m.get(k) || 0) + 1); return m; })());
  const real = (m) => {
    if (VIDEO_FILE.test(m.url) || /\.svg(?:[?#]|$)/i.test(m.url)) return false;
    if (m.loaded || m.w) {
      const w = m.w || m.aw || m.nw, h = m.h || m.ah || m.nh;
      if (m.loaded && w && h && (w < CFG.imgSmall || h < CFG.imgSmall)) return false;
      if (!m.loaded && m.aw && m.ah && (m.aw < CFG.imgSmall || m.ah < CFG.imgSmall)) return false;
      if (!m.loaded && m.w && m.w < CFG.imgSmall) return false;   // an unloaded picture still has its box width
      if (m.round && w < CFG.imgRound) return false;
    }
    return (keyCount.get(imageKey(m.url)) || 0) < Math.max(3, CFG.imgShared * n);
  };
  // size variants of one picture are one picture: same file identity, or the same path up to a trailing size token; keep the biggest
  const vkey = (u) => { try { const x = new URL(u); return x.hostname + x.pathname.replace(/\.\w{2,5}$/, '').replace(/[-_.]\d{2,4}(?:x\d{2,4})?$/, '').replace(/\/\d{2,4}x\d{2,4}\//, '/'); } catch { return u; } };
  const area = (m) => (m.w || m.aw || m.nw || 0) * (m.h || m.ah || 1);
  const picked = [];
  for (const m of it.images.filter(real).sort((a, b) => area(b) - area(a))) if (!picked.some((q) => imageKey(q.url) === imageKey(m.url) || vkey(q.url) === vkey(m.url))) picked.push(m);
  const imgs = it.images.filter((m) => picked.includes(m));
  const durationText = it.units.some((u) => DURATION.test(u.text));
  const videos = [];
  const addVideo = (poster, vlink) => { if (poster && vlink && !videos.some((v) => imageKey(v.poster) === imageKey(poster))) videos.push({ poster, link: vlink }); };
  for (const l of it.links) {
    let isV = false; try { const u = new URL(l.href); isV = VIDEO_PATH.test(u.pathname + u.search); } catch { /* skip */ }
    if (!isV || !(l.hasImg || durationText)) continue;
    const inside = it.images.filter((m) => m.inLink === l.href && !VIDEO_FILE.test(m.url) && (m.w >= CFG.imgSmall || !m.w)).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const still = inside || imgs[0];
    if (still) addVideo(still.url, l.href);
  }
  for (const v of it.videos) { const still = v.poster || (imgs[0] && imgs[0].url); addVideo(still, v.inLink || link || (v.src || null)); }
  for (const f of it.frames) {
    let m = f.src.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/i);
    if (m) { addVideo(`https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`, `https://www.youtube.com/watch?v=${m[1]}`); continue; }
    m = f.src.match(/player\.vimeo\.com\/video\/(\d+)/i);
    if (m && imgs[0]) { addVideo(imgs[0].url, `https://vimeo.com/${m[1]}`); continue; }
    if (/\/embed\/|\/videos\/embed|player\./i.test(f.src) && imgs[0]) addVideo(imgs[0].url, f.src);
  }
  const { images, stills } = (() => { const stillKeys = new Set(videos.map((v) => imageKey(v.poster))); return { images: dedupeImages(imgs.map((m) => m.url)).filter((u) => !stillKeys.has(imageKey(u))), stills: videos }; })();
  void origin;
  return { images, videos: stills };
}
