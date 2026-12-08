// feed.html: self-contained page, one column per site, each post rendered from its Markdown by marked.
// marked is not a repo dependency: set MARKED=<path to marked.esm.js>, else the render scratch install is tried; null if absent.
import { postToMarkdown } from '../../ext/lib/extract/index.mjs';

const CANDIDATES = [process.env.MARKED, '/tmp/claude-1000/s/953009809220/scratchpad/render/node_modules/marked/lib/marked.esm.js'].filter(Boolean);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function loadMarked() {
  for (const p of CANDIDATES) { try { return await import(p); } catch { /* next */ } }
  return null;
}

const CSS = `body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f3f4f6;color:#1f2933}
h1{font-size:20px;margin:16px 20px 8px}table.stats{border-collapse:collapse;margin:0 20px 16px;font-size:12px;background:#fff}
.stats th,.stats td{border:1px solid #d9dde3;padding:3px 7px;text-align:right}.stats th:first-child,.stats td:first-child,.stats td:nth-child(2){text-align:left}.stats tr.cmp td{color:#777;font-style:italic}
.cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:16px;padding:0 20px 40px;align-items:start}
.col>h2{font-size:15px;margin:0 0 8px;padding:6px 10px;background:#1f2933;color:#fff;border-radius:6px}.col>h2 small{display:block;font-weight:400;opacity:.75;font-size:11px}
article{background:#fff;border-radius:8px;padding:10px 14px;margin-bottom:10px;box-shadow:0 1px 2px #0002;overflow-wrap:anywhere}
article h2{font-size:13px;margin:0 0 6px;color:#52606d;font-weight:600}article p{margin:6px 0}article img{max-width:320px;height:auto;border-radius:4px;display:block;margin:4px 0}
article a{color:#0b6bcb}`;

export async function renderHtml(sections, rows) {
  const m = await loadMarked();
  if (!m) return null;
  const marked = m.marked || m.default;
  const md = (s) => marked.parse(s, { async: false, renderer: Object.assign(new marked.Renderer(), { html: (t) => esc(typeof t === 'string' ? t : t.text) }) });
  const cols = ['site', 'route', 'found', 'posts', 'author', 'time', 'text', 'picture', 'link', 'ads', 'social', 'notfollowed', 'offcolumn', 'unlabelled', 'nonpost', 'repost'];
  const table = `<table class="stats"><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>${rows.map((r) => `<tr${r.compare ? ' class="cmp"' : ''}>${cols.map((c) => `<td>${esc(r[c] ?? '')}</td>`).join('')}</tr>`).join('')}</table>`;
  const body = sections.map((s) => `<section class="col"><h2>${esc(s.site)}<small>${esc(s.label)} · showing ${s.posts.length} of ${s.total}</small></h2>${s.posts.map((p) => `<article>${md(postToMarkdown(p))}</article>`).join('')}</section>`).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>barefeed: combined routes</title><style>${CSS}</style><h1>barefeed: one output shape, four routes</h1>${table}<div class="cols">${body}</div>`;
}
