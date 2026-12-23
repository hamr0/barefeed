// Feed and API text -> plain text. Shared by the RSS and Mastodon readers.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
export const decodeEntities = (s) => String(s || '').replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, h, n) => {
  if (n) return NAMED[n.toLowerCase()] ?? m;
  const c = d ? +d : parseInt(h, 16);
  return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m;
});
export const unwrapCdata = (s) => { const m = String(s || '').match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/); return m ? m[1] : String(s || ''); };

const TAG = /<\/?[a-z][^>]*>/gi, HAS_TAG = /<\/?[a-z][^>]*>/i;
const stripTags = (h) => String(h)
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n').replace(TAG, '');

export const hasMarkup = (s) => HAS_TAG.test(s);

// HTML (or HTML that was entity-encoded inside XML) -> text. Tags go first, then entities are decoded; markup that only appears
// after decoding ("&lt;p&gt;") goes in a second round, so no raw HTML is left in the text.
export function htmlToText(h) {
  let t = decodeEntities(stripTags(h));
  if (HAS_TAG.test(t)) t = decodeEntities(stripTags(t));
  return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
