// Per-site lookup table (SIMULATED here: a plain object saved as JSON; real storage is M2).
//   key   = site domain + path pattern (digits / hashes / slugs in the path replaced, at most 3 segments)
//   value = { choice: { via: 'whole'|'field', ids }, scores: { total, fields }, date, visits, history: [{ date, event, ... }], failures: [...] }
//   visit(table, key, input, opts) -> { event, outcome, runs, all, posts, ... }:
//     no entry          -> full search over every candidate, store the winner                     (event 'store')
//     entry             -> run ONLY the stored candidate(s), self-check, gate:
//                           passes and (total >= floor or total >= stored - margin)  -> publish, search skipped        (event 'reuse')
//                           otherwise RELEASE the preference, full search, store the new winner as the new default     (events 'release' + 're-decide')
//     full search finds no publishable answer -> fallback chain (feed / readability / cannot-read); nothing stored, failure recorded (event 'fallback')
import { CFG } from './config.mjs';
import { scoreAll, decide } from './pick.mjs';

const ID_LIKE = /\d|^[0-9a-f]{8,}$|^(?:[^-]+-){2,}[^-]*$|^.{25,}$/i;   // has a digit, is a hash, is a slug (>= 2 hyphens) or is long
export function keyOf(url) {
  const u = new URL(url);
  const segs = u.pathname.split('/').filter(Boolean).slice(0, 3).map((s) => (ID_LIKE.test(decodeURIComponent(s)) ? ':id' : s.toLowerCase()));
  while (segs.length && segs[segs.length - 1] === ':id' && segs.length > 1) segs.pop();   // trailing ids add nothing
  return u.hostname.replace(/^www\./, '').toLowerCase() + '/' + segs.join('/');
}

export const newTable = () => ({});
const r3 = (x) => (x === null || x === undefined ? null : +x.toFixed(3));
const scoresOf = (d) => ({ total: r3(d.check.total), fields: Object.fromEntries(Object.entries(d.check.fields).filter(([, v]) => v !== null).map(([k, v]) => [k, r3(v)])) });

function fullSearch(input, opts, cfg) {
  const scored = scoreAll(input, opts, cfg);
  return { scored, d: decide(input, scored, opts, cfg), runs: scored.length };
}

export function visit(table, key, input, { cfg = CFG, now = new Date().toISOString(), opts = {} } = {}) {
  const entry = table[key];
  const events = [];
  const ev = (event, detail) => { const e = { key, event, ...detail }; events.push(e); if (table[key]) table[key].history.push({ date: now, event, ...detail }); return e; };
  const all = Object.keys(input.cands).length;

  const store = (f, why) => {
    const prev = table[key];
    const d = f.d;
    table[key] = { choice: { via: d.via, ids: d.ids }, scores: scoresOf(d), date: now, visits: prev ? prev.visits + 1 : 1, history: prev ? prev.history : [], failures: prev ? prev.failures : [] };
    return ev(why, { choice: `${d.via}:${d.ids.join('+')}`, total: table[key].scores.total, ran: f.runs, of: all });
  };
  const fail = (d, note) => { if (!table[key]) table[key] = { choice: null, scores: null, date: now, visits: 0, history: [], failures: [] }; table[key].failures.push({ date: now, outcome: d.outcome, failed: d.failed, note }); };

  if (entry && entry.choice) {
    entry.visits++;
    const scored = scoreAll(input, opts, cfg, entry.choice.ids);
    const d = decide(input, scored, opts, cfg);
    const total = d.outcome === 'publish' ? d.check.total : d.stats ? d.stats.total : 0;
    const ok = d.outcome === 'publish' && (total >= cfg.lookup.floorTotal || total >= entry.scores.total - cfg.lookup.margin);
    if (ok) {
      ev('reuse', { choice: `${entry.choice.via}:${entry.choice.ids.join('+')}`, total: r3(total), stored: entry.scores.total, ran: scored.length, of: all });
      return { event: 'reuse', outcome: 'publish', runs: scored.length, all, posts: d.posts, events, decision: d };
    }
    const reason = d.outcome === 'publish' ? `total ${r3(total)} < max(floor ${cfg.lookup.floorTotal}, stored ${entry.scores.total} - ${cfg.lookup.margin})` : `gate failed: ${d.failed.join(',') || d.outcome}`;
    const released = entry.choice;
    entry.failures.push({ date: now, released: `${released.via}:${released.ids.join('+')}`, reason });
    entry.choice = null;
    ev('release', { choice: `${released.via}:${released.ids.join('+')}`, reason, ran: scored.length });
    const f = fullSearch(input, opts, cfg);
    if (f.d.outcome === 'publish') { store(f, 're-decide'); return { event: 're-decide', outcome: 'publish', runs: scored.length + f.runs, all, posts: f.d.posts, events, decision: f.d }; }
    fail(f.d, 'full search after release found nothing publishable'); ev('fallback', { outcome: f.d.outcome, failed: f.d.failed, ran: scored.length + f.runs });
    return { event: 'fallback', outcome: f.d.outcome, runs: scored.length + f.runs, all, posts: f.d.posts, events, decision: f.d };
  }
  const f = fullSearch(input, opts, cfg);
  if (f.d.outcome === 'publish') { store(f, 'store'); return { event: 'store', outcome: 'publish', runs: f.runs, all, posts: f.d.posts, events, decision: f.d }; }
  fail(f.d, 'first visit: nothing publishable'); ev('fallback', { outcome: f.d.outcome, failed: f.d.failed, ran: f.runs });
  return { event: 'fallback', outcome: f.d.outcome, runs: f.runs, all, posts: f.d.posts, events, decision: f.d };
}
