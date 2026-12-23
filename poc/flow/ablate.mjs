// Ablation of the round-2 judge fixes: runs calibrate.mjs under FLOW_WHATIF toggles and tabulates the summary rows.
//   node poc/flow/ablate.mjs  ->  out/ablation.md   (exploratory what-if runs go to out/whatif-*/, the adopted run is untouched)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { OUT } from './capture.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXES = ['template', 'media', 'count', 'link', 'noCcmp'];
const ADJ = ['junk', 'offsite', 'smallLast'];
const set = (on) => [...FIXES, ...ADJ].map((k) => `fix.${k}=${on.includes(k) ? 1 : 0}`).concat(`gate.count=${on.includes('gateCount') ? 0.6 : 0.2}`).join(',');
const ALL = FIXES.concat(ADJ, 'gateCount');
const rows = [
  ['round-1 judge (all fixes off, Ccmp kept)', [], {}],
  ...FIXES.map((f) => [`only fix ${f}`, [f], {}]),
  ['fixes 1-5 (no adjustments)', FIXES, {}],
  ['all fixes + adjustments = adopted', ALL, {}],
  ...FIXES.map((f) => [`adopted minus ${f}`, ALL.filter((x) => x !== f), {}]),
];
const grab = (md, re) => (md.match(re) || [])[0] || '';
const out = [];
for (const [label, on] of rows) {
  const env = { ...process.env, FLOW_WHATIF: set(on), FLOW_NOADJ: '1' };
  const r = spawnSync('node', [path.join(HERE, 'calibrate.mjs')], { env, encoding: 'utf8' });
  const dir = path.join(OUT, 'whatif-' + set(on).replace(/[^\w=.,-]/g, '_'));
  const md = fs.readFileSync(path.join(dir, 'calibration.md'), 'utf8');
  const cells = (re) => (grab(md, re).split('|').map((x) => x.trim()).filter(Boolean));
  const off = cells(/\| self-check, feed signal OFF.*\|/), on_ = cells(/\| self-check, feed signal ON.*\|/);
  const cur = cells(/\| current \|.*\|/), pubs = (md.match(/^Outcomes: (.*)\.$/m) || [])[1];
  const gold = (md.slice(md.indexOf('## Golden regressions')).match(/^\| (?:reddit|x|linkedin|ycombinator) \|.*\|$/gm) || []).map((l) => { const c = l.split('|').map((x) => x.trim()); return `${c[1]}:${c[8] === 'YES' ? 'REGR' : 'ok'}`; }).join(' ');
  out.push({ label, 'exact': off[2], 'within 0.05': off[3], 'mean regret': off[4], 'max regret': off[5], 'pooled rho': off[7], 'fixed "current" regret (same candidates)': cur[1], 'feed ON regret': on_[4], 'flow outcomes': pubs, 'golden key sites': gold, status: r.status });
}
const k = Object.keys(out[0]);
fs.writeFileSync(path.join(OUT, 'ablation.md'), `# Ablation of the judge fixes (feed signal OFF unless noted)\n\nEach row is a calibrate.mjs run with the fixes toggled (FLOW_WHATIF); the adjustments of ADJUSTED are toggled with the fixes (FLOW_NOADJ=1 so only the listed toggles apply). Candidate set: 4 candidates when noCcmp is on, 5 otherwise, so "regret" and the fixed "current" regret are on the same candidates within a row, not across rows.\n\n| ${k.join(' | ')} |\n| ${k.map(() => '---').join(' | ')} |\n${out.map((r) => `| ${k.map((c) => r[c]).join(' | ')} |`).join('\n')}\n`);
console.log(fs.readFileSync(path.join(OUT, 'ablation.md'), 'utf8'));
