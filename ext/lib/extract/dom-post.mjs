// Route 4 post building: the page-side reading of one DOM-shape item (readFields result + its raw facts) -> the common post shape.
// Pure functions, no DOM. The reader supplies pictures, still frames and exact time; the choices here pick the main link
// (and the discussion link), the author, the time, and the text.
//
//   facts = { anchors: [{ href, text, heading, title, cls }], segs: [text pieces, see page-fields.mjs], dates: [{ datetime, title, text }] }
import { splitPictures, videosOf } from './fields.mjs';
import { isEngagement } from './filters.mjs';
import { compose, linesOf } from './rich.mjs';

// ---------- links ----------
const USER_PATH = /\/(?:users?|u|profile|member|channel|c)\/[^/?#]+|\/@[^/?#]+|\/~[^/?#]+|\/user\?id=|\/(?:in|company)\/[^/?#]+/i;
// a user link points at the site's own profile page (path + query on the same host, never the query of an outside link)
export const isUserLink = (href, origin) => { try { const u = new URL(href); return u.origin === origin && USER_PATH.test(u.pathname + u.search); } catch { return false; } };
const sameOrigin = (href, origin) => { try { return new URL(href).origin === origin; } catch { return false; } };
// counters, vote arrows, menu words: never the title
const NOT_MAIN = /^(?:\d[\d.,]*\s*(?:[kKMm]\s*)?(?:comments?|replies|reacties|points?|views?|votes?|answers?)|discuss|comments?|hide|flag|past|favorite|reply|share|save|vote|upvote|downvote|login|more|web|context|parent|prev|next|from|.{0,3})$/i;
// the link to the conversation about a story: "42 comments", "discuss", "3 replies"
const DISCUSS = /^(?:\d[\d.,]*\s*)?(?:comments?|discuss|replies|reply|reacties|discussion)$/i;

// Main link: the title link. A watch link first; else a link inside a heading; else the one with the most text.
// Never a user link, a counter, a tag or a login redirect.
export function pickLink(anchors, origin) {
  const ok = anchors.filter((a) => a.text.length > 3 && !NOT_MAIN.test(a.text) && !isUserLink(a.href, origin) && !/\/(?:hashtag|tags?|t)\/[^/]+$/i.test(a.href) && !/[?&]id=\d+&?.*\bgoto=/.test(a.href));
  const watch = ok.find((a) => /\/watch\?v=|\/shorts\//.test(a.href));
  if (watch) return watch.href;
  const head = ok.filter((a) => a.heading);
  const pool = head.length ? head : ok;
  const best = pool.slice().sort((x, y) => y.text.length - x.text.length)[0];
  if (best) return best.href;
  const any = anchors.find((a) => !isUserLink(a.href, origin));   // nothing with a readable title: a thumbnail link, say
  return any ? any.href : null;
}

// Discussion link: only when the main link goes elsewhere (an article), and the page has its own page for the conversation:
// the "N comments" / "discuss" link, else the link on the age ("2 hours ago") that points at the site's own item page.
export function pickDiscussion(anchors, origin, main) {
  if (!main || sameOrigin(main, origin)) return null;
  const own = anchors.filter((a) => sameOrigin(a.href, origin) && a.href !== main && !isUserLink(a.href, origin));
  const c = own.find((a) => DISCUSS.test(a.text) || /^\d[\d.,]*\s*(?:comments?|replies|reacties)$/i.test(a.text));
  if (c) return c.href;
  const age = own.find((a) => relativeTime(a.text) || iso(a.title));
  return age ? age.href : null;
}

export function pickAuthor(anchors, origin) {
  const u = anchors.find((a) => isUserLink(a.href, origin) && a.text && a.text.length < 60 && !/^\d/.test(a.text));
  return u ? u.text.replace(/^@/, '') : null;
}

// ---------- time ----------
const ISO = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s*(Z|[+-]\d{2}:?\d{2})?/;
export const iso = (s) => {
  const m = String(s || '').match(ISO);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}${m[3] ? m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') : 'Z'}`);
  return Number.isNaN(+d) ? null : d.toISOString();
};
// Relative time in words ("2 hours ago", "3 days ago", "Streamed 5 minutes ago"). A bare "1M" / "87K" / "12m" is a count, never a time.
const UNITS = { second: 1, sec: 1, minute: 60, min: 60, hour: 3600, hr: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
const SHORT = { s: 1, m: 60, min: 60, h: 3600, hr: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000 };
const REL_WORDS = /(?:^|\s)(?:an?|\d+)\s+(second|sec|minute|min|hour|hr|day|week|month|year)s?\.?\s+ago\b|^(?:\d+)\s*(s|m|min|h|hr|d|w|mo|y)\.?\s+ago$/i;
export function relativeTime(t, now = Date.now()) {
  t = String(t);
  const m = t.match(REL_WORDS);
  if (!m || t.length > 40) return null;
  const n = /^(an?)\s/i.test(m[0].trim()) ? 1 : parseInt(m[0], 10);
  const unit = m[1] ? UNITS[m[1].toLowerCase()] : SHORT[m[2].toLowerCase()];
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
const UI = /^(?:hide|flag|past|web|favorite|discuss|vote|upvote|downvote|reply|share|save|more|by|via|on|from|to|ago|new|live|now playing|watch later|add to queue|no comments?|built by|score of -?\d+|reputation score [\d.,]+[kKmM]?|asked|answers?|views?|votes?|-\d+|\d[\d.,]*\s+stars?(?:\s+today)?|feed post|\d+\.|[|•·\-–—.:,()/]+|\d[\d.,]*\s*[kKMm]?|\d[\d.,]*\s*(?:votes?|answers?|answer|vote|views?|comments?|replies|reply|stars?|forks?|points?)|(?:authored|submitted|posted|asked|answered|modified) (?:by|\d.*)|\(?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?\)?|\d{1,2}:\d{2}(?::\d{2})?|please reload this page\.?|sponsor(?: @\S+)?|view profile|sign in|log in)$/i;

export function blocksOfSegs(segs, { author, time_text, side = new Set(), own }) {
  const chrome = (t) => t.length < 2 || UI.test(t) || isEngagement(t) || (author && t === author) || (time_text && t.includes(time_text.text)) || !!relativeTime(t);
  const kept = new Set(segs.filter(({ t }) => !chrome(t) && !side.has(t)));
  const chars = [...kept].reduce((n, s) => n + s.t.length, 0);
  return { chars, blocks: compose(segs, kept, chrome, { once: true, own }) };
}
export const textOf = (segs, opts) => linesOf(blocksOfSegs(segs, opts).blocks);

// f = readFields result, facts = f.facts, origin = the page's origin, owner = the profile page's name (YouTube channel) or null
export function buildDomPost(site, f, facts, origin, owner = null) {
  const link = pickLink(facts.anchors, origin) || f.link || null;
  const author = pickAuthor(facts.anchors, origin) || owner || null;
  const discussion = pickDiscussion(facts.anchors, origin, link);
  const { time, time_text } = pickTime(f.time, facts.dates, facts.segs);
  const { images, stills } = splitPictures(f.images, f.posters);
  // other links in the item (tags, domain, comment count, channel names) are metadata, not post text
  const side = new Set(facts.anchors.filter((a) => a.href !== link).map((a) => a.text));
  const { blocks, chars } = blocksOfSegs(facts.segs, { author, time_text, side, own: [link, discussion].filter(Boolean) }), text = linesOf(blocks);
  const post = { source: site, author, time, time_text, text, images, videos: videosOf(stills, f.files, link), link, link_kind: link ? 'post' : null, headlines: f.headlines };
  if (blocks.length) Object.assign(post, { blocks, chars });
  if (discussion) post.discussion = discussion;
  return post;
}
