// Baseline on the public sites: what the extractor finds today, so step 2 has a before/after.
// Run: node ext/test/baseline.mjs        (needs the private runs in ext/test/fixtures/<site>/)
// Page-side readings come from the saved run (kept items only, see helpers.mjs replayFields), so the numbers describe the
// tree-side rules. "m0" = m0/extract.mjs on the same trees with the same replay, "saved" = items in the run's items.json.
import { createFeedSession } from '../lib/extract/index.mjs';
import { loadRun, haveRun, replayFields } from './helpers.mjs';
import { runM0 } from './regress.mjs';

export const PUBLIC = ['nos', 'bsky', 'github', 'mastodon', 'stackoverflow', 'lobste', 'ycombinator', 'youtube', 'bbc', 'site'];

export async function baseline(sites = PUBLIC) {
  const rows = [];
  for (const site of sites) {
    if (!haveRun(site)) { rows.push({ site, missing: true }); continue; }
    const run = loadRun(site);
    const s = createFeedSession({ site, fetchFields: replayFields(run.saved) });
    let blocks = 0;
    for (let n = 0; n < run.trees.length; n++) blocks = Math.max(blocks, (await s.read(run.trees[n], n)).blockCount);
    const c = s.counts(), f = s.result().feed, old = await runM0(run);
    const noAuthor = s.result().kept.filter((p) => !p.author).length, noLink = s.result().kept.filter((p) => !p.link).length;
    rows.push({ site, layer: `${f.layer}:${f.container}`, blocks, screens: run.trees.length, ...c, noAuthor, noLink, m0: old.kept.length, saved: run.saved.items.length });
  }
  return rows;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const rows = await baseline();
  const cols = ['site', 'layer', 'screens', 'blocks', 'kept', 'ads', 'dropped_social', 'dropped_notfollowed', 'dropped_offcolumn', 'dropped_unlabelled', 'noAuthor', 'noLink', 'm0', 'saved'];
  const head = { site: 'site', layer: 'layer:container', screens: 'screens', blocks: 'blocks(max/screen)', kept: 'kept', ads: 'ads', dropped_social: 'social', dropped_notfollowed: 'notfollowed', dropped_offcolumn: 'offcolumn', dropped_unlabelled: 'unlabelled', noAuthor: 'kept w/o author', noLink: 'kept w/o link', m0: 'm0 kept', saved: 'saved items' };
  const w = Object.fromEntries(cols.map((k) => [k, Math.max(head[k].length, ...rows.map((r) => String(r.missing ? (k === 'site' ? r.site + ' (fixture missing)' : '') : r[k] ?? '').length))]));
  const line = (r) => cols.map((k) => String(r[k] ?? '').padEnd(w[k])).join('  ');
  console.log(line(head));
  for (const r of rows) console.log(line(r.missing ? { site: r.site + ' (fixture missing)' } : r));
}
