// Page-side reader check against a saved page.html in headless Chromium (no dependencies: chromium --dump-dom).
// Strips the page's own scripts, appends IN_PAGE for every block ref of the saved run, reads the JSON back from the dump.
// Usage: node ext/test/dom-check.mjs <site> [chromium-binary]      Prints per-field agreement with the saved items.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { IN_PAGE } from '../lib/extract/page-fields.mjs';
import { splitPictures } from '../lib/extract/fields.mjs';
import { FIX, loadRun } from './helpers.mjs';

export function readPageFields(site, refs, chromium = 'chromium-browser') {
  // note: location is file://, so relative links resolve against it; callers compare paths, not hosts
  const html = fs.readFileSync(path.join(FIX, site, 'page.html'), 'utf8').replace(/<script\b[\s\S]*?<\/script>/gi, '');
  const reqs = refs.map((ref) => ({ ref, skip: null }));
  const probe = `<script>(()=>{let r;try{r=${IN_PAGE}(${JSON.stringify(reqs)});}catch(e){r={error:String(e)};}const p=document.createElement('pre');p.id='bf-out';p.textContent=JSON.stringify(r);document.documentElement.appendChild(p);})()</script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-dom-'));
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, html.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => probe + '</body>') + (html.includes('</body>') ? '' : probe));
  const dump = execFileSync(chromium, ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=1920,1080', '--virtual-time-budget=3000', '--dump-dom', 'file://' + file], { maxBuffer: 1 << 28, encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  const m = dump.match(/<pre id="bf-out">([\s\S]*?)<\/pre>/);
  if (!m) throw new Error('no output from page');
  return JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

import { fileURLToPath } from 'node:url';
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const site = process.argv[2] || 'reddit';
  const run = loadRun(site);
  const got = readPageFields(site, run.saved.items.map((i) => i.ref), process.argv[3]);
  if (got.error) throw new Error(got.error);
  const by = new Map(got.map((g) => [g.ref, g]));
  const agree = { link: 0, time: 0, author: 0, images: 0, posters: 0, missing: 0 };
  for (const it of run.saved.items) {
    const g = by.get(it.ref);
    if (!g || g.missing) { agree.missing++; continue; }
    if ((it.link_kind === 'post' ? new URL(it.link).pathname : null) === (g.link ? new URL(g.link).pathname : null)) agree.link++;
    if ((it.time || null) === (g.time || null)) agree.time++;
    if (it.author === (g.author ? g.author.replace(/^View\s+(.+?)[’']s?\s+profile$/i, '$1').trim() : null)) agree.author++;
    const pics = splitPictures(g.images, g.posters), paths = (l) => JSON.stringify(l.map((u) => new URL(u).pathname));
    if (paths(it.images) === paths(pics.images)) agree.images++;
    if (paths((it.videos || []).map((v) => v.poster)) === paths(pics.stills)) agree.posters++;
  }
  console.log(site, `of ${run.saved.items.length}:`, JSON.stringify(agree));
}
