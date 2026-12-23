// Failure-kind detectors of the breakage survey, copied VERBATIM from ext/test/survey-catalogue.mjs lines 12-73 (that file runs its
// report on import, so it cannot be imported). Same detectors, so before / after are counted the same way. If the original changes, re-copy.
export const clip = (s, n = 90) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);
const ISO_Z = /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/;
const DATE_SHOWN = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?\b|\b\d{1,2}\.?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b|\b\d{4}-\d\d-\d\d\b|\b\d+\s*(?:minutes?|hours?|days?|min|h|d)\s+ago\b|\b(?:today|yesterday|heute|gestern)\b|\b\d{1,2}\s+(?:januar|februar|märz|mai|juni|juli|oktober|dezember)\b|\d{1,2}:\d{2}/i;
const UI_WORDS = /^(?:read more|continue reading|full story|share|reply|more|comments?|\d+\s+comments?|read time|\d+\s*min(?:ute)?s?\s+read|\d+\s*min read|updated|votes?|threads|messages|skip next section.*|comments \(\d+ posted\)|menü|menu|weiteres video zum thema|player: video|posted by|dept\.|from the|learn more|subscribe|cc|english)$/i;
const ICON = /(?:icon|logo|avatar|sprite|emoji|gravatar|favicon|badge|placeholder|spacer|blank|1x1|pixel|\.svg(?:[?#]|$))/i;
const CATEGORYISH = /^(?:full story|read more|comments?|share|more|tags?|category|posted|view|permalink)$|^\(.*\.\w{2,}\)$/i;

const stem = (u) => { try { const x = new URL(u); return (x.hostname + x.pathname).replace(/[-_]\d{2,4}x\d{2,4}(?=\.\w+$)/, '').replace(/[-_]\d{3}(?=\.\w+$)/, '').replace(/\/(?:w|h|width|height|resize|dims3)[^/]*/g, ''); } catch { return u; } };

// every detector: (post, site) -> evidence string or null. `site` carries repeated-line sets and RSS info.
export const KINDS = [
  { id: 'author-label', title: 'author is a category, label, link fragment or UI word, not a person', tag: 'auto',
    test: (p, s) => (p.author && (CATEGORYISH.test(p.author) || (s.authorCounts.get(p.author) >= 3 && s.authorCounts.get(p.author) < 0.9 * s.n && !s.rssAuthors.has(p.author))) ? p.author : null),
    would: 'rel=author / itemprop=author / .p-author / JSON-LD author on the item; failing that a link to /user/, /u/, /@, /author/ inside the item (a profile-shaped URL), not the first short link.' },
  { id: 'author-missing-shown', title: 'author missing though the page shows one (RSS has it)', tag: 'auto',
    test: (p, s) => (!p.author && s.rssHasAuthor ? 'RSS has author' : null),
    would: 'rel=author, itemprop=author, a /user/ /author/ /@ profile link, or "by X" text in the item.' },
  { id: 'ui-text-leak', title: 'UI text leaking into the post text (counters, labels, "Posted by", "Updated", menu words)', tag: 'auto',
    test: (p, s) => { const bad = p.text.split('\n').filter((l) => l.length <= 40 && (UI_WORDS.test(l.trim()) || (!DATE_SHOWN.test(l) && s.lineCounts.get(l) >= 3 && s.lineCounts.get(l) >= 0.4 * s.n && !/^[\d\W]+$/.test(l)))); return bad.length ? [...new Set(bad)].slice(0, 4).join(' | ') : null; },
    would: 'The same line at the same position in every item (text that repeats identically across items is UI, not content); labels that sit in <button>, <nav>, [aria-label] or elements with class names like meta/byline/actions.' },
  { id: 'merged-or-huge', title: 'merged items / a whole section read as one post (text above 1500 chars, or 3+ dates and several headings in one item)', tag: 'auto',
    test: (p) => (p.text.length > 1500 || (p.text.split('\n').length > 30) ? `${p.text.length} chars, ${p.text.split('\n').length} lines` : null),
    would: 'Sibling repetition one level lower (the repeated shape inside the chosen container), or <article> / h-entry / JSON-LD ItemList marking one item each.' },
  { id: 'inline-words-dropped', title: 'inline link words dropped or split (sentence broken at a link; stray "here", "the", ", ")', tag: 'auto',
    test: (p) => { const L = p.text.split('\n'); for (let i = 1; i < L.length; i++) if (/[a-z,]$/.test(L[i - 1]) && /^[a-z,.;:)]/.test(L[i]) && L[i - 1].length > 20 && !/^[a-z]+$/.test(L[i - 1])) return `${clip(L[i - 1].slice(-30), 30)} / ${clip(L[i], 30)}`; return /(?:^|\n)(?:, |\. )/.test(p.text) || /\s{1}[,.]\s?\n/.test(p.text) ? 'line begins with punctuation' : null; },
    would: 'Reading inline elements (a, em, strong, span) as part of their parent block\'s text instead of as separate lines; the block structure (p, li, div) is the only place a line break belongs.' },
  { id: 'pictures-variants', title: 'same picture twice (size variants) or icon/logo/avatar kept as picture', tag: 'auto',
    test: (p) => { const st = p.images.map(stem); const dup = st.length !== new Set(st).size; const ic = p.images.find((u) => ICON.test(u)); return dup ? `variants: ${clip(p.images[0], 60)}` : ic ? `icon: ${clip(ic, 60)}` : null; },
    would: 'srcset / <picture> siblings are one picture at several sizes (same path with only a size suffix); the biggest one is the picture. Icons: width/height under 64 or .svg or a path containing icon/logo/avatar.' },
  { id: 'pictures-placeholder', title: 'lazy-load placeholder, data: URI or non-https picture kept', tag: 'auto',
    test: (p) => { const u = p.images.find((x) => /^data:|(?:^|[/_.-])(?:placeholder|blank|spacer|transparent|loading|1x1|pixel)(?:[/_.-]|$)/i.test(x) || !/^https:\/\//.test(x)); return u ? clip(u, 70) : null; },
    would: 'data-src / data-lazy-src / data-original / srcset on the <img> or <noscript><img> sibling carry the real URL; a src that is a data: URI or tiny image is a placeholder.' },
  { id: 'video-no-still-or-link', title: 'video without a still image or without a link', tag: 'auto',
    test: (p) => { const v = p.videos.find((x) => !x.poster || !x.link); return v ? JSON.stringify(v).slice(0, 80) : null; },
    would: '<video poster>, og:video / og:image, JSON-LD VideoObject thumbnailUrl, the item\'s own link.' },
  { id: 'no-picture-on-picture-page', title: 'post without picture on a page where most posts have one (>= 60%)', tag: 'auto',
    test: (p, s) => (s.picShare >= 0.6 && !p.images.length && !p.videos.length ? 'no picture' : null),
    would: 'The same <img>/<picture>/background-image at the same relative position in the sibling items.' },
  { id: 'video-as-picture', title: 'a picture URL that is a video file (.gifv, .mp4, .webm), or a video page shown only as a thumbnail with no videos[] entry', tag: 'auto',
    test: (p) => { const u = p.images.find((x) => /\.(?:gifv|mp4|webm|mov)(?:[?#]|$)/i.test(x)); return u ? clip(u, 70) : null; },
    would: '<video poster> / <video src> in the item, og:video, JSON-LD VideoObject (thumbnailUrl + contentUrl); the picture slot should hold the still, the video slot the link.' },
  { id: 'pictures-shared', title: 'same picture on 3+ posts (site logo, placeholder)', tag: 'auto',
    test: (p, s) => { const u = p.images.find((x) => s.imgCounts.get(x) >= 3); return u ? clip(u, 70) : null; },
    would: 'A picture identical across items is chrome, not content (same rule as repeated text).' },
  { id: 'link-not-post', title: 'link is not the post (tag/category/author/anchor/fragment or the listing itself)', tag: 'auto',
    test: (p, s) => (p.link && (/\/(?:tag|tags|tagged|category|categories|topics?|author|users?|~[^/]+)\/?(?:[^/]*)$/.test(new URL(p.link, 'https://x.invalid').pathname) && p.link_kind !== 'post' || /#[^/]*$/.test(p.link) && new URL(p.link, 'https://x.invalid').pathname.length <= 1 + (new URL(s.url).pathname.length)) ? clip(p.link, 80) : null),
    would: 'The link that carries the item\'s title (inside the heading), <a rel=bookmark>, itemprop=url, JSON-LD url.' },
  { id: 'link-missing', title: 'no link on a kept post', tag: 'auto', test: (p) => (!p.link ? 'no link' : null), would: 'Heading anchor, itemprop=url, rel=bookmark, or the post\'s own permalink pattern.' },
  { id: 'link-not-https', title: 'link not an absolute https URL (relative, http, or other scheme)', tag: 'auto', test: (p) => (p.link && !/^https:\/\//.test(p.link) ? p.link : null), would: 'Resolve against the page base; upgrade http to https only when the page itself was https.' },
];

export function siteCtx(r) {
  const posts = r.chosen.posts, n = posts.length;
  const cnt = (arr) => { const m = new Map(); arr.forEach((x) => m.set(x, (m.get(x) || 0) + 1)); return m; };
  const lineCounts = cnt(posts.flatMap((p) => [...new Set(p.text.split('\n'))]));
  const authorCounts = cnt(posts.map((p) => p.author).filter(Boolean));
  const imgCounts = cnt(posts.flatMap((p) => [...new Set(p.images)]));
  const sc = r.chosen.score;
  const rssAuthors = new Set(sc ? sc.issues.filter((i) => i.kind === 'author-wrong').map((i) => i.rss) : []);
  const picShare = n ? posts.filter((p) => p.images.length + p.videos.length).length / n : 0;
  return { picShare, n, lineCounts, authorCounts, imgCounts, url: r.url, rssAuthors, rssHasAuthor: false };
}

