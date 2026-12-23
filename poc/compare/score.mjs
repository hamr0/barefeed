// Scoring shared by the DEV run and the golden run: the survey's RSS scorer (ext/test/survey.mjs scorePosts) plus the catalogue's
// failure-kind detectors (kinds.mjs) and the quality floor. Thresholds below were fixed before the first run (pre).
import fs from 'node:fs';
import { scorePosts, feedItems, normUrl } from '../../ext/test/survey.mjs';
import { imageKey } from '../../ext/lib/extract/fields.mjs';
import { KINDS, siteCtx } from './kinds.mjs';

export const FLOOR = {
  clean: 0.9, leak: 0.05,        // text present with no chrome >= 90% of posts; chrome leak <= 5%
  media: 0.9, defect: 0.05,      // real media on >= 90% of posts that show media on the page; picture defects <= 5% of posts
  link: 0.9,                     // own link absolute https >= 90%
  count: 0.2,                    // post count vs repeated-controls count within +-20%
  recall: 0.7,                   // recall vs RSS >= 70%
  authorLabel: 0.05, authorWrong: 0.3,   // author: labels / categories <= 5% of authors; RSS-checked wrong <= 30%
};
const DEFECT_KINDS = ['pictures-variants', 'pictures-placeholder', 'video-as-picture', 'pictures-shared'];
const kind = (id) => KINDS.find((k) => k.id === id);

// RSS items of the site, once per page: the feed may list the same page several times (Discourse: one item per reply)
export function rssItems(xmlPath) {
  if (!fs.existsSync(xmlPath)) return null;
  const items = feedItems(fs.readFileSync(xmlPath, 'utf8'));
  const seen = new Set();
  return items.filter((it) => { const k = normUrl(it.link); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}

// posts + context -> { n, floor checks, per-field figures, kind hits }
//   ctx = { html, base, items (deduped RSS | null), parts (readParts result), conf (controls.confidence) }
export function evaluate(posts, ctx) {
  const n = posts.length;
  const score = ctx.items ? scorePosts(posts, ctx.items, ctx.html, ctx.base) : null;
  const sctx = siteCtx({ chosen: { posts, score }, url: ctx.base });
  const hits = {};
  for (const k of KINDS) { if (k.id === 'author-missing-shown') continue; hits[k.id] = posts.map((p) => !!k.test(p, sctx)); }
  const count = (arr) => arr.filter(Boolean).length;
  const big = ctx.bigKeys || (ctx.bigKeys = new Set(ctx.parts.bigPics.map(imageKey)));
  // text
  const present = posts.map((p) => p.text.trim().length > 0);
  const leak = hits['ui-text-leak'];
  const clean = posts.map((_, i) => present[i] && !leak[i]);
  // media
  const hasMedia = posts.map((p) => p.images.length + p.videos.length > 0);
  const notBig = posts.map((p) => [...p.images, ...p.videos.map((v) => v.poster)].some((u) => !big.has(imageKey(u))));
  const defect = posts.map((p, i) => DEFECT_KINDS.some((id) => hits[id][i]) || notBig[i]);
  const realMedia = posts.map((_, i) => hasMedia[i] && !defect[i]);
  const mediaShare = ctx.parts.items.filter((it) => it.probe.media).length / Math.max(1, ctx.parts.items.length);
  const videoShare = ctx.parts.items.filter((it) => it.probe.video).length / Math.max(1, ctx.parts.items.length);
  const expMedia = Math.round(mediaShare * n), expVideo = Math.round(videoShare * n);
  // links
  const abs = posts.map((p) => /^https:\/\//.test(p.link || ''));
  // authors
  const withAuthor = posts.filter((p) => p.author).length;
  const labels = count(hits['author-label']);
  const aF = score ? score.fields.author : [0, 0];
  const f = (k) => (score ? score.fields[k] : [0, 0]);
  const share = (a, b) => (b ? a / b : null);
  const check = (ok) => (ok === null ? 'n/a' : ok ? 'pass' : 'FAIL');
  const c = ctx.conf && ctx.conf.c;
  const authorWrong = score ? score.issues.filter((i) => i.kind === 'author-wrong').length : 0;
  const authorGiven = aF[1] - (score ? score.issues.filter((i) => i.kind === 'author-missing').length : 0);
  const checks = {
    text: check(n ? share(count(clean), n) >= FLOOR.clean && share(count(leak), n) <= FLOOR.leak : null),
    media: check(n ? (expMedia === 0 ? count(defect) <= FLOOR.defect * n : count(realMedia) >= FLOOR.media * expMedia && count(defect) <= FLOOR.defect * n) : null),
    link: check(n ? share(count(abs), n) >= FLOOR.link : null),
    count: check(c ? Math.abs(n - c) <= FLOOR.count * c : null),
    recall: check(score && score.visible ? score.recall >= FLOOR.recall : null),
    // v1 counted a missing author as wrong and flagged any author repeated >= 3 times as a label; both penalised a page that shows no
    // author. Now: wrong = RSS-checked authors we gave that differ (author-wrong); the label detector is used only where the RSS can not verify
    author: check(n ? (aF[1] ? authorWrong <= FLOOR.authorWrong * Math.max(1, authorGiven) : (withAuthor ? labels <= FLOOR.authorLabel * withAuthor : true)) : null),
  };
  const kindHits = Object.fromEntries(Object.entries(hits).map(([id, a]) => [id, count(a)]));
  const issueCounts = {};
  if (score) for (const i of score.issues) issueCounts[i.kind] = (issueCounts[i.kind] || 0) + 1;
  return {
    n, checks, kindHits, issueCounts,
    figures: {
      textPresent: count(present), chromeFree: count(clean), leak: count(leak), leakRate: n ? count(leak) / n : null,
      withMedia: count(hasMedia), realMedia: count(realMedia), expMedia, defect: count(defect), videos: posts.filter((p) => p.videos.length).length, expVideo,
      linkAbs: count(abs), withAuthor, authorLabels: labels, authorWrong, authorGiven, count: { c, ratio: c ? +(n / c).toFixed(2) : null },
      recall: score ? score.recall : null, matched: score ? score.matched : null, visible: score ? score.visible : null,
      title: f('title'), textCover: f('textCover'), linkLoose: f('linkLoose'), picReal: f('picReal'), author: aF,
    },
    score,
  };
}
