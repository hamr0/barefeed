// Repeated-controls check. A page that lists N posts repeats its per-post controls about N times ("Reply" x30,
// data-post-id x30, aria-label "Upvote" x40). Two uses:
//   confidence(items, counts): does the number of items the finder found agree with the count of the repeated controls?
//   flagItems(items): items that lack the controls most items have, or carry an ad label, are likely not posts.
// Thresholds fixed before the first DEV run (pre): common control = in >= 70% of items; agreement = within +-20%.
export const CTL = { common: 0.7, minItems: 5, minCommon: 3, lackShare: 0.8, agree: 0.2, near: [0.5, 1.5] };
const AD = /^T:(?:promoted|sponsored|ad|advertisement|advertentie|gesponsord|anzeige|werbung|paid partnership)$/i;

// presence of each control key in the items
function presence(items) {
  const m = new Map();
  for (const it of items) for (const k of new Set(it.ctl)) m.set(k, (m.get(k) || 0) + 1);
  return m;
}

export function flagItems(items) {
  const n = items.length;
  const flags = items.map((it) => (it.ctl.some((k) => AD.test(k)) ? 'ad-label' : null));
  if (n >= CTL.minItems) {
    const pres = presence(items);
    const common = [...pres].filter(([, c]) => c >= CTL.common * n).map(([k]) => k);
    if (common.length >= CTL.minCommon) {
      items.forEach((it, i) => {
        if (flags[i]) return;
        const have = new Set(it.ctl);
        const lack = common.filter((k) => !have.has(k)).length;
        if (lack >= CTL.lackShare * common.length) flags[i] = `lacks ${lack}/${common.length} controls`;
      });
    }
  }
  return { flags };
}

// counts = controlCounts() result [[key, count]]. -> { n, c, ratio, agree, candidates }
//   c = the count most item-level controls share (item-level: present in >= 70% of items, 0.5N..1.5N times on the page).
export function confidence(items, counts) {
  const n = items.length;
  if (n < CTL.minItems) return { n, c: null, ratio: null, agree: null, candidates: [] };
  const pres = presence(items), total = new Map(counts);
  const lvl = [...pres].filter(([k, p]) => p >= CTL.common * n && total.has(k) && total.get(k) >= CTL.near[0] * n && total.get(k) <= CTL.near[1] * n * 1.0001 + 0).map(([k]) => [k, total.get(k)]);
  const near = [...total].filter(([, c]) => c >= (1 - CTL.agree) * n && c <= (1 + CTL.agree) * n).map(([k, c]) => [k, c, pres.get(k) || 0]);
  if (!lvl.length) return { n, c: null, ratio: null, agree: false, candidates: near.slice(0, 5) };
  const byCount = new Map();
  for (const [, c] of lvl) byCount.set(c, (byCount.get(c) || 0) + 1);
  const c = [...byCount].sort((a, b) => b[1] - a[1] || Math.abs(a[0] - n) - Math.abs(b[0] - n))[0][0];
  return { n, c, ratio: +(n / c).toFixed(2), agree: Math.abs(n - c) <= CTL.agree * c, candidates: lvl.filter(([, k]) => k === c).slice(0, 5), nearPage: near.length };
}
