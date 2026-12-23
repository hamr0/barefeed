// Capture stage: saved pages -> poc/flow/out/inputs/<group>-<site>.json (every candidate's posts + page facts). Needs Chromium;
// everything after this stage (calibrate, simulate) runs from these files. DEV pages (21) and the 8 golden pages only:
// sealed/ is never listed, never opened.
//   node poc/flow/capture.mjs [site ...]          redesign variants: node poc/flow/capture.mjs --redesign
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIX, loadRun } from '../../ext/test/helpers.mjs';
import { SITES } from '../../ext/test/golden.mjs';
import { haveChromium } from '../../ext/test/page.mjs';
import { normUrl } from '../../ext/test/survey.mjs';
import { parseFeed } from '../../ext/lib/routes/rss.mjs';
import { normPost } from '../../ext/lib/extract/normalize.mjs';
import { rssItems } from '../compare/score.mjs';
import { captureInputs } from './page.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OUT = path.join(HERE, 'out');
export const INPUTS = path.join(OUT, 'inputs');
const DEV = path.join(FIX, 'survey', 'dev');

const trees = (dir) => fs.readdirSync(dir).filter((f) => /^tree-screen\d+\.txt$/.test(f)).sort((a, b) => parseInt(a.slice(11)) - parseInt(b.slice(11))).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
// normalised hrefs of the saved page, for the optional feed check (same rule as survey.mjs scorePosts)
const hrefsOf = (html, base) => [...new Set([...html.replace(/<(noscript|template)\b[\s\S]*?<\/\1>/gi, ' ').matchAll(/<a\s[^>]*?href=["']([^"']+)["']/gi)].map((m) => { try { return normUrl(new URL(m[1].replace(/&amp;/g, '&'), base).href); } catch { return null; } }).filter(Boolean))];

export function pageSources() {
  const list = [];
  for (const name of fs.readdirSync(DEV).sort()) {
    const dir = path.join(DEV, name), meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    list.push({ group: 'dev', site: name.replace(/-\d{4}-.*$/, ''), dir, base: meta.finalUrl });
  }
  for (const c of SITES.filter((s) => s.kind === 'page')) list.push({ group: 'golden', site: c.site, dir: path.join(FIX, c.site), base: c.base });
  return list;
}

export async function captureOne(src, { html, noTrees } = {}) {
  const page = html ?? fs.readFileSync(path.join(src.dir, 'page.html'), 'utf8');
  const tr = noTrees ? [] : src.group === 'golden' ? loadRun(src.site).trees : trees(src.dir);
  const r = await captureInputs({ site: src.site, base: src.base, html: page, trees: tr });
  const feedPath = path.join(src.dir, 'feed.xml');
  const feed = { advertised: r.detected.route === 1, url: r.detected.feedUrl || null, cached: fs.existsSync(feedPath), items: [], posts: [] };
  if (feed.cached) {
    feed.items = (rssItems(feedPath) || []).map((i) => ({ link: i.link, title: i.title }));
    feed.posts = parseFeed(fs.readFileSync(feedPath, 'utf8'), src.site).slice(0, 30).map((p) => normPost(p, 1));
  }
  return { site: src.site, group: src.group, base: src.base, route: r.route, cands: r.cands, parts: r.parts, cinfo: r.cinfo, meta: r.meta, hrefs: hrefsOf(page, src.base), feed };
}

// deliberately broken variant: every heading turned into a plain block, and the tree finder switched off
export const stripHeadings = (html) => html.replace(/<h([1-6])\b/gi, '<div data-was-h$1').replace(/<\/h[1-6]>/gi, '</div>').replace(/role=["']heading["']/gi, '');

async function main() {
  if (!haveChromium) throw new Error('chromium-browser needed (set CHROMIUM=<binary>)');
  const args = process.argv.slice(2), redesign = args.includes('--redesign');
  const only = args.filter((a) => !a.startsWith('--'));
  fs.mkdirSync(INPUTS, { recursive: true });
  for (const src of pageSources()) {
    if (only.length && !only.includes(src.site)) continue;
    if (redesign && src.group !== 'dev') continue;
    try {
      const t0 = Date.now();
      const r = redesign ? await captureOne(src, { html: stripHeadings(fs.readFileSync(path.join(src.dir, 'page.html'), 'utf8')), noTrees: true }) : await captureOne(src);
      fs.writeFileSync(path.join(INPUTS, `${redesign ? 'broken' : src.group}-${src.site}.json`), JSON.stringify(r));
      console.log(`${src.group} ${src.site}: ` + Object.entries(r.cands).map(([k, v]) => `${k}=${v.posts.length}`).join(' ') + ` C-keys=${r.cinfo.keys.length} (${Date.now() - t0}ms)`);
    } catch (e) { console.log(src.group, src.site, 'FAILED', e.stack.split('\n').slice(0, 3).join(' / ')); }
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
