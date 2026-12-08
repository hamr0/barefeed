// M0 extractor test bench (barebrowse, headless Firefox with copied cookies). One generic extractor, three sites,
// no per-site selectors. The extractor itself lives in extract.mjs (shared with the in-browser extension, ext/).
// Usage: node run.mjs <reddit|x|linkedin>   (one site per run, one page load per attempt)
// Hardcoded values (URLs, scroll count, viewport) are intentional: this is a POC.

import { connect } from 'barebrowse';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTree, walk, IN_PAGE, scrollFeedInPage, extractScreen as extractShared, finalize, createSession } from './extract.mjs';

export { imageKey, dedupeImages } from './extract.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITES = {
  reddit: { url: 'https://www.reddit.com/', sort: /^(best|hot|sort.*)$/i, newest: /^new$/i },  // logged-in Home, sort control -> New
  x: { url: 'https://x.com/home', tab: /^Following$/ },                 // Following tab
  linkedin: { url: 'https://www.linkedin.com/feed/', sort: /feed view/i, newest: /recent/i },
};
const SCREENS = 3;               // scroll 3 screens (4 views: top + 3 scrolls)
const VIEWPORT = '1280x900';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


async function extractScreen(page, site, screenNo, outDir, session) {
  const tree = await page.snapshot({ mode: 'read' });
  fs.writeFileSync(path.join(outDir, `tree-screen${screenNo}.txt`), tree);
  const fetchMeta = async (reqs) => JSON.parse(await page.bidi.evaluate(page.context, `JSON.stringify((${IN_PAGE})(${JSON.stringify(reqs)}))`, false));
  return extractShared(tree, fetchMeta, site, screenNo, session);
}

// scrolls the nearest scrollable ancestor of the block with this ref (window if none); returns its scroll offset
const scrollFeed = (page, ref, px) => page.bidi.evaluate(page.context, `(${scrollFeedInPage.toString()})(${JSON.stringify(ref)}, ${px})`, false);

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

    const session = createSession();
    let all = [];
    const perScreen = [];
    let anchorRef = null;
    const vh = await page.bidi.evaluate(page.context, 'window.innerHeight', false); // the VIEWPORT option is not honoured by this Firefox launch (screenshots are 1366x682)
    facts.viewport_inner = await page.bidi.evaluate(page.context, 'innerWidth + "x" + innerHeight', false);
    for (let s = 0; s <= SCREENS; s++) {
      let y = 0;
      if (s > 0) { y = await scrollFeed(page, anchorRef, Math.round(vh * 0.9)); await sleep(3000); }
      fs.writeFileSync(path.join(outDir, `screen${s}.png`), Buffer.from(await page.screenshot(), 'base64'));
      const r = await extractScreen(page, site, s, outDir, session);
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
    const { kept, ads, feed, dropped_offcolumn, dropped_unlabelled, dropped_social, dropped_notfollowed } = finalize(all, session);
    if (facts.subscriptions_readable) {
      const subs = new Set(JSON.parse(fs.readFileSync(path.join(outDir, 'subscriptions.json'))));
      const sr = kept.map((i) => (i.link || '').match(/\/r\/([^/]+)\//)?.[1]?.toLowerCase());
      facts.items_in_subscribed_subreddit = sr.filter((x) => x && subs.has(x)).length;
      facts.items_in_other_subreddit = sr.filter((x) => x && !subs.has(x)).length;
    }
    const out = { site, extracted_at: new Date().toISOString(), dropped_ads: ads.length, dropped_ad_markers: ads.map((a) => ({ screen: a.screen, marker: a.ad, author: a.author })), facts, perScreen, feed, dropped_offcolumn, dropped_unlabelled, dropped_social, dropped_notfollowed, items: kept };
    fs.writeFileSync(path.join(outDir, 'items.json'), JSON.stringify(out, null, 2));
    const miss = (f) => kept.filter((i) => (Array.isArray(f(i)) ? !f(i).length : !f(i))).length;
    console.log(JSON.stringify({ site, items: kept.length, dropped_ads: ads.length, missing_author: miss((i) => i.author), missing_time_exact: miss((i) => i.time), missing_time_any: miss((i) => i.time || i.time_text), missing_link: miss((i) => i.link), missing_image: miss((i) => i.images), perScreen, facts }, null, 1));
  } finally { await page.close(); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
