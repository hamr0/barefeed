// A post's text pieces (page-fields.mjs: each with the elements it sits in) -> the article card's block model (article.mjs):
// paragraphs, lists, quotes, code blocks, with bold, italic and http(s) links inline. Which words belong to the post is the
// caller's choice (`kept`); this file only sets them, plus what is part of a kept sentence. Pure: data in, data out.
import { leaf, leaves } from './article.mjs';
import { safeUrl, samePage } from './fields.mjs';
import { isCounter, isLeftWord } from './filters.mjs';

export const SENTENCE_MIN = 20;
export const linesOf = (blocks) => leaves(blocks).map((b) => b.text).join('\n');

// The pieces that carry the tree's text leaves, both in reading order; null when a leaf has none.
export function matchPieces(segs, texts) {
  const kept = new Set();
  let from = 0;
  for (const t of texts) {
    let i = segs.findIndex((s, k) => k >= from && s.t === t && !kept.has(s));
    if (i < 0) i = segs.findIndex((s) => s.t === t && !kept.has(s));
    if (i < 0) return null;
    kept.add(segs[i]);
    from = i + 1;
  }
  return kept;
}

const at = (s, ...kinds) => (s.path || []).findLast((x) => kinds.includes(x.k));
// the innermost element that starts a line of its own (a piece without a path says which block it is in)
export const lineOf = (s) => (s.path ? s.path.findLast((x) => x.block)?.id ?? 0 : s.b);

// once: a line outside running text that is read a second time (a repeated title) is left out
// own: the post's own page(s). A link there is the site's way of opening the post (a card or title wrapped in it), not content:
// its words are plain text, the card links the post itself.
export function compose(segs, kept, chrome, { once = false, own = [] } = {}) {
  const lines = new Set([...kept].map(lineOf)), words = new Map();   // words: how much kept text outside links each line holds
  for (const s of kept) if (!at(s, 'a')) words.set(lineOf(s), (words.get(lineOf(s)) || 0) + s.t.length);
  const linked = new Map();   // each link's whole text: "19 comments" is a counter though "comments" alone is not
  const readable = new Set();   // links that show a word or a number (a bare "…" beside a hidden "comments" is a counter not loaded)
  for (const s of segs) {
    const a = at(s, 'a');
    if (!a) continue;
    linked.set(a.id, linked.has(a.id) ? linked.get(a.id) + ' ' + s.t : s.t);
    if (!s.sr && /[\p{L}\p{N}]/u.test(s.t)) readable.add(a.id);
  }
  // The list item a piece sits in and its list, else null (a post that is itself an <li> is in no list of its own). A list's items
  // are counted as worded (text of the post's own) or not: it is part of the post's text when more of them are than are not.
  const itemOf = (s) => { const p = s.path || [], i = p.findLastIndex((x) => x.k === 'li'), list = p.slice(0, Math.max(0, i)).findLast((x) => x.k === 'ul' || x.k === 'ol'); return list ? { li: p[i].id, list: list.id } : null; };
  const items = new Map();   // list -> item -> worded
  for (const s of segs) {
    const it = itemOf(s);
    if (!it) continue;
    if (!items.has(it.list)) items.set(it.list, new Map());
    items.get(it.list).set(it.li, items.get(it.list).get(it.li) || (kept.has(s) && !at(s, 'a') && /\p{L}/u.test(s.t)));
  }
  const inList = (s) => { const it = itemOf(s), all = it && [...items.get(it.list).values()]; return !!it && (items.get(it.list).get(it.li) || all.filter(Boolean).length > all.length / 2); };
  // Running text is where a link stands among other words on its line: any paragraph or quote; a list item or heading with words
  // outside its links; any other line with a sentence's worth of them (fewer is a label beside a counter).
  const running = (s) => !!at(s, 'p', 'quote') || (words.get(lineOf(s)) || 0) >= (at(s, 'li', 'h') ? 1 : SENTENCE_MIN);
  // Part of a kept sentence though not a leaf of its own. A link: anywhere in running text (a paragraph or quote), a counter in
  // any running text; else in a list item that has words of its own, or whose list is part of the text (a bullet that is only a link); elsewhere only in a line with a
  // sentence's worth of kept words around it (else it is a tag, an author or a counter beside a label). The last two only when the
  // caller's line filters do not call it chrome. In running text also the punctuation and numbers those filters take when they
  // stand alone.
  const inSentence = (s) => {
    if (s.btn || s.sr) return false;
    const a = at(s, 'a');
    if (a) return !!at(s, 'p', 'quote') || (running(s) && isCounter(linked.get(a.id))) || ((words.get(lineOf(s)) >= SENTENCE_MIN || (readable.has(a.id) && inList(s))) && !chrome(linked.get(a.id)));
    return lines.has(lineOf(s)) && !!at(s, 'p', 'h', 'li', 'quote', 'pre') && (s.t.length < 2 || /^[\d.,]+[kKM]?$/.test(s.t));
  };
  // A counter set in two elements ("88" and "reactions") reaches the line filters as two pieces: the number goes and the word
  // stays. So the whole line is asked too, and the whole link (a button-like link may set the two on lines of their own), the
  // screen-reader copy aside; one that is only a counter goes, word and all. A link in running text is part of its sentence.
  const rows = new Map(), links = new Map();   // piece -> the pieces of its line; link id -> the pieces of that link
  let row = null, rowKey;
  for (const s of segs) {
    if (!row || s.br || lineOf(s) !== rowKey) { row = []; rowKey = lineOf(s); }
    if (s.sr) continue;
    row.push(s); rows.set(s, row);
    const a = at(s, 'a');
    if (a && !running(s)) links.set(a.id, [...(links.get(a.id) || []), s]);
  }
  const onlyCounter = (r) => !!r && r.length > 1 && isCounter(r.map((x, i) => (i && (x.sp || lineOf(x) !== lineOf(r[i - 1])) ? ' ' : '') + x.t).join(''));
  const counter = (s) => onlyCounter(rows.get(s)) || onlyCounter(links.get(at(s, 'a')?.id));
  // A counter's word on a line of its own, left behind by its number. Never in running text, a heading or code, nor in a list
  // item that says something besides the two.
  const left = new Set();
  let before = null;
  for (const s of segs) {
    if (s.sr) continue;
    const li = itemOf(s)?.li;
    if (before && rows.get(s).length === 1 && !at(s, 'p', 'quote', 'pre', 'h') && isLeftWord(s.t, before.t)
      && !(li && segs.some((x) => x !== s && x !== before && !x.sr && itemOf(x)?.li === li))) left.add(s);
    before = s;
  }
  const take = segs.filter((s) => (kept.has(s) || inSentence(s)) && !counter(s) && !left.has(s));
  const visible = new Set(take.filter((s) => !s.sr).map((s) => s.t)), said = new Set();
  let prev = '';   // the text of the piece before

  const out = [], open = [];   // open = the lists, items and quotes being filled: { id, into }
  const lineTexts = new Set();
  let cur = null;              // the line being filled: { key, tag, runs, inline: [{ id, c }], pre?, prose }
  const flush = () => {
    if (!cur) return;
    const b = cur.pre != null ? leaf('pre', [cur.pre]) : leaf(cur.tag, cur.runs);
    if (b && !(once && !cur.prose && lineTexts.has(b.text))) cur.into.push(b);
    if (b) lineTexts.add(b.text);
    cur = null;
  };
  const start = (s) => {
    const want = (s.path || []).filter((x) => /^(ul|ol|li|quote)$/.test(x.k));
    let n = 0;
    while (n < open.length && n < want.length && open[n].id === want[n].id) n++;
    open.length = n;
    // A list holds items only. Pages also put text, lists and quotes straight into a <ul>: each becomes an item of its own.
    const top = () => (open.length ? open[open.length - 1].into : out);
    const inList = () => open.length > 0 && /^(ul|ol)$/.test(want[open.length - 1].k);
    const item = () => { const i = []; top().push(i); return i; };
    for (const w of want.slice(n)) {
      let into;
      if (w.k === 'li') {
        into = inList() ? item() : [];
        if (!inList()) top().push({ list: 'ul', items: [into] });
      } else {
        const box = inList() ? item() : top();
        if (w.k === 'quote') { into = []; box.push({ quote: into }); } else { const list = { list: w.k, items: [] }; box.push(list); into = list.items; }
      }
      open.push({ id: w.id, into });
    }
    cur = { key: lineOf(s), tag: at(s, 'h') ? 'h' : 'p', into: inList() ? item() : top(), runs: [], inline: [], prose: !!at(s, 'p', 'li', 'quote', 'pre') };
    if (at(s, 'pre')) cur.pre = '';
  };
  const put = (s, t, space) => {
    // code: each <br> is a line break of its own (newlines written in the text are in the piece already)
    if (cur.pre != null) { const breaks = typeof s.br === 'number' && cur.pre ? '\n'.repeat(s.br) : ''; cur.pre += (breaks || (space && cur.pre && !/\s$/.test(cur.pre) ? ' ' : '')) + t; return; }
    const chain = (s.path || []).filter((x) => x.k === 'a' || x.k === 'strong' || x.k === 'em');
    let n = 0;
    while (n < cur.inline.length && n < chain.length && cur.inline[n].id === chain[n].id) n++;
    cur.inline.length = n;
    const top = () => (cur.inline.length ? cur.inline[cur.inline.length - 1].c : cur.runs);
    if (space) top().push(' ');
    for (const x of chain.slice(n)) {
      const href = x.k === 'a' && !own.some((u) => samePage(u, x.href)) ? safeUrl(x.href) : null, c = [];
      if (x.k !== 'a' || href) top().push(href ? { k: 'a', href, c } : { k: x.k, c });
      cur.inline.push({ id: x.id, c: x.k !== 'a' || href ? c : top() });   // the post itself, or not http(s): the words only
    }
    top().push(t);
  };
  for (const s of take) {
    if (s.sr) { if (visible.has(s.t) || said.has(s.t)) continue; said.add(s.t); }
    (s.raw != null ? [s.raw] : s.lines || [s.t]).forEach((t, i) => {
      const fresh = !cur || cur.key !== lineOf(s) || (cur.pre == null && (s.br || i > 0));
      if (fresh) { flush(); start(s); }
      // no white space in the page means one word only in running text or against punctuation: elsewhere the page sets two
      // elements apart by style (a kicker and its headline)
      put(s, t, !fresh && (s.sp || !(at(s, 'p', 'quote') || /[\p{P}\p{S}]$/u.test(prev) || /^[\p{P}\p{S}]/u.test(t))));
      prev = t;
    });
  }
  flush();
  // a list or quote that ended up with nothing in it is not drawn
  const tidyUp = (bs) => bs.filter((b) => (b.items ? (b.items = b.items.map(tidyUp).filter((i) => i.length)).length : b.quote ? (b.quote = tidyUp(b.quote)).length : true));
  return tidyUp(out);
}
