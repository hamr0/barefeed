// Comparison reader, page side: read each post item by its PARTS (no roles decided here).
//   groups: [[Element]] one array of elements per item (a DOM-shape item may be several sibling rows; a tree block is one element)
//   -> per item { units, links, images, videos, frames, auth, ctl, time, probe }
//     units   block-level text pieces in document order: { ord, text, path, heading, fig }  (inline a/em/strong/span stay inside their block's text)
//     links   every anchor: { ord(unitOrd), href, text, pre, heading, hasImg, path }       pre = the 12 characters before it in its block
//     images  { ord, url, w, h, aw, ah, nw, loaded, round, inLink, bg, noscript }          url = the largest of src / srcset / data-src / <picture>
//     videos  <video> elements { ord, poster, src, inLink };  frames  <iframe> { ord, src }
//     auth    elements marked as author by the page: rel=author, itemprop=author/creator, .p-author, .h-card { text, href }
//     ctl     the item's repeated-control keys: leaf texts, aria-labels, attribute names (digits masked)
//     probe   what the page itself shows (independent of the choices made later): { media, video }
// Runs INSIDE the page (stringified): no imports, no module-level names.
export function readParts(groups, opts = {}) {
  const base = opts.base || location.href;
  const abs = (u) => { try { const x = new URL(u, base).href; return /^https?:/.test(x) ? x : null; } catch { return null; } };
  const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const mask = (s) => s.replace(/\d/g, '0');
  const SKIP = new Set(['script', 'style', 'template', 'svg', 'head', 'link', 'meta', 'canvas', 'select', 'option', 'textarea', 'input', 'path']);
  const CTL_SKIP = /^(?:class|id|href|src|style|alt|width|height|srcset|sizes|loading|target|d|fill|viewbox|xmlns|title|type|name|value|content|for|tabindex|decoding|fetchpriority|crossorigin|data-bb-ref|rel|role|aria-hidden|focusable|stroke.*|clip.*|transform|points|cx|cy|r|x|y|rx|ry|data-nosnippet|lang|dir)$/i;
  const AUTH = '[rel~="author"],[itemprop="author"],[itemprop="creator"],.p-author,.h-card';
  const HEAD = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  const cssDisplay = (e) => getComputedStyle(e).display;
  const inlineDisp = (d) => d.startsWith('inline') || d === 'contents';
  const hasBlockDesc = (e) => { for (const d of e.querySelectorAll('*')) if (!SKIP.has(d.tagName.toLowerCase()) && !inlineDisp(cssDisplay(d))) return true; return false; };

  const bestSrcset = (s) => {   // largest w / x descriptor; entries are separated by a comma + space (urls may hold commas)
    let best = null, bw = -1;
    for (const part of String(s).split(/,\s+|,(?=\S+\s+\d)/)) { const [u, d] = part.trim().split(/\s+/); const w = parseFloat(d) || 1; if (u && w >= bw) { best = u; bw = w; } }
    return best;
  };
  const imgUrls = (img) => {   // [bestUrl, ...every other candidate] as absolute urls
    const sets = [img.getAttribute('srcset'), img.getAttribute('data-srcset')];
    if (img.parentElement && img.parentElement.tagName === 'PICTURE') for (const s of img.parentElement.querySelectorAll('source')) sets.push(s.getAttribute('srcset') || s.getAttribute('data-srcset'));
    const cands = sets.filter(Boolean).map(bestSrcset).filter(Boolean);
    const plain = ['data-src', 'data-original', 'data-lazy-src', 'data-delayed-url', 'data-lazy', 'data-hi-res-src', 'src'].map((a) => img.getAttribute(a)).concat([img.currentSrc]);
    const all = [...cands, ...plain].map((u) => (u && !/^data:/i.test(u) ? abs(u) : null)).filter(Boolean);
    return all;
  };
  const roundish = (e) => /50%|9999|1000px/.test(getComputedStyle(e).borderRadius || '');
  const BIG_VIDEO_PATH = /\/(?:watch|w|talks?|videos?|shorts?|clips?|reels?|embed|v)(?:\/|\?|$)/i;

  const readItem = (els) => {
    const out = { units: [], links: [], images: [], videos: [], frames: [], auth: [], ctl: [], time: null, probe: { media: false, video: false } };
    let ord = 0, cur = null;
    const st = { path: '', heading: 0, fig: 0 };
    const flush = () => { if (cur) { cur.text = squash(cur.text); if (cur.text) out.units.push(cur); cur = null; } };
    const text = (v) => { if (!cur) cur = { ord: ord++, text: '', path: st.path, heading: st.heading > 0, fig: st.fig > 0 }; cur.text += v; };
    const pushImg = (rec) => { rec.ord = ord++; out.images.push(rec); };

    function visit(e, depth, root) {
      const tag = e.tagName.toLowerCase();
      if (SKIP.has(tag)) return;
      if (tag === 'noscript') {
        if (e.parentElement && e.parentElement.querySelector('img')) return;
        for (const m of (e.textContent || '').matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["']/gi)) { const u = abs(m[1]); if (u) pushImg({ url: u, noscript: true, w: 0, h: 0, aw: 0, ah: 0, nw: 0, loaded: false, round: false, inLink: null }); }
        return;
      }
      const disp = cssDisplay(e);
      if (disp !== 'contents' && e.checkVisibility && !e.checkVisibility({ checkVisibilityCSS: true })) return;
      const role = e.getAttribute('role');
      if (tag === 'button' || role === 'button' || tag === 'summary') return;   // controls, never text
      if (e.matches(AUTH)) { const t = squash(e.textContent); if (t && t.length <= 80) { const a = e.closest('a[href]') || e.querySelector('a[href]'); out.auth.push({ text: t, href: a ? abs(a.getAttribute('href')) : null }); } }
      if (e.matches('time[datetime]') && !out.time) out.time = e.getAttribute('datetime');
      if (tag === 'img') {
        const r = e.getBoundingClientRect(), urls = imgUrls(e), a = e.closest('a[href]');
        if (urls.length) pushImg({ url: urls[0], alts: urls.slice(1, 6), w: Math.round(r.width), h: Math.round(r.height), aw: +e.getAttribute('width') || 0, ah: +e.getAttribute('height') || 0, nw: e.naturalWidth || 0, loaded: !!(e.complete && e.naturalWidth), round: roundish(e), inLink: a ? abs(a.getAttribute('href')) : null });
        return;
      }
      if (tag === 'video') {
        const a = e.closest('a[href]');
        out.videos.push({ ord: ord++, poster: abs(e.getAttribute('poster') || e.getAttribute('data-poster') || ''), src: abs(e.currentSrc || e.getAttribute('src') || ''), inLink: a ? abs(a.getAttribute('href')) : null });
        return;
      }
      if (tag === 'iframe') { const s = abs(e.getAttribute('src') || e.getAttribute('data-src') || ''); if (s) out.frames.push({ ord: ord++, src: s }); return; }
      const isHead = e.matches(HEAD), isFig = tag === 'figure' || tag === 'figcaption';
      const block = depth === 0 || !inlineDisp(disp) || hasBlockDesc(e);
      if (disp !== 'contents' && disp !== 'inline') {   // pictures set as a CSS background of a box
        const bg = getComputedStyle(e).backgroundImage;
        if (bg && bg !== 'none' && /url\(/.test(bg)) {
          const r = e.getBoundingClientRect(), m = bg.match(/url\(["']?([^"')]+)["']?\)/);
          if (m && r.width >= 90 && r.height >= 90 && !/^data:/i.test(m[1])) { const u = abs(m[1]); if (u) pushImg({ url: u, bg: true, w: Math.round(r.width), h: Math.round(r.height), aw: 0, ah: 0, nw: 0, loaded: true, round: roundish(e), inLink: null }); }
        }
      }
      if (tag === 'a' && e.getAttribute('href') && !/^(#|javascript:)/i.test(e.getAttribute('href'))) {
        const href = abs(e.getAttribute('href'));
        if (href && !/^https?:\/\/[^/]+\/?#/.test(href)) out.links.push({ ord: cur ? cur.ord : ord, href, text: squash(e.textContent), pre: cur ? squash(cur.text).slice(-12) : '', heading: !!e.closest(HEAD) || !!e.querySelector(HEAD), hasImg: !!e.querySelector('img,picture,video'), path: st.path });
      }
      const saved = { path: st.path, heading: st.heading, fig: st.fig };
      if (block) { flush(); st.path = (st.path ? st.path + '>' : '') + tag; }
      if (isHead) st.heading++;
      if (isFig) st.fig++;
      for (let n = e.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) text(n.nodeValue);
        else if (n.nodeType === 1) { if (n.tagName === 'BR') text(' '); else visit(n, depth + 1, root); }
      }
      if (block) flush();
      st.path = saved.path; st.heading = saved.heading; st.fig = saved.fig;
    }

    els.forEach((el, k) => { st.path = els.length > 1 ? 'r' + k : ''; visit(el, 0, el); flush(); });

    // control keys: leaf texts, aria-labels, attribute names (same rule as controlCounts)
    const keys = new Set();
    for (const el of els) for (const e of [el, ...el.querySelectorAll('*')]) ctlKeys(e, keys);
    out.ctl = [...keys];
    // what the page shows by itself
    const all = els.flatMap((el) => [...(el.matches('img,video,iframe') ? [el] : []), ...el.querySelectorAll('img,video,iframe')]);
    out.probe.media = all.some((m) => { const r = m.getBoundingClientRect(); return m.tagName !== 'IFRAME' ? r.width >= 150 && r.height >= 100 && !roundish(m) : r.width >= 150 && r.height >= 100; });
    out.probe.video = els.some((el) => !!el.querySelector('video,iframe[src*="embed" i],iframe[src*="player" i],[itemtype*="VideoObject"]'))
      || out.links.some((l) => { try { const u = new URL(l.href); return BIG_VIDEO_PATH.test(u.pathname + u.search) && l.hasImg; } catch { return false; } });
    return out;
  }

  function ctlKeys(e, keys) {
    const tag = e.tagName.toLowerCase();
    if (SKIP.has(tag) || tag === 'noscript') return;
    if (!e.children.length) { const t = squash(e.textContent); if (t && t.length <= 30) keys.add('T:' + mask(t)); }
    const al = e.getAttribute('aria-label'); if (al && al.length <= 30) keys.add('R:' + mask(squash(al)));
    for (const a of e.getAttributeNames()) if (!CTL_SKIP.test(a)) keys.add('A:' + a);
  }

  // probe over the whole document: every picture URL that is rendered big (>= 90 x 90, not a small round avatar)
  const bigPics = new Set();
  for (const i of document.querySelectorAll('img')) {
    const r = i.getBoundingClientRect();
    if (r.width >= 90 && r.height >= 90 && !(roundish(i) && r.width < 130)) for (const u of imgUrls(i)) bigPics.add(u);
  }
  for (const e of document.querySelectorAll('[style*="background"]')) {
    const m = (e.getAttribute('style') || '').match(/url\(["']?([^"')]+)["']?\)/), r = e.getBoundingClientRect();
    if (m && r.width >= 90 && r.height >= 90) { const u = abs(m[1]); if (u) bigPics.add(u); }
  }
  return { items: groups.map(readItem), bigPics: [...bigPics].slice(0, 4000) };
}

// The same control keys over the whole page: [[key, count]] for keys seen at least 4 times.
export function controlCounts() {
  const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const mask = (s) => s.replace(/\d/g, '0');
  const SKIP = new Set(['script', 'style', 'template', 'svg', 'head', 'link', 'meta', 'canvas', 'select', 'option', 'textarea', 'input', 'path', 'noscript']);
  const CTL_SKIP = /^(?:class|id|href|src|style|alt|width|height|srcset|sizes|loading|target|d|fill|viewbox|xmlns|title|type|name|value|content|for|tabindex|decoding|fetchpriority|crossorigin|data-bb-ref|rel|role|aria-hidden|focusable|stroke.*|clip.*|transform|points|cx|cy|r|x|y|rx|ry|data-nosnippet|lang|dir)$/i;
  const counts = new Map();
  const add = (k) => counts.set(k, (counts.get(k) || 0) + 1);
  for (const e of document.body.querySelectorAll('*')) {
    if (SKIP.has(e.tagName.toLowerCase()) || e.closest('svg')) continue;
    if (!e.children.length) { const t = squash(e.textContent); if (t && t.length <= 30) add('T:' + mask(t)); }
    const al = e.getAttribute('aria-label'); if (al && al.length <= 30) add('R:' + mask(squash(al)));
    for (const a of e.getAttributeNames()) if (!CTL_SKIP.test(a)) add('A:' + a);
  }
  return [...counts].filter(([, c]) => c >= 4).sort((a, b) => b[1] - a[1]).slice(0, 600);
}
