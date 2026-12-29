// Route 1: RSS 2.0 / RSS 1.0 (RDF) / Atom / JSON Feed text -> the common post shape. Plain string parsing, so it runs in the
// extension and in Node tests alike (the extension may swap in the browser's DOMParser later; the output stays the same).
import { htmlToText, decodeEntities, unwrapCdata } from './text.mjs';

const tag = (x, t) => { const m = x.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, 'i')); return m ? unwrapCdata(m[1]).trim() : ''; };
const attr = (x, t, a) => { const m = x.match(new RegExp(`<${t}\\s[^>]*?\\b${a}="([^"]+)"`, 'i')); return m ? decodeEntities(m[1]) : null; };
const http = (u) => (u && /^https?:\/\//i.test(u) ? u : null);
const isoOf = (s) => { const d = new Date(s); return !s || Number.isNaN(+d) ? null : d.toISOString(); };
const IMG_EXT = /\.(?:jpe?g|png|gif|webp|avif)(?:[?#]|$)/i;

// Pictures of one entry: an image enclosure, media:thumbnail / media:content, else the first <img> in its HTML.
function pictures(x, html) {
  const out = [];
  const add = (u) => { u = http(u); if (u && !out.includes(u)) out.push(u); };
  for (const m of x.matchAll(/<enclosure\s[^>]*>/gi)) { const u = attr(m[0], 'enclosure', 'url'), t = attr(m[0], 'enclosure', 'type') || ''; if (u && (/^image\//i.test(t) || (!t && IMG_EXT.test(u)))) add(u); }
  for (const m of x.matchAll(/<media:thumbnail\s[^>]*>/gi)) add(attr(m[0], 'media:thumbnail', 'url'));
  for (const m of x.matchAll(/<media:content\s[^>]*>/gi)) { const u = attr(m[0], 'media:content', 'url'), t = attr(m[0], 'media:content', 'type') || '', md = attr(m[0], 'media:content', 'medium'); if (u && (md === 'image' || /^image\//i.test(t) || (!t && !md && IMG_EXT.test(u)))) add(u); }
  if (!out.length) { const m = decodeEntities(html || '').match(/<img\s[^>]*?\bsrc="([^"]+)"/i); if (m) add(decodeEntities(m[1])); }
  return out;
}

const post = (source, o) => ({
  source, author: o.author || null, time: o.time || null, time_text: null,
  text: [o.title, o.body && o.body !== o.title ? o.body : ''].filter(Boolean).join('\n'),
  images: o.images || [], videos: [], link: http(o.link), link_kind: http(o.link) ? 'post' : null,
});

function parseXml(xml, source) {
  const atom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const head = xml.replace(atom ? /<entry[\s>][\s\S]*$/i : /<item[\s>][\s\S]*$/i, '');
  const feedTitle = htmlToText(tag(head, 'title')) || source;
  const blocks = [...xml.matchAll(atom ? /<entry[\s>]([\s\S]*?)<\/entry>/gi : /<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  return blocks.map((x) => {
    const html = tag(x, atom ? 'summary' : 'description') || tag(x, atom ? 'content' : 'content:encoded') || tag(x, 'media:description');
    const body = htmlToText(html);
    let link;
    if (atom) {
      const ls = [...x.matchAll(/<link\s[^>]*>/gi)].map((m) => m[0]);
      const alt = ls.find((l) => !/\brel="/.test(l) || /\brel="alternate"/.test(l)) || ls[0];
      link = alt ? attr(alt, 'link', 'href') : null;
    } else link = decodeEntities(tag(x, 'link'));
    const author = htmlToText(tag(tag(x, 'author'), 'name') || tag(x, 'dc:creator') || (atom ? '' : tag(x, 'author'))) || feedTitle;
    return post(source, {
      title: htmlToText(tag(x, 'title')), body, link, author,
      time: isoOf(atom ? tag(x, 'published') || tag(x, 'updated') : tag(x, 'pubDate') || tag(x, 'dc:date')),
      images: pictures(x, html),
    });
  });
}

function parseJsonFeed(text, source) {
  const j = JSON.parse(text);
  if (!Array.isArray(j.items)) throw new Error('not a feed');   // some other JSON: an API answer
  const feedTitle = j.title || source;
  return j.items.map((i) => post(source, {
    title: i.title || '', body: i.summary || htmlToText(i.content_html || '') || i.content_text || '', link: i.url || i.external_url,
    author: (i.authors && i.authors[0] && i.authors[0].name) || (i.author && i.author.name) || feedTitle, time: isoOf(i.date_published || i.date_modified),
    images: [i.image, i.banner_image].filter((u) => http(u)),
  }));
}

// text of a feed (any of the four formats) -> posts. Throws on text that is none of them.
export function parseFeed(text, source = 'feed') {
  const t = String(text).trimStart();
  if (t.startsWith('{')) return parseJsonFeed(t, source);
  if (/<(rss|feed|rdf:RDF)[\s>]/i.test(t)) return parseXml(t, source);
  throw new Error('not a feed');
}

// The bytes of a feed or a page -> text, decoded as it says it is written: its byte-order mark, else the answer's charset, else what
// it declares at its head (XML encoding, HTML <meta> charset), else UTF-8. A name the decoder does not know is read as UTF-8.
export function decodeText(buffer, contentType) {
  const b = new Uint8Array(buffer);
  const mark = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 'utf-8' : b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : null;
  let label = mark || /;\s*charset\s*=\s*"?([^"';\s]+)/i.exec(contentType || '')?.[1];
  if (!label) {
    // a view with its own length: the sub-array call on fetched bytes is refused in a Firefox content script
    const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(1024, buffer.byteLength)));
    label = (/^\s*<\?xml[^>]*?\bencoding\s*=\s*["']([^"']+)/i.exec(head) || /<meta\s[^>]*?\bcharset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head))?.[1] || 'utf-8';
  }
  let decoder;
  try { decoder = new TextDecoder(label); } catch { decoder = new TextDecoder(); }
  return decoder.decode(b);
}

// One request per feed. No cookies, no login. The caller decides the fetch (the extension's, a test's).
export async function fetchFeed(url, source, { fetch = globalThis.fetch, headers = {} } = {}) {
  const r = await fetch(url, { credentials: 'omit', headers: { Accept: 'application/rss+xml, application/atom+xml, application/feed+json, */*', ...headers } });
  if (!r.ok) throw new Error(`feed ${source}: ${r.status}`);
  return parseFeed(decodeText(await r.arrayBuffer(), r.headers.get('content-type')), source);
}
