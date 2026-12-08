// M0 extractor test. One generic extractor, three sites, no per-site selectors.
// Usage: node run.mjs <reddit|x|linkedin>   (one site per run, one page load per attempt)
//
// Pipeline per screen:
//   1. barebrowse snapshot({mode:'read'}) -> pruned accessibility tree as text. Every kept
//      element is tagged data-bb-ref in the page (barebrowse ax-snapshot.js).
//   2. findBlocks(): parse the tree, find the parent whose children are the most
//      "substantial" siblings (same idea as data.js R1-R3: repeated siblings) = post blocks.
//   3. isAd(): drop blocks carrying a Promoted/Sponsored/Ad/... marker in a short node name.
//   4. IN_PAGE: map each block's ref back to its DOM element and read what the tree drops
//      (image src, <time datetime>, permalink, author).
// Hardcoded values (URLs, scroll count, viewport) are intentional: this is a POC.

import { connect } from 'barebrowse';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITES = {
  reddit: { url: 'https://www.reddit.com/', sort: /^(best|hot|sort.*)$/i, newest: /^new$/i },  // logged-in Home, sort control -> New
  x: { url: 'https://x.com/home', tab: /^Following$/ },                 // Following tab
  linkedin: { url: 'https://www.linkedin.com/feed/', sort: /feed view/i, newest: /recent/i },
};
const SCREENS = 3;               // scroll 3 screens (4 views: top + 3 scrolls)
const VIEWPORT = '1280x900';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- tree parsing (text of snapshot -> nodes) ----------
function parseTree(text) {
  const root = { role: 'root', name: '', ref: null, children: [], depth: -1 };
  const stack = [root];
  for (const line of text.split('\n')) {
    const m = line.match(/^(\s*)- (\S+)(?: "((?:[^"\\]|\\.)*)")?.*?(?:\[ref=(\d+)\])?\s*$/);
    if (!m) continue;
    const depth = m[1].length / 2;
    const node = { role: m[2], name: (m[3] || '').replace(/\\"/g, '"'), ref: m[4] || null, children: [], depth };
    while (stack[stack.length - 1].depth >= depth) stack.pop();
    node.parent = stack[stack.length - 1];
    node.parent.children.push(node);
    stack.push(node);
  }
  return root;
}
const walk = (n, fn) => { fn(n); n.children.forEach((c) => walk(c, fn)); };
const textOf = (n) => { const t = []; walk(n, (x) => { if (x.role === 'StaticText' && x.name) t.push(x.name); }); return t.join(' ').replace(/\s+/g, ' ').trim(); };
const hasLink = (n) => { let f = false; walk(n, (x) => { if (x.role === 'link') f = true; }); return f; };

// ---------- block finder: parent with the most substantial sibling children ----------
const substantial = (n) => n.ref && textOf(n).length >= 40 && hasLink(n);
function findBlocks(root) {
  // score = how much post-sized text the parent's substantial children carry (a feed beats a sidebar list)
  let best = null;
  walk(root, (p) => {
    if (p.role === 'StaticText') return;
    const kids = p.children.filter(substantial);
    if (kids.length < 3) return;
    const score = kids.reduce((s, k) => s + Math.min(textOf(k).length, 1000), 0);
    if (!best || score > best.score || (score === best.score && p.depth > best.p.depth)) best = { p, kids, score };
  });
  return { kids: best ? best.kids : [] };
}

// ---------- ad / suggested marker (English + Dutch). Matches a SHORT node name only, never body text ----------
const AD_RE = /^(promoted( by .{1,40})?|sponsored|ad|advertisement:?.*|advertentie|gesponsord|gesponsorde.*|gepromoot|promotie|suggested( for you)?|voorgesteld( voor je| voor jou)?|aanbevolen( voor je)?|reclame|view sponsored content|who to follow|wie je kunt volgen)$/i;
function adMarker(block) {
  let hit = null;
  walk(block, (x) => {
    if (hit || !x.name) return;
    const n = x.name.replace(/\s+/g, ' ').trim();
    if ((n.length <= 60 || /^advertisement/i.test(n)) && AD_RE.test(n)) hit = n.slice(0, 40);
  });
  return hit;
}

// ---------- in-page pass (runs inside the page; no closures) ----------
const IN_PAGE = `(refs) => {
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return null; } };
  const bestSrcset = (s) => { let best = null, bw = -1;
    for (const part of s.split(',')) { const [u, d] = part.trim().split(/\\s+/); const w = parseFloat(d) || 1; if (u && w >= bw) { best = u; bw = w; } }
    return best; };
  const imgUrl = (i) => {
    const ss = i.getAttribute('srcset') || i.getAttribute('data-srcset');
    if (ss) { const b = bestSrcset(ss); if (b) return b; }
    return i.getAttribute('data-src') || i.getAttribute('data-delayed-url') || i.getAttribute('data-lazy-src') || i.currentSrc || i.getAttribute('src');
  };
  const small = (i) => {
    const r = i.getBoundingClientRect();
    const w = r.width || +i.getAttribute('width') || i.naturalWidth || 0, h = r.height || +i.getAttribute('height') || i.naturalHeight || 0;
    if (w && h && (w < 90 || h < 90)) return true;           // avatar / icon / 1x1
    const alt = (i.alt || '') + ' ' + (i.className || '') + ' ' + (i.getAttribute('src') || '');
    if (/avatar|profile[- ]?(photo|picture|image)|emoji|icon|logo|pixel|spacer/i.test(alt)) return true;
    const cs = getComputedStyle(i); if (cs.borderRadius && /50%/.test(cs.borderRadius) && w < 130) return true;
    return false;
  };
  const out = [];
  for (const ref of refs) {
    const el = document.querySelector('[data-bb-ref="' + ref + '"]');
    if (!el) { out.push({ ref, missing: true }); continue; }
    // images
    const imgs = [];
    for (const i of el.querySelectorAll('img')) { if (small(i)) continue; const u = abs(imgUrl(i)); if (u && !u.startsWith('data:') && !imgs.includes(u)) imgs.push(u); }
    // video stills: any element with a poster-ish attribute (custom players), plus <video> without poster -> nearest <img> in its parent
    const posters = [];
    const addPoster = (raw) => { const u = raw && abs(raw); if (u && !u.startsWith('data:') && !posters.includes(u)) posters.push(u); };
    for (const e of el.querySelectorAll('[poster],[data-poster],[data-poster-url],[preview],[preview-url],[data-preview]')) {
      for (const a of ['poster', 'data-poster', 'data-poster-url', 'preview', 'preview-url', 'data-preview']) { const v = e.getAttribute(a); if (v && /^(https?:)?\\/|^https?:/i.test(v)) { addPoster(v); break; } }
    }
    for (const v of el.querySelectorAll('video:not([poster])')) { const i = v.parentElement && v.parentElement.querySelector('img'); if (i && !small(i)) addPoster(imgUrl(i)); }
    // time
    let time = null, timeEl = el.querySelector('time[datetime]');
    if (timeEl) time = timeEl.getAttribute('datetime');
    if (!time) for (const e of [el, ...el.querySelectorAll('*')]) {
      for (const a of e.getAttributeNames()) if (/^(datetime|created|timestamp|created-timestamp|data-timestamp)$/i.test(a)) { time = e.getAttribute(a); break; }
      if (time) break;
    }
    if (!time) for (const e of el.querySelectorAll('[aria-label],[title]')) {
      const v = e.getAttribute('aria-label') || e.getAttribute('title');
      if (v && v.length < 80 && /\\d{4}/.test(v) && !isNaN(Date.parse(v.replace(/ at /, ' ')))) { time = new Date(Date.parse(v.replace(/ at /, ' '))).toISOString(); break; }
    }
    // permalink: anchor wrapping <time>, else 'permalink' attribute, else post-ish href, else first long-text anchor
    let link = null;
    const ta = timeEl && timeEl.closest('a[href]'); if (ta) link = abs(ta.getAttribute('href'));
    if (!link) for (const e of [el, ...el.querySelectorAll('[permalink],[content-href]')]) { const v = e.getAttribute('permalink') || e.getAttribute('content-href'); if (v) { link = abs(v); break; } }
    const anchors = [...el.querySelectorAll('a[href]')].filter((a) => !a.getAttribute('href').startsWith('#') && !a.getAttribute('href').startsWith('javascript'));
    if (!link) { const a = anchors.find((a) => /\\/(status|comments|posts?|update|activity|article|story|p)\\//i.test(a.getAttribute('href'))); if (a) link = abs(a.getAttribute('href')); }
    // author
    let author = el.getAttribute('author') || (el.querySelector('[author]') || {getAttribute(){return null;}}).getAttribute('author') || null;
    if (!author) { const a = el.querySelector('[rel~=author],[itemprop=author]'); if (a) author = (a.textContent || '').trim(); }
    if (!author) { const a = anchors.find((a) => { const t = (a.textContent || '').trim(); return t && t.length < 60 && a.href !== link && !/^#/.test(t) && !/^(\\d|View |Open |Hide |Skip )/.test(t); }); if (a) author = (a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\\s+/g, ' '); }
    let authorHref = null;
    { const aa = anchors.find((a) => /\\/(in|company|school|user|u|channel)\\/[^/]+/i.test(a.getAttribute('href')) || (author && (a.textContent || '').replace(/\\s+/g, ' ').trim().startsWith(author))); if (aa) authorHref = abs(aa.getAttribute('href')); }
    let dbg = null;
    if (!link) {
      const hrefs = anchors.slice(0, 15).map((a) => { try { const u = new URL(a.href); return u.pathname.slice(0, 60); } catch { return null; } });
      const urns = new Set();
      for (const e of [el, ...el.querySelectorAll('*')]) for (const a of e.getAttributeNames()) { const v = e.getAttribute(a) || ''; const m = v.match(/urn:[a-z]+:[a-zA-Z]+:\d+/); if (m) urns.add(a + '=' + m[0]); }
      dbg = { hrefs, urns: [...urns].slice(0, 5) };
    }
    const r0 = el.getBoundingClientRect();
    out.push({ ref, images: imgs, posters, time, link, authorHref, author, y: Math.round(r0.top + scrollY), h: Math.round(r0.height), dbg });
  }
  return out;
}`;

// Picture identity: trailing id token of the filename (no extension, size or query params) plus its directory,
// so preview.redd.it/<slug>-v0-<id>.jpg?width=.. and i.redd.it/<id>.jpg collide, while LinkedIn document pages
// (.../feedshare-document-images_480/<x>/1/<n>, .../2/<n>) keep distinct directories and stay apart.
export function imageKey(u) {
  let x; try { x = new URL(u); } catch { return u; }
  const parts = x.pathname.split('/').filter(Boolean);
  const file = (parts.pop() || '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
  const token = file.split('-').pop();
  return token.length >= 8 ? parts.join('/') + '|' + token : x.host + x.pathname;   // short/odd names: fall back to full path
}
// Keep one URL per identity; prefer the one with no query (original), then the fewest query params, then first seen.
export function dedupeImages(urls) {
  const best = new Map();
  for (const u of urls) {
    const k = imageKey(u), n = [...new URL(u).searchParams].length;
    const cur = best.get(k);
    if (!cur || n < cur.n) best.set(k, { u, n });
  }
  return [...best.values()].map((b) => b.u);
}

// relative time text ("5h •", "1 min. ago", "2d") -> {text, approx ISO}. Approximate by nature; kept apart from exact `time`.
const UNIT = { s: 1, m: 60, min: 60, h: 3600, u: 3600, uur: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000 };
function relTime(block) {
  let hit = null;
  walk(block, (n) => {
    if (hit || n.role !== 'StaticText') return;
    const m = n.name.trim().match(/^(\d+)\s*(s|min|m|h|uur|u|d|w|mo|y)\b\.?\s*(ago|geleden|•)?/i);
    if (m && n.name.trim().length < 20) hit = { text: n.name.trim(), approx: new Date(Date.now() - Number(m[1]) * UNIT[m[2].toLowerCase()] * 1000).toISOString() };
  });
  return hit;
}

function itemText(block, author) {
  // StaticText leaves not inside a button; drop author echo, counters, relative-times, markers
  const parts = [];
  const rec = (n, inBtn) => {
    if (n.role === 'StaticText') {
      const t = n.name.replace(/\s+/g, ' ').trim();
      if (!inBtn && !/^Item \d+ of \d+$/.test(t) && t.length > 1 && !/^[\d.,kKM]+$/.test(t) && !/^\d+\s*(s|m|h|d|w|mo|y|min\.?|uur|u)\b.*(•|ago|geleden)?$/i.test(t) && t !== author && !/^(r\/|u\/)\S+$/.test(t) && !AD_RE.test(t)) parts.push(t);
      return;
    }
    n.children.forEach((c) => rec(c, inBtn || n.role === 'button' || (n.role === 'link' && author && n.name.startsWith(author)) || (n.role === 'link' && /^\d/.test(n.name))));
  };
  rec(block, false);
  return parts.join('\n');
}

async function extractScreen(page, site, screenNo, outDir, seen) {
  const tree = await page.snapshot({ mode: 'read' });
  fs.writeFileSync(path.join(outDir, `tree-screen${screenNo}.txt`), tree);
  const root = parseTree(tree);
  const { kids: blocks } = findBlocks(root);
  const fresh = blocks.filter((b) => !seen.has(b.ref));
  const meta = JSON.parse(await page.bidi.evaluate(page.context, `JSON.stringify((${IN_PAGE})(${JSON.stringify(fresh.map((b) => b.ref))}))`, false));
  const items = [];
  fresh.forEach((b, i) => {
    seen.add(b.ref);
    const m = meta[i];
    const ad = adMarker(b);
    // video stills move out of images into videos[{poster, link}]; link = the item's link back to the original
    const link = m.link || m.authorHref || null;
    const posters = dedupeImages(m.posters || []);
    const pk = new Set(posters.map(imageKey));
    const images = dedupeImages(m.images || []).filter((u) => !pk.has(imageKey(u)));
    items.push({
      ref: b.ref, screen: screenNo, ad,
      author: m.author || null,
      text: itemText(b, m.author),
      images,
      videos: posters.map((poster) => ({ poster, link })),
      link,
      link_kind: m.link ? 'post' : m.authorHref ? 'author' : null,
      time: m.time || null,
      y: m.y, h: m.h, dbg: m.dbg,
      time_text: relTime(b),
      source: site,
      _fallbackText: textOf(b).slice(0, 200),
    });
  });
  return { items, blockCount: blocks.length, anchorRef: blocks[0]?.ref };
}

// scrolls the nearest scrollable ancestor of the block with this ref (window if none); returns its scroll offset
async function scrollFeed(page, ref, px) {
  return page.bidi.evaluate(page.context, `(() => {
    let e = document.querySelector('[data-bb-ref="${ref}"]');
    while (e && e !== document.body && e !== document.documentElement) {
      const cs = getComputedStyle(e);
      if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 20) { e.scrollBy(0, ${px}); return Math.round(e.scrollTop) + ':container'; }
      e = e.parentElement;
    }
    window.scrollBy(0, ${px}); return Math.round(window.scrollY) + ':window';
  })()`, false);
}

async function clickByName(page, re, roleRe = /^(button|link|tab|menuitem|option|radio)$/) {
  const root = parseTree(await page.snapshot({ mode: 'act' }));
  let hit = null;
  walk(root, (n) => { if (!hit && n.ref && roleRe.test(n.role) && re.test(n.name.trim())) hit = n; });
  if (!hit) return null;
  await page.click(hit.ref);
  await sleep(2500);
  return hit.name;
}

async function main() {
  const site = process.argv[2];
  const cfg = SITES[site];
  if (!cfg) { console.error('usage: node run.mjs <reddit|x|linkedin>'); process.exit(2); }
  const outDir = path.join(HERE, 'out', site);
  fs.mkdirSync(outDir, { recursive: true });
  const facts = {};
  const page = await connect({ engine: 'firefox', mode: 'hybrid', viewport: VIEWPORT });
  try {
    // barebrowse reads the user's own Firefox cookies for this host (scopedCookiesForUrl); values never leave it.
    const injected = await page.injectCookies(cfg.url, { browser: 'firefox' });
    facts.cookies_injected = injected;
    if (!injected) { console.log(`${site}: no cookies for this host in the Firefox profile -> not logged in, stopping this site.`); return; }
    const nav = await page.goto(cfg.url);
    facts.nav = nav;
    await sleep(6000);
    if (cfg.tab) facts.clicked_tab = await clickByName(page, cfg.tab);
    if (cfg.sort) {
      facts.sort_control = await clickByName(page, cfg.sort);
      if (facts.sort_control) facts.sort_choice = await clickByName(page, cfg.newest);
      await sleep(6000);
    }
    // logged-in check: a logged-out page offers Log in / Sign up links
    const loggedOutNames = [];
    walk(parseTree(await page.snapshot({ mode: 'act' })), (n) => { if (/^(link|button)$/.test(n.role) && /^(log ?in|sign ?in|sign ?up|join now|inloggen|aanmelden)$/i.test(n.name.trim())) loggedOutNames.push(n.name.trim()); });
    facts.logged_out_markers = [...new Set(loggedOutNames)];
    facts.logged_in = loggedOutNames.length === 0;
    facts.page_text_mentions_sort = await page.bidi.evaluate(page.context, `String((document.body.innerText.match(/.{0,30}(sort by|sorteer|feed view).{0,40}/i)||['none'])[0])`, false);
    facts.final_url = await page.bidi.evaluate(page.context, 'location.href', false);

    const seen = new Set();
    let all = [];
    const perScreen = [];
    let anchorRef = null;
    const vh = await page.bidi.evaluate(page.context, 'window.innerHeight', false); // the VIEWPORT option is not honoured by this Firefox launch (screenshots are 1366x682)
    facts.viewport_inner = await page.bidi.evaluate(page.context, 'innerWidth + "x" + innerHeight', false);
    for (let s = 0; s <= SCREENS; s++) {
      let y = 0;
      if (s > 0) { y = await scrollFeed(page, anchorRef, Math.round(vh * 0.9)); await sleep(3000); }
      fs.writeFileSync(path.join(outDir, `screen${s}.png`), Buffer.from(await page.screenshot(), 'base64'));
      const r = await extractScreen(page, site, s, outDir, seen);
      if (r.anchorRef) anchorRef = r.anchorRef;
      perScreen.push({ screen: s, scrollY: y, blocks_in_tree: r.blockCount, new_blocks: r.items.length });
      all = all.concat(r.items);
    }
    if (site === 'reddit' && facts.logged_in) {
      // one extra page load: the user's subscribed communities, to compare against what Home/New showed
      await page.goto('https://www.reddit.com/subreddits/mine/');
      await sleep(5000);
      const names = new Set();
      walk(parseTree(await page.snapshot({ mode: 'read' })), (n) => { const m = n.role === 'link' && n.name.match(/^r\/([A-Za-z0-9_]+)$/); if (m) names.add(m[1].toLowerCase()); });
      fs.writeFileSync(path.join(outDir, 'subscriptions.json'), JSON.stringify([...names], null, 1));
      facts.subscriptions_readable = names.size;
    }
    const ads = all.filter((i) => i.ad);
    const kept = all.filter((i) => !i.ad).map(({ ad, _fallbackText, ...rest }) => ({ ...rest, text: rest.text || _fallbackText }));
    if (facts.subscriptions_readable) {
      const subs = new Set(JSON.parse(fs.readFileSync(path.join(outDir, 'subscriptions.json'))));
      const sr = kept.map((i) => (i.link || '').match(/\/r\/([^/]+)\//)?.[1]?.toLowerCase());
      facts.items_in_subscribed_subreddit = sr.filter((x) => x && subs.has(x)).length;
      facts.items_in_other_subreddit = sr.filter((x) => x && !subs.has(x)).length;
    }
    const out = { site, extracted_at: new Date().toISOString(), dropped_ads: ads.length, dropped_ad_markers: ads.map((a) => ({ screen: a.screen, marker: a.ad, author: a.author })), facts, perScreen, items: kept };
    fs.writeFileSync(path.join(outDir, 'items.json'), JSON.stringify(out, null, 2));
    const miss = (f) => kept.filter((i) => (Array.isArray(f(i)) ? !f(i).length : !f(i))).length;
    console.log(JSON.stringify({ site, items: kept.length, dropped_ads: ads.length, missing_author: miss((i) => i.author), missing_time_exact: miss((i) => i.time), missing_time_any: miss((i) => i.time || i.time_text), missing_link: miss((i) => i.link), missing_image: miss((i) => i.images), perScreen, facts }, null, 1));
  } finally { await page.close(); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
