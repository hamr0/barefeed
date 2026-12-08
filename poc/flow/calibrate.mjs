// Calibration: is the self-check judge trustworthy? Needs the capture files (node poc/flow/capture.mjs). No browser, no network.
//   node poc/flow/calibrate.mjs  ->  out/calibration.md, out/results.json, out/flow.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CFG, ADJUSTED } from './config.mjs';
import { OUT } from './capture.mjs';
import { analyze, sources } from './analyze.mjs';
import { mean, spearman } from './stats.mjs';
import { evaluate } from '../compare/score.mjs';
import { rssItems } from '../compare/score.mjs';
import { cardHtml, PAGE_CSS } from '../compare/run.mjs';
import { toMarkdown } from '../../ext/lib/extract/markdown.mjs';

// EXPLORATORY what-if (never the adopted flow): FLOW_WHATIF="weights.count=0,drop=Ccmp" changes CFG for this run only and writes to out/whatif-<tag>/
const WHATIF = process.env.FLOW_WHATIF || '';
for (const kv of WHATIF.split(',').filter((x) => x && !x.startsWith('drop='))) { const [k, v] = kv.split('='); const [a, b] = k.split('.'); CFG[a][b] = Number(v); }
const OUTDIR = WHATIF ? path.join(OUT, 'whatif-' + WHATIF.replace(/[^\w=.,-]/g, '_')) : OUT;
if (WHATIF) fs.mkdirSync(OUTDIR, { recursive: true });
const f2 = (x) => (x === null || x === undefined ? '-' : x.toFixed(2));
const table = (rows) => { const k = Object.keys(rows[0]); return [`| ${k.join(' | ')} |`, `| ${k.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${k.map((c) => String(r[c]).replace(/\|/g, '/')).join(' | ')} |`)].join('\n'); };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CHK = ['text', 'media', 'link', 'count', 'recall', 'author'];
const FIELDS = ['chrome', 'title', 'link', 'media', 'author', 'count', 'shape'];

// ---- judge accuracy on one page
export function judge(a) {
  const live = a.scored.filter((s) => s.posts.length && s.truth);
  if (live.length < 2) return null;
  const pick = [...live].sort((x, y) => y.check.total - x.check.total)[0];
  const best = [...live].sort((x, y) => y.truth.true - x.truth.true)[0];
  const regret = best.truth.true - pick.truth.true;
  const rho = spearman(live.map((s) => s.check.total), live.map((s) => s.truth.true));
  // which field favoured the pick over the best (weighted score difference > 0)
  const why = pick.id === best.id ? [] : FIELDS.map((k) => { const p = pick.check.fields[k], b = best.check.fields[k]; return [k, ((p ?? 0.5) - (b ?? 0.5)) * CFG.weights[k]]; }).filter(([, d]) => d > 0.05).sort((x, y) => y[1] - x[1]);
  return { live, pick, best, regret, hit: regret <= CFG.calib.margin, exact: pick.id === best.id, rho, why, spread: Math.max(...live.map((s) => s.truth.true)) - Math.min(...live.map((s) => s.truth.true)) };
}
// pairwise agreement of each field (and the total) with the truth across the candidates of a page
export function pairwise(a, tally) {
  const live = a.scored.filter((s) => s.posts.length && s.truth);
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const x = live[i], y = live[j], dt = x.truth.true - y.truth.true;
    if (Math.abs(dt) < 0.1) continue;
    for (const k of [...FIELDS, 'feed', 'total']) {
      const sx = k === 'total' ? x.check.total : x.check.fields[k], sy = k === 'total' ? y.check.total : y.check.fields[k];
      if (sx === null || sy === null || Math.abs(sx - sy) < 0.05) continue;
      const t = tally[k] || (tally[k] = { agree: 0, n: 0 });
      t.n++; if ((sx - sy) * dt > 0) t.agree++;
    }
  }
}

// ---- floor checks (RSS-based evaluate from the comparison POC) of an answer
function floor(a, posts, finder) {
  const input = a.input, parts = input.parts[finder];
  const html = fs.readFileSync(path.join(a.src.dir, 'page.html'), 'utf8');
  const items = a.src.group === 'dev' ? rssItems(path.join(a.src.dir, 'feed.xml')) : null;
  const ev = evaluate(posts, { html, base: input.base, items, parts: { items: parts.items, bigPics: input.parts.D.bigPics }, conf: parts.conf });
  return ev.checks;
}
const cell = (c) => CHK.map((k) => (c[k] === 'FAIL' ? k : null)).filter(Boolean);

function main() {
  const rows = [], res = [];
  const tally = {}, tallyFeed = {};
  const metrics = { off: [], on: [] };
  const baselines = { Dcmp: [], Dcur: [], current: [], 'mean of candidates': [] };
  for (const src of sources()) {
    let a, aOn = null;
    try { a = analyze(src); if (src.group === 'dev') aOn = analyze(src, { useFeed: true }); } catch (e) { console.log(src.site, 'FAILED', e.stack.split('\n').slice(0, 3).join(' / ')); continue; }
    const j = judge(a), jOn = aOn && aOn.input.feed.advertised ? judge(aOn) : null;
    if (j) { metrics.off.push({ site: src.site, ...j }); pairwise(a, tally); const cur = j.live.find((s) => s.id === (a.input.route === 3 ? 'Tcur' : 'Dcur')); for (const [k, id] of [['Dcmp', 'Dcmp'], ['Dcur', 'Dcur']]) { const s = j.live.find((x) => x.id === id); baselines[k].push(s ? j.best.truth.true - s.truth.true : j.best.truth.true); } baselines.current.push(cur ? j.best.truth.true - cur.truth.true : j.best.truth.true); baselines['mean of candidates'].push(j.best.truth.true - mean(j.live.map((s) => s.truth.true))); }
    if (jOn) { metrics.on.push({ site: src.site, ...jOn }); pairwise(aOn, tallyFeed); }
    const d = a.decision;
    // floors: flow published / flow field pick / whole pick / current / comparison alone
    const cur = a.scored.find((s) => s.id === (a.input.route === 3 ? 'Tcur' : 'Dcur')), cmp = a.scored.find((s) => s.id === (a.input.route === 3 ? 'Tcmp' : 'Dcmp'));
    const fl = {};
    try {
      fl.current = cell(floor(a, cur.posts, cur.finder)); fl.comparison = cell(floor(a, cmp.posts, cmp.finder));
      fl.whole = cell(floor(a, a.whole.posts, a.whole.finder));
      fl.field = a.fp.posts.length ? cell(floor(a, a.fp.posts, a.fp.skeleton.finder)) : ['empty'];
      fl.flow = d.outcome === 'publish' ? (d.via === 'field' ? fl.field : fl.whole) : null;
    } catch (e) { console.log(src.site, 'floor failed', e.message); }
    const r = {
      site: src.site, group: src.group, teacher: a.teacher, route: a.input.route,
      cands: Object.fromEntries(a.scored.map((s) => [s.id, { n: s.posts.length, self: +s.check.total.toFixed(3), true: s.truth ? +s.truth.true.toFixed(3) : null, fields: s.check.fields, gate: s.gate.failed }])),
      field: { true: a.fp.posts.length ? (a.truthFn(a.fp.posts) || {}).true ?? null : null, source: a.fp.source },
      judge: j && { pick: j.pick.id, best: j.best.id, regret: +j.regret.toFixed(3), hit: j.hit, exact: j.exact, rho: j.rho, why: j.why },
      judgeFeedOn: jOn && { pick: jOn.pick.id, best: jOn.best.id, regret: +jOn.regret.toFixed(3), hit: jOn.hit, exact: jOn.exact, rho: jOn.rho },
      decision: { outcome: d.outcome, via: d.via, ids: d.ids, failed: d.failed, total: d.check ? +d.check.total.toFixed(3) : d.stats && d.stats.total, tried: d.tried },
      floors: fl,
    };
    res.push(r);
    rows.push({ a, r });
    console.log(src.site.padEnd(14), d.outcome.padEnd(11), (d.via || '').padEnd(6), j ? `pick ${j.pick.id} best ${j.best.id} regret ${j.regret.toFixed(2)}` : 'no true score');
  }
  fs.writeFileSync(path.join(OUTDIR, 'results.json'), JSON.stringify({ CFG, ADJUSTED, sites: res }, null, 1));
  fs.writeFileSync(path.join(OUTDIR, 'calibration.md'), report(rows, metrics, tally, tallyFeed, baselines));
  fs.writeFileSync(path.join(OUTDIR, 'flow.html'), flowHtml(rows));
  console.log('written', path.join(OUTDIR, 'calibration.md'));
}

function report(rows, metrics, tally, tallyFeed, baselines) {
  const R = rows.map((x) => x.r);
  let md = `# Self-check judge: calibration${WHATIF ? ` (WHAT-IF ${WHATIF}: exploratory, NOT the adopted configuration)` : ''}\n\nGenerated by poc/flow/calibrate.mjs from the capture files. Candidates: finders T (tree) / D (DOM shape) / C (repeated controls) x readers cur (ext/lib) / cmp (poc/compare). self = self-check total (no answer key); true = RSS-as-teacher (DEV) or the accepted reference's first posts (golden); true = recall x mean field rates. Judge pick = highest self total among non-empty candidates; hit = pick's true score within ${CFG.calib.margin} of the truly best.\n\n`;
  md += `## Per site: self / true per candidate\n\n`;
  md += table(R.map((r) => ({ site: r.site, teacher: r.teacher, ...Object.fromEntries(Object.entries(r.cands).map(([id, c]) => [id, c.n ? `${c.n}p ${f2(c.self)}/${f2(c.true)}` : 'empty'])), 'judge pick': r.judge ? r.judge.pick : '-', 'truly best': r.judge ? r.judge.best : '-', regret: r.judge ? f2(r.judge.regret) : '-', hit: r.judge ? (r.judge.exact ? 'exact' : r.judge.hit ? 'near' : 'MISS') : 'n/a', rho: r.judge && r.judge.rho !== null ? f2(r.judge.rho) : '-' }))) + '\n\n(n p = posts; self/true)\n\n';
  const summ = (m, label) => {
    const hit = m.filter((x) => x.hit).length, exact = m.filter((x) => x.exact).length, rhos = m.map((x) => x.rho).filter((x) => x !== null);
    return { judge: label, sites: m.length, 'exact best': `${exact}/${m.length}`, 'within margin': `${hit}/${m.length}`, 'mean regret': f2(mean(m.map((x) => x.regret))), 'max regret': f2(Math.max(0, ...m.map((x) => x.regret))), 'mean rho': f2(mean(rhos)), 'pooled rho': '' };
  };
  const pooled = (m) => { const all = m.flatMap((x) => x.live.map((s) => [s.check.total, s.truth.true])); return f2(spearman(all.map((p) => p[0]), all.map((p) => p[1]))); };
  const s1 = summ(metrics.off, 'self-check, feed signal OFF (independent of the teacher)'); s1['pooled rho'] = pooled(metrics.off);
  const s2 = summ(metrics.on, 'self-check, feed signal ON (sites advertising a feed; NOT independent: the feed is the teacher)'); s2['pooled rho'] = pooled(metrics.on);
  md += `## Judge accuracy\n\n${table([s1, s2])}\n\n`;
  const bl = Object.entries(baselines).map(([k, v]) => ({ 'fixed choice': k, 'mean regret': f2(mean(v)), sites: v.length }));
  md += `Baselines on the same sites (OFF run): mean regret of a fixed choice.\n\n${table([{ 'fixed choice': 'judge (self-check)', 'mean regret': f2(mean(metrics.off.map((x) => x.regret))), sites: metrics.off.length }, ...bl])}\n\n`;
  const hitsBySet = (g) => metrics.off.filter((x) => R.find((r) => r.site === x.site).group === g);
  md += `By group: DEV ${hitsBySet('dev').filter((x) => x.hit).length}/${hitsBySet('dev').length} within margin, mean regret ${f2(mean(hitsBySet('dev').map((x) => x.regret)))}; golden ${hitsBySet('golden').filter((x) => x.hit).length}/${hitsBySet('golden').length}, mean regret ${f2(mean(hitsBySet('golden').map((x) => x.regret)))}. Sites with no true score: ${R.filter((r) => !r.judge).map((r) => `${r.site} (${r.teacher === 'none' ? 'no feed' : 'no feed item visible'})`).join(', ') || 'none'}.\n\n`;
  // misleading
  md += `## Which self-checks mislead\n\nPairwise: over every pair of non-empty candidates on a page whose true scores differ by >= 0.1 and whose field scores differ by >= 0.05, how often the field ranks the pair the same way as the truth (OFF run).\n\n`;
  md += table([...FIELDS, 'total'].map((k) => ({ check: k, pairs: tally[k] ? tally[k].n : 0, 'agrees with truth': tally[k] && tally[k].n ? `${Math.round(100 * tally[k].agree / tally[k].n)}%` : '-', weight: CFG.weights[k] ?? '' }))) + '\n\n';
  const miss = metrics.off.filter((x) => !x.exact);
  md += `Pages where the pick is not the truly best (OFF run), and which check gave the pick its edge over the best (weighted score lead):\n\n`;
  md += table(miss.map((x) => ({ site: x.site, pick: `${x.pick.id} (true ${f2(x.pick.truth.true)})`, best: `${x.best.id} (true ${f2(x.best.truth.true)})`, regret: f2(x.regret), verdict: x.hit ? 'near' : 'MISS', 'checks favouring the pick': x.why.map(([k, d]) => `${k} +${d.toFixed(2)}`).join(', ') || '-' }))) + '\n\n';
  const lead = {}; for (const x of miss.filter((y) => !y.hit)) for (const [k, d] of x.why) lead[k] = (lead[k] || 0) + 1;
  md += `Checks that gave the pick its lead on a MISS: ${Object.entries(lead).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`).join(', ') || 'none'}.\n\n`;
  md += `Pairwise with the feed ON (leaks the teacher): ${tallyFeed.feed ? `feed check agrees ${Math.round(100 * tallyFeed.feed.agree / tallyFeed.feed.n)}% of ${tallyFeed.feed.n} pairs; total ${tallyFeed.total ? Math.round(100 * tallyFeed.total.agree / tallyFeed.total.n) + '%' : '-'}` : 'n/a'}.\n\n`;
  // field pick vs whole
  md += `## Field-by-field pick vs whole-candidate pick (true score)\n\n`;
  md += table(R.map((r) => { const w = r.judge ? r.cands[r.judge.pick].true : null; return { site: r.site, 'whole pick': r.judge ? r.judge.pick : '-', 'whole true': f2(w), 'field true': f2(r.field.true), 'field sources': Object.entries(r.field.source || {}).map(([k, v]) => `${k}:${v}`).join(' '), delta: w !== null && r.field.true !== null ? (r.field.true - w >= 0 ? '+' : '') + f2(r.field.true - w) : '-' }; })) + '\n\n';
  const dl = R.filter((r) => r.judge && r.field.true !== null).map((r) => r.field.true - r.cands[r.judge.pick].true);
  md += `Field pick vs whole pick: better on ${dl.filter((x) => x > 0.02).length}, worse on ${dl.filter((x) => x < -0.02).length}, same on ${dl.filter((x) => Math.abs(x) <= 0.02).length} of ${dl.length} sites; mean delta ${f2(mean(dl))}.\n\n`;
  // floors
  md += `## Floor checks failed per site (RSS-based evaluate of poc/compare; golden has no feed so recall is n/a)\n\nFAIL lists the checks that fail (text, media, link, count, recall, author). "-" = none.\n\n`;
  md += table(R.map((r) => ({ site: r.site, 'flow outcome': r.decision.outcome + (r.decision.via ? ` (${r.decision.via})` : ''), 'flow (published)': r.floors.flow ? r.floors.flow.join(',') || '-' : 'n/a', 'field pick': (r.floors.field || ['?']).join(',') || '-', 'whole pick': (r.floors.whole || ['?']).join(',') || '-', current: (r.floors.current || ['?']).join(',') || '-', 'comparison alone': (r.floors.comparison || ['?']).join(',') || '-' }))) + '\n\n';
  const clean = (k) => R.filter((r) => r.floors[k] && !r.floors[k].length).length;
  md += `Sites with no failed floor check: field pick ${clean('field')}/${R.length}, whole pick ${clean('whole')}/${R.length}, current ${clean('current')}/${R.length}, comparison alone ${clean('comparison')}/${R.length}; flow as published ${R.filter((r) => r.floors.flow && !r.floors.flow.length).length}/${R.filter((r) => r.floors.flow).length} published sites.\n\n`;
  // gate outcomes
  md += `## Gate outcomes\n\n${table(R.map((r) => ({ site: r.site, outcome: r.decision.outcome, via: r.decision.via || '-', ids: (r.decision.ids || []).join('+') || '-', 'self total': f2(r.decision.total), 'failed checks (field ; whole)': r.decision.tried.map((t) => `${t.via}: ${t.failed.join(',') || 'none'}`).join(' ; ') })))}\n\n`;
  const oc = {}; for (const r of R) oc[r.decision.outcome] = (oc[r.decision.outcome] || 0) + 1;
  md += `Outcomes: ${Object.entries(oc).map(([k, v]) => `${k} ${v}`).join(', ')}.\n\n`;
  // golden
  md += `## Golden regressions (accepted reference, first posts; true = recall x mean(author, link, text, pic) rates)\n\n`;
  const G = rows.filter((x) => x.r.group === 'golden');
  md += table(G.map(({ a, r }) => { const cur = r.cands[a.input.route === 3 ? 'Tcur' : 'Dcur'], cmpc = r.cands[a.input.route === 3 ? 'Tcmp' : 'Dcmp']; const wholeTrue = r.judge ? r.cands[r.judge.pick].true : null; return { site: r.site, route: r.route, current: f2(cur.true), 'comparison alone': f2(cmpc.true), 'flow whole': `${r.judge ? r.judge.pick : '-'} ${f2(wholeTrue)}`, 'flow field': f2(r.field.true), 'flow outcome': r.decision.outcome, regression: r.field.true !== null && cur.true - Math.max(r.field.true, wholeTrue ?? 0) > 0.05 ? 'YES' : 'no' }; })) + '\n\n';
  md += `## Thresholds\n\nAll in poc/flow/config.mjs, set before the first look. Changed after looking (ADJUSTED): ${ADJUSTED.length ? '\n\n' + table(ADJUSTED) : 'none'}\n\n\`\`\`json\n${JSON.stringify(CFG, null, 1)}\n\`\`\`\n`;
  return md;
}

function flowHtml(rows) {
  const body = rows.map(({ a, r }) => {
    const d = a.decision, posts = d.outcome === 'publish' ? d.posts : d.posts || [];
    const why = d.outcome === 'publish' ? `published ${d.via === 'field' ? 'FIELD pick from ' + d.ids.join(' + ') + ' (' + Object.entries(d.source).map(([k, v]) => k + ':' + v).join(' ') + ')' : 'WHOLE ' + d.ids[0]}; self total ${d.check.total.toFixed(2)}; fields ${esc(JSON.stringify(Object.fromEntries(Object.entries(d.check.fields).filter(([, v]) => v !== null).map(([k, v]) => [k, +v.toFixed(2)]))))}` : `${d.outcome}; failed: ${d.failed.join(', ')}`;
    const tried = d.tried.map((t) => `${esc(t.via)}: total ${t.total}, failed ${esc(t.failed.join(',') || 'none')}`).join(' | ');
    const cands = Object.entries(r.cands).map(([id, c]) => `${id} ${c.n}p self ${f2(c.self)} true ${f2(c.true)}`).join(' &middot; ');
    return `<h2 id="${r.site}">${esc(r.site)} <small>${r.group}, route ${r.route}, outcome ${esc(d.outcome)}</small></h2><div class="chk">${why}<br>tried: ${tried}<br>candidates: ${cands}</div>${posts.slice(0, 10).map(cardHtml).join('') || '<p><i>nothing published</i></p>'}`;
  }).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>barefeed flow: chosen combination per site</title><style>${PAGE_CSS}.card{max-width:640px}</style><h1>Flow: chosen combination and first 10 posts per site</h1><p>${rows.map(({ r }) => `<a href="#${r.site}">${r.site}</a>`).join(' · ')}</p>${body}`;
}
void toMarkdown;
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
