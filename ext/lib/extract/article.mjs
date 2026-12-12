// A page that is one post or article (a Reddit post page, a blog post): the PRD's single-article fallback, simple form.
// The main text is found from the page's first <h1>: climb until the block holds a real amount of paragraph text, then read that
// block's paragraphs, pictures and video stills. Runs in the page (it reads the DOM); readArticle() -> a post, or null.
import { readFields } from './page-fields.mjs';
import { splitPictures, videosOf } from './fields.mjs';

export const ARTICLE = { minChars: 500, maxPosts: 8, ratio: 3, maxLinkShare: 0.2, maxArticles: 3 };
const BLOCKS = 'p,li,blockquote,pre,h2,h3,h4';
const SKIP = 'script,style,noscript,template,button,nav,aside,footer,header,form,svg,select,[aria-hidden="true"]';
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// paragraph lines of a block, in page order (a <p> inside an <li> counts once)
function linesOf(root) {
  const out = [];
  for (const e of root.querySelectorAll(BLOCKS)) {
    if (e.closest(SKIP) || !e.checkVisibility()) continue;
    if (e.tagName === 'P' && e.parentElement.closest('li,blockquote')) continue;   // read as part of its list item / quote
    const t = squash(e.textContent);
    if (t.length > 1 && !(out.length && out[out.length - 1] === t)) out.push(t);
  }
  return out;
}

export function readArticle(document, { site, base } = {}) {
  const h1 = [...document.querySelectorAll('h1')].find((h) => h.checkVisibility() && squash(h.textContent).length > 3);
  if (!h1) return null;
  let box = h1.parentElement;
  const chars = (b) => linesOf(b).reduce((n, l) => n + l.length, 0);
  while (box && box !== document.body && chars(box) < ARTICLE.minChars) box = box.parentElement;
  if (!box || box === document.body) return null;
  // a block of three or more <article> elements is a feed of posts (a timeline), however little of it the list reading kept: not one article
  if (box.querySelectorAll('article').length >= ARTICLE.maxArticles) return null;
  const lines = linesOf(box);
  const total = lines.reduce((n, l) => n + l.length, 0);
  // a block of headlines is a list, not an article: most of its text sits in links
  const linkText = [...box.querySelectorAll('a')].reduce((n, a) => n + squash(a.textContent).length, 0);
  const title = squash(h1.textContent).replace(/^Post Title:\s*/i, '');
  const f = readFields([{ els: [box] }], { base })[0] || {};
  const body = lines.filter((l) => l !== title);
  const { images, stills } = splitPictures(f.images, f.posters);
  return {
    chars: total, linkShare: linkText / Math.max(1, squash(box.textContent).length),
    post: { source: site, author: null, time: f.time || null, time_text: null, text: [title, ...body].join('\n'), images, videos: videosOf(stills, f.files, base), ...(f.sensitive ? { sensitive: true } : {}), link: base, link_kind: 'post', route: 4 },
  };
}

// Is the page one article rather than a list? Only when the list reading is small and the article's text dwarfs it.
export function articleBeats(art, posts) {
  if (!art || art.chars < ARTICLE.minChars || art.linkShare > ARTICLE.maxLinkShare) return false;
  if (posts.length > ARTICLE.maxPosts) return false;
  const read = posts.reduce((n, p) => n + String(p.text || '').length, 0);
  return art.chars >= ARTICLE.ratio * read;
}
