// Regression: new extractor vs M0 on the saved runs (Reddit, X, LinkedIn). Run: node ext/test/regress.mjs
// Compares (a) the saved items.json of the run, (b) m0/extract.mjs run on the same trees, with the page-side
// reading replayed from the run. Prints numbers per site and every difference.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as m0 from '../../m0/extract.mjs';
import { createFeedSession } from '../lib/extract/index.mjs';
import { loadRun, haveRun, replayFields } from './helpers.mjs';

export async function runNew(run, fetchFields = replayFields(run.saved)) {
  const s = createFeedSession({ site: run.site, fetchFields });
  const handedOut = [];
  for (let n = 0; n < run.trees.length; n++) handedOut.push(...(await s.read(run.trees[n], n)).posts);
  return { s, res: s.result(), handedOut };
}
export async function runM0(run) {
  const sess = m0.createSession(), all = [], f = replayFields(run.saved);
  for (let n = 0; n < run.trees.length; n++) all.push(...(await m0.extractScreen(run.trees[n], f, run.site, n, sess)).items);
  return m0.finalize(all, sess);
}
export const sig = (p) => JSON.stringify([p.ref, p.author, p.link, p.link_kind, p.time, p.text, p.images, (p.videos || []).map((v) => v.poster), p.time_text && p.time_text.text]);
// M0 kept a stand-alone age line ("5 hr. ago") in some post texts by mistake; the extractor drops it (approved
// 2026-12-23). Removed from the expected side only, so the line coming back in new output still fails.
const expected = (p) => p && { ...p, text: p.text.split('\n').filter((l) => !/^\d+ hr\. ago$/.test(l)).join('\n') };
export function diff(a, b) {   // expected posts, new posts -> list of differences (order matters)
  const out = [];
  if (a.length !== b.length) out.push(`count ${a.length} vs ${b.length}`);
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (!a[i] || !b[i] || sig(expected(a[i])) !== sig(b[i])) out.push(`#${i}: ${a[i] ? a[i].ref : '-'} vs ${b[i] ? b[i].ref : '-'}`);
  return out;
}
const COUNTERS = ['dropped_offcolumn', 'dropped_unlabelled', 'dropped_social', 'dropped_notfollowed'];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let bad = 0;
  for (const site of ['reddit', 'x', 'linkedin']) {
    if (!haveRun(site)) { console.log(site, 'fixture missing'); continue; }
    const run = loadRun(site);
    const { res, handedOut } = await runNew(run), old = await runM0(run);
    const vsSaved = diff(run.saved.items, res.kept), vsM0 = diff(old.kept, res.kept);
    const ctr = COUNTERS.map((k) => `${k.replace('dropped_', '')}=${res[k].length}/${old[k].length}/${run.saved[k]?.length ?? '-'}`).join(' ');
    console.log(`${site.padEnd(9)} saved=${run.saved.items.length} m0=${old.kept.length} new=${res.kept.length} handedOut=${handedOut.length} ads(new/m0/saved)=${res.ads.length}/${old.ads.length}/${run.saved.dropped_ads} ${ctr} feed=${res.feed.layer}:${res.feed.container}/${old.feed.layer}:${old.feed.container}`);
    for (const d of vsSaved) console.log('  vs saved:', d);
    for (const d of vsM0) console.log('  vs m0:', d);
    bad += vsSaved.length + vsM0.length;
  }
  console.log(bad ? `${bad} differences` : 'no differences');
  process.exitCode = bad ? 1 : 0;
}
