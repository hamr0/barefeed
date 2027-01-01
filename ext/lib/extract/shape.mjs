// DOM-shape feed finder (route 4, "unlabelled page"): finds the feed from the page's DOM alone, with no accessibility tree
// and no site labels. The feed is the container whose children repeat in shape, scored by item count x rendered area (of what
// is in view sideways: slides beyond a slider's frame count for neither), and
// which carries links and text. Handles one item made of several sibling rows (Hacker News: story row + subtext row),
// grids (YouTube), open shadow roots; nothing inside nav / header / footer / aside is a feed.
//
// Page-side: findShape() and readShape() run INSIDE the page (stringified, see shapeExpression), so each must use nothing
// outside itself: no imports, no module-level names. The finder keeps the elements; readShape() turns them into JSON.
//
// Items are found, then read by the same reader as the tree finder's blocks (page-fields.mjs readFields).
import { readFields } from './page-fields.mjs';

// -> candidates, best first: { container (element), path, ids, items, layout, how, K, off, score, withLink, withTime, withImage, groups: [[element]] }
//   opts.only = { ids, how } : look at that container only (a feed learned on an earlier read), with the same grouping.
//   opts.heads(el) -> [{ h, to, level }] : the headlines in el that are links; opts.headings : the selector of a heading;
//   opts.art : the selector of a declared composition (all from page-fields.mjs, handed in by readShape).
export function findShape(document, opts = {}) {
  const MIN = opts.min || 4, DEPTH = opts.depth || 3, TOP = opts.top || 5, RUNS = opts.runs || [1, 2, 3];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'HEAD', 'SVG', 'PATH', 'BR', 'HR']);
  const LANDMARK = new Set(['NAV', 'HEADER', 'FOOTER', 'ASIDE']);
  const LANDMARK_ROLE = /^(navigation|banner|contentinfo|complementary)$/;
  const low = (s) => (s || '').toLowerCase();
  const kids = (n) => Array.from(n.children || []).filter((c) => !SKIP.has(c.tagName.toUpperCase()));
  const hostOf = (n) => (n.nodeType === 11 ? n.host : n);
  // The shadow root that may be looked into. Never barefeed's own layer's: its cards are the best list on any page, above all
  // while the page's own list is loading. Its marks are written by layer/draw.mjs; they stand here in full because this
  // function is sent into the page as text.
  const shadowOf = (el) => (el.matches('#barefeed-layer[data-barefeed]') ? null : el.shadowRoot);

  // structural signature: tag + set of descendant tags to DEPTH (no classes, no order); inline noise ignored below top level
  const NOISE = new Set(['span', 'b', 'i', 'em', 'strong', 'small', 'wbr', 'svg', 'path', 'use', 'g', 'br']);
  const sigCache = new WeakMap();
  function sig(el) {
    if (sigCache.has(el)) return sigCache.get(el);
    const set = new Set();
    (function down(n, d) {
      for (const c of kids(n)) {
        const t = low(c.tagName);
        if (!NOISE.has(t)) set.add(d + t);
        if (d < DEPTH && t !== 'svg') down(c, d + 1);
      }
    })(el, 1);
    const s = low(el.tagName) + '{' + [...set].sort().join(',') + '}';
    sigCache.set(el, s);
    return s;
  }
  const loose = (el) => low(el.tagName);
  // the page's own name for a child plus its direct parts: the same for cards that differ only deeper down (an optional
  // cover), different for the rows of one item. A child with no class has no name and matches nothing.
  const frame = (el) => (el.getAttribute('class') ? el.getAttribute('class') + '>' + kids(el).map(loose).join(',') : el);
  const oneKind = (list, key) => { const g = new Map(); for (const c of list) g.set(key(c), (g.get(key(c)) || 0) + 1); return Math.max(...g.values()) >= list.length * 0.6; };

  const inLandmark = (el) => {
    for (let n = hostOf(el); n && n.nodeType === 1; n = n.parentElement || (n.getRootNode && n.getRootNode().host)) {
      if (LANDMARK.has(n.tagName.toUpperCase()) || LANDMARK_ROLE.test(low(n.getAttribute('role')))) return true;
    }
    return false;
  };

  // readable label of a container (for the stats: why this one)
  const part = (el) => {
    let s = low(el.tagName);
    if (el.id && !/\d{3,}/.test(el.id)) return s + '#' + CSS.escape(el.id);
    const p = el.parentElement;
    if (p) { const same = Array.from(p.children).filter((c) => c.tagName === el.tagName); if (same.length > 1) s += `:nth-of-type(${same.indexOf(el) + 1})`; }
    return s;
  };
  const label = (el) => {
    const out = [];
    for (let n = hostOf(el); n && n.nodeType === 1;) {
      out.unshift(part(n));
      if (n.id && !/\d{3,}/.test(n.id)) break;
      const nx = n.parentElement;
      if (nx) n = nx; else { const h = n.getRootNode && n.getRootNode().host; if (h) { out.unshift('::shadow'); n = h; } else break; }
    }
    return out.slice(-6).join(' > ');
  };
  // address of a container from the document root: child indexes, '#' = step into an open shadow root. Found again on a later read.
  const idsOf = (el) => {
    const out = [];
    for (let n = el; n && n !== document.documentElement;) {
      if (n.nodeType === 11) { out.unshift('#'); n = n.host; continue; }
      const p = n.parentElement;
      if (!p) { const h = n.getRootNode && n.getRootNode().host; if (!h) return null; out.unshift('#'); n = h; continue; }
      out.unshift(Array.from(p.children).indexOf(n));
      n = p;
    }
    return out.join('/');
  };
  const byIds = (ids) => {
    let n = document.documentElement;
    if (ids === '') return n;
    for (const s of ids.split('/')) {
      if (!n) return null;
      n = s === '#' ? shadowOf(n) : n.children[+s];
    }
    return n || null;
  };

  const rect = (el) => el.getBoundingClientRect();
  function unionRect(els) {
    let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
    for (const e of els) { const q = rect(e); if (!q.width && !q.height) continue; l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); }
    return r < l ? { x: 0, y: 0, w: 0, h: 0 } : { x: l, y: t, w: r - l, h: b - t };
  }

  // time-ish: a <time> element, or a short leaf text with a relative-time word
  const REL = /(\b\d+\s?(s|m|h|d|w|min|mins|hr|hrs|hour|hours|day|days|week|weeks|sec|uur|minuten|minuut|dagen|dag)\b(\s+(ago|geleden))?)|\bago\b|\bgeleden\b|\b(yesterday|gisteren|just now|now)\b/i;
  function item(els) {
    const text = els.map((e) => (e.innerText || e.textContent || '')).join(' ').replace(/\s+/g, ' ').trim();
    const a = els.flatMap((e) => Array.from(e.querySelectorAll('a[href]')).concat(e.matches('a[href]') ? [e] : []));
    const real = a.filter((x) => { const h = x.getAttribute('href'); return h && !/^(#|javascript:)/i.test(h); });
    const hasLink = real.length > 0;
    const hasTime = els.some((e) => e.querySelector('time')) || els.flatMap((e) => Array.from(e.querySelectorAll('[title],a,span'))).some((x) => x.children.length === 0 && REL.test(x.textContent) && x.textContent.length < 30);
    const imgs = els.reduce((n, e) => n + e.querySelectorAll('img,picture,video,svg image').length + (e.matches('img,video') ? 1 : 0), 0);
    const box = unionRect(els);
    return { len: text.length, hasLink, hasTime, images: imgs, rect: box, seen: inFrame(els[0], box), nodes: els };
  }

  // The part of an item's box a reader can see without scrolling anything sideways: cut to the page's left edge and to every
  // ancestor that clips or scrolls its width (a slider's frame). null when less than half of what would fit there shows.
  // Height is not cut: a list in its own scroll box, or below the fold, is still the list.
  const clips = new WeakMap();
  const clipsWidth = (a) => { let v = clips.get(a); if (v === undefined) { const s = getComputedStyle(a); v = s.overflowX !== 'visible' && s.display !== 'contents'; clips.set(a, v); } return v; };
  function inFrame(el, box) {
    let l = -(document.defaultView.scrollX || 0), r = Infinity;
    for (let a = el.parentElement || el.getRootNode().host; a && a !== document.body && a !== document.documentElement; a = a.parentElement || a.getRootNode().host) {
      if (!clipsWidth(a)) continue;
      const q = rect(a);
      l = Math.max(l, q.left); r = Math.min(r, q.right);
    }
    const w = Math.min(box.x + box.w, r) - Math.max(box.x, l);
    return w > 0 && w >= Math.min(box.w, r - l) / 2 ? { w, h: box.h } : null;
  }

  function layoutOf(items) {
    const rs = items.map((i) => i.rect).filter((r) => r.w > 0 && r.h > 0);
    if (rs.length < items.length * 0.6 || rs.length < 3) return { kind: 'unknown', area: 0 };
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    const mw = med(rs.map((r) => r.w));
    const similar = rs.filter((r) => Math.abs(r.w - mw) <= mw * 0.15).length / rs.length;
    const lefts = new Set(rs.map((r) => Math.round(r.x / 20)));
    const tops = new Set(rs.map((r) => Math.round(r.y / 20)));
    const shown = items.filter((i) => i.seen && i.rect.h > 0);
    const area = shown.reduce((n, i) => n + i.seen.w * i.seen.h, 0);
    let kind;
    if (lefts.size <= 1) kind = 'list';
    else if (tops.size <= rs.length * 0.8 && lefts.size <= 8) kind = 'grid';   // several columns and fewer rows than items
    else if (lefts.size <= 1 + rs.length * 0.1) kind = 'list';                  // slightly indented / staggered column
    else kind = 'scattered';
    return { kind, area: Math.round(area), shown: shown.length, similarWidth: +similar.toFixed(2) };
  }

  const cands = [];
  function consider(container, list, K, how) {
    if (list.length < MIN) return;
    const items = list.map(item).filter((i) => i.len >= 5 || i.hasLink || i.images);   // empty placeholder siblings are not items
    if (items.length < MIN) return;
    const n = items.length;
    const withLink = items.filter((i) => i.hasLink).length, withText = items.filter((i) => i.len >= 12).length;
    if (withLink < n * 0.6 || withText < n * 0.6) return;
    const lay = layoutOf(items);
    if (lay.kind === 'scattered') return;
    if (lay.kind !== 'unknown' && lay.similarWidth < 0.6) return;
    const textTotal = items.reduce((s, i) => s + i.len, 0);
    const score = lay.area ? lay.shown * lay.area : n * textTotal;
    cands.push({ container, how, K, items, n, lay, score, withLink, groups: items.map((i) => i.nodes) });
  }

  function scan(parent) {
    const ch = kids(parent);
    if (ch.length < MIN) return;
    if (inLandmark(parent)) return;
    // K=1 groups: strict signature, then tag only
    for (const [name, fn] of [['sig', sig], ['tag', loose]]) {
      const g = new Map();
      for (const c of ch) { const k = fn(c); (g.get(k) || g.set(k, []).get(k)).push(c); }
      for (const [, list] of g) {
        if (list.length < MIN) continue;
        // tag-only groups are only trusted when most of them are one kind: one strict signature, or one class with the same
        // direct parts (else rows alternate: let the run rule handle it)
        if (name === 'tag' && !oneKind(list, sig) && !oneKind(list, frame)) continue;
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
        for (const [, list] of g) if (list.length >= MIN && new Set(list.map((c) => c.map(sig).join('|'))).size <= 3) consider(parent, list, K, `run${K}@${off}`);
      }
    }
  }


  // ---- sectioned pages: one list per section, and several stories inside one slot ----
  // Same-shaped containers (same path with the child numbers taken away, same grouping) are ONE list: a news front page is a
  // stack of sections, each a grid of cards. Their items are joined in page order and the scores added.
  const UNITE_SHARE = 0.5;
  const shapeKey = (c) => label(c.container).replace(/:nth-of-type\(\d+\)/g, '') + '|' + c.how;
  // share: how big a section must be next to the biggest to join it (a learned feed takes all its sections); keyOf: what makes two alike
  function unite(list, share = UNITE_SHARE, keyOf = shapeKey) {
    const by = new Map();
    for (const c of list) (by.get(keyOf(c)) || by.set(keyOf(c), []).get(keyOf(c))).push(c);
    const out = [];
    for (const [key, all] of by) {
      // one list per container (a container can hold several groups of items), each of the unlike containers a section
      const one = [...new Map(all.slice().sort((a, b) => a.score - b.score).map((c) => [c.container, c])).values()];
      // only sections about as big as the biggest are one list (a few small lists of the same kind are not sections of a big one)
      const top = Math.max(...one.map((c) => c.score)), mem = one.filter((c) => c.score >= share * top);
      out.push(...all.filter((c) => !mem.includes(c)));
      if (mem.length < 2 || mem.some((m) => mem.some((o) => o !== m && o.items.some((it) => it.nodes.some((n) => n.contains(m.container)))))) { out.push(...mem); continue; }
      mem.sort((a, b) => (a.container.compareDocumentPosition(b.container) & 4 ? -1 : 1));
      const best = mem.slice().sort((a, b) => b.score - a.score)[0];
      const items = mem.flatMap((m) => m.items);
      out.push({ ...best, container: mem[0].container, items, n: items.length, score: mem.reduce((s, m) => s + m.score, 0), withLink: items.filter((i) => i.hasLink).length, groups: items.map((i) => i.nodes), key, members: mem.length });
    }
    return out;
  }
  // An item that holds several stories (each its own link with a headline-sized text) is cut into them: the units are the highest
  // descendants holding exactly one link target; units with the same target (picture link + headline link) stay together.
  const hrefKey = (a) => { const h = (a.getAttribute('href') || '').replace(/#.*$/, ''); return h && !/^javascript:/i.test(h) ? h : null; };
  const linksIn = (n) => Array.from(n.querySelectorAll('a[href]')).concat(n.matches('a[href]') ? [n] : []);
  const hrefsIn = (n) => new Set(linksIn(n).map(hrefKey).filter(Boolean));
  const textOfNode = (n) => (n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim();
  function unitsOf(el) {
    const by = new Map();
    (function down(n) {
      const hs = hrefsIn(n);
      if (!hs.size) return;
      if (hs.size === 1) { if (getComputedStyle(n).display === 'inline') return; const h = [...hs][0]; (by.get(h) || by.set(h, []).get(h)).push(n); return; }
      for (const c of kids(n)) down(c);
    })(el);
    // a unit's size is its longest piece of text: the same label link repeated three times is not a headline
    const us = [...by.values()].filter((els) => Math.max(...els.map((e) => textOfNode(e).length)) >= UNIT_TEXT);
    // sub-items repeat in shape: at least two units look alike (a post with a title link and a quoted link does not)
    const shapes = new Map();
    for (const els of us) { const k = sig(els[0]); shapes.set(k, (shapes.get(k) || 0) + 1); }
    return Math.max(0, ...shapes.values()) >= 2 ? us : [];
  }
  // An item that declares its stories by their headlines (two or more headlines linking to different addresses) is cut at the
  // highest boxes that hold one of them each. It stays one story where a headline lies bare beside other things, here or in any
  // box below (it heads a part of a running text), where the item is an <article> with a headline of its own, and where only one
  // box holds a headline of the highest rank (a title and the parts under it). Nor is a post with words of its own beside the
  // stories it shows (link previews), which a cut would lose: running text outside links, in a paragraph or a headline's length
  // of it, in a part with no heading (one with a heading titles a section or is an entry of its own). -> null for that post: no
  // cut of any kind.
  const LABEL = 'a,button,time,' + opts.headings;
  const runningText = (x) => {
    if (x.nodeType === 3) return x.textContent.trim();
    if (x.nodeType !== 1 || SKIP.has(x.tagName.toUpperCase()) || x.matches(LABEL) || !x.checkVisibility()) return '';
    return Array.from(x.childNodes, runningText).join(' ').trim();
  };
  const says = (x) => {
    const el = x.nodeType === 1, t = runningText(x);
    if (el && (x.matches(opts.headings) || x.querySelector(opts.headings))) return false;
    return t.length >= UNIT_TEXT || (!!t && el && (x.matches('p') || !!x.querySelector('p')));
  };
  function storiesOf(el) {
    const heads = opts.heads ? opts.heads(el) : [];
    if (!heads.length) return [];
    const within = (n) => heads.filter((x) => n.contains(x.h));
    const loneHead = (n, mine) => !n.matches('li,' + opts.art) && !n.querySelector('img,picture,video') && textOfNode(n) === textOfNode(mine[0].h);
    const addr = (n) => new Set(linksIn(n).map((a) => String(a.href).replace(/#.*$/, '')));   // in full, as the headlines' are
    let spoken = false;
    const cut = (n) => {   // -> [{ to, nodes }]: the stories in n, or n alone when it is one; null when n is a running text
      const mine = within(n), one = [{ to: mine[0].to, nodes: [n] }];
      if (new Set(mine.map((x) => x.to)).size < 2 || (n.matches(opts.art) && mine.some((x) => x.h.closest(opts.art) === n))) return one;
      const all = kids(n), boxes = all.filter((c) => within(c).length);
      if (boxes.some((c) => loneHead(c, within(c)))) return null;
      const parts = boxes.map(cut);
      if (parts.includes(null)) return null;
      const rank = Math.min(...mine.map((x) => x.level));
      if (boxes.length > 1 && boxes.filter((c) => within(c).some((x) => x.level === rank)).length < 2) return one;
      const units = parts.flat();
      // a box with no headline that leads to one story only is that story's (its picture, its "read more")
      for (const c of all) {
        if (boxes.includes(c)) continue;
        const to = addr(c), own = units.filter((u) => to.has(u.to));
        if (new Set(own.map((u) => u.to)).size === 1) own[0].nodes.push(c);
        else if (says(c)) spoken = true;
      }
      if (Array.from(n.childNodes).some((c) => c.nodeType === 3 && says(c))) spoken = true;
      return units;
    };
    const by = new Map();   // the same story twice (a picture box and a headline box) is one
    for (const u of cut(el) || []) by.set(u.to, (by.get(u.to) || []).concat(u.nodes));
    if (spoken) return null;
    return [...by.values()].map((nodes) => nodes.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1)));
  }
  const UNIT_TEXT = 20, SPLIT_SHARE = 0.1, SPLIT_SIZE = 2;
  function split(c) {
    // an item's headlines say it outright; without them, only items far longer than a typical single card are looked at: a story
    // card that is several cards is much longer than its siblings. The reference is the lower quartile, not the median: on a page of sections (2 to 10 stories each) the median item is
    // already a section, and nothing is far longer than that.
    const lens = c.items.map((i) => i.len), med = lens.slice().sort((a, b) => a - b)[lens.length >> 2] || 1;
    const told = c.groups.map((g) => (g.length === 1 ? storiesOf(g[0]) : []));
    const guessed = c.groups.map((g, i) => (g.length === 1 && told[i] && told[i].length < 2 && lens[i] >= SPLIT_SIZE * med ? unitsOf(g[0]) : []));
    // the guess by length is trusted only where enough items look compound
    const long = guessed.filter((u) => u.length >= 2).length >= c.n * SPLIT_SHARE;
    const parts = told.map((u, i) => (u?.length >= 2 ? u : long ? guessed[i] : []));
    const compound = parts.filter((u) => u.length >= 2).length;
    if (!compound) return c;
    const groups = c.groups.flatMap((g, i) => (parts[i].length >= 2 ? parts[i] : [g]));
    const items = groups.map(item);
    return { ...c, items, n: items.length, groups, withLink: items.filter((i) => i.hasLink).length, split: compound };
  }

  function walkAll() {
    (function walk(root) {
      const all = [root].concat(Array.from(root.querySelectorAll ? root.querySelectorAll('*') : []));
      for (const el of all) {
        if (el.nodeType !== 1 && el.nodeType !== 11 && el.nodeType !== 9) continue;
        if (el.nodeType === 1) { if (!SKIP.has(el.tagName.toUpperCase())) scan(el); const inner = shadowOf(el); if (inner) walk(inner); }
        else if (el.nodeType === 11) scan(el);
      }
    })(document.documentElement);
  }

  // The places that stand where a container stands: same tag, same tag chain up to the document (a list that grows by adding a
  // section after the last one: each new batch of results is its own container, like the first)
  const chainOf = (el) => { const out = []; for (let n = hostOf(el); n && n.nodeType === 1; n = n.parentElement || (n.getRootNode && n.getRootNode().host)) out.push(low(n.tagName)); return out.join('<'); };
  const likeContainers = (c) => { const k = chainOf(c); return [c, ...Array.from(c.getRootNode().querySelectorAll(low(c.tagName))).filter((e) => e !== c && chainOf(e) === k)]; };

  if (opts.only) {   // a feed learned earlier: its container and the containers that stand where it stands, same grouping
    const c = opts.only.key ? null : byIds(opts.only.ids);
    if (!opts.only.key && !c) return [];
    if (c) likeContainers(c).forEach(scan); else walkAll();
    const mine = cands.filter((x) => x.how === opts.only.how);
    const united = opts.only.key ? unite(mine).filter((x) => (x.key || shapeKey(x)) === opts.only.key) : unite(mine, 0, () => 'learned').map((x) => ({ ...x, key: null }));
    cands.splice(0, cands.length, ...united.sort((a, b) => b.score - a.score).slice(0, 1));
  } else {
    walkAll();
    cands.splice(0, cands.length, ...unite(cands));
  }

  // dedupe: same container keep best score; drop candidates nested inside another's items with a lower score
  cands.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const c of cands) {
    if (kept.some((k) => k.container === c.container)) continue;
    if (kept.some((k) => k.items.some((it) => it.nodes.some((n) => n !== c.container && n.contains(c.container))))) continue;
    kept.push(c);
    if (kept.length >= TOP) break;
  }
  return kept.map(split).map((c) => ({
    key: c.key || null, split: c.split || 0, container: c.container, path: label(c.container), ids: idsOf(c.container), items: c.n, layout: c.lay.kind, how: c.how, K: c.K,
    score: Math.round(c.score), withLink: c.withLink, withTime: c.items.filter((i) => i.hasTime).length, withImage: c.items.filter((i) => i.images).length,
    groups: c.groups,
  }));
}

// Page-side: find the feed (or look again at a learned one), read the items not read before. JSON out.
//   opts: { base, learned: { ids, how, beside: [ids of the other lists on the page then] } | null, seen: [key], max, read: false }   (find / readFields are passed in: this function is stringified too)
//   -> { learned, found, container, layout, candidates: [{ path, items, layout, withLink, withTime, withImage }],
//        items: [{ key, fields }] (unseen only, fields = readFields result with facts), owner }
export function readShape(find, read, opts = {}) {
  const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const { storyHeads: heads, HEADINGS: headings, ART: art } = read('helpers', { base: opts.base });
  let cands = opts.learned ? find(document, { only: opts.learned, heads, headings, art }) : [];
  // The learned list is not where it was (moved, or gone for a moment while the next rows load): look at the whole page again.
  // A list that stood beside it when it was learned (a side box, a menu) is never taken in its place: then this read finds
  // nothing, and the next one looks at the learned address again.
  if (!cands.length) cands = find(document, { heads, headings, art }).filter((c) => !opts.learned?.beside.includes(c.ids));
  const top = cands[0];
  const meta = (sel) => { const m = document.querySelector(sel); return m ? squash(m.getAttribute('content')) : ''; };
  // a profile page (og:type "profile": a YouTube channel) has one owner: its name is the author of items that show none
  const owner = /^profile/i.test(meta('meta[property="og:type"]')) ? meta('meta[property="og:title"]') || squash(document.title).replace(/\s+[-|–—]\s+[^-|–—]+$/, '') : null;
  const out = { learned: null, found: 0, container: null, layout: null, candidates: [], items: [], owner };
  out.candidates = cands.map((c) => ({ path: c.path, items: c.items, layout: c.layout, withLink: c.withLink, withTime: c.withTime, withImage: c.withImage }));
  if (!top) return out;
  const seen = new Set(opts.seen || []);
  // identity of an item across reads: its text and its first few links (boilerplate at the start of a text is shared by many items)
  const keyOf = (els) => {
    const hrefs = els.flatMap((e) => Array.from(e.querySelectorAll('a[href]'))).map((a) => a.getAttribute('href')).filter((h) => h && !/^(#|javascript:)/i.test(h) && h !== '/').slice(0, 3);
    return squash(els.map((e) => e.textContent).join(' ')).slice(0, 300) + '|' + hrefs.join('|');
  };
  out.learned = top.ids != null ? { ids: top.ids, how: top.how, key: top.key, beside: opts.learned ? opts.learned.beside : cands.slice(1).map((c) => c.ids) } : null;
  out.container = top.path;
  out.layout = top.layout;
  // lead items: siblings of the container (outside it) that look like its items: same tag, a class most items carry, a link,
  // some text. A featured card above the list is one (dev.to's cover story sits next to the list, not in it).
  const sideItems = () => {
    const c = top.container, p = c && c.parentElement, items = top.groups.flat();
    if (!p) return { before: [], after: [] };
    const tally = new Map();
    for (const it of items) for (const t of it.classList) tally.set(t, (tally.get(t) || 0) + 1);
    const common = [...tally].filter(([, n]) => n >= items.length * 0.8).map(([t]) => t);
    const like = Array.from(p.children).filter((e) => e !== c && e.tagName === items[0].tagName && common.some((t) => e.classList.contains(t))
      && e.querySelector('a[href]') && squash(e.innerText || e.textContent).length >= 12 && e.getBoundingClientRect().height > 0);
    return { before: like.filter((e) => c.compareDocumentPosition(e) & 2), after: like.filter((e) => c.compareDocumentPosition(e) & 4) };
  };
  const side = sideItems();
  const groups = [...side.before.map((e) => [e]), ...top.groups, ...side.after.map((e) => [e])];
  out.found = groups.length;
  const fresh = [];
  for (const els of groups.slice(0, opts.max || 200)) { const key = keyOf(els); if (!seen.has(key)) { seen.add(key); fresh.push({ key, els }); } }
  const fields = fresh.length ? read(fresh.map((f) => ({ els: f.els, facts: true })), { base: opts.base }) : [];
  out.items = fresh.map((f, i) => ({ key: f.key, fields: fields[i] }));
  return out;
}

// Expression for executeScript / evaluate: the finder and the reader travel together with the call.
export const shapeExpression = (opts) => `(${readShape})(${findShape}, ${readFields}, ${JSON.stringify(opts || {})})`;
