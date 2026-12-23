// Survey report: out-survey/results.json (survey.mjs) -> out-survey/catalogue.md (+ scores and metadata tables).
//   node ext/test/survey-catalogue.mjs
// Kinds marked [auto] are detected by rule over every kept post of the chosen route; kinds marked [review] come from reading
// out-survey/<site>.md (MANUAL below, one line per site and kind, the counts are posts I judged by eye on the first 10).
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './survey.mjs';

const R = JSON.parse(fs.readFileSync(path.join(OUT, 'results.json'), 'utf8')).filter((r) => !r.error);
const pc = (a) => (a && a[1] ? `${a[0]}/${a[1]}` : '-');
const pct = (a) => (a && a[1] ? `${Math.round((100 * a[0]) / a[1])}%` : '-');
const clip = (s, n = 90) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);
const ISO_Z = /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/;
const DATE_SHOWN = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?\b|\b\d{1,2}\.?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+\d{4})?\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b|\b\d{4}-\d\d-\d\d\b|\b\d+\s*(?:minutes?|hours?|days?|min|h|d)\s+ago\b|\b(?:today|yesterday|heute|gestern)\b|\b\d{1,2}\s+(?:januar|februar|märz|mai|juni|juli|oktober|dezember)\b|\d{1,2}:\d{2}/i;
const UI_WORDS = /^(?:read more|continue reading|full story|share|reply|more|comments?|\d+\s+comments?|read time|\d+\s*min(?:ute)?s?\s+read|\d+\s*min read|updated|votes?|threads|messages|skip next section.*|comments \(\d+ posted\)|menü|menu|weiteres video zum thema|player: video|posted by|dept\.|from the|learn more|subscribe|cc|english)$/i;
const ICON = /(?:icon|logo|avatar|sprite|emoji|gravatar|favicon|badge|placeholder|spacer|blank|1x1|pixel|\.svg(?:[?#]|$))/i;
const CATEGORYISH = /^(?:full story|read more|comments?|share|more|tags?|category|posted|view|permalink)$|^\(.*\.\w{2,}\)$/i;

const stem = (u) => { try { const x = new URL(u); return (x.hostname + x.pathname).replace(/[-_]\d{2,4}x\d{2,4}(?=\.\w+$)/, '').replace(/[-_]\d{3}(?=\.\w+$)/, '').replace(/\/(?:w|h|width|height|resize|dims3)[^/]*/g, ''); } catch { return u; } };

// every detector: (post, site) -> evidence string or null. `site` carries repeated-line sets and RSS info.
const KINDS = [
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

function siteCtx(r) {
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

// ---------- tables ----------
const scoreRows = R.map((r) => {
  const s = r.chosen.score, st = r.chosen.stats;
  return { site: r.site, kind: r.kind, det: r.detected, route: `${r.rule.route}${r.rule.route === 3 ? 'T' : 'D'}`, found: st.found, kept: st.kept, rss: r.feedItems ?? '-', vis: s ? s.visible : '-', recall: s && s.recall !== null ? `${s.matched}/${s.visible} ${Math.round(100 * s.recall)}%` : '-', title: s ? pct(s.fields.title) : '-', text: s ? pct(s.fields.textCover) : '-', link: s ? `${pct(s.fields.link)}/${pct(s.fields.linkLoose)}` : '-', author: s ? pct(s.fields.author) : '-', pic: s ? `${pct(s.fields.pic)}/${pct(s.fields.picReal)}` : '-', time: s ? pct(s.fields.time) : '-', has: `a${st.has.author} t${st.has.time} x${st.has.text} p${st.has.picture} l${st.has.link}` };
});
const routeRows = R.map((r) => { const f = (x) => (x.score && x.score.visible ? `${x.score.matched}/${x.score.visible}` : '-'); return { site: r.site, rule: r.rule.route, sens: r.rule.sens.map((s) => `${s.share}:${s.route}`).join(' '), t3: `${r.r3.stats.kept} (${f(r.r3)})`, t4: `${r.r4.stats.kept} (${f(r.r4)})`, chosen: `${r.chosen.stats.kept} (${f(r.chosen)})`, domTop: r.domTop ? `${r.domTop.items}` : '0' }; });
const mdTable = (rows) => { const k = Object.keys(rows[0]); return [`| ${k.join(' | ')} |`, `| ${k.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${k.map((c) => String(r[c]).replace(/\|/g, '/')).join(' | ')} |`)].join('\n'); };

const repRows = R.map((r) => ({ site: r.site, 'repeated short texts (x count)': r.meta.repeats.texts.slice(0, 12).map(([t, n]) => `${t}×${n}`).join('; ') || '-', 'repeated attribute names': r.meta.repeats.attrs.slice(0, 10).map(([t, n]) => `${t}×${n}`).join('; ') || '-', 'aria-labels': r.meta.repeats.ariaLabels.slice(0, 6).map(([t, n]) => `${t}×${n}`).join('; ') || '-' }));
const metaRows = R.map((r) => {
  const m = r.meta, j = m.jsonld, ro = m.roots;
  const ldT = Object.entries(j.types).filter(([t]) => !/^(?:ListItem|ImageObject|Organization|WebSite|Person|SearchAction|EntryPoint|PropertyValueSpecification|BreadcrumbList|ReadAction|Thing|CollectionPage|SiteNavigationElement|WPHeader|WPFooter|ContactPoint|Place|PostalAddress|Brand|Offer|InteractionCounter|Rating|AggregateRating|Audience|Question|Answer)$/.test(t) || /Person|Organization|ItemList|Question/.test(t) && false).slice(0, 4).map(([t, c]) => `${t}${c > 1 ? '×' + c : ''}`).join(',');
  const ldAll = Object.keys(j.types).filter((t) => /ItemList|Posting|Article|VideoObject|Person|Question/.test(t)).map((t) => `${t}×${j.types[t]}`).join(',');
  const mi = Object.entries(m.microdataTypes).slice(0, 3).map(([t, c]) => `${t}×${c}`).join(',');
  const mf = Object.entries(m.mf).filter(([, c]) => c).map(([k, c]) => `${k}×${c}`).join(',');
  return { site: r.site, kept: r.chosen.stats.kept, 'JSON-LD (relevant types)': ldAll || (j.blocks ? `${j.blocks} blocks, none relevant` : '-'), 'LD post nodes a/d/h': j.posts ? `${j.postsAuthor}/${j.postsDate}/${j.postsHeadline} of ${j.posts}` : (j.listItems ? `ItemList ${j.listItems}` : '-'), microdata: mi || '-', microformats: mf || '-', 'og:type': m.og.type || (m.og.keys ? 'og' : '-'), 'time[datetime]': m.timeDatetime ? `${m.timeDatetime}(${m.timeDatetimeUnique}u)` : '0', 'rel=author': m.relAuthor, 'role feed/article': `${m.roleFeed}/${m.roleArticle}`, '<article>': m.articleEl, 'roots n': ro.n, 'root time': ro.n ? `${ro.time}` : '-', 'root author': ro.n ? `${ro.author}(${ro.formalAuthor}f)` : '-', 'root title': ro.n ? ro.title : '-' };
});

// "directly gives author/time/title per item": a root-based or LD-based source covers >= 80% of the items we kept
const gives = R.map((r) => {
  const m = r.meta, j = m.jsonld, ro = m.roots, kept = r.chosen.stats.kept || 1;
  const cover = (n) => n >= 0.8 * Math.max(1, Math.min(kept, 10)) && n >= 3;
  const ldCover = j.posts >= 3;
  const g = (ldN, domN) => (ldCover && ldN >= 0.8 * j.posts ? 'LD' : '') + (cover(domN) ? (ldCover && ldN >= 0.8 * j.posts ? '+' : '') + 'DOM' : '');
  return { site: r.site, time: g(j.postsDate, ro.timeAttrOnly) || '-', author: g(j.postsAuthor, ro.formalAuthor) || '-', title: g(j.postsHeadline, ro.title) || '-' };
});

// ---------- auto kinds ----------
const found = KINDS.map((k) => ({ ...k, sites: new Map() }));
for (const r of R) {
  const ctx = siteCtx(r);
  const sc = r.chosen.score;
  ctx.rssHasAuthor = false;
  for (const k of found) {
    let hits = 0, ex = [];
    if (k.id === 'author-missing-shown') {
      // from scoring only: matched posts whose RSS item has an author and ours is null
      const is = sc ? sc.issues.filter((i) => i.kind === 'author-missing') : [];
      hits = is.length; ex = is.slice(0, 2).map((i) => `rss "${i.rss}" ← "${clip(i.title, 40)}"`);
    } else {
      for (const p of r.chosen.posts) { const e = k.test(p, ctx); if (e) { hits++; if (ex.length < 2) ex.push(clip(e, 90)); } }
    }
    if (hits) k.sites.set(r.site, { hits, n: r.chosen.posts.length, ex });
  }
}
// RSS-checked kinds from scoring (counts over matched posts)
const SC_KINDS = [
  ['title-not-in-text', 'title missing from the item text (the heading was not read; text starts at the body or at metadata)', 'The heading (h1-h6, [role=heading], itemprop=headline/name, .p-name, the anchor with the longest text) of the item; its text is the title. JSON-LD headline.'],
  ['author-wrong', 'author wrong (category, domain, source label or link words instead of the person)', 'Same as the author kinds above; RSS dc:creator proves it exists in the feed.'],
  ['text-incomplete', 'text incomplete: the page shows the RSS body start, but under 70% of its first 40 words are in our text', 'The item\'s own text block (p / .summary / .excerpt / itemprop=description / og:description), all inline children included.'],
  ['pic-not-on-page', 'RSS has a picture but the page does not show it (not an extractor failure; control)', 'Nothing on the page; the feed or the article page (og:image) only.'],
  ['pic-missing', 'picture missing though RSS has media AND the page contains that picture', 'The item\'s <img>/<picture>/srcset/og:image of the linked article; CSS background-image on the card.'],
  ['pic-not-real', 'a picture exists but it is none of the RSS pictures (icon, avatar, other image)', 'The image inside the heading link / the largest <img> of the item; RSS enclosure/media:thumbnail gives the key.'],
  ['link-differs', 'link differs from RSS link', 'Heading anchor / rel=bookmark / canonical (many are slug or host variants, see loose-link column).'],
];
const scoreKinds = SC_KINDS.map(([id, title, would]) => {
  const sites = new Map();
  for (const r of R) { const is = (r.chosen.score ? r.chosen.score.issues : []).filter((i) => i.kind === id); if (is.length) sites.set(r.site, { hits: is.length, n: r.chosen.score.matched, ex: is.slice(0, 2).map((i) => `rss ${clip(i.rss ?? i.title, 50)} / ours ${clip(i.got ?? '∅', 50)}`) }); }
  return { id, title, would, tag: 'rss', sites };
});

// ---------- manual review (from out-survey/<site>.md; posts of the first 10 judged by eye) ----------
let MANUAL = [];
const mpath = path.join(OUT, 'manual.json');
if (fs.existsSync(mpath)) MANUAL = JSON.parse(fs.readFileSync(mpath, 'utf8'));

function kindBlock(k) {
  const sites = [...k.sites.entries()];
  const posts = sites.reduce((a, [, v]) => a + v.hits, 0), tot = sites.reduce((a, [, v]) => a + v.n, 0);
  const ex = sites.slice(0, 2).map(([s, v]) => `\`${s}\`: ${v.ex.slice(0, 1).map((e) => '"' + e + '"').join('; ')}`).join('; ');
  return `| ${k.id} [${k.tag}] | ${k.title} | ${sites.length} (${sites.map(([s]) => s).join(', ')}) | ${posts}/${tot} | ${ex} | ${k.would} |`;
}

let md = `# barefeed breakage survey, DEV set (${R.length} sites)\n\nGenerated ${new Date().toISOString().slice(0, 10)} by survey.mjs + survey-catalogue.mjs. Chosen route unless stated. RSS = the site's own advertised feed, fetched once. Sealed set untouched.\n\n`;
md += `## Per-site scores (chosen route)\n\nrecall = RSS items visible on the saved page that a kept post matched (by link, then title). Field columns: share of matched posts correct (title = post text contains the RSS title; text = first 40 RSS body words present at >= 70%; link equal strict/loose; author vs RSS author; pic = a picture present / one of them is the RSS picture; time within 24 h, a single count, not a focus). - = RSS missing or has nothing to check. has = kept posts with author/time/text/picture/link.\n\n${mdTable(scoreRows)}\n\n`;
md += `## Route rule vs forced routes (kept posts, and recall in brackets)\n\n${mdTable(routeRows)}\n\n`;
md += `## Metadata coverage (what the page declares)\n\n${mdTable(metaRows)}\n\nDirectly usable per item (source covers >= 80% of kept items, at least 3; LD = JSON-LD post nodes, DOM = markup inside article/h-entry/itemtype roots):\n\n${mdTable(gives)}\n\n`;
md += `## Repeated short labels and attribute names per page (count of elements; raw counts, whole page)\n\n${mdTable(repRows)}\n\n`;
const tn = R.reduce((a, r) => a + r.chosen.posts.length, 0), tt = R.reduce((a, r) => a + r.chosen.posts.filter((p) => p.time || p.time_text).length, 0);
md += `Time (not a focus): ${tt} of ${tn} kept posts carry a time or relative time.\n\n`;
md += `## Failure catalogue\n\n| kind | what | sites | posts (of posts on those sites) | examples | what the page offers that would have given the right answer |\n| --- | --- | --- | --- | --- | --- |\n`;
md += [...found.filter((k) => k.sites.size), ...scoreKinds.filter((k) => k.sites.size)].sort((a, b) => b.sites.size - a.sites.size).map(kindBlock).join('\n') + '\n\n';
if (MANUAL.length) {
  md += `### Kinds judged by reading the Markdown [review]\n\n| kind | what | sites | posts | examples | what the page offers |\n| --- | --- | --- | --- | --- | --- |\n`;
  md += MANUAL.map((m) => `| ${m.id} [review] | ${m.title} | ${m.sites.length} (${m.sites.join(', ')}) | ${m.posts} | ${m.examples} | ${m.would} |`).join('\n') + '\n\n';
}
fs.writeFileSync(path.join(OUT, 'catalogue.md'), md);
fs.writeFileSync(path.join(OUT, 'catalogue-auto.json'), JSON.stringify({ kinds: [...found, ...scoreKinds].map((k) => ({ id: k.id, sites: [...k.sites.entries()] })), gives }, null, 1));
console.log(md.length, 'chars ->', path.join(OUT, 'catalogue.md'));
