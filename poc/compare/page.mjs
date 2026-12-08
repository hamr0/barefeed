// Run the comparison reader's page side over a saved page: the items a finder already found (route 4: the DOM-shape finder's
// top candidate; route 3: the tree finder's kept blocks, by their data-bb-ref) -> parts + page-wide control counts.
import { findShape } from '../../ext/lib/extract/shape.mjs';
import { runInPage } from '../../ext/test/page.mjs';
import { readParts, controlCounts } from './parts.mjs';

export function readPartsOf(html, base, { route, refs = [] }) {
  const groups = route === 4
    ? `(() => { const c = (${findShape})(document, {}); return c[0] ? c[0].groups : []; })()`
    : `${JSON.stringify(refs)}.map((r) => [document.querySelector('[data-bb-ref="' + r + '"]')]).filter((g) => g[0])`;
  // record alignment on the item boundary: when most items have no heading inside but most are directly preceded by a heading
  // sibling (LWN, Slashdot: the headline sits next to the item box), that heading belongs to the item
  const extend = `((groups) => { const H = 'h1,h2,h3,h4,h5,h6,[role="heading"]'; const own = groups.map((g) => g.some((e) => e.matches(H) || e.querySelector(H))); const lead = groups.map((g) => { const p = g[0].previousElementSibling; return p && (p.matches(H) || (p.querySelector(H) && p.textContent.trim().length < 300)) ? p : null; }); const k = (a) => a.filter(Boolean).length; if (groups.length >= 3 && k(own) < 0.4 * groups.length && k(lead) >= 0.6 * groups.length) return groups.map((g, i) => (lead[i] ? [lead[i], ...g] : g)); return groups; })`;
  return runInPage(html, `({ parts: (${readParts})(${extend}(${groups}), { base: ${JSON.stringify(base)} }), counts: (${controlCounts})() })`, { base });
}
