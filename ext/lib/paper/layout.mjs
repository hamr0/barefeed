// The layout: stories go in, pages of placed pieces come out, one page at a time, as plain data. All sizes are CSS pixels on
// one reference sheet; the paper page scales the sheet and never lays out again. Heights are measured from the real pieces
// (pieces.mjs, paper/paper.css), so this runs where there is a document: the background's own measures as a page shows.
//   await createLayout({ maxPages, css }) ->
//     { add(story), fits(story), room(), page({ final }), finish(), result(), pages, filled, close() }
// One page template by rule: at most one block of articles, in n columns, with posts above it and beside it. An article that
// does not end there runs on in the next page's block.
import { wordsOf, pieceEl, blockNodes, el } from './pieces.mjs';

export const SHEET = { w: 1280, h: 1400, margin: 30, cols: 6, gutter: 19, mast: 214, running: 56, foot: 40 };
export const COLW = (SHEET.w - 2 * SHEET.margin - (SHEET.cols - 1) * SHEET.gutter) / SHEET.cols;
const colX = (c) => SHEET.margin + c * (COLW + SHEET.gutter);
const spanW = (n) => n * COLW + (n - 1) * SHEET.gutter;
export const ART_SHARE = 0.55;            // the most of a page the articles take, while there are posts for the rest
const COL_HIGH = SHEET.h - SHEET.foot - SHEET.running;
export const PAGE_AREA = SHEET.cols * COL_HIGH;   // column pixels of one page
const BLOCK_AREA = ART_SHARE * PAGE_AREA;
const POST_HIGH = SHEET.h - SHEET.foot - SHEET.mast;   // the first page's whole column; a later page's is COL_HIGH
const SHEET_AREA = SHEET.w * SHEET.h;
const PICTURE_HIGH = 220;                 // the tallest picture of a one-column post
const HOLE = 24;                          // blank up to this between two things in a column is ordinary spacing
// A page is good when its trial falls no further short than this share of the sheet (blank, and posts it lacked). Else
// more stories are asked for, until PATIENCE of them in a row have not made the best trial better by BETTER.
const GOOD = 0.02, BETTER = 0.005, PATIENCE = 12;
const THIN = 0.10;   // the most a paper's last pages may be blank, once nothing more is coming
const LAYOUTS = [
  { a: 1, n: 4, pic: 'mid' }, { a: 1, n: 3, pic: 'mid' }, { a: 2, n: 4, pic: 'left' },
  { a: 2, n: 3, pic: 'right' }, { a: 0, n: 4, pic: 'right' }, { a: 0, n: 3, pic: 'mid' },
];
const LEAST_BOX = 320;    // column height under which no further article starts in a block
const ABOVE = 150;        // least room for posts above an article block
const LOOKAHEAD = 5;      // articles looked at for one that ends on its page

export async function createLayout({ maxPages, css }) {
  document.documentElement.lang = 'en';   // hyphenation, as on the paper page
  let sheet = document.querySelector('link[data-paper]');
  if (!sheet && css) {
    sheet = el('link');
    sheet.rel = 'stylesheet'; sheet.href = css; sheet.dataset.paper = '';
    await new Promise((ok, no) => { sheet.onload = ok; sheet.onerror = () => no(new Error('The paper could not be set.')); document.head.append(sheet); });
  }
  await document.fonts.load('80px Masthead').catch(() => {});   // only the nameplate uses it; nothing measured here does
  await document.fonts.ready;

  const box = el('div', 'sheetlike');
  box.id = 'measure';
  document.body.append(box);
  const probe = box.appendChild(pieceEl(null, { kind: 'text', w: COLW }));
  const known = new Map();

  function height(story, piece) {
    const key = [story.id, piece.kind, piece.w, piece.style, piece.span, piece.from, piece.picH, story.blocks?.length].join();
    if (!known.has(key)) {
      const e = box.appendChild(pieceEl(story, piece, { pictures: false }));
      known.set(key, Math.ceil(e.getBoundingClientRect().height));
      e.remove();
    }
    return known.get(key);
  }
  // one paragraph, or a run of its words, set in a column. Blocks have no margins, so heights simply add up.
  function blockHeight(story, b, from, to) {
    const key = [story.id, b, from, to].join();
    if (!known.has(key)) {
      probe.classList.toggle('cut', to < wordsOf(story.blocks[b]).length);
      probe.replaceChildren(...blockNodes(story, [[b, from, to]]));
      known.set(key, probe.getBoundingClientRect().height);
    }
    return known.get(key);
  }

  // words from `cur` into one column slot of `room`; null when nothing sensible fits
  function fill(story, cur, room) {
    const frags = [];
    let b = cur.b, w = cur.w, h = 0, cut = false;
    while (b < story.blocks.length && !cut) {
      const len = wordsOf(story.blocks[b]).length, whole = blockHeight(story, b, w, len);
      if (h + whole <= room) { frags.push([b, w, len]); h += whole; b++; w = 0; continue; }
      if (['p', 'q', 'li'].includes(story.blocks[b].t)) {
        let lo = w, hi = len - 1;   // the largest end word that still fits
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (h + blockHeight(story, b, w, mid) > room) hi = mid - 1; else lo = mid;
        }
        const part = lo > w ? blockHeight(story, b, w, lo) : 0;
        if (part > 30 && h + part <= room) { frags.push([b, w, lo]); h += part; w = lo; cut = true; }   // no lone line at a foot
      }
      break;
    }
    // a heading never ends a column
    while (frags.length && !cut && b < story.blocks.length && story.blocks[frags.at(-1)[0]].t === 'h') {
      const [hb, hw, len] = frags.pop();
      h -= blockHeight(story, hb, hw, len);
      b = hb; w = hw;
    }
    return frags.length ? { frags, next: { b, w }, cut, h: Math.ceil(h), done: b >= story.blocks.length } : null;
  }

  // through several column slots in turn; jumpTo = the page number a "Continued" line names
  function pour(story, cur, slots, jumpTo = 0) {
    const pieces = [];
    let done = cur.b >= story.blocks.length;
    for (let i = 0; i < slots.length && !done; i++) {
      const s = slots[i], last = i === slots.length - 1;
      let r = fill(story, cur, s.y1 - s.y0), jump = 0;
      if (r && last && !r.done && jumpTo) {   // room for the "Continued" line
        r = fill(story, cur, s.y1 - s.y0 - 20);
        if (r && !r.done) jump = jumpTo;
      }
      if (!r) continue;
      pieces.push({ kind: 'text', id: story.id, col: s.col, x: colX(s.col), y: s.y0, w: COLW, h: r.h + (jump ? 20 : 0), frags: r.frags, cut: r.cut, jump });
      cur = r.next;
      done = r.done;
    }
    return { pieces, cur, done };
  }

  // headline over n columns, perhaps a picture, the text balanced under it; null when it cannot go here
  function articleBox(entry, layout, top, bottom, page, mustFinish, second) {
    const story = stories.get(entry.id), { a, n } = layout, fresh = !entry.from;
    const look = fresh ? ['caps', 'roman', 'italic'][entry.order % 3] : 'cont';
    const head = { kind: 'head', id: story.id, col: a, span: n, x: colX(a), y: top, w: spanW(n), from: entry.from,
      style: second ? look + ' second' : look };   // only the first headline of a page is the big one
    head.h = height(story, head);
    const starts = Array.from({ length: n }, () => top + head.h + 6);
    const pieces = [head];
    if (fresh && story.pic) {
      const span = Math.min(n, 2), at = layout.pic === 'left' ? 0 : layout.pic === 'right' ? n - span : Math.floor((n - span) / 2);
      const pic = { kind: 'apic', id: story.id, col: a + at, span, x: colX(a + at), y: starts[0], w: spanW(span) };
      pic.picH = Math.round(Math.max(90, Math.min(spanW(span) * story.pic.ratio, 330)));
      pic.h = height(story, pic);
      pieces.push(pic);
      for (let i = at; i < at + span; i++) starts[i] += pic.h + 4;
    }
    const slots = (end) => starts.map((y0, i) => ({ col: a + i, y0, y1: end }));
    if (bottom - Math.max(...starts) < 90) return null;
    let r = pour(story, entry.cur, slots(bottom));
    if (r.done) {   // it ends on this page: the shallowest box that holds it
      let lo = Math.max(...starts) + 40, hi = bottom;
      while (hi - lo > 6) {
        const mid = Math.floor((lo + hi) / 2);
        if (pour(story, entry.cur, slots(mid)).done) hi = mid; else lo = mid;
      }
      r = pour(story, entry.cur, slots(hi));
    } else {
      if (mustFinish) return null;
      r = pour(story, entry.cur, slots(bottom), page + 2);
    }
    if (!r.pieces.length) return null;
    pieces.push(...r.pieces);
    return { pieces, done: r.done, cur: r.cur, bottom: Math.max(...pieces.map((p) => p.y + p.h)) };
  }

  const rule = (a, n, y) => ({ kind: 'rule', col: a, span: n, x: colX(a), y, w: spanW(n), h: 5 });

  // The article block of a page: what runs over from the page before, then articles that end here, and at most one that runs on.
  // Takes them out of `arts`.
  function articleBlock(arts, layout, top, bottom, page, isLast) {
    const pieces = [];
    let y = top, running = null;
    const lay = (entry, mustFinish) => articleBox(entry, layout, y, bottom, page, mustFinish, pieces.length > 0);
    const place = (i, box) => {
      if (pieces.length) pieces.push(rule(layout.a, layout.n, y - 14));
      pieces.push(...box.pieces);
      const [entry] = arts.splice(i, 1);
      if (!box.done) running = { ...entry, cur: box.cur, from: page + 1, since: entry.since ?? page };
      y = box.bottom + 24;
    };
    const over = arts.findIndex((e) => e.from);
    if (over >= 0) { const box = lay(arts[over], isLast); if (box) place(over, box); }
    while (!running && bottom - y >= (pieces.length ? LEAST_BOX : 0)) {
      const fresh = arts.map((e, i) => i).filter((i) => !arts[i].from).slice(0, LOOKAHEAD);
      let at = -1, box = null;
      for (const i of fresh) { box = lay(arts[i], true); if (box) { at = i; break; } }   // one that ends here
      if (!box && !isLast && fresh.length) { at = fresh[0]; box = lay(arts[at], false); }   // none does: the next starts and runs on
      if (!box) break;
      place(at, box);
    }
    if (running) arts.unshift(running);
    return { pieces, end: y - 24 };
  }

  // short posts into the free column slots; takes them out of `shorts`
  function fillPosts(shorts, slots) {
    const out = [];
    for (const s of slots) {
      const placed = [];
      let y = s.y0;
      while (shorts.length) {
        const room = s.y1 - y;
        let pick = -1;
        if (room > 520) pick = shorts.findIndex((id) => sizes.get(id).h <= room);   // plenty of room: in turn
        else {                                                                      // near the foot: the tallest that fits
          let best = 0;
          shorts.forEach((id, i) => { const h = sizes.get(id).h; if (h <= room && h > best) { best = h; pick = i; } });
        }
        if (pick < 0) break;
        const [id] = shorts.splice(pick, 1), { h, picH } = sizes.get(id);
        placed.push({ kind: 'post', id, col: s.col, x: colX(s.col), y, w: COLW, h, picH });
        y += h;
      }
      // what is left over: slightly taller pictures, then a little air between posts
      let spare = s.y1 - y;
      for (const p of placed) {
        if (!p.picH || spare <= 0) continue;
        const add = Math.floor(Math.min(spare, p.picH * 0.15));
        p.picH += add; p.h += add; spare -= add;
        for (const q of placed) if (q.y > p.y) q.y += add;
      }
      const air = placed.length > 1 ? Math.floor(Math.min(16, spare / (placed.length - 1))) : 0;
      placed.forEach((p, i) => { p.y += i * air; });
      out.push(...placed);
    }
    return out;
  }

  // share of the sheet that is blank beyond ordinary spacing, column by column
  function blankShare(pieces, top, bottom) {
    let blank = 0;
    for (let c = 0; c < SHEET.cols; c++) {
      const spans = pieces.filter((p) => c >= p.col && c < p.col + (p.span || 1)).map((p) => [p.y, p.y + p.h]).sort((a, b) => a[0] - b[0]);
      let at = top;
      for (const [y0, y1] of [...spans, [bottom, bottom]]) {
        if (y0 - at > HOLE) blank += (y0 - at) * COLW;
        at = Math.max(at, y1);
      }
    }
    return blank / SHEET_AREA;
  }

  // one page from `state`, which it does not change; `bottom` is raised only to end the last page at one depth
  function tryPage(state, page, isLast, bottom = SHEET.h - SHEET.foot) {
    const top = page === 0 ? SHEET.mast : SHEET.running;
    const colH = SHEET.h - SHEET.foot - top, area = SHEET.cols * colH;
    const shorts = [...state.shorts], arts = state.arts.map((e) => ({ ...e }));
    const postsH = shorts.reduce((n, id) => n + sizes.get(id).h, 0);
    // too few posts for their share of the page: the articles may take more of it
    const scarce = postsH < (1 - ART_SHARE) * area;
    const share = scarce ? Math.min(1, 1 - postsH / area) : ART_SHARE;
    const layout = scarce && !shorts.length ? { a: 0, n: 6, pic: 'mid' } : LAYOUTS[page % LAYOUTS.length];
    const blockTop = top + colH - Math.min(colH - (scarce ? 0 : ABOVE), Math.floor((share * area) / layout.n));
    const block = arts.length ? articleBlock(arts, layout, blockTop, Math.min(bottom, top + colH), page, isLast) : { pieces: [] };
    const around = (by) => arrange(shorts, block, layout, { top, bottom, blockTop, by });
    let best = around(0);
    // a block that ends short of the foot may leave a strip no post fits: with the block moved down, it joins the room above
    const gap = block.pieces.length ? Math.floor(bottom - block.end) : 0;
    if (gap > HOLE) { const low = around(gap); if (low.blank < best.blank) best = low; }
    // how short it falls: the hole, and what the posts lacked where the articles had to take more than their share
    const lacking = scarce ? ((1 - ART_SHARE) * area - postsH) * COLW / SHEET_AREA : 0;
    return { ...best, arts, short: best.blank + lacking };
  }

  // the posts around an article block that stands `by` lower than it was set
  function arrange(waitingPosts, block, layout, { top, bottom, blockTop: setAt, by }) {
    const shorts = [...waitingPosts], blockTop = setAt + by, end = block.end + by;
    const moved = block.pieces.map((p) => ({ ...p, y: p.y + by }));
    const pieces = [...moved], slots = [];
    const inBlock = (c) => block.pieces.length && c >= layout.a && c < layout.a + layout.n;
    const columns = () => Array.from({ length: layout.n }, (_, i) => layout.a + i);
    if (block.pieces.length && blockTop - top > 40) {
      for (const col of columns()) slots.push({ col, y0: top, y1: Math.min(bottom, blockTop - 12) });
      pieces.push(rule(layout.a, layout.n, blockTop - 11));
    }
    for (let col = 0; col < SHEET.cols; col++) if (!inBlock(col)) slots.push({ col, y0: top, y1: bottom });
    if (block.pieces.length && bottom - end > 110) {
      pieces.push(rule(layout.a, layout.n, end + 8));
      for (const col of columns()) slots.push({ col, y0: end + 20, y1: bottom });
    }
    pieces.push(...fillPosts(shorts, slots));
    return { pieces, shorts, blank: blankShare(pieces, top, bottom) };
  }

  const stories = new Map(), sizes = new Map(), added = [], pages = [], before = [];
  let state = { shorts: [], arts: [] }, order = 0;
  let best = null;   // the best trial so far of the page being made; `had` = how much waited when it was tried

  function measure(story) {
    if (story.kind === 'post') {
      const picH = story.pic ? Math.round(Math.max(30, Math.min(COLW * story.pic.ratio, PICTURE_HIGH))) : 0;
      return { picH, h: height(story, { kind: 'post', w: COLW, picH }) };
    }
    // an article's height set in one column: what the article blocks have to give it
    return { h: story.blocks.reduce((h, b, i) => h + blockHeight(story, i, 0, wordsOf(b).length), 0) + 120 + (story.pic ? 200 : 0) };
  }
  // A post of many short lines is under POST_MAX (story.mjs) and can still be taller than any column it could be placed in.
  // It gives up lines from its end until it is `high`, and ends in "…"; the line of the link it carries stays.
  function fitted(story, high) {
    if (story.kind !== 'post') return story;
    const link = story.blocks.filter((b) => b.t === 'link');
    let out = story;
    for (let n = story.blocks.length - link.length - 1; n >= 0 && measure(out).h > high; n--) {
      const kept = story.blocks.slice(0, n);
      if (n) kept[n - 1] = { ...kept[n - 1], text: `${kept[n - 1].text} …` };
      out = { ...story, blocks: [...kept, ...link] };
    }
    return out;
  }
  // a post, cut where it is taller than `high`, and its size
  const hold = (whole, high) => {
    const story = fitted(whole, high);
    stories.set(story.id, story);
    sizes.set(story.id, measure(story));
  };
  const queue = (to, id) => {
    if (stories.get(id).kind === 'post') to.shorts.push(id);
    else to.arts.push({ id, cur: { b: 0, w: 0 }, from: 0, order: order++ });
  };
  // the column height the waiting articles still need, set in one column
  const waitingArts = () => state.arts.reduce((n, e) => n + sizes.get(e.id).h * (e.from ? 1 - e.cur.b / stories.get(e.id).blocks.length : 1), 0);

  return {
    pages,
    // how much of the page being made the best trial so far has filled, 0 to 1
    get filled() { return best ? Math.max(0, 1 - best.short) : 0; },
    add(story) {
      hold(story, maxPages > 1 ? COL_HIGH : POST_HIGH);
      added.push(story.id);
      queue(state, story.id);
    },
    // how much article height the pages still to come have room for, with what already waits
    room: () => (maxPages - pages.length) * BLOCK_AREA * 0.9 - waitingArts(),
    // may this article go in: 'yes', 'later' (not in the pages left) or 'never' (longer than the whole paper)
    fits(story) {   // the article's id is its own: the post it could print as instead has another
      stories.set(story.id, story);
      const { h } = measure(story);
      if (h > maxPages * BLOCK_AREA * 0.9) return 'never';
      return h > this.room() ? 'later' : 'yes';
    },
    // One more page from what has been added: a trial is set, and kept as the page only if it is good enough, or more
    // stories have stopped helping. null = give more. final: nothing more is coming, so what there is is set, and the page
    // that takes the last of it ends level. A trial that is not kept changes nothing but `best`.
    page({ final = false } = {}) {
      if (pages.length >= maxPages) return null;
      const n = pages.length, isLast = n === maxPages - 1;
      let trial = tryPage(state, n, isLast);
      // Nothing can go on the first page and nothing more is coming, so there is no second: what waits is too tall for the
      // first page's column, and is cut to it.
      if (!n && final && !trial.pieces.length) {
        for (const id of state.shorts) hold(stories.get(id), POST_HIGH);
        trial = tryPage(state, n, isLast);
      }
      // a newer trial takes over when it is better by BETTER; once nothing more is coming, also when it is no worse by that
      if (trial.pieces.length && (!best || trial.short < best.short + (final ? BETTER : -BETTER))) best = { ...trial, had: [state.shorts.length, state.arts.length], at: added.length };
      if (!best || (!final && best.short > GOOD && added.length - best.at < PATIENCE)) return null;
      // the best trial's page; what it left over, and what has come since, waits for the next
      let chosen = best;
      const thin = final && chosen.blank > THIN;   // nothing more is coming, and what there is does not fill it
      const left = { shorts: [...chosen.shorts, ...state.shorts.slice(chosen.had[0])], arts: [...chosen.arts, ...state.arts.slice(chosen.had[1])] };
      const empty = (t) => !t.shorts.length && !t.arts.length;
      if ((final || isLast) && empty(left)) {
        let lo = (n ? SHEET.running : SHEET.mast) + 200, hi = SHEET.h - SHEET.foot;
        while (hi - lo > 12) {
          const mid = Math.floor((lo + hi) / 2), t = tryPage(state, n, isLast, mid);
          if (empty(t)) { hi = mid; chosen = t; Object.assign(left, { shorts: [], arts: [] }); } else lo = mid;
        }
      }
      before.push({ state, count: added.length, thin });
      state = left;
      best = null;
      pages.push({ pieces: chosen.pieces, blank: chosen.blank });
      return pages.at(-1);
    },
    // an article cut off by the end of the paper is taken out, and the pages from where it started are to be set again.
    // true = nothing was cut off; then the last pages that could not be filled are left off, their stories unprinted: never
    // the first page, nor one an article runs on into.
    finish() {
      const cutOff = state.arts.find((e) => e.from);
      if (!cutOff) {
        while (pages.length > 1 && before[pages.length - 1].thin && !pages.at(-1).pieces.some((p) => p.kind === 'head' && p.from)) { pages.pop(); before.pop(); }
        return true;
      }
      const snap = before[cutOff.since];
      state = { shorts: [...snap.state.shorts], arts: snap.state.arts.filter((e) => e.id !== cutOff.id) };
      for (const id of added.slice(snap.count)) if (id !== cutOff.id) queue(state, id);
      added.splice(added.indexOf(cutOff.id), 1);
      pages.length = cutOff.since;
      best = null;
      before.length = cutOff.since;
      return false;
    },
    // the finished paper: the pages and the stories on them, the counts, and how many stories added are on no page
    result() {
      const printed = new Set(pages.flatMap((p) => p.pieces.map((x) => x.id)).filter(Boolean));
      const kept = added.filter((id) => printed.has(id)).map((id) => stories.get(id));
      return {
        sheet: SHEET,
        pages: [...pages],
        stories: Object.fromEntries(kept.map((s) => [s.id, s])),
        posts: kept.filter((s) => s.kind === 'post').length,
        articles: kept.filter((s) => s.kind === 'article').length,
        held: added.length - kept.length,
      };
    },
    close() { box.remove(); },
  };
}
