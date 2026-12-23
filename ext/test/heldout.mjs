// Held-out measurement: the ext/lib pipeline over pages it was never tuned on (private, gitignored:
// ext/test/fixtures/heldout/<site>-<time>/ with page.html, tree-screen*.txt, meta.json incl. a hand-written `expectation`).
//   node ext/test/heldout.mjs [site ...]
// Measures only; nothing in ext/lib is changed. Routes 3 and 4 are forced (a feed link would win in the product), and the
// route rule is also run with treeShare 0.3 and 0.7 (config copy, ROUTE_CONFIG itself untouched). Markdown of the first 5
// posts goes to ext/test/out-heldout/<site>.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFeedSession, toMarkdown, readFields } from '../lib/extract/index.mjs';
import { readPage } from '../lib/extract/pipeline.mjs';
import { shapeExpression } from '../lib/extract/shape.mjs';
import { splitNonPosts } from '../lib/extract/normalize.mjs';
import { buildStats } from '../lib/extract/stats.mjs';
import { chooseRoute, ROUTE_CONFIG } from '../lib/extract/route.mjs';
import { pageSignals, detectRoute } from '../lib/routes/detect.mjs';
import { FIX } from './helpers.mjs';
import { runInPage, haveChromium } from './page.mjs';

const HELD = path.join(FIX, 'heldout');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out-heldout');
const SHOW = 5;
const SHARES = [0.3, 0.7];

// same two-step as golden.mjs readSavedPage (record what the tree session asks, read it all in one browser run), but for a folder
async function readFolder(dir, base) {
  const trees = fs.readdirSync(dir).filter((f) => /^tree-screen\d+\.txt$/.test(f)).sort((a, b) => parseInt(a.slice(11)) - parseInt(b.slice(11))).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  const asked = new Map();
  const rec = createFeedSession({ site: 'heldout', fetchFields: async (rs) => { for (const r of rs) asked.set(r.ref, r); return rs.map((r) => ({ ref: r.ref, images: [], posters: [], author: null })); } });
  for (let n = 0; n < trees.length; n++) await rec.read(trees[n], n);
  const html = fs.readFileSync(path.join(dir, 'page.html'), 'utf8');
  const out = runInPage(html, `({ fields: (${readFields})(${JSON.stringify([...asked.values()])}, ${JSON.stringify({ base })}), shape: ${shapeExpression({ base })}, signals: (${pageSignals})(document, ${JSON.stringify({ base })}) })`, { base });
  const byRef = new Map(out.fields.map((f) => [f.ref, f]));
  const empty = (r) => ({ ref: r.ref, images: [], posters: [], author: null });
  const page = await readPage({ site: 'heldout', base, trees, fetchFields: async (rs) => rs.map((r) => byRef.get(r.ref) || empty(r)), readShape: async () => out.shape });
  return { page, detected: detectRoute(out.signals) };
}

const fmtDetected = (d) => (d.route === 'page' ? 'page (no feed/protocol)' : d.route === 1 ? `1 rss ${d.feedUrl}` : `2 ${d.network}`);
const forced = (route, posts, drops, name) => {
  const { posts: kept } = splitNonPosts(posts);
  const found = posts.length + Object.values(drops).reduce((a, b) => a + b, 0);
  return { kept, stats: buildStats({ route: { id: route, name, reason: 'forced' }, found, posts: kept, dropped: { ...drops, nonpost: posts.length - kept.length } }) };
};
const line = (s) => `kept ${s.kept} of found ${s.found}; author ${s.has.author} time ${s.has.time} text ${s.has.text} picture ${s.has.picture} link ${s.has.link}; dropped ${Object.entries(s.dropped).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`;

async function main() {
  if (!haveChromium) throw new Error('chromium-browser needed (set CHROMIUM=<binary>)');
  if (!fs.existsSync(HELD)) throw new Error(`held-out fixtures missing: ${HELD}`);
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  fs.mkdirSync(OUT, { recursive: true });
  const rows = [];
  for (const name of fs.readdirSync(HELD).sort()) {
    const site = name.replace(/-\d{4}-.*$/, '');
    if (only.length && !only.includes(site)) continue;
    const dir = path.join(HELD, name), meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    const { page, detected } = await readFolder(dir, meta.finalUrl);
    const top = page.shape.candidates[0];
    const f3 = forced(3, page.tree.posts, page.tree.drops, 'tree'), f4 = forced(4, page.dom.posts, page.dom.drops, 'dom');
    const sens = SHARES.map((share) => { const c = chooseRoute({ tree: page.tree, dom: page.dom, domTop: top ? top.items : 0, domPath: top ? top.path : '' }, { ...ROUTE_CONFIG, treeShare: share }); return { share, route: c.route, reason: c.reason }; });
    const nDisc = page.posts.filter((p) => p.discussion).length;
    console.log(`\n=== ${site}  ${meta.finalUrl}\n  detected route: ${fmtDetected(detected)}\n  rule (share ${ROUTE_CONFIG.treeShare}): route ${page.route.route} ${page.route.name}; ${page.route.reason}\n  DOM top container: ${top ? `${top.path} (${top.items} items, layout ${top.layout}, how ${top.how})` : 'none'}; tree container: ${page.tree.container}\n  tree kept ${page.tree.posts.length} vs DOM items ${top ? top.items : 0} (dom posts after filters ${page.dom.posts.length})\n  forced route 3: ${line(f3.stats)}\n  forced route 4: ${line(f4.stats)}\n  chosen: ${line(page.stats)}; discussion ${nDisc}\n  sensitivity: ${sens.map((s) => `share ${s.share} -> ${s.route}`).join(', ')}\n  expected: ${JSON.stringify(meta.expectation.items)} items; ${meta.expectation.note}`);
    const md = page.posts.slice(0, SHOW).map((p) => toMarkdown([p]).trim()).join('\n\n---\n\n');
    fs.writeFileSync(path.join(OUT, `${site}.md`), `# ${site} — route ${page.route.route}, first ${Math.min(SHOW, page.posts.length)} of ${page.posts.length} posts\n\n${md}\n`);
    rows.push({ site, detected: detected.route === 'page' ? 'page' : `rss`, rule: `${page.route.route} ${page.route.name}`, 'tree kept': page.tree.posts.length, 'dom items': top ? top.items : 0, 'dom kept': f4.stats.kept, 'tree-forced kept': f3.stats.kept, posts: page.stats.kept, expected: meta.expectation.items, ...Object.fromEntries(sens.map((s) => [`share ${s.share}`, s.route])) });
  }
  console.table(rows);
}
await main();
