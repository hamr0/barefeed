// Capture stage, browser side: ONE page -> everything the flow needs, in two headless runs (survey readFolder is not exported, so the
// first run is the same two steps as ext/test/survey.mjs readFolder). Candidates: finders {tree T, DOM shape D, repeated controls C}
// x readers {current cur, comparison cmp}. C has no `cur` reader: the current reader works only on its own shape items.
import { createFeedSession, readFields } from '../../ext/lib/extract/index.mjs';
import { readPage } from '../../ext/lib/extract/pipeline.mjs';
import { shapeExpression, findShape } from '../../ext/lib/extract/shape.mjs';
import { splitNonPosts } from '../../ext/lib/extract/normalize.mjs';
import { pageSignals, detectRoute } from '../../ext/lib/routes/detect.mjs';
import { runInPage } from '../../ext/test/page.mjs';
import { readParts, controlCounts } from '../compare/parts.mjs';
import { comparePosts } from '../compare/compare.mjs';
import { confidence } from '../compare/controls.mjs';

// Page-side finder: items = the smallest common ancestors of the dominant repeated control set. A control key (leaf text, aria-label,
// attribute name; same keys as controlCounts) seen 5..300 times gives one root per element: climb while the parent holds no other
// element with that key. Keys that give the same roots are one set; the set with the most keys wins. Runs INSIDE the page.
export function findByControls(document) {
  const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const mask = (s) => s.replace(/\d/g, '0');
  const SKIP = new Set(['script', 'style', 'template', 'svg', 'head', 'link', 'meta', 'canvas', 'select', 'option', 'textarea', 'input', 'path', 'noscript']);
  const CTL_SKIP = /^(?:class|id|href|src|style|alt|width|height|srcset|sizes|loading|target|d|fill|viewbox|xmlns|title|type|name|value|content|for|tabindex|decoding|fetchpriority|crossorigin|data-bb-ref|rel|role|aria-hidden|focusable|stroke.*|clip.*|transform|points|cx|cy|r|x|y|rx|ry|data-nosnippet)$/i;
  const byKey = new Map();
  const add = (k, e) => { let a = byKey.get(k); if (!a) byKey.set(k, a = []); a.push(e); };
  for (const e of document.body.querySelectorAll('*')) {
    if (SKIP.has(e.tagName.toLowerCase()) || e.closest('svg')) continue;
    if (!e.children.length) { const t = squash(e.textContent); if (t && t.length <= 30) add('T:' + mask(t), e); }
    const al = e.getAttribute('aria-label'); if (al && al.length <= 30) add('R:' + mask(squash(al)), e);
    for (const a of e.getAttributeNames()) if (!CTL_SKIP.test(a)) add('A:' + a, e);
  }
  const ids = new Map(); const idOf = (e) => ids.get(e) || (ids.set(e, ids.size + 1), ids.size);
  const sets = new Map();
  const keys = [...byKey].filter(([, a]) => a.length >= 5 && a.length <= 300).sort((x, y) => y[1].length - x[1].length).slice(0, 120);
  for (const [k, els] of keys) {
    const cnt = new Map();
    for (const e of els) for (let p = e; p; p = p.parentElement) cnt.set(p, (cnt.get(p) || 0) + 1);
    const roots = [];
    for (const e of els) { let r = e; while (r.parentElement && r.parentElement !== document.body && cnt.get(r.parentElement) === 1) r = r.parentElement; if (!roots.includes(r)) roots.push(r); }
    if (roots.length < 5 || roots.some((r) => r === document.body || r === document.documentElement || r.matches('main'))) continue;
    if (roots.some((r) => roots.some((o) => o !== r && o.contains(r)))) continue;
    const sig = roots.map(idOf).sort((a, b) => a - b).join(',');
    const s = sets.get(sig) || sets.set(sig, { roots, keys: [] }).get(sig);
    s.keys.push(k);
  }
  const textLen = (r) => squash(r.textContent).length;
  const good = [...sets.values()].filter((s) => { const l = s.roots.map(textLen).sort((a, b) => a - b); return l[l.length >> 1] >= 30; });
  good.sort((a, b) => b.keys.length - a.keys.length || b.roots.length - a.roots.length);
  const top = good[0];
  return top ? { groups: top.roots.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1)).map((r) => [r]), keys: top.keys.slice(0, 6), sets: good.length } : { groups: [], keys: [], sets: 0 };
}

// record alignment on the item boundary: same text as poc/compare/page.mjs readPartsOf (not exported there)
const EXTEND = `((groups) => { const H = 'h1,h2,h3,h4,h5,h6,[role="heading"]'; const own = groups.map((g) => g.some((e) => e.matches(H) || e.querySelector(H))); const lead = groups.map((g) => { const p = g[0].previousElementSibling; return p && (p.matches(H) || (p.querySelector(H) && p.textContent.trim().length < 300)) ? p : null; }); const k = (a) => a.filter(Boolean).length; if (groups.length >= 3 && k(own) < 0.4 * groups.length && k(lead) >= 0.6 * groups.length) return groups.map((g, i) => (lead[i] ? [lead[i], ...g] : g)); return groups; })`;

const META = (document, base) => {
  const m = (n) => { const e = document.querySelector(`meta[name="${n}"],meta[property="${n}"]`); return e ? e.getAttribute('content') || '' : ''; };
  return { siteName: m('og:site_name'), ogType: m('og:type'), author: m('author') || m('article:author'), title: document.title || '', host: new URL(base).hostname };
};

// -> { page (readPage result), detected, meta, html }
async function firstRun(html, base, trees, site) {
  const asked = new Map();
  const rec = createFeedSession({ site, fetchFields: async (rs) => { for (const r of rs) asked.set(r.ref, r); return rs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null })); } });
  for (let n = 0; n < trees.length; n++) await rec.read(trees[n], n);
  const out = runInPage(html, `({ fields: (${readFields})(${JSON.stringify([...asked.values()])}, ${JSON.stringify({ base })}), shape: ${shapeExpression({ base })}, signals: (${pageSignals})(document, ${JSON.stringify({ base })}), meta: (${META})(document, ${JSON.stringify(base)}) })`, { base });
  const byRef = new Map(out.fields.map((f) => [f.ref, f]));
  const empty = (r) => ({ ref: r.ref, images: [], posters: [], author: null });
  const page = await readPage({ site, base, trees, fetchFields: async (rs) => rs.map((r) => byRef.get(r.ref) || empty(r)), readShape: async () => out.shape });
  return { page, detected: detectRoute(out.signals), meta: out.meta };
}

// -> every candidate's posts and the page facts. cands = { id: { finder, reader, posts, items } }
export async function captureInputs({ site, base, html, trees }) {
  const { page, detected, meta } = await firstRun(html, base, trees, site);
  const tree = splitNonPosts(page.tree.posts).posts, dom = splitNonPosts(page.dom.posts).posts;
  const refs = tree.map((p) => p.ref).filter(Boolean);
  const groupsT = `${JSON.stringify(refs)}.map((r) => [document.querySelector('[data-bb-ref="' + r + '"]')]).filter((g) => g[0])`;
  const groupsD = `(() => { const c = (${findShape})(document, {}); return c[0] ? c[0].groups : []; })()`;
  const o = runInPage(html, `(() => { const C = (${findByControls})(document); return { T: (${readParts})(${EXTEND}(${groupsT}), { base: ${JSON.stringify(base)} }), D: (${readParts})(${EXTEND}(${groupsD}), { base: ${JSON.stringify(base)} }), C: (${readParts})(${EXTEND}(C.groups), { base: ${JSON.stringify(base)} }), counts: (${controlCounts})(), cinfo: { keys: C.keys, sets: C.sets, n: C.groups.length } }; })()`, { base });
  const cmp = (parts) => (parts.items.length ? comparePosts(parts, { site, base }) : { posts: [], info: { items: 0 } });
  const cands = {
    Tcur: { finder: 'T', reader: 'cur', posts: tree },
    Dcur: { finder: 'D', reader: 'cur', posts: dom },
    Tcmp: { finder: 'T', reader: 'cmp', posts: cmp(o.T).posts },
    Dcmp: { finder: 'D', reader: 'cmp', posts: cmp(o.D).posts },
    Ccmp: { finder: 'C', reader: 'cmp', posts: cmp(o.C).posts },
  };
  const slim = (parts) => ({ items: parts.items.map((i) => ({ probe: i.probe })), bigPics: parts.bigPics, conf: confidence(parts.items, o.counts) });
  return { cands, route: page.route.route, parts: { T: slim(o.T), D: slim(o.D), C: slim(o.C) }, cinfo: o.cinfo, detected, meta };
}
