// Route 1: one RSS/Atom-ish feed -> common post shape. One request per feed, cached in out/ so reruns make none.
// Generic User-Agent, no cookies, no personal data.
import fs from 'node:fs';
import path from 'node:path';
import { htmlToText } from '../protocol/mastodon.mjs';

const unwrap = (s) => { const m = String(s || '').match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/); return m ? m[1] : s; };
const decode = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, 'i')); return m ? unwrap(m[1]).trim() : ''; };
const attr = (x, t, a) => { const m = x.match(new RegExp(`<${t}\\s[^>]*?\\b${a}="([^"]+)"`, 'i')); return m ? decode(m[1]) : null; };

export function parseRss(xml, source) {
  const channel = xml.replace(/<item[\s>][\s\S]*$/i, '');
  const feedTitle = htmlToText(decode(tag(channel, 'title'))) || source;
  const items = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  return items.map((x) => {
    const title = htmlToText(decode(tag(x, 'title'))), desc = htmlToText(decode(tag(x, 'description')));
    const d = new Date(tag(x, 'pubDate') || tag(x, 'dc:date'));
    const pic = attr(x, 'enclosure', 'url') || attr(x, 'media:thumbnail', 'url') || attr(x, 'media:content', 'url');
    const link = decode(tag(x, 'link')) || null;
    return {
      source, author: htmlToText(decode(tag(x, 'dc:creator'))) || feedTitle, time: Number.isNaN(+d) ? null : d.toISOString(), time_text: null,
      text: [title, desc && desc !== title ? desc : ''].filter(Boolean).join('\n'),
      images: pic && /^https?:/.test(pic) ? [pic] : [], videos: [], link, link_kind: link ? 'post' : null,
    };
  });
}

export async function rssPosts(source, url, outDir, refresh = false) {
  const cache = path.join(outDir, `rss-${source}.xml`);
  if (refresh || !fs.existsSync(cache)) {
    const r = await fetch(url, { headers: { 'User-Agent': 'barefeed-poc', Accept: 'application/rss+xml, */*' }, credentials: 'omit' });
    if (!r.ok) throw new Error(`rss ${source}: ${r.status}`);
    fs.writeFileSync(cache, await r.text());
  }
  return { posts: parseRss(fs.readFileSync(cache, 'utf8'), source) };
}
