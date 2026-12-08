// DEV run: current pipeline (ext/test/out-survey/results.json, chosen route) vs the comparison reader, same items, scored against
// each site's own RSS. DEV pages only: this script refuses to touch sealed/.
//   node ext/test/survey.mjs && node poc/compare/run.mjs [site ...]
// Writes poc/compare/out/: <site>-before.md, <site>-after.md (first 10 posts), compare.html (before | after), results.json, summary.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toMarkdown } from '../../ext/lib/extract/markdown.mjs';
import { FIX } from '../../ext/test/helpers.mjs';
import { OUT as SURVEY_OUT } from '../../ext/test/survey.mjs';
import { haveChromium } from '../../ext/test/page.mjs';
import { readPartsOf } from './page.mjs';
import { comparePosts, CFG } from './compare.mjs';
import { confidence, CTL } from './controls.mjs';
import { evaluate, rssItems, FLOOR } from './score.mjs';
import { KINDS } from './kinds.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OUT = path.join(HERE, 'out', process.env.COMPARE_VARIANT || '');
const DEV = path.join(FIX, 'survey', 'dev');
const SHOW = 10;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const safe = (u) => (/^https?:\/\//.test(u) ? esc(u) : '');
export function cardHtml(p) {
  const text = p.text.split('\n').map((l) => `<p>${esc(l)}</p>`).join('');
  const vid = p.videos.map((v) => `<a class="vid" href="${safe(v.link)}"><img src="${safe(v.poster)}" loading="lazy"><b>VIDEO</b></a>`).join('');
  const img = p.images.map((u) => `<img src="${safe(u)}" loading="lazy">`).join('');
  return `<div class="card"><div class="hd">${esc(p.author || 'Unknown')}</div>${text}${vid}${img}${p.link ? `<a href="${safe(p.link)}">Original</a>` : '<i>no link</i>'}${p.discussion ? ` · <a href="${safe(p.discussion)}">Discussion</a>` : ''}</div>`;
}
export const PAGE_CSS = 'body{font:14px system-ui;background:#eef;margin:0;padding:8px}h2{margin:24px 0 4px}table{border-collapse:collapse}td{vertical-align:top;padding:4px;width:50%}.card{background:#fff;border-radius:8px;padding:8px 10px;margin:0 0 8px;box-shadow:0 1px 2px #0003}.hd{font-weight:600;color:#666;font-size:12px}p{margin:4px 0}img{max-width:320px;max-height:220px;border-radius:6px;display:block;margin:4px 0}.vid{position:relative;display:inline-block}.vid b{position:absolute;left:6px;top:6px;background:#c00;color:#fff;font-size:11px;padding:1px 5px;border-radius:3px}a{color:#06c}.chk{font:12px monospace}.FAIL{color:#c00;font-weight:700}.pass{color:#080}';

const checkLine = (e) => Object.entries(e.checks).map(([k, v]) => `<span class="${v}">${k}:${v}</span>`).join(' ');

export async function runSite(name) {
  const dir = path.join(DEV, name);
  const site = name.replace(/-\d{4}-.*$/, '');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const R = JSON.parse(fs.readFileSync(path.join(SURVEY_OUT, 'results.json'), 'utf8')).find((r) => r.site === site);
  if (!R || R.error) throw new Error('no survey result for ' + site);
  const html = fs.readFileSync(path.join(dir, 'page.html'), 'utf8');
  const route = R.rule.route, before = R.chosen.posts;
  const o = readPartsOf(html, meta.finalUrl, { route, refs: route === 3 ? before.map((p) => p.ref) : [] });
  const conf = confidence(o.parts.items, o.counts);
  const after = comparePosts(o.parts, { site, base: meta.finalUrl });
  const items = rssItems(path.join(dir, 'feed.xml'));
  const ctx = { html, base: meta.finalUrl, items, parts: o.parts, conf };
  return { site, route, url: meta.finalUrl, conf, info: after.info, rss: items ? items.length : null, before: { posts: before, ev: evaluate(before, ctx) }, after: { posts: after.posts, ev: evaluate(after.posts, ctx) } };
}

async function main() {
  if (!haveChromium) throw new Error('chromium-browser needed (set CHROMIUM=<binary>)');
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  fs.mkdirSync(OUT, { recursive: true });
  const res = [];
  for (const name of fs.readdirSync(DEV).sort()) {
    const site = name.replace(/-\d{4}-.*$/, '');
    if (only.length && !only.includes(site)) continue;
    try {
      const r = await runSite(name);
      res.push(r);
      fs.writeFileSync(path.join(OUT, `${site}-before.md`), toMarkdown(r.before.posts.slice(0, SHOW)));
      fs.writeFileSync(path.join(OUT, `${site}-after.md`), toMarkdown(r.after.posts.slice(0, SHOW)));
      console.log(`${site}: route ${r.route} items ${r.info.items} posts ${r.before.ev.n} -> ${r.after.ev.n} | before ${JSON.stringify(r.before.ev.checks)} | after ${JSON.stringify(r.after.ev.checks)}`);
    } catch (e) { console.log(site, 'FAILED', e.stack.split('\n').slice(0, 3).join(' / ')); res.push({ site, error: String(e.message) }); }
  }
  const ok = res.filter((r) => !r.error);
  const slim = ok.map((r) => ({ ...r, before: { ev: { ...r.before.ev, score: undefined } }, after: { ev: { ...r.after.ev, score: undefined }, posts: undefined } }));
  fs.writeFileSync(path.join(OUT, only.length ? 'results-partial.json' : 'results.json'), JSON.stringify({ CFG, CTL, FLOOR, sites: slim }, null, 1));
  const body = ok.map((r) => `<h2 id="${r.site}">${esc(r.site)} <small>route ${r.route}, ${r.info.items} items, controls ${esc(JSON.stringify({ c: r.conf.c, agree: r.conf.agree }))}</small></h2>
<div class="chk">before: ${r.before.ev.n} posts ${checkLine(r.before.ev)}<br>after: ${r.after.ev.n} posts ${checkLine(r.after.ev)}</div>
<table><tr><th>before (current pipeline)</th><th>after (comparison reader)</th></tr><tr><td>${r.before.posts.slice(0, SHOW).map(cardHtml).join('')}</td><td>${r.after.posts.slice(0, SHOW).map(cardHtml).join('')}</td></tr></table>`).join('\n');
  fs.writeFileSync(path.join(OUT, only.length ? 'compare-partial.html' : 'compare.html'), `<!doctype html><meta charset="utf-8"><title>barefeed: current pipeline vs comparison reader (DEV)</title><style>${PAGE_CSS}</style><h1>Current pipeline | comparison reader, first ${SHOW} posts per site (21 DEV sites)</h1><p>${ok.map((r) => `<a href="#${r.site}">${r.site}</a>`).join(' · ')}</p>${body}`);
  void KINDS;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
