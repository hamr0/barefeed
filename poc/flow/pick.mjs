// Picker and gate. Pure: scored candidates in, one answer out.
//   scoreAll(input, { useFeed }) -> [{ id, finder, reader, posts, check, gate }]   (the self-check of every candidate)
//   wholePick(scored)            -> the candidate with the best total
//   fieldPick(scored)            -> posts built field by field: per post, each field from the candidate whose PAGE-LEVEL score for that field is best
//   decide(...)                  -> publish | feed | readability | cannot-read, with every failed check
import { imageKey } from '../../ext/lib/extract/fields.mjs';
import { normUrl } from '../../ext/test/survey.mjs';
import { CFG } from './config.mjs';
import { selfCheck, gate, linkTemplate } from './selfcheck.mjs';

export const FIELD_GROUPS = {   // field of the answer -> self-check fields that judge it
  text: ['chrome', 'title', 'shape'], link: ['link'], media: ['media'], author: ['author'],
};
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

// page-level context of a candidate, from the capture file. run = the candidates that ran (evidence about links comes from them only).
export function ctxOf(input, cand, { useFeed = false } = {}, cfg = CFG, run = []) {
  const parts = input.parts[cand.finder];
  const bigKeys = new Set(input.parts.D.bigPics.map(imageKey));
  const share = parts.items.length ? parts.items.filter((i) => i.probe.media).length / parts.items.length : 0;
  // count reference. Round 2: the repeated-controls finder's own count (cinfo.n) is an independent reference and is never compared with the
  // candidate that came from that finder. Round 1: the finder's own aligned count, falling back to the others (circular for finder C).
  const countRef = cfg.fix.count ? (cand.finder === 'C' ? null : input.cinfo && input.cinfo.n ? input.cinfo.n : null) : (parts.conf.c ?? input.parts.D.conf.c ?? input.parts.T.conf.c ?? input.parts.C.conf.c ?? null);
  const feed = useFeed && input.feed.advertised && input.feed.cached ? { items: input.feed.items, hrefs: new Set(input.hrefs) } : null;
  const ctx = { bigKeys, countRef, meta: input.meta, feed, mediaExpected: Math.round(share * cand.posts.length) || null };
  if (cfg.fix.link) {
    ctx.others = run.filter((r) => r.id !== cand.id).flatMap((r) => r.posts);
    ctx.discussion = new Set(run.flatMap((r) => r.posts).map((p) => p.discussion).filter(Boolean).map(linkTemplate));
  }
  return ctx;
}

export function scoreAll(input, opts = {}, cfg = CFG, ids = null) {
  const run = Object.entries(input.cands).filter(([id]) => (!ids || ids.includes(id)) && !(cfg.fix.noCcmp && id === 'Ccmp')).map(([id, c]) => ({ id, ...c }));
  return run.map((cand) => {
    const ctx = ctxOf(input, cand, opts, cfg, run);
    const check = selfCheck(cand.posts, ctx, cfg);
    return { ...cand, ctx, check, gate: gate(check, ctx, cfg) };
  });
}

// best total. ADJUSTED (fix.smallLast): an answer under gate.minPosts posts ranks below any answer that has enough posts (a one-post answer cannot win a list page)
export const wholePick = (scored, cfg = CFG) => {
  const enough = (s) => !cfg.fix.smallLast || s.check.n >= cfg.gate.minPosts;
  return [...scored].sort((a, b) => (enough(b) - enough(a)) || (b.check.total - a.check.total))[0] || null;
};

// page-level score of one answer field for one scored candidate. A check that does not apply (no author at all) counts as 0.5:
// better than a value that is wrong (a category), worse than a value that is right.
export function fieldScore(sc, field) {
  const v = FIELD_GROUPS[field].map((k) => sc.check.fields[k]).filter((x) => x !== null);
  return v.length ? mean(v) : 0.5;
}
const keysOf = (p) => [p.link ? 'l:' + normUrl(p.link) : null, p.discussion ? 'l:' + normUrl(p.discussion) : null, 't:' + String(p.text || '').split('\n')[0].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60)].filter((k) => k && k !== 't:');
const indexOf = (posts) => { const m = new Map(); posts.forEach((p) => keysOf(p).forEach((k) => { if (!m.has(k)) m.set(k, p); })); return m; };

// skeleton = the whole-pick candidate (its posts, its order); each field is then taken from the candidate with the best page-level
// score for that field, via the post aligned by (normalised) link, else by title. Where that candidate has no aligned post, the next best.
export function fieldPick(scored, cfg = CFG) {
  const skel = wholePick(scored);
  if (!skel || !skel.posts.length) return { posts: [], skeleton: skel, source: {} };
  const idx = new Map(scored.map((s) => [s.id, indexOf(s.posts)]));
  const source = {};
  const order = {};
  for (const f of Object.keys(FIELD_GROUPS)) {
    order[f] = [...scored].filter((s) => s.posts.length).sort((a, b) => fieldScore(b, f) - fieldScore(a, f) || (f === 'author' ? b.check.facts.authorShare - a.check.facts.authorShare : 0) || b.check.total - a.check.total);
    source[f] = order[f][0].id;
  }
  const posts = skel.posts.map((sp) => {
    const keys = keysOf(sp);
    const find = (s) => (s.id === skel.id ? sp : keys.map((k) => idx.get(s.id).get(k)).find(Boolean));
    const out = { ...sp };
    for (const f of Object.keys(FIELD_GROUPS)) {
      for (const s of order[f]) {
        const ap = find(s);
        if (!ap) continue;
        const nonEmpty = f === 'text' ? !!ap.text : f === 'link' ? !!ap.link : true;
        if (!nonEmpty) continue;
        if (f === 'text') out.text = ap.text;
        else if (f === 'link') { out.link = ap.link; out.link_kind = ap.link_kind; if (ap.discussion) out.discussion = ap.discussion; }
        else if (f === 'media') { out.images = ap.images; out.videos = ap.videos; }
        else out.author = ap.author;
        break;
      }
    }
    return out;
  });
  return { posts, skeleton: skel, source, usedIds: [...new Set([skel.id, ...Object.values(source)])] };
}

// is the page a single article: the answer is one post or none, and the page says it is an article (og:type) or no control set repeats
export const looksSingleArticle = (input, best) => (best ? best.posts.length <= 1 : true) && (/article/i.test(input.meta.ogType || '') || input.parts.D.conf.c === null);

// Gate and fallback chain. cands = scoreAll(). -> { outcome, via, posts, stats, failed, tried }
export function decide(input, scored, opts = {}, cfg = CFG) {
  const whole = wholePick(scored), fp = fieldPick(scored, cfg);
  const tried = [];
  const evalAnswer = (posts, base) => { const ctx = { ...base.ctx, mediaExpected: base.ctx.mediaExpected }; const check = selfCheck(posts, ctx, cfg); return { posts, check, gate: gate(check, ctx, cfg), ctx }; };
  const field = whole && fp.posts.length ? { ...evalAnswer(fp.posts, whole), id: 'field(' + fp.usedIds.join('+') + ')', source: fp.source, ids: fp.usedIds } : null;
  if (field) tried.push({ via: 'field', total: +field.check.total.toFixed(3), failed: field.gate.failed });
  if (whole) tried.push({ via: 'whole ' + whole.id, total: +whole.check.total.toFixed(3), failed: whole.gate.failed });
  let win = null;
  if (field && field.gate.pass && (!whole.gate.pass || field.check.total >= whole.check.total - 1e-9)) win = { via: 'field', ids: field.ids, source: field.source, ...field };
  else if (whole && whole.gate.pass) win = { via: 'whole', ids: [whole.id], source: null, ...whole };
  if (win) return { outcome: 'publish', ...win, tried, failed: [] };
  const failed = [...new Set([...(field ? field.gate.failed : []), ...(whole ? whole.gate.failed : [])])];
  const shown = field || whole;
  const stats = shown ? { n: shown.check.n, total: +shown.check.total.toFixed(3), fields: shown.check.fields, facts: shown.check.facts } : { n: 0 };
  if (input.feed.advertised && input.feed.cached && input.feed.posts.length) return { outcome: 'feed', via: 'feed', posts: input.feed.posts, failed, tried, stats };
  if (looksSingleArticle(input, whole)) return { outcome: 'readability', via: 'readability', posts: [], failed, tried, stats };
  return { outcome: 'cannot-read', via: null, posts: [], failed, tried, stats };
}
