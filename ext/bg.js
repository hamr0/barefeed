// barefeed preview, background. Click (or Alt+Shift+B) injects dist/barefeed.js into the tab and the script does the rest.
// Both injections run straight from the click and stay on the clicked tab: activeTab only covers that tab, and a run that
// wanders off it fails with "Missing activeTab permission". A second click closes the layer (the script toggles itself).
// It also keeps the counts the stats page shows (storage.local, key "stats") and the list of followed pages (key "follows"),
// and is the only thing that writes them. Following a page runs the check (lib/follow/check.mjs), which opens it in a tab.
// No cookies here.
import { createChecker } from './lib/follow/check.mjs';

browser.action.onClicked.addListener(async (tab) => {
  try {
    // the click time goes in first so the script can report how long the injection took
    await browser.scripting.executeScript({ target: { tabId: tab.id }, func: (t) => { globalThis.__bfT0 = t; }, args: [Date.now()] });
    await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['dist/barefeed.js'] });
  } catch (e) {
    // pages the browser does not let extensions touch (about:, addons.mozilla.org, view-source:)
    browser.action.setBadgeText({ text: 'N/A', tabId: tab.id });
    browser.action.setBadgeBackgroundColor({ color: '#b00020', tabId: tab.id });
    browser.action.setTitle({ title: 'barefeed cannot run on this page: ' + String(e && e.message || e).slice(0, 150), tabId: tab.id });
  }
});

// { v: 1, months: { "2026-12": { "<host without www>": { readings, posts, articles, ads, other, failed, rescued,
//   how: { labelled, dom, feed, article } } } } }. Counts only: never text, titles, names, addresses or paths.
const KEY = 'stats', VERSION = 1, MONTHS_KEPT = 12;
const HOW = ['labelled', 'dom', 'feed', 'article'];
const monthOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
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
  const oldest = monthOf(new Date(now.getFullYear(), now.getMonth() - (MONTHS_KEPT - 1), 1));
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

// ---- followed pages: { v: 1, pages: [{ url, name, added, way }] }. A list the user built: Clear never touches it. ----
const FOLLOWS = 'follows';
const nameOf = (name, url) => String(name || '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 60) || url.hostname;
// one page's site. barefeed once asked Firefox for these one by one; it now asks once for all sites (following/follow.js)
const originOf = (url) => `${url.protocol}//${url.hostname}/*`;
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

// Only for one-site permissions given before that: each is taken back when no followed page and no running check needs it.
// The all-sites permission is never removed here (the pattern below does not match it).
const checking = new Map();   // port -> origin of its running check
const release = () => inTurn(async () => {
  const needed = new Set([...checking.values(), ...(await followed()).map((p) => originOf(new URL(p.url)))]);
  const { origins } = await browser.permissions.getAll();
  const spare = origins.filter((o) => /^https?:\/\/[^*/]+\/\*$/.test(o) && !needed.has(o));
  if (spare.length) await browser.permissions.remove({ origins: spare });
});

// what an earlier run may have left: its tabs, and a one-site permission no followed page needs
const checker = createChecker(browser);
const swept = checker.sweep().catch((e) => console.warn('barefeed: leftovers not closed', e)).then(release);
browser.runtime.onStartup.addListener(() => {});   // wakes the background when Firefox starts, so the line above runs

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
    checking.set(port, originOf(url));
    let result;
    try {
      result = await checker.check(url.href, { homeWindowId: tab.windowId, pictures: Number(m.pictures) || 0, signal: stop.signal, onWindow: () => say({ type: 'window' }) });
      if (result.ok && !stop.signal.aborted) {
        const count = await inTurn(() => follow(url, m.name, result.way));
        result = count ? { ok: true, name: nameOf(m.name, url), count } : { ok: false, reason: 'It could not be saved.' };
      }
    } catch (e) {
      result = { ok: false, reason: 'The check did not finish.' };
      if (!stop.signal.aborted) console.warn('barefeed: check failed', e);
    }
    checking.delete(port);
    await release();
    return say({ type: 'done', ...result });
  });
  return undefined;
});

// a tab of ours beside the one the message came from
const beside = (tab, path) => browser.tabs.create({ url: browser.runtime.getURL(path), windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });

browser.runtime.onMessage.addListener((m, sender) => {
  if (m?.type === 'bf-count') {
    const host = hostOf(sender);
    return host ? inTurn(() => add(host, m)) : undefined;
  }
  if (m?.type === 'bf-open-stats') return browser.runtime.openOptionsPage();
  // clearing is for our own pages only
  if (m?.type === 'bf-clear' && ours(sender)) return inTurn(() => browser.storage.local.remove(KEY));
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
  if (m?.type === 'bf-open-following' && tabAddress(sender)) return beside(sender.tab, 'following/following.html');
  if (m?.type === 'bf-unfollow' && ours(sender)) return inTurn(() => unfollow(m.url)).then(release);
  return undefined;
});
