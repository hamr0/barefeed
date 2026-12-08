// Static viewer: reads m0/out/<site>/items.json, writes m0/out/view.html.
// All item values are untrusted site content: escaped, and only http(s) URLs are emitted.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const url = (v) => { try { const u = new URL(String(v)); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; } };
const ms = (it) => { const t = Date.parse(it.time || it.time_text?.approx || ''); return Number.isNaN(t) ? 0 : t; };

const sites = [], cards = [];
for (const d of fs.readdirSync(out, { withFileTypes: true })) {
  const f = path.join(out, d.name, 'items.json');
  if (!d.isDirectory() || !fs.existsSync(f)) continue;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  sites.push({ name: d.name, n: j.items.length, ads: j.dropped_ads ?? 0, loggedOut: d.name === 'reddit' && j.facts?.logged_in === false });
  for (const it of j.items) cards.push({ ...it, site: it.source || j.site || d.name });
}
cards.sort((a, b) => ms(b) - ms(a));

const card = (it) => {
  const link = url(it.link);
  const imgs = (it.images || []).map(url).filter(Boolean);
  const vids = (it.videos || []).map((v) => ({ poster: url(v.poster), link: url(v.link) })).filter((v) => v.poster);
  const when = it.time ? new Date(it.time).toLocaleString('en-GB') : it.time_text?.text || '';
  return `<article class="card">
<div class="meta"><b>${esc(it.site)}</b> · ${esc(it.author || 'unknown')}${when ? ' · ' + esc(when) : ''}</div>
<p class="text">${esc(it.text)}</p>
${imgs.length ? `<div class="imgs${imgs.length > 1 ? ' grid' : ''}">${imgs.map((s) => `<img src="${esc(s)}" loading="lazy" referrerpolicy="no-referrer" alt="">`).join('')}</div>` : ''}
${vids.map((v) => `<figure class="vid"><img src="${esc(v.poster)}" loading="lazy" referrerpolicy="no-referrer" alt="">${v.link ? `<figcaption><a href="${esc(v.link)}" rel="noreferrer noopener">▶ video — open original</a></figcaption>` : '<figcaption>▶ video</figcaption>'}</figure>`).join('')}
${link ? `<a href="${esc(link)}" rel="noreferrer noopener">open original${it.link_kind === 'author' ? ' (author page, no post link)' : ''}</a>` : ''}
</article>`;
};

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>barefeed m0</title>
<style>
:root{color-scheme:light dark;--bg:#f4f4f5;--fg:#18181b;--card:#fff;--mute:#6b7280;--line:#e4e4e7;--warn:#b45309;--warnbg:#fef3c7}
@media(prefers-color-scheme:dark){:root{--bg:#121214;--fg:#e4e4e7;--card:#1c1c1f;--mute:#9ca3af;--line:#2e2e33;--warn:#fcd34d;--warnbg:#3b2f0a}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,sans-serif}
main{max-width:640px;margin:0 auto;padding:16px}
header p{margin:.2em 0;color:var(--mute)}
.banner{background:var(--warnbg);color:var(--warn);padding:10px 12px;border-radius:8px;margin:10px 0;font-weight:600}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;margin:14px 0}
.meta{color:var(--mute);font-size:.88em}
.text{white-space:pre-wrap;overflow-wrap:anywhere;margin:.6em 0}
.imgs img{width:100%;display:block;border-radius:6px}
.vid{margin:6px 0}.vid img{width:100%;display:block;border-radius:6px}.vid figcaption{font-size:.88em}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}
a{color:#2563eb}@media(prefers-color-scheme:dark){a{color:#60a5fa}}
</style></head><body><main>
<header><h1>barefeed</h1>
${sites.map((s) => `<p>${esc(s.name)}: ${s.n} items, ${s.ads} ads dropped</p>`).join('\n')}
${sites.filter((s) => s.loggedOut).map((s) => `<div class="banner">${esc(s.name)}: logged out — not your feed</div>`).join('\n')}
</header>
${cards.map(card).join('\n')}
</main></body></html>
`;
fs.writeFileSync(path.join(out, 'view.html'), html);
console.log(`wrote ${path.join(out, 'view.html')}: ${cards.length} cards`);
