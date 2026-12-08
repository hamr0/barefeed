// Markdown output of posts: one block per post (author, time, text, pictures, link), blocks separated by a rule.
// Everything in a post is untrusted page content: only http(s) URLs are emitted, and characters that would break
// out of a Markdown link are escaped.

const url = (v) => {
  try {
    const u = new URL(String(v));
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href.replace(/[()\s<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')) : null;
  } catch { return null; }
};
const inline = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/([\\`*_[\]#])/g, '\\$1').trim();

export function whenOf(p) {
  if (p.time) { const d = new Date(p.time); if (!Number.isNaN(+d)) return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; }
  return p.time_text ? p.time_text.text : '';
}

export function postToMarkdown(p) {
  const head = [inline(p.author) || 'Unknown', whenOf(p)].filter(Boolean).join(' · ');
  const out = [`## ${head}`];
  if (p.text) out.push(p.text.split('\n').map((l) => l.replace(/^(\s*)([#>*+-]|\d+\.)(\s)/, '$1\\$2$3')).join('\n\n'));
  const pics = [];
  for (const v of p.videos || []) { const s = url(v.poster), l = url(v.link); if (s) pics.push(l ? `[![video](${s})](${l})` : `![video](${s})`); }
  for (const i of p.images || []) { const s = url(i); if (s) pics.push(`![](${s})`); }
  if (pics.length) out.push(pics.join('\n'));
  const link = url(p.link);
  if (link) out.push(`[${p.link_kind === 'author' ? 'Author' : 'Original'}](${link})`);
  const disc = url(p.discussion);
  if (disc) out.push(`[Discussion](${disc})`);
  return out.join('\n\n');
}

export const toMarkdown = (posts) => posts.map(postToMarkdown).join('\n\n---\n\n') + (posts.length ? '\n' : '');
