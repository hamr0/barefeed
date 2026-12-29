// The layer: a full-screen overlay in a shadow root (page CSS cannot reach it), cards in the look of docs/wiki/layout.md and on
// top a small bar: the pill (how the page was read; press it for the caption and the stats strip) and the controls.
// Everything from the page goes in through textContent / setAttribute; never innerHTML. Only http(s) URLs reach href or src.
import { whenOf } from '../lib/extract/markdown.mjs';
import { videoStill } from '../lib/extract/video-still.mjs';
import { safeUrl } from '../lib/extract/fields.mjs';
import { WORD, LETTER } from './wordmark.mjs';

// direction is the one property `all` leaves alone: a page with dir=rtl would flip the layer (scrollbar side, button order, text side)
const CSS = `:host{all:initial;direction:ltr}
.layer:focus{outline:none}
.layer{position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;padding:0;border:0;direction:ltr;z-index:2147483647;overflow:auto;overscroll-behavior:contain;background:#f3f4f6;color:#1f2933;font:15px/1.5 system-ui,sans-serif}
.details{margin-top:6px;max-height:60vh;overflow:auto}button:focus-visible{outline:2px solid #6cb4ff;outline-offset:2px}
button{font:12px system-ui,sans-serif;padding:3px 10px;border-radius:5px;border:1px solid #52606d;background:#323f4b;color:#fff;cursor:pointer}button:disabled{opacity:.5;cursor:default}.follow{min-width:2.4em;font-weight:700}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.col{max-width:640px;margin:14px auto 60px;padding:0 12px}
.sitename{margin:0 0 10px;padding:0 14px;font:700 32px/1.25 system-ui,sans-serif;overflow-wrap:anywhere}
.col:has(.read) .sitename{max-width:684px;margin:0 auto 10px;padding:0 24px}
article{background:#fff;border-radius:8px;padding:10px 14px;margin-bottom:10px;box-shadow:0 1px 2px #0002;overflow-wrap:anywhere}
.head{font-size:13px;margin:0 0 6px;color:#52606d;font-weight:600}
article p{margin:6px 0}article h2,article h3{margin:12px 0 4px;line-height:1.3}article h2{font-size:22px;font-weight:700}article h3{font-size:17px}article blockquote{margin:6px 0;padding-left:10px;border-left:3px solid #cbd2d9;color:#3e4c59}article pre{margin:6px 0;padding:8px;background:#f3f4f6;border-radius:4px;overflow:auto;font-size:13px}article ul,article ol{margin:6px 0;padding-inline-start:1.5em}article li>p{margin:0}article p a,article li a{color:#0b6bcb}article .cap{font-size:13px;color:#52606d}article img{max-width:320px;height:auto;border-radius:4px;display:block;margin:4px 0}
article video{max-width:100%;max-height:70vh;border-radius:4px;display:block;margin:4px 0;background:#000}
.read{max-width:38em;margin:0 auto 10px;padding:20px 24px 26px;font:18px/1.7 Georgia,'Times New Roman',serif;color:#222}.col:has(.read){max-width:780px}
.read .site{font:600 13px system-ui,sans-serif;margin:0 0 6px}.read .site a{color:#52606d;text-decoration:none}.read h2{font:700 30px/1.25 system-ui,sans-serif;margin:0 0 8px}.read .by{font:14px system-ui,sans-serif;color:#52606d;margin:0}.read hr{border:0;border-top:1px solid #cbd2d9;margin:16px 0 18px}
.read p{margin:0 0 1em}.read h3{font:700 21px/1.3 system-ui,sans-serif;margin:1.4em 0 .4em}.read a{color:#0b6bcb}.read ul,.read ol{margin:0 0 1em;padding-inline-start:1.5em}.read li>p{margin:0}.read blockquote{margin:0 0 1em;padding-inline-start:1em;border-inline-start:3px solid #cbd2d9;color:#3e4c59}.read img{max-width:100%;max-height:70vh;object-fit:contain}.read .cap{font:14px/1.4 system-ui,sans-serif;margin:-.4em 0 1em}
@media(max-width:600px){.sitename{font-size:27px}.read{padding:16px 14px 20px}.col:has(.read) .sitename{padding:0 14px}.read h2{font-size:25px}}
.tw{overflow-x:auto;margin:0 0 1em}.tw table{border-collapse:collapse;font:15px/1.4 system-ui,sans-serif}.tw td,.tw th{border:1px solid #cbd2d9;padding:4px 8px;text-align:start;vertical-align:top}.tw th{background:#f3f4f6}
.links{margin-top:6px}.links a{color:#0b6bcb;margin-right:12px}
.empty{background:#fff;border-radius:8px;padding:16px 18px;box-shadow:0 1px 2px #0002}.empty h2{margin:0 0 6px;font-size:17px}
.more{display:block;margin:14px auto}[hidden]{display:none!important}
.vph{display:flex;align-items:center;gap:8px;max-width:320px;height:120px;justify-content:center;border-radius:4px;background:#1f2933;color:#fff;font-size:14px;text-decoration:none;margin:4px 0}.vph:hover{background:#323f4b}
/* the bar and its details panel, in the look of the add-on's own pages. The colours are those of ui.css, named the same: a shadow
   root in another site's page cannot link that sheet without opening the file to every site, so a test holds the two equal. No font
   is loaded (the site's rules may refuse one): the name is drawn (wordmark.mjs), the rest is Times. Cream on a dark site too. */
.strip{--paper:#e9e5d8;--ink:#191712;--soft:#48443a;--rule:#2d2a22;--hair:#948d7c;color-scheme:light;position:sticky;top:0;z-index:1;background:var(--paper);color:var(--ink);padding:6px 14px 5px;font:14px/1.4 "Times New Roman",Times,"Liberation Serif",serif;border-bottom:4px double var(--rule)}
.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.bar form{display:contents}.progress{margin-right:auto;font-style:italic;color:var(--soft)}
.word{display:block;flex:none;height:20px;fill:currentColor;margin-right:4px}.word.short{display:none}
.strip button{font:inherit;line-height:1.3;color:var(--ink);background:none;border:1px solid var(--rule);border-radius:0;padding:2px 10px}
.strip button:hover:not(:disabled),.strip .pill[aria-expanded="true"]{background:var(--ink);color:var(--paper)}
.strip button:disabled{opacity:1;color:#6a655a;border:1px dashed var(--hair)}
.strip button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.strip .follow{font-weight:700}
.strip .pill{font-weight:700;text-align:start;overflow-wrap:anywhere}
/* a warning is black on cream like the rest, so it is told by shape: a double rule and a mark */
.strip .pill.warn,.caption.warn{border:4px double var(--ink);font-weight:700}
.strip .pill.warn{padding-block:0}
.pill.warn::before,.caption.warn::before{content:"!" / "Warning: ";display:inline-block;min-width:1.2em;margin-right:6px;background:var(--ink);color:var(--paper);font-weight:700;text-align:center;font-style:normal}
.pill.warn[aria-expanded="true"]::before,.pill.warn:hover::before{background:var(--paper);color:var(--ink)}
.caption{padding:5px 10px;margin:2px 0 6px;border:1px solid var(--rule);font-size:15px}
.caption .tag{display:inline-block;margin-right:8px;padding:0 6px;background:var(--ink);color:var(--paper);font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;vertical-align:1px}
.caption button{margin-left:10px}
.strip .line{overflow-wrap:anywhere}.strip .k{color:var(--soft);font-style:italic}.strip .note{font-weight:700;border-left:3px solid var(--ink);padding-left:6px}
@media(max-width:600px){.strip{padding-inline:10px}.bar{gap:6px}.strip button{padding-inline:8px}.word.long{display:none}.word.short{display:block}}`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const link = (href, label) => { const u = safeUrl(href); if (!u) return null; const a = el('a', '', label); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
// the name in the masthead's blackletter, as a drawing: no font to load. kind: long (the whole name) or short (the "b", when narrow)
const wordmark = (kind, m) => {
  const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const s = svg('svg', { class: `word ${kind}`, viewBox: `0 0 ${m.w} ${m.h}`, role: 'img', 'aria-label': 'Barefeed' });
  s.appendChild(svg('path', { d: m.d }));
  return s;
};
const picture = (src) => { const u = safeUrl(src); if (!u) return null; const i = el('img'); i.src = u; i.loading = 'lazy'; i.alt = ''; i.referrerPolicy = 'no-referrer'; return i; };

// a playable file (the reader only keeps plain mp4/webm/ogg): the browser's own player, muted, never autoplay, nothing loads before play
const player = (src, poster) => {
  const u = safeUrl(src); if (!u) return null;
  const v = el('video'); v.controls = true; v.preload = 'none'; v.playsInline = true; v.muted = true; v.src = u;
  const p = safeUrl(poster); if (p) v.poster = p;
  return v;
};
// a video with no still: a plain box with the link, so the card never shows nothing where the video is
const placeholder = (href) => { const u = safeUrl(href); if (!u) return null; const a = el('a', 'vph', '▶ Video (no still available): open it'); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
// the still of the video a link points to, unless that is the video of the page itself (its comments link back to it: a still on
// every comment says nothing)
const ownVideo = (href) => { const own = videoStill(document.baseURI); return !!own && videoStill(href) === own; };
const stillOf = (href) => (ownVideo(href) ? null : videoStill(href));
const VIDEO_LINK = /\/watch\?(?:[^#]*&)?v=|\/shorts\/|\/videos?\/|^https?:\/\/youtu\.be\//i;

// the pictures and videos of a post, as nodes
const mediaOf = (p) => {
  const out = [];
  for (const v of p.videos || []) {
    const pl = v.src ? player(v.src, v.poster || stillOf(v.link)) : null;
    const i = pl ? null : picture(v.poster || stillOf(v.link)), l = p.article && pl ? null : link(v.link, '▶ video');   // an article's own player needs no link back to the article
    const ph = i || pl ? null : placeholder(v.link);
    if (pl) out.push(pl);
    if (i) out.push(i);
    if (ph) out.push(ph);
    if (l) { const d = el('div', 'links'); d.appendChild(l); out.push(d); }
  }
  const shown = [];
  for (const s of p.images || []) { const i = picture(s); if (i) { out.push(i); shown.push(i); } }
  if (!shown.length && !(p.videos || []).length && VIDEO_LINK.test(p.link || '') && !ownVideo(p.link)) {   // a video link and no picture: its published still, else the plain box
    const still = picture(stillOf(p.link)), ph = still ? null : placeholder(p.link);
    if (still) out.push(still);
    if (ph) out.push(ph);
  }
  return out;
};
// inline runs as nodes: text, em, strong, and http(s) links (anything else was already reduced to text by the reader)
const fill = (parent, runs) => {
  for (const r of runs || []) {
    if (typeof r === 'string') { parent.appendChild(document.createTextNode(r)); continue; }
    const n = r.k === 'a' ? link(r.href, '') : r.k === 'em' || r.k === 'strong' ? el(r.k) : null;
    if (n) { fill(n, r.c); parent.appendChild(n); } else fill(parent, r.c);   // a link with an unsafe address stays its text
  }
  return parent;
};
const BLOCK = { h1: 'h2', h: 'h3', p: 'p', pre: 'pre', cap: 'p' };
// one article block as a node (or none): leaf text, list, quote, table
const blockNode = (b, p, inner) => {
  const dir = (e) => { if (!inner) e.dir = 'auto'; return e; };   // inside a list or quote the container decides (dir=auto skips children that carry their own dir, so the container could not read the text)
  const own = (e) => { e.dir = 'auto'; return e; };   // each text reads in its own direction; the frame keeps the layer's
  const kids = (parent, bs) => { for (const k of bs) { const n = blockNode(k, p, true); if (n) parent.appendChild(n); } return parent; };
  if (b.img) return picture(b.img);
  if (b.items) { const l = own(el(b.list));   // the list's padding sits on it, so the list decides; its items inherit
    for (const it of b.items) l.appendChild(kids(el('li'), it)); return l; }
  if (b.quote) return own(kids(el('blockquote'), b.quote));
  if (b.table) {
    const t = el('table');
    for (const row of b.table) {
      const tr = el('tr');
      for (const c of row) { const td = dir(fill(el(c.th ? 'th' : 'td'), c.runs)); td.colSpan = c.cs; td.rowSpan = c.rs; tr.appendChild(td); }
      t.appendChild(tr);
    }
    const w = el('div', 'tw'); w.appendChild(t); return w;
  }
  return dir(fill(el(BLOCK[b.tag] || 'p', b.tag === 'cap' ? 'cap' : ''), b.runs || [b.text]));
};

export function card(p) {
  const a = el('article');
  const text = (tag, cls, line) => { const t = el(tag, cls, line); t.dir = 'auto'; return t; };   // each post's text reads in its own direction; the frame keeps the layer's
  const media = () => mediaOf(p.article ? { ...p, images: [] } : p);
  if (p.article) {   // an article, set like a reader view: site, title, byline line, a rule, then the video (if any) and the blocks in page order
    a.className = 'read';
    const site = link(p.link, (() => { try { return new URL(p.link).hostname.replace(/^www\./, ''); } catch { return p.source || ''; } })());
    if (site) { const d = el('div', 'site'); d.appendChild(site); a.appendChild(d); }
    const [title, ...rest] = p.blocks;
    a.appendChild(blockNode(title, p));
    if (p.meta) a.appendChild(text('p', 'cap', p.meta));
    const parts = [p.author, whenOf(p), p.minutes ? `${p.minutes} min read` : ''].filter(Boolean);   // each part in its own direction, so Arabic and Latin do not scramble
    if (parts.length) {
      const by = el('div', 'by');
      by.dir = /^[^\p{L}]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u.test(title.text) ? 'rtl' : 'ltr';   // dir=auto ignores <bdi> children, so the line takes the title's direction
      parts.forEach((s, i) => { if (i) by.appendChild(document.createTextNode(' · ')); const b = el('bdi'); b.textContent = s; by.appendChild(b); });
      a.appendChild(by);
    }
    a.appendChild(el('hr'));
    for (const n of media()) a.appendChild(n);
    for (const b of rest) { const n = blockNode(b, p); if (n) a.appendChild(n); }
  } else {
    const head = [p.author, whenOf(p)].filter(Boolean).join(' · ');
    if (head) a.appendChild(el('div', 'head', head));   // nothing to say: no line, so no empty gap
    if (p.blocks) for (const b of p.blocks) { const n = blockNode(b, p); if (n) a.appendChild(n); }   // the post's own structure
    else for (const line of (p.text || '').split('\n')) if (line) a.appendChild(text('p', '', line));
    for (const n of media()) a.appendChild(n);
  }
  const links = el('div', 'links');
  for (const x of p.actions || []) { const l = link(x.href, x.label); if (l) links.appendChild(l); }   // an article's own buttons (Apply, Subscribe)
  const o = link(p.link, p.link_kind === 'author' ? 'Author' : 'Original'), d = link(p.discussion, 'Discussion');
  if (o) links.appendChild(o);
  if (d) links.appendChild(d);
  if (links.childNodes.length) a.appendChild(links);
  return a;
}

// handlers: { close, loadMore, useFeed, usePage, openStats, follow }
export function createLayer(handlers) {
  const host = document.createElement('div');
  host.id = 'barefeed-layer';
  host.dataset.barefeed = '';   // with the id, what tells our layer from a page element that happens to use the id
  host.dir = 'ltr';
  const root = host.attachShadow({ mode: 'open' });
  const style = el('style'); style.textContent = CSS;
  const layer = el('dialog', 'layer'), strip = el('div', 'strip'), col = el('div', 'col');
  const bar = el('div', 'bar'), cap = el('div', 'caption'), lines = el('div');
  const btn = (label, fn) => { const b = el('button', '', label); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const feedBtn = btn("Use this site's feed", () => handlers.useFeed()), pageBtn = btn('Read the page again', () => handlers.usePage());
  const closeBtn = btn('Close (Esc)', () => handlers.close());
  // also a method=dialog submit: the browser closes the dialog itself, when a page stops the click before it gets here
  const closeForm = el('form'); closeForm.method = 'dialog'; closeBtn.type = 'submit'; closeForm.appendChild(closeBtn);
  feedBtn.hidden = pageBtn.hidden = true;
  const details = el('div', 'details'), progress = el('span', 'progress');
  const pill = btn('', () => { details.hidden = !details.hidden; pill.setAttribute('aria-expanded', String(!details.hidden)); });
  pill.className = 'pill'; details.id = 'bf-details'; details.hidden = true; progress.setAttribute('role', 'status');
  pill.setAttribute('aria-expanded', 'false'); pill.setAttribute('aria-controls', details.id);
  const followBtn = btn('+', () => handlers.follow()), followWhy = el('span', 'sr');
  followBtn.className = 'follow'; followBtn.hidden = true; followWhy.id = 'bf-follow-why';
  bar.append(wordmark('long', WORD), wordmark('short', LETTER), pill, progress, feedBtn, pageBtn, followBtn, followWhy, btn('Dashboard', () => handlers.openStats()), closeForm);
  details.append(cap, lines);
  strip.append(bar, details);
  const siteName = el('h1', 'sitename'), posts = el('div'), msg = el('div'), more = btn('Load 50 more', () => handlers.loadMore());
  more.className = 'more'; more.hidden = true;
  siteName.dir = 'auto'; siteName.hidden = true;
  col.append(siteName, msg, posts, more);
  layer.append(strip, col);
  layer.tabIndex = -1;   // can hold the keyboard itself: where the layer puts it of its own accord, no button is under Space or Enter
  layer.setAttribute('aria-label', 'barefeed');   // the keyboard starts on it: unnamed, a screen reader says only "dialog" when it opens
  root.append(style, layer);
  // A modal <dialog> the page opens (a login wall) sits above anything and makes the rest of the page, our layer too, unclickable.
  // The layer is itself a modal dialog, and shown again when something else has taken the top: the newest modal wins.
  const open = () => { if (layer.isConnected && !layer.open) { layer.showModal(); layer.focus({ preventScroll: true }); } };   // showModal alone takes the first button
  const buried = () => { const r = closeBtn.getBoundingClientRect(); return layer.open && r.width > 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== host; };
  const raise = () => { if (!buried()) return; const y = layer.scrollTop; layer.close(); open(); layer.scrollTop = y; };
  // text the user has selected in the layer: moving the keyboard would take it away from under them
  const selected = () => { const [r] = document.getSelection().getComposedRanges({ shadowRoots: [root] }); return !!r && !r.collapsed && root.contains(r.startContainer); };
  // However the dialog gets closed (Esc or the form, with the page stopping our listeners), the run ends with it. The event
  // comes a task later: after raise() the dialog is open again by then, and that is no closing.
  layer.addEventListener('close', () => { if (!layer.open) handlers.close(); });

  let moreLabel = 'Load more';
  const line = (parts, cls) => { const d = el('div', 'line' + (cls ? ' ' + cls : '')); for (const [k, v] of parts) { if (k) d.appendChild(el('span', 'k', k + ' ')); d.appendChild(document.createTextNode(v + '  ')); } return d; };
  const ms = (n) => (n == null ? '-' : n + ' ms');

  return {
    host, root, open, raise, selected,
    focus: () => layer.focus({ preventScroll: true }),   // the keyboard stays with the layer: Esc pressed in a page frame is not heard
    // info: { follow: {state: hidden | on | off | following, why}, pill: {text, warn}, progress, stats, timings, detectedNote, feedUrl, mode, canMore, notes: [] }
    setStrip(info) {
      pill.textContent = info.pill.text;
      pill.classList.toggle('warn', info.pill.warn);
      const f = info.follow || { state: 'hidden' }, following = f.state === 'following', off = f.state === 'off';
      followBtn.hidden = f.state === 'hidden';
      followBtn.disabled = off;
      followBtn.textContent = following ? 'Following' : '+';
      followBtn.title = following ? 'See the pages you follow on the Dashboard' : off ? f.why : 'Follow this page';
      if (following) followBtn.removeAttribute('aria-label'); else followBtn.setAttribute('aria-label', 'Follow this page');
      followWhy.textContent = off ? f.why : '';
      if (off) followBtn.setAttribute('aria-describedby', followWhy.id); else followBtn.removeAttribute('aria-describedby');
      if (progress.textContent !== info.progress) progress.textContent = info.progress;   // said by a screen reader when it changes
      lines.replaceChildren();
      cap.replaceChildren();
      const c = info.caption || { text: '', tone: 'info' };
      cap.className = 'caption ' + c.tone; cap.hidden = !c.text;
      if (c.tag) cap.append(el('span', 'tag', c.tag));
      cap.append(c.text);
      if (c.action) cap.appendChild(btn(c.action.label, c.action.fn));
      const s = info.stats;
      if (s) {
        lines.append(
          line([['route', `${s.route.id} ${s.route.name}`], ['why', s.route.reason]]),
          line([['found', String(s.found)], ['kept', String(s.kept)], ['author', String(s.has.author)], ['text', String(s.has.text)], ['picture', String(s.has.picture)], ['link', String(s.has.link)], ['time', String(s.has.time)]]),
          line([['dropped', Object.entries(s.dropped).map(([k, v]) => `${k} ${v}`).join(', ')]]));
      }
      if (info.detectedNote) lines.appendChild(line([['site', info.detectedNote]]));
      const t = info.timings || {};
      lines.appendChild(line([['injection', ms(t.inject)], ['finding the feed', ms(t.feed)], ['reading posts', ms(t.read)], ['drawing', ms(t.draw)], ...(t.fetch != null ? [['feed fetch', ms(t.fetch)]] : [])]));
      if (off) lines.appendChild(line([['following', `not possible here: ${f.why}`]]));
      for (const n of info.notes || []) lines.appendChild(line([], 'note')).append(n);
      feedBtn.hidden = !(info.feedUrl && info.mode !== 'feed');
      pageBtn.hidden = info.mode !== 'feed';
      more.hidden = !info.canMore;
      moreLabel = info.moreLabel || 'Load more';
      if (!more.disabled) more.textContent = moreLabel;
    },
    setSiteName(name) { siteName.textContent = name; siteName.hidden = !name; },
    setPosts(list) { posts.replaceChildren(...list.map(card)); },
    addPosts(list) { posts.append(...list.map(card)); },
    setMessage(title, body) {
      msg.replaceChildren();
      if (!title) return;
      const d = el('div', 'empty'); d.appendChild(el('h2', '', title));
      if (body) d.appendChild(el('p', '', body));
      msg.appendChild(d);
    },
    busy(on, label) { more.disabled = feedBtn.disabled = pageBtn.disabled = on; more.textContent = on && label ? label : moreLabel; },
  };
}
