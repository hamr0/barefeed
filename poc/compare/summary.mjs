// out/results.json (run.mjs) -> out/summary.md: floor checks before | after per site, per-field table, failure kinds fixed / partly / not / new.
//   node poc/compare/summary.mjs [results.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUT } from './run.mjs';
import { KINDS } from './kinds.mjs';

const file = process.argv[2] || path.join(OUT, 'results.json');
const { CFG, CTL, FLOOR, sites } = JSON.parse(fs.readFileSync(file, 'utf8'));
const S = sites.filter((r) => !r.error);
const pc = (a) => (a && a[1] ? `${a[0]}/${a[1]}` : '-');
const pct = (x) => (x === null || x === undefined ? '-' : `${Math.round(100 * x)}%`);
const table = (rows) => { const k = Object.keys(rows[0]); return [`| ${k.join(' | ')} |`, `| ${k.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${k.map((c) => String(r[c]).replace(/\|/g, '/')).join(' | ')} |`)].join('\n'); };
const CHK = ['text', 'media', 'link', 'count', 'recall', 'author'];
const cell = (b, a) => (b === a ? b : `${b} > ${a}`);

let md = `# Comparison reader vs current pipeline, 21 DEV sites\n\nSame items for both (the finder's items); RSS is the teacher. "before" = chosen route of ext/lib as in ext/test/out-survey/results.json. ${file}\n\n`;

// ---- floor
md += `## Quality floor per site (before > after; one value when unchanged)\n\n`;
md += table(S.map((r) => ({ site: r.site, route: r.route, 'posts b>a': `${r.before.ev.n} > ${r.after.ev.n}`, controls: r.conf.c ? `c=${r.conf.c}${r.conf.agree ? ' agree' : ' differ'}` : 'none', ...Object.fromEntries(CHK.map((c) => [c, cell(r.before.ev.checks[c], r.after.ev.checks[c])])) }))) + '\n\n';
const tot = (which, c, v) => S.filter((r) => r[which].ev.checks[c] === v).length;
md += table(CHK.map((c) => ({ check: c, 'before pass': tot('before', c, 'pass'), 'before FAIL': tot('before', c, 'FAIL'), 'after pass': tot('after', c, 'pass'), 'after FAIL': tot('after', c, 'FAIL'), 'n/a': tot('after', c, 'n/a') }))) + '\n\n';
const allPass = (which) => S.filter((r) => CHK.every((c) => r[which].ev.checks[c] !== 'FAIL')).length;
md += `Sites with no FAIL at all: before ${allPass('before')}/${S.length}, after ${allPass('after')}/${S.length}.\n\n`;

// ---- per field
md += `## Per field (before > after)\n\ntitle = RSS title in post text; text = first RSS body words present (>=70%); link = equals RSS link (loose); pic real = a post picture is the RSS picture; video = posts with a video / items the page shows a video in; author = RSS author matched; leak = share of posts with chrome lines (catalogue detector).\n\n`;
const f = (r, w, k) => r[w].ev.figures[k];
md += table(S.map((r) => ({
  site: r.site, 'recall': `${pct(f(r, 'before', 'recall'))} > ${pct(f(r, 'after', 'recall'))}`, title: `${pc(f(r, 'before', 'title'))} > ${pc(f(r, 'after', 'title'))}`, text: `${pc(f(r, 'before', 'textCover'))} > ${pc(f(r, 'after', 'textCover'))}`,
  link: `${pc(f(r, 'before', 'linkLoose'))} > ${pc(f(r, 'after', 'linkLoose'))}`, 'pic real': `${pc(f(r, 'before', 'picReal'))} > ${pc(f(r, 'after', 'picReal'))}`, video: `${f(r, 'before', 'videos')} > ${f(r, 'after', 'videos')} / ${f(r, 'after', 'expVideo')}`,
  author: `${pc(f(r, 'before', 'author'))} > ${pc(f(r, 'after', 'author'))}`, 'authors given': `${f(r, 'before', 'withAuthor')} > ${f(r, 'after', 'withAuthor')}`, leak: `${pct(f(r, 'before', 'leakRate'))} > ${pct(f(r, 'after', 'leakRate'))}`,
  media: `${f(r, 'before', 'realMedia')}/${f(r, 'before', 'expMedia')} d${f(r, 'before', 'defect')} > ${f(r, 'after', 'realMedia')}/${f(r, 'after', 'expMedia')} d${f(r, 'after', 'defect')}`,
}))) + '\n\n(media = posts with real media / posts the page shows media in, d = posts with a picture defect)\n\n';

// ---- kinds
const RSS_KINDS = ['title-not-in-text', 'author-wrong', 'author-missing', 'text-incomplete', 'pic-not-real', 'pic-missing', 'link-differs'];
const ids = [...KINDS.map((k) => k.id).filter((id) => id !== 'author-missing-shown'), ...RSS_KINDS];
const hit = (r, w, id) => (RSS_KINDS.includes(id) ? (r[w].ev.issueCounts[id] || 0) : (r[w].ev.kindHits[id] || 0));
const rows = [];
for (const id of ids) {
  const b = S.map((r) => [r.site, hit(r, 'before', id)]).filter(([, h]) => h), a = S.map((r) => [r.site, hit(r, 'after', id)]).filter(([, h]) => h);
  const sb = b.reduce((x, [, h]) => x + h, 0), sa = a.reduce((x, [, h]) => x + h, 0);
  const fresh = a.filter(([s, h]) => !b.some(([t]) => t === s) && h >= 2).map(([s, h]) => `${s}(${h})`);
  const verdict = sb === 0 ? (sa ? 'NEW' : '-') : sa <= 0.1 * sb ? 'fixed' : sa <= 0.7 * sb ? 'partly' : 'not fixed';
  if (sb || sa) rows.push({ kind: id, 'sites b>a': `${b.length} > ${a.length}`, 'posts b>a': `${sb} > ${sa}`, verdict, 'new sites (>=2 posts)': fresh.join(', ') || '-', 'still failing': a.slice(0, 6).map(([s, h]) => `${s}:${h}`).join(' ') });
}
md += `## Failure kinds (catalogue detectors + RSS-checked issues), posts hit over the 21 sites\n\nverdict: fixed = after <= 10% of before; partly = <= 70%; not fixed otherwise; NEW = none before, some after. "new sites" = a site with 0 before and >= 2 posts after.\n\n${table(rows)}\n\n`;
md += `Kinds judged by eye in catalogue.md (no detector): wrong-container, list-incomplete, merged-teasers (partly measured by merged-or-huge and the split count), title-in-author-slot, author-is-category (measured by author-label / author-wrong). Items split: ${S.filter((r) => r.info.split).map((r) => `${r.site} +${r.info.split}`).join(', ') || 'none'}. Items dropped by the repeated-controls rule: ${S.filter((r) => r.info.flagged.length).map((r) => `${r.site} ${r.info.flagged.length}`).join(', ') || 'none'}.\n\n`;

// ---- thresholds
md += `## Thresholds\n\n`;
md += table([...Object.entries(CFG).map(([k, v]) => ({ where: 'compare.mjs CFG', name: k, value: v })), ...Object.entries(CTL).map(([k, v]) => ({ where: 'controls.mjs CTL', name: k, value: JSON.stringify(v) })), ...Object.entries(FLOOR).map(([k, v]) => ({ where: 'score.mjs FLOOR', name: k, value: v }))]) + '\n';
fs.writeFileSync(path.join(OUT, 'summary.md'), md);
console.log(md.length, 'chars ->', path.join(OUT, 'summary.md'));
void fileURLToPath;
