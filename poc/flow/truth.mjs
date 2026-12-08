// The TRUE score of a candidate: what the judge is measured against. Never used by the self-check or the picker.
//   DEV pages: the site's own RSS is the teacher (survey.mjs scorePosts). Golden pages: the first posts of the accepted reference
//   (fixtures/reference/2026-12-08/feed.md). true = recall x mean of the field rates that apply (both in 0..1).
//   Caveat: the reference IS the current pipeline's accepted output, so on golden pages it favours the current reader by construction.
import fs from 'node:fs';
import path from 'node:path';
import { FIX } from '../../ext/test/helpers.mjs';
import { scorePosts, feedItems, normUrl } from '../../ext/test/survey.mjs';

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const rate = (pair) => (pair && pair[1] ? pair[0] / pair[1] : null);
const normT = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ---- DEV: RSS as teacher
export function devItems(srcDir) {
  const f = path.join(srcDir, 'feed.xml');
  if (!fs.existsSync(f)) return null;
  const seen = new Set();
  return feedItems(fs.readFileSync(f, 'utf8')).filter((it) => { const k = normUrl(it.link); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}
// -> { true, recall, rates } | null when there is no feed or no feed item is visible on the page
export function trueDev(posts, items, html, base) {
  if (!items) return null;
  const s = scorePosts(posts, items, html, base);
  if (!s.visible) return null;
  const r = { title: rate(s.fields.title), text: rate(s.fields.textCover), link: rate(s.fields.linkLoose), pic: rate(s.fields.picReal), author: rate(s.fields.author) };
  const rates = Object.values(r).filter((x) => x !== null);
  return { true: s.recall * (mean(rates) ?? 0), recall: s.recall, rates: r };
}

// ---- golden: the accepted reference
export function refBlocks() {
  const md = fs.readFileSync(path.join(FIX, 'reference', '2026-12-08', 'feed.md'), 'utf8'), out = {};
  for (const sec of md.split(/\n(?=# \S+ — )/)) {
    const m = sec.match(/^# (\S+) — /); if (!m) continue;
    out[m[1]] = sec.slice(sec.indexOf('\n') + 1).trim().split('\n\n---\n\n').map((b) => {
      const lines = b.trim().split('\n\n'), head = lines.shift().replace(/^## /, '');
      const link = (b.match(/\[(?:Original|Author)\]\(([^)]+)\)/) || [])[1] || null;
      const pics = [...b.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].length;
      const text = lines.filter((l) => !/^\[?!\[|^\[(?:Original|Author|Discussion)\]/.test(l)).join('\n');
      return { author: /^Unknown/.test(head) ? null : head.split(' · ')[0], text, pics, link };
    });
  }
  return out;
}
export function trueGolden(posts, blocks) {
  if (!blocks || !blocks.length) return null;
  let m = 0; const ok = { author: [0, 0], link: [0, 0], text: [0, 0], pic: [0, 0] };
  const t = (k, y) => { ok[k][1]++; if (y) ok[k][0]++; };
  for (const b of blocks) {
    const first = normT(b.text.split('\n')[0]).slice(0, 40);
    const p = posts.find((x) => b.link && x.link === b.link) || posts.find((x) => first && normT(x.text).includes(first));
    if (!p) continue;
    m++;
    if (b.author) { const a = normT(p.author), r = normT(b.author); t('author', !!a && (a === r || a.includes(r) || r.includes(a))); }
    t('text', normT(p.text).includes(normT(b.text.split('\n')[0]).slice(0, 60)));
    t('pic', p.images.length + p.videos.length >= b.pics);
    if (b.link) t('link', p.link === b.link);
  }
  const recall = m / blocks.length;
  const r = { author: rate(ok.author), link: rate(ok.link), text: rate(ok.text), pic: rate(ok.pic) };
  const rates = Object.values(r).filter((x) => x !== null);
  return { true: recall * (mean(rates) ?? 0), recall, rates: r };
}
