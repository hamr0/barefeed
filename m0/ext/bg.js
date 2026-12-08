// barefeed M0 test bench (temporary). Click the toolbar button on a feed page: scroll top + 8 screens, screenshot and
// extract each screen with the shared extractor, then save items.json + screen0..8.png to Downloads/barefeed-m0/<site>-<time>/.
// No cookies are read, no network requests are made, no site content is put into HTML.
import { prune } from './vendor/prune.js';
import { formatTree } from './vendor/aria.js';
import { extractScreen, finalize, detectView, findViewSwitch, findSortTab, findMenuChoice, menuNamesSeen, clickRefInPage, clickMenuTextInPage, createSession, scrollFeedInPage, scrollTopInPage, inPage } from './vendor/extract.mjs';

const SCREENS = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
// reject if a browser call never settles, so a hung step names itself instead of wedging the run
const timed = (name, promise, ms = 20000) => {
  let t;
  const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`timeout in ${name}`)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
};
async function save(filename, blob) {
  const url = URL.createObjectURL(blob);
  const id = await timed(`download:${filename}`, browser.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' }));
  pending.set(id, url);
}

const running = new Map();   // tab id -> { step, screen, started } for every run in flight
const badge = (tabId, text, color, title) => { browser.action.setBadgeText({ text, tabId }); browser.action.setBadgeBackgroundColor({ color, tabId }); if (title) browser.action.setTitle({ title, tabId }); };

async function runOnTab(tab, ctx) {
  // every awaited browser call goes through step(): records the name (ctx.step) and times out
  const step = (name, promise, ms) => { ctx.step = name; return timed(name, promise, ms); };
  const site = siteOf(tab.url);
  const dir = `barefeed-m0/${site}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  let s = 0;
  try {
    const st = { top: 0, keep: false };
    const session = createSession();
    const fetchMeta = (reqs) => step(`screen${s}:meta`, exec(tab.id, { func: inPage, args: [reqs] }));
    const vh = await step('setup:viewport', exec(tab.id, { func: () => window.innerHeight }));
    const facts = { final_url: tab.url, viewport_inner: await step('setup:viewport-inner', exec(tab.id, { func: () => innerWidth + 'x' + innerHeight })), engine: 'firefox-extension', scroll: [] };
    let all = [], anchorRef = null;
    // after opening a menu: poll snapshots (items render late), then fall back to a deep in-page text search.
    // -> { ref, text, via, seen } ; via is 'snapshot' | 'text-search' | null; seen = menu names of the last snapshot
    const CHOICE_TEXT = '^(most recent|recent|newest|latest|nieuwste|meest recent|new|nieuw)( first| eerst)?$';
    const pickChoice = async (name) => {
      let seen = [];
      for (let i = 0; i < 4; i++) {
        await sleep(700);
        const mtree = await step(`${name}:snapshot`, snapshot(tab.id, st));
        const ref = findMenuChoice(mtree);
        seen = menuNamesSeen(mtree);
        if (ref) return { ref, via: 'snapshot', seen };
      }
      const text = await step(`${name}:text-search`, exec(tab.id, { func: clickMenuTextInPage, args: [CHOICE_TEXT] }));
      return text ? { text, via: 'text-search', seen } : { via: null, seen };
    };
    // switch to the chronological view first (clicks view controls only), then verify it stuck
    await step('view:scroll-top', exec(tab.id, { func: scrollTopInPage })); await sleep(1500);
    let vtree = await step('view:snapshot', snapshot(tab.id, st));
    let v = detectView(vtree);
    if (v && v.algorithmic) {
      const vs = { from: v.label, clicked: [], to: null, ok: false };
      facts.view_switch = vs;
      const click = (name, ref) => step(name, exec(tab.id, { func: clickRefInPage, args: [ref] }));
      for (let attempt = 0; attempt < 2 && v && v.algorithmic; attempt++) {
        const sw = findViewSwitch(vtree);
        if (!sw) { vs.note = 'no safe view control found'; break; }
        if (sw.kind === 'tab') {
          if (!await click('view:click-tab', sw.ref)) { vs.note = 'tab ref not in page'; break; }
          vs.clicked.push(sw.label); await sleep(3000);
        } else {
          if (!await click('view:click-menu', sw.ref)) { vs.note = 'menu ref not in page'; break; }
          vs.clicked.push(sw.label); await sleep(1000);
          const mtree = await step('view:snapshot', snapshot(tab.id, st));
          const choice = findMenuChoice(mtree);
          if (!choice) { vs.note = 'no most-recent choice in opened menu'; vs.menu_seen = menuNamesSeen(mtree); break; }
          if (!await click('view:click-choice', choice)) { vs.note = 'choice ref not in page'; break; }
          vs.clicked.push('choice:' + choice); await sleep(3000);
        }
        await step('view:scroll-top', exec(tab.id, { func: scrollTopInPage })); await sleep(1500);
        vtree = await step('view:snapshot', snapshot(tab.id, st));
        v = detectView(vtree);
      }
      vs.to = v ? v.label : null;
      vs.ok = !(v && v.algorithmic);
      if (!vs.ok) {
        const out = { site, extracted_at: new Date().toISOString(), facts, view_switch: vs, perScreen: [], items: [] };
        await step('final:save-items', save(`${dir}/items.json`, new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' })));
        return { dir, items: 0, ads: 0, switchFailed: vs };
      }
    }
    // a selected tab that is itself a sort menu (X "Following ⌄"): open it once and pick the most-recent choice
    const sortTab = findSortTab(vtree);
    if (sortTab) {
      const so = { opened: false, choice: null, menu_seen: [] };
      (facts.view_switch = facts.view_switch || { from: null, clicked: [], to: null, ok: true }).sort = so;
      if (await step('sort:click-tab', exec(tab.id, { func: clickRefInPage, args: [sortTab.ref] }))) {
        so.opened = true;
        const pc = await pickChoice('sort');
        so.menu_seen = pc.seen; so.via = pc.via;
        if (pc.via === 'snapshot' && await step('sort:click-choice', exec(tab.id, { func: clickRefInPage, args: [pc.ref] }))) so.choice = pc.ref;
        else if (pc.via === 'text-search') so.choice = pc.text;
        // close any menu and drop focus from the tab (a focused tab swallows page scrolling), then settle at the top
        await step('sort:escape', exec(tab.id, { func: () => { for (const t of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(t, { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } }));
        await sleep(3000);
        await step('sort:scroll-top', exec(tab.id, { func: scrollTopInPage }));
      }
    }
    const perScreen = [];
    for (; s <= SCREENS; s++) {
      ctx.screen = s;
      badge(tab.id, 'S' + s, '#666666', `barefeed M0: running screen ${s}`);
      if (s === 0) { await step('screen0:scroll-top', exec(tab.id, { func: scrollTopInPage })); await sleep(1500); }
      if (s > 0) { facts.scroll.push(await step(`screen${s}:scroll`, exec(tab.id, { func: scrollFeedInPage, args: [anchorRef, Math.round(vh * 0.9)] }))); await sleep(3000); }
      const png = await step(`screen${s}:capture`, browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' }));
      const bytes = Uint8Array.from(atob(png.split(',')[1]), (c) => c.charCodeAt(0));
      await step(`screen${s}:save-png`, save(`${dir}/screen${s}.png`, new Blob([bytes], { type: 'image/png' })));
      const tree = await step(`screen${s}:snapshot`, snapshot(tab.id, st));
      if (s === 0) {   // wrong view check: still run, but flag a ranked view
        const v = detectView(tree);
        if (v) facts.view = { label: v.label, algorithmic: v.algorithmic, via: v.via };
      }
      await step(`screen${s}:save-tree`, save(`${dir}/tree-screen${s}.txt`, new Blob([tree], { type: 'text/plain' })));
      if (s === 0) {
        // raw page HTML (open shadow roots inlined as <template shadowrootmode>), for comparing renders (Readability, Turndown) offline
        const html = await step('screen0:page-html', exec(tab.id, { func: () => {
          const roots = []; const walk = (r) => { for (const e of r.querySelectorAll('*')) if (e.shadowRoot) { roots.push(e.shadowRoot); walk(e.shadowRoot); } }; walk(document);
          return '<!DOCTYPE html>\n' + (document.documentElement.getHTML ? document.documentElement.getHTML({ serializableShadowRoots: true, shadowRoots: roots }) : document.documentElement.outerHTML);
        } }));
        if (typeof html === 'string') await step('screen0:save-html', save(`${dir}/page.html`, new Blob([html], { type: 'text/html' })));
      }
      const r = await step(`screen${s}:extract`, extractScreen(tree, fetchMeta, site, s, session));
      if (r.anchorRef) anchorRef = r.anchorRef;
      perScreen.push({ screen: s, blocks_in_tree: r.blockCount, new_blocks: r.items.length });
      all = all.concat(r.items);
    }
    const { kept, ads, feed, dropped_offcolumn, dropped_unlabelled, dropped_social, dropped_notfollowed } = finalize(all, session);
    const out = { site, extracted_at: new Date().toISOString(), dropped_ads: ads.length, dropped_ad_markers: ads.map((a) => ({ screen: a.screen, marker: a.ad, author: a.author })), facts, perScreen, feed, dropped_offcolumn, dropped_unlabelled, dropped_social, dropped_notfollowed, items: kept };
    await step('final:save-items', save(`${dir}/items.json`, new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' })));
    return { dir, items: kept.length, ads: ads.length, view: facts.view && facts.view.algorithmic ? facts.view : null };
  } catch (e) {
    // no message reaches the badge for some failures: leave the details next to the screenshots
    console.error(`barefeed M0 failed in step ${ctx.step}`, e);
    const err = { message: String(e && e.message || e), stack: e && e.stack || null, step: ctx.step, screen_reached: s, url: tab.url, elapsed_ms: Date.now() - ctx.started };
    try { await timed('save-error', save(`${dir}/error.json`, new Blob([JSON.stringify(err, null, 2)], { type: 'application/json' }))); } catch (e2) { console.error('barefeed M0 error.json', e2); }
    throw e;
  }
}

browser.action.onClicked.addListener(async (tab) => {
  const busy = running.get(tab.id);
  if (busy) { badge(tab.id, 'BUSY', '#b36b00', `barefeed M0: busy in ${busy.step}, running ${Math.round((Date.now() - busy.started) / 1000)}s`); return; }
  const ctx = { step: 'start', screen: 0, started: Date.now() };
  running.set(tab.id, ctx);
  try {
    badge(tab.id, '...', '#666666', 'barefeed M0: running (about 15 seconds)');
    const r = await runOnTab(tab, ctx);
    if (r.switchFailed) badge(tab.id, 'VIEW', '#e07000', `barefeed M0: could not switch from "${r.switchFailed.from}" to a chronological view (${r.switchFailed.note || 'still ranked'}). Nothing extracted; details in Downloads/${r.dir}/items.json`);
    else if (r.view) badge(tab.id, 'VIEW', '#e07000', `barefeed M0: active view is "${r.view.label}" (ranked, not chronological). ${r.items} items saved to Downloads/${r.dir}. Choose a chronological view (Following, Latest, Recent, Newest) and run again.`);
    else badge(tab.id, String(r.items), '#1a7f37', `barefeed M0: ${r.items} items, ${r.ads} ads dropped. Saved to Downloads/${r.dir}`);
  } catch (e) {
    badge(tab.id, 'ERR', '#b00020', `barefeed M0 failed in ${ctx.step}: ` + String(e && e.message || e).slice(0, 200));
  } finally { running.delete(tab.id); }
});
