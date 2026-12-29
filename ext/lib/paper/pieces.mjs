// How one placed piece of the paper looks. The layout measures with it and the paper page draws with it, so the two cannot
// disagree. Story text is untrusted: only ever set as text; an address is used only when it is http or https.
import { webUrl } from './story.mjs';

export const wordsOf = (block) => (block.t === 'link' ? [block.text] : block.text.split(' '));   // a link line is never split
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// a link to the original (opens a tab), or with `read` to barefeed's article view (the paper page handles the click)
export function linkTo(url, content, { read = false } = {}) {
  const a = el('a');
  a.append(content);
  const web = webUrl(url);
  if (web) { a.href = web; a.target = '_blank'; a.rel = 'noopener noreferrer'; if (read) a.dataset.read = web; }
  return a;
}
// the source pill opens the original, so every story has a way to it by keyboard too
function pill(story) {
  const p = linkTo(story.url, story.source);
  p.className = 'pill';
  p.dataset.src = story.source.toLowerCase();
  return p;
}
const TAGS = { h: 'h4', q: 'blockquote' };

// frags = [[block number, first word, end word]]
export function blockNodes(story, frags) {
  return frags.map(([b, from, to]) => {
    const block = story.blocks[b], text = wordsOf(block).slice(from, to).join(' ');
    let e;
    if (block.t === 'code') e = el('pre', 'code', block.text);
    else if (block.t === 'note') { e = el('p', 'note'); e.append(linkTo(story.url, text)); }
    else if (block.t === 'link') { e = el('p', 'link'); e.append(linkTo(block.url, text, { read: true })); }
    else {
      const cls = TAGS[block.t] ? '' : block.t === 'li' ? 'li' : b === 0 && from === 0 && story.kind === 'article' ? 'opening' : from ? 'more' : '';
      e = el(TAGS[block.t] || 'p', cls, text);
    }
    Object.assign(e.dataset, { b, from, to });
    e.dir = 'auto';
    return e;
  });
}
const allFrags = (story) => story.blocks.map((b, i) => [i, 0, wordsOf(b).length]);

// pictures: false = a box of the same size in the picture's place (the layout measures without loading anything)
function figure(story, height, pictures) {
  const f = el('figure'), img = el(pictures ? 'img' : 'div', 'pic');
  img.style.height = height + 'px';
  if (pictures) {
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    const src = webUrl(story.pic.src);
    if (src) img.src = src;
  }
  f.append(img);
  return f;
}
function headlineEl(tag, story, text) {
  const h = el(tag);
  h.dir = 'auto';
  if (!story.title) { h.textContent = text; return h; }
  h.dataset.part = 'title';
  h.append(linkTo(story.open || story.url, text, { read: !!story.open }));
  return h;
}
const byline = (cls, story, text) => { const p = el('p', cls); p.append(pill(story), ' ', el('i', '', text)); return p; };

// piece: {kind, x, y, w, ...}. Without x/y it is only being measured.
export function pieceEl(story, piece, { pictures = true } = {}) {
  const e = el('div', 'pc ' + piece.kind);
  if (piece.w != null) e.style.width = piece.w + 'px';
  if (piece.x != null) { e.style.left = piece.x + 'px'; e.style.top = piece.y + 'px'; }
  if (!story) return e;
  e.dataset.id = story.id;
  if (piece.kind === 'post') {
    if (!story.title && !story.pic && story.blocks.length === 1 && wordsOf(story.blocks[0]).length <= 18) e.classList.add('classified');
    e.append(byline('who', story, story.by));
    if (story.title) e.append(headlineEl('h3', story, story.title));
    if (story.pic) e.append(figure(story, piece.picH, pictures));
    e.append(...blockNodes(story, allFrags(story)));
  } else if (piece.kind === 'head') {
    e.classList.add(...piece.style.split(' '), 'n' + piece.span);
    const name = story.title || story.by || story.source;
    if (piece.from) { const h = el('h2', 'again', name); h.dir = 'auto'; e.append(h, byline('byline', story, `Continued from page ${piece.from}`)); }
    else e.append(headlineEl('h2', story, name), byline('byline', story, story.by));
  } else if (piece.kind === 'apic') {
    e.append(figure(story, piece.picH, pictures));
  } else if (piece.kind === 'text') {
    if (piece.cut) e.classList.add('cut');
    e.append(...blockNodes(story, piece.frags));
    if (piece.jump) e.append(el('p', 'jump', `Continued on page ${piece.jump}`));
  }
  return e;
}
