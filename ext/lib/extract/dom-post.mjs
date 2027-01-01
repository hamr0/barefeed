// Route 4 post building: the page-side reading of one DOM-shape item (readFields result + its raw facts) -> the common post shape.
// Pure functions, no DOM. The reader supplies pictures, still frames and exact time; the choices here pick the main link
// (and the discussion link), the author, the time, and the text.
//
//   facts = { anchors: [{ href, text, heading, title, cls }], segs: [text pieces, see page-fields.mjs], dates: [{ datetime, title, text }] }
import { splitPictures, videosOf, cleanAuthor, UNIT, TIME_LINE, absDay } from './fields.mjs';
import { isEngagement } from './filters.mjs';
import { isAddressLine, DOMAIN, flat } from './normalize.mjs';
import { holds, inProfile, isProfilePage, authorPages } from './page-fields.mjs';
import { compose, linesOf } from './rich.mjs';
import { squash } from './article.mjs';

// ---------- links ----------
// a user or channel link points at or under the site's own profile page (path + query on the same host, never the query of an
// outside link), or a /c/ page: never the post's own link.
export const isUserLink = (href, origin) => { try { const u = new URL(href); return u.origin === origin && (inProfile(u.pathname + u.search) || /\/c\/[^/?#]+/i.test(u.pathname)); } catch { return false; } };
const sameOrigin = (href, origin) => { try { return new URL(href).origin === origin; } catch { return false; } };
// counters, vote arrows, menu words: never the title
const MENU = /^(?:\d[\d.,]*\s*(?:[kKMm]\s*)?(?:comments?|replies|reacties|points?|views?|votes?|answers?)|discuss|comments?|hide|flag|past|favorite|reply|share|save|vote|upvote|downvote|login|more|web|context|parent|prev|next|from)$/i;
const tooShort = (t) => t.length <= 3;   // too few letters to be picked as a title
// the link to the conversation about a story: "42 comments", "discuss", "3 replies"
const DISCUSS = /^(?:\d[\d.,]*\s*)?(?:comments?|discuss|replies|reply|reacties|discussion)$/i;

// a link whose words could name the post: not a user link, a counter, a tag or a login redirect
export const mayBeTitle = (a, origin) => !tooShort(a.text) && !MENU.test(a.text) && !isUserLink(a.href, origin) && !/\/(?:hashtag|tags?|t)\/[^/]+$/i.test(a.href) && !/[?&]id=\d+&?.*\bgoto=/.test(a.href);

const bare = (href) => { try { const u = new URL(href); return !u.search && u.pathname.split('/').filter(Boolean).length === 1; } catch { return false; } };
// a link that reads as the address it leads to ("vim" -> /owner/vim): it names that thing, however short the name
const readsAsAddress = (a) => { try { return a.text.replace(/^@/, '').toLowerCase() === new URL(a.href).pathname.replace(/\/+$/, '').split('/').pop().toLowerCase(); } catch { return false; } };

// Main link: the title link. A watch link first; else a link inside a heading; else the one with the most text.
// Never a user link, a counter, a tag or a login redirect.
export function pickLink(anchors, origin) {
  const ok = anchors.filter((a) => mayBeTitle(a, origin));
  const watch = ok.find((a) => /\/watch\?v=|\/shorts\//.test(a.href));
  if (watch) return watch.href;
  const head = ok.filter((a) => a.heading);
  const pool = head.length ? head : ok;
  const best = pool.slice().sort((x, y) => y.text.length - x.text.length)[0];
  // nothing with a readable title: a thumbnail link, say
  const chosen = best || anchors.find((a) => !isUserLink(a.href, origin));
  if (!chosen) return null;
  // A bare name with something under it among the links ("owner" beside "owner/project") names the place, not the item. A place
  // is written as its address is; an address whose link carries other words ("Quay opens late" -> /quay-opens-late) is a
  // story's, and what lies under it (its comments, its print view) is about the story.
  if (!bare(chosen.href) || anchors.some((a) => a.href === chosen.href && a.text && !readsAsAddress(a))) return chosen.href;
  // a name too short to count as a title still shows itself by reading as its address
  const held = (a) => holds(chosen.href, [a.href]);
  return (pool.find(held) || anchors.find((a) => held(a) && !MENU.test(a.text) && readsAsAddress(a)) || chosen).href;
}

// An address of one part (/name) is a person's or a place's, not a post's, when another of the row's links lies two parts or
// more under it (/name/status/1) or the row shows it as "@name". Never the address of a heading: that is a story's own.
const depth = (u) => u.pathname.split('/').filter(Boolean).length;
const under = (href, place) => { const u = URL.parse(href), p = URL.parse(place); return !!u && !!p && holds(p.origin + p.pathname, [u.origin + u.pathname]) && depth(u) - depth(p) >= 2; };
const isPlace = (link, anchors) => bare(link) && !anchors.some((a) => a.href === link && a.heading)
  && anchors.some((a) => under(a.href, link) || (a.href === link && a.text.startsWith('@') && readsAsAddress(a)));

// Discussion link: only when the main link goes elsewhere (an article), and the page has its own page for the conversation:
// the "N comments" / "discuss" link, else the link on the age ("2 hours ago", "3h", "Jul 2", or words around a <time>, which the
// facts' dates hold) that points at the site's own item page.
// TIME_LINE and absDay read times among a post's words; as the words of a link they need to be surer. A reading time ("12 min
// read") is no age, and a day of a month names a month, not a word that only starts like one ("Market 5").
const MONTH_NAME = /^(jan(uar[iy])?|feb(ruar[iy])?|mar(ch)?|mrt|maart|apr(il)?|may|mei|june?|juni|july?|juli|aug(ust|ustus)?|sep(t(ember)?)?|o[ck]t(ober)?|nov(ember)?|dec(ember)?)$/i;
const isAge = (t) => (TIME_LINE.test(t) && !/\b(?:read|lezen|leestijd)\b/i.test(t)) || (!!absDay(t) && MONTH_NAME.test(t.replace(/[\d.\s]/g, '')));

export function pickDiscussion(anchors, origin, main, dates = [], known = null) {
  if (!main || sameOrigin(main, origin)) return null;
  const own = anchors.filter((a) => sameOrigin(a.href, origin) && a.href !== main && !isUserLink(a.href, origin));
  const c = own.find((a) => DISCUSS.test(a.text) || /^\d[\d.,]*\s*(?:comments?|replies|reacties)$/i.test(a.text));
  return c ? c.href : known || ageLink(anchors, origin, main, dates);
}

// the link on the post's age, to a page of this site
function ageLink(anchors, origin, main, dates) {
  const timed = new Set(dates.filter((d) => d.datetime && d.text).map((d) => d.text));
  // a post's own address may lie under its author's page (/@ann/123): for the age, only that page itself is left out
  const hrefs = anchors.map((a) => a.href);
  const age = anchors.filter((a) => sameOrigin(a.href, origin) && a.href !== main && !isProfilePage(a.href, hrefs)).find((a) => relativeTime(a.text) || isAge(a.text) || timed.has(a.text) || iso(a.title));
  return age ? age.href : null;
}

export function pickAuthor(anchors, origin) {
  const profile = authorPages(anchors);
  const u = anchors.find((a) => sameOrigin(a.href, origin) && profile(a.href) && a.text && a.text.length < 60 && !/^\d/.test(a.text));
  return u ? u.text.replace(/^@/, '') : null;
}

// ---------- time ----------
// a calendar date with its year somewhere in a tooltip ("Created: Dec 4, 2026 6:16 pm ...")
const HAS_DATE = /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?)\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/i;
const ISO = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s*(Z|[+-]\d{2}:?\d{2})?/;
export const iso = (s) => {
  const m = String(s || '').match(ISO);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}${m[3] ? m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') : 'Z'}`);
  return Number.isNaN(+d) ? null : d.toISOString();
};
// Relative time in words ("2 hours ago", "3 days ago", "Streamed 5 minutes ago"). A bare "1M" / "87K" / "12m" is a count, never a time.
// "ago" ends the phrase (or a "by ..." or punctuation follows): "3 hrs ago I went to the harbour" is a sentence, not a time.
const REL_WORDS = /(?:^|\s)(?:an?|\d+)\s+(second|sec|minute|min|hour|hr|day|week|month|year)s?\.?\s+ago\b(?!\s+(?!by\b)\p{L})|^(?:\d+)\s*(s|m|min|h|hr|d|w|mo|y)\.?\s+ago$/iu;
export function relativeTime(t, now = Date.now()) {
  t = String(t);
  const m = t.match(REL_WORDS);
  if (!m || t.length > 40) return null;
  const n = /^(an?)\s/i.test(m[0].trim()) ? 1 : parseInt(m[0], 10);
  const unit = UNIT[(m[1] || m[2]).toLowerCase()];
  return { text: t.replace(/^(?:streamed|premiered|posted|submitted|asked|answered|modified|edited)\s+/i, ''), approx: new Date(now - n * unit * 1000).toISOString() };
}

// The reader's exact time first, then dates in attributes, then a relative time in words from the item's text.
export function pickTime(fieldsTime, dates, segs) {
  if (fieldsTime && iso(fieldsTime)) return { time: iso(fieldsTime), time_text: null };
  if (fieldsTime && !Number.isNaN(Date.parse(fieldsTime)) && /\d{4}/.test(fieldsTime)) return { time: new Date(fieldsTime).toISOString(), time_text: null };
  for (const d of dates) { const t = iso(d.datetime) || iso(d.title); if (t) return { time: t, time_text: null }; }
  for (const s of segs) { const r = relativeTime(s.t); if (r) return { time: null, time_text: r }; }
  for (const d of dates) { const r = relativeTime(d.title) || relativeTime(d.text); if (r) return { time: null, time_text: r }; }
  return { time: null, time_text: null };
}

// ---------- text ----------
// UI words and count lines: whole line only.
const UI = new RegExp(String.raw`^(?:hide|flag|past|web|favorite|discuss|vote|upvote|downvote|reply|share|save|more|by|via|on|from|to|ago|new|live|now playing|watch later|add to queue|no comments?|built by|score of -?\d+|reputation score [\d.,]+[kKmM]?|asked|answers?|views?|votes?|-\d+|\d[\d.,]*\s+stars?(?:\s+today)?|feed post|\d+\.|[|•·\-–—.:,()/]+|\d[\d.,]*\s*[kKMm]?|\d[\d.,]*\s*(?:votes?|answers?|answer|vote|views?|comments?|replies|reply|stars?|forks?|points?)|(?:authored|submitted|posted|asked|answered|modified) (?:by|\d.*)|` + DOMAIN + String.raw`|\d{1,2}:\d{2}(?::\d{2})?|please reload this page\.?|sponsor(?: @\S+)?|view profile|sign in|log in)$`, 'i');

function blocksOfSegs(segs, { author, time_text, side = new Set(), named = new Set(), own }) {
  const chrome = (t) => t.length < 2 || UI.test(t) || isEngagement(t) || (author && t === author) || (time_text && t.includes(time_text.text)) || TIME_LINE.test(t) || !!relativeTime(t);
  // a link that writes its address out ("https://", the site, the rest, over lines of its own) is kept whole, as the tree finder
  // keeps it, not as what the line filters leave of it: the paper's link line stands for it. So is one of `named`.
  const linkOf = (s) => s.path?.find((x) => x.k === 'a')?.id;
  const written = new Set(segs.filter((s) => (named.has(s.t) || /^https?:\/\//i.test(s.t)) && !side.has(s.t)).map(linkOf).filter((id) => id !== undefined));
  const kept = new Set(segs.filter((s) => written.has(linkOf(s)) || (!chrome(s.t) && !side.has(s.t))));
  const chars = [...kept].reduce((n, s) => n + s.t.length, 0);
  return { chars, blocks: compose(segs, kept, chrome, { once: true, own }) };
}

// Who wrote a row and the addresses it is known by. Both finders take these from here, so a post is the same post
// whichever of them read it. f = readFields result, facts = f.facts, owner = the profile page's name (YouTube channel) or null,
// shared = addresses several posts of the list give as their own page: they are nobody's (sharedPages).
// -> { link, link_kind, picked, discussion, author, claims: the addresses it gives as its own page }
export function rowFields(f, facts, owner = null, shared = new Set()) {
  const { origin, dates } = facts, anchors = facts.anchors.filter((a) => !shared.has(a.href));
  // the post's own address, where the page reader knows it (on the age, a permalink mark, a headline) and it is on this site
  const known = [f.link, f.headLink].find((u) => u && !shared.has(u)) || null, own = known && sameOrigin(known, origin) ? known : null;
  const picked = pickLink(anchors, origin) || known;
  const at = (href) => anchors.findIndex((a) => a.href === href);
  // it is the post's link, unless a link to another site stands ahead of it in the row: a link list's story
  let link = own && !(picked && !sameOrigin(picked, origin) && at(own) >= 0 && at(picked) < at(own)) ? own : picked, kind = link ? 'post' : null;
  // Nothing but a place (the writer's name, a mention): the post's own address is on its age, under a place the row links to.
  // Without one, the link is said to be the author's, as the tree finder says it: no post is known by it.
  if (link && link !== own && isPlace(link, anchors)) {
    const age = ageLink(anchors, origin, link, dates);
    if (age && anchors.some((a) => bare(a.href) && under(age, a.href))) link = age;
    else kind = 'author';
  }
  const author = cleanAuthor(f.author) || pickAuthor(facts.anchors, origin) || owner || null;
  const discussion = pickDiscussion(anchors, origin, link, dates, own);
  // Its own page: the conversation's, and its link where the reader or the age says it is the post's (a link only written in the
  // row may be to another post's page). A row that has lost a shared address says it of whatever on this site is left to it.
  const age = ageLink(anchors, origin, null, dates), lost = anchors.length < facts.anchors.length;
  const claims = [discussion, kind === 'post' && sameOrigin(link, origin) && (lost || link === own || link === age) && link].filter(Boolean);
  return { link, link_kind: kind, picked, discussion, author, claims };
}

// An address that different posts of one list give as their own page (an archive behind each date) is nobody's own page: the
// post keeps its next best address, and no discussion. Only rows of one reading are held against each other, and two are
// different posts only on something both say and say differently: the link to another site, or the first words. What one of
// them lacks is no evidence: a later reading may show a post bare (barefeed's own card, where the finder took our layer for
// the list, stripped real addresses when it was held against the page's row). One of these per list, kept as long as it is
// read: a condemned address stays condemned. A day page with one post in one reading and one in a later one stays both
// posts', and a paper prints one of them.
// -> (rows, build) -> build(row, shared) of every row -> { post, claims, picked, scope? }, built again until no post claims a
// shared address. scope: rows of different scopes are not held against each other.
export function sharedPages() {
  const shared = new Set();
  const differ = (a, b) => (!!a.out && !!b.out && a.out !== b.out) || (!!a.words && !!b.words && a.words !== b.words);
  return (rows, build) => {
    let out, size;
    do {
      size = shared.size;
      out = rows.map((r) => build(r, shared));
      const claimed = new Map();
      for (const { post, claims, picked, scope = '' } of out) {
        for (const address of claims) {
          const row = { out: picked && !sameOrigin(picked, new URL(address).origin) ? picked : null, words: flat(post.text).slice(0, 120) };
          const key = `${scope} ${address}`, others = claimed.get(key) || [];
          if (others.some((other) => differ(other, row))) shared.add(address);
          claimed.set(key, [...others, row]);
        }
      }
    } while (shared.size > size);
    return out;
  };
}

// f = readFields result, facts = f.facts, owner = the profile page's name or null, row = its rowFields
export function buildDomPost(site, f, facts, origin, owner = null, row = rowFields(f, { origin, ...facts }, owner)) {
  const { link, link_kind: kind, picked, discussion, author } = row;
  const { time, time_text } = pickTime(f.time, facts.dates, facts.segs);
  const { images, stills } = splitPictures(f.images, f.posters);
  // other links in the item (tags, domain, comment count, channel names) are metadata, not post text; the words of the link
  // first picked stay: where it was the writer's place and no writer was read, they are all that says who wrote the post
  // (not where it is the writer's place and the writer is known: a name line is no text of the post, nor its headline)
  const writer = !!author && !!picked && isPlace(picked, facts.anchors);
  // Where the post's link is its own page, a link to another site named by that site is the story it carries: it stays too.
  const carried = new Set(link && sameOrigin(link, origin) ? facts.anchors.filter((a) => !sameOrigin(a.href, origin) && isAddressLine(a.text)).map((a) => a.text) : []);
  const side = new Set(facts.anchors.filter((a) => a.href !== link && (writer || a.href !== picked) && !carried.has(a.text)).map((a) => a.text));
  const { blocks, chars } = blocksOfSegs(facts.segs, { author, time_text, side, named: carried, own: [link, discussion].filter(Boolean) }), text = linesOf(blocks);
  const post = { source: site, author, time, time_text, text, images, videos: videosOf(stills, f.files, link), link, link_kind: kind, headlines: f.headlines };
  if (blocks.length) Object.assign(post, { blocks, chars });
  if (discussion) post.discussion = discussion;
  // a link to another site is the post's title link only where its words are a whole line of the post (a link list's story);
  // a link written inside a sentence is not. '' = no such line. The paper takes its headline from this.
  if (link && !sameOrigin(link, origin)) {
    const words = new Set(facts.anchors.filter((a) => a.href === link).map((a) => squash(a.text)));
    post.titleLine = text.split('\n').find((l) => words.has(squash(l))) || '';
  }
  if (f.comment) post.comment = true;
  if (facts.dates.some((d) => HAS_DATE.test(d.title))) post.dated = true;   // the row says when, in words no time is read from
  return post;
}
