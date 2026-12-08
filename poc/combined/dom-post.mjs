// Route 4 post building: page-side reading of one DOM-finder item (page-fields.mjs output + raw facts) -> the common post shape.
// Pure functions, no DOM. The reader supplies pictures, still frames, exact time; the choices below pick the main link,
// the author, a relative time, and the text.
import { splitPictures } from '../../ext/lib/extract/fields.mjs';
import { isEngagement } from '../../ext/lib/extract/filters.mjs';

const USER_PATH = /\/(?:users?|u|profile|member|channel|c)\/[^/?#]+|\/@[^/?#]+|\/~[^/?#]+|\/user\?id=|\/(?:in|company)\/[^/?#]+/i;
// a user link points at the site's own profile page (path + query on the same host, never the query of an outside link)
const isUser = (href, origin) => { try { const u = new URL(href); return u.origin === origin && USER_PATH.test(u.pathname + u.search); } catch { return false; } };
const NOT_MAIN = /^(?:\d[\d.,]*\s*(?:[kKMm]\s*)?(?:comments?|replies|reacties|points?|views?|votes?|answers?)|discuss|comments?|hide|flag|past|favorite|reply|share|save|vote|upvote|downvote|login|more|web|context|parent|prev|next|from|.{0,3})$/i;

// Main link: the title link. Prefer a link inside a heading, else the one with the most text; never a user link or a counter link.
export function pickLink(anchors, origin) {
  const ok = anchors.filter((a) => a.text.length > 3 && !NOT_MAIN.test(a.text) && !isUser(a.href, origin) && !/\/(?:hashtag|tags?|t)\/[^/]+$/i.test(a.href) && !/[?&]id=\d+&?.*\bgoto=/.test(a.href));
  const watch = ok.find((a) => /\/watch\?v=|\/shorts\//.test(a.href));
  if (watch) return watch.href;
  const head = ok.filter((a) => a.heading);
  const pool = head.length ? head : ok;
  const best = pool.slice().sort((x, y) => y.text.length - x.text.length)[0];
  if (best) return best.href;
  // nothing with a readable title: any non-user, non-fragment link (a thumbnail link, say)
  const any = anchors.find((a) => !isUser(a.href, origin));
  return any ? any.href : null;
}

export function pickAuthor(anchors, origin) {
  const u = anchors.find((a) => isUser(a.href, origin) && a.text && a.text.length < 60 && !/^\d/.test(a.text));
  return u ? u.text.replace(/^@/, '') : null;
}

// ---- time ----
const ISO = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s*(Z|[+-]\d{2}:?\d{2})?/;
const iso = (s) => {
  const m = String(s || '').match(ISO);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}${m[3] ? m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') : 'Z'}`);
  return Number.isNaN(+d) ? null : d.toISOString();
};
// Relative time in words ("2 hours ago", "3 days ago", "Streamed 5 minutes ago"). A bare "1M" / "87K" / "12m" is a count, never a time.
const UNITS = { second: 1, sec: 1, minute: 60, min: 60, hour: 3600, hr: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
const REL_WORDS = /(?:^|\s)(?:an?|\d+)\s+(second|sec|minute|min|hour|hr|day|week|month|year)s?\s+ago\b|^(?:\d+)\s*(s|m|min|h|hr|d|w|mo|y)\s+ago$/i;
export function relativeTime(t) {
  const m = String(t).match(REL_WORDS);
  if (!m || t.length > 40) return null;
  const n = /^(an?)\s/i.test(m[0].trim()) ? 1 : parseInt(m[0], 10);
  const unit = m[1] ? UNITS[m[1].toLowerCase()] : { s: 1, m: 60, min: 60, h: 3600, hr: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000 }[m[2].toLowerCase()];
  return { text: t.replace(/^(?:streamed|premiered|posted|submitted|asked|answered|modified|edited)\s+/i, ''), approx: new Date(Date.now() - n * unit * 1000).toISOString() };
}

export function pickTime(fieldsTime, dates, segs) {
  if (fieldsTime && iso(fieldsTime)) return { time: iso(fieldsTime), time_text: null };
  if (fieldsTime && !Number.isNaN(Date.parse(fieldsTime))) return { time: new Date(fieldsTime).toISOString(), time_text: null };
  for (const d of dates) { const t = iso(d.datetime) || iso(d.title); if (t) return { time: t, time_text: null }; }
  for (const s of segs) { const r = relativeTime(s.t); if (r) return { time: null, time_text: r }; }
  for (const d of dates) { const r = relativeTime(d.title) || relativeTime(d.text); if (r) return { time: null, time_text: r }; }
  return { time: null, time_text: null };
}

// ---- text ----
const UI = /^(?:hide|flag|past|web|favorite|discuss|vote|upvote|downvote|reply|share|save|more|by|via|on|from|to|ago|new|live|now playing|watch later|add to queue|no comments?|built by|score of -?\d+|reputation score [\d.,]+[kKmM]?|asked|answers?|views?|votes?|-\d+|\d[\d.,]*\s+stars?(?:\s+today)?|feed post|\d+\.|[|•·\-–—.:,()/]+|\d[\d.,]*\s*[kKMm]?|\d[\d.,]*\s*(?:votes?|answers?|answer|vote)|(?:authored|submitted|posted|asked|answered|modified) (?:by|\d.*)|\(?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?\)?|\d{1,2}:\d{2}(?::\d{2})?)$/i;
export function textOf(segs, { author, time_text, side = new Set() }) {
  const kept = [];
  for (const s of segs) {
    const t = s.t;
    if (t.length < 2 || UI.test(t) || isEngagement(t) || (author && t === author) || side.has(t) || (time_text && t.includes(time_text.text)) || relativeTime(t)) continue;
    kept.push(s);
  }
  // consecutive pieces in the same block are one line
  const lines = [];
  for (const s of kept) {
    const last = lines[lines.length - 1];
    if (last && last.b === s.b) last.t += ' ' + s.t; else lines.push({ b: s.b, t: s.t });
  }
  const seen = new Set();
  return lines.map((l) => l.t).filter((t) => (seen.has(t) ? false : seen.add(t))).join('\n');
}

// f = page-fields reading ({images, posters, time, link, author}), facts = { anchors, segs, dates }
export function buildDomPost(site, f, facts, origin) {
  const link = pickLink(facts.anchors, origin) || f.link || null;
  const author = pickAuthor(facts.anchors, origin);
  const { time, time_text } = pickTime(f.time, facts.dates, facts.segs);
  const { images, stills } = splitPictures(f.images, f.posters);
  // other links in the item (tags, domain, comment count, channel names) are metadata, not post text
  const side = new Set(facts.anchors.filter((a) => a.href !== link).map((a) => a.text));
  const text = textOf(facts.segs, { author, time_text, side });
  return { source: site, author, time, time_text, text, images, videos: stills.map((poster) => ({ poster, link })), link, link_kind: link ? 'post' : null };
}
