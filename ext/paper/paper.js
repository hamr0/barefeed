// The paper page: draws a stored newspaper and turns its pages. Nothing here decides where a story goes, and nothing is
// written: the papers are read from the store (lib/paper/store.mjs). The address says which: #12 is Vol. 12, none the latest.
// An article, or the link a post carries, opens in barefeed's article view (bg.js does it); a post opens its original.
import { createPapers } from '../lib/paper/store.mjs';
import { el, pieceEl, linkTo } from '../lib/paper/pieces.mjs';
import { webUrl } from '../lib/paper/story.mjs';
import { ALL_SITES } from '../lib/paper/run.mjs';

const NARROW = 860;
const papers = createPapers(browser.storage.local);
const $ = (s) => document.querySelector(s);
const state = { paper: null, page: 0, narrow: false, settle: null };

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function longDate(iso) {
  const d = new Date(iso), day = d.getDate();
  const th = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
  return `${d.toLocaleDateString('en-US', { weekday: 'long' })} ${d.toLocaleDateString('en-US', { month: 'long' })} ${day}${th}, ${d.getFullYear()}`;
}
const lines = (cls, a, b) => { const p = el('p', cls); p.append(a, el('br'), b); return p; };

function header(paper, n) {
  if (n) { const h = el('header', 'running'); h.append(el('span', '', longDate(paper.date)), el('span', 'logo', 'Barefeed'), el('span', '', `Page ${n + 1}`)); return h; }
  const h = el('header', 'mast'), line = el('div', 'dateline'), issues = el('button', 'issues', 'View last 7 newspapers');
  issues.type = 'button';
  issues.addEventListener('click', showIssues);
  line.append(el('span', '', `Vol. ${paper.vol}`), el('span', '', longDate(paper.date)), el('span', '', plural(paper.pages.length, 'page')), el('span', '', plural(paper.posts, 'post')), el('span', '', plural(paper.articles, 'article')), issues);
  h.append(lines('ear', 'Gathered from the pages', 'you follow, and no others'), el('h1', 'logo', 'Barefeed'), lines('ear', 'Printed once, for you.', 'Nothing added after.'), line);
  return h;
}
// the last page says what is missing: a paper that came out short, and the followed pages that could not be read
function footer(paper, n) {
  const f = el('footer', 'foot');
  if (n === paper.pages.length - 1) {
    if (paper.asked) {
      const why = !paper.held ? 'barefeed could not get more from the pages you follow'
        : paper.held === 1 ? '1 story would not fill a page and was not printed' : `${paper.held} stories would not fill a page and were not printed`;
      f.append(el('p', 'short', `${why}, so this paper has ${paper.pages.length} of its ${plural(paper.asked, 'page')}.`));
    }
    if (paper.note?.length) {
      const note = el('div', 'endnote');
      note.append(el('b', '', 'Not in this paper'));
      for (const x of paper.note) note.append(el('p', '', `${x.name}: ${x.reason}`));
      f.append(note);
    }
  }
  f.append(el('p', '', `Page ${n + 1} of ${paper.pages.length}`));
  return f;
}

// a rule in every gutter, from head to foot, broken only where something is set across it
function columnRules(sheet, paper, n) {
  const { margin, gutter, cols, h, mast, running, foot } = paper.sheet, pieces = paper.pages[n].pieces;
  const colW = (paper.sheet.w - 2 * margin - (cols - 1) * gutter) / cols;
  const end = Math.max(...pieces.map((p) => p.y + p.h)) + 4;
  for (let g = 1; g < cols; g++) {
    const x = margin + g * (colW + gutter) - gutter / 2;
    const across = pieces.filter((p) => p.col < g && p.col + (p.span || 1) > g).sort((a, b) => a.y - b.y);
    let at = n ? running : mast;
    for (const p of [...across, { y: Math.min(h - foot, end), h: 0 }]) {
      if (p.y - at > 12) { const r = el('div', 'colrule'); Object.assign(r.style, { left: x + 'px', top: at + 'px', height: p.y - at - 4 + 'px' }); sheet.append(r); }
      at = Math.max(at, p.y + p.h + 4);
    }
  }
}

function sheetEl(paper, n) {
  const sheet = el('div', 'sheet sheetlike');
  sheet.append(header(paper, n), footer(paper, n));
  for (const piece of paper.pages[n].pieces) {
    sheet.append(pieceEl(piece.id ? paper.stories[piece.id] : null, piece));
  }
  columnRules(sheet, paper, n);
  return sheet;
}

// narrow screens: the same page, the same stories, in one or two flowing columns
function flowEl(paper, n) {
  const flow = el('div', 'flow sheetlike'), cols = el('div', 'cols'), groups = new Map();
  for (const piece of paper.pages[n].pieces) {
    if (!piece.id) continue;
    if (!groups.has(piece.id)) groups.set(piece.id, []);
    groups.get(piece.id).push(piece);
  }
  for (const [id, pieces] of groups) {
    const story = paper.stories[id], section = el('section', pieces[0].kind === 'post' ? 'one' : 'long'), frags = [];
    for (const piece of pieces) for (const f of piece.kind === 'text' ? piece.frags : []) {
      const last = frags.at(-1);
      if (last && last[0] === f[0] && last[2] === f[1]) last[2] = f[2]; else frags.push([...f]);
    }
    const free = { x: null, w: null };
    for (const piece of pieces.filter((p) => p.kind !== 'text')) section.append(pieceEl(story, { ...piece, ...free }));
    if (frags.length) section.append(pieceEl(story, { kind: 'text', frags, jump: pieces.find((p) => p.jump)?.jump }));
    cols.append(section);
  }
  flow.append(header(paper, n), cols, footer(paper, n));
  return flow;
}

// the sheet fills the width, but a page is never much taller than two screens; the last page is as tall as what is on it
function fit() {
  const stage = $('#stage'), sheet = stage.firstElementChild;
  if (state.narrow) { stage.style.width = stage.style.height = ''; return; }
  const { w, h, mast, running } = state.paper.sheet;
  let own = h;
  if (state.page === state.paper.pages.length - 1) {
    const bottom = Math.max(state.page ? running : mast, ...state.paper.pages[state.page].pieces.map((p) => p.y + p.h));
    own = Math.ceil(bottom + sheet.querySelector('.foot').offsetHeight + 16);
    sheet.style.height = own + 'px';
  }
  const scale = Math.min((document.documentElement.clientWidth - 16) / w, Math.max((2 * innerHeight - 140) / h, (NARROW - 16) / w));
  stage.style.setProperty('--s', scale);
  stage.style.width = w * scale + 'px';
  stage.style.height = own * scale + 'px';
}

function draw() {
  state.settle?.();
  const { paper, page } = state;
  state.narrow = document.documentElement.clientWidth < NARROW;
  $('#stage').replaceChildren((state.narrow ? flowEl : sheetEl)(paper, page));
  fit();
  $('#where').textContent = `Page ${page + 1} of ${paper.pages.length}`;
  $('#prev').disabled = page === 0;
  $('#next').disabled = page === paper.pages.length - 1;
}

function turn(step) {
  const to = state.page + step;
  if (!state.paper || to < 0 || to >= state.paper.pages.length) return;
  const stage = $('#stage');
  state.settle?.();   // a turn still in the air lands first
  const old = stage.firstElementChild;
  state.page = to;
  window.scrollTo(0, 0);
  draw();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // forward, the old leaf lifts off the new page; back, the earlier leaf comes down on top of it
  const under = stage.firstElementChild, leaf = step > 0 ? old : under;
  if (step > 0) stage.appendChild(old); else stage.insertBefore(old, under);
  leaf.classList.add('leaf');
  const base = state.narrow ? '' : 'scale(var(--s)) ';
  const frames = [{ transform: base + 'rotateY(0deg)', filter: 'brightness(1)' }, { transform: base + 'rotateY(-96deg)', filter: 'brightness(.55)' }];
  const anim = leaf.animate(step > 0 ? frames : frames.reverse(), { duration: 620, easing: 'cubic-bezier(.45,.05,.4,1)', fill: 'forwards' });
  state.settle = () => { old.remove(); leaf.classList.remove('leaf'); anim.cancel(); state.settle = null; };
  anim.onfinish = () => state.settle?.();
}

let toastTimer;
function say(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
}

// the address in barefeed's article view. The permission is asked right in the click; Firefox answers at once when it has it.
async function readInBarefeed(url) {
  let allowed = false;
  try { allowed = await browser.permissions.request({ origins: ALL_SITES }); } catch { /* treated as refused */ }
  if (allowed) { await browser.runtime.sendMessage({ type: 'bf-read-link', url }); return; }
  say('The browser did not give the permission, so this page opens without barefeed’s article view.');
  await browser.tabs.create({ url });
}

function onClick(e) {
  if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;   // the browser's own ways of opening a link stay
  const link = e.target.closest('a[href]');
  if (link) {
    if (!link.dataset.read) return;
    e.preventDefault();
    readInBarefeed(link.dataset.read);
    return;
  }
  const story = state.paper?.stories[e.target.closest('.pc')?.dataset.id];
  if (!story || String(getSelection())) return;   // text being selected is not a click
  if (story.kind === 'article' && webUrl(story.open)) readInBarefeed(story.open);
  else if (webUrl(story.url)) linkTo(story.url, '').click();
}

// a picture that no longer loads leaves an ornament of its size, never a hole or a broken picture
function ornament(e) {
  const img = e.target;
  if (img.tagName !== 'IMG') return;
  const box = el('div', 'pic ornament', '❦');
  box.style.height = img.style.height;
  box.setAttribute('aria-hidden', 'true');
  img.replaceWith(box);
}

async function showIssues() {
  const list = await papers.list().catch(() => []);
  $('#issues ul').replaceChildren(...list.map((p) => {
    const li = el('li'), b = el('button', '', `Vol. ${p.vol}  |  ${longDate(p.date)}  |  ${plural(p.pages, 'page')}`);
    b.type = 'button';
    if (p.vol === state.paper?.vol) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => { closeIssues(); history.replaceState(null, '', `#${p.vol}`); open(p.vol); });
    li.append(b);
    return li;
  }));
  $('#issues').hidden = false;
  $('#issues ul button')?.focus();
}
const closeIssues = () => { $('#issues').hidden = true; };

// the paper of that Vol., else the latest; with none at all, the Dashboard and its Generate
async function open(vol) {
  const paper = (vol && await papers.get(vol)) || await papers.list().then((l) => (l.length ? papers.get(l[0].vol) : null));
  if (!paper) { location.replace('../dashboard/dashboard.html'); return; }
  state.settle?.();
  state.paper = paper;
  state.page = 0;
  document.title = `barefeed: Vol. ${paper.vol}`;
  await document.fonts.load('80px Masthead').catch(() => {});   // the nameplate's font: the paper is shown without it too
  draw();
  window.scrollTo(0, 0);
}

$('#prev').addEventListener('click', () => turn(-1));
$('#next').addEventListener('click', () => turn(1));
$('#ink').addEventListener('click', () => { const bw = document.body.classList.toggle('bw'); $('#ink').setAttribute('aria-pressed', String(bw)); $('#ink').textContent = bw ? 'Colour' : 'Black and white'; });
$('#closeissues').addEventListener('click', closeIssues);
$('#stage').addEventListener('click', onClick);
$('#stage').addEventListener('error', ornament, true);
document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'Escape') closeIssues();
  if (e.key === 'ArrowRight') turn(1);
  if (e.key === 'ArrowLeft') turn(-1);
});
addEventListener('resize', () => {
  if (!state.paper) return;
  if ((document.documentElement.clientWidth < NARROW) !== state.narrow) draw(); else fit();
});
open(Number(location.hash.slice(1)) || 0).catch((e) => { console.warn('barefeed: the paper did not open', e); say('The paper could not be opened.'); });
