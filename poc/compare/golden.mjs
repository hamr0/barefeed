// Golden check: the comparison reader over the saved golden pages (reddit, x, linkedin, ycombinator, lobste, youtube, stackoverflow,
// github), against the accepted reference (ext/test/fixtures/reference/2026-12-08/: stats.json counts, feed.md first posts).
// The RSS (nos, bbc) and protocol (bsky, mastodon) golden sites have no page to read: not applicable to this reader.
//   node poc/compare/golden.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIX } from '../../ext/test/helpers.mjs';
import { SITES, readSavedPage } from '../../ext/test/golden.mjs';
import { haveChromium } from '../../ext/test/page.mjs';
import { toMarkdown } from '../../ext/lib/extract/markdown.mjs';
import { readPartsOf } from './page.mjs';
import { comparePosts } from './compare.mjs';
import { confidence } from './controls.mjs';
import { evaluate } from './score.mjs';
import { OUT, cardHtml, PAGE_CSS } from './run.mjs';

const REF = path.join(FIX, 'reference', '2026-12-08');
const normT = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function refBlocks() {
  const md = fs.readFileSync(path.join(REF, 'feed.md'), 'utf8'), out = {};
  for (const sec of md.split(/\n(?=# \S+ — )/)) {
    const m = sec.match(/^# (\S+) — /); if (!m) continue;
    out[m[1]] = sec.slice(sec.indexOf('\n') + 1).trim().split('\n\n---\n\n').map((b) => {
      const lines = b.trim().split('\n\n'), head = lines.shift().replace(/^## /, '');
      const link = (b.match(/\[(?:Original|Author)\]\(([^)]+)\)/) || [])[1] || null;
      const pics = [...b.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].length;
      const text = lines.filter((l) => !/^\[?!\[|^\[(?:Original|Author|Discussion)\]/.test(l)).join('\n');
      return { author: /^Unknown/.test(head) ? null : head.split(' · ')[0], text, pics, link, md: b };
    });
  }
  return out;
}

async function main() {
  if (!haveChromium) throw new Error('chromium-browser needed');
  const ref = JSON.parse(fs.readFileSync(path.join(REF, 'stats.json'), 'utf8')), blocks = refBlocks();
  fs.mkdirSync(OUT, { recursive: true });
  const rows = [], html = [];
  for (const cfg of SITES.filter((c) => c.kind === 'page')) {
    const { page } = await readSavedPage(cfg.site, cfg.base);
    const route = page.route.route;
    const pageHtml = fs.readFileSync(path.join(FIX, cfg.site, 'page.html'), 'utf8');
    const o = readPartsOf(pageHtml, cfg.base, { route, refs: route === 3 ? page.posts.map((p) => p.ref) : [] });
    const after = comparePosts(o.parts, { site: cfg.site, base: cfg.base });
    const ev = evaluate(after.posts, { html: pageHtml, base: cfg.base, items: null, parts: o.parts, conf: confidence(o.parts.items, o.counts) });
    const evBefore = evaluate(page.posts, { html: pageHtml, base: cfg.base, items: null, parts: o.parts, conf: confidence(o.parts.items, o.counts) });
    const r = ref.find((x) => x.site === cfg.site), rb = blocks[cfg.site] || [];
    // first reference posts matched by link (else by first text line) -> field agreement
    let m = 0, aOk = 0, aRef = 0, tOk = 0, pOk = 0, lOk = 0;
    for (const b of rb) {
      const p = after.posts.find((x) => (b.link && x.link === b.link)) || after.posts.find((x) => b.text && normT(x.text).includes(normT(b.text.split('\n')[0]).slice(0, 40)));
      if (!p) continue;
      m++;
      if (b.author) { aRef++; if (p.author && (normT(p.author) === normT(b.author) || normT(p.author).includes(normT(b.author)) || normT(b.author).includes(normT(p.author)))) aOk++; }
      if (normT(p.text).includes(normT(b.text.split('\n')[0]).slice(0, 60))) tOk++;
      if (p.images.length + p.videos.length >= b.pics) pOk++;
      if (!b.link || p.link === b.link) lOk++;
    }
    const has = (arr, f) => arr.filter(f).length;
    rows.push({
      site: cfg.site, route, 'ref posts': r.posts, 'ref author/text/pic/link': `${r.author}/${r.text}/${r.picture}/${r.link}`, 'cur posts': page.posts.length,
      'new posts': after.posts.length, 'new author/text/pic/link': `${has(after.posts, (p) => p.author)}/${has(after.posts, (p) => p.text)}/${has(after.posts, (p) => p.images.length + p.videos.length)}/${has(after.posts, (p) => p.link)}`,
      'first5 matched': `${m}/${rb.length}`, 'author eq': `${aOk}/${aRef}`, 'text has ref line': `${tOk}/${m}`, 'media >= ref': `${pOk}/${m}`, 'link eq': `${lOk}/${m}`,
      'floor (cur)': Object.values(evBefore.checks).join(','), 'floor (new)': Object.values(ev.checks).join(','), leak: ev.figures.leakRate === null ? '-' : Math.round(100 * ev.figures.leakRate) + '%', controls: JSON.stringify({ c: ev.figures.count.c }), flagged: after.info.flagged.length, split: after.info.split,
    });
    fs.writeFileSync(path.join(OUT, `golden-${cfg.site}-after.md`), toMarkdown(after.posts.slice(0, 10)));
    const refCards = rb.map((b) => `<pre style="white-space:pre-wrap;background:#fff;padding:6px;border-radius:6px">${b.md.replace(/[&<]/g, (c) => ({ '&': '&amp;', '<': '&lt;' }[c]))}</pre>`).join('');
    html.push(`<h2>${cfg.site} <small>route ${route}: reference ${r.posts} posts, new ${after.posts.length}</small></h2><table><tr><th>accepted reference (first 5, Markdown)</th><th>comparison reader (first 5)</th></tr><tr><td>${refCards}</td><td>${after.posts.slice(0, 5).map(cardHtml).join('')}</td></tr></table>`);
    console.log(cfg.site, JSON.stringify(rows[rows.length - 1]));
  }
  const keys = Object.keys(rows[0]);
  const md = `| ${keys.join(' | ')} |\n| ${keys.map(() => '---').join(' | ')} |\n${rows.map((r) => `| ${keys.map((k) => String(r[k]).replace(/\|/g, '/')).join(' | ')} |`).join('\n')}\n`;
  fs.writeFileSync(path.join(OUT, 'golden.md'), md);
  fs.writeFileSync(path.join(OUT, 'golden.html'), `<!doctype html><meta charset="utf-8"><title>golden pages: reference vs comparison reader</title><style>${PAGE_CSS}</style><h1>Golden pages: accepted reference | comparison reader</h1>${html.join('\n')}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
