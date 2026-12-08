// POC runner: load each fixture's page.html in headless chromium (file://), run findFeedByShape, compare with the current extractor.
// Usage: node poc/dom/run.mjs [site ...]     Outputs per-site JSON in poc/dom/out/ (gitignored).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findFeedByShape } from './find-shape.mjs';
import { FIX, haveRun } from '../../ext/test/helpers.mjs';
import { baseline } from '../../ext/test/baseline.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const SITES = ['nos', 'bsky', 'github', 'mastodon', 'stackoverflow', 'lobste', 'ycombinator', 'youtube', 'bbc', 'reddit', 'x', 'linkedin'];
const sites = process.argv.slice(2).length ? process.argv.slice(2) : SITES;
const chromium = process.env.CHROMIUM || 'chromium-browser';

function runPage(site) {
  const html = fs.readFileSync(path.join(FIX, site, 'page.html'), 'utf8').replace(/<script\b[\s\S]*?<\/script>/gi, '');
  const probe = `<script>(()=>{let r;try{r=(${findFeedByShape.toString()})(document);}catch(e){r={error:String(e&&e.stack||e)};}const p=document.createElement('pre');p.id='bf-out';p.textContent=JSON.stringify(r);document.documentElement.appendChild(p);})()</script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-poc-'));
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, html.replace(/<\/body>(?![\s\S]*<\/body>)/i, probe + '</body>') + (html.includes('</body>') ? '' : probe));
  try {
    const dump = execFileSync(chromium, ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=1280,1000', '--virtual-time-budget=3000', '--dump-dom', 'file://' + file], { maxBuffer: 1 << 28, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = dump.match(/<pre id="bf-out">([\s\S]*?)<\/pre>/);
    if (!m) throw new Error('no output from page');
    return JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const base = new Map((await baseline(sites.filter(haveRun))).map((r) => [r.site, r]));
fs.mkdirSync(OUT, { recursive: true });
const rows = [];
for (const site of sites) {
  if (!fs.existsSync(path.join(FIX, site, 'page.html'))) { rows.push({ site, note: 'no page.html' }); continue; }
  let res;
  try { res = runPage(site); } catch (e) { rows.push({ site, note: 'ERROR ' + e.message }); continue; }
  fs.writeFileSync(path.join(OUT, site + '.json'), JSON.stringify(res, null, 1));
  const saved = fs.existsSync(path.join(FIX, site, 'items.json')) ? JSON.parse(fs.readFileSync(path.join(FIX, site, 'items.json'), 'utf8')).items.length : null;
  const b = base.get(site);
  if (res.error) { rows.push({ site, note: 'ERROR ' + res.error.split('\n')[0] }); continue; }
  const top = res[0];
  rows.push({ site, top: top ? top.container.split(' > ').slice(-3).join(' > ') : '-', items: top?.items ?? 0, layout: top?.layout ?? '-', link: top?.withLink ?? 0, time: top?.withTime ?? 0, image: top?.withImage ?? 0, cur: b ? b.kept : saved == null ? '?' : `${saved}*`, runnerUps: res.slice(1, 3).map((r) => `${r.items}x ${r.container.split(' > ').slice(-2).join('>')}`).join(' ; ') });
}
const cols = ['site', 'top', 'items', 'layout', 'link', 'time', 'image', 'cur', 'runnerUps', 'note'];
const w = Object.fromEntries(cols.map((k) => [k, Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length))]));
const line = (r) => cols.map((k) => String(r[k] ?? '').padEnd(w[k])).join(' | ');
console.log(line(Object.fromEntries(cols.map((k) => [k, k]))));
for (const r of rows) console.log(line(r));
console.log('cur = current extractor kept (baseline); * = saved items.json count (no tree run for the baseline)');
