// Lookup simulation over the saved pages (no browser): (a) first visit = full search + store, (b) second visit = stored choice only,
// (c) "redesign": the stored choice meets a broken variant (headings stripped, tree finder off) or another site's page under the same key.
//   node poc/flow/simulate.mjs  ->  out/lookup.json, out/events.log, out/events.json, out/simulation.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUT, INPUTS } from './capture.mjs';
import { loadInput, sources } from './analyze.mjs';
import { keyOf, newTable, visit } from './lookup.mjs';

const line = (e) => `${e.event.padEnd(10)} ${e.key.padEnd(34)} ${[e.choice && `choice ${e.choice}`, e.total !== undefined && `self ${e.total}`, e.stored !== undefined && `stored ${e.stored}`, e.ran !== undefined && `ran ${e.ran}${e.of ? '/' + e.of : ''} candidates`, e.reason && `reason: ${e.reason}`, e.outcome && `outcome ${e.outcome}`, e.failed && e.failed.length && `failed ${e.failed.join(',')}`].filter(Boolean).join('; ')}`;

function main() {
  const table = newTable(), log = [], rows = [];
  const srcs = sources();
  const say = (phase, site, r) => { for (const e of r.events) { log.push({ phase, site, ...e }); console.log(`[${phase}] ${site.padEnd(13)} ${line(e)}`); } };
  const now = '2026-12-08T12:00:00.000Z';
  // (a) first visit
  for (const src of srcs) { const input = loadInput(src.group, src.site); const r = visit(table, keyOf(input.base), input, { now }); say('a first visit', src.site, r); rows.push({ site: src.site, key: keyOf(input.base), a: r.event, aRuns: r.runs, all: r.all }); }
  // (b) second visit, same page
  for (const src of srcs) { const input = loadInput(src.group, src.site); const row = rows.find((x) => x.site === src.site); const r = visit(table, row.key, input, { now }); say('b second visit', src.site, r); row.b = r.event; row.bRuns = r.runs; }
  // (c1) broken variant: headings stripped, tree finder off (dev pages)
  const c1 = [];
  for (const src of srcs.filter((s) => s.group === 'dev')) {
    const row = rows.find((x) => x.site === src.site);
    if (!table[row.key] || !table[row.key].choice) { c1.push({ site: src.site, event: 'no stored choice', stored: '-' }); continue; }
    const stored = `${table[row.key].choice.via}:${table[row.key].choice.ids.join('+')}`;
    const f = path.join(INPUTS, `broken-${src.site}.json`);
    if (!fs.existsSync(f)) continue;
    const r = visit(table, row.key, JSON.parse(fs.readFileSync(f, 'utf8')), { now }); say('c1 broken', src.site, r);
    c1.push({ site: src.site, stored, event: r.event, outcome: r.outcome, runs: r.runs, now: table[row.key].choice ? `${table[row.key].choice.via}:${table[row.key].choice.ids.join('+')}` : '-' });
  }
  // (c2) another site's page under the same key (structure changes completely)
  const swapPairs = [['dw', 'substack'], ['npr', 'ycombinator'], ['peertube', 'reddit'], ['slashdot', 'lobste'], ['flarum', 'github'], ['rclone', 'stackoverflow'], ['textnpr', 'youtube']];
  const c2 = [];
  for (const [a, b] of swapPairs) {
    const sa = srcs.find((s) => s.site === a), sb = srcs.find((s) => s.site === b);
    const row = rows.find((x) => x.site === a);
    if (!table[row.key] || !table[row.key].choice) { c2.push({ key: row.key, page: b, event: 'no stored choice', stored: '-' }); continue; }
    const stored = `${table[row.key].choice.via}:${table[row.key].choice.ids.join('+')}`;
    const r = visit(table, row.key, loadInput(sb.group, sb.site), { now }); say('c2 swap', `${a}<-${b}`, r);
    c2.push({ key: row.key, page: b, stored, event: r.event, outcome: r.outcome, runs: r.runs, now: table[row.key].choice ? `${table[row.key].choice.via}:${table[row.key].choice.ids.join('+')}` : '-' });
    void sa;
  }
  // (d) after a re-decide the new default is reused on the next visit of the same (new) page
  for (const [a, b] of swapPairs) { const row = rows.find((x) => x.site === a); const sb = srcs.find((s) => s.site === b); if (!table[row.key] || !table[row.key].choice) continue; const r = visit(table, row.key, loadInput(sb.group, sb.site), { now }); say('d next visit', `${a}<-${b}`, r); }

  fs.writeFileSync(path.join(OUT, 'lookup.json'), JSON.stringify(table, null, 1));
  fs.writeFileSync(path.join(OUT, 'events.json'), JSON.stringify(log, null, 1));
  fs.writeFileSync(path.join(OUT, 'events.log'), log.map((e) => `[${e.phase}] ${e.site.padEnd(13)} ${line(e)}`).join('\n') + '\n');
  const sum = (k) => rows.reduce((n, r) => n + (r[k] || 0), 0);
  const published = rows.filter((r) => r.a === 'store');
  const md = `# Lookup simulation\n\n- Pages: ${rows.length} (21 DEV + 8 golden); candidates per full search: 5.\n- (a) first visit: ${rows.filter((r) => r.a === 'store').length} stored, ${rows.filter((r) => r.a === 'fallback').length} fallback (nothing publishable, nothing stored). Candidates run: ${sum('aRuns')}.\n- (b) second visit, same page: ${rows.filter((r) => r.b === 'reuse').length} reuse, ${rows.filter((r) => r.b === 're-decide').length} re-decide, ${rows.filter((r) => r.b === 'fallback').length} fallback. Candidates run on the ${published.length} stored sites: first visit ${published.reduce((n, r) => n + r.aRuns, 0)} vs second visit ${published.reduce((n, r) => n + r.bRuns, 0)}.\n- (c1) broken variant (headings stripped, tree finder off): ${c1.filter((x) => x.event === 'reuse').length} reuse, ${c1.filter((x) => x.event === 're-decide').length} released and re-decided, ${c1.filter((x) => x.event === 'fallback').length} fallback.\n- (c2) another site's page under the same key: ${c2.filter((x) => x.event === 'reuse').length} reuse, ${c2.filter((x) => x.event === 're-decide').length} released and re-decided, ${c2.filter((x) => x.event === 'fallback').length} fallback.\n\n## Events (a)+(b)\n\n| site | key | first visit | candidates run | second visit | candidates run |\n| --- | --- | --- | --- | --- | --- |\n${rows.map((r) => `| ${r.site} | ${r.key} | ${r.a} | ${r.aRuns}/${r.all} | ${r.b} | ${r.bRuns}/${r.all} |`).join('\n')}\n\n## (c1) broken variants\n\n| site | stored | event | now stored | candidates run |\n| --- | --- | --- | --- | --- |\n${c1.map((x) => `| ${x.site} | ${x.stored} | ${x.event} | ${x.now || '-'} | ${x.runs ?? '-'} |`).join('\n')}\n\n## (c2) swapped pages\n\n| key | page given | stored | event | now stored | candidates run |\n| --- | --- | --- | --- | --- | --- |\n${c2.map((x) => `| ${x.key} | ${x.page} | ${x.stored} | ${x.event} | ${x.now || '-'} | ${x.runs ?? '-'} |`).join('\n')}\n`;
  fs.writeFileSync(path.join(OUT, 'simulation.md'), md);
  console.log('\n' + md.split('\n## Events')[0]);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
