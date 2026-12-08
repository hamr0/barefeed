// One headless-Chromium run per saved page: (a) our page-side field reader on tree-finder refs, (b) the DOM-shape finder,
// (c) the same field reader on the DOM finder's item elements, plus raw facts about each item (anchors, text pieces, dates).
// ext/lib and poc/dom are imported unchanged; two source patches happen here, in the string that goes into the page:
//   - page-fields.mjs resolves links with location.href (file:// for a saved page) -> replaced by the site's real URL
//   - find-shape.mjs returns paths only -> its return gets a hidden `nodes` list so we can read the item elements
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { IN_PAGE } from '../../ext/lib/extract/page-fields.mjs';
import { findFeedByShape } from '../dom/find-shape.mjs';
import { FIX } from '../../ext/test/helpers.mjs';

const patch = (src, from, to) => { if (!src.includes(from)) throw new Error('patch anchor missing: ' + from); return src.split(from).join(to); };
const READER = patch(patch(IN_PAGE, 'location.href', '__BF.href'), 'location.origin', '__BF.origin');
const FINDER = patch(findFeedByShape.toString(), 'return kept.map((c) => ({', 'return kept.map((c) => ({ __nodes: c.items.map((i) => i.nodes),');

// Runs in the page. `readFields` = READER, `find` = FINDER. Returns JSON-able { fields, dom, shape }.
function probe(reqs, readFields, find, maxItems) {
  const shape = find(document);
  const top = shape[0];
  const abs = (u) => { try { return new URL(u, __BF.href).href; } catch { return null; } };
  const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const domReqs = [];
  const groups = top ? top.__nodes.slice(0, maxItems) : [];
  const treeFields = readFields(reqs);   // before the DOM items are tagged: some sites' item elements already carry a data-bb-ref
  groups.forEach((els, i) => {
    const ref = 'd' + i;
    let host = els[0];
    if (els.length > 1) {   // item = several sibling rows (Hacker News): read them together inside one wrapper
      host = document.createElement('div');
      host.style.cssText = 'position:absolute;top:0;left:0;width:900px;visibility:hidden';
      for (const e of els) host.appendChild(e.cloneNode(true));
      document.body.appendChild(host);
    }
    host.setAttribute('data-bb-ref', ref);
    domReqs.push({ ref, skip: null, host });
  });
  const blockId = new Map();
  const blockOf = (n) => {
    let p = n.parentElement;
    while (p && /^inline/.test(getComputedStyle(p).display)) p = p.parentElement;
    if (!blockId.has(p)) blockId.set(p, blockId.size);
    return blockId.get(p);
  };
  const facts = (host) => {
    const anchors = [...host.querySelectorAll('a[href]')].map((a) => ({ href: abs(a.getAttribute('href')), text: squash(a.textContent), heading: !!a.closest('h1,h2,h3,h4,[role=heading]'), title: a.getAttribute('title') || '', cls: String(a.className || '') }))
      .filter((a) => a.href && !/^(javascript:|#)/i.test(a.href) && !/^https?:\/\/[^/]+\/?#/.test(a.href));
    const segs = [];
    const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = squash(n.nodeValue);
      const p = n.parentElement;
      if (!t || !p || p.closest('script,style,noscript,template,button,svg,summary,details:not([open])') || !p.checkVisibility()) continue;
      segs.push({ t, b: blockOf(n) });
    }
    const dates = [...host.querySelectorAll('time,[title],[datetime]')].map((e) => ({ datetime: e.getAttribute('datetime') || '', title: e.getAttribute('title') || '', text: squash(e.textContent).slice(0, 40) }))
      .filter((d) => d.datetime || d.title || d.text);
    return { anchors, segs, dates: dates.slice(0, 30) };
  };
  const fields = treeFields.concat(readFields(domReqs.map(({ ref, skip }) => ({ ref, skip }))));
  const dom = domReqs.map((r) => facts(r.host));
  const info = shape.map((c) => ({ container: c.container, items: c.items, layout: c.layout, how: c.how, K: c.K, withLink: c.withLink, withTime: c.withTime, withImage: c.withImage }));
  return { fields, dom, shape: info };
}

// -> { fields: Map ref -> readFields result (tree refs and 'd<i>' DOM items), dom: [facts per DOM item], shape: [candidates] }
export function readPage(site, { base, refs = [], maxItems = 60, chromium = process.env.CHROMIUM || 'chromium-browser' }) {
  const origin = new URL(base).origin;
  // file:// pages carry no charset: declare UTF-8 or Chromium reads them as Latin-1
  const html = fs.readFileSync(path.join(FIX, site, 'page.html'), 'utf8').replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/^(\s*<!doctype[^>]*>)?/i, (m) => m + '<meta charset="utf-8">');
  const call = `(${probe.toString()})(${JSON.stringify(refs)}, ${READER}, ${FINDER}, ${maxItems})`;
  const script = `<script>(()=>{window.__BF=${JSON.stringify({ href: base, origin })};{const b=document.createElement('base');b.href=${JSON.stringify(base)};document.head.prepend(b);}let r;try{r=${call};}catch(e){r={error:String(e&&e.stack||e)};}` +
    `const p=document.createElement('pre');p.id='bf-out';p.textContent=btoa(unescape(encodeURIComponent(JSON.stringify(r))));document.documentElement.appendChild(p);})()</script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-comb-'));
  const file = path.join(dir, 'page.html');
  try {
    fs.writeFileSync(file, html.replace(/<\/body>(?![\s\S]*<\/body>)/i, script + '</body>') + (html.includes('</body>') ? '' : script));
    const dump = execFileSync(chromium, ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=1280,1000', '--virtual-time-budget=3000', '--dump-dom', 'file://' + file], { maxBuffer: 1 << 28, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 120000 });
    const m = dump.match(/<pre id="bf-out">([\s\S]*?)<\/pre>/);
    if (!m) throw new Error('no output from page');
    const r = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
    if (r.error) throw new Error(r.error.split('\n')[0]);
    return { fields: new Map(r.fields.map((f) => [f.ref, f])), dom: r.dom, shape: r.shape };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
