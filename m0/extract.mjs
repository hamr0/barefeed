// Shared M0 extractor. One generic extractor, no per-site selectors. No Node-only imports:
// run.mjs (barebrowse test bench) and ext/bg.js (Firefox extension test bench) both import this file.
//
// Pipeline per screen:
//   1. pruned accessibility tree as text (barebrowse snapshot({mode:'read'}) or, in the extension,
//      barebrowse's own ax-snapshot + prune + aria run in-page / in the background).
//   2. findBlocks(): the parent whose children are the most "substantial" siblings = post blocks.
//   3. adMarker(): drop blocks carrying a Promoted/Sponsored/Ad/... label in a short node name.
//   4. inPage(): runs inside the page; maps each block's ref back to its DOM element and reads what
//      the tree drops (image src, <time datetime>, permalink, author).

// ---------- tree parsing (text of snapshot -> nodes) ----------
export function parseTree(text) {
  const root = { role: 'root', name: '', ref: null, children: [], depth: -1 };
  const stack = [root];
  for (const line of text.split('\n')) {
    const m = line.match(/^(\s*)- (\S+)(?: "((?:[^"\\]|\\.)*)")?.*?(?:\[ref=(\d+)\])?\s*$/);
    if (!m) continue;
    const depth = m[1].length / 2;
    const node = { role: m[2], name: (m[3] || '').replace(/\\"/g, '"'), ref: m[4] || null, children: [], depth };
    while (stack[stack.length - 1].depth >= depth) stack.pop();
    node.parent = stack[stack.length - 1];
    node.parent.children.push(node);
    stack.push(node);
  }
  return root;
}
export const walk = (n, fn) => { fn(n); n.children.forEach((c) => walk(c, fn)); };
export const textOf = (n) => { const t = []; walk(n, (x) => { if (x.role === 'StaticText' && x.name) t.push(x.name); }); return t.join(' ').replace(/\s+/g, ' ').trim(); };
const hasLink = (n) => { let f = false; walk(n, (x) => { if (x.role === 'link') f = true; }); return f; };

// ---------- block finder: parent with the most substantial sibling children ----------
const substantial = (n) => n.ref && textOf(n).length >= 40 && hasLink(n);
export function findBlocks(root) {
  // score = how much post-sized text the parent's substantial children carry (a feed beats a sidebar list)
  let best = null;
  walk(root, (p) => {
    if (p.role === 'StaticText') return;
    const kids = p.children.filter(substantial);
    if (kids.length < 3) return;
    const score = kids.reduce((s, k) => s + Math.min(textOf(k).length, 1000), 0);
    if (!best || score > best.score || (score === best.score && p.depth > best.p.depth)) best = { p, kids, score };
  });
  return { kids: best ? best.kids : [] };
}

// ---------- ad / suggested label (English + Dutch). A label is the whole line, or "Promoted/Sponsored by <name>".
// Matched against SHORT node names only, so a sentence that merely contains "ad" or "promoted" never matches. ----------
export const AD_RE = /^(?:(?:promoted|sponsored|advertisement|advertentie|gesponsord|gepromoot|suggested|voorgesteld|promotie|aanbevolen|reclame|ad)(?: for you| voor je| voor jou)?:?|(?:promoted|sponsored|gepromoot|gesponsord) (?:by|door)(?: \S.{0,60})?|gesponsorde .{1,40}|view sponsored content|who to follow|wie je kunt volgen)$/i;
export function adMarker(block) {
  let hit = null;
  walk(block, (x) => {
    if (hit || !x.name) return;
    const n = x.name.replace(/\s+/g, ' ').trim();
    if (n.length <= 80 && AD_RE.test(n)) hit = n.slice(0, 40);
  });
  return hit;
}

// ---------- social context ("X reposted this", "X likes this", ...): a header, not content ----------
export const CONTEXT_RE = /^(?:.{1,60}? )?(?:reposted this|likes this|loves this|celebrates this|supports this|finds this (?:insightful|funny|interesting)|commented on this|replied to this|follows|heeft dit gerepost|vindt dit leuk|heeft hierop gereageerd|reageerde hierop|volgt)$/i;
// Returns { line, hdr, only } or null. hdr = the highest node inside the block whose whole text is the context line
// (author echo + the phrase, whole text short and ending in the phrase); only = the block is nothing but that header. A context phrase only counts before any
// body-sized text, so a post that merely ends a sentence with "likes this" is not a header.
export function socialContext(block) {
  let found = null;
  const leaves = [];
  walk(block, (n) => { if (n.role === 'StaticText' && n.name) leaves.push(n); });
  for (const n of leaves) {
    const t = n.name.replace(/\s+/g, ' ').trim();
    if (t.length > 80) return null;
    if (CONTEXT_RE.test(t)) { found = n; break; }
  }
  if (!found) return null;
  let hdr = found;
  while (hdr !== block && hdr.parent && textOf(hdr.parent).length <= 80 && CONTEXT_RE.test(textOf(hdr.parent))) hdr = hdr.parent;
  return { line: textOf(hdr), hdr, only: hdr === block };
}

// ---------- in-page pass (runs inside the page; no closures) ----------
// reqs: [{ref, skip}] skip = ref of a header element whose anchors must not be taken as author/link.
export function inPage(reqs) {
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return null; } };
  const bestSrcset = (s) => { let best = null, bw = -1;
    for (const part of s.split(',')) { const [u, d] = part.trim().split(/\s+/); const w = parseFloat(d) || 1; if (u && w >= bw) { best = u; bw = w; } }
    return best; };
  const imgUrl = (i) => {
    const ss = i.getAttribute('srcset') || i.getAttribute('data-srcset');
    if (ss) { const b = bestSrcset(ss); if (b) return b; }
    return i.getAttribute('data-src') || i.getAttribute('data-delayed-url') || i.getAttribute('data-lazy-src') || i.currentSrc || i.getAttribute('src');
  };
  const small = (i) => {
    const r = i.getBoundingClientRect();
    const w = r.width || +i.getAttribute('width') || i.naturalWidth || 0, h = r.height || +i.getAttribute('height') || i.naturalHeight || 0;
    if (w && h && (w < 90 || h < 90)) return true;           // avatar / icon / 1x1
    const alt = (i.alt || '') + ' ' + (i.className || '') + ' ' + (i.getAttribute('src') || '');
    if (/avatar|profile[- ]?(photo|picture|image)|emoji|icon|logo|pixel|spacer/i.test(alt)) return true;
    const cs = getComputedStyle(i); if (cs.borderRadius && /50%/.test(cs.borderRadius) && w < 130) return true;
    return false;
  };
  const out = [];
  for (const { ref, skip } of reqs) {
    const el = document.querySelector('[data-bb-ref="' + ref + '"]');
    if (!el) { out.push({ ref, missing: true }); continue; }
    const hdr = skip ? document.querySelector('[data-bb-ref="' + skip + '"]') : null;
    // images
    const imgs = [];
    for (const i of el.querySelectorAll('img')) { if (small(i)) continue; const u = abs(imgUrl(i)); if (u && !u.startsWith('data:') && !imgs.includes(u)) imgs.push(u); }
    // video stills: any element with a poster-ish attribute (custom players), plus <video> without poster -> nearest <img> in its parent
    const posters = [];
    const addPoster = (raw) => { const u = raw && abs(raw); if (u && !u.startsWith('data:') && !posters.includes(u)) posters.push(u); };
    for (const e of el.querySelectorAll('[poster],[data-poster],[data-poster-url],[preview],[preview-url],[data-preview]')) {
      for (const a of ['poster', 'data-poster', 'data-poster-url', 'preview', 'preview-url', 'data-preview']) { const v = e.getAttribute(a); if (v && /^(https?:)?\/|^https?:/i.test(v)) { addPoster(v); break; } }
    }
    for (const v of el.querySelectorAll('video:not([poster])')) { const i = v.parentElement && v.parentElement.querySelector('img'); if (i && !small(i)) addPoster(imgUrl(i)); }
    // time
    let time = null, timeEl = el.querySelector('time[datetime]');
    if (timeEl) time = timeEl.getAttribute('datetime');
    if (!time) for (const e of [el, ...el.querySelectorAll('*')]) {
      for (const a of e.getAttributeNames()) if (/^(datetime|created|timestamp|created-timestamp|data-timestamp)$/i.test(a)) { time = e.getAttribute(a); break; }
      if (time) break;
    }
    if (!time) for (const e of el.querySelectorAll('[aria-label],[title]')) {
      const v = e.getAttribute('aria-label') || e.getAttribute('title');
      if (v && v.length < 80 && /\d{4}/.test(v) && !isNaN(Date.parse(v.replace(/ at /, ' ')))) { time = new Date(Date.parse(v.replace(/ at /, ' '))).toISOString(); break; }
    }
    // permalink: anchor wrapping <time>, else 'permalink' attribute, else post-ish href, else first long-text anchor
    let link = null;
    const ta = timeEl && timeEl.closest('a[href]'); if (ta) link = abs(ta.getAttribute('href'));
    if (!link) for (const e of [el, ...el.querySelectorAll('[permalink],[content-href]')]) { const v = e.getAttribute('permalink') || e.getAttribute('content-href'); if (v) { link = abs(v); break; } }
    const anchors = [...el.querySelectorAll('a[href]')].filter((a) => !a.getAttribute('href').startsWith('#') && !a.getAttribute('href').startsWith('javascript') && !(hdr && hdr.contains(a)));
    if (!link) { const a = anchors.find((a) => /\/(status|comments|posts?|update|activity|article|story|p)\//i.test(a.getAttribute('href'))); if (a) link = abs(a.getAttribute('href')); }
    // author
    let author = el.getAttribute('author') || (el.querySelector('[author]') || {getAttribute(){return null;}}).getAttribute('author') || null;
    if (!author) { const a = el.querySelector('[rel~=author],[itemprop=author]'); if (a) author = (a.textContent || '').trim(); }
    if (!author) { const a = anchors.find((a) => { const t = (a.textContent || '').trim(); return t && t.length < 60 && a.href !== link && !/^#/.test(t) && !/^(\d|View |Open |Hide |Skip )/.test(t); }); if (a) author = (a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\s+/g, ' '); }
    let authorHref = null;
    { const aa = anchors.find((a) => /\/(in|company|school|user|u|channel)\/[^/]+/i.test(a.getAttribute('href')) || (author && (a.textContent || '').replace(/\s+/g, ' ').trim().startsWith(author))); if (aa) authorHref = abs(aa.getAttribute('href')); }
    let dbg = null;
    if (!link) {
      const hrefs = anchors.slice(0, 15).map((a) => { try { const u = new URL(a.href); return u.pathname.slice(0, 60); } catch { return null; } });
      const urns = new Set();
      for (const e of [el, ...el.querySelectorAll('*')]) for (const a of e.getAttributeNames()) { const v = e.getAttribute(a) || ''; const m = v.match(/urn:[a-z]+:[a-zA-Z]+:\d+/); if (m) urns.add(a + '=' + m[0]); }
      dbg = { hrefs, urns: [...urns].slice(0, 5) };
    }
    const r0 = el.getBoundingClientRect();
    out.push({ ref, images: imgs, posters, time, link, authorHref, author, y: Math.round(r0.top + scrollY), h: Math.round(r0.height), dbg });
  }
  return out;
}
export const IN_PAGE = `(${inPage.toString()})`;

// Scroll the nearest scrollable ancestor of the block with this ref (window if none); returns its offset.
export function scrollFeedInPage(ref, px) {
  let e = document.querySelector('[data-bb-ref="' + ref + '"]');
  while (e && e !== document.body && e !== document.documentElement) {
    const cs = getComputedStyle(e);
    if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 20) { e.scrollBy(0, px); return Math.round(e.scrollTop) + ':container'; }
    e = e.parentElement;
  }
  window.scrollBy(0, px); return Math.round(window.scrollY) + ':window';
}

// Picture identity: trailing id token of the filename (no extension, size or query params) plus its directory,
// so preview.redd.it/<slug>-v0-<id>.jpg?width=.. and i.redd.it/<id>.jpg collide, while LinkedIn document pages
// (.../feedshare-document-images_480/<x>/1/<n>, .../2/<n>) keep distinct directories and stay apart.
export function imageKey(u) {
  let x; try { x = new URL(u); } catch { return u; }
  const parts = x.pathname.split('/').filter(Boolean);
  const file = (parts.pop() || '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
  const token = file.split('-').pop();
  return token.length >= 8 ? parts.join('/') + '|' + token : x.host + x.pathname;   // short/odd names: fall back to full path
}
// Keep one URL per identity; prefer the one with no query (original), then the fewest query params, then first seen.
export function dedupeImages(urls) {
  const best = new Map();
  for (const u of urls) {
    const k = imageKey(u), n = [...new URL(u).searchParams].length;
    const cur = best.get(k);
    if (!cur || n < cur.n) best.set(k, { u, n });
  }
  return [...best.values()].map((b) => b.u);
}

// relative time text ("5h •", "1 min. ago", "2d") -> {text, approx ISO}. Approximate by nature; kept apart from exact `time`.
const UNIT = { s: 1, m: 60, min: 60, h: 3600, u: 3600, uur: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000 };
export function relTime(block) {
  let hit = null;
  walk(block, (n) => {
    if (hit || n.role !== 'StaticText') return;
    const m = n.name.trim().match(/^(\d+)\s*(s|min|m|h|uur|u|d|w|mo|y)\b\.?\s*(ago|geleden|•)?/i);
    if (m && n.name.trim().length < 20) hit = { text: n.name.trim(), approx: new Date(Date.now() - Number(m[1]) * UNIT[m[2].toLowerCase()] * 1000).toISOString() };
  });
  return hit;
}

// StaticText leaves not inside a button; drop author echo, counters, relative-times, markers, and the context header
export function itemText(block, author, skipNode = null) {
  const parts = [];
  const rec = (n, inBtn) => {
    if (n === skipNode) return;
    if (n.role === 'StaticText') {
      const t = n.name.replace(/\s+/g, ' ').trim();
      if (!inBtn && !/^Item \d+ of \d+$/.test(t) && t.length > 1 && !/^[\d.,kKM]+$/.test(t) && !/^\d+\s*(s|m|h|d|w|mo|y|min\.?|uur|u)\b.*(•|ago|geleden)?$/i.test(t) && t !== author && !/^(r\/|u\/)\S+$/.test(t) && !AD_RE.test(t)) parts.push(t);
      return;
    }
    n.children.forEach((c) => rec(c, inBtn || n.role === 'button' || (n.role === 'link' && author && n.name.startsWith(author)) || (n.role === 'link' && /^[\d.,]+[kKM]?(\s|$)/.test(n.name))));
  };
  rec(block, false);
  return parts.join('\n');
}

// Items of one screen. treeText = pruned tree text; fetchMeta(reqs) -> inPage() result (async, supplied by the caller).
export async function extractScreen(treeText, fetchMeta, site, screenNo, seen) {
  const { kids: blocks } = findBlocks(parseTree(treeText));
  const fresh = blocks.filter((b) => !seen.has(b.ref));
  const ctxs = fresh.map(socialContext);
  const meta = await fetchMeta(fresh.map((b, i) => ({ ref: b.ref, skip: ctxs[i] && !ctxs[i].only ? ctxs[i].hdr.ref : null })));
  const items = [];
  fresh.forEach((b, i) => {
    seen.add(b.ref);
    const m = meta[i];
    const ctx = ctxs[i];
    // video stills move out of images into videos[{poster, link}]; link = the item's link back to the original
    const link = m.link || m.authorHref || null;
    const posters = dedupeImages(m.posters || []);
    const pk = new Set(posters.map(imageKey));
    const images = dedupeImages(m.images || []).filter((u) => !pk.has(imageKey(u)));
    items.push({
      ref: b.ref, screen: screenNo, ad: adMarker(b),
      context: ctx ? ctx.line : null,
      contextOnly: !!(ctx && ctx.only),
      author: m.author || null,
      text: itemText(b, m.author, ctx && !ctx.only ? ctx.hdr : null),
      images,
      videos: posters.map((poster) => ({ poster, link })),
      link,
      link_kind: m.link ? 'post' : m.authorHref ? 'author' : null,
      time: m.time || null,
      y: m.y, h: m.h, dbg: m.dbg,
      time_text: relTime(b),
      source: site,
      _fallbackText: textOf(b).slice(0, 200),
    });
  });
  return { items, blockCount: blocks.length, anchorRef: blocks[0]?.ref };
}

// All screens -> { kept, ads }. Header-only blocks (a block that is just a social-context line) merge into the next
// post as its `context`; items seen on several screens collapse to one (same link, else same author + text start).
export function finalize(all) {
  const ads = all.filter((i) => i.ad);
  const kept = [];
  const keys = new Set();
  let pending = null;
  for (const i of all) {
    if (i.ad) continue;
    if (i.contextOnly) { pending = i.context; continue; }
    const { ad, _fallbackText, contextOnly, ...rest } = i;
    const item = { ...rest, text: rest.text || _fallbackText };
    if (pending && !item.context) item.context = pending;
    pending = null;
    const key = item.link_kind === 'post' ? item.link : item.author + '|' + item.text.slice(0, 80);
    if (keys.has(key)) continue;
    keys.add(key);
    kept.push(item);
  }
  return { kept, ads };
}
