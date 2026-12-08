// Page-side reader: what the accessibility tree drops. For each post block (found by its data-bb-ref) it reads pictures,
// video stills, time, link, author and the block's position. Runs INSIDE the page (stringified into IN_PAGE),
// so readFields() must not use anything outside itself: no imports, no module-level names.
//
//   reqs: [{ ref, skip }]   skip = ref of a header element whose anchors must not be taken as author/link.
//   -> [{ ref, missing } | { ref, images, posters, time, link, authorHref, author, x, y, w, h, dbg }]
export function readFields(reqs) {
  // ---- SITE_HINTS: per-site facts, allowed only where module 0 measured a failure. Everything else is generic. ----
  // urn:li:(activity|share|ugcPost):<id> has no anchor on the page; the post lives at /feed/update/<urn>/ (seen on LinkedIn).
  const SITE_HINTS = { urnLink: [{ re: /^urn:li:(?:activity|share|ugcPost):\d{15,20}$/, path: (u) => '/feed/update/' + u + '/' }] };
  const urnToLink = (urn, origin) => { for (const h of SITE_HINTS.urnLink) if (h.re.test(urn)) return origin + h.path(urn); return null; };
  const decode = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
  const urnsIn = (v) => (decode(String(v == null ? '' : v)).match(/urn:[a-z]+:[a-zA-Z]+:\d{6,}/g) || []);
  if (reqs === 'helpers') return { urnToLink, urnsIn };   // pure helpers for tests (no DOM)

  const deepQ = (sel) => {   // first match in the document or any open shadow root
    const f = (root) => { const r = root.querySelector(sel); if (r) return r; for (const h of root.querySelectorAll('*')) if (h.shadowRoot) { const x = f(h.shadowRoot); if (x) return x; } return null; };
    return f(document);
  };
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return null; } };

  // ---- pictures ----
  const bestSrcset = (s) => {
    let best = null, bw = -1;
    for (const part of s.split(',')) { const [u, d] = part.trim().split(/\s+/); const w = parseFloat(d) || 1; if (u && w >= bw) { best = u; bw = w; } }
    return best;
  };
  const imgUrl = (i) => {
    const ss = i.getAttribute('srcset') || i.getAttribute('data-srcset');
    if (ss) { const b = bestSrcset(ss); if (b) return b; }
    return i.getAttribute('data-src') || i.getAttribute('data-delayed-url') || i.getAttribute('data-lazy-src') || i.currentSrc || i.getAttribute('src');
  };
  const small = (i) => {   // avatar / icon / 1x1
    const r = i.getBoundingClientRect();
    const w = r.width || +i.getAttribute('width') || i.naturalWidth || 0, h = r.height || +i.getAttribute('height') || i.naturalHeight || 0;
    if (w && h && (w < 90 || h < 90)) return true;
    const alt = (i.alt || '') + ' ' + (i.className || '') + ' ' + (i.getAttribute('src') || '');
    if (/avatar|profile[- ]?(photo|picture|image)|emoji|icon|logo|pixel|spacer/i.test(alt)) return true;
    const cs = getComputedStyle(i);
    return !!(cs.borderRadius && /50%/.test(cs.borderRadius) && w < 130);
  };
  const readImages = (el) => {
    const out = [];
    for (const i of el.querySelectorAll('img')) { if (small(i)) continue; const u = abs(imgUrl(i)); if (u && !u.startsWith('data:') && !out.includes(u)) out.push(u); }
    return out;
  };
  // video stills: any element with a poster-ish attribute (custom players), plus <video> without poster -> nearest <img> in its parent
  const POSTER_ATTRS = ['poster', 'data-poster', 'data-poster-url', 'preview', 'preview-url', 'data-preview'];
  const readPosters = (el) => {
    const out = [];
    const add = (raw) => { const u = raw && abs(raw); if (u && !u.startsWith('data:') && !out.includes(u)) out.push(u); };
    for (const e of el.querySelectorAll('[poster],[data-poster],[data-poster-url],[preview],[preview-url],[data-preview]')) {
      for (const a of POSTER_ATTRS) { const v = e.getAttribute(a); if (v && /^(https?:)?\/|^https?:/i.test(v)) { add(v); break; } }
    }
    for (const v of el.querySelectorAll('video:not([poster])')) { const i = v.parentElement && v.parentElement.querySelector('img'); if (i && !small(i)) add(imgUrl(i)); }
    return out;
  };

  // ---- time ----
  const dateOf = (v) => (v && v.length < 80 && /\d{4}/.test(v) && !isNaN(Date.parse(v.replace(/ at /, ' '))) ? new Date(Date.parse(v.replace(/ at /, ' '))).toISOString() : null);
  const readTime = (el, timeEl) => {
    if (timeEl) return timeEl.getAttribute('datetime');
    for (const e of [el, ...el.querySelectorAll('*')]) {
      for (const a of e.getAttributeNames()) if (/^(datetime|created|timestamp|created-timestamp|data-timestamp)$/i.test(a)) return e.getAttribute(a);
    }
    for (const e of el.querySelectorAll('[aria-label],[title]')) { const t = dateOf(e.getAttribute('aria-label') || e.getAttribute('title')); if (t) return t; }
    return null;
  };
  const timeFromAnchor = (pa) => {   // the permalink anchor itself: title / aria-label / descendant time or [datetime]
    const d = pa.querySelector('time[datetime],[datetime]');
    let t = (d && d.getAttribute('datetime')) || dateOf(pa.getAttribute('title')) || dateOf(pa.getAttribute('aria-label')) || null;
    if (!t) for (const e of pa.querySelectorAll('[aria-label],[title]')) { t = dateOf(e.getAttribute('aria-label')) || dateOf(e.getAttribute('title')); if (t) break; }
    return t;
  };

  // ---- link ----
  const POSTISH = /\/(status|comments|posts?|update|activity|article|story|p)\//i;
  const anchorsOf = (el, hdr) => [...el.querySelectorAll('a[href]')].filter((a) => !a.getAttribute('href').startsWith('#') && !a.getAttribute('href').startsWith('javascript') && !(hdr && hdr.contains(a)));
  const readLink = (el, timeEl, anchors, idScope) => {
    // anchor wrapping <time>, else 'permalink' attribute, else post-ish href
    const ta = timeEl && timeEl.closest('a[href]'); if (ta) return abs(ta.getAttribute('href'));
    for (const e of [el, ...el.querySelectorAll('[permalink],[content-href]')]) { const v = e.getAttribute('permalink') || e.getAttribute('content-href'); if (v) return abs(v); }
    const a = anchors.find((a) => POSTISH.test(a.getAttribute('href'))); if (a) return abs(a.getAttribute('href'));
    // no anchor: the post id may sit in an attribute value (data-urn, data-id, JSON-ish blobs) on the block, its descendants or 4 ancestors
    for (const e of idScope) for (const at of e.getAttributeNames()) for (const u of urnsIn(e.getAttribute(at))) { const l = urnToLink(u, location.origin); if (l) return l; }
    return null;
  };

  // ---- author ----
  const readAuthor = (el, anchors, link) => {
    let author = el.getAttribute('author') || (el.querySelector('[author]') || { getAttribute() { return null; } }).getAttribute('author') || null;
    if (!author) { const a = el.querySelector('[rel~=author],[itemprop=author]'); if (a) author = (a.textContent || '').trim(); }
    if (!author) {
      const a = anchors.find((a) => { const t = (a.textContent || '').trim(); return t && t.length < 60 && a.href !== link && !/^#/.test(t) && !/^(\d|View |Open |Hide |Skip )/.test(t); });
      if (a) author = (a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\s+/g, ' ');
    }
    const aa = anchors.find((a) => /\/(in|company|school|user|u|channel)\/[^/]+/i.test(a.getAttribute('href')) || (author && (a.textContent || '').replace(/\s+/g, ' ').trim().startsWith(author)));
    return { author, authorHref: aa ? abs(aa.getAttribute('href')) : null };
  };

  // ---- diagnosis, only when something is missing: structure, never text ----
  const whyNoLink = (el, anchors, idScope) => {
    const hrefs = anchors.slice(0, 15).map((a) => { try { return new URL(a.href).pathname.slice(0, 60); } catch { return null; } });
    const urns = new Set(), idAttrs = [];
    for (const e of idScope) for (const a of e.getAttributeNames()) {
      const v = decode(e.getAttribute(a) || '');
      for (const u of urnsIn(v)) urns.add(a + '=' + u);
      if (idAttrs.length < 10 && (/urn/i.test(v) || /(?<!\d)\d{15,20}(?!\d)/.test(v))) idAttrs.push({ attr: a, value: v.slice(0, 80) });
    }
    const menus = [...el.querySelectorAll('button,[role=button]')].map((b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()).filter((n) => /more|options|actions|menu|^[…⋯.]+$/i.test(n) && n.length < 60);
    return { hrefs, urns: [...urns].slice(0, 5), idAttrs, menuButtons: [...new Set(menus)].slice(0, 5) };
  };

  const out = [];
  for (const { ref, skip } of reqs) {
    const el = deepQ('[data-bb-ref="' + ref + '"]');
    if (!el) { out.push({ ref, missing: true }); continue; }
    const hdr = skip ? deepQ('[data-bb-ref="' + skip + '"]') : null;
    const timeEl = el.querySelector('time[datetime]');
    const anchors = anchorsOf(el, hdr);
    const idScope = [el, ...el.querySelectorAll('*')];
    { let p = el.parentElement; for (let k = 0; p && k < 4; k++, p = p.parentElement) idScope.push(p); }
    let time = readTime(el, timeEl);
    const link = readLink(el, timeEl, anchors, idScope);
    const pa = link ? anchors.find((a) => abs(a.getAttribute('href')) === link) || null : null;
    if (!time && pa) time = timeFromAnchor(pa);
    const { author, authorHref } = readAuthor(el, anchors, link);
    let dbg = link ? null : whyNoLink(el, anchors, idScope);
    if (!time && pa) {   // tag + attribute NAMES only: shows where the page keeps the time
      dbg = dbg || {};
      dbg.time_anchor = [pa, ...pa.querySelectorAll('*')].slice(0, 15).map((e) => e.tagName.toLowerCase() + '[' + e.getAttributeNames().join(',') + ']');
    }
    const r = el.getBoundingClientRect();
    out.push({ ref, images: readImages(el), posters: readPosters(el), time, link, authorHref, author, y: Math.round(r.top + scrollY), h: Math.round(r.height), x: Math.round(r.left + scrollX), w: Math.round(r.width), dbg });
  }
  return out;
}

export const urnToLink = (urn, origin) => readFields('helpers').urnToLink(urn, origin);
export const urnsIn = (v) => readFields('helpers').urnsIn(v);
// Expression for executeScript / evaluate: IN_PAGE + '(' + JSON.stringify(reqs) + ')'
export const IN_PAGE = `(${readFields.toString()})`;
