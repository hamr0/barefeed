// barefeed preview, background. Click (or Alt+Shift+B) injects dist/barefeed.js into the tab and the script does the rest.
// Both injections run straight from the click and stay on the clicked tab: activeTab only covers that tab, and a run that
// wanders off it fails with "Missing activeTab permission". A second click closes the layer (the script toggles itself).
// It also keeps the counts the stats page shows (storage.local, key "stats"), and is the only thing that writes them.
// No network, no cookies here.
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
const inTurn = (job) => (writing = writing.then(job).catch((e) => console.warn('barefeed: counts not saved', e)));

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

// The host of the tab the message came from, as the browser gives it (never what the page side says); null = store nothing.
function hostOf(sender) {
  const tab = sender.tab;
  if (!tab || tab.incognito) return null;   // nothing at all from private windows
  const url = URL.parse(tab.url || sender.url || '');
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.replace(/^www\./, '');
  return host && !(host in Object.prototype) ? host : null;
}

browser.runtime.onMessage.addListener((m, sender) => {
  if (m?.type === 'bf-count') {
    const host = hostOf(sender);
    return host ? inTurn(() => add(host, m)) : undefined;
  }
  if (m?.type === 'bf-open-stats') return browser.runtime.openOptionsPage();
  // clearing is for our own pages only
  if (m?.type === 'bf-clear' && sender.url?.startsWith(browser.runtime.getURL(''))) return inTurn(() => browser.storage.local.remove(KEY));
  return undefined;
});
