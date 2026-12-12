// The one post shape, whatever route made the post: normalising, and the generic "is this a post at all" rule.
//   { source, route, author, time, time_text, text, images, videos: [{poster, link, src?}], link, link_kind, discussion?, is_repost? }
// src (optional, set by the field reader only): a plain video file Firefox plays itself (mp4/webm/ogg), never HLS or DASH.
// (docs/wiki/layout.md)

// Text goes to the Markdown writer one line per paragraph: padding and blank lines are removed here.
export const normText = (t) => String(t || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
const cleanWhen = (t) => (t ? { ...t, text: t.text.replace(/\s*[•·]\s*$/, '') } : null);
export const normPost = (p, route) => ({ ...p, route, text: normText(p.text), time_text: cleanWhen(p.time_text), images: p.images || [], videos: p.videos || [] });

export const hasTime = (p) => !!(p.time || p.time_text);
export const hasPic = (p) => p.images.length + p.videos.length > 0;

// A post has at least one of author, time, link. An item with none of the three is page furniture
// (LinkedIn "Start a post" / "Select feed view" / "New posts", X promo and upsell blocks).
export const isNonPost = (p) => !p.author && !hasTime(p) && !p.link;

// An item that shows neither author nor time while most items of its list show one of them is a notice, not a post (X's
// "Update on X's blue checkmark" block among posts that all carry an author and a time). Needs a list of at least 4 and a 60% majority.
export const ODD_SHARE = 0.6;
export function splitNonPosts(posts) {
  const dated = posts.filter((p) => !isNonPost(p));
  const marked = (p) => !!(p.author || hasTime(p));
  const odd = dated.length >= 4 && dated.filter(marked).length >= ODD_SHARE * dated.length;
  const keep = (p) => !isNonPost(p) && !(odd && !marked(p));
  return { posts: posts.filter(keep), dropped: posts.filter((p) => !keep(p)) };
}
