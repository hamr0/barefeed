// barefeed, background. Read (Firefox's address bar button, Alt+Shift+U, or the popup's Read) injects dist/barefeed.js into the
// tab and the script does the rest. Both injections stay on that tab: activeTab only covers it, and a run that wanders off it
// fails with "Missing activeTab permission". A second read closes the layer (the script toggles itself).
// It also keeps the counts the Dashboard shows (storage.local, key "stats") and the list of followed pages (key "follows"),
// and is the only thing that writes them; the finished newspapers are lib/paper/store.mjs, run from here. Following a page runs
// the check (lib/follow/check.mjs), which opens it in a tab. Making a newspaper is lib/paper/run.mjs, also run from here; in
// Chrome, whose background has no document, from an offscreen one (lib/paper/press.mjs).
// No cookies here.
import { createChecker } from './lib/follow/check.mjs';
import { createPapers } from './lib/paper/store.mjs';
import { monthOf, oldestMonth } from './lib/months.mjs';
import { createRunner } from './lib/paper/run.mjs';
import { createLayout } from './lib/paper/layout.mjs';
import { createPress } from './lib/paper/press.mjs';

// the one way a page is read, for every button
async function read(tabId) {
  try {
    // the click time goes in first so the script can report how long the injection took
    await browser.scripting.executeScript({ target: { tabId }, func: (t) => { globalThis.__bfT0 = t; }, args: [Date.now()] });
    const results = await browser.scripting.executeScript({ target: { tabId }, files: ['dist/barefeed.js'] });
    // some pages (a PDF, an error page) answer with no result, or with one that only holds the error
    if (!results?.[0] || results[0].error) throw new Error(results?.[0]?.error?.message || 'the page gave nothing back');
  } catch (e) {
    // pages the browser does not let extensions touch (about:, addons.mozilla.org, view-source:, chrome://, the web store)
    const title = 'barefeed cannot run on this page: ' + String(e && e.message || e).slice(0, 150);
    browser.action.setBadgeText({ text: 'N/A', tabId });
    browser.action.setBadgeBackgroundColor({ color: '#b00020', tabId });
    browser.action.setTitle({ title, tabId });
    browser.pageAction?.setTitle({ title, tabId });
  }
}
// Chrome has no address bar button, and no built-in command for one: there the shortcut is our own command (pack.mjs)
browser.pageAction?.onClicked.addListener((tab) => read(tab.id));
browser.commands.onCommand.addListener((name, tab) => { if (name === 'read-page' && tab) read(tab.id); });

// { v: 1, months: { "2026-12": { "<host without www>": { readings, posts, articles, ads, other, failed, rescued,
//   how: { labelled, dom, feed, article } } } } }. Counts only: never text, titles, names, addresses or paths.
const KEY = 'stats', VERSION = 1;
const HOW = ['labelled', 'dom', 'feed', 'article'];
const num = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

// one write at a time, so two tabs finishing together lose nothing; a storage failure loses that write and nothing else
let writing = Promise.resolve();
const inTurn = (job) => (writing = writing.then(job).catch((e) => console.warn('barefeed: not saved', e)));

async function add(host, m) {
  const got = (await browser.storage.local.get(KEY))[KEY];
  const data = got && got.v === VERSION ? got : { v: VERSION, months: {} };
  const now = new Date();
  const sites = data.months[monthOf(now)] ||= {};
  const s = Object.hasOwn(sites, host) ? sites[host] : (sites[host] = { readings: 0, posts: 0, articles: 0, ads: 0, other: 0, failed: 0, rescued: 0, how: {} });
  for (const k of ['posts', 'articles', 'ads', 'other']) s[k] += num(m[k]);
  if (m.reading) {
    s.readings++;
    if (m.failed) s.failed++;
    if (m.rescued) s.rescued++;
    if (HOW.includes(m.how)) s.how[m.how] = (s.how[m.how] || 0) + 1;
  }
  const oldest = oldestMonth(now);
  for (const month of Object.keys(data.months)) if (month < oldest) delete data.months[month];
  await browser.storage.local.set({ [KEY]: data });
}

// The address of the tab the message came from, as the browser gives it (never what the page side says); null = store nothing.
function tabAddress(sender) {
  const tab = sender.tab;
  if (!tab || tab.incognito) return null;   // nothing at all from private windows
  return webAddress(tab.url || sender.url);
}
function webAddress(address) {
  const url = URL.parse(address || '');
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname) return null;
  url.hash = url.username = url.password = '';
  return url;
}
function hostOf(sender) {
  const host = tabAddress(sender)?.hostname.replace(/^www\./, '');
  return host && !(host in Object.prototype) ? host : null;
}
const ours = (sender) => !!sender.url?.startsWith(browser.runtime.getURL(''));

// ---- followed pages: { v: 1, pages: [{ url, name, added, way, unread? }] }. A list the user built: Clear never touches it. ----
// unread: { date, reason } while the last newspaper run that tried the page could not read it
const FOLLOWS = 'follows';
const nameOf = (name, url) => String(name || '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 60) || url.hostname;
async function followed() {
  const got = (await browser.storage.local.get(FOLLOWS))[FOLLOWS];
  return got && got.v === VERSION && Array.isArray(got.pages) ? got.pages : [];
}
const save = async (pages) => { await browser.storage.local.set({ [FOLLOWS]: { v: VERSION, pages } }); return pages.length; };
async function follow(url, name, way) {
  const pages = await followed(), old = pages.find((p) => p.url === url.href);
  const entry = { url: url.href, name: nameOf(name, url), added: old ? old.added : new Date().toISOString(), way };
  return save(old ? pages.map((p) => (p === old ? entry : p)) : [...pages, entry]);
}
const unfollow = async (href) => save((await followed()).filter((p) => p.url !== href));
// `was` = the entry as a run read it; one unfollowed since, or unfollowed and followed again, is left alone
async function noteRead(was, reason) {
  const pages = await followed();
  const page = pages.find((p) => p.url === was.url && p.added === was.added);
  if (!page || (!reason && !page.unread)) return;
  const { unread, ...rest } = page;
  await save(pages.map((p) => (p === page ? { ...rest, ...(reason ? { unread: { date: new Date().toISOString(), reason } } : {}) } : p)));
}

const papers = createPapers(browser.storage.local);

// Without an address bar button this is Chrome, where a hidden tab is not drawn and a list in it can stop early: there the
// check looks in a window too. Firefox keeps the way it has followed pages so far.
const checker = createChecker(browser, undefined, { rereadUndrawn: !browser.pageAction });
let checking = 0;   // checks behind + that are running: their tabs are not leftovers
const report = (was, reason) => inTurn(() => noteRead(was, reason));
// newspapers are made one at a time, whether or not the Dashboard stays open (lib/paper/run.mjs): here, or where the
// background has no document (Chrome) in an offscreen one, with the same start, stop and state (lib/paper/press.mjs)
const press = browser.offscreen && createPress({ browser, checker, papers, report, busy: () => checking > 0, runner: () => createRunner({ browser, checker, papers, createLayout }) });
// the tabs an earlier run may have left
const swept = press ? press.ready : checker.sweep().catch((e) => console.warn('barefeed: leftovers not closed', e));
browser.runtime.onStartup.addListener(() => {});   // wakes the background when the browser starts, so the lines above run
const runner = press || createRunner({ browser, checker, papers, createLayout, report, ready: swept });

// An article, or the link a post carries, from the paper: a tab of the user's on that address, read as a press of Read would.
// It is not muted: sweep() closes muted tabs, and this one is the user's to keep.
async function openRead(url, from) {
  let tab = await browser.tabs.create({ url, windowId: from.windowId, index: from.index + 1, openerTabId: from.id });
  for (let waited = 0; waited < 30000; waited += 250) {
    if (tab.status === 'complete' && /^https?:/i.test(tab.url || '')) break;
    await new Promise((ok) => setTimeout(ok, 250));
    tab = await browser.tabs.get(tab.id).catch(() => null);
    if (!tab) return;   // closed before it had loaded
  }
  await read(tab.id);
}

// The add-on's own "Follow this page?" tab (following/follow.js) holds a port open while it checks. The port going away
// (the page closed) stops the check, closes what it opened and adds nothing.
browser.runtime.onConnect.addListener((port) => {
  const tab = port.sender.tab;
  if (port.name !== 'bf-check' || !ours(port.sender) || !tab || tab.incognito) return port.disconnect();
  const stop = new AbortController();
  let started = false;
  const say = (m) => { try { port.postMessage(m); } catch { /* the page is gone */ } };
  port.onDisconnect.addListener(() => stop.abort());
  port.onMessage.addListener(async (m) => {
    const url = webAddress(m.url);
    await swept;
    if (!url || stop.signal.aborted) return;
    if (m.type === 'hello') return say({ type: 'ready', followed: (await followed()).some((p) => p.url === url.href) });
    if (m.type !== 'check' || started) return undefined;
    started = true;
    let result;
    checking++;
    try {
      result = await checker.check(url.href, { homeWindowId: tab.windowId, pictures: Number(m.pictures) || 0, signal: stop.signal, onWindow: () => say({ type: 'window' }) });
      if (result.ok && !stop.signal.aborted) {
        const count = await inTurn(() => follow(url, m.name, result.way));
        result = count ? { ok: true, name: nameOf(m.name, url), count } : { ok: false, reason: 'It could not be saved.' };
      }
    } catch (e) {
      result = { ok: false, reason: 'The check did not finish.' };
      if (!stop.signal.aborted) console.warn('barefeed: check failed', e);
    } finally { checking--; }
    return say({ type: 'done', ...result });
  });
  return undefined;
});

// a tab of ours beside the one the message came from
const beside = (tab, path) => browser.tabs.create({ url: browser.runtime.getURL(path), windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });

browser.runtime.onMessage.addListener((m, sender) => {
  if (m?.type === 'bf-ask') return press ? press.answer(m, sender) : undefined;   // the offscreen document's requests
  if (m?.type === 'bf-count') {
    const host = hostOf(sender);
    return host ? inTurn(() => add(host, m)) : undefined;
  }
  if (m?.type === 'bf-read' && ours(sender)) { read(m.tabId); return undefined; }   // the popup closes without waiting
  // the Dashboard is the options page: Firefox brings an open one to the front
  if (m?.type === 'bf-open-stats' || (m?.type === 'bf-open-following' && tabAddress(sender))) return browser.runtime.openOptionsPage();
  // the newspaper is for our own pages only, and nothing is made from a private window
  if (m?.type === 'bf-paper-start' && ours(sender)) return sender.tab?.incognito ? Promise.resolve(false) : runner.start({ pages: m.pages, windowId: sender.tab?.windowId });
  if (m?.type === 'bf-paper-stop' && ours(sender)) { runner.stop(); return undefined; }
  if (m?.type === 'bf-paper-delete' && ours(sender)) return papers.remove(m.vol).then(() => true, (e) => { console.warn('barefeed: not deleted', e); return false; });
  // how the run stands; the asking is also what wakes this script, which marks a run that was cut short (lib/paper/run.mjs)
  if (m?.type === 'bf-paper-wake' && ours(sender)) return runner.state();
  if (m?.type === 'bf-read-link' && ours(sender) && sender.tab) {
    const url = webAddress(m.url);
    if (url) openRead(url.href, sender.tab);
    return undefined;
  }
  // clearing is for our own pages only
  if (m?.type === 'bf-clear' && ours(sender)) {
    const volumes = papers.clearCounts().catch((e) => console.warn('barefeed: not saved', e));
    return Promise.all([inTurn(() => browser.storage.local.remove(KEY)), volumes]);
  }
  // the overlay may only ask whether its own tab's address is followed, and ask for our pages to be opened
  if (m?.type === 'bf-follow-state') {
    const url = tabAddress(sender);
    return url ? followed().then((pages) => ({ followed: pages.some((p) => p.url === url.href) })) : Promise.resolve({ hidden: true });
  }
  if (m?.type === 'bf-follow-open') {
    const url = tabAddress(sender);
    if (!url) return undefined;
    return beside(sender.tab, `following/follow.html?${new URLSearchParams({ url: url.href, name: nameOf(m.name, url), pictures: String(Number(m.pictures) || 0) })}`);
  }
  if (m?.type === 'bf-unfollow' && ours(sender)) return inTurn(() => unfollow(m.url));
  return undefined;
});
