// Load a capture file and run the whole flow over it, plus the true scores of every candidate. Shared by calibrate.mjs and simulate.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { FIX } from '../../ext/test/helpers.mjs';
import { INPUTS, pageSources } from './capture.mjs';
import { scoreAll, decide, wholePick, fieldPick } from './pick.mjs';
import { trueDev, trueGolden, devItems, refBlocks } from './truth.mjs';

const REF = (() => { try { return refBlocks(); } catch { return {}; } })();
export const loadInput = (group, site) => JSON.parse(fs.readFileSync(path.join(INPUTS, `${group}-${site}.json`), 'utf8'));
export const sources = () => pageSources();
const htmlOf = (src) => fs.readFileSync(path.join(src.dir, 'page.html'), 'utf8');

// -> true score function for a page: posts -> { true, recall, rates } | null, and what the teacher is
export function truthOf(src, input) {
  if (src.group === 'dev') {
    const items = devItems(src.dir);
    if (!items) return { teacher: 'none', fn: () => null };
    const html = htmlOf(src);
    return { teacher: 'rss', fn: (posts) => trueDev(posts, items, html, input.base) };
  }
  return { teacher: 'golden reference', fn: (posts) => trueGolden(posts, REF[src.site]) };
}

export function analyze(src, { useFeed = false, input = loadInput(src.group, src.site) } = {}) {
  const drop = ((process.env.FLOW_WHATIF || '').match(/drop=([\w+]+)/) || [, ''])[1].split('+').filter(Boolean);   // exploratory what-if only
  if (drop.length) input = { ...input, cands: Object.fromEntries(Object.entries(input.cands).filter(([id]) => !drop.includes(id))) };
  const scored = scoreAll(input, { useFeed });
  const truth = truthOf(src, input);
  for (const s of scored) s.truth = s.posts.length ? truth.fn(s.posts) : { true: 0, recall: 0, rates: {} };
  const whole = wholePick(scored), fp = fieldPick(scored);
  const decision = decide(input, scored, { useFeed });
  return { src, input, scored, whole, fp, decision, teacher: truth.teacher, truthFn: truth.fn };
}
void FIX;
