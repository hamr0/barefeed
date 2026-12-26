// Shared M0 extractor. One generic extractor, no per-site selectors. No Node-only imports:
// run.mjs (barebrowse test bench) imports this file; so did the Firefox test bench add-on, deleted when M0 was done.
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
    const node = { role: m[2], name: (m[3] || '').replace(/\\"/g, '"'), ref: m[4] || null, selected: /\[[^\]]*\bselected\b[^\]]*\]/.test(line), expanded: /\[[^\]]*\bexpanded=(?:true|false)\b[^\]]*\]/.test(line), children: [], depth };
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

// ---------- block finder, layered, strongest signal first ----------
//   1. 'labels': a `feed` role node with >=3 children, else >=3 outermost `article` nodes outside page chrome.
//   2. 'repeat': the parent whose children are the most "substantial" siblings, never inside page chrome.
//   (3. 'growth' and 4. the column check need several screens / layout: see extractScreen + finalize.)
const FRAME = new Set(['complementary', 'navigation', 'banner', 'contentinfo', 'search']);
const inFrame = (n) => { for (let x = n; x; x = x.parent) if (FRAME.has(x.role)) return true; return false; };
const substantial = (n) => n.ref && textOf(n).length >= 40 && hasLink(n);
export function findBlocks(root) {
  let feed = null;
  walk(root, (n) => {
    if (n.role !== 'feed') return;
    const c = n.children.filter((k) => k.ref);
    if (c.length >= 3 && (!feed || c.length > feed.kids.length)) feed = { n, kids: c };
  });
  if (feed) return { kids: feed.kids, layer: 'labels', container: feed.n.ref || 'feed', candidates: [] };
  const arts = [];
  const rec = (n) => {
    if (FRAME.has(n.role)) return;                       // nothing inside page chrome is a block
    if (n.role === 'article') { if (n.ref) arts.push(n); return; }   // outermost only: a quoted post stays inside its article
    n.children.forEach(rec);
  };
  rec(root);
  if (arts.length >= 3) return { kids: arts, layer: 'labels', container: 'articles', candidates: [] };
  // score = how much post-sized text the parent's substantial children carry (a feed beats a sidebar list)
  const cands = [];
  walk(root, (p) => {
    if (p.role === 'StaticText' || inFrame(p)) return;
    const kids = p.children.filter(substantial);
    if (kids.length < 3) return;
    const score = kids.reduce((s, k) => s + Math.min(textOf(k).length, 1000), 0);
    cands.push({ p, ref: p.ref, kids, score });
  });
  cands.sort((a, b) => b.score - a.score || b.p.depth - a.p.depth);
  const candidates = cands.slice(0, 3).map(({ ref, kids, score }) => ({ ref, kids, score }));
  return { kids: candidates[0] ? candidates[0].kids : [], layer: 'repeat', container: candidates[0] ? candidates[0].ref : null, candidates };
}

// ---------- ad / suggested label (English + Dutch). A label is the whole line, or "Promoted/Sponsored by <name>".
// Matched against SHORT node names only, so a sentence that merely contains "ad" or "promoted" never matches. ----------
export const AD_RE = /^(?:(?:promoted|sponsored|advertisement|advertentie|gesponsord|gepromoot|suggested|voorgesteld|promotie|aanbevolen|reclame|ad)(?: for you| voor je| voor jou)?:?|(?:promoted|sponsored|gepromoot|gesponsord) (?:by|door)(?: \S.{0,60})?|gesponsorde .{1,40}|view sponsored content|who to follow|wie je kunt volgen)$/i;
const firstHeading = (block) => { let h = null; walk(block, (x) => { if (!h && x.role === 'heading' && x.name) h = x.name.replace(/\s+/g, ' ').trim(); }); return h; };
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
export const CONTEXT_RE = /^(?:(?:.{1,60}? )?(?:reposted(?: this)?|heeft gerepost|reposte|likes this|loves this|celebrates this|supports this|finds this (?:insightful|funny|interesting)|commented on this|replied to this|follows|heeft dit gerepost|vindt dit leuk|heeft hierop gereageerd|reageerde hierop|volgt)|(?:followed by|gevolgd door) .{1,60})$/i;
const CONTEXT_PREFIX_RE = /^(?:followed by|gevolgd door):?$/i;
// Returns { line, hdr, only } or null. hdr = the highest node inside the block whose whole text is the context line
// (author echo + the phrase, whole text short and ending in the phrase); only = the block is nothing but that header. A context phrase only counts before any
// body-sized text, so a post that merely ends a sentence with "likes this" is not a header.
export function socialContext(block) {
  let found = null;
  const leaves = [];
  // a header may be a bare link with only a name (no text child), e.g. a link "<Name> reposted"
  walk(block, (n) => { if (n.name && (n.role === 'StaticText' || (n.role === 'link' && !textOf(n)))) leaves.push(n); });
  for (const n of leaves) {
    const t = n.name.replace(/\s+/g, ' ').trim();
    if (t.length > 80) return null;
    // split form: a leaf that is only the prefix ("Followed by"), then a sibling link/text carrying the name
    if (CONTEXT_PREFIX_RE.test(t) && n.parent) {
      const sib = n.parent.children.slice(n.parent.children.indexOf(n) + 1).find((c) => (c.role === 'link' || c.role === 'StaticText') && (c.name || textOf(c)));
      const name = sib && (sib.role === 'link' ? (cleanAuthor(sib.name) || textOf(sib)) : sib.name.replace(/\s+/g, ' ').trim());
      if (name && name.length <= 60) {
        let hdr = n.parent;
        const own = textOf(hdr);
        while (hdr !== block && hdr.parent && hdr.parent !== block && textOf(hdr.parent) === own) hdr = hdr.parent;
        return { line: t.replace(/\s*:$/, '') + ' ' + name, hdr, only: hdr === block };
      }
    }
    if (CONTEXT_RE.test(t)) { found = n; break; }
  }
  if (!found) return null;
  let hdr = found;
  while (hdr !== block && hdr.parent && textOf(hdr.parent).length <= 80 && CONTEXT_RE.test(textOf(hdr.parent))) hdr = hdr.parent;
  return { line: textOf(hdr) || found.name.replace(/\s+/g, ' ').trim(), hdr, only: hdr === block };
}

// ---------- not-followed signal: a Follow / Join control inside the block means the source is not one the user follows ----------
// Buttons or links named exactly "Follow" / "+ Follow" / "Volgen" / "Join" / "Lid worden"; buttons may also carry the target ("Follow @name",
// seen on LinkedIn and X). "Following", "Unfollow" and "Follow-up" never match (the target form needs a space after the verb).
const NOT_FOLLOWED_EXACT_RE = /^(?:\+\s*)?(?:follow|volgen)$|^(?:join|lid worden)$/i;
const NOT_FOLLOWED_TARGET_RE = /^(?:\+\s*)?(?:follow|volgen) \S.{0,80}$/i;
export function notFollowed(block) {
  let hit = false;
  walk(block, (n) => {
    if (hit || (n.role !== 'button' && n.role !== 'link')) return;
    let t = (n.name || '').replace(/\s+/g, ' ').trim();
    const h = t.length / 2;
    if (t.length % 2 === 0 && t.slice(0, h) === t.slice(h)) t = t.slice(0, h);   // X doubles names: "FollowFollow"
    if (!t && n.role === 'button') walk(n, (x) => { if (!t && x.role === 'StaticText' && x.name.trim()) t = x.name.replace(/\s+/g, ' ').trim(); });
    if (NOT_FOLLOWED_EXACT_RE.test(t) || (n.role === 'button' && NOT_FOLLOWED_TARGET_RE.test(t))) hit = true;
  });
  return hit;
}

// ---------- in-page pass (runs inside the page; no closures) ----------
// reqs: [{ref, skip}] skip = ref of a header element whose anchors must not be taken as author/link.
export function inPage(reqs) {
  // ---- SITE_HINTS: per-site facts, allowed only where module 0 measured a failure. Everything else here is generic. ----
  // urn:li:(activity|share|ugcPost):<id> has no anchor on the page; the post lives at /feed/update/<urn>/ (seen on LinkedIn).
  const SITE_HINTS = { urnLink: [{ re: /^urn:li:(?:activity|share|ugcPost):\d{15,20}$/, path: (u) => '/feed/update/' + u + '/' }] };
  const urnToLink = (urn, origin) => { for (const h of SITE_HINTS.urnLink) if (h.re.test(urn)) return origin + h.path(urn); return null; };
  const decode = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
  const urnsIn = (v) => (decode(String(v == null ? '' : v)).match(/urn:[a-z]+:[a-zA-Z]+:\d{6,}/g) || []);
  if (reqs === 'helpers') return { urnToLink, urnsIn };   // pure helpers for tests (no DOM)
  const deepQ = (sel) => { const f = (root) => { const r = root.querySelector(sel); if (r) return r; for (const h of root.querySelectorAll('*')) if (h.shadowRoot) { const x = f(h.shadowRoot); if (x) return x; } return null; }; return f(document); };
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
    const el = deepQ('[data-bb-ref="' + ref + '"]');
    if (!el) { out.push({ ref, missing: true }); continue; }
    const hdr = skip ? deepQ('[data-bb-ref="' + skip + '"]') : null;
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
    // no anchor: the post id may sit in an attribute value (data-urn, data-id, JSON-ish blobs) on the block, its descendants or 4 ancestors
    const idScope = [el, ...el.querySelectorAll('*')]; { let p = el.parentElement; for (let k = 0; p && k < 4; k++, p = p.parentElement) idScope.push(p); }
    if (!link) {
      outer: for (const e of idScope) for (const a of e.getAttributeNames()) for (const u of urnsIn(e.getAttribute(a))) { const l = urnToLink(u, location.origin); if (l) { link = l; break outer; } }
    }
    // time still missing: look at the permalink anchor itself (title / aria-label / descendant time or [datetime])
    let pa = null;
    if (link) pa = anchors.find((a) => abs(a.getAttribute('href')) === link) || null;
    if (!time && pa) {
      const ok = (v) => v && v.length < 80 && /\d{4}/.test(v) && !isNaN(Date.parse(v.replace(/ at /, ' '))) ? new Date(Date.parse(v.replace(/ at /, ' '))).toISOString() : null;
      const d = pa.querySelector('time[datetime],[datetime]');
      time = (d && d.getAttribute('datetime')) || ok(pa.getAttribute('title')) || ok(pa.getAttribute('aria-label')) || null;
      if (!time) for (const e of pa.querySelectorAll('[aria-label],[title]')) { time = ok(e.getAttribute('aria-label')) || ok(e.getAttribute('title')); if (time) break; }
    }
    // author
    let author = el.getAttribute('author') || (el.querySelector('[author]') || {getAttribute(){return null;}}).getAttribute('author') || null;
    if (!author) { const a = el.querySelector('[rel~=author],[itemprop=author]'); if (a) author = (a.textContent || '').trim(); }
    if (!author) { const a = anchors.find((a) => { const t = (a.textContent || '').trim(); return t && t.length < 60 && a.href !== link && !/^#/.test(t) && !/^(\d|View |Open |Hide |Skip )/.test(t); }); if (a) author = (a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\s+/g, ' '); }
    let authorHref = null;
    { const aa = anchors.find((a) => /\/(in|company|school|user|u|channel)\/[^/]+/i.test(a.getAttribute('href')) || (author && (a.textContent || '').replace(/\s+/g, ' ').trim().startsWith(author))); if (aa) authorHref = abs(aa.getAttribute('href')); }
    let dbg = null;
    if (!link) {
      const hrefs = anchors.slice(0, 15).map((a) => { try { const u = new URL(a.href); return u.pathname.slice(0, 60); } catch { return null; } });
      const urns = new Set(), idAttrs = [];
      for (const e of idScope) for (const a of e.getAttributeNames()) {
        const v = decode(e.getAttribute(a) || '');
        for (const u of urnsIn(v)) urns.add(a + '=' + u);
        if (idAttrs.length < 10 && (/urn/i.test(v) || /(?<!\d)\d{15,20}(?!\d)/.test(v))) idAttrs.push({ attr: a, value: v.slice(0, 80) });
      }
      const menus = [...el.querySelectorAll('button,[role=button]')].map((b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()).filter((n) => /more|options|actions|menu|^[…⋯.]+$/i.test(n) && n.length < 60);
      dbg = { hrefs, urns: [...urns].slice(0, 5), idAttrs, menuButtons: [...new Set(menus)].slice(0, 5) };
    }
    if (!time && pa) {   // structure only (tag + attribute NAMES, no values, no text): shows where the page keeps the time
      dbg = dbg || {};
      dbg.time_anchor = [pa, ...pa.querySelectorAll('*')].slice(0, 15).map((e) => e.tagName.toLowerCase() + '[' + e.getAttributeNames().join(',') + ']');
    }
    const r0 = el.getBoundingClientRect();
    out.push({ ref, images: imgs, posters, time, link, authorHref, author, y: Math.round(r0.top + scrollY), h: Math.round(r0.height), x: Math.round(r0.left + scrollX), w: Math.round(r0.width), dbg });
  }
  return out;
}
export const urnToLink = (urn, origin) => inPage('helpers').urnToLink(urn, origin);
export const urnsIn = (v) => inPage('helpers').urnsIn(v);
export const IN_PAGE = `(${inPage.toString()})`;

// Scroll the nearest scrollable ancestor of the block with this ref (window if none); returns its offset.
export function scrollFeedInPage(ref, px) {
  const deepQ = (sel) => { const f = (root) => { const r = root.querySelector(sel); if (r) return r; for (const h of root.querySelectorAll('*')) if (h.shadowRoot) { const x = f(h.shadowRoot); if (x) return x; } return null; }; return f(document); };
  const anchor = deepQ('[data-bb-ref="' + ref + '"]');
  // scrollBy did not move anything (e.g. focus stuck on a tab): bring the anchor's last sibling (the last feed block) to the top instead
  const fallback = () => { const last = anchor && anchor.parentElement && anchor.parentElement.lastElementChild; (last || anchor)?.scrollIntoView({ block: 'start' }); };
  let e = anchor;
  while (e && e !== document.body && e !== document.documentElement) {
    const cs = getComputedStyle(e);
    if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 20) {
      const before = e.scrollTop; e.scrollBy(0, px);
      if (Math.round(e.scrollTop) === Math.round(before)) { fallback(); return Math.round(e.scrollTop) + ':container:fallback'; }
      return Math.round(e.scrollTop) + ':container';
    }
    e = e.parentElement || (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  }
  const before = window.scrollY; window.scrollBy(0, px);
  if (Math.round(window.scrollY) === Math.round(before) && anchor) { fallback(); return Math.round(window.scrollY) + ':window:fallback'; }
  return Math.round(window.scrollY) + ':window';
}

// In-page fallback: click an open menu entry found by exact text, searching open shadow roots too. Returns the matched text or null.
export function clickMenuTextInPage(patternSource) {
  const re = new RegExp(patternSource, 'i');
  const hit = (root) => {
    for (const e of root.querySelectorAll('*')) {
      const tag = e.tagName.toLowerCase(), role = e.getAttribute('role');
      if (['menuitem', 'menuitemradio', 'menuitemcheckbox', 'option', 'radio'].includes(role) || ['li', 'a', 'button', 'label'].includes(tag) || tag.startsWith('faceplate-') || e.hasAttribute('tabindex')) {
        const t = (e.textContent || '').replace(/\s+/g, ' ').trim();
        if (t && t.length <= 30 && re.test(t) && e.getBoundingClientRect().width > 0) { e.click(); return t; }
      }
      if (e.shadowRoot) { const x = hit(e.shadowRoot); if (x) return x; }
    }
    return null;
  };
  return hit(document);
}

// Scroll the window and every scrolled scrollable container back to the top (so top-of-feed controls are on screen).
export function scrollTopInPage() {
  window.scrollTo(0, 0);
  for (const e of document.querySelectorAll('*')) {
    if (e.scrollTop > 0 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)) e.scrollTop = 0;
  }
  return 'top';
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
const MONTHS = { jan: 0, feb: 1, mar: 2, mrt: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11 };
function absDay(t) {   // "Dec 5", "5 dec." -> noon UTC that day, this year, or last year if that would be in the future
  const m = t.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})$/) || t.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?$/);
  if (!m) return null;
  const [mon, day] = /^\d/.test(m[1]) ? [m[2], +m[1]] : [m[1], +m[2]];
  const mi = MONTHS[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined || day < 1 || day > 31) return null;
  const now = new Date();
  let d = new Date(Date.UTC(now.getUTCFullYear(), mi, day, 12));
  if (d > now) d = new Date(Date.UTC(now.getUTCFullYear() - 1, mi, day, 12));
  return d.toISOString();
}
export function relTime(block) {
  let hit = null;
  walk(block, (n) => {
    if (hit || !n.name || !/^(StaticText|link|generic|time)$/.test(n.role)) return;
    const t = n.name.trim();
    if (t.length >= 20) return;
    // StaticText may carry trailing noise ("2d • Edited"); link/generic names must be the time alone
    const m = t.match(n.role === 'StaticText' ? /^(\d+)\s*(s|min|m|h|uur|u|d|w|mo|y)\b\.?\s*(ago|geleden|•)?/i : /^(\d+)\s*(s|min|m|h|uur|u|d|w|mo|y)\.?(?:\s*(?:ago|geleden|•))?$/i);
    if (m) { hit = { text: t, approx: new Date(Date.now() - Number(m[1]) * UNIT[m[2].toLowerCase()] * 1000).toISOString() }; return; }
    const a = absDay(t);
    if (a) hit = { text: t, approx: a };
  });
  return hit;
}

// "View Testa Sampleson’s profile" (aria-label of a profile anchor) -> "Testa Sampleson"
export const cleanAuthor = (a) => {
  if (!a) return null;
  let t = a.replace(/^(?:View company|View page|Bekijk bedrijf):\s*/i, '');
  t = t.replace(/^View\s+(.+?)[’']s?\s+profile$/i, '$1').trim();
  for (let k = 0; k < 3; k++) t = t.replace(/\s*[•·]\s*(?:1st|2nd|3rd\+?|following|volgend)\s*$/i, '').replace(/\s+(?:verified|premium)\s*$/i, '').trim();
  if (/\s(?:reposted|heeft gerepost|reposte)$/i.test(t)) return null;   // a context header, never an author
  return t || null;
};

// Lines that are only engagement / UI chrome (English + Dutch). Each regex must match the WHOLE trimmed line, so a sentence that merely
// contains these words ("I like this approach") stays.
const CNT = '\\d[\\d.,]*\\s*[kKMm]?';
export const ENGAGEMENT_RE = [
  new RegExp(`^${CNT}\\s+(?:reactions?|likes?|comments?|reposts?|shares?|views?|bookmarks?|upvotes?|downvotes?|points?|replies|reply|quotes?|retweets?|impressions?|reacties?|opmerkingen|weergaven|keer bekeken|vind-ik-leuks?|keer gedeeld)$`, 'i'),
  /^and \d[\d.,]* (?:others?|more)(?: connections?)?(?: like this| liked this)?$/i,
  /^.{1,60} (?:and|en) \d[\d.,]* (?:others?|anderen|andere)$/i,
  /^(?:upvote|downvote|reply|share|save|bookmark|like|comment|repost|send|follow|join|more|…\s*more|\.{3}\s*more|see more|show more|see less|show less|see translation|show translation|translate|nsfw|promoted|verified account|reageer|reageren|delen|opslaan|versturen|verstuur|volgen|lid worden|meer|meer weergeven|toon meer|vertaling bekijken|vertaling weergeven|vertalen|geverifieerd account)$/i,
  /^(?:translated from|vertaald uit) .{1,30}$/i,
  /^\d{1,2}:\d{2}(?::\d{2})?(?:\s*\/\s*\d{1,2}:\d{2}(?::\d{2})?)?$/,
  /^[•·]\s*(?:1st|2nd|3rd\+?|following|volgend)$/i,
  /^(?:visible to anyone(?: on or off linkedin)?|zichtbaar voor iedereen(?: op of buiten linkedin)?)$/i,
];
const isEngagement = (t) => ENGAGEMENT_RE.some((re) => re.test(t));

// StaticText leaves not inside a button; drop author echo, counters, relative-times, markers, and the context header
export function itemText(block, author, skipNode = null) {
  const parts = [];
  const rec = (n, inBtn) => {
    if (n === skipNode) return;
    if (n.role === 'StaticText') {
      const t = n.name.replace(/\s+/g, ' ').trim();
      if (!inBtn && !/^Item \d+ of \d+$/.test(t) && t.length > 1 && !/^[\d.,kKM]+$/.test(t) && !/^\d+\s*(s|m|h|d|w|mo|y|min\.?|uur|u)\b.*(•|ago|geleden)?$/i.test(t) && t !== author && !/^(r\/|u\/)\S+$/.test(t) && !AD_RE.test(t) && !isEngagement(t)) parts.push(t);
      return;
    }
    n.children.forEach((c) => rec(c, inBtn || n.role === 'button' || (n.role === 'link' && author && n.name.startsWith(author)) || (n.role === 'link' && /^[\d.,]+[kKM]?(\s|$)/.test(n.name))));
  };
  rec(block, false);
  return parts.join('\n');
}

// Session state across the screens of one run (refs are stable across screens).
//   seen: block refs already fetched. containers: candidate container ref -> {screens: Map(screen -> Set of kid refs), score}.
//   labelContainers: containers found by layer 1 (labels).
export const createSession = () => ({ seen: new Set(), containers: new Map(), labelContainers: new Set() });

// Items of one screen. treeText = pruned tree text; fetchMeta(reqs) -> inPage() result (async, supplied by the caller).
// `session` = createSession(); a bare Set is accepted as the `seen` set (no growth tracking beyond this call).
export async function extractScreen(treeText, fetchMeta, site, screenNo, session) {
  if (session instanceof Set) session = { ...createSession(), seen: session };
  const seen = session.seen;
  const found = findBlocks(parseTree(treeText));
  // layer 1: one group (the labelled feed). layer 2: up to 3 candidate containers, all fetched so layer 3 can compare them.
  const groups = found.layer === 'labels' ? [{ ref: found.container, kids: found.kids, score: 0 }] : found.candidates;
  const blocks = [], containerOf = new Map();
  for (const g of groups) {
    if (found.layer === 'labels') session.labelContainers.add(g.ref);
    let c = session.containers.get(g.ref);
    if (!c) session.containers.set(g.ref, c = { screens: new Map(), score: 0 });
    c.screens.set(screenNo, new Set(g.kids.map((k) => k.ref)));
    c.score = Math.max(c.score, g.score);
    for (const k of g.kids) if (!containerOf.has(k.ref)) { containerOf.set(k.ref, g.ref); blocks.push(k); }
  }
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
    const author = cleanAuthor(m.author);
    items.push({
      ref: b.ref, screen: screenNo, container: containerOf.get(b.ref), ad: adMarker(b),
      heading: firstHeading(b),
      context: ctx ? ctx.line : null,
      notFollowed: notFollowed(b),
      contextOnly: !!(ctx && ctx.only),
      author,
      text: itemText(b, author, ctx && !ctx.only ? ctx.hdr : null),
      images,
      videos: posters.map((poster) => ({ poster, link })),
      link,
      link_kind: m.link ? 'post' : m.authorHref ? 'author' : null,
      time: m.time || null,
      y: m.y, h: m.h, x: m.x, w: m.w, dbg: m.dbg,
      time_text: relTime(b),
      source: site,
      _fallbackText: textOf(b).slice(0, 200),
    });
  });
  return { items, blockCount: found.kids.length, anchorRef: found.kids[found.kids.length - 1]?.ref, layer: found.layer };   // anchor = LAST block: scrolling it into view always moves forward
}

// Layer 3 (growth): the feed is the container that gained kid refs over the screens; sidebars stay the same.
// Returns { layer, container, grew: {ref: n} } (layer null = nothing to decide on).
function chooseContainer(session) {
  const grew = {};
  let best = null;
  for (const [ref, c] of session.containers) {
    const have = new Set(); let n = 0, first = true;
    for (const s of [...c.screens.keys()].sort((a, b) => a - b)) {
      for (const k of c.screens.get(s)) { if (!have.has(k) && !first) n++; have.add(k); }
      first = false;
    }
    grew[ref] = n;
    if (!best || n > best.n || (n === best.n && n === 0 && c.score > best.score)) best = { ref, n, score: c.score };
  }
  if (session.labelContainers.size) return { layer: 'labels', container: [...session.labelContainers][0], grew: {} };
  if (!best) return { layer: null, container: null, grew };
  return { layer: best.n > 0 ? 'growth' : 'repeat', container: best.ref, grew };
}

// Layer 4 (column check): among items with a rendered width, keep the column (x and w within 24px) with the most items; tie: wider.
function columnCheck(kept) {
  const cols = [];
  for (const i of kept) {
    if (!(i.w > 0)) continue;
    const c = cols.find((c) => Math.abs(c.x - i.x) <= 24 && Math.abs(c.w - i.w) <= 24);
    if (c) c.items.push(i); else cols.push({ x: i.x, w: i.w, items: [i] });
  }
  if (cols.length < 2) return { kept, dropped: [] };
  cols.sort((a, b) => b.items.length - a.items.length || b.w - a.w);
  const keep = new Set(cols[0].items);
  const out = kept.filter((i) => !(i.w > 0) || keep.has(i));
  return { kept: out, dropped: kept.filter((i) => !out.includes(i)).map((i) => ({ author: i.author, text: (i.text || '').slice(0, 60) })) };
}

// All screens -> { kept, ads, feed, dropped_offcolumn, dropped_unlabelled, dropped_social, dropped_notfollowed }. Container choice (labels / growth / repeat) first, then ads;
// then items with a social-context header (likes/reposts/"Followed by"; header-only blocks too, nothing merges into the next post) and items with a
// Follow/Join control (not followed) are dropped and reported; items seen on several screens collapse to one (same link, else same author + text start); then the column check.
export function finalize(all, session = null) {
  let feed = { layer: null, container: null, grew: {} };
  let pool = all;
  if (session) {
    feed = chooseContainer(session);
    if (feed.layer) {
      pool = all.filter((i) => (feed.layer === 'labels' ? session.labelContainers.has(i.container) : i.container === feed.container));
      feed.dropped_containers = {};
      for (const i of all) if (!pool.includes(i)) feed.dropped_containers[i.container] = (feed.dropped_containers[i.container] || 0) + 1;
    }
  }
  // odd one out: when most blocks start with the same heading, blocks lacking it (in-feed promos) are not posts
  const dropped_unlabelled = [];
  const hc = new Map();
  for (const i of pool) if (i.heading) hc.set(i.heading, (hc.get(i.heading) || 0) + 1);
  const top = [...hc.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 3 && top[1] >= 0.6 * pool.length) {
    const odd = pool.filter((i) => i.heading !== top[0]);
    for (const i of odd) dropped_unlabelled.push({ author: i.author, text: (i.text || i._fallbackText || '').slice(0, 60) });
    pool = pool.filter((i) => i.heading === top[0]);
  }
  const ads = pool.filter((i) => i.ad);
  const kept = [];
  const keys = new Set();
  const dropped_social = [], dropped_notfollowed = [];
  for (const i of pool) {
    if (i.ad) continue;
    const text = (i.text || i._fallbackText || '').slice(0, 60);
    if (i.context) { dropped_social.push({ author: i.author, context: i.context, text }); continue; }
    if (i.notFollowed) { dropped_notfollowed.push({ author: i.author, text }); continue; }
    const { ad, _fallbackText, contextOnly, heading, context, notFollowed, ...rest } = i;
    const item = { ...rest, text: rest.text || _fallbackText };
    if (item.link_kind === 'post') delete item.dbg;   // diagnosis only matters when there is no post link
    const key = item.link_kind === 'post' ? item.link : item.author + '|' + item.text.slice(0, 80);
    if (keys.has(key)) continue;
    keys.add(key);
    kept.push(item);
  }
  const col = columnCheck(kept);
  return { kept: col.kept, ads, feed, dropped_offcolumn: col.dropped, dropped_unlabelled, dropped_social, dropped_notfollowed };
}

// ---------- active feed view ("For you", "Most relevant first", ...) ----------
// Selected tab, or a view/sort control whose name carries the active choice. Returns {label, algorithmic, via} or null.
// Pure: takes the tree text. algorithmic = the label looks like a ranked (not chronological) view.
export const ALGO_VIEW_RE = /^(for you|voor jou|most relevant|meest relevant|best|beste|home|popular)/i;
const VIEW_CTRL_RE = /^(?:select\s+)?(?:feed view|sort(?:ed)?(?: by)?|sorteer(?:d)?(?: op)?)\s*:?\s*(\S.*)$/i;
export function detectView(treeText) {
  const cands = [];
  const clean = (t) => t.replace(/\s+/g, ' ').trim();
  walk(parseTree(treeText), (n) => {
    if (n.role === 'tab' && n.selected) {
      let label = null;
      walk(n, (x) => { if (!label && x.role === 'StaticText' && x.name.trim()) label = clean(x.name); });
      if (!label) walk(n, (x) => { if (!label && x.role === 'tab' && x.name.trim()) label = clean(x.name); });
      if (!label && n.name) { const t = clean(n.name), h = t.length / 2; label = t.length % 2 === 0 && t.slice(0, h) === t.slice(h) ? t.slice(0, h) : t; }
      if (label) cands.push({ label, via: 'tab' });
    } else if ((n.role === 'button' || n.role === 'combobox') && n.name) {
      const m = clean(n.name).match(VIEW_CTRL_RE);
      if (m) cands.push({ label: m[1], via: 'control' });
    }
  });
  const all = cands.map((c) => ({ ...c, algorithmic: ALGO_VIEW_RE.test(c.label) }));
  return all.find((c) => c.algorithmic) || all[0] || null;
}

// ---------- switching to the chronological view ----------
// Only view controls are ever returned: never a control whose name is a posting/engagement verb (a tab named "Following" is fine, a button "Follow" is not).
const CHRONO_TAB_RE = /^(following|volgend|recent|latest|nieuwste|new)\b/i;
const CHRONO_CHOICE_RE = /^(?:(?:most recent|recent|newest|latest|nieuwste|meest recent)|(?:new|nieuw)$)/i;   // "New" only as the whole name
const ENGAGE_RE = /\b(follow|unfollow|like|repost|post|subscribe|share|send|reply|comment|connect|join)\b/i;
const MENU_ROLES = ['menuitem', 'menuitemradio', 'option', 'radio'];
const nodeName = (n) => {
  let t = (n.name || '').replace(/\s+/g, ' ').trim();
  const h = t.length / 2;
  if (t.length % 2 === 0 && t.slice(0, h) === t.slice(h)) t = t.slice(0, h);   // X doubles names: "FollowingFollowing"
  if (!t) walk(n, (x) => { if (!t && x.role === 'StaticText' && x.name.trim()) t = x.name.replace(/\s+/g, ' ').trim(); });
  return t;
};
const startName = nodeName;

// -> { ref, label, kind: 'tab' | 'menu' } or null (view already chronological / unknown / nothing safe to click)
export function findViewSwitch(treeText) {
  const v = detectView(treeText);
  if (!v || !v.algorithmic) return null;
  const root = parseTree(treeText), parent = new Map();
  walk(root, (n) => n.children.forEach((c) => parent.set(c, n)));
  if (v.via === 'tab') {
    let sel = null;
    walk(root, (n) => { if (!sel && n.role === 'tab' && n.selected) sel = n; });
    for (let a = sel && parent.get(sel); a; a = parent.get(a)) {
      if (a.role !== 'tablist') continue;
      let hit = null;
      walk(a, (n) => { if (!hit && n.role === 'tab' && n !== sel && n.ref && CHRONO_TAB_RE.test(startName(n))) hit = n; });
      if (hit) return { ref: hit.ref, label: startName(hit), kind: 'tab' };
    }
    return null;
  }
  let ctrl = null;
  walk(root, (n) => {
    if (!ctrl && (n.role === 'button' || n.role === 'combobox') && n.ref && n.name && VIEW_CTRL_RE.test(n.name.replace(/\s+/g, ' ').trim()) && !ENGAGE_RE.test(n.name)) ctrl = n;
  });
  return ctrl ? { ref: ctrl.ref, label: nodeName(ctrl), kind: 'menu' } : null;
}

// Opened sort/view menu -> ref of the "most recent" choice (menu-ish roles preferred), or null.
export function findMenuChoice(treeText) {
  let best = null, rank = 9;
  walk(parseTree(treeText), (n) => {
    if (!n.ref) return;
    const r = MENU_ROLES.includes(n.role) ? 0 : (n.role === 'button' || n.role === 'link' || n.role === 'listitem' || n.role === 'generic') ? 1 : 9;
    const name = nodeName(n);
    if (r < rank && name && CHRONO_CHOICE_RE.test(name) && !ENGAGE_RE.test(name)) { best = n.ref; rank = r; }
  });
  return best;
}

// Names of menu-ish nodes plus the children of open menus/listboxes (for diagnostics when no choice was found). Max 20.
export function menuNamesSeen(treeText) {
  const out = [], seen = new Set();
  const add = (s) => { s = s.slice(0, 80); if (!seen.has(s)) { seen.add(s); out.push(s); } };
  walk(parseTree(treeText), (n) => {
    if (MENU_ROLES.includes(n.role) || n.role === 'menu') { const t = nodeName(n); if (t) add(`${n.role}: ${t}`); }
    if (n.role === 'menu' || n.role === 'listbox') {
      walk(n, (x) => { if (x === n || x.role === 'StaticText') return; const t = nodeName(x); if (t) add(`${n.role} > ${x.role}: ${t}`); });
    }
  });
  return out.slice(0, 20);
}

// The selected tab when it is itself a popup control (has an `expanded` attribute), e.g. X's "Following" sort menu.
export function findSortTab(treeText) {
  let hit = null;
  walk(parseTree(treeText), (n) => { if (!hit && n.role === 'tab' && n.selected && n.expanded && n.ref) hit = { ref: n.ref, label: startName(n) }; });
  return hit;
}

// In-page: click a node by its ref (a view control only; the caller decides what ref is safe).
export function clickRefInPage(ref) {
  const deepQ = (sel) => { const f = (root) => { const r = root.querySelector(sel); if (r) return r; for (const h of root.querySelectorAll('*')) if (h.shadowRoot) { const x = f(h.shadowRoot); if (x) return x; } return null; }; return f(document); };
  const e = deepQ('[data-bb-ref="' + ref + '"]');   // the snapshot sets the attribute on the element inside open shadow roots
  if (!e) return false;
  e.scrollIntoView({ block: 'center' });
  if (typeof e.click === 'function') e.click();
  else for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click']) e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, composed: true, view: window }));
  return true;
}
