// POC: find the feed by DOM shape. findFeedByShape(document, opts) is self-contained (run.mjs injects its source into the page).
// Export the function; run.mjs uses findFeedByShape.toString().
export function findFeedByShape(document, opts = {}) {
  const MIN = opts.min || 4, DEPTH = opts.depth || 3, TOP = opts.top || 5, RUNS = opts.runs || [1, 2, 3];
  const win = document.defaultView;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'HEAD', 'SVG', 'PATH', 'BR', 'HR']);
  const LANDMARK = new Set(['NAV', 'HEADER', 'FOOTER', 'ASIDE']);
  const LANDMARK_ROLE = /^(navigation|banner|contentinfo|complementary)$/;
  const low = (s) => (s || '').toLowerCase();
  const kids = (n) => Array.from(n.children || []).filter((c) => !SKIP.has(c.tagName.toUpperCase()));

  // structural signature: tag + set of descendant tags to DEPTH (no classes, no order); inline noise ignored below top level
  const NOISE = new Set(['span', 'b', 'i', 'em', 'strong', 'small', 'wbr', 'svg', 'path', 'use', 'g', 'br']);
  const sigCache = new WeakMap();
  function sig(el) {
    if (sigCache.has(el)) return sigCache.get(el);
    const set = new Set();
    (function walk(n, d) {
      for (const c of kids(n)) {
        const t = low(c.tagName);
        if (!NOISE.has(t)) set.add(d + t);
        if (d < DEPTH && t !== 'svg') walk(c, d + 1);
      }
    })(el, 1);
    const s = low(el.tagName) + '{' + [...set].sort().join(',') + '}';
    sigCache.set(el, s);
    return s;
  }
  const loose = (el) => low(el.tagName);

  const inLandmark = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement || (n.getRootNode && n.getRootNode().host)) {
      if (LANDMARK.has(n.tagName.toUpperCase()) || LANDMARK_ROLE.test(low(n.getAttribute('role')))) return true;
    }
    return false;
  };

  const part = (el) => {
    let s = low(el.tagName);
    if (el.id && !/\d{3,}/.test(el.id)) return s + '#' + CSS.escape(el.id);
    const p = el.parentElement;
    if (p) { const same = Array.from(p.children).filter((c) => c.tagName === el.tagName); if (same.length > 1) s += `:nth-of-type(${same.indexOf(el) + 1})`; }
    return s;
  };
  const path = (el) => {
    const out = [];
    for (let n = el; n && n.nodeType === 1;) {
      out.unshift(part(n));
      if (n.id && !/\d{3,}/.test(n.id)) break;
      const nx = n.parentElement;
      if (nx) n = nx; else { const h = n.getRootNode && n.getRootNode().host; if (h) { out.unshift('::shadow'); n = h; } else break; }
    }
    return out.slice(-6).join(' > ');
  };

  const rect = (el) => el.getBoundingClientRect();
  function unionRect(els) {
    let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
    for (const e of els) { const q = rect(e); if (!q.width && !q.height) continue; l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); }
    return r < l ? { x: 0, y: 0, w: 0, h: 0 } : { x: l, y: t, w: r - l, h: b - t };
  }

  const REL = /(\b\d+\s?(s|m|h|d|w|min|mins|hr|hrs|hour|hours|day|days|week|weeks|sec|uur|minuten|minuut|dagen|dag)\b(\s+(ago|geleden))?)|\bago\b|\bgeleden\b|\b(yesterday|gisteren|just now|now)\b/i;
  function item(els) {
    const root = els[0];
    const text = els.map((e) => (e.innerText || e.textContent || '')).join(' ').replace(/\s+/g, ' ').trim();
    const a = els.flatMap((e) => Array.from(e.querySelectorAll('a[href]')).concat(e.matches('a[href]') ? [e] : []));
    const real = a.filter((x) => { const h = x.getAttribute('href'); return h && !/^(#|javascript:)/i.test(h); });
    // primary link = the one with the most text (skips vote arrows, avatars), else the first
    const href = (real.slice().sort((x, y) => y.textContent.trim().length - x.textContent.trim().length)[0] || {}).getAttribute?.('href') || null;
    const tm = els.flatMap((e) => Array.from(e.querySelectorAll('time')))[0];
    let time = null;
    if (tm) time = tm.getAttribute('datetime') || tm.textContent.trim();
    else { const t = els.flatMap((e) => Array.from(e.querySelectorAll('[title],a,span'))).find((x) => x.children.length === 0 && REL.test(x.textContent) && x.textContent.length < 30); if (t) time = '~' + t.textContent.trim(); }
    const imgs = els.reduce((n, e) => n + e.querySelectorAll('img,picture,video,svg image').length + (e.matches('img,video') ? 1 : 0), 0);
    const r = unionRect(els);
    return { text: text.slice(0, 80), len: text.length, href, time, images: imgs, rect: r, nodes: els };
  }

  function layoutOf(items) {
    const rs = items.map((i) => i.rect).filter((r) => r.w > 0 && r.h > 0);
    if (rs.length < items.length * 0.6 || rs.length < 3) return { kind: 'unknown', area: 0, why: `${rs.length}/${items.length} items have a box` };
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    const mw = med(rs.map((r) => r.w));
    const similar = rs.filter((r) => Math.abs(r.w - mw) <= mw * 0.15).length / rs.length;
    const lefts = new Set(rs.map((r) => Math.round(r.x / 20)));
    const tops = new Set(rs.map((r) => Math.round(r.y / 20)));
    const area = rs.reduce((n, r) => n + r.w * r.h, 0);
    let kind;
    if (lefts.size <= 1) kind = 'list';
    else if (tops.size <= rs.length * 0.8 && lefts.size <= 8) kind = 'grid'; // several columns and fewer rows than items
    else if (lefts.size <= 1 + rs.length * 0.1) kind = 'list'; // slightly indented/staggered column
    else kind = 'scattered';
    return { kind, area: Math.round(area), similarWidth: +similar.toFixed(2), cols: lefts.size, rows: tops.size };
  }

  const cands = [];
  function consider(container, list, K, how) {
    if (list.length < MIN) return;
    const items = list.map(item).filter((i) => i.len >= 5 || i.href || i.images); // empty placeholder siblings are not items
    if (items.length < MIN) return;
    const withLink = items.filter((i) => i.href).length, withText = items.filter((i) => i.len >= 12).length;
    const n = items.length;
    if (withLink < n * 0.6 || withText < n * 0.6) return;
    const lay = layoutOf(items);
    if (lay.kind === 'scattered') return;
    if (lay.kind !== 'unknown' && lay.similarWidth < 0.6) return;
    const textTotal = items.reduce((s, i) => s + i.len, 0);
    const score = lay.area ? n * lay.area : n * textTotal;
    cands.push({ container, how, K, items, n, lay, score, scoreBasis: lay.area ? 'count*area' : 'count*text (no layout)', withLink, withText });
  }

  function scan(parent) {
    const ch = kids(parent);
    if (ch.length < MIN) return;
    if (inLandmark(parent)) return;
    // K=1 groups: strict signature, then tag only
    for (const [name, fn] of [['sig', sig], ['tag', loose]]) {
      const g = new Map();
      for (const c of ch) { const k = fn(c); (g.get(k) || g.set(k, []).get(k)).push(c); }
      for (const [k, list] of g) {
        if (list.length < MIN) continue;
        // tag-only groups are only trusted when one strict signature covers most of them (else rows alternate: let the run rule handle it)
        if (name === 'tag') { const sg = new Map(); for (const c of list) sg.set(sig(c), (sg.get(sig(c)) || 0) + 1); if (Math.max(...sg.values()) < list.length * 0.6) continue; }
        consider(parent, list.map((e) => [e]), 1, name);
      }
    }
    // K>1: non-overlapping chunks of K siblings at each offset sharing a combined signature (HN: story row + subtext row (+ spacer))
    for (const K of RUNS) {
      if (K < 2) continue;
      for (let off = 0; off < K; off++) {
        const g = new Map();
        for (let i = off; i + K <= ch.length; i += K) {
          const chunk = ch.slice(i, i + K);
          const k = chunk.map(loose).join('+') + '|' + chunk.map((c) => (c.className ? 1 : 0)).join('');
          (g.get(k) || g.set(k, []).get(k)).push(chunk);
        }
        for (const [k, list] of g) if (list.length >= MIN && new Set(list.map((c) => c.map(sig).join('|'))).size <= 3) consider(parent, list, K, `run${K}@${off}`);
      }
    }
  }

  // walk light DOM and open shadow roots
  let visited = 0;
  (function walk(root) {
    const all = [root].concat(Array.from(root.querySelectorAll ? root.querySelectorAll('*') : []));
    for (const el of all) {
      if (el.nodeType !== 1 && el.nodeType !== 11 && el.nodeType !== 9) continue;
      visited++;
      if (el.nodeType === 1) { if (!SKIP.has(el.tagName.toUpperCase())) scan(el); if (el.shadowRoot) walk(el.shadowRoot); }
    }
  })(document.documentElement);

  // dedupe: same container keep best score; drop candidates nested inside another's items with a lower score
  cands.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const c of cands) {
    if (kept.some((k) => k.container === c.container)) continue;
    if (kept.some((k) => k.items.some((it) => it.nodes.some((n) => n !== c.container && n.contains(c.container))))) continue;
    kept.push(c);
    if (kept.length >= TOP) break;
  }
  return kept.map((c) => ({
    container: path(c.container), items: c.n, layout: c.lay.kind, how: c.how, K: c.K,
    score: Math.round(c.score), scoreBasis: c.scoreBasis,
    components: { count: c.n, area: c.lay.area, similarWidth: c.lay.similarWidth, cols: c.lay.cols, rows: c.lay.rows, note: c.lay.why },
    withLink: c.withLink, withTime: c.items.filter((i) => i.time).length, withImage: c.items.filter((i) => i.images).length,
    list: c.items.map((i) => ({ text: i.text, href: i.href, time: i.time, images: i.images })),
  }));
}
