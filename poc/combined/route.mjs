// The whole plan in one run, per site, one output shape:
//   1 RSS  2 open protocol (Bluesky, Mastodon)  3 labelled page (accessibility-tree finder)  4 unlabelled page (DOM-shape finder)
// Pages are the saved page.html fixtures (headless Chromium); protocol and RSS use saved/cached samples.
// Usage: node poc/combined/route.mjs [--refresh-rss]      Outputs: poc/combined/out/{feed.md,feed.html,stats.json} (gitignored, private).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFeedSession, toMarkdown } from '../../ext/lib/extract/index.mjs';
import { AD_RE, CONTEXT_RE } from '../../ext/lib/extract/filters.mjs';
import { haveRun, loadRun } from '../../ext/test/helpers.mjs';
import { readPage } from './page.mjs';
import { buildDomPost } from './dom-post.mjs';
import { protocolPosts } from './protocol.mjs';
import { rssPosts } from './rss.mjs';
import { renderHtml } from './render.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const SHOW = 5;
const TREE_SHARE = 0.5;   // tree finder wins when it keeps at least this share of the DOM finder's top candidate

const SITES = [
  { site: 'reddit', kind: 'page', base: 'https://www.reddit.com/' },
  { site: 'x', kind: 'page', base: 'https://x.com/' },
  { site: 'linkedin', kind: 'page', base: 'https://www.linkedin.com/' },
  { site: 'ycombinator', kind: 'page', base: 'https://news.ycombinator.com/' },
  { site: 'lobste', kind: 'page', base: 'https://lobste.rs/' },
  { site: 'youtube', kind: 'page', base: 'https://www.youtube.com/' },
  { site: 'stackoverflow', kind: 'page', base: 'https://stackoverflow.com/' },
  { site: 'github', kind: 'page', base: 'https://github.com/' },
  { site: 'bsky', kind: 'protocol', source: 'bluesky', compare: true, base: 'https://bsky.app/' },
  { site: 'mastodon', kind: 'protocol', source: 'mastodon', compare: true, base: 'https://mastodon.social/' },
  { site: 'nos', kind: 'rss', url: 'https://feeds.nos.nl/nosnieuwsalgemeen' },
  { site: 'bbc', kind: 'rss', url: 'https://feeds.bbci.co.uk/news/rss.xml' },
];

// ---- common post shape: { source, author, time, time_text, text, images, videos:[{poster,link}], link, link_kind } ----
// Text goes to the Markdown writer one line per paragraph, so blank lines and padding are removed here.
export const normText = (t) => String(t || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
const cleanWhen = (t) => (t ? { ...t, text: t.text.replace(/\s*[•·]\s*$/, '') } : null);
const norm = (p) => ({ ...p, text: normText(p.text), time_text: cleanWhen(p.time_text), images: p.images || [], videos: p.videos || [] });
const hasTime = (p) => !!(p.time || p.time_text);
const hasPic = (p) => p.images.length + p.videos.length > 0;

// Generic non-post rule (LinkedIn "Start a post" / "Select feed view" / "New posts", X promo blocks): a post has at least
// one of author, time, link. An item with none of the three is page furniture.
const isNonPost = (p) => !p.author && !hasTime(p) && !p.link;

// ---- route 3: tree finder, our field reader on its refs ----
async function treeRoute(site, base) {
  const run = loadRun(site);
  const reqs = new Map();
  const record = async (rs) => { for (const r of rs) reqs.set(r.ref, r); return rs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null })); };
  const s1 = createFeedSession({ site, fetchFields: record });
  for (let n = 0; n < run.trees.length; n++) await s1.read(run.trees[n], n);
  const page = readPage(site, { base, refs: [...reqs.values()] });
  const s2 = createFeedSession({ site, fetchFields: async (rs) => rs.map((r) => page.fields.get(r.ref) || { ref: r.ref, images: [], posters: [], author: null }) });
  for (let n = 0; n < run.trees.length; n++) await s2.read(run.trees[n], n);
  const res = s2.result();
  const drops = { ads: res.ads.length, social: res.dropped_social.length, notfollowed: res.dropped_notfollowed.length, offcolumn: res.dropped_offcolumn.length, unlabelled: res.dropped_unlabelled.length };
  const posts = res.kept.map((p) => norm({ ...p, time_text: p.time_text || null }));
  return { page, posts, drops, container: `${res.feed.layer}:${res.feed.container}` };
}

// ---- route 4: DOM-shape finder's items, same field reader on each item element ----
function domRoute(site, page, base) {
  const drops = { ads: 0, social: 0, notfollowed: 0, offcolumn: 0, unlabelled: 0 };
  const posts = [];
  const seen = new Set();
  page.dom.forEach((facts, i) => {
    const f = page.fields.get('d' + i);
    if (!f || f.missing) return;
    if (facts.segs.some((s) => s.t.length <= 80 && AD_RE.test(s.t))) { drops.ads++; return; }
    if (facts.segs.some((s) => s.t.length <= 80 && CONTEXT_RE.test(s.t))) { drops.social++; return; }
    const p = norm(buildDomPost(site, f, facts, new URL(base).origin));
    const key = p.link || p.text;
    if (seen.has(key)) return;
    seen.add(key);
    posts.push(p);
  });
  return { posts, drops };
}

const stat = (name, route, found, posts, drops, extra = {}) => ({
  site: name, route, found, posts: posts.length,
  author: posts.filter((p) => p.author).length, time: posts.filter(hasTime).length, text: posts.filter((p) => p.text).length,
  picture: posts.filter(hasPic).length, link: posts.filter((p) => p.link).length,
  ads: 0, social: 0, notfollowed: 0, offcolumn: 0, unlabelled: 0, nonpost: 0, repost: 0, ...drops, ...extra,
});

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const sections = [], rows = [];
  for (const cfg of SITES) {
    const { site } = cfg;
    let posts, row, label, after = [];
    if (cfg.kind === 'rss') {
      const r = await rssPosts(site, cfg.url, OUT, process.argv.includes('--refresh-rss'));
      posts = r.posts.map(norm);
      row = stat(site, '1 rss', r.posts.length, posts, {});
      label = `route 1: RSS (${cfg.url})`;
    } else if (cfg.kind === 'protocol') {
      const r = protocolPosts(cfg.source);
      posts = r.posts.filter((p) => !p.is_repost).map(norm);
      row = stat(site, '2 protocol', r.posts.length, posts, { repost: r.posts.length - posts.length });
      label = `route 2: ${cfg.source} public API (reposts dropped: ${row.repost})`;
      if (cfg.compare && haveRun(site)) {   // what route 3 gives on the same site's page: numbers only
        const t = await treeRoute(site, cfg.base);
        const k = t.posts.filter((p) => !isNonPost(p));
        after.push({ ...stat(site + ' (route 3, compare)', '3 tree', t.posts.length, k, t.drops, { nonpost: t.posts.length - k.length }), compare: true });
      }
    } else if (!haveRun(site)) {
      rows.push({ site, route: 'missing fixture' }); continue;
    } else {
      const tree = await treeRoute(site, cfg.base);
      const top = tree.page.shape[0] || { items: 0 };
      const dom = domRoute(site, tree.page, cfg.base);
      // Tree finder wins when it keeps enough of what the DOM finder sees AND its posts add up to more filled-in fields. Fill-in per post:
      // author, time, text, 1 for the post's own link (0.3 for a link that is only a distinct profile link, 0 for a shared one).
      const enough = tree.posts.length > 0 && tree.posts.length >= TREE_SHARE * top.items;
      const fill = (ps) => {
        const shared = new Map();
        for (const p of ps) shared.set(p.link, (shared.get(p.link) || 0) + 1);
        const s = ps.reduce((n, p) => n + !!p.author + hasTime(p) + !!p.text + (p.link_kind === 'post' ? 1 : p.link && shared.get(p.link) === 1 ? 0.3 : 0), 0);
        return s;
      };
      const [fillTree, fillDom] = [fill(tree.posts.filter((p) => !isNonPost(p))), fill(dom.posts.filter((p) => !isNonPost(p)))];
      const useTree = enough && fillTree > fillDom;
      const chosen = useTree ? { posts: tree.posts, drops: tree.drops } : dom;
      const raw = chosen.posts, drops = chosen.drops;
      const found = raw.length + Object.values(drops).reduce((a, b) => a + b, 0);
      posts = raw.filter((p) => !isNonPost(p));
      row = stat(site, useTree ? '3 tree' : '4 dom', found, posts, drops, { nonpost: raw.length - posts.length });
      row.why = useTree ? `tree kept ${tree.posts.length} vs DOM top ${top.items}; fill-in tree ${fillTree.toFixed(2)} > dom ${fillDom.toFixed(2)}` : !enough ? `tree kept ${tree.posts.length} < ${TREE_SHARE} x DOM top ${top.items} (${top.container})` : `tree kept ${tree.posts.length} but fill-in tree ${fillTree.toFixed(2)} <= dom ${fillDom.toFixed(2)}`;
      label = useTree ? `route 3: accessibility-tree finder (${tree.container})` : `route 4: DOM-shape finder (${top.container}, ${top.items} items)`;
    }
    rows.push(row, ...after);
    sections.push({ site, label, posts: posts.slice(0, SHOW), total: posts.length });
    console.log(`${site.padEnd(14)} ${row.route.padEnd(11)} posts=${row.posts}`);
  }
  const md = sections.map((s) => `# ${s.site} — ${s.label}\n\n${s.posts.length ? toMarkdown(s.posts) : '_no posts_\n'}`).join('\n\n');
  fs.writeFileSync(path.join(OUT, 'feed.md'), md);
  fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(rows, null, 1));
  const html = await renderHtml(sections, rows);
  if (html) fs.writeFileSync(path.join(OUT, 'feed.html'), html); else console.log('feed.html skipped: marked not found (set MARKED=<path to marked.esm.js>)');
  const cols = ['site', 'route', 'found', 'posts', 'author', 'time', 'text', 'picture', 'link', 'ads', 'social', 'notfollowed', 'offcolumn', 'unlabelled', 'nonpost', 'repost'];
  console.table(rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))));
  for (const r of rows) if (r.why) console.log(`${r.site}: ${r.route} because ${r.why}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
