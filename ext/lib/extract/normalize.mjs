// The one post shape, whatever route made the post: normalising, and the generic "is this a post at all" rule.
//   { source, route, author, time, time_text, text, images, videos: [{poster, link, src?}], link, link_kind, discussion?, is_repost? }
// blocks (optional, page routes and articles): the text with its structure (article.mjs blocksOf's model); text is then derived from it.
// src (optional, set by the field reader only): a plain video file Firefox plays itself (mp4/webm/ogg), never HLS or DASH.
// headlines (page routes only, set by the field reader): how many separate stories the post's element holds; read by quality.mjs.
// (docs/wiki/layout.md)
import { dateOf } from './page-fields.mjs';

// Text goes to the Markdown writer one line per paragraph: padding and blank lines are removed here.
export const normText = (t) => String(t || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
const cleanWhen = (t) => (t ? { ...t, text: t.text.replace(/\s*[•·]\s*$/, '') } : null);
export const normPost = (p, route) => ({ ...p, route, text: normText(p.text), time_text: cleanWhen(p.time_text), images: p.images || [], videos: p.videos || [] });

// A tree-finder post the page marks no permalink for (a dated or plain slug) takes the link its headline is. Done where the
// labelled route's posts are built, so the route rule counts them as linked: they are what would be shown.
export const headlineLinked = ({ headLink, ...p }) => (headLink ? { ...p, link: headLink, link_kind: 'post' } : p);

// ---------- a web address standing as a line ----------
// whole, "(site.tld)" or "site.tld/path", with or without its "https://": where something is, not what it says
export const DOMAIN = '\\(?[a-z0-9-]+(?:\\.[a-z0-9-]+)+(?:\\/\\S*)?\\)?';
const ADDRESS_RE = new RegExp(`^(?:https?://)?${DOMAIN}$`, 'i');
export const isAddressLine = (t) => ADDRESS_RE.test(t);

export const hasTime = (p) => !!(p.time || p.time_text);
export const hasPic = (p) => p.images.length + p.videos.length > 0;

// A post has at least one of author, time, link. An item with none of the three is page furniture
// (LinkedIn "Start a post" / "Select feed view" / "New posts", X promo and upsell blocks).
export const isNonPost = (p) => !p.author && !hasTime(p) && !p.link;

// An item that shows neither author nor time while most items of its list show one of them is a notice, not a post (X's
// "Update on X's blue checkmark" block among posts that all carry an author and a time). Needs a list of at least 4 and a 60% majority.
export const ODD_SHARE = 0.6;

// A label card: a topic or kicker the page lays out like a story ("Topic: War", "Analysis by Name", a kicker line over a section
// name). Its whole text is short (up to LABEL_MAX characters), has no sentence, and it shows no picture, no time and no author of its own
// (or an "author" that is the label read again). Real short posts keep an author, a picture, or are not label-shaped ("lol same").
// A short text that is the same in LABEL_REPEAT posts and LABEL_SHARE of the list (but under half of it: a list that says one
// thing throughout is not made of labels) is a label too, whatever its shape.
export const LABEL_MAX = 40, LABEL_REPEAT = 3, LABEL_SHARE = 0.2;
const words = (t) => t.split(/\s+/).filter(Boolean).length;
// a text's letters and digits alone: how two writings of the same words are compared, here and in the newspaper
export const flat = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const labelShaped = (lines) => {
  const t = lines.join(' ');
  if (/[.!?…]/.test(t)) return false;
  const colon = t.match(/^([^:]+):\s*([\p{Lu}\p{N}].*)$/u);   // a label's name starts a capital; a headline's tail does not
  if (colon && words(colon[1]) <= 3 && words(colon[2]) <= 6) return true;                                     // "Topic: War"
  if (/^\p{Lu}\p{L}+ by (?:\p{Lu}[\p{L}'’.-]*\s?){1,4}$/u.test(t)) return true;                                  // "Analysis by Name"
  return lines.length === 2 && /^\p{Lu}\p{L}+$/u.test(lines[0]) && /^\p{Lu}\p{L}+(?: \p{L}+){1,2}$/u.test(lines[1]);   // kicker over a section name
};
const labelBase = (p) => {
  if (hasPic(p) || hasTime(p) || p.dated) return false;
  const lines = String(p.text || '').split('\n').filter(Boolean), t = lines.join(' ');
  if (lines.some(dateOf)) return false;   // a date of its own that was not read as the post's time (a forum row)
  if (!lines.length || t.length > LABEL_MAX) return false;
  const a = flat(p.author), x = flat(t);
  return !a || a.includes(x);   // the "author" is the label read again, never a name the text merely contains
};

export function splitNonPosts(posts) {
  const dated = posts.filter((p) => !isNonPost(p));
  const marked = (p) => !!(p.author || hasTime(p));
  const odd = dated.length >= 4 && dated.filter(marked).length >= ODD_SHARE * dated.length;
  const seen = new Map();
  for (const p of posts) { const k = flat(p.text); if (k && labelBase(p)) seen.set(k, (seen.get(k) || 0) + 1); }
  const label = (p) => labelBase(p) && (labelShaped(String(p.text).split('\n').filter(Boolean)) || (seen.get(flat(p.text)) >= Math.max(LABEL_REPEAT, LABEL_SHARE * posts.length) && seen.get(flat(p.text)) < posts.length / 2));
  const bare = (p) => !p.text && !hasPic(p) && !marked(p);   // a link and nothing else: a list's own "More" row
  const keep = (p) => !isNonPost(p) && !bare(p) && !(odd && !marked(p)) && !label(p);
  return { posts: posts.filter(keep), dropped: posts.filter((p) => !keep(p)) };
}
