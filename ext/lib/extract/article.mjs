// A page that is one article or post, not a list: Mozilla Readability (the vetted engine behind Firefox Reader View, vendored from
// barebrowse like the tree reader) finds the main text; this file turns its cleaned HTML into plain blocks (never inserting the
// HTML), puts the page's own pictures in their place, and decides whether the page IS one article. Runs in the page.
//   readArticle(document, { site, base, lib }) -> { post, facts } | null     lib = { Readability, isProbablyReaderable }
import { readFields } from './page-fields.mjs';
import { dedupeImages, imageKey, videosOf } from './fields.mjs';

export const ARTICLE = { minChars: 1500, minParas: 4, minShort: 500, maxPosts: 8, ratio: 3, maxLinkShare: 0.4, maxArticles: 3 };
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const TEXT = new Set(['P', 'LI', 'BLOCKQUOTE', 'PRE', 'FIGCAPTION', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN', 'EM', 'I', 'INS', 'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'BR']);
const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SVG', 'VIDEO', 'AUDIO', 'CANVAS']);

// Readability's cleaned HTML -> ordered blocks { tag: 'h'|'p'|'li'|'quote'|'pre'|'cap', text } and { img: src }. Only text and picture
// addresses come out of the parsed (inert) document: no markup, attribute or script is carried over.
export function blocksOf(html, base) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  // the address of a real picture: http(s) only, not an icon, avatar or tracking pixel (declared size or its own name says so)
  const src = (i) => {
    const v = i.getAttribute('src') || i.getAttribute('data-src') || '', w = +i.getAttribute('width') || 0, h = +i.getAttribute('height') || 0;
    if ((w && w < 90) || (h && h < 90) || /avatar|emoji|icon|logo|pixel|spacer/i.test(`${i.alt} ${i.className} ${v}`)) return null;
    try { const u = new URL(v, base); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; }
  };
  const pics = (e) => { for (const i of e.querySelectorAll('img')) { const s = src(i); if (s) out.push({ img: s }); } };
  const walk = (root) => {
    let run = '';
    const flush = () => { const t = squash(run); run = ''; if (t) out.push({ tag: 'p', text: t }); };
    for (const n of root.childNodes) {
      if (n.nodeType === 3) { run += n.nodeValue; continue; }
      if (n.nodeType !== 1 || DROP.has(n.tagName.toUpperCase())) continue;
      const tag = n.tagName.toUpperCase();
      if (INLINE.has(tag)) { run += tag === 'BR' ? ' ' : n.textContent; continue; }
      flush();
      if (tag === 'IMG') { const s = src(n); if (s) out.push({ img: s }); continue; }
      if (TEXT.has(tag)) {
        const t = squash(n.textContent);
        if (t) out.push({ tag: /^H/.test(tag) ? 'h' : { LI: 'li', BLOCKQUOTE: 'quote', PRE: 'pre', FIGCAPTION: 'cap' }[tag] || 'p', text: tag === 'PRE' ? n.textContent.replace(/\s+$/, '') : t });
        pics(n);
        continue;
      }
      walk(n);   // a container (div, section, figure, ul, table...): its parts in order
    }
    flush();
  };
  walk(doc.body);
  return out;
}

// the lowest element that holds the heading and the first and last paragraph of the article: where its video stills and files live
const commonBox = (els) => {
  let box = els[0];
  while (box && !els.every((e) => box.contains(e))) box = box.parentElement;
  return box;
};

// What sits beside the title and is not the main text: the block that holds the title (up to three levels, never one that holds the
// first paragraph) gives a meta line (its short plain pieces: byline, place, team, date) and its button-like links (Apply, Subscribe...).
function headerOf(title, firstPara) {
  const none = { meta: '', actions: [] };
  if (!title) return none;
  let box = title.parentElement;
  for (let k = 0; k < 2 && firstPara && box.parentElement && !box.parentElement.contains(firstPara); k++) box = box.parentElement;
  if (!box || (firstPara && box.contains(firstPara))) return none;
  const pieces = [];
  for (const e of box.querySelectorAll('*')) {
    if (e.children.length || title.contains(e) || e.closest('a,button,script,style,noscript,nav,[aria-hidden="true"]') || !e.checkVisibility()) continue;
    const t = squash(e.textContent).replace(/\s*[\/|·•]$/, '');
    if (t.length > 1 && t.length <= 120 && !pieces.includes(t)) pieces.push(t);
  }
  const actions = [];
  for (const a of box.querySelectorAll('a[href]')) {
    const label = squash(a.textContent), href = (() => { try { const u = new URL(a.href); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } })();
    if (href && label && label.length <= 40 && (/\b(btn|button|cta)\b/i.test(a.className) || a.getAttribute('role') === 'button') && a.checkVisibility() && !actions.some((x) => x.href === href)) actions.push({ href, label });
  }
  return { meta: pieces.slice(0, 6).join(' · ').slice(0, 240), actions };
}

export function readArticle(document, { site, base, lib } = {}) {
  let r = null;
  try { r = new lib.Readability(document.cloneNode(true)).parse(); } catch { /* a page Readability cannot parse is not an article */ }
  if (!r || !r.content) return null;
  const blocks = blocksOf(r.content, base);
  const cdoc = new DOMParser().parseFromString(r.content, 'text/html');
  const linkShare = [...cdoc.querySelectorAll('a')].reduce((n, a) => n + squash(a.textContent).length, 0) / Math.max(1, squash(cdoc.body.textContent).length);
  const paras = blocks.filter((b) => b.tag === 'p' || b.tag === 'li' || b.tag === 'quote');
  // the title element: the first visible <h1>, else a heading the page's own title contains (a page whose title is an <h2>)
  const seen = (h) => h.checkVisibility() && squash(h.textContent).length > 3;
  const h1 = [...document.querySelectorAll('h1')].find(seen) || [...document.querySelectorAll('h2')].find((h) => seen(h) && squash(r.title).toLowerCase().includes(squash(h.textContent).toLowerCase()));
  const title = squash(h1 ? h1.textContent : r.title).replace(/^Post Title:\s*/i, '');
  const text = blocks.filter((b) => b.img || b.text !== title);
  // the page's own elements for the first and last paragraph (a text-only <div> counts: not every page marks paragraphs up)
  const ends = paras.length ? [paras[0].text, paras[paras.length - 1].text] : [];
  const live = ends.map((t) => [...document.querySelectorAll('p,li,blockquote,div')].find((e) => e.textContent.length >= t.length && e.textContent.length <= t.length * 1.5 + 20 && squash(e.textContent) === t)).filter(Boolean);
  // the page's video stills and files, and its time, by the same rules as every other post: read from the lowest block that holds the title and the text
  const box = commonBox(h1 ? [h1, ...live] : live);
  const wrap = live.length === 2 && live[0].closest('article') === live[1].closest('article') ? live[0].closest('article') : null;   // the text sits in one <article>
  const f = (box && box !== document.body && box !== document.documentElement && readFields([{ els: [box] }], { base })[0]) || {};
  const stills = dedupeImages(f.posters || []);
  // Readability keeps only pictures inside the text it chose: media above the text (a post's picture, a gallery) is read from what
  // stands before the first paragraph, by the usual picture rules, and only when it found no picture of its own (sizes of one picture differ)
  const lead = !text.some((b) => b.img) && live[0] && box ? (() => {
    const els = [];
    for (let n = live[0]; n && n !== box; n = n.parentElement) for (let p = n.previousElementSibling; p; p = p.previousElementSibling) if (!h1 || (p !== h1 && !p.contains(h1))) els.unshift(p);
    return els.length ? readFields([{ els }], { base })[0].images.slice(0, 4) : [];
  })() : [];
  // each picture once, in its place, as its largest variant
  const best = new Map(dedupeImages(text.filter((b) => b.img).map((b) => b.img)).map((u) => [imageKey(u), u]));
  const shown = new Set(stills.map(imageKey)), body = lead.filter((u) => !shown.has(imageKey(u))).map((img) => ({ img }));   // a video's still is not drawn again as a picture
  for (const b of text) {
    if (!b.img) { body.push(b); continue; }
    const k = imageKey(b.img);
    if (!shown.has(k)) { shown.add(k); body.push({ img: best.get(k) }); }
  }
  const head = headerOf(h1, live[0]);
  const byline = squash(r.byline);
  return {
    // what the decision needs: how much text, in how many paragraphs, how much of it links, whether the page says "article"
    facts: {
      chars: paras.reduce((n, b) => n + b.text.length, 0), paras: paras.length,
      readerable: !!lib.isProbablyReaderable(document), linkShare, docArticles: document.querySelectorAll('article').length, wrapped: !!wrap, articles: cdoc.querySelectorAll('article').length,
      og: /article/i.test((document.querySelector('meta[property="og:type"]') || {}).content || ''),
    },
    post: {
      source: site, author: byline && byline.length <= 80 && !/\d/.test(byline) ? byline : null, time: f.time || null, time_text: null,
      text: [title, ...(head.meta ? [head.meta] : []), ...body.filter((b) => b.text).map((b) => b.text)].join('\n'),
      blocks: [{ tag: 'h1', text: title }, ...(head.meta ? [{ tag: 'cap', text: head.meta }] : []), ...body], actions: head.actions, images: body.filter((b) => b.img).map((b) => b.img), videos: videosOf(stills, f.files, base),
      ...(f.sensitive ? { sensitive: true } : {}), link: base, link_kind: 'post', route: 4,
    },
  };
}

// Is the page one article rather than a list? Readability must find a main text that is not mostly links and not a run of <article>
// elements (that is a feed), then one of two things must hold:
//   - the page says it is an article (og:type, or the text sits in one <article> element) and Readability finds a long, readable text: whatever the list readers found is the
//     article's own paragraphs, related teasers, comments or a sidebar;
//   - the page says nothing, and the list reading is small next to the text, and the page is not a run of <article> rows (a timeline
//     that opens with few posts next to a long notice): the Reddit post page, a plain blog post. Few posts, unless the text is long and
//     readable by the same test as above: then a long list is the article's own references or footnotes (an encyclopedia page).
// A list of posts as long as the text is a feed, whatever Readability found.
export function articleBeats(art, posts) {
  if (!art) return false;
  const f = art.facts;
  if (f.linkShare > ARTICLE.maxLinkShare || f.articles >= ARTICLE.maxArticles) return false;
  const long = f.readerable && f.chars >= ARTICLE.minChars && f.paras >= ARTICLE.minParas;
  if ((f.og || f.wrapped) && long) return true;
  const read = posts.reduce((n, p) => n + String(p.text || '').length, 0);
  return f.docArticles < ARTICLE.maxArticles && f.chars >= ARTICLE.minShort && (posts.length <= ARTICLE.maxPosts || long) && f.chars >= ARTICLE.ratio * read;
}
