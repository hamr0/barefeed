// The layer: a full-screen overlay in a shadow root (page CSS cannot reach it), cards in the look of docs/wiki/layout.md and a
// stats strip on top. Everything from the page goes in through textContent / setAttribute; never innerHTML. Only http(s) URLs
// reach href or src.
import { whenOf } from '../lib/extract/markdown.mjs';
import { videoStill } from '../lib/extract/video-still.mjs';

// direction is the one property `all` leaves alone: a page with dir=rtl would flip the layer (scrollbar side, button order, text side)
const CSS = `:host{all:initial;direction:ltr}
.layer{position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;padding:0;border:0;direction:ltr;z-index:2147483647;overflow:auto;overscroll-behavior:contain;background:#f3f4f6;color:#1f2933;font:15px/1.5 system-ui,sans-serif}
.strip{position:sticky;top:0;z-index:1;background:#1f2933;color:#e4e7eb;padding:8px 14px;font:12px/1.5 ui-monospace,monospace;box-shadow:0 1px 4px #0004}
.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px}.bar b{font:600 14px system-ui,sans-serif;margin-right:auto}
button{font:12px system-ui,sans-serif;padding:3px 10px;border-radius:5px;border:1px solid #52606d;background:#323f4b;color:#fff;cursor:pointer}button:disabled{opacity:.5;cursor:default}
.strip .line{overflow-wrap:anywhere}.strip .k{color:#9aa5b1}.strip .note{color:#ffd166}
.col{max-width:640px;margin:14px auto 60px;padding:0 12px}
article{background:#fff;border-radius:8px;padding:10px 14px;margin-bottom:10px;box-shadow:0 1px 2px #0002;overflow-wrap:anywhere}
.head{font-size:13px;margin:0 0 6px;color:#52606d;font-weight:600}
article p{margin:6px 0}article h2,article h3{margin:12px 0 4px;line-height:1.3}article h2{font-size:22px;font-weight:700}article h3{font-size:17px}article blockquote{margin:6px 0;padding-left:10px;border-left:3px solid #cbd2d9;color:#3e4c59}article pre{margin:6px 0;padding:8px;background:#f3f4f6;border-radius:4px;overflow:auto;font-size:13px}article .cap{font-size:13px;color:#52606d}article img{max-width:320px;height:auto;border-radius:4px;display:block;margin:4px 0}
article video{max-width:100%;max-height:70vh;border-radius:4px;display:block;margin:4px 0;background:#000}
.links{margin-top:6px}.links a{color:#0b6bcb;margin-right:12px}
.empty{background:#fff;border-radius:8px;padding:16px 18px;box-shadow:0 1px 2px #0002}.empty h2{margin:0 0 6px;font-size:17px}
.more{display:block;margin:14px auto}
.caption{padding:6px 10px;margin:2px 0 6px;border-radius:5px;background:#323f4b;font:600 13px system-ui,sans-serif;color:#fff}.caption .tag{display:inline-block;margin-right:8px;padding:1px 7px;border-radius:9px;background:#fff;color:#1f2933;font:700 11px system-ui,sans-serif;letter-spacing:.02em;vertical-align:1px}.caption.warn{background:#7a4b00;color:#fff3d6}.caption button{margin-left:10px}
.cover{margin:4px 0;padding:14px;border-radius:4px;background:#e4e7eb}.cover .show{font-size:13px;padding:6px 14px}
.vph{display:flex;align-items:center;gap:8px;max-width:320px;height:120px;justify-content:center;border-radius:4px;background:#1f2933;color:#fff;font-size:14px;text-decoration:none;margin:4px 0}.vph:hover{background:#323f4b}`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const safeUrl = (v) => { try { const u = new URL(String(v)); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; } };
const link = (href, label) => { const u = safeUrl(href); if (!u) return null; const a = el('a', '', label); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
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

// the pictures and videos of a post, as nodes (built only when asked for: a covered post loads nothing before it is shown)
const mediaOf = (p) => {
  const out = [];
  for (const v of p.videos || []) {
    const pl = v.src ? player(v.src, v.poster || stillOf(v.link)) : null;
    const i = pl ? null : picture(v.poster || stillOf(v.link)), l = link(v.link, '▶ video');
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
// The site marked this post's media sensitive or spoiler: it stays behind a cover until pressed. When nothing was found under the
// cover (the site renders it only on request), pressing gives the link to the post.
const covered = (p) => {
  const box = el('div', 'cover'), b = el('button', 'show', 'Sensitive content: show');
  b.type = 'button';
  b.addEventListener('click', () => { box.className = ''; const m = mediaOf(p), l = m.length ? null : link(p.link, 'Open the post to see it'); box.replaceChildren(...(m.length ? m : [l || el('span', '', 'The site shows this only on its own page.')])); });
  box.appendChild(b);
  return box;
};

export function card(p) {
  const a = el('article');
  a.appendChild(el('div', 'head', [p.author || (p.blocks ? '' : 'Unknown'), whenOf(p)].filter(Boolean).join(' · ')));   // an article shows a byline only when it has one
  const text = (tag, cls, line) => { const t = el(tag, cls, line); t.dir = 'auto'; return t; };   // each post's text reads in its own direction; the frame keeps the layer's
  const media = () => (p.sensitive ? [covered(p)] : mediaOf(p.blocks ? { ...p, images: [] } : p));
  if (p.blocks) {   // an article: its headings, paragraphs and pictures in page order, the video (if any) under the title; pictures of a covered one only under the cover
    const TAGS = { h1: ['h2'], h: ['h3'], li: ['p', '', '\u2022 '], quote: ['blockquote'], pre: ['pre'], cap: ['p', 'cap'] };
    p.blocks.forEach((b, i) => {
      if (b.img) { const pic = p.sensitive ? null : picture(b.img); if (pic) a.appendChild(pic); return; }
      const [tag, cls, pre] = TAGS[b.tag] || ['p'];
      a.appendChild(text(tag, cls, (pre || '') + b.text));
      if (i === 0) for (const n of media()) a.appendChild(n);
    });
  } else {
    for (const line of (p.text || '').split('\n')) if (line) a.appendChild(text('p', '', line));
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

// handlers: { close, loadMore, useFeed, usePage }
export function createLayer(handlers) {
  const host = document.createElement('div');
  host.id = 'barefeed-layer';
  host.dir = 'ltr';
  const root = host.attachShadow({ mode: 'open' });
  const style = el('style'); style.textContent = CSS;
  const layer = el('dialog', 'layer'), strip = el('div', 'strip'), col = el('div', 'col');
  const bar = el('div', 'bar'), cap = el('div', 'caption'), lines = el('div');
  const btn = (label, fn) => { const b = el('button', '', label); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const feedBtn = btn("Use this site's feed", () => handlers.useFeed()), pageBtn = btn('Read the page again', () => handlers.usePage());
  const closeBtn = btn('Close (Esc)', () => handlers.close());
  feedBtn.hidden = pageBtn.hidden = true;
  bar.append(el('b', '', 'barefeed preview'), feedBtn, pageBtn, closeBtn);
  strip.append(bar, cap, lines);
  const posts = el('div'), msg = el('div'), more = btn('Load 50 more', () => handlers.loadMore());
  more.className = 'more'; more.hidden = true;
  col.append(msg, posts, more);
  layer.append(strip, col);
  root.append(style, layer);
  // A modal <dialog> the page opens (a login wall) sits above anything and makes the rest of the page, our layer too, unclickable.
  // The layer is itself a modal dialog, and shown again when something else has taken the top: the newest modal wins.
  const open = () => { if (layer.isConnected && !layer.open) layer.showModal(); };
  const buried = () => { const r = closeBtn.getBoundingClientRect(); return layer.open && r.width > 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== host; };
  const raise = () => { if (!buried()) return; const y = layer.scrollTop; layer.close(); layer.showModal(); layer.scrollTop = y; };
  layer.addEventListener('cancel', (e) => e.preventDefault());   // Esc is handled by the run (close), never by the dialog alone

  let moreLabel = 'Load more';
  const line = (parts, cls) => { const d = el('div', 'line' + (cls ? ' ' + cls : '')); for (const [k, v] of parts) { if (k) d.appendChild(el('span', 'k', k + ' ')); d.appendChild(document.createTextNode(v + '  ')); } return d; };
  const ms = (n) => (n == null ? '-' : n + ' ms');

  return {
    host, root, open, raise,
    // info: { stats, timings, detectedNote, feedUrl, mode, canMore, notes: [] }
    setStrip(info) {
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
      for (const n of info.notes || []) lines.appendChild(line([], 'note')).append(n);
      feedBtn.hidden = !(info.feedUrl && info.mode !== 'feed');
      pageBtn.hidden = info.mode !== 'feed';
      more.hidden = !info.canMore;
      moreLabel = info.moreLabel || 'Load more';
      if (!more.disabled) more.textContent = moreLabel;
    },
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
