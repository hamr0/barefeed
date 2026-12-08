// Golden run: the ext/lib pipeline over the saved pages (headless Chromium), the cached RSS samples and the cached protocol
// samples, compared with the accepted reference run (private, gitignored: fixtures/reference/2026-12-08/stats.json + feed.md).
//   node ext/test/golden.mjs [--diff] [site ...]
// Page sites need ext/test/fixtures/<site>/ (private). RSS: poc/combined/out/rss-*.xml, protocol: poc/protocol/out/*-api.json
// (public samples, gitignored). Nothing here touches the network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFeedSession, toMarkdown, readFields } from '../lib/extract/index.mjs';
import { readPage } from '../lib/extract/pipeline.mjs';
import { shapeExpression } from '../lib/extract/shape.mjs';
import { normPost, splitNonPosts } from '../lib/extract/normalize.mjs';
import { buildStats } from '../lib/extract/stats.mjs';
import { mapBlueskyFeed } from '../lib/routes/bluesky.mjs';
import { mapStatuses } from '../lib/routes/mastodon.mjs';
import { parseFeed } from '../lib/routes/rss.mjs';
import { mergeByTime } from '../lib/routes/merge.mjs';
import { pageSignals, detectRoute } from '../lib/routes/detect.mjs';
import { FIX, haveRun, loadRun } from './helpers.mjs';
import { runInPage, haveChromium } from './page.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REF = path.join(FIX, 'reference', '2026-12-08');
const PROTO = path.join(ROOT, 'poc', 'protocol', 'out');
const RSS = path.join(ROOT, 'poc', 'combined', 'out');
const SHOW = 5;

export const SITES = [
  { site: 'reddit', kind: 'page', base: 'https://www.reddit.com/' },
  { site: 'x', kind: 'page', base: 'https://x.com/' },
  { site: 'linkedin', kind: 'page', base: 'https://www.linkedin.com/' },
  { site: 'ycombinator', kind: 'page', base: 'https://news.ycombinator.com/' },
  { site: 'lobste', kind: 'page', base: 'https://lobste.rs/' },
  { site: 'youtube', kind: 'page', base: 'https://www.youtube.com/' },
  { site: 'stackoverflow', kind: 'page', base: 'https://stackoverflow.com/' },
  { site: 'github', kind: 'page', base: 'https://github.com/' },
  { site: 'bsky', kind: 'protocol', network: 'bluesky', compare: true, base: 'https://bsky.app/' },
  { site: 'mastodon', kind: 'protocol', network: 'mastodon', compare: true, base: 'https://mastodon.social/' },
  { site: 'nos', kind: 'rss' },
  { site: 'bbc', kind: 'rss' },
];

// ---- a saved page: record which tree blocks the session asks about, then read them and the DOM shape in ONE browser run ----
export async function readSavedPage(site, base) {
  const run = loadRun(site);
  const asked = new Map();
  const rec = createFeedSession({ site, fetchFields: async (rs) => { for (const r of rs) asked.set(r.ref, r); return rs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null })); } });
  for (let n = 0; n < run.trees.length; n++) await rec.read(run.trees[n], n);
  const html = fs.readFileSync(path.join(FIX, site, 'page.html'), 'utf8');
  const out = runInPage(html, `({ fields: (${readFields})(${JSON.stringify([...asked.values()])}, ${JSON.stringify({ base })}), shape: ${shapeExpression({ base })}, signals: (${pageSignals})(document, ${JSON.stringify({ base })}) })`, { base });
  const byRef = new Map(out.fields.map((f) => [f.ref, f]));
  const empty = (r) => ({ ref: r.ref, images: [], posters: [], author: null });
  return {
    page: await readPage({ site, base, trees: run.trees, fetchFields: async (rs) => rs.map((r) => byRef.get(r.ref) || empty(r)), readShape: async () => out.shape }),
    detected: detectRoute(out.signals),
  };
}

// ---- cached samples ----
const protocolPosts = (network) => {
  const files = fs.readdirSync(PROTO).filter((f) => f.startsWith(network + '-') && f.endsWith('-api.json')).sort();
  const lists = files.map((f) => { const j = JSON.parse(fs.readFileSync(path.join(PROTO, f), 'utf8')); return network === 'bluesky' ? mapBlueskyFeed(j) : mapStatuses(j); });
  const all = lists.flat().length;
  const m = mergeByTime(lists);
  return { all, ...m };
};
const rssPosts = (site) => parseFeed(fs.readFileSync(path.join(RSS, `rss-${site}.xml`), 'utf8'), site);

export async function runSite(cfg) {
  if (cfg.kind === 'rss') {
    const posts = rssPosts(cfg.site).map((p) => normPost(p, 1));
    return { posts, stats: buildStats({ route: { id: 1, reason: 'feed link' }, found: posts.length, posts }) };
  }
  if (cfg.kind === 'protocol') {
    const r = protocolPosts(cfg.network);
    const posts = r.posts.map((p) => normPost(p, 2));
    const res = { posts, stats: buildStats({ route: { id: 2, reason: cfg.network }, found: r.all, posts, dropped: { repost: r.reposts } }) };
    if (cfg.compare && haveRun(cfg.site)) {   // what route 3 gives on the same site's page: numbers only
      const { page } = await readSavedPage(cfg.site, cfg.base);
      const t = splitNonPosts(page.tree.posts).posts;
      res.compare = { posts: t, stats: buildStats({ route: { id: 3, reason: 'compare' }, found: page.tree.posts.length, posts: t, dropped: { ...page.tree.drops, nonpost: page.tree.posts.length - t.length } }) };
    }
    return res;
  }
  if (!haveRun(cfg.site)) return null;
  const { page, detected } = await readSavedPage(cfg.site, cfg.base);
  return { posts: page.posts, stats: page.stats, detected, shape: page.shape };
}

// ---- comparison ----
const FIELDS = ['author', 'time', 'text', 'picture', 'link'];
const refRow = (ref, name) => ref.find((r) => r.site === name);
export function compareStats(stats, ref) {
  const sameRoute = `${stats.route.id} ${stats.route.name}` === ref.route;
  // the reference counted share headers on pages ("X reposted") as social; only the protocol routes had a repost count
  const pages = /^[34]/.test(ref.route), dr = stats.dropped;
  const now = { ...dr, social: pages ? dr.social + dr.repost : dr.social, repost: pages ? 0 : dr.repost };
  const diffs = [];
  if (!sameRoute) diffs.push(`route ${ref.route} -> ${stats.route.id} ${stats.route.name}`);
  if (stats.found !== ref.found) diffs.push(`found ${ref.found} -> ${stats.found}`);
  if (stats.kept !== ref.posts) diffs.push(`posts ${ref.posts} -> ${stats.kept}`);
  for (const f of FIELDS) if (stats.has[f] !== ref[f]) diffs.push(`${f} ${ref[f]} -> ${stats.has[f]}`);
  for (const k of ['ads', 'social', 'notfollowed', 'offcolumn', 'unlabelled', 'nonpost', 'repost']) if (now[k] !== (ref[k] || 0)) diffs.push(`dropped ${k} ${ref[k] || 0} -> ${now[k]}`);
  return { sameRoute, diffs };
}

// reference feed.md -> { site: first posts as markdown blocks }
function refBlocks() {
  const md = fs.readFileSync(path.join(REF, 'feed.md'), 'utf8');
  const out = {};
  for (const sec of md.split(/\n(?=# \S+ — )/)) {
    const m = sec.match(/^# (\S+) — /);
    if (m) out[m[1]] = sec.slice(sec.indexOf('\n') + 1).trim().split('\n\n---\n\n').map((b) => b.trim());
  }
  return out;
}

async function main() {
  if (!haveChromium) throw new Error('chromium-browser needed (set CHROMIUM=<binary>)');
  const args = process.argv.slice(2), wantDiff = args.includes('--diff');
  const only = args.filter((a) => !a.startsWith('--'));
  const ref = JSON.parse(fs.readFileSync(path.join(REF, 'stats.json'), 'utf8')), blocks = refBlocks();
  const out = [];
  for (const cfg of SITES.filter((c) => !only.length || only.includes(c.site))) {
    const r = await runSite(cfg);
    if (!r) { console.log(`${cfg.site}: fixture missing`); continue; }
    const cmp = compareStats(r.stats, refRow(ref, cfg.site));
    const now = r.posts.slice(0, SHOW).map((p) => toMarkdown([p]).trim()), was = blocks[cfg.site] || [];
    const sameMd = now.filter((b, i) => b === was[i]).length;
    out.push({ site: cfg.site, route: `${r.stats.route.id} ${r.stats.route.name}`, sameRoute: cmp.sameRoute, found: r.stats.found, posts: r.stats.kept, ...r.stats.has, sameMd: `${sameMd}/${Math.min(now.length, was.length)}`, detected: r.detected ? (r.detected.route === 'page' ? 'page' : r.detected.route === 1 ? 'rss ' + r.detected.feedUrl : r.detected.network) : '' });
    console.log(`\n${cfg.site}: ${r.stats.route.id} ${r.stats.route.name}  ${r.stats.route.reason}\n  ${cmp.diffs.length ? 'diffs vs reference: ' + cmp.diffs.join('; ') : 'same counts as reference'}   first ${SHOW} posts identical: ${sameMd}/${Math.min(now.length, was.length)}`);
    if (r.compare) { const c = compareStats(r.compare.stats, refRow(ref, cfg.site + ' (route 3, compare)') || refRow(ref, cfg.site)); console.log(`  route 3 compare: posts ${r.compare.stats.kept}; ${c.diffs.join('; ') || 'same counts'}`); }
    if (wantDiff) now.forEach((b, i) => { if (b !== was[i]) console.log(`  --- post ${i + 1} reference\n${(was[i] || '(none)').replace(/^/gm, '    ')}\n  +++ post ${i + 1} now\n${b.replace(/^/gm, '    ')}`); });
  }
  console.table(out);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
