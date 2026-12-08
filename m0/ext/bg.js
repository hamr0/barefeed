// barefeed M0 test bench (temporary). Click the toolbar button on a feed page: scroll top + 3 screens, screenshot and
// extract each screen with the shared extractor, then save items.json + screen0..3.png to Downloads/barefeed-m0/<site>-<time>/.
// No cookies are read, no network requests are made, no site content is put into HTML.
import { prune } from './vendor/prune.js';
import { formatTree } from './vendor/aria.js';
import { extractScreen, finalize, scrollFeedInPage, inPage } from './vendor/extract.mjs';

const SCREENS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let running = false;

// scripting.executeScript, first frame's result
const exec = async (tabId, details) => (await browser.scripting.executeScript({ target: { tabId }, ...details }))[0]?.result;

// barebrowse's own in-page tree (vendor/ax-inpage.js, generated from ax-snapshot.js) -> prune -> format = the text run.mjs gets from snapshot({mode:'read'})
async function snapshot(tabId, st) {
  await exec(tabId, { func: (a) => { globalThis.__bfAX = a; }, args: [{ base: st.top, keep: st.keep }] });
  const raw = await exec(tabId, { files: ['vendor/ax-inpage.js'] });
  if (typeof raw !== 'string') throw new Error('in-page tree returned nothing (page not scriptable?)');
  const { tree, top } = JSON.parse(raw);
  st.top = top; st.keep = true;
  const pruned = prune(tree, { mode: 'read' });
  return pruned ? formatTree(pruned) : '';
}

const siteOf = (url) => { const p = new URL(url).hostname.replace(/^www\./, '').split('.'); return (p.length > 1 ? p[p.length - 2] : p[0]).replace(/[^a-z0-9-]/gi, '') || 'site'; };
const pending = new Map();   // download id -> blob url, revoked when the download ends
browser.downloads.onChanged.addListener((d) => {
  if (d.state && d.state.current !== 'in_progress' && pending.has(d.id)) { URL.revokeObjectURL(pending.get(d.id)); pending.delete(d.id); }
});
async function save(filename, blob) {
  const url = URL.createObjectURL(blob);
  const id = await browser.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' });
  pending.set(id, url);
}

async function runOnTab(tab) {
  const site = siteOf(tab.url);
  const dir = `barefeed-m0/${site}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const st = { top: 0, keep: false };
  const seen = new Set();
  const fetchMeta = (reqs) => exec(tab.id, { func: inPage, args: [reqs] });
  const vh = await exec(tab.id, { func: () => window.innerHeight });
  const facts = { final_url: tab.url, viewport_inner: await exec(tab.id, { func: () => innerWidth + 'x' + innerHeight }), engine: 'firefox-extension', scroll: [] };
  let all = [], anchorRef = null;
  const perScreen = [];
  for (let s = 0; s <= SCREENS; s++) {
    if (s > 0) { facts.scroll.push(await exec(tab.id, { func: scrollFeedInPage, args: [anchorRef, Math.round(vh * 0.9)] })); await sleep(3000); }
    const png = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const bytes = Uint8Array.from(atob(png.split(',')[1]), (c) => c.charCodeAt(0));
    await save(`${dir}/screen${s}.png`, new Blob([bytes], { type: 'image/png' }));
    const r = await extractScreen(await snapshot(tab.id, st), fetchMeta, site, s, seen);
    if (r.anchorRef) anchorRef = r.anchorRef;
    perScreen.push({ screen: s, blocks_in_tree: r.blockCount, new_blocks: r.items.length });
    all = all.concat(r.items);
  }
  const { kept, ads } = finalize(all);
  const out = { site, extracted_at: new Date().toISOString(), dropped_ads: ads.length, dropped_ad_markers: ads.map((a) => ({ screen: a.screen, marker: a.ad, author: a.author })), facts, perScreen, items: kept };
  await save(`${dir}/items.json`, new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
  return { dir, items: kept.length, ads: ads.length };
}

browser.action.onClicked.addListener(async (tab) => {
  if (running) return;
  running = true;
  const badge = (text, color, title) => { browser.action.setBadgeText({ text, tabId: tab.id }); browser.action.setBadgeBackgroundColor({ color, tabId: tab.id }); if (title) browser.action.setTitle({ title, tabId: tab.id }); };
  try {
    badge('...', '#666666', 'barefeed M0: running (about 15 seconds)');
    const r = await runOnTab(tab);
    badge(String(r.items), '#1a7f37', `barefeed M0: ${r.items} items, ${r.ads} ads dropped. Saved to Downloads/${r.dir}`);
  } catch (e) {
    console.error('barefeed M0', e);
    badge('ERR', '#b00020', 'barefeed M0 failed: ' + String(e && e.message || e).slice(0, 200));
  } finally { running = false; }
});
