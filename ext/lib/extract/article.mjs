// A page that is one article or post, not a list: Mozilla Readability (the vetted engine behind Firefox Reader View, vendored from
// barebrowse like the tree reader) finds the main text; this file turns its cleaned HTML into plain blocks (never inserting the
// HTML), puts the page's own pictures in their place, and decides whether the page IS one article. Runs in the page.
//   readArticle(document, { site, base, lib }) -> { post, facts } | null     lib = { Readability, isProbablyReaderable }
import { readFields, dateOf } from './page-fields.mjs';
import { dedupeImages, imageKey, videosOf, safeUrl } from './fields.mjs';
import { AD_BREAK_RE } from './filters.mjs';

export const ARTICLE = { minChars: 1500, minParas: 4, minShort: 500, maxPosts: 8, ratio: 3, maxLinkShare: 0.4, maxArticles: 3 };
const READ_WPM = 230;   // reading time: words / 230 a minute, rounded, at least 1
const validTime = (v) => { const d = new Date(v || ''); return Number.isNaN(+d) ? null : d.toISOString(); };
export const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN', 'EM', 'I', 'INS', 'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'BR']);
const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SVG', 'VIDEO', 'AUDIO', 'CANVAS']);

// Inline content as data: a run is a string or { k: 'em'|'strong'|'a', href?, c: [runs] }. Built by an allowlist walk of the parsed
// (inert) document: only the text, em/strong (i/b) and http(s) links survive; every other element contributes just its text.
const FORMAT = { EM: 'em', I: 'em', STRONG: 'strong', B: 'strong' };
const plain = (runs) => runs.map((r) => (typeof r === 'string' ? r : plain(r.c))).join('');
function tidy(runs) {   // whitespace squashed across run boundaries, both ends trimmed, empty runs dropped
  let sp = true;
  const go = (rs) => {
    const out = [];
    for (const r of rs) {
      if (typeof r === 'string') {
        let t = r.replace(/\s+/g, ' ');
        if (sp) t = t.replace(/^ /, '');
        if (!t) continue;
        sp = t.endsWith(' ');
        if (typeof out[out.length - 1] === 'string') out[out.length - 1] += t; else out.push(t);
      } else { const c = go(r.c); if (c.length) out.push({ ...r, c }); }
    }
    return out;
  };
  const trim = (rs) => {
    const last = rs[rs.length - 1];
    if (typeof last === 'string') { const t = last.replace(/ $/, ''); if (t) rs[rs.length - 1] = t; else rs.pop(); }
    else if (last) { trim(last.c); if (!last.c.length) rs.pop(); }
    return rs;
  };
  return trim(go(runs));
}
// leaf blocks: the runs and the plain text derived from them (the one place `text` is written). A code block keeps its white space:
// only its `text` is trimmed, so the first line's indentation is still drawn.
export const leaf = (tag, runs) => { const r = tag === 'pre' ? runs : tidy(runs), text = plain(r).trim(); return text ? { tag, runs: r, text } : null; };
// every text-carrying leaf of a block list, in order, whatever it sits in (list item, quote, table cell)
export const leaves = (bs) => bs.flatMap((b) => (b.items ? b.items.flatMap(leaves) : b.quote ? leaves(b.quote) : b.table ? b.table.flat().filter((c) => c.text).map((c) => ({ tag: 'p', text: c.text })) : b.text ? [b] : []));

// ---- code blocks, read off the page itself before Readability sees a copy: a parsed copy has no styles ----
// is this element set on a line of its own: a div, a block span, an item of a column or of a one-column grid
const ownLine = (e) => {
  if (/^(inline|contents|none|table-cell)/.test(getComputedStyle(e).display)) return false;
  const p = getComputedStyle(e.parentElement);
  if (/flex/.test(p.display)) return /^column/.test(p.flexDirection);
  return !/grid/.test(p.display) || p.gridTemplateColumns.split(' ').length === 1;
};
// The words of a code block with the line breaks it shows: a <br> is one, and so is the edge of a line of its own.
function linesShown(el) {
  let out = '', edge = false;
  const add = (t) => { if (!t) return; if (edge && out && !out.endsWith('\n') && !t.startsWith('\n')) out += '\n'; edge = false; out += t; };
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) add(c.nodeValue);
      else if (c.nodeType !== 1) continue;
      else if (c.tagName === 'BR') { if (edge && out && !out.endsWith('\n')) out += '\n'; edge = false; out += '\n'; }
      else { const line = ownLine(c); edge ||= line; walk(c); edge ||= line; }
    }
  };
  walk(el);
  return out;
}
// A listing's line numbers in a column of their own are not code: a table cell holding only consecutive whole numbers, one beside
// a cell with a code block.
const isGutter = (cell) => {
  if (![...cell.parentElement.children].some((o) => o !== cell && o.querySelector('pre'))) return false;
  const n = linesShown(cell).trim().split(/\s+/);
  return n.length > 1 && n.every((t, i) => /^\d+$/.test(t) && +t === +n[0] + i);
};

// What the page keeps apart from its text, told on the live page (a copy has no styles): a dialog, a box fixed on the screen (a
// consent panel, a banner), a closed pop-up (hidden and out of the flow: a share menu). -> their copies, for the caller to take out.
// Never the page itself: a box that holds a title, an article or the main area, nor a fixed box that shows most of the paragraphs.
// Every other hidden box (a tab, text behind "read more") may be the article's: it stays, marked as not to be counted.
function setApart(live, copy) {
  const paras = (e) => [...e.querySelectorAll('p')].reduce((n, p) => n + p.textContent.length, 0), all = paras(live.body), apart = [];
  (function walk(e, c) {
    [...e.children].forEach((k, i) => {
      const s = getComputedStyle(k), hidden = s.display === 'none', dialog = k.matches('dialog,[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
      if ((dialog || s.position === 'fixed' || (hidden && s.position === 'absolute')) && !k.querySelector('h1,article,main,[role="main"]')
        && (dialog || hidden || paras(k) <= all / 2)) return apart.push(c.children[i]);
      if (hidden) c.children[i].setAttribute('data-bf-hidden', '');
      walk(k, c.children[i]);
    });
  })(live.body, copy.body);
  return apart;
}

// Readability's cleaned HTML -> ordered blocks, as data only (never inserted as HTML):
//   { tag: 'h'|'p'|'pre'|'cap', runs, text } | { img } | { list: 'ul'|'ol', items: [[block]] } | { quote: [block] }
//   | { table: [[{ th, cs, rs, runs, text }]] }
export function blocksOf(html, base) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // the address of a real picture: http(s) only, not an icon, avatar or tracking pixel (declared size or its own name says so)
  const src = (i) => {
    const v = i.getAttribute('src') || i.getAttribute('data-src') || '', w = +i.getAttribute('width') || 0, h = +i.getAttribute('height') || 0;
    if ((w && w < 90) || (h && h < 90) || /avatar|emoji|icon|logo|pixel|spacer/i.test(`${i.alt} ${i.className} ${v}`)) return null;
    return safeUrl(v, base);
  };
  const runsOf = (nodes) => {
    const out = [];
    for (const n of nodes) {
      if (n.nodeType === 3) { out.push(n.nodeValue); continue; }
      const tag = n.nodeType === 1 && n.tagName.toUpperCase();
      if (!tag || DROP.has(tag) || tag === 'IMG') continue;
      if (tag === 'BR') { out.push(' '); continue; }
      const c = runsOf(n.childNodes), href = tag === 'A' ? safeUrl(n.getAttribute('href') || '', base) : null;
      if (href) out.push({ k: 'a', href, c });
      else if (FORMAT[tag]) out.push({ k: FORMAT[tag], c });
      else out.push(...(INLINE.has(tag) ? c : [' ', ...c, ' ']));   // any other element: its text, set apart when it is a block
    }
    return out;
  };
  const cell = (c) => { const r = tidy(runsOf(c.childNodes)), n = (a) => Math.min(20, Math.max(1, parseInt(c.getAttribute(a), 10) || 1)); return { th: c.tagName === 'TH', cs: n('colspan'), rs: n('rowspan'), runs: r, text: plain(r) }; };
  // a table of text cells; one that holds layout (blocks, other tables) is walked as a container instead
  const dataTable = (t) => !t.querySelector('table table, td :is(div,ul,ol,blockquote,pre,figure,h1,h2,h3,h4,h5,h6)') && t.querySelector('td,th');
  const blocksIn = (root, nested) => {   // nested: the pictures inside belong to the container, which hoists them after itself
    const out = [];
    let pend = [];
    const flush = () => { const b = leaf('p', runsOf(pend)); pend = []; if (b) out.push(b); };
    const pics = (e) => (nested ? [] : [...e.querySelectorAll('img')].map(src).filter(Boolean).map((img) => ({ img })));
    for (const n of root.childNodes) {
      if (n.nodeType === 3) { pend.push(n); continue; }
      const tag = n.nodeType === 1 && n.tagName.toUpperCase();
      if (!tag || DROP.has(tag)) continue;
      if (INLINE.has(tag)) { pend.push(n); continue; }
      flush();
      if (tag === 'IMG') { const s = nested ? null : src(n); if (s) out.push({ img: s }); continue; }
      if (/^H\d$/.test(tag) || tag === 'P' || tag === 'FIGCAPTION' || tag === 'PRE') {
        const b = tag === 'PRE' ? leaf('pre', [n.textContent.replace(/\s+$/, '')]) : leaf(tag === 'P' ? 'p' : tag === 'FIGCAPTION' ? 'cap' : 'h', runsOf(n.childNodes));
        if (b) out.push(b);
        out.push(...pics(n));
      } else if (tag === 'UL' || tag === 'OL') {
        const items = [...n.children].filter((li) => li.tagName === 'LI').map((li) => blocksIn(li, true)).filter((b) => b.length);
        if (items.length) out.push({ list: tag.toLowerCase(), items });
        out.push(...pics(n));
      } else if (tag === 'BLOCKQUOTE') {
        const q = blocksIn(n, true);
        if (q.length) out.push({ quote: q });
        out.push(...pics(n));
      } else if (tag === 'TABLE' && dataTable(n)) {
        const rows = [...n.querySelectorAll('tr')].map((tr) => [...tr.children].filter((c) => /^T[DH]$/.test(c.tagName)).map(cell)).filter((r) => r.some((c) => c.text));
        if (rows.length) out.push({ table: rows });
        out.push(...pics(n));
      } else out.push(...blocksIn(n, nested));   // a container (div, section, figure...): its parts in order
    }
    flush();
    return out;
  };
  return blocksIn(doc.body, false);
}

// the lowest element that holds the heading and the first and last paragraph of the article: where its video stills and files live
const commonBox = (els) => {
  let box = els[0];
  while (box && !els.every((e) => box.contains(e))) box = box.parentElement;
  return box;
};

// The element that shows the page's title `name` says (rules at readArticle). skip(h) rules a heading out.
export function titleHeading(document, name, skip = () => false) {
  const seen = (h) => !skip(h) && h.checkVisibility() && squash(h.textContent).length > 3;
  const named = (h) => { const a = squash(h.textContent).toLowerCase(), t = squash(name).toLowerCase(); return !!t && seen(h) && (t.includes(a) || a.includes(t)); };
  const h1s = [...document.querySelectorAll('h1')];
  return h1s.find(named) || h1s.find(seen) || [...document.querySelectorAll('h2')].find(named);
}

// Does this piece of the meta line name only the calendar day the byline already shows (as a date, not as text)?
const sameDay = (piece, time) => {
  const iso = dateOf(piece), t = new Date(time || NaN);
  if (!iso || isNaN(+t)) return false;
  const d = new Date(iso);   // text dates parse at local midnight; the byline shows the UTC day
  return d.getFullYear() === t.getUTCFullYear() && d.getMonth() === t.getUTCMonth() && d.getDate() === t.getUTCDate();
};

// What sits beside the title and is not the main text: the block that holds the title (up to three levels, never one that holds the
// first paragraph) gives a meta line (its short plain pieces: byline, place, team, date) and its button-like links (Apply, Subscribe...).
function headerOf(title, firstPara, time) {
  const none = { meta: '', actions: [] };
  if (!title) return none;
  let box = title.parentElement;
  for (let k = 0; k < 2 && firstPara && box.parentElement && !box.parentElement.contains(firstPara); k++) box = box.parentElement;
  if (!box || (firstPara && box.contains(firstPara))) return none;
  const pieces = [];
  for (const e of box.querySelectorAll('*')) {
    if (e.children.length || title.contains(e) || e.closest('a,button,script,style,noscript,nav,[aria-hidden="true"]') || !e.checkVisibility()) continue;
    const t = squash(e.textContent).replace(/\s*[\/|·•]$/, '');
    if (t.length > 1 && t.length <= 120 && !pieces.includes(t) && !sameDay(t, time)) pieces.push(t);
  }
  const actions = [];
  for (const a of box.querySelectorAll('a[href]')) {
    const label = squash(a.textContent), href = safeUrl(a.href);
    if (href && label && label.length <= 40 && (/\b(btn|button|cta)\b/i.test(a.className) || a.getAttribute('role') === 'button') && a.checkVisibility() && !actions.some((x) => x.href === href)) actions.push({ href, label });
  }
  return { meta: pieces.slice(0, 6).join(' · ').slice(0, 240), actions };
}

export function readArticle(document, { site, base, lib } = {}) {
  const parse = (doc) => { try { return new lib.Readability(doc).parse(); } catch { return null; /* a page Readability cannot parse is not an article */ } };
  // the copy Readability reads: what is apart from the text left out (setApart), each code block's line breaks written into its
  // text (it takes two <br> in a row for a paragraph break), line-number columns left out
  const copy = () => {
    const c = document.cloneNode(true), apart = setApart(document, c), pres = document.querySelectorAll('pre'), cells = document.querySelectorAll('tr > td');
    c.querySelectorAll('pre').forEach((p, i) => { if (!p.querySelector('img')) p.textContent = linesShown(pres[i]); });
    c.querySelectorAll('tr > td').forEach((td, i) => { if (isGutter(cells[i])) td.remove(); });
    // an <article> inside an <article> is a part of it (an embedded file, a quoted card): marked here, while the outer one still shows
    c.querySelectorAll('article article').forEach((e) => e.setAttribute('data-bf-inner', ''));
    apart.forEach((e) => e.remove());   // last: setApart and the lists above pair the page's elements with the copy's by their place
    return c;
  };
  let r = parse(copy());
  if (!r || !r.content) return null;
  // Readability keeps its top block and only the siblings that score >= 10; a body cut into chunks by ad slots under deep wrappers (BBC)
  // loses every chunk but the first. When Readability found under 60% of the text blocks of the page's text box, those blocks are read
  // gathered in one box instead; its text and pictures replace the first reading's, the title and byline stay. The text box is the one
  // <article>, else (on a page that says og:type article) the nearest ancestor of Readability's first paragraph holding 60% of the page's text blocks:
  // those of its <main> when it is in one (what lies outside is the site's, not the page's), and only those that show. Comment and
  // complementary regions are not counted and not gathered; a region that holds Readability's first paragraph is neither, whatever
  // it is called (a text wrapper named "has-comments").
  {
    const d = copy(), arts = d.querySelectorAll('article');
    const first = new DOMParser().parseFromString(r.content, 'text/html').querySelector('p');
    const t = first && squash(first.textContent), lead = t && [...d.querySelectorAll('p')].find((p) => squash(p.textContent) === t);
    const textElements = (root) => [...root.querySelectorAll('p,h2,h3,h4,blockquote,ul,ol,figure,pre')].filter((e) => {
      const c = e.closest('[id*="comment" i],[class*="comment" i],[role="complementary"]');
      return !(c && c !== root && root.contains(c) && !(lead && c.contains(lead))) && !e.parentElement.closest('p,blockquote,ul,ol,figure,pre,a,nav,aside,footer,button');
    });
    const size = (list) => list.reduce((n, e) => n + squash(e.textContent).length, 0);
    let root = arts.length === 1 ? arts[0] : null, blocks = root && textElements(root);
    if (!root && /article/i.test((document.querySelector('meta[property="og:type"]') || {}).content || '')) {
      // (all of them when the first paragraph is itself in a hidden box: there is nothing to tell them apart by)
      const marked = lead && !lead.closest('[data-bf-hidden]'), count = (list) => size(marked ? list.filter((e) => !e.closest('[data-bf-hidden]')) : list);
      const all = lead && count(textElements(lead.closest('main,[role="main"]') || d.body));
      for (let a = lead && lead.parentElement; a && !root; a = a.parentElement) {
        const list = textElements(a);
        if (count(list) >= 0.6 * all) { root = a; blocks = list; }
      }
    }
    const have = squash(r.textContent).length;
    if (root && have < 0.6 * size(blocks)) {
      const box = d.createElement('div');
      box.append(...blocks);
      d.body.replaceChildren(box);
      const g = parse(d);
      if (g && g.content && squash(g.textContent).length > have) r = { ...r, content: g.content, textContent: g.textContent };
    }
  }
  const blocks = blocksOf(r.content, base);
  const cdoc = new DOMParser().parseFromString(r.content, 'text/html');
  const linkShare = [...cdoc.querySelectorAll('a')].reduce((n, a) => n + squash(a.textContent).length, 0) / Math.max(1, squash(cdoc.body.textContent).length);
  const paras = leaves(blocks).filter((b) => b.tag === 'p');
  // the title element: the visible <h1> the page's own title (Readability's, from og:title / <title> / JSON-LD) agrees with: a section
  // heading set in an <h1> inside the post (Substack) comes first on the page but is not the title. Else the first visible <h1>, else
  // an <h2> the page title contains (a page whose title is an <h2>)
  const h1 = titleHeading(document, r.title);
  const title = squash(h1 ? h1.textContent : r.title).replace(/^Post Title:\s*/i, '');
  const text = blocks.filter((b) => b.img || (b.text !== title && !AD_BREAK_RE.test(b.text)));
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
  const when = f.time || validTime(r.publishedTime), head = headerOf(h1, live[0], when);
  const isShown = renderedText(document);
  const all = leaves(body), words = all.reduce((n, b) => n + b.text.split(/\s+/).length, 0);
  const byline = squash(r.byline);
  return {
    // what the decision needs: how much text, in how many paragraphs, how much of it links, whether the page says "article"
    facts: {
      chars: paras.reduce((n, b) => n + b.text.length, 0), paras: paras.length,
      shown: paras.filter((b) => isShown(b.text)).reduce((n, b) => n + b.text.length, 0),
      readerable: !!lib.isProbablyReaderable(document), linkShare, docArticles: document.querySelectorAll('article').length, wrapped: !!wrap, articles: cdoc.querySelectorAll('article:not([data-bf-inner])').length,
      og: /article/i.test((document.querySelector('meta[property="og:type"]') || {}).content || ''),
    },
    post: {
      source: site, author: byline && byline.length <= 80 && !/\d/.test(byline) ? byline : null, time: when, time_text: null, meta: head.meta, minutes: Math.max(1, Math.round(words / READ_WPM)),
      text: [title, ...(head.meta ? [head.meta] : []), ...all.map((b) => b.text)].join('\n'),
      blocks: [{ tag: 'h1', runs: [title], text: title }, ...body], actions: head.actions, images: body.filter((b) => b.img).map((b) => b.img), videos: videosOf(stills, f.files, base),
      link: base, link_kind: 'post', route: 4, article: true,
    },
  };
}

// The text of the page's elements that are not rendered (a closed tab, a menu, a second layout for another width) and of those
// that are. Readability reads both; the list readers see only what is rendered. White space is taken out, so that a paragraph is
// found however its elements split it.
function renderedText(document) {
  const bare = (s) => s.replace(/\s+/g, '');
  let shown = '', hidden = '';
  (function walk(node) {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) shown += c.nodeValue;
      else if (c.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(c.tagName)) continue;
      else if (getComputedStyle(c).display === 'none') hidden += c.textContent + '\n';
      else walk(c);
    }
  })(document.body);
  shown = bare(shown); hidden = bare(hidden);
  return (text) => { const t = bare(text); return shown.includes(t) || !hidden.includes(t); };
}

// Is the page one article rather than a list? Readability must find a main text that is not mostly links and not a run of <article>
// elements (that is a feed), then one of two things must hold:
//   - the page says it is an article (og:type, or the text sits in one <article> element) and Readability finds a long, readable text: whatever the list readers found is the
//     article's own paragraphs, related teasers, comments or a sidebar. A page that says it both ways needs less text (minShort);
//   - the page says nothing, and the list reading is small next to the text, and the page is not a run of <article> rows (a timeline
//     that opens with few posts next to a long notice): the Reddit post page, a plain blog post. Few posts, unless the text is long and
//     readable by the same test as above: then a long list is the article's own references or footnotes (an encyclopedia page).
//     The text is weighed like the list, by what the page shows: a closed tab's stories are not this page's text.
// A list of posts as long as the text is a feed, whatever Readability found.
export function articleBeats(art, posts) {
  if (!art) return false;
  const f = art.facts;
  if (f.linkShare > ARTICLE.maxLinkShare || f.articles >= ARTICLE.maxArticles) return false;
  const readable = (min) => f.readerable && f.chars >= min && f.paras >= ARTICLE.minParas;
  const long = readable(ARTICLE.minChars);
  if (f.og && f.wrapped ? readable(ARTICLE.minShort) : (f.og || f.wrapped) && long) return true;
  const read = posts.reduce((n, p) => n + (p.chars ?? String(p.text || '').length), 0);
  const weight = f.shown ?? f.chars;
  return f.docArticles < ARTICLE.maxArticles && weight >= ARTICLE.minShort
    && (posts.length <= ARTICLE.maxPosts || (long && weight >= ARTICLE.minChars)) && weight >= ARTICLE.ratio * read;
}
