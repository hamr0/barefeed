// What a read post becomes in the paper: its blocks as plain text, without the page's own furniture, its headline, the link it
// carries, and whether a followed page is a page of articles. Pure: data in, data out. Page text is only ever data here; the
// only addresses kept are http and https.
export const POST_MAX = 700;          // a longer post is cut at a word, with "…"; the post itself opens the original
export const ARTICLES = { headed: 0.5, shortText: 600, probes: 2, longer: 3, full: 1500, fullLonger: 1.5 };
const TITLE_MAX = 220, WORD_MAX = 40, CODE_LINES = 12, SHORT_LINE = 40;

// a page the reader read as one article: what an article's address has to give
export const isWhole = (got) => !!(got?.single && got.list[0]?.article);
export const webUrl = (u) => { const x = URL.parse(String(u || '')); return x && /^https?:$/.test(x.protocol) ? x.href : null; };
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const flat = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const hostOf = (u) => new URL(u).hostname.replace(/^www\./, '');
// near enough the registrable part of a host: the last two labels, three under a two-letter country code with a short second
export function siteOf(host) {
  const l = String(host).toLowerCase().replace(/\.$/, '').split('.');
  return l.slice(l.length > 2 && l.at(-1).length === 2 && l.at(-2).length <= 3 ? -3 : -2).join('.');
}
const away = (url, pageHost) => !!url && siteOf(new URL(url).hostname) !== siteOf(pageHost);

// ---- blocks ----
const runText = (runs) => (runs || []).map((r) => (typeof r === 'string' ? r : runText(r.c))).join('');
const lineText = (b) => squash(b.text ?? runText(b.runs));
// a word the column cannot hold is cut, so any text can be placed; "()" is what is left of a formula the reader could not take
const clean = (s) => squash(s).replace(/\s*\(\s*[,;]?\s*\)/g, '').replace(new RegExp(`[^ ]{${WORD_MAX}}(?=[^ ])`, 'g'), '$& ');

// the reader's blocks (or its plain text) -> { t: 'h' | 'p' | 'q' | 'li' | 'code' | 'note', text }
export function plainBlocks(post) {
  const from = post.blocks?.length ? post.blocks : String(post.text || '').split('\n').map((text) => ({ tag: 'p', text }));
  const out = [];
  const add = (t, text) => { const s = clean(text); if (s) out.push({ t, text: s }); };
  const walk = (list, t) => {
    for (const b of list || []) {
      if (b.img || b.tag === 'cap') continue;
      if (b.items) for (const item of b.items) walk(item, 'li');
      else if (b.quote) walk(b.quote, 'q');
      else if (b.table) add('note', '(table: see the original)');
      else if (b.tag === 'pre') {
        const code = (b.runs ? runText(b.runs) : String(b.text || '')).replace(/\s+$/, '').replace(/^\n+/, '');
        if (code.split('\n').length > CODE_LINES) add('note', '(code: see the original)');
        else if (code.trim()) out.push({ t: 'code', text: code });
      } else add(t || (/^h\d?$/.test(b.tag) ? 'h' : 'p'), lineText(b));
    }
  };
  walk(from, '');
  return out;
}

// ---- furniture: what a page puts around a story that is no part of it ----
// 1. a whole line that is a time, a date, a counter, a handle or a button
const MONTH = '(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\\.?';
const DATE = `((mon|tue|wed|thu|fri|sat|sun)[a-z]*,? )?(${MONTH} \\d{1,2}(st|nd|rd|th)?|\\d{1,2}(st|nd|rd|th)? ${MONTH})(,? \\d{4})?( \\((an?|\\d+) (sec(ond)?|min(ute)?|h(ou)?r|day|week|month|year)s? ago\\))?`;
const COUNTER = '\\d[\\d.,]*\\s?[km]? (comments?|points?|replies|reply|likes?|shares?|views?|reposts?)';
const FURNITURE = [
  new RegExp(`^(${DATE}|${COUNTER}([ ·|]+${DATE})?)$`, 'i'),
  /^(\d+\s?(s|m|h|d|w|mo|y)|(an?|\d+) (second|minute|hour|day|week|month|year)s? ago)$/i,
  /^\d{1,3}\s?\/\s?\d{1,3}$/,
  /^@[\w.-]+(@[\w.-]+)?$/,
  /^((site )?search|menu|upvotes|downvotes|share|save|copy link|subscribe|sign in|log in|follow|reply|repost|translate( (this )?post)?|listen to this article|(expand|show|read|see|view|load)( (more|this post|post|thread|comments?))+)$/i,
];
export const isFurniture = (line) => line.length <= SHORT_LINE && FURNITURE.some((r) => r.test(line));
// 2. the heading over a list of other stories: all from there on is not this one
const RELATED = /^(you (may|might) (also )?(be interested in|like)|related( (internet )?(links|stories|articles|topics))?|more (on|from) this( story)?|more on this|recommended( stories)?|read more)\b.{0,20}$/i;
// 3. a few capitalised words and nothing else (a credit, a byline, a section's name), perhaps with a date
const NAMES = /^\p{Lu}[\p{L}'’.-]*(\s(&|\p{Lu}[\p{L}'’.-]*)){0,3}(\s\d{1,2}\/\d{1,2}\/\d{2,4})?$/u;
const names = (s) => s.length <= SHORT_LINE && NAMES.test(s) && !/[.!?]$/.test(s);
const SENTENCE_END = /[.!?…:"”')\]]$/;
// 4. in an article, a picture's credit on a line of its own: "Image source, …", or names that end in a picture agency
// ("Name/Agency", "Agency via Getty Images"; after another outlet's initials, a name of two words), several set apart by ";"
const WORDS = "\\p{Lu}[\\p{L}\\p{N}'’.&-]*(?: (?:\\p{Lu}[\\p{L}\\p{N}'’.&-]*|de|la|del|van|von|&))*";
const AGENCY = '(?:Getty Images|AP|AFP|Reuters|EPA|Shutterstock|Alamy)';
const CREDIT = new RegExp(`^(?:(?:${WORDS}/)*${WORDS}(?:/| via )${AGENCY}|(?=\\S+ )${WORDS}/\\p{Lu}{2,5})$`, 'u');
const isCredit = (s) => s.length <= 200 && (/^image source\b\s*[,:]/i.test(s) && s.length <= 80 || s.split(/\s*;\s*/).every((x) => CREDIT.test(x)));
// 5. what closes an article: the ask to take the newsletter, the date it was changed, the heading over the outlet's other links
const NEWSLETTER = /^(?:(?:for|to) [^.]{0,100}, )?(?:please )?(?:subscribe to|sign up (?:for|to)) [^.]{0,80}\bnewsletters?\b[^.]{0,40}\.?$/i;
const DATELINE = new RegExp(`^(?:${DATE} ?\\| ?)?(?:updated|published):? ${DATE}(?:,? (?:at )?\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\.?(?: [A-Z]{2,4})?)?$`, 'i');
const MORE_FROM = /^more on .{1,60} from .{1,30}:$/i;

export function tidy(blocks, { article = false, author = '', title = '' } = {}) {
  const seen = new Map();
  for (const b of blocks) seen.set(b.text, (seen.get(b.text) || 0) + 1);
  // a line of the furniture kinds, or a short label that comes back again (a picture credit)
  let out = blocks.filter((b) => !isFurniture(b.text) && !(seen.get(b.text) > 1 && names(b.text) && b.text.split(' ').length <= 3));
  if (!article) {
    // under a headline, what a list adds at the foot: the section it files the story in, or a name with a date
    while (title && out.length && names(out.at(-1).text)) out = out.slice(0, -1);
    return out;
  }
  out = out.filter((b) => !(b.t === 'p' && (isCredit(b.text) || NEWSLETTER.test(b.text) || DATELINE.test(b.text))));
  const end = out.findIndex((b, i) => i >= out.length / 2 && (RELATED.test(b.text) || MORE_FROM.test(b.text)));
  if (end >= 0) out = out.slice(0, end);
  while (out.length && out.at(-1).t === 'h') out = out.slice(0, -1);   // a heading with nothing under it
  const who = flat(author);
  let head = true;   // the short lines before the first sentence: byline, place
  return out.filter((b) => {
    if (b.t !== 'p') { head = head && b.t === 'h'; return true; }
    if (head && b.text.length <= 80 && (!SENTENCE_END.test(b.text) || (who && flat(b.text).includes(who)))) return false;
    head = false;
    return !names(b.text);
  });
}

function cut(blocks, max = POST_MAX) {
  const out = [];
  let left = max;
  for (const b of blocks) {
    if (b.text.length <= left) { out.push(b); left -= b.text.length; continue; }
    const part = b.text.slice(0, left).replace(/\s+\S*$/, '');
    if (part) out.push({ t: b.t === 'code' ? 'p' : b.t, text: part + ' …' });
    else if (out.length) out.at(-1).text += ' …';
    break;
  }
  return out;
}

// ---- headline and links ----
// the author's name, a whole word or words of it, or the name with a little more
const isName = (line, author) => { const a = squash(author).toLowerCase(), t = line.toLowerCase(); return !!a && (` ${a} `.includes(` ${t} `) || (t.includes(a) && t.length <= a.length + 12)); };
// a card's foot: the buttons to its comments, and a list of tags (two or more links of one word each)
const COMMENTS = /^(?:(?:add|leave|write)(?: a)? comment|comments?|no comments)$/i;
const isTag = (b) => { const t = lineText(b); return !/\s/.test(t) && !!b.runs?.length && b.runs.every((r) => typeof r === 'object' && r.k === 'a'); };
function cardFoot(blocks) {
  let out = blocks, tags = 0;
  for (let i = out.length - 1; i >= 1; i--) {
    if (COMMENTS.test(lineText(out[i]))) out = out.filter((_, n) => n !== i);
    else if (isTag(out[i])) tags++;
    else break;
  }
  if (tags < 2) return out;
  let end = out.length;
  while (end > 1 && isTag(out[end - 1])) end--;
  return out.slice(0, end);
}
const soleLink = (b) => !!b && b.runs?.length === 1 && typeof b.runs[0] === 'object' && b.runs[0].k === 'a';
const ownAway = (post, pageHost) => !!post.discussion || (post.link_kind === 'post' && away(webUrl(post.link), pageHost));

// A written-out address, whole or cut short with "…": is it this one?
const bare = (s) => s.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
export function isAddress(words, url) {
  const t = String(words).replace(/\s/g, ''), stem = bare(t.replace(/(…|\.{3})$/, ''));
  return /(…|\.{3})$/.test(t) ? bare(url).startsWith(stem) && stem.length >= hostOf(url).length : stem === bare(url);
}
// the blocks without the carried link's address at their end: the link line under them shows it. Elsewhere in the text it stays,
// so its sentence still reads.
function dropAddress(blocks, url) {
  const last = blocks.at(-1);
  if (!last || last.t === 'code' || last.t === 'note') return blocks;
  const words = last.text.split(' ');
  for (let k = words.length - 1; k >= 0; k--) {   // several words: a long address was cut to fit the column
    if (!isAddress(words.slice(k).join(''), url)) continue;
    return k ? [...blocks.slice(0, -1), { ...last, text: words.slice(0, k).join(' ') }] : blocks.slice(0, -1);
  }
  return blocks;
}

// A link the page shows as its own address, on lines of its own ("https://", pieces of the path, "…"), goes with them: the link
// line under the post says it, whatever short address it goes through.
const WRITTEN = /^(?:https?:\/\/[^/]+\.[^/]+.*|[^/]+\.[a-z]{2,}\/.*(?:…|\.{3}))$/i;
const goesTo = (runs, url) => runs.every((r) => (typeof r === 'string' ? !r.trim() : r.k === 'a' ? webUrl(r.href) === url : goesTo(r.c, url)));
function dropShown(blocks, url) {
  let k = blocks.length;
  while (k && (lineText(blocks[k - 1]) === '…' || (blocks[k - 1].runs?.length && goesTo(blocks[k - 1].runs, url)))) k--;
  for (let i = k; i < blocks.length; i++) if (WRITTEN.test(blocks.slice(i).map(lineText).join('').replace(/\s/g, ''))) return blocks.slice(0, i);
  return blocks;
}

// The post's headline, when it has one, and the rest of it. A headline is a heading, a first line that is one link, the line that
// is the words of its link to another site (the reader's titleLine), or the first line of a post that the reader says has a
// heading. Where the reader says nothing about a title line, a post that points to another site has its first line as one.
// The author's name, a time, a button or a bare address is none.
export function headline(post, pageHost) {
  const all = post.blocks?.length ? post.blocks : String(post.text || '').split('\n').filter(Boolean).map((text) => ({ tag: 'p', text }));
  const blocks = all.filter((b, n) => !(n < 6 && lineText(b) && (isFurniture(lineText(b)) || isName(lineText(b), post.author))));
  let i = blocks.slice(0, 3).findIndex((b) => /^h\d?$/.test(b.tag || '') && lineText(b));
  if (i < 0 && soleLink(blocks[0])) i = 0;
  if (i < 0 && post.titleLine) i = blocks.slice(0, 3).findIndex((b) => squash(lineText(b)) === squash(post.titleLine));
  const guessed = post.headlines > 0 || (post.titleLine == null && ownAway(post, pageHost));
  if (i < 0 && blocks[0] === all[0] && guessed && blocks[0] && lineText(blocks[0]).length >= 15) i = 0;
  const title = i < 0 ? '' : lineText(blocks[i]);
  const own = webUrl(post.link);
  if (!title || title.length > TITLE_MAX || (own && isAddress(title, own))) return { title: '', rest: blocks };
  return { title: clean(title), rest: blocks.filter((_, n) => n !== i) };
}

// A short line that only says again what the paper prints beside the post: the host of the carried link (its link line), or the
// author's name, without the "@server" (the source line). Kept where nothing else of the post would be left.
function dropEchoes(blocks, { carried, by, title }) {
  const host = carried && hostOf(carried), name = by.replace(/^@/, '').split('@')[0].toLowerCase();
  const echo = (b) => {
    if (b.t !== 'p' || b.text.length > SHORT_LINE) return false;
    return (!!host && bare(b.text.replace(/^\((.*)\)$/, '$1')) === host) || (!!name && b.text.toLowerCase() === name);
  };
  const rest = blocks.filter((b) => !echo(b));
  return title || rest.length ? rest : blocks;
}

// The post's original page, and the one link it carries to somewhere else (that one is read in barefeed's article view): its own
// address when that is on another site (a link list; the original is then its discussion), else the first link in its text that
// leaves the site.
export function linksOf(post, pageHost) {
  const own = webUrl(post.link), talk = webUrl(post.discussion);
  if (post.link_kind === 'post' && away(own, pageHost)) return { url: talk || own, carried: own };
  let carried = null;
  const walk = (runs) => { for (const r of runs || []) { if (typeof r === 'string') continue; if (!carried && r.k === 'a') { const u = webUrl(r.href); if (u && away(u, pageHost) && !/\.(jpe?g|png|gif|webp|mp4|webm)$/i.test(new URL(u).pathname)) carried = u; } walk(r.c); } };
  const blocks = (list) => { for (const b of list || []) { walk(b.runs); for (const item of b.items || []) blocks(item); blocks(b.quote); } };
  blocks(post.blocks);
  return { url: talk || own, carried };
}

// ---- which followed pages are pages of articles ----
// a story of this page: its own address, on the followed page's own site. A link to another site is a post about it.
export function opensAsArticle(post, pageUrl) {
  const url = post.link_kind === 'post' && webUrl(post.link);
  return !!url && url.split('#')[0] !== String(pageUrl).split('#')[0] && !away(url, new URL(pageUrl).hostname);
}
const listed = (post) => squash(post.text).length;
const articleSize = (article) => plainBlocks(article).slice(1).reduce((n, b) => n + b.text.length, 0);   // blocks[0] is its title
const longer = (article, post, times) => !!article && articleSize(article) >= ARTICLES.full && articleSize(article) >= times * listed(post);
export const isFull = (article, post) => longer(article, post, ARTICLES.fullLonger);
// The posts to open to find out: null unless most of the page's posts are a headline with a short text.
export function probesOf(posts, pageUrl) {
  const host = new URL(pageUrl).hostname;
  const headed = posts.filter((p) => opensAsArticle(p, pageUrl) && headline(p, host).title && listed(p) <= ARTICLES.shortText);
  return headed.length >= posts.length * ARTICLES.headed && headed.length >= ARTICLES.probes ? headed.slice(0, ARTICLES.probes) : null;
}
export const isArticlePage = (pairs) => pairs.length >= ARTICLES.probes && pairs.every((x) => longer(x.article, x.post, ARTICLES.longer));

// ---- a story of the paper ----
// pics: the pictures that might do, best first (a lazy-load stand-in by its file name is passed over); the runner keeps the first
// that loads. article = the article read behind the post, or null for the post itself.
export function toStory(post, { id, source, pageHost, article = null }) {
  const video = post.videos?.find((v) => webUrl(v.poster));
  const pics = [...new Set([...(article?.images || []), ...(post.images || []), video?.poster].map(webUrl).filter((u) => u && !/placeholder|blank\.|spacer|transparent\./i.test(u)))].slice(0, 3);
  const by = clean((article || post).author || post.author || '').slice(0, 80);
  const { url, carried } = linksOf(post, pageHost);
  const base = { id, source: String(source).slice(0, 40), by, url, pics };
  if (article) {
    const [title, ...rest] = plainBlocks(article);
    return { ...base, kind: 'article', open: webUrl(post.link), title: title.text.slice(0, TITLE_MAX), blocks: tidy(rest, { article: true, author: by }) };
  }
  const { title, rest } = headline(post, pageHost);
  const own = title ? cardFoot(rest) : rest;
  let said = dropEchoes(tidy(plainBlocks({ blocks: carried ? dropShown(own, carried) : own }), { author: by, title }), { carried, by, title });
  // a link's card says the post's own paragraph again
  if (carried) said = said.filter((b, i) => !(b.t === 'p' && flat(b.text).length >= 60 && said.slice(0, i).some((x) => flat(x.text) === flat(b.text))));
  const blocks = cut(carried ? dropAddress(said, carried) : said);
  if (carried) blocks.push({ t: 'link', text: hostOf(carried), url: carried });
  return { ...base, kind: 'post', open: carried, ...(title ? { title } : {}), blocks };
}
// A line and nothing more that only says where it goes: a place's name that is the address itself, or a topic's own page.
const SECTION = /^\/(?:hub|topics?|tags?|category|categories|section)\/[^/]+\/?$/i;
function isPointer({ title, pic, by, url, blocks }) {
  if (title || pic || blocks.length !== 1 || blocks[0].t === 'link') return false;
  const path = URL.parse(url || '')?.pathname || '', { text } = blocks[0];
  return text === path.replace(/^\/|\/$/g, '') || (!by && text.length <= SHORT_LINE && SECTION.test(path));
}
export const isEmpty = (story) => (!story.title && !story.blocks.length && !story.pic) || isPointer(story);
