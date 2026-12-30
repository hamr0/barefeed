// Post fields that are cleaned or computed outside the page: picture identity, relative time, author name.
// (The page-side reading of pictures / time / link / author is page-fields.mjs.)
import { walk } from './tree.mjs';

// The one http(s) check: a URL (resolved against base when given) as its normalized href, or null for any other scheme or a non-URL.
export const safeUrl = (v, base) => { try { const u = new URL(v, base); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; } };

// Two addresses of one page: the same but for the hash and a trailing slash. The query counts (item?id=1 is not item?id=2).
const pageOf = (v) => { try { const u = new URL(v); return u.origin + u.pathname.replace(/\/+$/, '') + u.search; } catch { return null; } };
export const samePage = (a, b) => pageOf(a) !== null && pageOf(a) === pageOf(b);

// ---------- pictures ----------
// Identity: trailing id token of the filename (no extension, size or query params) plus its directory, so
// preview.redd.it/<slug>-v0-<id>.jpg?width=.. and i.redd.it/<id>.jpg collide, while LinkedIn document pages
// (.../feedshare-document-images_480/<x>/1/<n>, .../2/<n>) keep distinct directories and stay apart.
export function imageKey(u) {
  let x;
  try { x = new URL(u); } catch { return u; }
  const parts = x.pathname.split('/').filter(Boolean);
  const file = (parts.pop() || '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
  const token = file.split('-').pop();
  return token.length >= 8 ? parts.join('/') + '|' + token : x.host + x.pathname;   // short/odd names: full path
}
// One URL per identity: the largest variant (no width asked = the original, else the widest), then the fewest query params,
// then the first seen.
const widthOf = (x) => { const w = x.searchParams.get('width') || x.searchParams.get('w'); return w ? +w || 0 : Infinity; };
export function dedupeImages(urls) {
  const best = new Map();
  for (const u of urls) {
    const x = new URL(u), k = imageKey(u), c = { u, w: widthOf(x), n: [...x.searchParams].length };
    const cur = best.get(k);
    if (!cur || c.w > cur.w || (c.w === cur.w && c.n < cur.n)) best.set(k, c);
  }
  return [...best.values()].map((b) => b.u);
}
// Pictures and video stills of one post: stills are not repeated among the pictures.
export function splitPictures(images, posters) {
  const stills = dedupeImages(posters || []);
  const skip = new Set(stills.map(imageKey));
  return { images: dedupeImages(images || []).filter((u) => !skip.has(imageKey(u))), stills };
}

// The videos of one post: one per still, each with the playable file the reader found for it (same order), plus a file with no still.
// Fields replayed from before files were read have none: then the videos are the stills alone.
export function videosOf(stills, files, link) {
  const n = Math.max(stills.length, (files || []).length);
  return Array.from({ length: n }, (_, i) => ({ poster: stills[i] || null, link, ...(files && files[i] ? { src: files[i] } : {}) }));
}

// ---------- relative time ----------
// The short units ("19m", "21 hr.", "3 uur"), for every rule that reads a time written this way.
export const REL_UNITS = 's|mins?|m|hrs?|h|uur|u|d|w|mo|y';
// A line that IS a time or reading time: number and unit, then at most "ago" / "geleden" (and "by" one name) or the words of a
// reading time, then the end, a separator ("3h • Edited"), a star or an edit note ("(edited)", "- updated"). Any other words
// going on after it make a sentence ("3 hrs ago I went to the harbour", "3 hrs a day of practice").
const AFTER_TIME = String.raw`(?:\s+(?:ago|geleden)(?:\s+(?:by|door)\s+[^\s.,!?]+$)?|\s+(?:read(?:\s+more)?|lezen|leestijd))?`;
const TIME_END = String.raw`\s*(?:$|[•·|]|\*+$|(?:[(,\-–—]\s*)?(?:edited|updated|bewerkt|aangepast)\)?\s*\*?$)`;
export const TIME_LINE = new RegExp(String.raw`^\d+\s*(${REL_UNITS})\b\.?` + AFTER_TIME + TIME_END, 'i');
// an age in whole words and nothing else: "16 hours ago", "a day ago"
export const AGE_LINE = /^(?:an?|\d+)\s+(?:second|minute|hour|day|week|month|year)s?\s+ago$/i;
// "5h •", "1 min. ago", "2d", "Dec 5" -> { text, approx ISO }. Approximate by nature; kept apart from the exact `time`.
// seconds in each unit, short or written out; which of them a rule accepts is up to its pattern
export const UNIT = { s: 1, m: 60, min: 60, h: 3600, hr: 3600, u: 3600, uur: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000, second: 1, sec: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
const MONTHS = { jan: 0, feb: 1, mar: 2, mrt: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11 };
export function absDay(t) {   // "Dec 5", "5 dec." -> noon UTC that day, this year, or last year if that would be in the future
  const m = t.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})$/) || t.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?$/);
  if (!m) return null;
  const [mon, day] = /^\d/.test(m[1]) ? [m[2], +m[1]] : [m[1], +m[2]];
  const mi = MONTHS[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined || day < 1 || day > 31) return null;
  const now = new Date();
  let d = new Date(Date.UTC(now.getUTCFullYear(), mi, day, 12));
  if (d > now) d = new Date(Date.UTC(now.getUTCFullYear() - 1, mi, day, 12));
  return d.toISOString();
}
// StaticText may carry trailing noise ("2d • Edited"); link/generic names must be the time alone.
const REL_LOOSE = new RegExp(`^(\\d+)\\s*(${REL_UNITS})\\b\\.?\\s*(ago|geleden|•)?`, 'i');
const REL_EXACT = new RegExp(`^(\\d+)\\s*(${REL_UNITS})\\.?(?:\\s*(?:ago|geleden|•))?$`, 'i');
export function relTime(block) {
  let hit = null;
  walk(block, (n) => {
    if (hit || !n.name || !/^(StaticText|link|generic|time)$/.test(n.role)) return;
    const t = n.name.trim();
    if (t.length >= 20) return;
    const m = t.match(n.role === 'StaticText' ? REL_LOOSE : REL_EXACT);
    if (m) { hit = { text: t, approx: new Date(Date.now() - Number(m[1]) * UNIT[m[2].toLowerCase().replace(/^(hr|min)s$/, '$1')] * 1000).toISOString() }; return; }
    const a = absDay(t);
    if (a) hit = { text: t, approx: a };
  });
  return hit;
}

// ---------- author ----------
// "View Testa Sampleson’s profile" (aria-label of a profile anchor) -> "Testa Sampleson"; a context header is never an author.
const NOT_AN_AUTHOR_RE = /^(?:please reload|sponsor\b|view profile|view .{1,40} profile$|follow\b|sign in|log in|skip to|share$|more$)/i;
export function cleanAuthor(a) {
  if (!a) return null;
  let t = a.replace(/^(?:View company|View page|Bekijk bedrijf):\s*/i, '');
  t = t.replace(/^View\s+(.+?)[’']s?\s+profile$/i, '$1').trim();
  for (let k = 0; k < 3; k++) t = t.replace(/\s*[•·]\s*(?:1st|2nd|3rd\+?|following|volgend)\s*$/i, '').replace(/\s+(?:verified|premium)\s*$/i, '').trim();
  if (/\s(?:reposted|heeft gerepost|reposte)$/i.test(t)) return null;
  if (NOT_AN_AUTHOR_RE.test(t)) return null;   // a button or label that was the first link in the block, not a name
  return t || null;
}
